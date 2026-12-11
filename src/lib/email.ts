import type { EmployeeProfile } from '../types';
import { parseTimeToMinutes, sanitizeEmail } from './validation';

const STORAGE_EMAIL_FROM_KEY = 'tempoledger_email_from';
const STORAGE_ADMIN_ALERT_KEY = 'tempoledger_admin_alert_email';

export interface EmailRoutingConfig {
  emailFrom: string;
  adminAlertEmail: string;
}

export interface LateEmailAlertBundle {
  employeeName: string;
  department: string;
  date: string;
  clockIn: string;
  shiftStart: string;
  minutesLate: number;
  employeeEmail: string;
  adminEmail: string;
  employeeSubject: string;
  employeeMessage: string;
  adminSubject: string;
  adminMessage: string;
  employeeMailtoUrl: string;
  adminMailtoUrl: string;
  autoSent: boolean;
  sentToEmployee: boolean;
  sentToAdmins: number;
}

export function getSavedEmailRoutingConfig(): EmailRoutingConfig {
  try {
    return {
      emailFrom: sanitizeEmail(window.localStorage.getItem(STORAGE_EMAIL_FROM_KEY) || ''),
      adminAlertEmail: sanitizeEmail(window.localStorage.getItem(STORAGE_ADMIN_ALERT_KEY) || ''),
    };
  } catch {
    return { emailFrom: '', adminAlertEmail: '' };
  }
}

export function persistEmailRoutingConfig(config: EmailRoutingConfig): void {
  try {
    const cleanFrom = sanitizeEmail(config.emailFrom);
    const cleanAdmin = sanitizeEmail(config.adminAlertEmail);
    if (cleanFrom) {
      window.localStorage.setItem(STORAGE_EMAIL_FROM_KEY, cleanFrom);
    }
    if (cleanAdmin) {
      window.localStorage.setItem(STORAGE_ADMIN_ALERT_KEY, cleanAdmin);
    }
  } catch {
    // Ignore storage unavailability
  }
}

export async function fetchServerEmailConfig(idToken: string): Promise<EmailRoutingConfig> {
  try {
    const res = await fetch('/api/email/config', {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!res.ok) return { emailFrom: '', adminAlertEmail: '' };
    const data = (await res.json()) as { emailFrom?: string; adminAlertEmail?: string };
    return {
      emailFrom: sanitizeEmail(data.emailFrom || ''),
      adminAlertEmail: sanitizeEmail(data.adminAlertEmail || ''),
    };
  } catch {
    return { emailFrom: '', adminAlertEmail: '' };
  }
}

export async function syncServerEmailConfig(
  idToken: string,
  config: EmailRoutingConfig
): Promise<EmailRoutingConfig> {
  const cleanFrom = sanitizeEmail(config.emailFrom);
  const cleanAdmin = sanitizeEmail(config.adminAlertEmail);
  try {
    const res = await fetch('/api/email/config', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        emailFrom: cleanFrom,
        adminAlertEmail: cleanAdmin,
      }),
    });
    if (!res.ok) return { emailFrom: cleanFrom, adminAlertEmail: cleanAdmin };
    const data = (await res.json()) as { emailFrom?: string; adminAlertEmail?: string };
    return {
      emailFrom: sanitizeEmail(data.emailFrom || '') || cleanFrom,
      adminAlertEmail: sanitizeEmail(data.adminAlertEmail || '') || cleanAdmin,
    };
  } catch {
    return { emailFrom: cleanFrom, adminAlertEmail: cleanAdmin };
  }
}

export function computeMinutesLate(clockIn: string, shiftStart: string): number {
  const inMin = parseTimeToMinutes(clockIn);
  const shiftMin = parseTimeToMinutes(shiftStart || '09:00');
  return Math.max(0, inMin - shiftMin);
}

