/**
 * secretStore - encrypts secrets at rest using Electron's safeStorage.
 *
 * On Windows this uses DPAPI: ciphertext is bound to the OS user account, so
 * values encrypted here can only be decrypted by the same Windows user on the
 * same machine. That's the right property for passwords sitting in
 * bridge.sqlite / settings.json — and the reason profile export bundles strip
 * passwords instead of carrying ciphertext (it would be useless elsewhere).
 *
 * Storage format: "enc1:<base64>". The prefix lets decryptSecret distinguish
 * encrypted values from legacy plaintext (pre-encryption databases), which
 * pass through unchanged and get encrypted on their next save.
 */
import { safeStorage } from "electron";

const ENC_PREFIX = "enc1:";

let warnedUnavailable = false;

/** True when the value carries this module's encryption marker. */
export const isEncryptedSecret = (value: string): boolean => value.startsWith(ENC_PREFIX);

/**
 * Encrypts a secret for storage. Best-effort by design:
 * - empty values and already-encrypted values pass through unchanged
 * - if OS encryption is unavailable (rare on Windows; e.g. some server
 *   sessions), the plaintext is returned with a warning rather than losing
 *   the credential and silently breaking FTP polling
 */
export const encryptSecret = (plain: string): string => {
  if (!plain) return plain;
  if (isEncryptedSecret(plain)) return plain;

  try {
    if (!safeStorage.isEncryptionAvailable()) {
      if (!warnedUnavailable) {
        warnedUnavailable = true;
        console.warn(
          "[SecretStore] OS-level encryption unavailable — secrets will be stored in plaintext"
        );
      }
      return plain;
    }
    return ENC_PREFIX + safeStorage.encryptString(plain).toString("base64");
  } catch (error) {
    console.warn("[SecretStore] Failed to encrypt secret, storing plaintext:", error);
    return plain;
  }
};

/**
 * Decrypts a stored secret.
 * - unmarked values are legacy plaintext and pass through unchanged
 * - undecryptable values (userData copied to another machine/user, corrupt
 *   data) return "" so downstream code prompts for re-entry — raw ciphertext
 *   must never be sent to an FTP/SMTP server as if it were a password
 */
export const decryptSecret = (stored: string): string => {
  if (!stored) return stored;
  if (!isEncryptedSecret(stored)) return stored;

  try {
    return safeStorage.decryptString(Buffer.from(stored.slice(ENC_PREFIX.length), "base64"));
  } catch (error) {
    console.error(
      "[SecretStore] Failed to decrypt secret (userData copied from another machine/user?). " +
        "The credential must be re-entered.",
      error
    );
    return "";
  }
};
