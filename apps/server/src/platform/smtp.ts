import nodemailer from 'nodemailer';
import type { MailTransport } from './mail.js';

/** SMTP transport from a URL (smtp:// with STARTTLS when offered, smtps:// for implicit TLS). */
export function createSmtpTransport(url: string | undefined): MailTransport | null {
  if (!url) return null;
  const transporter = nodemailer.createTransport(url);
  return {
    async send(message) {
      await transporter.sendMail(message);
    },
  };
}
