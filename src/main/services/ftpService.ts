/**
 * FTP Service - Manages FTP connections using basic-ftp.
 *
 * Features:
 * - Connection pooling with idle timeout
 * - Directory listing with file info
 * - File download support
 * - Passive mode for NAT traversal
 *
 * FTPS compatibility:
 *   vsftpd and similar servers require TLS session reuse on data connections.
 *   On Node 17+ with TLS 1.3, `getSession()` returns `undefined` because
 *   session tickets arrive asynchronously. We intercept the control socket's
 *   `session` event and monkey-patch `getSession()` so basic-ftp's data
 *   connection code picks up the correct session ticket.
 */
import * as ftp from "basic-ftp";
import * as fs from "node:fs";
import * as path from "node:path";
import type { TLSSocket } from "node:tls";
// WHY: one pooled client per host, and basic-ftp allows one task per client.
// See keyedMutex.ts for the collision this prevents.
import { KeyedMutex } from "./keyedMutex";
import { resolveFtpUser } from "../../shared/anonymousCredentials";

/** Optional observers for a transfer, used by Mission Control. */
export interface TransferHooks {
  /** Cumulative bytes received, as the transfer advances. */
  onProgress?: (bytes: number) => void;
  /** Called once if this transfer had to queue behind another on the same connection. */
  onQueued?: () => void;
}
import type {
  FtpConnectionConfig,
  RemoteFileEntry,
  FtpBrowseResult,
  FtpTestResult,
} from "../../shared/types";

const CONNECTION_TIMEOUT = 30000; // 30 seconds
const IDLE_TIMEOUT = 60000; // 1 minute before closing idle connection

interface PooledConnection {
  client: ftp.Client;
  config: FtpConnectionConfig;
  lastUsed: number;
  /**
   * True while an operation (e.g. a download) is actively using this client.
   *
   * WHY: long transfers (large files on slow links) can run longer than
   * IDLE_TIMEOUT. The idle reaper only looks at `lastUsed`, which is NOT
   * refreshed mid-transfer, so without this flag it would call client.close()
   * on a live socket — aborting the download with "User closed client during
   * task". The reaper must skip any connection that is currently busy.
   */
  busy: boolean;
}

/**
 * Ensures `getSession()` returns a valid TLS session on the control socket.
 *
 * WHY: With TLS 1.3 on Node 17+, `getSession()` returns `undefined` when
 * called synchronously because session tickets (NewSessionTicket) arrive
 * asynchronously via the `session` event — sometimes after `access()` returns.
 *
 * basic-ftp's data connection code calls `ftp.socket.getSession()` to reuse
 * the session. If it gets `undefined`, servers with `require_ssl_reuse=YES`
 * reject the data connection.
 *
 * This function waits until either `getSession()` returns a value or the
 * `session` event fires, then monkey-patches `getSession()` to always return
 * the cached session. Safe to call for TLS 1.2 too (resolves immediately
 * since `getSession()` already works synchronously).
 *
 * MUST be called AFTER `client.access()`.
 */
const ensureTlsSession = async (client: ftp.Client): Promise<void> => {
  const socket = client.ftp.socket as TLSSocket;
  if (!socket || typeof socket.getSession !== "function") return;

  // TLS 1.2: getSession() works synchronously — nothing to do.
  const existing = socket.getSession();
  if (existing && existing.length > 0) {
    console.log("[FtpService] TLS session available synchronously (likely TLS 1.2)");
    return;
  }

  // TLS 1.3: wait for the async session ticket.
  console.log("[FtpService] Waiting for TLS 1.3 session ticket...");
  await new Promise<void>((resolve) => {
    let resolved = false;

    socket.on("session", (session: Buffer) => {
      console.log("[FtpService] TLS session ticket received, patching getSession()");
      // Monkey-patch getSession() so basic-ftp's data connection inherits it.
      socket.getSession = () => session;
      if (!resolved) {
        resolved = true;
        resolve();
      }
    });

    // Safety timeout: don't block forever if the server never sends a ticket.
    setTimeout(() => {
      if (!resolved) {
        console.warn("[FtpService] TLS session ticket not received within timeout");
        resolved = true;
        resolve();
      }
    }, 3000);
  });
};

/**
 * Configures a basic-ftp Client with the given connection config.
 * Returns the configured client after a successful connection.
 */
const connectClient = async (client: ftp.Client, config: FtpConnectionConfig): Promise<void> => {
  await client.access({
    host: config.host,
    port: config.port,
    user: resolveFtpUser(config.username),
    password: config.password || "",
    secure: config.secure === "implicit" ? "implicit" : config.secure === true,
    secureOptions: {
      rejectUnauthorized: config.rejectUnauthorized !== false,
    },
  });

  // For FTPS connections, ensure TLS session is available for data channel reuse.
  if (config.secure) {
    await ensureTlsSession(client);
  }
};

export class FtpService {
  private pool: Map<string, PooledConnection> = new Map();
  /** Serialises every operation that shares a pooled connection. */
  private locks = new KeyedMutex();
  private cleanupInterval: NodeJS.Timeout | null = null;

  constructor() {
    // Start cleanup interval to close idle connections
    this.cleanupInterval = setInterval(() => this.cleanupIdleConnections(), 30000);
  }

  /**
   * Generates a unique key for connection pooling.
   */
  private getPoolKey(config: FtpConnectionConfig): string {
    return `${config.host}:${config.port}:${config.username}`;
  }

