/**
 * SFTP Service - Manages SFTP connections using ssh2-sftp-client.
 *
 * Features:
 * - Connection pooling with idle timeout
 * - Password and SSH key authentication
 * - Directory listing with file info
 * - File download support
 */
import SftpClient from "ssh2-sftp-client";
import * as fs from "node:fs";
import * as path from "node:path";
// Same one-client-per-host pooling as FtpService, so the same collision applies.
import { KeyedMutex } from "./keyedMutex";
import type { TransferHooks } from "./ftpService";
import type {
  FtpConnectionConfig,
  RemoteFileEntry,
  FtpBrowseResult,
  FtpTestResult,
} from "../../shared/types";

const CONNECTION_TIMEOUT = 30000; // 30 seconds
const IDLE_TIMEOUT = 60000; // 1 minute before closing idle connection

interface PooledConnection {
  client: SftpClient;
  config: FtpConnectionConfig;
  lastUsed: number;
  /**
   * True while an operation (e.g. a download) is actively using this client.
   * The idle reaper must skip busy connections — large transfers can run
   * longer than IDLE_TIMEOUT and `lastUsed` is not refreshed mid-transfer, so
   * reaping a busy connection would abort the in-flight download.
   */
  busy: boolean;
}

export class SftpService {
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
  private async getConnection(config: FtpConnectionConfig): Promise<SftpClient> {
    const key = this.getPoolKey(config);
    const pooled = this.pool.get(key);

    if (pooled) {
      // Check if connection is still alive
      try {
        await pooled.client.cwd();
        pooled.lastUsed = Date.now();
        return pooled.client;
      } catch {
        // Connection dead, remove from pool
        this.pool.delete(key);
        await pooled.client.end().catch(() => {});
      }
    }

    // Create new connection
    const client = new SftpClient();

    const connectConfig: SftpClient.ConnectOptions = {
      host: config.host,
      port: config.port,
      username: config.username,
      readyTimeout: CONNECTION_TIMEOUT,
    };

    // Use private key if provided, otherwise password
    if (config.privateKey) {
      connectConfig.privateKey = config.privateKey;
    } else if (config.password) {
      connectConfig.password = config.password;
    }

    await client.connect(connectConfig);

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
      // Never reap a connection that is mid-transfer.
      if (pooled.busy) continue;
      if (now - pooled.lastUsed > IDLE_TIMEOUT) {
        pooled.client.end().catch(() => {});
        this.pool.delete(key);
        console.log(`[SftpService] Closed idle connection: ${key}`);
      }
    }
  }

  /**
   * Tests connection to an SFTP server.
   */
  async testConnection(config: FtpConnectionConfig): Promise<FtpTestResult> {
    const client = new SftpClient();

    try {
      const connectConfig: SftpClient.ConnectOptions = {
        host: config.host,
        port: config.port,
        username: config.username,
        readyTimeout: CONNECTION_TIMEOUT,
      };

      if (config.privateKey) {
        connectConfig.privateKey = config.privateKey;
      } else if (config.password) {
        connectConfig.password = config.password;
      }

      await client.connect(connectConfig);
      const cwd = await client.cwd();
      await client.end();

      return {
        success: true,
        message: "Connection successful",
        serverInfo: `Connected to ${config.host}:${config.port}, current directory: ${cwd}`,
      };
    } catch (error) {
      await client.end().catch(() => {});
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
    return this.locks.run(this.getPoolKey(config), async () => {
      try {
        const client = await this.getConnection(config);
        const list = await client.list(remotePath);

        const files: RemoteFileEntry[] = list.map((item) => ({
          name: item.name,
          path: path.posix.join(remotePath, item.name),
          size: item.size,
          modifyTime: new Date(item.modifyTime),
          isDirectory: item.type === "d",
          permissions: item.rights ? JSON.stringify(item.rights) : undefined,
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
   * Downloads a file from the SFTP server.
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

          // Mark the pooled connection busy so the idle reaper does not close the
          // socket mid-download (large files can take longer than IDLE_TIMEOUT).
          const pooled = this.pool.get(key);
          if (pooled) pooled.busy = true;

          try {
            // ssh2-sftp-client reports cumulative bytes through fastGet's step
            // callback; same purpose as basic-ftp's trackProgress.
            await client.fastGet(
              remotePath,
              localPath,
              hooks.onProgress
                ? { step: (transferred: number) => hooks.onProgress?.(transferred) }
                : undefined
            );
          } finally {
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
  async disconnect(config: FtpConnectionConfig): Promise<void> {
    const key = this.getPoolKey(config);
    const pooled = this.pool.get(key);

    if (pooled) {
      await pooled.client.end().catch(() => {});
      this.pool.delete(key);
      console.log(`[SftpService] Disconnected: ${key}`);
    }
  }

  /**
   * Disconnects all connections and stops cleanup.
   */
  async shutdown(): Promise<void> {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }

    for (const [key, pooled] of this.pool) {
      await pooled.client.end().catch(() => {});
      console.log(`[SftpService] Closed connection: ${key}`);
    }

    this.pool.clear();
  }
}

// Singleton instance
export const sftpService = new SftpService();
