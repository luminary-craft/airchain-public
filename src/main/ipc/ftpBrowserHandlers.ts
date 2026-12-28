/**
 * FTP Browser IPC Handlers - Remote file browsing operations.
 */
import { ipcMain } from "electron";
import { ftpService } from "../services/ftpService";
import { sftpService } from "../services/sftpService";
import {
  getDateTokens,
  getPresetPatterns,
  getMetadataPresets,
  applyMetadataPreset,
  testMetadataParser,
  testPattern,
  testPatternBatch,
  detectPattern,
  validatePattern,
} from "../services/patternEngine";
import type { FtpConnectionConfig, MetadataPreset } from "../../shared/types";

/**
 * Registers all FTP browser IPC handlers.
 */
export const registerFtpBrowserHandlers = (): void => {
  // Test FTP/SFTP connection
  ipcMain.handle("ftp:testConnection", async (_event, config: FtpConnectionConfig) => {
    try {
      if (config.type === "sftp") {
        return await sftpService.testConnection(config);
      } else {
        return await ftpService.testConnection(config);
      }
    } catch (error) {
      return {
        success: false,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  });

  // List remote directory
  ipcMain.handle("ftp:list", async (_event, config: FtpConnectionConfig, remotePath: string) => {
    try {
      if (config.type === "sftp") {
        return await sftpService.listDirectory(config, remotePath);
      } else {
        return await ftpService.listDirectory(config, remotePath);
      }
    } catch (error) {
      return {
        success: false,
        path: remotePath,
        files: [],
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });

  // Download file from remote
  ipcMain.handle(
    "ftp:download",
    async (_event, config: FtpConnectionConfig, remotePath: string, localPath: string) => {
      try {
        if (config.type === "sftp") {
          return await sftpService.downloadFile(config, remotePath, localPath);
        } else {
          return await ftpService.downloadFile(config, remotePath, localPath);
        }
      } catch (error) {
        return {
          success: false,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    }
  );

  // Disconnect from server
  ipcMain.handle("ftp:disconnect", async (_event, config: FtpConnectionConfig) => {
    try {
      if (config.type === "sftp") {
        await sftpService.disconnect(config);
      } else {
        ftpService.disconnect(config);
      }
      return { success: true };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });

  // Get available date tokens
  ipcMain.handle("pattern:getTokens", async () => {
    return getDateTokens();
  });

  // Get preset patterns
  ipcMain.handle("pattern:getPresets", async () => {
    return getPresetPatterns();
  });

  // Test pattern against single filename
  ipcMain.handle("pattern:test", async (_event, pattern: string, filename: string) => {
    return testPattern(pattern, filename);
  });

  // Test pattern against multiple filenames
  ipcMain.handle("pattern:testBatch", async (_event, pattern: string, filenames: string[]) => {
    return testPatternBatch(pattern, filenames);
  });

  // Auto-detect pattern from filenames
  ipcMain.handle("pattern:detect", async (_event, filenames: string[]) => {
    return detectPattern(filenames);
  });

  // Validate regex pattern
  ipcMain.handle("pattern:validate", async (_event, pattern: string) => {
    return validatePattern(pattern);
  });

  // Get metadata presets
  ipcMain.handle("metadata:getPresets", async () => {
    return getMetadataPresets();
  });

  // Apply metadata preset to filename
  ipcMain.handle(
    "metadata:applyPreset",
    async (_event, preset: MetadataPreset, filename: string) => {
      return applyMetadataPreset(preset, filename);
    }
  );

  // Test metadata parser with custom config
  ipcMain.handle(
    "metadata:testParser",
    async (
      _event,
      parserRegex: string,
      filename: string,
      map: { title: string; artist: string; cutId: string },
      cart: { categoryId: string; outcue: string; startDate?: string; endDate?: string }
    ) => {
      return testMetadataParser(parserRegex, filename, map, cart);
    }
  );
};
