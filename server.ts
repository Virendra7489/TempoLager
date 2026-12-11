import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import nodemailer from 'nodemailer';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function loadFirebaseWebApiKey(): string {
  try {
    const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (!fs.existsSync(cfgPath)) return '';
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { apiKey?: string };
    return typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : '';
  } catch {
    return '';
  }
}

const FIREBASE_WEB_API_KEY = loadFirebaseWebApiKey();

interface RuntimeEmailConfig {
  emailFrom: string;
  adminAlertEmail: string;
}

const runtimeEmailConfig: RuntimeEmailConfig = {
  emailFrom: '',
  adminAlertEmail: '',
};

function sanitizeText(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function sanitizeHeaderLine(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.replace(/[\r\n]+/g, ' ').trim().slice(0, maxLen);
}

function sanitizeEmailAddr(val: unknown): string {
  if (typeof val !== 'string') return '';
  const cleaned = val.replace(/[\r\n\s]+/g, '').trim().toLowerCase().slice(0, 120);
  return EMAIL_REGEX.test(cleaned) ? cleaned : '';
}

function resolveEmailFrom(overrideFrom?: unknown): string {
  return (
    sanitizeEmailAddr(overrideFrom) ||
    runtimeEmailConfig.emailFrom ||
    sanitizeEmailAddr(process.env.EMAIL_FROM) ||
    sanitizeEmailAddr(process.env.SMTP_USER) ||
    ''
  );
}

function resolveAdminAlertEmail(): string {
  return (
    runtimeEmailConfig.adminAlertEmail ||
    sanitizeEmailAddr(process.env.ADMIN_ALERT_EMAIL) ||
    ''
  );
}

async function verifyFirebaseBearerToken(
  req: Request
): Promise<{ uid: string; email: string; emailVerified: boolean } | null> {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const idToken = match?.[1]?.trim();
  if (!idToken || !FIREBASE_WEB_API_KEY) return null;

  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_WEB_API_KEY)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const user = data.users?.[0];
    if (!user?.localId) return null;
    return {
      uid: user.localId,
      email: sanitizeEmailAddr(user.email),
      emailVerified: Boolean(user.emailVerified),
    };
  } catch {
    return null;
  }
}

function isEmailTransportConfigured(): boolean {
  const hasSmtp = Boolean(
    process.env.SMTP_HOST?.trim() &&
      process.env.SMTP_USER?.trim() &&
      process.env.SMTP_PASS?.trim()
  );
  const hasResend = Boolean(process.env.RESEND_API_KEY?.trim());
  return hasSmtp || hasResend;
}

