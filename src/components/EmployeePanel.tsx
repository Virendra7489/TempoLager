import { useEffect, useMemo, useState } from 'react';
import {
  CalendarPlus,
  Download,
  LogIn,
  LogOut,
  Pencil,
  QrCode,
  Search,
  Trash2,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  clockInEmployee,
  clockOutEmployee,
  qrTakeAttendance,
  submitLeaveRequest,
  updateOwnWorkProfile,
  withdrawLeaveRequest,
} from '../lib/attendanceService';
import { exportAttendanceCsv } from '../lib/analytics';
import { toFriendlyMessage } from '../lib/errors';
import { buildEmployeeQrString, getQrCooldownStatus, parseQrPayload } from '../lib/qrAttendance';
import {
  formatHours,
  getTodayDateStr,
  parseTimeToMinutes,
} from '../lib/validation';
import { dispatchLateEmailAlert, type LateEmailAlertBundle } from '../lib/email';
import type { AttendanceStatus, EmployeeTab, LeaveType } from '../types';
import { LateEmailAlertCard } from './LateEmailAlertCard';
import { LiveQrScanner, QrBadgeModal } from './QrCodeModal';
import { AttendanceStatusText, LeaveStatusText } from './StatusBadge';

export function EmployeePanel({ activeTab }: { activeTab: EmployeeTab }) {
  const { profile, attendanceRecords, leaveRequests, emailConfig } = useApp();

  const [nowTime, setNowTime] = useState(() => new Date());
  const [notes, setNotes] = useState('');
  const [breakMinutes, setBreakMinutes] = useState(30);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [lateEmailAlert, setLateEmailAlert] = useState<LateEmailAlertBundle | null>(null);
  const [badgeOpen, setBadgeOpen] = useState(false);

  // Filters for personal attendance history
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | AttendanceStatus>('all');

  // Profile quick-edit modal
  const [editingProfile, setEditingProfile] = useState(false);
  const [editName, setEditName] = useState(profile?.name || '');
  const [editDept, setEditDept] = useState(profile?.department || '');
  const [editTitle, setEditTitle] = useState(profile?.jobTitle || '');

  // Leave request form
  const today = getTodayDateStr();
  const [leaveType, setLeaveType] = useState<LeaveType>('annual');
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [reason, setReason] = useState('');

  useEffect(() => {
    const timer = setInterval(() => setNowTime(new Date()), 15000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (profile) {
      setEditName(profile.name);
      setEditDept(profile.department);
      setEditTitle(profile.jobTitle);
    }
  }, [profile]);

  const myRecords = useMemo(
    () =>
      attendanceRecords
        .filter((r) => r.employeeId === profile?.uid)
        .sort((a, b) => b.date.localeCompare(a.date)),
    [attendanceRecords, profile?.uid]
  );

  const todayRecord = useMemo(
    () => myRecords.find((r) => r.date === today) || null,
    [myRecords, today]
  );

  const myLeaves = useMemo(
    () =>
      leaveRequests
        .filter((l) => l.employeeId === profile?.uid)
        .sort((a, b) => b.startDate.localeCompare(a.startDate)),
    [leaveRequests, profile?.uid]
  );

  const filteredRecords = useMemo(() => {
    return myRecords.filter((rec) => {
      if (statusFilter !== 'all' && rec.status !== statusFilter) return false;
      if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        return rec.date.includes(q) || rec.notes.toLowerCase().includes(q);
      }
      return true;
    });
  }, [myRecords, statusFilter, searchTerm]);

  const elapsedMinutes = useMemo(() => {
    if (!todayRecord || todayRecord.clockOut) return 0;
    const inMin = parseTimeToMinutes(todayRecord.clockIn);
    const currMin = nowTime.getHours() * 60 + nowTime.getMinutes();
    return Math.max(0, currMin - inMin);
  }, [todayRecord, nowTime]);

  const qrCooldown = useMemo(() => {
    if (!profile) {
      return {
        blocked: false,
        lastScanMs: null,
        lastScanTimeLabel: '',
        nextAllowedMs: null,
        nextAllowedTimeLabel: '',
        remainingMinutes: 0,
      };
    }
    return getQrCooldownStatus(profile.uid, todayRecord, nowTime.getTime());
  }, [profile, todayRecord, nowTime]);

  const handleClockIn = async () => {
    if (!profile) return;
    setBusy(true);
    setFeedback(null);
    try {
      const result = await clockInEmployee(profile, 'office', notes);
      setNotes('');
      if (result.status === 'late') {
        const alert = await dispatchLateEmailAlert({
          employee: profile,
          date: result.date,
          clockIn: result.clockIn,
          adminEmails: emailConfig.adminAlertEmail ? [emailConfig.adminAlertEmail] : undefined,
          emailFrom: emailConfig.emailFrom,
        });
        setLateEmailAlert(alert);
        setFeedback({
          type: 'ok',
          text: alert.autoSent
            ? `Clocked in late at ${result.clockIn}. Email alert sent to you and Admin.`
            : `Clocked in late at ${result.clockIn}. Email alert prepared for you and Admin below.`,
        });
      } else {
        setFeedback({ type: 'ok', text: 'Clocked in for today.' });
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text: toFriendlyMessage(err, 'Unable to clock in right now. Please try again.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleClockOut = async () => {
    if (!todayRecord) return;
    setBusy(true);
    setFeedback(null);
    try {
      await clockOutEmployee(todayRecord, breakMinutes, notes || todayRecord.notes);
      setNotes('');
      setFeedback({ type: 'ok', text: 'Shift completed and logged.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: toFriendlyMessage(err, 'Unable to clock out right now. Please try again.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleQrScanned = async (rawText: string) => {
    if (!profile) return;

    const parsed = parseQrPayload(rawText);
    if (!parsed.valid) {
      setFeedback({ type: 'err', text: parsed.error });
      return;
    }

    if (parsed.payload.kind !== 'station') {
      setFeedback({
        type: 'err',
        text: "Please scan today's Office QR code. Employee badges can only be scanned at the Admin kiosk.",
      });
      return;
    }

    if (parsed.payload.date !== today) {
      setFeedback({
        type: 'err',
        text: `This Office QR code is for ${parsed.payload.date}. Please scan today's (${today}) Office QR code.`,
      });
      return;
    }

    const stationLabel = parsed.payload.station;

    setBusy(true);
    setFeedback(null);
    try {
      const outcome = await qrTakeAttendance(profile, todayRecord, stationLabel);
      setNowTime(new Date());
      if (outcome.status === 'clocked-in') {
        if (outcome.attendanceStatus === 'late') {
          const alert = await dispatchLateEmailAlert({
            employee: profile,
            date: outcome.date,
            clockIn: outcome.clockIn,
            adminEmails: emailConfig.adminAlertEmail ? [emailConfig.adminAlertEmail] : undefined,
            emailFrom: emailConfig.emailFrom,
          });
          setLateEmailAlert(alert);
          setFeedback({
            type: 'ok',
            text: alert.autoSent
              ? `QR verified (${stationLabel}). Clocked in late at ${outcome.clockIn} — Email alert sent to you and Admin.`
              : `QR verified (${stationLabel}). Clocked in late at ${outcome.clockIn} — send Email alert to you and Admin below.`,
          });
        } else {
          setFeedback({
            type: 'ok',
            text: `QR verified (${stationLabel}). Clocked in for today (next QR scan available in 1 hour).`,
          });
        }
      } else if (outcome.status === 'clocked-out') {
        setFeedback({
          type: 'ok',
          text: `QR verified (${stationLabel}). Shift completed and clocked out.`,
        });
      } else if (outcome.status === 'cooldown') {
        setFeedback({
          type: 'err',
          text: `Your QR code was already scanned at ${outcome.lastScanTime}. One QR scan per employee is allowed per hour — next scan available in ${outcome.remainingMinutes}m (at ${outcome.nextAllowedTime}).`,
        });
      } else {
        setFeedback({ type: 'err', text: 'You have already clocked in and out for today.' });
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

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setBusy(true);
    try {
      await updateOwnWorkProfile(profile.uid, {
        name: editName,
        department: editDept,
        jobTitle: editTitle,
        workMode: profile.workMode || 'office',
      });
      setEditingProfile(false);
      setFeedback({ type: 'ok', text: 'Profile updated.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: toFriendlyMessage(err, 'Could not update profile. Please try again.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    if (reason.trim().length < 3) {
      setFeedback({ type: 'err', text: 'Please enter a reason (at least 3 characters).' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await submitLeaveRequest(profile, {
        type: leaveType,
        startDate,
        endDate: endDate < startDate ? startDate : endDate,
        reason,
      });
      setReason('');
      setFeedback({ type: 'ok', text: 'Request submitted for review.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: toFriendlyMessage(err, 'Could not submit request. Please try again.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleWithdrawLeave = async (id: string) => {
    setBusy(true);
    try {
      await withdrawLeaveRequest(id);
      setFeedback({ type: 'ok', text: 'Pending request withdrawn.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: toFriendlyMessage(err, 'Unable to withdraw request. Please try again.'),
      });
    } finally {
      setBusy(false);
    }
  };

  if (!profile) return null;

  const monthlyWorked = myRecords.slice(0, 30);
  const totalHours30d = monthlyWorked.reduce((acc, r) => acc + (r.totalHours || 0), 0);
  const onTime30d = monthlyWorked.filter((r) => r.status === 'present').length;
  const pendingLeavesCount = myLeaves.filter((l) => l.status === 'pending').length;

  if (activeTab === 'leave') {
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

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleSubmitLeave}
            className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center gap-2 text-slate-900">
              <CalendarPlus className="w-4 h-4 text-blue-600" />
              <h2 className="text-base font-semibold">Submit Leave or Regularization</h2>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">Request Type</label>
              <select
                value={leaveType}
                onChange={(e) => setLeaveType(e.target.value as LeaveType)}
                className="w-full h-10 px-3 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="annual">Annual Leave</option>
                <option value="sick">Sick Leave</option>
                <option value="personal">Personal Time Off</option>
                <option value="regularization">Attendance Regularization</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700">Start Date</label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  required
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-200 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700">End Date</label>
                <input
                  type="date"
                  value={endDate}
                  min={startDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  required
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-200 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">Reason / Context</label>
              <textarea
                rows={3}
                maxLength={400}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Provide brief details for your manager..."
                required
                className="w-full p-3 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-medium rounded-lg transition-colors cursor-pointer"
            >
              {busy ? 'Submitting...' : 'Submit Request'}
            </button>
          </form>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">My Requests</h2>
              <span className="text-xs text-slate-500 tabular-nums">
                {myLeaves.length} total · {pendingLeavesCount} pending
              </span>
            </div>

            {myLeaves.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No leave or regularization requests submitted yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                      <th className="py-2.5 px-4">Type</th>
                      <th className="py-2.5 px-4">Dates</th>
                      <th className="py-2.5 px-4">Reason</th>
                      <th className="py-2.5 px-4">Status</th>
                      <th className="py-2.5 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {myLeaves.map((req) => (
                      <tr key={req.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-medium text-slate-900 capitalize whitespace-nowrap">
                          {req.type}
                        </td>
                        <td className="py-3 px-4 text-slate-600 font-mono text-xs tabular-nums whitespace-nowrap">
                          {req.startDate === req.endDate
                            ? req.startDate
                            : `${req.startDate} → ${req.endDate}`}
                        </td>
                        <td className="py-3 px-4 text-slate-600 max-w-xs">
                          <div className="truncate">{req.reason}</div>
                          {req.reviewerNote && (
                            <div className="text-xs text-slate-400 truncate">
                              Note: {req.reviewerNote}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <LeaveStatusText status={req.status} />
                        </td>
                        <td className="py-3 px-4 text-right">
                          {req.status === 'pending' ? (
                            <button
                              type="button"
                              onClick={() => handleWithdrawLeave(req.id)}
                              disabled={busy}
                              className="inline-flex items-center gap-1 text-xs text-red-600 hover:text-red-700 font-medium cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Withdraw
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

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

      {/* Top Row: Live Time Clock & Personal Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="text-xs text-slate-500 flex items-center gap-2">
                <span>{profile.department}</span>
                <span aria-hidden="true">·</span>
                <span>
                  Shift {profile.shiftStart} – {profile.shiftEnd}
                </span>
              </div>
              <h2 className="text-xl font-semibold text-slate-900 mt-1">
                Today&apos;s Attendance Console
              </h2>
            </div>

            <div className="text-right">
              <div className="text-2xl font-mono font-semibold text-slate-900 tabular-nums">
                {nowTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </div>
              <div className="text-xs text-slate-500 tabular-nums">{today}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-5 pt-3 border-t border-slate-100 items-start">
            <div className="md:col-span-6 space-y-4">
              {!todayRecord ? (
                <>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700">
                      Attendance Note (optional)
                    </label>
                    <input
                      type="text"
                      maxLength={300}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Optional check-in note..."
                      className="w-full h-9 px-3 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleClockIn}
                    disabled={busy}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-slate-800 text-sm font-medium rounded-lg transition-colors cursor-pointer"
                  >
                    <LogIn className="w-4 h-4" />
                    {busy ? 'Recording...' : 'Manual Clock In'}
                  </button>
                </>
              ) : !todayRecord.clockOut ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3 py-2 px-3 bg-slate-50 border border-slate-200 rounded-lg text-sm">
                    <div className="space-x-2">
                      <span className="text-slate-500">Clocked in at</span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {todayRecord.clockIn}
                      </span>
                    </div>
                    <div className="font-mono text-sm font-medium text-blue-700 tabular-nums">
                      Elapsed: {formatHours(elapsedMinutes / 60)}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-slate-700">
                        Break (min)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={480}
                        value={breakMinutes}
                        onChange={(e) => setBreakMinutes(Number(e.target.value))}
                        className="w-full h-9 px-3 text-sm bg-white border border-slate-200 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-slate-700">
                        Checkout Note
                      </label>
                      <input
                        type="text"
                        maxLength={300}
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder={todayRecord.notes || 'Optional note'}
                        className="w-full h-9 px-3 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                  </div>

                  {qrCooldown.blocked && (
                    <div className="px-3 py-2 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800">
                      QR cooldown active (1 scan/hour): scanned at {qrCooldown.lastScanTimeLabel}. Next QR scan allowed at {qrCooldown.nextAllowedTimeLabel} ({qrCooldown.remainingMinutes}m remaining).
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={handleClockOut}
                    disabled={busy}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-medium rounded-lg transition-colors cursor-pointer"
                  >
                    <LogOut className="w-4 h-4" />
                    {busy ? 'Closing Shift...' : 'Manual Clock Out'}
                  </button>
                </>
              ) : (
                <div className="space-y-3">
                  <AttendanceStatusText status={todayRecord.status} />
                  <div className="text-sm text-slate-600 tabular-nums">
                    Logged <span className="font-mono font-medium text-slate-900">{todayRecord.clockIn}</span> to{' '}
                    <span className="font-mono font-medium text-slate-900">{todayRecord.clockOut}</span> ({todayRecord.breakMinutes}m break)
                  </div>
                  <div className="pt-2 border-t border-slate-100">
                    <div className="text-xs text-slate-500">Net Hours Today</div>
                    <div className="text-xl font-mono font-semibold text-slate-900 tabular-nums">
                      {todayRecord.totalHours.toFixed(2)}h
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="md:col-span-6 space-y-2">
              <div className="text-xs font-medium text-slate-700">
                Always-On Office QR Scanner
              </div>
              <LiveQrScanner
                onDetected={handleQrScanned}
                busy={busy}
                compact
                label="Scan Office QR · Always On"
              />
            </div>
          </div>
        </section>

        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between space-y-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-slate-900">{profile.name}</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {profile.jobTitle} · {profile.username ? `@${profile.username}` : profile.email}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setBadgeOpen(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 cursor-pointer whitespace-nowrap"
              >
                <QrCode className="w-3.5 h-3.5" />
                My QR
              </button>
              <button
                type="button"
                onClick={() => setEditingProfile(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
              >
                <Pencil className="w-3.5 h-3.5" />
                Edit Info
              </button>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-4 pt-4 border-t border-slate-100">
            <div>
              <div className="text-xs text-slate-500">Logged (30d)</div>
              <div className="text-lg font-mono font-semibold text-slate-900 tabular-nums mt-1">
                {monthlyWorked.length}d
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">On-Time</div>
              <div className="text-lg font-mono font-semibold text-emerald-700 tabular-nums mt-1">
                {onTime30d}d
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Hours (30d)</div>
              <div className="text-lg font-mono font-semibold text-slate-900 tabular-nums mt-1">
                {totalHours30d.toFixed(1)}h
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
            <span>Weekly Target: {profile.weeklyTargetHours}h</span>
            <span>Shift: {profile.shiftStart} – {profile.shiftEnd}</span>
          </div>
        </section>
      </div>

      {/* Personal Attendance Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">My Attendance History</h3>
            <p className="text-xs text-slate-500">
              Verified daily timestamps and worked hours
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search date or notes..."
                className="h-9 pl-8 pr-3 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | AttendanceStatus)}
              className="h-9 px-3 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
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
              onClick={() => exportAttendanceCsv(filteredRecords, `attendance_${profile.uid}.csv`)}
              className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
          </div>
        </div>

        {filteredRecords.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No attendance entries match your current filter. Clock in above to log your first shift.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-4">Clock In</th>
                  <th className="py-2.5 px-4">Clock Out</th>
                  <th className="py-2.5 px-4 text-right">Break</th>
                  <th className="py-2.5 px-4 text-right">Hours</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredRecords.map((rec) => (
                  <tr key={rec.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-mono text-xs text-slate-900 tabular-nums whitespace-nowrap">
                      {rec.date}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                      {rec.clockIn}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                      {rec.clockOut || 'Active'}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs text-slate-600 text-right tabular-nums whitespace-nowrap">
                      {rec.breakMinutes}m
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs font-semibold text-slate-900 text-right tabular-nums whitespace-nowrap">
                      {rec.totalHours > 0 ? `${rec.totalHours.toFixed(2)}h` : '—'}
                    </td>
                    <td className="py-2.5 px-4">
                      <AttendanceStatusText status={rec.status} />
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-500 max-w-xs truncate">
                      {rec.notes || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Edit Own Profile Modal */}
      {editingProfile && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveProfile}
            className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <h3 className="text-lg font-semibold text-slate-900">Update Work Profile</h3>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">Full Name</label>
              <input
                type="text"
                required
                maxLength={80}
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="w-full h-10 px-3 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700">Department</label>
                <input
                  type="text"
                  required
                  maxLength={60}
                  value={editDept}
                  onChange={(e) => setEditDept(e.target.value)}
                  className="w-full h-10 px-3 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700">Job Title</label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full h-10 px-3 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setEditingProfile(false)}
                className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}

      {badgeOpen && (
        <QrBadgeModal
          title={profile.name}
          subtitle={`${profile.department} · ${profile.jobTitle}`}
          payloadText={buildEmployeeQrString(profile.uid, profile.name)}
          downloadName={`badge_${profile.uid}.png`}
          onClose={() => setBadgeOpen(false)}
        />
      )}
    </div>
  );
}
