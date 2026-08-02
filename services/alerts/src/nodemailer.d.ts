/**
 * `nodemailer` ships no type declarations and `@types/nodemailer` is not a
 * dependency of this workspace. Without this file the module resolves to `any`,
 * which means the whole SMTP path — `createTransport` options and every
 * `sendMail` argument — is unchecked, and `noImplicitAny` cannot be enabled for
 * the service at all.
 *
 * This declares only the surface `notification.service.ts` actually uses, taken
 * from the call sites in that file. It is deliberately narrow: reaching for
 * another nodemailer feature fails to compile until the shape is added here,
 * rather than silently returning `any` again. `sendMail` resolves to `unknown`
 * because the only thing read off the result (`messageId`) is already narrowed
 * by `NotificationService.providerMessageId`.
 */
declare module 'nodemailer' {
  export interface MailAttachment {
    filename?: string;
    content?: Buffer | string;
    contentType?: string;
  }

  export interface SendMailOptions {
    from?: string;
    to?: string | string[];
    subject?: string;
    text?: string;
    html?: string;
    attachments?: MailAttachment[];
  }

  export interface Transporter {
    sendMail(options: SendMailOptions): Promise<unknown>;
  }

  export interface TransportOptions {
    host?: string;
    port?: number;
    secure?: boolean;
    auth?: { user?: string; pass?: string };
  }

  export function createTransport(options: TransportOptions): Transporter;

  const nodemailer: { createTransport: typeof createTransport };
  export default nodemailer;
}