async function sendEmailViaProvider(params: {
  to: string;
  subject: string;
  text: string;
  fromOverride?: string;
}): Promise<boolean> {
  if (!EMAIL_REGEX.test(params.to)) return false;

  const selectedFrom = resolveEmailFrom(params.fromOverride);
  const smtpHost = process.env.SMTP_HOST?.trim() || '';
  const smtpPort = Number(process.env.SMTP_PORT) || 587;
  const smtpUser = process.env.SMTP_USER?.trim() || '';
  const smtpPass = process.env.SMTP_PASS?.trim() || '';

  if (smtpHost && smtpUser && smtpPass) {
    try {
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port: smtpPort,
        secure: smtpPort === 465,
        auth: {
          user: smtpUser,
          pass: smtpPass,
        },
      });
      await transporter.sendMail({
        from: selectedFrom || smtpUser,
        replyTo: selectedFrom || undefined,
        to: params.to,
        subject: params.subject,
        text: params.text,
      });
      return true;
    } catch (err) {
      console.error('SMTP email send error:', err);
      return false;
    }
  }

  const resendKey = process.env.RESEND_API_KEY?.trim() || '';
  if (resendKey) {
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: selectedFrom || 'onboarding@resend.dev',
          reply_to: selectedFrom || undefined,
          to: [params.to],
          subject: params.subject,
          text: params.text,
        }),
      });
      return response.ok;
    } catch (err) {
      console.error('Resend email API error:', err);
      return false;
    }
  }

  return false;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/email/config', async (req: Request, res: Response) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    res.json({
      emailFrom: resolveEmailFrom(),
      adminAlertEmail: resolveAdminAlertEmail(),
    });
  });

  app.post('/api/email/config', async (req: Request, res: Response) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(403).json({ error: 'Verified administrator sign-in required.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const nextFrom = sanitizeEmailAddr(body.emailFrom);
    const nextAdminAlert = sanitizeEmailAddr(body.adminAlertEmail);

    if (nextFrom) {
      runtimeEmailConfig.emailFrom = nextFrom;
    }
    if (nextAdminAlert) {
      runtimeEmailConfig.adminAlertEmail = nextAdminAlert;
    }

    res.json({
      emailFrom: resolveEmailFrom(),
      adminAlertEmail: resolveAdminAlertEmail(),
    });
  });

  app.post('/api/email/late-alert', async (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const employeeName = sanitizeHeaderLine(body.employeeName, 80) || 'Employee';
    const department = sanitizeHeaderLine(body.department, 60);
    const date = sanitizeHeaderLine(body.date, 20);
    const clockIn = sanitizeHeaderLine(body.clockIn, 10);
    const shiftStart = sanitizeHeaderLine(body.shiftStart, 10);
    const minutesLate = Number.isFinite(Number(body.minutesLate))
      ? Math.max(1, Math.round(Number(body.minutesLate)))
      : 0;

    const employeeEmail = sanitizeEmailAddr(body.employeeEmail);
    const requestedFrom = sanitizeEmailAddr(body.emailFrom);
    const rawAdminEmails = Array.isArray(body.adminEmails) ? body.adminEmails : [];
    const activeAdminAlertEmail = resolveAdminAlertEmail();
    const resolvedFrom = resolveEmailFrom(requestedFrom);

    const adminEmailsSet = new Set<string>();
    for (const addr of rawAdminEmails) {
      const clean = sanitizeEmailAddr(addr);
      if (clean) adminEmailsSet.add(clean);
    }
    if (activeAdminAlertEmail) {
      adminEmailsSet.add(activeAdminAlertEmail);
    }

    const primaryAdminEmail = Array.from(adminEmailsSet)[0] || '';
    const lateDetail = minutesLate > 0 ? ` (${minutesLate} min late)` : '';
    const deptText = department ? ` (${department})` : '';

    const employeeSubject = `Late Arrival Notice — ${date} (${clockIn})`;
    const employeeText =
      `Hi ${employeeName},\n\n` +
      `You clocked in late on ${date} at ${clockIn} (Shift start: ${shiftStart})${lateDetail}.\n\n` +
      `— TempoLedger Attendance`;

    const adminSubject = `Late Arrival Alert: ${employeeName} (${clockIn} on ${date})`;
    const adminText =
      `Late Arrival Alert\n\n` +
      `Employee: ${employeeName}${deptText}\n` +
      `Date: ${date}\n` +
      `Clock In: ${clockIn}\n` +
      `Shift Start: ${shiftStart}` +
      `${minutesLate > 0 ? `\nDelay: ${minutesLate} min late` : ''}\n\n` +
      `— TempoLedger Attendance`;

    if (!isEmailTransportConfigured()) {
      res.json({
        configured: false,
        sentToEmployee: false,
        sentToAdmins: 0,
        resolvedEmailFrom: resolvedFrom,
        resolvedAdminEmail: primaryAdminEmail,
      });
      return;
    }

    const sentToEmployee = employeeEmail
      ? await sendEmailViaProvider({
          to: employeeEmail,
          subject: employeeSubject,
          text: employeeText,
          fromOverride: resolvedFrom,
        })
      : false;

    let sentToAdmins = 0;
    for (const adminEmail of adminEmailsSet) {
      const ok = await sendEmailViaProvider({
        to: adminEmail,
        subject: adminSubject,
        text: adminText,
        fromOverride: resolvedFrom,
      });
      if (ok) sentToAdmins += 1;
    }

    res.json({
      configured: true,
      sentToEmployee,
      sentToAdmins,
      resolvedEmailFrom: resolvedFrom,
      resolvedAdminEmail: primaryAdminEmail,
    });
  });

  app.post('/api/email/send', async (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const to = sanitizeEmailAddr(body.to);
    const subject = sanitizeHeaderLine(body.subject, 140);
    const message = sanitizeText(body.message, 2000);
    const senderName = sanitizeHeaderLine(body.senderName, 80) || 'TempoLedger Admin';
    const resolvedFrom = resolveEmailFrom(body.emailFrom);

    if (!to || !subject || !message) {
      res.status(400).json({
        configured: isEmailTransportConfigured(),
        sent: false,
        error: 'Valid recipient email, subject, and message are required.',
      });
      return;
    }

    if (!isEmailTransportConfigured()) {
      res.json({
        configured: false,
        sent: false,
        resolvedEmailFrom: resolvedFrom,
      });
      return;
    }

    const sent = await sendEmailViaProvider({
      to,
      subject,
      text: `${message}\n\n— ${senderName}`,
      fromOverride: resolvedFrom,
    });

    res.json({
      configured: true,
      sent,
      resolvedEmailFrom: resolvedFrom,
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Not found');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on port ${PORT}`);
  });
}

void startServer();
