/**
 * How to re-trigger ingest for a profile after clearing its state.
 *
 * There are two ingest mechanisms and they are not interchangeable: remote
 * profiles (ftp/sftp) are driven by a poller, folder profiles by a watcher.
 * Calling the wrong one does not fail — it silently does nothing, which is
 * indistinguishable from success at the IPC layer.
 *
 * That is not hypothetical: engine:retryDownload called triggerPoll() for every
 * profile, so "Retry stuck file" on a folder-watch show cleared the download
 * history, re-polled a poller that does not exist, and returned success while
 * the file sat unprocessed. engine:forceRedownload had the correct dispatch;
 * retryDownload did not. Keeping the rule in one module is the point of this
 * file — see src/test/retrigger.test.ts.
 */

/** Which ingest mechanism re-processes a profile's files. */
export type RetriggerKind = "scan" | "poll";

/**
 * The ingest entry points this module needs.
 *
 * Structural rather than importing ProfileEngine: it keeps the dispatch
 * testable with a fake, and avoids a cycle between engine and ipc modules.
 */
export interface IngestTriggers {
  /** Re-walk a watched folder and dispatch anything matching. */
  triggerScan(profileId: number): Promise<number>;
  /** Run the FTP/SFTP poller for a profile. */
  triggerPoll(profileId: number): Promise<unknown>;
}

/**
 * Map a profile's source type to its ingest mechanism.
 *
 * @param sourceType - profile.source.type ("folder" | "ftp" | "sftp" | …).
 * @returns "scan" for folder-watch profiles, "poll" for everything else.
 *   WHY poll is the default: it was the original unconditional behaviour, so
 *   an unrecognised source type keeps working exactly as it did before.
 */
export function retriggerKindFor(sourceType: string | undefined): RetriggerKind {
  return sourceType === "folder" ? "scan" : "poll";
}

/**
 * Re-trigger ingest for a profile using the correct mechanism.
 *
 * Deliberately does NOT swallow errors: a re-trigger that fails must surface,
 * because silent success is the failure mode this module exists to prevent.
 *
 * @param engine - the running ProfileEngine (or any IngestTriggers).
 * @param profileId - profile to re-trigger.
 * @param sourceType - that profile's source.type.
 * @returns which mechanism was used, for logging.
 */
export async function retriggerIngest(
  engine: IngestTriggers,
  profileId: number,
  sourceType: string | undefined
): Promise<RetriggerKind> {
  const kind = retriggerKindFor(sourceType);
  if (kind === "scan") {
    await engine.triggerScan(profileId);
  } else {
    await engine.triggerPoll(profileId);
  }
  return kind;
}
