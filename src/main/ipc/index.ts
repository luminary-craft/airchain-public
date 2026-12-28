/**
 * IPC Module - Registers all IPC handlers for Main/Renderer communication.
 *
 * Handler naming convention:
 *   - Use domain:action format (e.g., "profiles:getAll", "dialog:openFile")
 *   - Legacy handlers without colons are kept for backward compatibility
 */

import { registerProfileHandlers, setProfileEngineRef } from "./profileHandlers";
import { registerDialogHandlers } from "./dialogHandlers";
import { registerJobHandlers } from "./jobHandlers";
import { registerHistoryHandlers } from "./historyHandlers";
import { registerEngineHandlers, setEngineRef } from "./engineHandlers";
import { registerFtpBrowserHandlers } from "./ftpBrowserHandlers";
import { registerPatternHandlers } from "./patternHandlers";
import { registerReportHandlers } from "./reportHandlers";
import { registerMusicLibraryHandlers } from "./musicLibraryHandlers";
import { registerWeatherHandlers } from "./weatherHandlers";
import { registerStartupHandlers } from "./startupHandlers";
import { registerUpdateHandlers } from "./updateHandlers";

/**
 * Registers all IPC handlers.
 * Call this once during app initialization.
 */
export const registerAllHandlers = (): void => {
  registerProfileHandlers();
  registerDialogHandlers();
  registerJobHandlers();
  registerHistoryHandlers();
  registerEngineHandlers();
  registerFtpBrowserHandlers();
  registerPatternHandlers();
  registerReportHandlers();
  registerMusicLibraryHandlers();
  registerWeatherHandlers();
  registerStartupHandlers();
  registerUpdateHandlers();
};

// Re-export for main process to set engine reference
export { setEngineRef, setProfileEngineRef };

// Legacy export for backward compatibility
export { registerAllHandlers as registerIpcHandlers };
