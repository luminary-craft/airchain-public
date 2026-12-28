# IPC API Reference

This document describes the Inter-Process Communication (IPC) API between the Main and Renderer processes.

## Overview

All IPC communication uses Electron's `ipcRenderer.invoke()` pattern, which returns Promises. The API is exposed to the renderer via `window.bridgeApi`.

### Response Format

Most handlers return a standardized response:

```typescript
interface IpcResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
}
```

---

## Profile Operations

### `profiles:getAll`
Retrieves all profiles.

```typescript
const result = await window.bridgeApi.getProfiles();
// Returns: IpcResponse<IShowProfile[]>
```

### `profiles:getActive`
Retrieves only active profiles.

```typescript
const result = await window.bridgeApi.getActiveProfiles();
// Returns: IpcResponse<IShowProfile[]>
```

### `profiles:getById`
Retrieves a single profile by ID.

```typescript
const result = await window.bridgeApi.getProfileById(1);
// Returns: IpcResponse<IShowProfile>
```

### `profiles:save`
Creates or updates a profile.

```typescript
const result = await window.bridgeApi.saveProfile(profile);
// Returns: IpcResponse<{ profileId: number }>
```

### `profiles:delete`
Deletes a profile.

```typescript
const result = await window.bridgeApi.deleteProfile(1);
// Returns: IpcResponse
```

### `profiles:toggleActive`
Toggles a profile's active status.

```typescript
const result = await window.bridgeApi.toggleProfileActive(1);
// Returns: IpcResponse
```

---

## Job Operations

### `jobs:getRecent`
Retrieves recent jobs across all profiles.

```typescript
const result = await window.bridgeApi.getRecentJobs(10); // limit optional
// Returns: IpcResponse<IJob[]>
```

### `jobs:getByProfile`
Retrieves jobs for a specific profile.

```typescript
const result = await window.bridgeApi.getJobsByProfile(1);
// Returns: IpcResponse<IJob[]>
```

### `jobs:getById`
Retrieves a single job by ID.

```typescript
const result = await window.bridgeApi.getJobById(1);
// Returns: IpcResponse<IJob>
```

### `jobs:getByStatus`
Retrieves jobs by status.

```typescript
const result = await window.bridgeApi.getJobsByStatus("completed");
// Returns: IpcResponse<IJob[]>
```

### `jobs:getByDateRange`
Retrieves jobs within a date range (for calendar/invoicing).

```typescript
const result = await window.bridgeApi.getJobsByDateRange(
  profileId,
  "2025-01-01",
  "2025-01-31"
);
// Returns: IpcResponse<IJob[]>
```

### `jobs:getStats`
Gets job statistics for invoicing.

```typescript
const result = await window.bridgeApi.getJobStats(
  profileId,
  "2025-01-01",
  "2025-01-31"
);
// Returns: IpcResponse<{
//   totalJobs: number;
//   totalDuration: number;
//   completed: number;
//   failed: number;
// }>
```

---

## Dialog Operations

### `dialog:openFile`
Opens a file picker dialog.

```typescript
const result = await window.bridgeApi.openFile({
  title: "Select Audio File",
  filters: [{ name: "Audio", extensions: ["wav", "mp3"] }]
});
// Returns: IpcResponse<string | null>
```

### `dialog:openFiles`
Opens a multi-file picker dialog.

```typescript
const result = await window.bridgeApi.openFiles({
  title: "Select Files"
});
// Returns: IpcResponse<string[]>
```

### `dialog:openFolder`
Opens a folder picker dialog.

```typescript
const result = await window.bridgeApi.openFolder({
  title: "Select Output Folder"
});
// Returns: IpcResponse<string | null>
```

### `dialog:saveFile`
Opens a save file dialog.

```typescript
const result = await window.bridgeApi.saveFile({
  title: "Save As",
  defaultPath: "output.wav",
  filters: [{ name: "WAV", extensions: ["wav"] }]
});
// Returns: IpcResponse<string | null>
```

### `dialog:showMessage`
Shows a message box.

```typescript
const result = await window.bridgeApi.showMessage({
  type: "question",
  title: "Confirm",
  message: "Are you sure?",
  buttons: ["Cancel", "OK"]
});
// Returns: IpcResponse<number> (button index)
```

