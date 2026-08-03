// Minimal ambient declarations for the two runtime dependencies that ship no
// types and whose @types packages are not installed in this workspace.
//
// Without these, `noImplicitAny` cannot be enabled for this service: TS7016
// makes both modules implicitly `any`, which silently downgraded
// `import type { SendMailOptions } from 'nodemailer'` in reports.service.ts to
// `any` — an annotation that looked like it typed the outbound email payload
// and proved nothing.
//
// These declare ONLY the surface this service actually calls. They are not a
// substitute for @types/nodemailer / @types/pdfkit; if a new member is needed,
// add it here (and check it against the installed package version) rather than
// widening anything back to `any`.
//
// Deliberately `.ts`, not `.d.ts`: the root .eslintrc.cjs excludes `**/*.d.ts`
// from the only override that sets the TypeScript parser, so a `.d.ts` here is
// parsed by espree and fails the lint gate on `declare module`. `services/alerts`
// works around the same hole with a service-local .eslintrc.js that also switches
// `no-explicit-any` off for the whole service; a `.ts` file needs no config and
// weakens no rule.

declare module 'nodemailer' {
  export interface Attachment {
    filename?: string;
    content?: Buffer | string;
    contentType?: string;
  }

  export interface SendMailOptions {
    from?: string;
    to?: string | string[];
    subject?: string;
    html?: string;
    text?: string;
    attachments?: Attachment[];
  }

  export interface SentMessageInfo {
    messageId?: string;
    accepted?: string[];
    rejected?: string[];
    response?: string;
  }

  export interface Transporter {
    sendMail(options: SendMailOptions): Promise<SentMessageInfo>;
  }

  export interface TransportOptions {
    host: string;
    port: number;
    secure: boolean;
    auth: { user: string; pass: string };
  }

  export function createTransport(options: TransportOptions): Transporter;

  const nodemailer: { createTransport: typeof createTransport };
  export default nodemailer;
}

declare module 'pdfkit' {
  import type { Readable } from 'stream';

  export interface PDFDocumentOptions {
    size?: string | [number, number];
    margin?: number;
    bufferPages?: boolean;
  }

  export interface PDFTextOptions {
    width?: number;
    lineGap?: number;
    continued?: boolean;
  }

  export interface PDFDocumentInfo {
    Title?: string;
    Author?: string;
    Subject?: string;
  }

  export default class PDFDocument extends Readable {
    constructor(options?: PDFDocumentOptions);
    readonly info: PDFDocumentInfo;
    font(name: string): this;
    fontSize(size: number): this;
    fillColor(color: string): this;
    text(text: string, options?: PDFTextOptions): this;
    moveDown(lines?: number): this;
    end(): void;
  }
}