export function buildMailtoUrl(toEmail: string, subject: string, body: string): string {
  const cleanEmail = sanitizeEmail(toEmail);
  const query = `subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  return cleanEmail ? `mailto:${encodeURIComponent(cleanEmail)}?${query}` : `mailto:?${query}`;
}

export function buildLateEmailMessages(params: {
  employeeName: string;
  department?: string;
  date: string;
  clockIn: string;
  shiftStart: string;
  minutesLate: number;
}): {
  employeeSubject: string;
  employeeMessage: string;
  adminSubject: string;
  adminMessage: string;
} {
  const lateNote = params.minutesLate > 0 ? ` (${params.minutesLate} min late)` : '';
  const deptText = params.department ? ` (${params.department})` : '';

  const employeeSubject = `Late Arrival Notice — ${params.date} (${params.clockIn})`;
  const employeeMessage = `Hi ${params.employeeName}, you clocked in late on ${params.date} at ${params.clockIn} (Shift start: ${params.shiftStart})${lateNote}.`;

  const adminSubject = `Late Arrival Alert: ${params.employeeName} (${params.clockIn} on ${params.date})`;
  const adminMessage = `Late Arrival Alert: ${params.employeeName}${deptText} clocked in at ${params.clockIn} on ${params.date} (Shift start: ${params.shiftStart})${lateNote}.`;

  return { employeeSubject, employeeMessage, adminSubject, adminMessage };
}

export function collectAdminEmails(
  employees: EmployeeProfile[],
  currentAdmin?: EmployeeProfile | null,
  preferredAdminEmail?: string
): string[] {
  const emails = new Set<string>();
  const preferred = sanitizeEmail(preferredAdminEmail || '');
  if (preferred) {
    emails.add(preferred);
  }
  if (currentAdmin?.email) {
    const clean = sanitizeEmail(currentAdmin.email);
    if (clean) emails.add(clean);
  }
  for (const emp of employees) {
    if (emp.role === 'admin' && emp.status === 'active' && emp.email) {
      const clean = sanitizeEmail(emp.email);
      if (clean) emails.add(clean);
    }
  }
  return Array.from(emails);
}

export async function dispatchLateEmailAlert(params: {
  employee: EmployeeProfile;
  date: string;
  clockIn: string;
  adminEmails?: string[];
  emailFrom?: string;
}): Promise<LateEmailAlertBundle> {
  const shiftStart = params.employee.shiftStart || '09:00';
  const minutesLate = computeMinutesLate(params.clockIn, shiftStart);
  const employeeEmail = sanitizeEmail(params.employee.email || '');
  const adminEmails = (params.adminEmails || []).map(sanitizeEmail).filter(Boolean);
  let primaryAdminEmail = adminEmails[0] || '';
  const emailFrom = sanitizeEmail(params.emailFrom || '');

  const { employeeSubject, employeeMessage, adminSubject, adminMessage } = buildLateEmailMessages({
    employeeName: params.employee.name,
    department: params.employee.department,
    date: params.date,
    clockIn: params.clockIn,
    shiftStart,
    minutesLate,
  });

  const employeeMailtoUrl = buildMailtoUrl(employeeEmail, employeeSubject, employeeMessage);

  let autoSent = false;
  let sentToEmployee = false;
  let sentToAdmins = 0;

  try {
    const res = await fetch('/api/email/late-alert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        employeeName: params.employee.name,
        department: params.employee.department,
        date: params.date,
        clockIn: params.clockIn,
        shiftStart,
        minutesLate,
        employeeEmail,
        adminEmails,
        emailFrom,
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        configured?: boolean;
        sentToEmployee?: boolean;
        sentToAdmins?: number;
        resolvedAdminEmail?: string;
      };
      sentToEmployee = Boolean(data.sentToEmployee);
      sentToAdmins = Number(data.sentToAdmins || 0);
      autoSent = Boolean(data.configured && (sentToEmployee || sentToAdmins > 0));
      if (!primaryAdminEmail && data.resolvedAdminEmail) {
        primaryAdminEmail = sanitizeEmail(data.resolvedAdminEmail);
      }
    }
  } catch {
    // Fallback gracefully to direct mailto links
  }

  const adminMailtoUrl = buildMailtoUrl(primaryAdminEmail, adminSubject, adminMessage);

  return {
    employeeName: params.employee.name,
    department: params.employee.department,
    date: params.date,
    clockIn: params.clockIn,
    shiftStart,
    minutesLate,
    employeeEmail,
    adminEmail: primaryAdminEmail,
    employeeSubject,
    employeeMessage,
    adminSubject,
    adminMessage,
    employeeMailtoUrl,
    adminMailtoUrl,
    autoSent,
    sentToEmployee,
    sentToAdmins,
  };
}

export async function sendDirectEmailMessage(params: {
  to: string;
  subject: string;
  message: string;
  senderName: string;
  emailFrom?: string;
}): Promise<{ configured: boolean; sent: boolean; mailtoUrl: string }> {
  const cleanTo = sanitizeEmail(params.to);
  const cleanSubject = params.subject.trim().slice(0, 140);
  const cleanMessage = params.message.trim().slice(0, 2000);
  const cleanFrom = sanitizeEmail(params.emailFrom || '');
  const mailtoUrl = buildMailtoUrl(cleanTo, cleanSubject, cleanMessage);

  try {
    const res = await fetch('/api/email/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        to: cleanTo,
        subject: cleanSubject,
        message: cleanMessage,
        senderName: params.senderName.trim().slice(0, 80),
        emailFrom: cleanFrom,
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { configured?: boolean; sent?: boolean };
      return {
        configured: Boolean(data.configured),
        sent: Boolean(data.sent),
        mailtoUrl,
      };
    }
  } catch {
    // Fallback gracefully to mailto link
  }

  return { configured: false, sent: false, mailtoUrl };
}
