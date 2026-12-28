/**
 * Anonymous-FTP credential resolution, shared by the UI and the transports.
 *
 * WHY this exists: the browse modal hard-required a username, so a public FTP
 * needing no login could not be configured — while FtpPoller was already
 * defaulting to "anonymous" when credentials were absent. Two layers disagreed
 * about whether a blank username was legal. This is the single answer.
 */

/** The conventional username for unauthenticated FTP. */
export const ANONYMOUS_USER = "anonymous";

/**
 * Resolve the username to send.
 *
 * @param user - what the profile stored, which may be blank for a public host.
 * @returns the trimmed username, or "anonymous" when none was supplied.
 */
export function resolveFtpUser(user: string | undefined | null): string {
  const trimmed = (user ?? "").trim();
  return trimmed.length > 0 ? trimmed : ANONYMOUS_USER;
}
