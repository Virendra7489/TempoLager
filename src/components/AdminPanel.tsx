import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Database,
  Download,
  Eye,
  EyeOff,
  Mail,
  Pencil,
  Plus,
  QrCode,
  Search,
  Settings2,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  adminDeleteAttendanceLog,
  adminReviewLeaveRequest,
  adminSaveAttendanceLog,
  adminUpsertEmployee,
  qrTakeAttendance,
  seedSampleWorkforce,
} from '../lib/attendanceService';
import { exportAttendanceCsv } from '../lib/analytics';
import { toFriendlyMessage } from '../lib/errors';
import {
  buildEmployeeQrString,
  buildStationQrString,
  generateQrDataUrl,
  getQrCooldownStatus,
  parseQrPayload,
} from '../lib/qrAttendance';
import {
  getTodayDateStr,
  isValidUsername,
  LIMITS,
  normalizeUsername,
  sanitizeEmail,
} from '../lib/validation';
import {
  collectAdminEmails,
  dispatchLateEmailAlert,
  sendDirectEmailMessage,
  type LateEmailAlertBundle,
} from '../lib/email';
import type {
  AdminTab,
  AttendanceRecord,
  AttendanceStatus,
  EmployeeProfile,
  EmployeeStatus,
  LeaveStatus,
  UserRole,
  WorkMode,
} from '../types';
import { LateEmailAlertCard } from './LateEmailAlertCard';
import { LiveQrScanner, QrBadgeModal } from './QrCodeModal';
import { AttendanceStatusText, LeaveStatusText } from './StatusBadge';

