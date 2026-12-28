/**
 * EmailService - Sends email notifications for missed deadlines and processing errors.
 *
 * Features:
 * - SMTP email sending using nodemailer
 * - Rate limiting to prevent spam
 * - Support for multiple recipients
 * - Connection testing
 */
import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";
import fs from "node:fs";
import path from "node:path";
import { app } from "electron";
import { decryptSecret } from "../utils/secretStore";
import type { EmailConfig, SmtpConfig, IShowProfile } from "../../shared/types";

interface RateLimitState {
  missedDeadline: Record<string, number>; // "profileId:date" -> timestamp
  processingError: Record<string, number>; // "profileId" -> timestamp
}

const DEFAULT_EMAIL_CONFIG: EmailConfig = {
  enabled: false,
  smtp: {
    host: "",
    port: 587,
    secure: false,
    user: "",
    password: "",
  },
  notifications: {
    recipients: [],
    missedDeadline: true,
    processingErrors: true,
  },
};

// Rate limit: 1 missed deadline email per profile per day
const MISSED_DEADLINE_COOLDOWN_MS = 24 * 60 * 60 * 1000;
// Rate limit: 1 processing error email per profile per hour
const PROCESSING_ERROR_COOLDOWN_MS = 60 * 60 * 1000;

export class EmailService {
  private transporter: Transporter | null = null;
  private config: EmailConfig;
  private rateLimitState: RateLimitState = {
    missedDeadline: {},
    processingError: {},
  };

  constructor() {
    this.config = this.loadConfig();
    this.initTransporter();
  }

  /**
   * Loads email configuration from settings.json.
   */
  private loadConfig(): EmailConfig {
    try {
      const settingsPath = path.join(app.getPath("userData"), "settings.json");
      if (!fs.existsSync(settingsPath)) {
        return { ...DEFAULT_EMAIL_CONFIG };
      }

      const raw = fs.readFileSync(settingsPath, "utf8");
      const settings = JSON.parse(raw) as Record<string, unknown>;

      return {
        enabled: Boolean(settings["email.enabled"]),
        smtp: {
          host: String(settings["email.smtp.host"] || ""),
          port: Number(settings["email.smtp.port"]) || 587,
          secure: Boolean(settings["email.smtp.secure"]),
          user: String(settings["email.smtp.user"] || ""),
          // WHY decryptSecret: stored DPAPI-encrypted since the safeStorage
          // work; legacy plaintext values pass through unchanged.
          password: decryptSecret(String(settings["email.smtp.password"] || "")),
        },
        notifications: {
          recipients: this.parseRecipients(settings["email.notifications.recipients"]),
          missedDeadline: settings["email.notifications.missedDeadline"] !== false,
          processingErrors: settings["email.notifications.processingErrors"] !== false,
        },
      };
    } catch (error) {
      console.warn("[EmailService] Failed to load config:", error);
      return { ...DEFAULT_EMAIL_CONFIG };
    }
  }

