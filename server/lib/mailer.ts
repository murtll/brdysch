import { createTransport, type SentMessageInfo, type Transporter } from "nodemailer";
import { config } from "./config";

export interface MailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
  cid: string;
}

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  attachments?: MailAttachment[];
}

export function isMailConfigured(): boolean {
  return config.smtp.host.length > 0;
}

const SMTP_TIMEOUT_MS = 15_000;

let transport: Transporter | null = null;

function describeSmtp(): string {
  return `host=${config.smtp.host} port=${config.smtp.port} secure=${config.smtp.secure} requireTls=${config.smtp.requireTls} user=${config.smtp.user === "" ? "(none)" : config.smtp.user} from=${config.smtp.from}`;
}

function describeMailError(error: unknown): string {
  if (typeof error !== "object" || error === null) return String(error);
  const e = error as { code?: unknown; command?: unknown; response?: unknown; message?: unknown };
  return [
    `code=${String(e.code ?? "")}`,
    `command=${String(e.command ?? "")}`,
    `response=${typeof e.response === "string" ? e.response : JSON.stringify(e.response ?? null)}`,
    `message=${String(e.message ?? "")}`,
  ].join(" ");
}

/** Startup visibility: which mail mode the process is actually running in. */
export function logMailMode(): void {
  if (isMailConfigured()) console.info(`[mail] smtp enabled: ${describeSmtp()}`);
  else if (config.nodeEnv === "production") console.error("[mail] SMTP_HOST is not set — registration will fail");
  else console.info("[mail] SMTP not configured — confirmation codes are printed to this log");
}

/**
 * Sends mail over SMTP when SMTP_HOST is set. Without SMTP a development/test server prints the
 * message to the log instead (so codes are readable locally); production refuses to pretend it sent.
 */
export async function sendMail(message: MailMessage): Promise<void> {
  if (!isMailConfigured()) {
    if (config.nodeEnv === "production") throw new Error("SMTP is not configured (set SMTP_HOST and friends)");
    console.info(`[mail:dev] to=${message.to} subject=${message.subject}\n${message.text}`);
    return;
  }
  transport ??= createTransport({
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.secure,
    // STARTTLS (port 587) must succeed before credentials are sent; never fall back to plaintext.
    requireTLS: !config.smtp.secure && config.smtp.requireTls,
    connectionTimeout: SMTP_TIMEOUT_MS,
    greetingTimeout: SMTP_TIMEOUT_MS,
    socketTimeout: SMTP_TIMEOUT_MS,
    logger: true,
    debug: config.nodeEnv !== "production",
    ...(config.smtp.user === "" ? {} : { auth: { user: config.smtp.user, pass: config.smtp.pass } }),
  });

  const startedAt = Date.now();
  console.info(`[mail] sending to=${message.to} via ${describeSmtp()}`);
  let info: SentMessageInfo;
  try {
    info = await transport.sendMail({ from: config.smtp.from, ...message });
  } catch (error) {
    console.error(
      `[mail] send failed to=${message.to} after ${Date.now() - startedAt}ms: ${describeMailError(error)}`,
      error,
    );
    throw error;
  }
  console.info(
    `[mail] sent to=${message.to} in ${Date.now() - startedAt}ms messageId=${String(info?.messageId ?? "")} accepted=${JSON.stringify(info?.accepted ?? [])} rejected=${JSON.stringify(info?.rejected ?? [])} response=${String(info?.response ?? "")}`,
  );
}