export function AdminPanel({
  activeTab,
  onInspectEmployee,
  onOpenQrTab,
}: {
  activeTab: Exclude<AdminTab, 'performance'>;
  onInspectEmployee: (employeeId: string) => void;
  onOpenQrTab?: () => void;
}) {
  const { profile, employees, attendanceRecords, leaveRequests, emailConfig, updateEmailConfig } =
    useApp();

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Directory filters & modal
  const [empSearch, setEmpSearch] = useState('');
  const [empDeptFilter, setEmpDeptFilter] = useState('all');
  const [empModalOpen, setEmpModalOpen] = useState(false);
  const [editingEmp, setEditingEmp] = useState<EmployeeProfile | null>(null);
  const [empModalError, setEmpModalError] = useState<string | null>(null);
  const [showEmpPassword, setShowEmpPassword] = useState(false);
  const [empForm, setEmpForm] = useState({
    name: '',
    email: '',
    username: '',
    password: '',
    department: 'Engineering',
    jobTitle: '',
    role: 'employee' as UserRole,
    workMode: 'office' as WorkMode,
    shiftStart: '09:00',
    shiftEnd: '18:00',
    weeklyTargetHours: 40,
    status: 'active' as EmployeeStatus,
  });
  const [lateEmailAlert, setLateEmailAlert] = useState<LateEmailAlertBundle | null>(null);
  const [emailModalEmp, setEmailModalEmp] = useState<EmployeeProfile | null>(null);
  const [emailSubject, setEmailSubject] = useState('');
  const [emailBody, setEmailBody] = useState('');
  const [emailFallbackUrl, setEmailFallbackUrl] = useState<string | null>(null);
  const [emailSettingsOpen, setEmailSettingsOpen] = useState(false);
  const [emailSettingsError, setEmailSettingsError] = useState<string | null>(null);
  const [emailSettingsForm, setEmailSettingsForm] = useState({
    emailFrom: '',
    adminAlertEmail: '',
  });

  // Logs filters & modal
  const [logSearch, setLogSearch] = useState('');
  const [logDeptFilter, setLogDeptFilter] = useState('all');
  const [logStatusFilter, setLogStatusFilter] = useState<'all' | AttendanceStatus>('all');
  const [logDateFilter, setLogDateFilter] = useState('');
  const [logModalOpen, setLogModalOpen] = useState(false);
  const [editingLog, setEditingLog] = useState<AttendanceRecord | null>(null);
  const [logForm, setLogForm] = useState({
    employeeId: '',
    date: getTodayDateStr(),
    clockIn: '09:00',
    clockOut: '18:00',
    breakMinutes: 45,
    status: 'present' as AttendanceStatus,
    workMode: 'office' as WorkMode,
    notes: '',
    regularized: true,
  });

  const [leaveFilter, setLeaveFilter] = useState<'all' | LeaveStatus>('pending');
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});

  // QR Attendance station & kiosk scanner
  const [stationName, setStationName] = useState('Main Office');
  const [stationQrUrl, setStationQrUrl] = useState('');
  const [badgeEmployee, setBadgeEmployee] = useState<EmployeeProfile | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [lastScannedResult, setLastScannedResult] = useState<{
    name: string;
    department: string;
    outcome: string;
    time: string;
    blocked?: boolean;
  } | null>(null);

  const today = getTodayDateStr();
  const hasSeededData = useMemo(() => employees.some((e) => e.isSeeded), [employees]);

  useEffect(() => {
    if (activeTab !== 'qr') return;
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [activeTab]);

  useEffect(() => {
    let active = true;
    const payload = buildStationQrString(stationName, today);
    void generateQrDataUrl(payload).then((url) => {
      if (active) setStationQrUrl(url);
    });
    return () => {
      active = false;
    };
  }, [stationName, today]);

  const departments = useMemo(() => {
    const set = new Set<string>();
    for (const e of employees) {
      if (e.department) set.add(e.department);
    }
    return Array.from(set).sort();
  }, [employees]);

  const activeEmployees = useMemo(
    () => employees.filter((e) => e.status === 'active'),
    [employees]
  );

  const directoryEmailOptions = useMemo(() => {
    const seen = new Set<string>();
    const options: Array<{ email: string; label: string }> = [];
    const addOption = (email: string | undefined, name: string, roleLabel: string) => {
      const clean = sanitizeEmail(email || '');
      if (!clean || seen.has(clean)) return;
      seen.add(clean);
      options.push({ email: clean, label: `${name} (${roleLabel}) · ${clean}` });
    };
    if (profile) {
      addOption(profile.email, profile.name, 'Signed-in User');
    }
    for (const emp of employees) {
      if (emp.role === 'admin' && emp.status === 'active') {
        addOption(emp.email, emp.name, 'Admin');
      }
    }
    for (const emp of employees) {
      if (emp.role !== 'admin' && emp.status === 'active') {
        addOption(emp.email, emp.name, emp.department || 'Staff');
      }
    }
    return options;
  }, [employees, profile]);

  const todayLogs = useMemo(
    () => attendanceRecords.filter((r) => r.date === today),
    [attendanceRecords, today]
  );

  const todayMap = useMemo(() => {
    const map = new Map<string, AttendanceRecord>();
    for (const r of todayLogs) {
      map.set(r.employeeId, r);
    }
    return map;
  }, [todayLogs]);

  const pendingLeaves = useMemo(
    () => leaveRequests.filter((l) => l.status === 'pending'),
    [leaveRequests]
  );

  const filteredEmployees = useMemo(() => {
    return employees.filter((e) => {
      if (empDeptFilter !== 'all' && e.department !== empDeptFilter) return false;
      if (empSearch.trim()) {
        const q = empSearch.trim().toLowerCase();
        return (
          e.name.toLowerCase().includes(q) ||
          e.email.toLowerCase().includes(q) ||
          (e.username || '').toLowerCase().includes(q) ||
          e.jobTitle.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [employees, empDeptFilter, empSearch]);

  const filteredLogs = useMemo(() => {
    return attendanceRecords.filter((r) => {
      if (logDeptFilter !== 'all' && r.department !== logDeptFilter) return false;
      if (logStatusFilter !== 'all' && r.status !== logStatusFilter) return false;
      if (logDateFilter && r.date !== logDateFilter) return false;
      if (logSearch.trim()) {
        const q = logSearch.trim().toLowerCase();
        return (
          r.employeeName.toLowerCase().includes(q) ||
          r.notes.toLowerCase().includes(q) ||
          r.date.includes(q)
        );
      }
      return true;
    });
  }, [attendanceRecords, logDeptFilter, logStatusFilter, logDateFilter, logSearch]);

  const filteredLeaves = useMemo(() => {
    return leaveRequests.filter((l) => (leaveFilter === 'all' ? true : l.status === leaveFilter));
  }, [leaveRequests, leaveFilter]);

  const openNewEmployeeModal = () => {
    setEditingEmp(null);
    setEmpModalError(null);
    setShowEmpPassword(false);
    setEmpForm({
      name: '',
      email: '',
      username: '',
      password: '',
      department: 'Engineering',
      jobTitle: '',
      role: 'employee',
      workMode: 'office',
      shiftStart: '09:00',
      shiftEnd: '18:00',
      weeklyTargetHours: 40,
      status: 'active',
    });
    setEmpModalOpen(true);
  };

  const openEditEmployeeModal = (emp: EmployeeProfile) => {
    setEditingEmp(emp);
    setEmpModalError(null);
    setShowEmpPassword(false);
    setEmpForm({
      name: emp.name,
      email: emp.email,
      username: emp.username || '',
      password: '',
      department: emp.department,
      jobTitle: emp.jobTitle,
      role: emp.role,
      workMode: emp.workMode,
      shiftStart: emp.shiftStart,
      shiftEnd: emp.shiftEnd,
      weeklyTargetHours: emp.weeklyTargetHours,
      status: emp.status,
    });
    setEmpModalOpen(true);
  };

  const triggerLateEmail = async (
    emp: EmployeeProfile,
    date: string,
    clockIn: string
  ) => {
    const adminEmails = collectAdminEmails(employees, profile, emailConfig.adminAlertEmail);
    const alert = await dispatchLateEmailAlert({
      employee: emp,
      date,
      clockIn,
      adminEmails,
      emailFrom: emailConfig.emailFrom,
    });
    setLateEmailAlert(alert);
    return alert;
  };

  const openEmailSettingsModal = () => {
    setEmailSettingsError(null);
    setEmailSettingsForm({
      emailFrom: emailConfig.emailFrom || profile?.email || '',
      adminAlertEmail: emailConfig.adminAlertEmail || profile?.email || '',
    });
    setEmailSettingsOpen(true);
  };

  const handleSaveEmailSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanFrom = sanitizeEmail(emailSettingsForm.emailFrom);
    const cleanAdmin = sanitizeEmail(emailSettingsForm.adminAlertEmail);
    if (!cleanFrom || !cleanAdmin) {
      setEmailSettingsError('Please choose or enter valid email addresses for both fields.');
      return;
    }
    setBusy(true);
    setEmailSettingsError(null);
    setFeedback(null);
    try {
      await updateEmailConfig({
        emailFrom: cleanFrom,
        adminAlertEmail: cleanAdmin,
      });
      setEmailSettingsOpen(false);
      setFeedback({
        type: 'ok',
        text: `Email routing updated: sending from ${cleanFrom}, late admin alerts to ${cleanAdmin}.`,
      });
    } catch (err) {
      setEmailSettingsError(
        toFriendlyMessage(err, 'Could not update email settings. Please try again.')
      );
    } finally {
      setBusy(false);
    }
  };

  const openComposeEmailModal = (emp: EmployeeProfile) => {
    setEmailModalEmp(emp);
    setEmailSubject(`Attendance Update — ${emp.name}`);
    setEmailBody(`Hi ${emp.name},\n\n`);
    setEmailFallbackUrl(null);
  };

  const handleSendDirectEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emailModalEmp || !profile) return;
    setBusy(true);
    setFeedback(null);
    setEmailFallbackUrl(null);
    try {
      const res = await sendDirectEmailMessage({
        to: emailModalEmp.email,
        subject: emailSubject,
        message: emailBody,
        senderName: profile.name,
        emailFrom: emailConfig.emailFrom,
      });
      if (res.sent) {
        setEmailModalEmp(null);
        setFeedback({
          type: 'ok',
          text: `Email message sent to ${emailModalEmp.name} (${emailModalEmp.email}).`,
        });
      } else if (!res.configured) {
        setEmailFallbackUrl(res.mailtoUrl);
        setFeedback({
          type: 'ok',
          text: `Email message ready for ${emailModalEmp.name}. Click "Open Email App" below or configure SMTP/Resend in server settings for automatic sending.`,
        });
      } else {
        setEmailFallbackUrl(res.mailtoUrl);
        setFeedback({
          type: 'err',
          text: 'Could not send email via server right now. You can use the Open Email App button instead.',
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setEmpModalError(null);

    if (!editingEmp) {
      if (!isValidUsername(empForm.username)) {
        setEmpModalError(
          'Username must be 3–32 characters using letters, numbers, dots, underscores, or hyphens.'
        );
        return;
      }
      const normalized = normalizeUsername(empForm.username);
      const duplicate = employees.some(
        (item) => (item.username || '').toLowerCase() === normalized
      );
      if (duplicate) {
        setEmpModalError('This username is already assigned to another employee.');
        return;
      }
      if (empForm.password.length < LIMITS.passwordMin) {
        setEmpModalError('Password must be at least 6 characters long.');
        return;
      }
    }

    setBusy(true);
    setFeedback(null);
    try {
      await adminUpsertEmployee(editingEmp ? editingEmp.uid : null, empForm, profile.uid);
      const savedName = empForm.name;
      const savedUsername = normalizeUsername(empForm.username);
      setEmpForm((prev) => ({ ...prev, password: '' }));
      setEmpModalOpen(false);
      setFeedback({
        type: 'ok',
        text: editingEmp
          ? `Updated ${savedName}.`
          : `Added ${savedName} (@${savedUsername}) to directory with login credentials.`,
      });
    } catch (err) {
      const msg = toFriendlyMessage(err, 'Could not save employee details. Please try again.');
      setEmpModalError(msg);
    } finally {
      setBusy(false);
    }
  };

  const openNewLogModal = () => {
    setEditingLog(null);
    const defaultEmp = employees[0]?.uid || '';
    setLogForm({
      employeeId: defaultEmp,
      date: today,
      clockIn: '09:00',
      clockOut: '18:00',
      breakMinutes: 45,
      status: 'present',
      workMode: 'office',
      notes: '',
      regularized: false,
    });
    setLogModalOpen(true);
  };

  const openEditLogModal = (rec: AttendanceRecord) => {
    setEditingLog(rec);
    setLogForm({
      employeeId: rec.employeeId,
      date: rec.date,
      clockIn: rec.clockIn,
      clockOut: rec.clockOut,
      breakMinutes: rec.breakMinutes,
      status: rec.status,
      workMode: rec.workMode,
      notes: rec.notes,
      regularized: true,
    });
    setLogModalOpen(true);
  };

  const handleSaveLog = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetEmp = employees.find((emp) => emp.uid === logForm.employeeId);
    if (!targetEmp) {
      setFeedback({ type: 'err', text: 'Select a valid employee.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await adminSaveAttendanceLog(editingLog ? editingLog.id : null, targetEmp, {
        date: logForm.date,
        clockIn: logForm.clockIn,
        clockOut: logForm.clockOut,
        breakMinutes: logForm.breakMinutes,
        status: logForm.status,
        workMode: logForm.workMode,
        notes: logForm.notes,
        regularized: logForm.regularized,
      });
      setLogModalOpen(false);
      if (logForm.status === 'late') {
        const alert = await triggerLateEmail(targetEmp, logForm.date, logForm.clockIn);
        setFeedback({
          type: 'ok',
          text: alert.autoSent
            ? `Attendance saved. Late email alert sent to ${targetEmp.name} and Admin.`
            : `Attendance saved as late. Use the email alert below to notify ${targetEmp.name} and Admin.`,
        });
      } else {
        setFeedback({ type: 'ok', text: 'Attendance record saved.' });
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text: toFriendlyMessage(err, 'Could not save attendance record. Please try again.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteLog = async (id: string) => {
    setBusy(true);
    try {
      await adminDeleteAttendanceLog(id);
      setFeedback({ type: 'ok', text: 'Attendance record removed.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: toFriendlyMessage(err, 'Could not remove attendance record. Please try again.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleReviewLeave = async (reqId: string, decision: 'approved' | 'rejected') => {
    if (!profile) return;
    setBusy(true);
    setFeedback(null);
    try {
      await adminReviewLeaveRequest(reqId, decision, profile.uid, reviewNotes[reqId] || '');
      setFeedback({ type: 'ok', text: `Request ${decision}.` });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: toFriendlyMessage(err, 'Could not update leave request. Please try again.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSeedSample = async () => {
    if (!profile) return;
    setBusy(true);
    setFeedback(null);
    try {
      const seeded = await seedSampleWorkforce(profile);
      setFeedback({
        type: 'ok',
        text: seeded
          ? 'Sample workforce, attendance logs, leave queue, and evaluation loaded.'
          : 'Sample workforce already present.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: toFriendlyMessage(err, 'Could not load sample workforce right now. Please try again.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleKioskQrDetected = async (rawText: string) => {
    const parsed = parseQrPayload(rawText);
    if (!parsed.valid) {
      setFeedback({ type: 'err', text: parsed.error });
      return;
    }

    if (parsed.payload.kind !== 'employee') {
      setFeedback({
        type: 'err',
        text: 'Please scan an employee personal QR badge in Admin Kiosk mode.',
      });
      return;
    }

    const scannedUid = parsed.payload.uid;
    const targetEmp = employees.find((e) => e.uid === scannedUid);
    if (!targetEmp) {
      setFeedback({
        type: 'err',
        text: 'This employee badge was not found in the active directory.',
      });
      return;
    }

    const existingToday = todayMap.get(targetEmp.uid) || null;
    setBusy(true);
    setFeedback(null);
    try {
      const outcome = await qrTakeAttendance(targetEmp, existingToday, stationName);
      const timeNow = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      setNowMs(Date.now());
      if (outcome.status === 'clocked-in') {
        const isLate = outcome.attendanceStatus === 'late';
        setLastScannedResult({
          name: targetEmp.name,
          department: targetEmp.department,
          outcome: isLate ? 'Clocked In (Late) · Email Alert Ready' : 'Clocked In · Next scan in 1 hr',
          time: timeNow,
          blocked: isLate,
        });
        if (isLate) {
          const alert = await triggerLateEmail(targetEmp, outcome.date, outcome.clockIn);
          setFeedback({
            type: 'ok',
            text: alert.autoSent
              ? `${targetEmp.name} clocked in late at ${outcome.clockIn}. Email alert sent to employee and admin.`
              : `${targetEmp.name} clocked in late at ${outcome.clockIn}. Email alert prepared for employee and admin.`,
          });
        } else {
          setFeedback({ type: 'ok', text: `${targetEmp.name} clocked in via QR at ${timeNow}.` });
        }
      } else if (outcome.status === 'clocked-out') {
        setLastScannedResult({
          name: targetEmp.name,
          department: targetEmp.department,
          outcome: 'Clocked Out · Next scan in 1 hr',
          time: timeNow,
        });
        setFeedback({ type: 'ok', text: `${targetEmp.name} clocked out via QR at ${timeNow}.` });
      } else if (outcome.status === 'cooldown') {
        setLastScannedResult({
          name: targetEmp.name,
          department: targetEmp.department,
          outcome: `1-Hour Cooldown · Next scan at ${outcome.nextAllowedTime}`,
          time: `${outcome.remainingMinutes}m left`,
          blocked: true,
        });
        setFeedback({
          type: 'err',
          text: `${targetEmp.name}'s QR code was already scanned at ${outcome.lastScanTime}. One scan per employee per hour — next scan allowed in ${outcome.remainingMinutes}m (at ${outcome.nextAllowedTime}).`,
        });
      } else {
        setLastScannedResult({
          name: targetEmp.name,
          department: targetEmp.department,
          outcome: 'Shift Already Completed',
          time: timeNow,
          blocked: true,
        });
        setFeedback({
          type: 'err',
          text: `${targetEmp.name} has already clocked in and out today.`,
        });
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text: toFriendlyMessage(err, 'Unable to record attendance right now. Please try again.'),
      });
    } finally {
      setBusy(false);
    }
  };

  // Shared modals
  const modals = (
    <>
      {empModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEmployee}
            className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-slate-900">
                {editingEmp ? 'Edit Employee' : 'Add Employee'}
              </h3>
              <button
                type="button"
                onClick={() => setEmpModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {empModalError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
                {empModalError}
              </div>
            )}

            {!editingEmp ? (
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
                <div className="text-xs font-semibold text-slate-800">
                  Employee Login Credentials (Set by Admin)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-slate-700">Username</label>
                    <input
                      type="text"
                      required
                      maxLength={32}
                      value={empForm.username}
                      onChange={(e) =>
                        setEmpForm({ ...empForm, username: e.target.value.toLowerCase() })
                      }
                      placeholder="e.g. john.doe"
                      className="w-full h-9 px-3 text-sm bg-white border border-slate-200 rounded-lg font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-slate-700">
                      Password (min 6 chars)
                    </label>
                    <div className="relative">
                      <input
                        type={showEmpPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        maxLength={128}
                        value={empForm.password}
                        onChange={(e) => setEmpForm({ ...empForm, password: e.target.value })}
                        placeholder="Set employee password"
                        className="w-full h-9 pl-3 pr-9 text-sm bg-white border border-slate-200 rounded-lg"
                      />
                      <button
                        type="button"
                        onClick={() => setShowEmpPassword((prev) => !prev)}
                        aria-label={showEmpPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        {showEmpPassword ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              editingEmp.username && (
                <div className="px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600 flex items-center justify-between gap-2">
                  <span>
                    Login Username:{' '}
                    <span className="font-mono font-semibold text-slate-900">
                      @{editingEmp.username}
                    </span>
                  </span>
                  <span className="text-slate-400">Set at creation</span>
                </div>
              )
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700">Full Name</label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={empForm.name}
                  onChange={(e) => setEmpForm({ ...empForm, name: e.target.value })}
                  className="w-full h-9 px-3 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700">Work Email</label>
                <input
                  type="email"
                  required
                  maxLength={120}
                  value={empForm.email}
                  onChange={(e) => setEmpForm({ ...empForm, email: e.target.value })}
                  className="w-full h-9 px-3 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700">Department</label>
                <input
                  type="text"
                  required
                  maxLength={60}
                  value={empForm.department}
                  onChange={(e) => setEmpForm({ ...empForm, department: e.target.value })}
                  className="w-full h-9 px-3 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700">Job Title</label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={empForm.jobTitle}
                  onChange={(e) => setEmpForm({ ...empForm, jobTitle: e.target.value })}
                  className="w-full h-9 px-3 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700">Role</label>
                <select
                  value={empForm.role}
                  onChange={(e) => setEmpForm({ ...empForm, role: e.target.value as UserRole })}
                  className="w-full h-9 px-3 text-sm bg-white border border-slate-200 rounded-lg"
                >
                  <option value="employee">Employee</option>
                  <option value="admin">Admin</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700">Account Status</label>
                <select
                  value={empForm.status}
                  onChange={(e) => setEmpForm({ ...empForm, status: e.target.value as EmployeeStatus })}
                  className="w-full h-9 px-3 text-sm bg-white border border-slate-200 rounded-lg"
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700">Shift Start</label>
                <input
                  type="time"
                  required
                  value={empForm.shiftStart}
                  onChange={(e) => setEmpForm({ ...empForm, shiftStart: e.target.value })}
                  className="w-full h-9 px-3 text-sm border border-slate-200 rounded-lg tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700">Shift End</label>
                <input
                  type="time"
                  required
                  value={empForm.shiftEnd}
                  onChange={(e) => setEmpForm({ ...empForm, shiftEnd: e.target.value })}
                  className="w-full h-9 px-3 text-sm border border-slate-200 rounded-lg tabular-nums"
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700">Weekly Target (hrs)</label>
                <input
                  type="number"
                  min={1}
                  max={80}
                  required
                  value={empForm.weeklyTargetHours}
                  onChange={(e) => setEmpForm({ ...empForm, weeklyTargetHours: Number(e.target.value) })}
                  className="w-full h-9 px-3 text-sm border border-slate-200 rounded-lg tabular-nums"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setEmpModalOpen(false)}
                className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                {busy ? 'Saving...' : 'Save Employee'}
              </button>
            </div>
          </form>
        </div>
      )}

      {logModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveLog}
            className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-slate-900">
                {editingLog ? 'Edit / Regularize Attendance' : 'Log Manual Attendance'}
              </h3>
              <button
                type="button"
                onClick={() => setLogModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1 sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700">Employee</label>
                <select
                  value={logForm.employeeId}
                  disabled={!!editingLog}
                  onChange={(e) => setLogForm({ ...logForm, employeeId: e.target.value })}
                  className="w-full h-9 px-3 text-sm bg-white border border-slate-200 rounded-lg disabled:bg-slate-50"
                >
                  {employees.map((e) => (
                    <option key={e.uid} value={e.uid}>
                      {e.name} ({e.department})
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700">Date</label>
                <input
                  type="date"
                  required
                  disabled={!!editingLog}
                  value={logForm.date}
                  onChange={(e) => setLogForm({ ...logForm, date: e.target.value })}
                  className="w-full h-9 px-3 text-sm border border-slate-200 rounded-lg tabular-nums disabled:bg-slate-50"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700">Status</label>
                <select
                  value={logForm.status}
                  onChange={(e) => setLogForm({ ...logForm, status: e.target.value as AttendanceStatus })}
                  className="w-full h-9 px-3 text-sm bg-white border border-slate-200 rounded-lg"
                >
                  <option value="present">Present</option>
                  <option value="late">Late</option>
                  <option value="half-day">Half Day</option>
                  <option value="on-leave">On Leave</option>
                  <option value="absent">Absent</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700">Clock In</label>
                <input
                  type="time"
                  required
                  value={logForm.clockIn}
                  onChange={(e) => setLogForm({ ...logForm, clockIn: e.target.value })}
                  className="w-full h-9 px-3 text-sm border border-slate-200 rounded-lg tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700">
                  Clock Out (leave blank if active)
                </label>
                <input
                  type="time"
                  value={logForm.clockOut}
                  onChange={(e) => setLogForm({ ...logForm, clockOut: e.target.value })}
                  className="w-full h-9 px-3 text-sm border border-slate-200 rounded-lg tabular-nums"
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700">Break (minutes)</label>
                <input
                  type="number"
                  min={0}
                  max={480}
                  value={logForm.breakMinutes}
                  onChange={(e) => setLogForm({ ...logForm, breakMinutes: Number(e.target.value) })}
                  className="w-full h-9 px-3 text-sm border border-slate-200 rounded-lg tabular-nums"
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700">Notes</label>
                <input
                  type="text"
                  maxLength={300}
                  value={logForm.notes}
                  onChange={(e) => setLogForm({ ...logForm, notes: e.target.value })}
                  className="w-full h-9 px-3 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700 sm:col-span-2">
                <input
                  type="checkbox"
                  checked={logForm.regularized}
                  onChange={(e) => setLogForm({ ...logForm, regularized: e.target.checked })}
                  className="rounded border-slate-300"
                />
                Mark as admin-regularized entry
              </label>
            </div>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setLogModalOpen(false)}
                className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                {busy ? 'Saving...' : 'Save Record'}
              </button>
            </div>
          </form>
        </div>
      )}
      {badgeEmployee && (
        <QrBadgeModal
          title={badgeEmployee.name}
          subtitle={`${badgeEmployee.department} · ${badgeEmployee.jobTitle}`}
          payloadText={buildEmployeeQrString(badgeEmployee.uid, badgeEmployee.name)}
          downloadName={`badge_${badgeEmployee.uid}.png`}
          onClose={() => setBadgeEmployee(null)}
        />
      )}
      {emailModalEmp && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleSendDirectEmail}
            className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">
                  Send Email to {emailModalEmp.name}
                </h3>
                <p className="text-xs text-slate-500 font-mono">
                  To: {emailModalEmp.email}
                  {(emailConfig.emailFrom || profile?.email) && (
                    <span className="ml-2 text-slate-400">
                      · From: {emailConfig.emailFrom || profile?.email}
                    </span>
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEmailModalEmp(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">Subject</label>
              <input
                type="text"
                required
                maxLength={140}
                value={emailSubject}
                onChange={(e) => setEmailSubject(e.target.value)}
                className="w-full h-9 px-3 text-sm border border-slate-200 rounded-lg"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">Message</label>
              <textarea
                rows={5}
                required
                maxLength={2000}
                value={emailBody}
                onChange={(e) => setEmailBody(e.target.value)}
                placeholder="Write your email message..."
                className="w-full p-3 text-sm border border-slate-200 rounded-lg"
              />
            </div>

            {emailFallbackUrl && (
              <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg flex items-center justify-between gap-3">
                <span className="text-xs text-blue-800">
                  Ready to send via your default email client:
                </span>
                <a
                  href={emailFallbackUrl}
                  onClick={() => setEmailModalEmp(null)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md shrink-0"
                >
                  <Mail className="w-3.5 h-3.5" />
                  Open Email App
                </a>
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setEmailModalEmp(null)}
                className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <Mail className="w-3.5 h-3.5" />
                {busy ? 'Sending...' : 'Send Email'}
              </button>
            </div>
          </form>
        </div>
      )}
      {emailSettingsOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEmailSettings}
            className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">Email Alert Routing</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Auto-selected from your signed-in account. Choose another directory user or edit below.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEmailSettingsOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {emailSettingsError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
                {emailSettingsError}
              </div>
            )}

            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-700">
                Sender Email (EMAIL_FROM)
              </label>
              {directoryEmailOptions.length > 0 && (
                <select
                  value={
                    directoryEmailOptions.some((opt) => opt.email === emailSettingsForm.emailFrom)
                      ? emailSettingsForm.emailFrom
                      : ''
                  }
                  onChange={(e) => {
                    if (e.target.value) {
                      setEmailSettingsForm((prev) => ({ ...prev, emailFrom: e.target.value }));
                    }
                  }}
                  className="w-full h-9 px-3 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                >
                  <option value="">Select user email from directory...</option>
                  {directoryEmailOptions.map((opt) => (
                    <option key={`from-${opt.email}`} value={opt.email}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              )}
              <input
                type="email"
                required
                maxLength={120}
                value={emailSettingsForm.emailFrom}
                onChange={(e) =>
                  setEmailSettingsForm((prev) => ({ ...prev, emailFrom: e.target.value }))
                }
                placeholder="sender@company.com"
                className="w-full h-9 px-3 text-sm font-mono border border-slate-200 rounded-lg"
              />
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-700">
                Admin Late Alert Email (ADMIN_ALERT_EMAIL)
              </label>
              {directoryEmailOptions.length > 0 && (
                <select
                  value={
                    directoryEmailOptions.some(
                      (opt) => opt.email === emailSettingsForm.adminAlertEmail
                    )
                      ? emailSettingsForm.adminAlertEmail
                      : ''
                  }
                  onChange={(e) => {
                    if (e.target.value) {
                      setEmailSettingsForm((prev) => ({ ...prev, adminAlertEmail: e.target.value }));
                    }
                  }}
                  className="w-full h-9 px-3 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                >
                  <option value="">Select admin/user email from directory...</option>
                  {directoryEmailOptions.map((opt) => (
                    <option key={`admin-${opt.email}`} value={opt.email}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              )}
              <input
                type="email"
                required
                maxLength={120}
                value={emailSettingsForm.adminAlertEmail}
                onChange={(e) =>
                  setEmailSettingsForm((prev) => ({ ...prev, adminAlertEmail: e.target.value }))
                }
                placeholder="admin@company.com"
                className="w-full h-9 px-3 text-sm font-mono border border-slate-200 rounded-lg"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
              {profile?.email ? (
                <button
                  type="button"
                  onClick={() =>
                    setEmailSettingsForm({
                      emailFrom: profile.email,
                      adminAlertEmail: profile.email,
                    })
                  }
                  className="text-xs font-medium text-blue-600 hover:text-blue-700 cursor-pointer"
                >
                  Use My Account Email ({profile.email})
                </button>
              ) : (
                <span />
              )}

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setEmailSettingsOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
                >
                  {busy ? 'Saving...' : 'Save Settings'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </>
  );

  if (activeTab === 'qr') {
    const downloadStationQr = () => {
      if (!stationQrUrl) return;
      const link = document.createElement('a');
      link.href = stationQrUrl;
      link.download = `station_qr_${today}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    };

    return (
      <div className="space-y-6">
        {feedback && (
          <div
            className={`px-4 py-3 rounded-lg border text-sm ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {lateEmailAlert && (
          <LateEmailAlertCard
            alert={lateEmailAlert}
            onDismiss={() => setLateEmailAlert(null)}
          />
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Daily Check-In Station QR Code */}
          <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between space-y-5">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Daily Check-In Station QR Code
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Display or download this QR code for employees to scan and take attendance on {today}
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">Station / Location Name</label>
              <input
                type="text"
                maxLength={60}
                value={stationName}
                onChange={(e) => setStationName(e.target.value)}
                placeholder="Main Office"
                className="w-full h-9 px-3 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-6 flex flex-col items-center justify-center space-y-3">
              {stationQrUrl ? (
                <img
                  src={stationQrUrl}
                  alt={`Attendance QR code for ${stationName}`}
                  className="w-56 h-56 rounded-lg bg-white p-2 border border-slate-200"
                />
              ) : (
                <div className="w-56 h-56 flex items-center justify-center text-slate-400">
                  <QrCode className="w-8 h-8 animate-pulse" />
                </div>
              )}
              <div className="text-xs text-slate-500 font-mono tabular-nums">
                {stationName || 'Main Office'} · {today}
              </div>
            </div>

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={downloadStationQr}
                disabled={!stationQrUrl}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                Download Station QR PNG
              </button>
            </div>
          </section>

          {/* Always-On Admin Kiosk Scanner */}
          <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between space-y-5">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-slate-900">
                Always-On Employee QR Scanner
              </h2>
              <p className="text-xs text-slate-500 leading-relaxed">
                Scanner remains continuously active for walk-up employee QR badges (1 scan per employee per hour).
              </p>
            </div>

            <LiveQrScanner
              onDetected={handleKioskQrDetected}
              busy={busy}
              label="Kiosk Scanner Always On"
            />

            {lastScannedResult ? (
              <div
                className={`p-4 border rounded-lg flex items-center justify-between gap-4 ${
                  lastScannedResult.blocked
                    ? 'bg-amber-50 border-amber-200'
                    : 'bg-emerald-50 border-emerald-200'
                }`}
              >
                <div>
                  <div
                    className={`text-sm font-semibold ${
                      lastScannedResult.blocked ? 'text-amber-900' : 'text-emerald-900'
                    }`}
                  >
                    {lastScannedResult.name}
                  </div>
                  <div
                    className={`text-xs ${
                      lastScannedResult.blocked ? 'text-amber-700' : 'text-emerald-700'
                    }`}
                  >
                    {lastScannedResult.department} · {lastScannedResult.outcome}
                  </div>
                </div>
                <div
                  className={`font-mono text-sm font-semibold tabular-nums whitespace-nowrap ${
                    lastScannedResult.blocked ? 'text-amber-900' : 'text-emerald-900'
                  }`}
                >
                  {lastScannedResult.time}
                </div>
              </div>
            ) : (
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-500">
                No employee QR badges scanned in this session yet.
              </div>
            )}
          </section>
        </div>

        {/* Employee Personal QR Badges */}
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h3 className="text-base font-semibold text-slate-900">Employee Attendance QR Badges</h3>
              <p className="text-xs text-slate-500">
                Generate or download personal QR passes for kiosk check-in (1 scan per employee per hour)
              </p>
            </div>
            <span className="text-xs text-slate-500 tabular-nums">
              {activeEmployees.length} active staff
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">Employee</th>
                  <th className="py-2.5 px-4">Department</th>
                  <th className="py-2.5 px-4">Today Status</th>
                  <th className="py-2.5 px-4">QR Scan Window</th>
                  <th className="py-2.5 px-4 text-right">QR Badge</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {activeEmployees.map((emp) => {
                  const rec = todayMap.get(emp.uid);
                  const cooldown = getQrCooldownStatus(emp.uid, rec || null, nowMs);
                  return (
                    <tr key={emp.uid} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-900">{emp.name}</div>
                        <div className="text-xs text-slate-500">{emp.jobTitle}</div>
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-600">{emp.department}</td>
                      <td className="py-2.5 px-4">
                        {rec ? (
                          <AttendanceStatusText status={rec.status} />
                        ) : (
                          <span className="text-xs text-slate-400">Not Logged</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-xs tabular-nums whitespace-nowrap">
                        {cooldown.blocked ? (
                          <span className="text-amber-700 font-medium">
                            Cooldown · {cooldown.remainingMinutes}m left (next {cooldown.nextAllowedTimeLabel})
                          </span>
                        ) : rec?.clockOut ? (
                          <span className="text-slate-400">Shift Completed</span>
                        ) : (
                          <span className="text-emerald-700 font-medium">Ready to Scan</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => setBadgeEmployee(emp)}
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:text-blue-700 cursor-pointer"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          View Badge
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {modals}
      </div>
    );
  }

  if (activeTab === 'overview') {
    const presentCount = todayLogs.filter(
      (r) => r.status === 'present' || r.status === 'half-day'
    ).length;
    const lateCount = todayLogs.filter((r) => r.status === 'late').length;

    return (
      <div className="space-y-6">
        {feedback && (
          <div
            className={`px-4 py-3 rounded-lg border text-sm ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {lateEmailAlert && (
          <LateEmailAlertCard
            alert={lateEmailAlert}
            onDismiss={() => setLateEmailAlert(null)}
          />
        )}

        {/* Top Action Strip */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Workforce Daily Command</h2>
            <p className="text-xs text-slate-500">
              Live attendance status across {activeEmployees.length} active employees · {today}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {onOpenQrTab && (
              <button
                type="button"
                onClick={onOpenQrTab}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer whitespace-nowrap"
              >
                <QrCode className="w-3.5 h-3.5" />
                QR Attendance
              </button>
            )}
            {!hasSeededData && (
              <button
                type="button"
                onClick={handleSeedSample}
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 cursor-pointer whitespace-nowrap"
              >
                <Database className="w-3.5 h-3.5" />
                Load Sample Workforce
              </button>
            )}
            <button
              type="button"
              onClick={openEmailSettingsModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <Settings2 className="w-3.5 h-3.5" />
              Email Settings
            </button>
            <button
              type="button"
              onClick={openNewEmployeeModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Add Employee
            </button>
            <button
              type="button"
              onClick={() => exportAttendanceCsv(attendanceRecords, `workforce_attendance_${today}.csv`)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
          </div>
        </div>

        {/* 4-column KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="text-xs text-slate-500">Active Workforce</div>
            <div className="text-2xl font-mono font-semibold text-slate-900 tabular-nums mt-2">
              {activeEmployees.length}
            </div>
            <div className="text-xs text-slate-400 mt-1">{departments.length} departments</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="text-xs text-slate-500">On-Time Today</div>
            <div className="text-2xl font-mono font-semibold text-emerald-700 tabular-nums mt-2">
              {presentCount}
            </div>
            <div className="text-xs text-slate-400 mt-1">
              {activeEmployees.length > 0
                ? `${Math.round(((presentCount + lateCount) / activeEmployees.length) * 100)}% checked in`
                : 'No active staff'}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="text-xs text-slate-500">Late Arrivals Today</div>
            <div className="text-2xl font-mono font-semibold text-amber-700 tabular-nums mt-2">
              {lateCount}
            </div>
            <div className="text-xs text-slate-400 mt-1">&gt;15 min past shift start</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="text-xs text-slate-500">Pending Approvals</div>
            <div className="text-2xl font-mono font-semibold text-slate-900 tabular-nums mt-2">
              {pendingLeaves.length}
            </div>
            <div className="text-xs text-slate-400 mt-1">Leave &amp; regularizations</div>
          </div>
        </div>

        {/* Today's Roster & Department Summary */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Today&apos;s Live Roster</h3>
              <button
                type="button"
                onClick={openNewLogModal}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:text-blue-700 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Log Entry
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-4">Employee</th>
                    <th className="py-2.5 px-4">Department</th>
                    <th className="py-2.5 px-4">Clock In</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right">Performance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {activeEmployees.map((emp) => {
                    const rec = todayMap.get(emp.uid);
                    return (
                      <tr key={emp.uid} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-slate-900">{emp.name}</div>
                          <div className="text-xs text-slate-500">{emp.jobTitle}</div>
                        </td>
                        <td className="py-2.5 px-4 text-xs text-slate-600">{emp.department}</td>
                        <td className="py-2.5 px-4 font-mono text-xs text-slate-800 tabular-nums">
                          {rec ? rec.clockIn : '—'}
                        </td>
                        <td className="py-2.5 px-4">
                          {rec ? (
                            <AttendanceStatusText status={rec.status} />
                          ) : (
                            <span className="text-xs text-slate-400">Not Logged</span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-right space-x-3 whitespace-nowrap">
                          {rec?.status === 'late' && (
                            <button
                              type="button"
                              onClick={() => void triggerLateEmail(emp, rec.date, rec.clockIn)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-800 cursor-pointer"
                            >
                              <Mail className="w-3.5 h-3.5" />
                              Email
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onInspectEmployee(emp.uid)}
                            className="text-xs font-medium text-blue-600 hover:underline cursor-pointer whitespace-nowrap"
                          >
                            Analyze
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section className="lg:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">Department Headcount</h3>
            </div>
            <div className="divide-y divide-slate-100">
              {departments.map((dept) => {
                const deptStaff = activeEmployees.filter((e) => e.department === dept);
                const deptPresent = deptStaff.filter((e) => todayMap.has(e.uid)).length;
                return (
                  <div key={dept} className="px-6 py-3.5 flex items-center justify-between text-sm">
                    <div>
                      <div className="font-medium text-slate-900">{dept}</div>
                      <div className="text-xs text-slate-500">
                        {deptPresent} of {deptStaff.length} logged today
                      </div>
                    </div>
                    <div className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                      {deptStaff.length > 0 ? Math.round((deptPresent / deptStaff.length) * 100) : 0}%
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>

        {modals}
      </div>
    );
  }

  if (activeTab === 'employees') {
    return (
      <div className="space-y-6">
        {feedback && (
          <div
            className={`px-4 py-3 rounded-lg border text-sm ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            {feedback.text}
          </div>
        )}

        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Employee Directory</h2>
              <p className="text-xs text-slate-500">
                Manage roles, shift schedules, and target weekly hours
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={empSearch}
                  onChange={(e) => setEmpSearch(e.target.value)}
                  placeholder="Search staff..."
                  className="h-9 pl-8 pr-3 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <select
                value={empDeptFilter}
                onChange={(e) => setEmpDeptFilter(e.target.value)}
                className="h-9 px-3 text-xs bg-white border border-slate-200 rounded-lg"
              >
                <option value="all">All Departments</option>
                {departments.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={openEmailSettingsModal}
                className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer whitespace-nowrap"
              >
                <Settings2 className="w-3.5 h-3.5" />
                Email Settings
              </button>

              <button
                type="button"
                onClick={openNewEmployeeModal}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer whitespace-nowrap"
              >
                <UserPlus className="w-3.5 h-3.5" />
                Add Employee
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">Name &amp; Email</th>
                  <th className="py-2.5 px-4">Department / Title</th>
                  <th className="py-2.5 px-4">Role</th>
                  <th className="py-2.5 px-4">Shift</th>
                  <th className="py-2.5 px-4 text-right">Target</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredEmployees.map((emp) => (
                  <tr key={emp.uid} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">
                        {emp.name}
                        {emp.username && (
                          <span className="ml-2 font-mono text-xs font-normal text-blue-600">
                            @{emp.username}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500">{emp.email}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="text-xs font-medium text-slate-800">{emp.department}</div>
                      <div className="text-xs text-slate-500">{emp.jobTitle}</div>
                    </td>
                    <td className="py-3 px-4 text-xs font-medium capitalize text-slate-700">
                      {emp.role}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                      {emp.shiftStart}–{emp.shiftEnd}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-800 text-right tabular-nums">
                      {emp.weeklyTargetHours}h/wk
                    </td>
                    <td className="py-3 px-4 text-xs capitalize">
                      <span
                        className={
                          emp.status === 'active'
                            ? 'text-emerald-700 font-medium'
                            : 'text-slate-400 font-medium'
                        }
                      >
                        {emp.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right space-x-3 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openComposeEmailModal(emp)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-800 cursor-pointer"
                      >
                        <Mail className="w-3 h-3" />
                        Email
                      </button>
                      <button
                        type="button"
                        onClick={() => onInspectEmployee(emp.uid)}
                        className="text-xs font-medium text-blue-600 hover:underline cursor-pointer"
                      >
                        Performance
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditEmployeeModal(emp)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900 cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {modals}
      </div>
    );
  }

  if (activeTab === 'logs') {
    return (
      <div className="space-y-6">
        {feedback && (
          <div
            className={`px-4 py-3 rounded-lg border text-sm ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {lateEmailAlert && (
          <LateEmailAlertCard
            alert={lateEmailAlert}
            onDismiss={() => setLateEmailAlert(null)}
          />
        )}

        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Organization Attendance Ledger</h2>
              <p className="text-xs text-slate-500">
                Audit, regularize, or log employee shift entries
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  placeholder="Search employee or notes..."
                  className="h-9 pl-8 pr-3 text-xs border border-slate-200 rounded-lg"
                />
              </div>

              <input
                type="date"
                value={logDateFilter}
                onChange={(e) => setLogDateFilter(e.target.value)}
                className="h-9 px-2.5 text-xs border border-slate-200 rounded-lg tabular-nums"
              />

              <select
                value={logDeptFilter}
                onChange={(e) => setLogDeptFilter(e.target.value)}
                className="h-9 px-2.5 text-xs bg-white border border-slate-200 rounded-lg"
              >
                <option value="all">All Depts</option>
                {departments.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>

              <select
                value={logStatusFilter}
                onChange={(e) => setLogStatusFilter(e.target.value as 'all' | AttendanceStatus)}
                className="h-9 px-2.5 text-xs bg-white border border-slate-200 rounded-lg"
              >
                <option value="all">All Statuses</option>
                <option value="present">Present</option>
                <option value="late">Late</option>
                <option value="half-day">Half Day</option>
                <option value="on-leave">On Leave</option>
                <option value="absent">Absent</option>
              </select>

              <button
                type="button"
                onClick={openNewLogModal}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Log Entry
              </button>
            </div>
          </div>

          {filteredLogs.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No attendance logs found matching these filters.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-4">Date</th>
                    <th className="py-2.5 px-4">Employee</th>
                    <th className="py-2.5 px-4">In / Out</th>
                    <th className="py-2.5 px-4 text-right">Hours</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4">Notes</th>
                    <th className="py-2.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredLogs.map((rec) => (
                    <tr key={rec.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-mono text-xs text-slate-800 tabular-nums whitespace-nowrap">
                        {rec.date}
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-900">{rec.employeeName}</div>
                        <div className="text-xs text-slate-500">{rec.department}</div>
                      </td>
                      <td className="py-2.5 px-4 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                        {rec.clockIn} – {rec.clockOut || 'Active'}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-xs font-semibold text-slate-900 text-right tabular-nums">
                        {rec.totalHours > 0 ? `${rec.totalHours.toFixed(2)}h` : '—'}
                      </td>
                      <td className="py-2.5 px-4">
                        <AttendanceStatusText status={rec.status} />
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-500 max-w-xs truncate">
                        {rec.regularized ? '[Regularized] ' : ''}
                        {rec.notes || '—'}
                      </td>
                      <td className="py-2.5 px-4 text-right space-x-3 whitespace-nowrap">
                        {rec.status === 'late' && (
                          <button
                            type="button"
                            onClick={() => {
                              const emp = employees.find((e) => e.uid === rec.employeeId);
                              if (emp) {
                                void triggerLateEmail(emp, rec.date, rec.clockIn);
                              }
                            }}
                            className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-800 cursor-pointer"
                            title="Send late arrival email alert"
                          >
                            <Mail className="w-3.5 h-3.5" />
                            Email
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditLogModal(rec)}
                          className="text-xs font-medium text-slate-700 hover:text-slate-900 cursor-pointer"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteLog(rec.id)}
                          className="inline-flex items-center text-xs font-medium text-red-600 hover:text-red-700 cursor-pointer"
                          title="Delete entry"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {modals}
      </div>
    );
  }

  // Approvals Tab
  return (
    <div className="space-y-6">
      {feedback && (
        <div
          className={`px-4 py-3 rounded-lg border text-sm ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Leave &amp; Regularization Queue
            </h2>
            <p className="text-xs text-slate-500">
              Review employee requests and record manager decision notes
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(['pending', 'approved', 'rejected', 'all'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setLeaveFilter(st)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors cursor-pointer whitespace-nowrap ${
                  leaveFilter === st
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>

        {filteredLeaves.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No {leaveFilter === 'all' ? '' : leaveFilter} requests in the queue.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredLeaves.map((req) => (
              <div
                key={req.id}
                className="p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="space-y-1.5 max-w-2xl">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="font-semibold text-sm text-slate-900">
                      {req.employeeName}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{req.department}</span>
                    <span aria-hidden="true">·</span>
                    <span className="capitalize font-medium text-slate-700">{req.type}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {req.startDate === req.endDate
                        ? req.startDate
                        : `${req.startDate} to ${req.endDate}`}
                    </span>
                  </div>
                  <p className="text-sm text-slate-700">{req.reason}</p>
                  {req.reviewerNote && (
                    <p className="text-xs text-slate-500">Manager Note: {req.reviewerNote}</p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3 shrink-0">
                  {req.status === 'pending' ? (
                    <>
                      <input
                        type="text"
                        maxLength={300}
                        placeholder="Optional review note..."
                        value={reviewNotes[req.id] || ''}
                        onChange={(e) =>
                          setReviewNotes((prev) => ({ ...prev, [req.id]: e.target.value }))
                        }
                        className="h-9 px-3 text-xs border border-slate-200 rounded-lg w-48"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleReviewLeave(req.id, 'approved')}
                        className="inline-flex items-center gap-1 h-9 px-3 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Approve
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleReviewLeave(req.id, 'rejected')}
                        className="inline-flex items-center gap-1 h-9 px-3 text-xs font-medium text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        Reject
                      </button>
                    </>
                  ) : (
                    <LeaveStatusText status={req.status} />
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {modals}
    </div>
  );
}