  /**
   * Parses recipients from settings (can be string or array).
   */
  private parseRecipients(raw: unknown): string[] {
    if (Array.isArray(raw)) {
      return raw.filter((r) => typeof r === "string" && r.includes("@"));
    }
    if (typeof raw === "string") {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.filter((r) => typeof r === "string" && r.includes("@"));
        }
      } catch {
        // Not JSON, treat as comma-separated
        return raw
          .split(",")
          .map((s) => s.trim())
          .filter((s) => s.includes("@"));
      }
    }
    return [];
  }

  /**
   * Initializes the nodemailer transporter.
   */
  private initTransporter(): void {
    if (!this.config.enabled || !this.config.smtp.host) {
      this.transporter = null;
      return;
    }

    try {
      this.transporter = nodemailer.createTransport({
        host: this.config.smtp.host,
        port: this.config.smtp.port,
        secure: this.config.smtp.secure,
        auth: {
          user: this.config.smtp.user,
          pass: this.config.smtp.password,
        },
      });
    } catch (error) {
      console.error("[EmailService] Failed to create transporter:", error);
      this.transporter = null;
    }
  }

  /**
   * Reloads the configuration and reinitializes the transporter.
   */
  reloadConfig(): void {
    this.config = this.loadConfig();
    this.initTransporter();
    console.log("[EmailService] Configuration reloaded");
  }

  /**
   * Returns whether email notifications are enabled.
   */
  isEnabled(): boolean {
    return this.config.enabled && this.transporter !== null;
  }

  /**
   * Returns the current configuration (with password masked).
   */
  getConfig(): EmailConfig {
    return {
      ...this.config,
      smtp: {
        ...this.config.smtp,
        password: this.config.smtp.password ? "********" : "",
      },
    };
  }

  /**
   * Sends an alert for an application-level (uncaught) error.
   *
   * WHY: On an unattended production machine the error handler suppresses
   * modal dialogs; this is the channel someone actually monitors. Rate
   * limiting is owned by the caller (ErrorReportGate), so this method only
   * checks configuration and sends.
   */
  async sendAppErrorAlert(context: string, errorMessage: string): Promise<void> {
    if (!this.isEnabled()) return;
    // WHY processingErrors pref: it is the existing "email me about errors"
    // toggle; app-level crashes are the most severe member of that category.
    if (!this.config.notifications.processingErrors) return;
    if (this.config.notifications.recipients.length === 0) return;

    try {
      await this.transporter!.sendMail({
        from: this.config.smtp.user,
        to: this.config.notifications.recipients.join(", "),
        subject: `[Airchain] Application Error (${context})`,
        text: `
APPLICATION ERROR

Where: ${context}
Time: ${new Date().toLocaleString()}

Error:
${errorMessage}

The application is still running, but this error was not handled and may
indicate a problem that needs attention. Please check the application logs.

---
This alert was sent automatically by Airchain.
        `.trim(),
      });
      console.log(`[EmailService] Sent application error alert (${context})`);
    } catch (error) {
      // WHY swallow: this is called from the global error handler — throwing
      // here would recurse into the very handler that called us.
      console.error("[EmailService] Failed to send application error alert:", error);
    }
  }

  /**
   * Tests the SMTP connection.
   */
  async testConnection(smtpConfig?: SmtpConfig): Promise<{ success: boolean; message: string }> {
    const testConfig = smtpConfig || this.config.smtp;

    if (!testConfig.host) {
      return { success: false, message: "SMTP host is not configured" };
    }

    try {
      const testTransporter = nodemailer.createTransport({
        host: testConfig.host,
        port: testConfig.port,
        secure: testConfig.secure,
        auth: {
          user: testConfig.user,
          pass: testConfig.password,
        },
      });

      await testTransporter.verify();
      testTransporter.close();

      return { success: true, message: "Connection successful" };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      return { success: false, message: `Connection failed: ${msg}` };
    }
  }

  /**
   * Sends a test email to verify the configuration.
   */
  async sendTestEmail(recipient: string): Promise<{ success: boolean; message: string }> {
    if (!this.transporter) {
      return { success: false, message: "Email is not configured or disabled" };
    }

    try {
      await this.transporter.sendMail({
        from: this.config.smtp.user,
        to: recipient,
        subject: "Airchain - Test Email",
        text: "This is a test email from the Airchain audio processing system.\n\nIf you received this email, your notification settings are configured correctly.",
        html: `
          <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
            <h2 style="color: #00d9ff;">Airchain - Test Email</h2>
            <p>This is a test email from the Airchain audio processing system.</p>
            <p>If you received this email, your notification settings are configured correctly.</p>
            <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;" />
            <p style="color: #666; font-size: 12px;">This email was sent automatically by Airchain.</p>
          </div>
        `,
      });

      return { success: true, message: "Test email sent successfully" };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      return { success: false, message: `Failed to send test email: ${msg}` };
    }
  }

  /**
   * Sends an alert for a missed delivery deadline.
   */
  async sendMissedDeadlineAlert(
    profile: IShowProfile,
    airdate: string,
    deadline: Date
  ): Promise<void> {
    if (!this.isEnabled()) return;
    if (!this.config.notifications.missedDeadline) return;
    if (this.config.notifications.recipients.length === 0) return;

    // Rate limit check
    const key = `${profile.id}:${airdate}`;
    const lastSent = this.rateLimitState.missedDeadline[key];
    if (lastSent && Date.now() - lastSent < MISSED_DEADLINE_COOLDOWN_MS) {
      console.log(`[EmailService] Skipping missed deadline alert (rate limited): ${key}`);
      return;
    }

    try {
      await this.transporter!.sendMail({
        from: this.config.smtp.user,
        to: this.config.notifications.recipients.join(", "),
        subject: `[Airchain] Missed Deadline: ${profile.name} (${airdate})`,
        text: `
MISSED DELIVERY DEADLINE

Show: ${profile.name}
Airdate: ${airdate}
Deadline: ${deadline.toLocaleString()}

No file has been processed for this show's scheduled airdate.
The delivery deadline has passed.

Please check the source folder/FTP and ensure the file is available.

---
This alert was sent automatically by Airchain.
        `.trim(),
        html: `
          <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
            <h2 style="color: #e74c3c;">Missed Delivery Deadline</h2>
            <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
              <tr>
                <td style="padding: 8px; border-bottom: 1px solid #eee; font-weight: bold;">Show:</td>
                <td style="padding: 8px; border-bottom: 1px solid #eee;">${profile.name}</td>
              </tr>
              <tr>
                <td style="padding: 8px; border-bottom: 1px solid #eee; font-weight: bold;">Airdate:</td>
                <td style="padding: 8px; border-bottom: 1px solid #eee;">${airdate}</td>
              </tr>
              <tr>
                <td style="padding: 8px; border-bottom: 1px solid #eee; font-weight: bold;">Deadline:</td>
                <td style="padding: 8px; border-bottom: 1px solid #eee;">${deadline.toLocaleString()}</td>
              </tr>
            </table>
            <p>No file has been processed for this show's scheduled airdate.</p>
            <p>The delivery deadline has passed.</p>
            <p style="background: #fff3cd; padding: 12px; border-radius: 4px; border-left: 4px solid #ffc107;">
              Please check the source folder/FTP and ensure the file is available.
            </p>
            <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;" />
            <p style="color: #666; font-size: 12px;">This alert was sent automatically by Airchain.</p>
          </div>
        `,
      });

      this.rateLimitState.missedDeadline[key] = Date.now();
      console.log(`[EmailService] Sent missed deadline alert for ${profile.name} (${airdate})`);
    } catch (error) {
      console.error("[EmailService] Failed to send missed deadline alert:", error);
    }
  }

  /**
   * Sends an alert for a processing error.
   */
  async sendProcessingErrorAlert(
    profile: IShowProfile,
    filename: string,
    error: string
  ): Promise<void> {
    if (!this.isEnabled()) return;
    if (!this.config.notifications.processingErrors) return;
    if (this.config.notifications.recipients.length === 0) return;

    // Rate limit check
    const key = String(profile.id);
    const lastSent = this.rateLimitState.processingError[key];
    if (lastSent && Date.now() - lastSent < PROCESSING_ERROR_COOLDOWN_MS) {
      console.log(`[EmailService] Skipping processing error alert (rate limited): ${key}`);
      return;
    }

    try {
      await this.transporter!.sendMail({
        from: this.config.smtp.user,
        to: this.config.notifications.recipients.join(", "),
        subject: `[Airchain] Processing Error: ${profile.name}`,
        text: `
PROCESSING ERROR

Show: ${profile.name}
File: ${filename}
Time: ${new Date().toLocaleString()}

Error:
${error}

Please check the application logs for more details.

---
This alert was sent automatically by Airchain.
        `.trim(),
        html: `
          <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
            <h2 style="color: #e74c3c;">Processing Error</h2>
            <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
              <tr>
                <td style="padding: 8px; border-bottom: 1px solid #eee; font-weight: bold;">Show:</td>
                <td style="padding: 8px; border-bottom: 1px solid #eee;">${profile.name}</td>
              </tr>
              <tr>
                <td style="padding: 8px; border-bottom: 1px solid #eee; font-weight: bold;">File:</td>
                <td style="padding: 8px; border-bottom: 1px solid #eee;">${filename}</td>
              </tr>
              <tr>
                <td style="padding: 8px; border-bottom: 1px solid #eee; font-weight: bold;">Time:</td>
                <td style="padding: 8px; border-bottom: 1px solid #eee;">${new Date().toLocaleString()}</td>
              </tr>
            </table>
            <div style="background: #f8d7da; padding: 12px; border-radius: 4px; border-left: 4px solid #dc3545; font-family: monospace; white-space: pre-wrap;">
${error}
            </div>
            <p style="margin-top: 16px;">Please check the application logs for more details.</p>
            <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;" />
            <p style="color: #666; font-size: 12px;">This alert was sent automatically by Airchain.</p>
          </div>
        `,
      });

      this.rateLimitState.processingError[key] = Date.now();
      console.log(`[EmailService] Sent processing error alert for ${profile.name}`);
    } catch (error) {
      console.error("[EmailService] Failed to send processing error alert:", error);
    }
  }
}

// Singleton instance
let emailServiceInstance: EmailService | null = null;

export const getEmailService = (): EmailService => {
  if (!emailServiceInstance) {
    emailServiceInstance = new EmailService();
  }
  return emailServiceInstance;
};