---

## Shell Operations

### `shell:showInFolder`
Opens the system file explorer to show a file.

```typescript
await window.bridgeApi.showInFolder("/path/to/file.wav");
```

### `shell:openExternal`
Opens a URL in the default browser.

```typescript
await window.bridgeApi.openExternal("https://example.com");
```

---

## Engine Control

### `engine:getStatus`
Gets the current engine status.

```typescript
const result = await window.bridgeApi.getEngineStatus();
// Returns: IpcResponse<{
//   running: boolean;
//   paused: boolean;
//   activeWatchers: number;
//   activePollers: number;
//   queueLength: number;
// }>
```

### `engine:pause`
Pauses the processing engine.

```typescript
await window.bridgeApi.pauseEngine();
```

### `engine:resume`
Resumes the processing engine.

```typescript
await window.bridgeApi.resumeEngine();
```

### `engine:reloadProfile`
Reloads a profile's watchers/pollers.

```typescript
await window.bridgeApi.reloadProfile(profileId);
```

### `engine:triggerScan`
Manually triggers a folder scan.

```typescript
await window.bridgeApi.triggerScan(profileId);
```

### `engine:triggerPoll`
Manually triggers an FTP poll.

```typescript
await window.bridgeApi.triggerPoll(profileId);
```

---

## Type Definitions

### IShowProfile

```typescript
interface IShowProfile {
  id: number;
  name: string;
  active: boolean;
  source: SourceConfig;
  audio: AudioProcessingConfig;
  metadata: MetadataConfig;
  export: ExportConfig;
  promo: PromoConfig;
}
```

### IJob

```typescript
interface IJob {
  id: number;
  profileId: number;
  filename: string;
  durationSeconds: number | null;
  status: "pending" | "processing" | "completed" | "failed";
  timestamp: string;
  metadata?: Record<string, unknown>;
  errorMessage?: string;
}
```

See `src/shared/types.ts` for complete type definitions.

---

## Weather Location Operations

### `weather:resolveGridpoint`
Resolves the NWS gridpoint forecast URL for a point and saves it to weather
settings. Backs both the map's "Set forecast point" action and Coordinates mode.

```typescript
const result = await window.bridgeApi.weatherResolveGridpoint(44.16, -94.0);
// Returns: IpcResponse<string>  (the gridpoint forecast URL)
```

Errors are written for a user who typed a location, not for a log reader:

| Condition | Message |
|---|---|
| HTTP 404 | Outside NWS coverage, which serves the US and its territories only. |
| 200, no forecast URL | NWS has no forecast grid there (e.g. American Samoa); alerts may still work. |

### `weather:resolveCounty`
Resolves the NWS **county** (C-type) zone containing a point. Backs
click-to-add-coverage on the map.

```typescript
const result = await window.bridgeApi.weatherResolveCounty(44.16, -94.0);
// Returns: IpcResponse<AlertCounty>  → { zoneId: "MNC013", name: "Blue Earth", state: "MN" }
```

County zones are stored rather than public (Z) zones because a station thinks
in counties, and NWS resolves C→Z server-side when alerts are queried — so no
coverage is lost.

### `weather:countyGeometry`
Returns a county zone's GeoJSON polygon for map display (~23 KB each). Cached in
`nwsClient` for the process lifetime, so calling it per selected county on every
map open is cheap.

```typescript
const result = await window.bridgeApi.weatherCountyGeometry("MNC013");
// Returns: IpcResponse<{ type: string; coordinates: unknown }>
```

---

## Adding New Handlers

1. **Create handler function** in the appropriate file under `src/main/ipc/`:
   ```typescript
   ipcMain.handle("domain:action", async (_event, ...args) => {
     // Implementation
     return { success: true, data: result };
   });
   ```

2. **Register handler** in `src/main/ipc/index.ts`

3. **Expose in preload** (`src/main/preload.ts`):
   ```typescript
   domainAction: (...args) => ipcRenderer.invoke("domain:action", ...args),
   ```

4. **Add type declaration** in `src/renderer/types.d.ts`
