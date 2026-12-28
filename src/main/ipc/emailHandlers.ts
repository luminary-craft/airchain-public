/**
 * Email IPC Handlers - Manages email notification settings and testing.
 */
import { logger } from "../utils/logger";
import { ipcMain, app } from "electron";
import fs from "node:fs";
import path from "node:path";
import { getEmailService } from "../services/emailService";
import { encryptSecret } from "../utils/secretStore";
import type { EmailConfig, SmtpConfig } from "../../shared/types";

/**
 * Registers email-related IPC handlers.
 */
export const registerEmailHandlers = (): void => {
  // Get current email configuration (with masked password)
  ipcMain.handle("email:getConfig", async () => {
    try {
      const emailService = getEmailService();
      return { success: true, data: emailService.getConfig() };
    } catch (error) {
      logger.error("[Email] Failed to get config:", error);
      return { success: false, error: String(error) };
    }
  });

  // Save email configuration
  ipcMain.handle("email:saveConfig", async (_event, config: EmailConfig) => {
    try {
      const settingsPath = path.join(app.getPath("userData"), "settings.json");

      // Load existing settings
      let settings: Record<string, unknown> = {};
      if (fs.existsSync(settingsPath)) {
        const raw = fs.readFileSync(settingsPath, "utf8");
        settings = JSON.parse(raw) as Record<string, unknown>;
      }

      // Update email settings
      settings["email.enabled"] = config.enabled;
      settings["email.smtp.host"] = config.smtp.host;
      settings["email.smtp.port"] = config.smtp.port;
      settings["email.smtp.secure"] = config.smtp.secure;
      settings["email.smtp.user"] = config.smtp.user;

      // Only update password if it's not masked.
      // WHY encryptSecret: settings.json is plain JSON on disk; the password
      // is stored DPAPI-encrypted and decrypted by emailService on load.
      if (config.smtp.password && config.smtp.password !== "********") {
        settings["email.smtp.password"] = encryptSecret(config.smtp.password);
      }

      settings["email.notifications.recipients"] = JSON.stringify(config.notifications.recipients);
      settings["email.notifications.missedDeadline"] = config.notifications.missedDeadline;
      settings["email.notifications.processingErrors"] = config.notifications.processingErrors;

      // Save settings
      fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2));

      // Reload the email service config
      const emailService = getEmailService();
      emailService.reloadConfig();

      logger.info("[Email] Configuration saved");
      return { success: true };
    } catch (error) {
      logger.error("[Email] Failed to save config:", error);
      return { success: false, error: String(error) };
    }
  });

  // Test SMTP connection
  ipcMain.handle("email:testConnection", async (_event, smtpConfig?: SmtpConfig) => {
    try {
      const emailService = getEmailService();
      const result = await emailService.testConnection(smtpConfig);
      return { success: result.success, message: result.message };
    } catch (error) {
      logger.error("[Email] Test connection failed:", error);
      return { success: false, message: String(error) };
    }
  });

  // Send test email
  ipcMain.handle("email:sendTestEmail", async (_event, recipient: string) => {
    try {
      const emailService = getEmailService();
      const result = await emailService.sendTestEmail(recipient);
      return { success: result.success, message: result.message };
    } catch (error) {
      logger.error("[Email] Failed to send test email:", error);
      return { success: false, message: String(error) };
    }
  });
};