  /**
   * Gets or creates a connection from the pool.
   */
  private async getConnection(config: FtpConnectionConfig): Promise<ftp.Client> {
    const key = this.getPoolKey(config);
    const pooled = this.pool.get(key);

    if (pooled) {
      // Check if connection is still alive
      try {
        await pooled.client.pwd();
        pooled.lastUsed = Date.now();
        return pooled.client;
      } catch {
        // Connection dead, remove from pool
        this.pool.delete(key);
        pooled.client.close();
      }
    }

    // Create new connection
    const client = new ftp.Client(CONNECTION_TIMEOUT);
    client.ftp.verbose = true; // Enable verbose logging for debugging

    await connectClient(client, config);

    this.pool.set(key, {
      client,
      config,
      lastUsed: Date.now(),
      busy: false,
    });

    return client;
  }

  /**
   * Cleans up idle connections.
   */
  private cleanupIdleConnections(): void {
    const now = Date.now();
    for (const [key, pooled] of this.pool) {
      // Never reap a connection that is mid-transfer — closing it would abort
      // the in-flight download with "User closed client during task".
      if (pooled.busy) continue;
      if (now - pooled.lastUsed > IDLE_TIMEOUT) {
        pooled.client.close();
        this.pool.delete(key);
        console.log(`[FtpService] Closed idle connection: ${key}`);
      }
    }
  }

  /**
   * Tests connection to an FTP server.
   */
  async testConnection(config: FtpConnectionConfig): Promise<FtpTestResult> {
    const client = new ftp.Client(CONNECTION_TIMEOUT);
    client.ftp.verbose = true;

    try {
      await connectClient(client, config);

      const pwd = await client.pwd();
      client.close();

      return {
        success: true,
        message: "Connection successful",
        serverInfo: `Connected to ${config.host}:${config.port}, current directory: ${pwd}`,
      };
    } catch (error) {
      client.close();
      return {
        success: false,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /**
   * Lists files in a remote directory.
   */
  async listDirectory(config: FtpConnectionConfig, remotePath: string): Promise<FtpBrowseResult> {
    // Queued behind any in-flight transfer on this connection: browsing the
    // remote folder used to abort a running download (and itself).
    return this.locks.run(this.getPoolKey(config), async () => {
      try {
        const client = await this.getConnection(config);
        console.log(`[FtpService] Listing directory: ${remotePath}`);
        const list = await client.list(remotePath);
        console.log(`[FtpService] Listed ${list.length} entries in ${remotePath}`);

        const files: RemoteFileEntry[] = list.map((item) => ({
          name: item.name,
          path: path.posix.join(remotePath, item.name),
          size: item.size,
          modifyTime: item.modifiedAt || new Date(),
          isDirectory: item.isDirectory,
          permissions: item.permissions ? String(item.permissions) : undefined,
        }));

        // Sort: directories first, then by name
        files.sort((a, b) => {
          if (a.isDirectory && !b.isDirectory) return -1;
          if (!a.isDirectory && b.isDirectory) return 1;
          return a.name.localeCompare(b.name);
        });

        return {
          success: true,
          path: remotePath,
          files,
        };
      } catch (error) {
        console.error(`[FtpService] listDirectory failed for ${remotePath}:`, error);
        return {
          success: false,
          path: remotePath,
          files: [],
          error: error instanceof Error ? error.message : String(error),
        };
      }
    });
  }

  /**
   * Downloads a file from the FTP server.
   */
  async downloadFile(
    config: FtpConnectionConfig,
    remotePath: string,
    localPath: string,
    hooks: TransferHooks = {}
  ): Promise<{ success: boolean; error?: string }> {
    const key = this.getPoolKey(config);
    return this.locks.run(
      key,
      async () => {
        try {
          const client = await this.getConnection(config);

          // Ensure local directory exists
          const localDir = path.dirname(localPath);
          if (!fs.existsSync(localDir)) {
            fs.mkdirSync(localDir, { recursive: true });
          }

          // Mark the pooled connection busy for the duration of the transfer so the
          // idle reaper does not close the socket mid-download (large files can take
          // longer than IDLE_TIMEOUT to transfer).
          const pooled = this.pool.get(key);
          if (pooled) pooled.busy = true;

          try {
            // Report bytes so Mission Control shows movement instead of a bare
            // "Downloading" label for the six minutes a 37 MB file takes.
            if (hooks.onProgress) {
              client.trackProgress((info) => hooks.onProgress?.(info.bytes));
            }
            await client.downloadTo(localPath, remotePath);
          } finally {
            // trackProgress() with no handler detaches it. Leaving it attached
            // would leak this transfer's callback into the next one on this client.
            if (hooks.onProgress) client.trackProgress();
            const after = this.pool.get(key);
            if (after) {
              after.busy = false;
              after.lastUsed = Date.now();
            }
          }

          return { success: true };
        } catch (error) {
          return {
            success: false,
            error: error instanceof Error ? error.message : String(error),
          };
        }
      },
      hooks.onQueued
    );
  }

  /**
   * Disconnects a specific connection.
   */
  disconnect(config: FtpConnectionConfig): void {
    const key = this.getPoolKey(config);
    const pooled = this.pool.get(key);

    if (pooled) {
      pooled.client.close();
      this.pool.delete(key);
      console.log(`[FtpService] Disconnected: ${key}`);
    }
  }

  /**
   * Disconnects all connections and stops cleanup.
   */
  shutdown(): void {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }

    for (const [key, pooled] of this.pool) {
      pooled.client.close();
      console.log(`[FtpService] Closed connection: ${key}`);
    }

    this.pool.clear();
  }
}

// Singleton instance
export const ftpService = new FtpService();
