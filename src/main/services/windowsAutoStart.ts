/**
 * Windows launch-at-login, written directly to the Run key.
 *
 * WHY not app.setLoginItemSettings(): Electron writes the executable path
 * UNQUOTED. Combined with a path containing a space and a trailing argument —
 *
 *     C:\Users\Jane Doe\...\Airchain.exe --hidden
 *
 * — Windows cannot determine where the path ends and silently declines to
 * launch at logon. No error, no event, nothing in any log: the machine simply
 * never comes back after a reboot.
 *
 * Verified on real hardware. Unquoted: no launch (process started 5m41s after
 * logon, i.e. by hand, and the --hidden marker was absent from the log).
 * Identical value quoted: launched 76s after logon with the marker present.
 *
 * Writing the key here means the exact bytes are ours, `reg query` tells us
 * precisely what is registered, and the read-back can no longer disagree with
 * the write (which was a separate bug earlier in this feature's life).
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";

/**
 * Registry value name.
 *
 * WHY hardcoded rather than derived from app.getName(): this is the exact name
 * Electron's own API used, so we overwrite that entry instead of leaving a
 * duplicate behind on machines upgrading from an earlier build.
 */
const RUN_VALUE_NAME = "electron.app.Airchain";

/** Quotes a token only when it needs it. */
const quoteIfNeeded = (token: string): string =>
  /\s/.test(token) ? `"${token}"` : token;

/**
 * Builds the command line to store in the Run key.
 *
 * The executable is ALWAYS quoted, even when its path has no spaces: one code
 * path, and no way to regress into the unquoted form that caused the bug.
 *
 * @param exePath - absolute path to the executable
 * @param args    - command-line arguments
 * @throws when exePath is empty — a blank command would register a Run entry
 *         that silently does nothing
 */
export function buildRunCommand(exePath: string, args: readonly string[]): string {
  if (!exePath || !exePath.trim()) {
    throw new Error("buildRunCommand: exePath is required");
  }
  const quotedArgs = args.map(quoteIfNeeded);
  return [`"${exePath}"`, ...quotedArgs].join(" ");
}

/**
 * Whether a stored Run value launches `exePath`.
 *
 * Accepts the legacy unquoted form as well as the quoted one: an entry written
 * by the previous Electron-based code must still read as "registered", or the
 * UI reports OFF and the operator toggles it pointlessly.
 *
 * @param value   - raw registry value, or null when absent
 * @param exePath - executable this app expects to be registered
 */
export function isRunCommandFor(value: string | null | undefined, exePath: string): boolean {
  if (!value || !value.trim() || !exePath) return false;

  const trimmed = value.trim();

  // Quoted form: the executable is everything inside the leading quotes.
  if (trimmed.startsWith('"')) {
    const end = trimmed.indexOf('"', 1);
    if (end === -1) return false;
    return trimmed.slice(1, end).toLowerCase() === exePath.toLowerCase();
  }

  // Unquoted legacy form. The path is ambiguous by definition — that is the
  // bug — so match by checking the value starts with the expected path and is
  // followed by a separator or end-of-string.
  const lower = trimmed.toLowerCase();
  const target = exePath.toLowerCase();
  if (!lower.startsWith(target)) return false;
  const next = trimmed.charAt(target.length);
  return next === "" || next === " ";
}

/** Reads the current Run value, or null when the entry does not exist. */
export async function readRunValue(): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("reg", ["query", RUN_KEY, "/v", RUN_VALUE_NAME], {
      windowsHide: true,
    });
    const line = stdout.split(/\r?\n/).find((l) => l.includes(RUN_VALUE_NAME));
    if (!line) return null;
    // Format: "    <name>    REG_SZ    <value>"
    const match = line.match(/REG_SZ\s+(.*)$/);
    return match ? match[1].trim() : null;
  } catch {
    // reg exits non-zero when the value is absent — that is "not registered",
    // not an error worth surfacing.
    return null;
  }
}

/** Creates or replaces the Run entry. */
export async function writeRunValue(command: string): Promise<void> {
  await execFileAsync(
    "reg",
    ["add", RUN_KEY, "/v", RUN_VALUE_NAME, "/t", "REG_SZ", "/d", command, "/f"],
    { windowsHide: true }
  );
}

/** Removes the Run entry. Succeeds when it was already absent. */
export async function deleteRunValue(): Promise<void> {
  try {
    await execFileAsync("reg", ["delete", RUN_KEY, "/v", RUN_VALUE_NAME, "/f"], {
      windowsHide: true,
    });
  } catch {
    // Already gone is the desired end state.
  }
}
