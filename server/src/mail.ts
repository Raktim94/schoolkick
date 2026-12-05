import nodemailer from 'nodemailer';

/** Outgoing mail. Configure with SMTP_URL (for example smtps://user:pass@smtp.example.com:465) and MAIL_FROM. Without it nothing is sent. */
export type Mailer = { configured: boolean; send: (to: string, subject: string, text: string) => Promise<void> };
export function mailerFromEnv(env: NodeJS.ProcessEnv = process.env): Mailer {
  if (!env.SMTP_URL) return { configured: false, send: async () => { /* not configured */ } };
  const t = nodemailer.createTransport(env.SMTP_URL);
  const from = env.MAIL_FROM ?? 'SchoolKick <no-reply@localhost>';
  return { configured: true, send: async (to, subject, text) => { await t.sendMail({ from, to, subject, text }); } };
}
