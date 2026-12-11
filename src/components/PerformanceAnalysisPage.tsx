import { useEffect, useMemo, useState } from 'react';
import { Award, Download, Pencil, TrendingUp, Users, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { computeEmployeePerformance, exportAttendanceCsv } from '../lib/analytics';
import { adminSavePerformanceReview } from '../lib/attendanceService';
import { toFriendlyMessage } from '../lib/errors';
import type { EmployeeProfile } from '../types';
import { AttendanceStatusText } from './StatusBadge';

export function PerformanceAnalysisPage({
  mode,
  selectedEmployeeId,
  onSelectEmployeeId,
  initialSubView,
}: {
  mode: 'employee' | 'admin';
  selectedEmployeeId: string;
  onSelectEmployeeId: (id: string) => void;
  initialSubView?: 'individual' | 'workforce';
}) {
  const { profile, employees, attendanceRecords, leaveRequests, performanceReviews } = useApp();

  const [rangeDays, setRangeDays] = useState<7 | 30 | 90>(30);
  const [adminSubView, setAdminSubView] = useState<'individual' | 'workforce'>(
    mode === 'admin' ? initialSubView || 'workforce' : 'individual'
  );

  useEffect(() => {
    if (mode === 'admin' && initialSubView) {
      setAdminSubView(initialSubView);
    }
  }, [mode, initialSubView, selectedEmployeeId]);
  const [hoveredDay, setHoveredDay] = useState<{
    date: string;
    status: string;
    hours: number;
  } | null>(null);

  // Admin evaluation modal
  const [reviewModalOpen, setReviewModalOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [reviewForm, setReviewForm] = useState({
    period: '2026-Q4',
    productivityScore: 90,
    reliabilityScore: 92,
    collaborationScore: 88,
    summary: '',
  });

  const targetEmployee: EmployeeProfile | null = useMemo(() => {
    if (mode === 'employee') return profile;
    return (
      employees.find((e) => e.uid === selectedEmployeeId) ||
      profile ||
      employees[0] ||
      null
    );
  }, [mode, profile, employees, selectedEmployeeId]);

  const targetMetrics = useMemo(() => {
    if (!targetEmployee) return null;
    return computeEmployeePerformance(
      targetEmployee,
      attendanceRecords,
      leaveRequests,
      performanceReviews,
      rangeDays
    );
  }, [targetEmployee, attendanceRecords, leaveRequests, performanceReviews, rangeDays]);

  const workforceMetrics = useMemo(() => {
    if (mode !== 'admin') return [];
    return employees
      .map((emp) =>
        computeEmployeePerformance(
          emp,
          attendanceRecords,
          leaveRequests,
          performanceReviews,
          rangeDays
        )
      )
      .sort((a, b) => b.compositeScore - a.compositeScore);
  }, [mode, employees, attendanceRecords, leaveRequests, performanceReviews, rangeDays]);

  const targetEmployeeRecords = useMemo(() => {
    if (!targetEmployee) return [];
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - rangeDays);
    const cutoffStr = cutoff.toISOString().slice(0, 10);
    return attendanceRecords
      .filter((r) => r.employeeId === targetEmployee.uid && r.date >= cutoffStr)
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [attendanceRecords, targetEmployee, rangeDays]);

  const openEvaluationModal = () => {
    if (!targetMetrics) return;
    const rev = targetMetrics.latestReview;
    setReviewForm({
      period: rev?.period || '2026-Q4',
      productivityScore: rev?.productivityScore ?? 90,
      reliabilityScore: rev?.reliabilityScore ?? 92,
      collaborationScore: rev?.collaborationScore ?? 88,
      summary: rev?.summary || '',
    });
    setReviewModalOpen(true);
  };

  const handleSaveEvaluation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !targetEmployee) return;
    setBusy(true);
    setFeedback(null);
    try {
      await adminSavePerformanceReview(profile, targetEmployee, reviewForm);
      setReviewModalOpen(false);
      setFeedback(`Saved ${reviewForm.period} evaluation for ${targetEmployee.name}.`);
    } catch (err) {
      setFeedback(toFriendlyMessage(err, 'Unable to save evaluation. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  if (!targetEmployee || !targetMetrics) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
        Loading performance metrics...
      </div>
    );
  }

  const maxWeeklyHours = Math.max(
    targetEmployee.weeklyTargetHours || 40,
    ...targetMetrics.weeklySeries.map((w) => w.hours),
    10
  );

  const heatmapColor = (status: string) => {
    switch (status) {
      case 'present':
        return 'bg-emerald-500';
      case 'late':
      case 'half-day':
        return 'bg-amber-400';
      case 'on-leave':
        return 'bg-blue-400';
      case 'absent':
        return 'bg-red-500';
      case 'weekend':
        return 'bg-slate-100';
      default:
        return 'bg-slate-200/70';
    }
  };

  return (
    <div className="space-y-6">
      {feedback && (
        <div className="px-4 py-3 rounded-lg border bg-emerald-50 border-emerald-200 text-emerald-800 text-sm">
          {feedback}
        </div>
      )}

      {/* Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            {mode === 'admin' && adminSubView === 'workforce'
              ? 'Workforce Performance Analysis'
              : `${targetEmployee.name} — Performance Analysis`}
          </h2>
          <p className="text-xs text-slate-500">
            Attendance reliability, shift punctuality, hour targets, and evaluation scores
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {mode === 'admin' && (
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setAdminSubView('workforce')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  adminSubView === 'workforce'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Team Comparison
              </button>
              <button
                type="button"
                onClick={() => setAdminSubView('individual')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  adminSubView === 'individual'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Individual Report
              </button>
            </div>
          )}

          {mode === 'admin' && adminSubView === 'individual' && (
            <select
              value={targetEmployee.uid}
              onChange={(e) => onSelectEmployeeId(e.target.value)}
              className="h-9 px-3 text-xs bg-white border border-slate-200 rounded-lg"
            >
              {employees.map((e) => (
                <option key={e.uid} value={e.uid}>
                  {e.name} ({e.department})
                </option>
              ))}
            </select>
          )}

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {([7, 30, 90] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setRangeDays(d)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md tabular-nums transition-colors cursor-pointer whitespace-nowrap ${
                  rangeDays === d
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {d}d
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() =>
              exportAttendanceCsv(
                targetEmployeeRecords,
                `performance_${targetEmployee.uid}_${rangeDays}d.csv`
              )
            }
            className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Admin Workforce Comparison Matrix */}
      {mode === 'admin' && adminSubView === 'workforce' ? (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="text-xs text-slate-500">Employees Evaluated</div>
              <div className="text-2xl font-mono font-semibold text-slate-900 tabular-nums mt-2">
                {workforceMetrics.length}
              </div>
              <div className="text-xs text-slate-400 mt-1">Rolling {rangeDays}-day window</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="text-xs text-slate-500">Avg Attendance Rate</div>
              <div className="text-2xl font-mono font-semibold text-emerald-700 tabular-nums mt-2">
                {workforceMetrics.length > 0
                  ? Math.round(
                      workforceMetrics.reduce((s, m) => s + m.attendanceRate, 0) /
                        workforceMetrics.length
                    )
                  : 0}
                %
              </div>
              <div className="text-xs text-slate-400 mt-1">Across logged shifts</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="text-xs text-slate-500">Avg Punctuality</div>
              <div className="text-2xl font-mono font-semibold text-slate-900 tabular-nums mt-2">
                {workforceMetrics.length > 0
                  ? Math.round(
                      workforceMetrics.reduce((s, m) => s + m.punctualityRate, 0) /
                        workforceMetrics.length
                    )
                  : 0}
                %
              </div>
              <div className="text-xs text-slate-400 mt-1">Within 15m shift grace</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="text-xs text-slate-500">Total Hours Logged</div>
              <div className="text-2xl font-mono font-semibold text-slate-900 tabular-nums mt-2">
                {workforceMetrics.reduce((s, m) => s + m.totalHoursWorked, 0).toFixed(1)}h
              </div>
              <div className="text-xs text-slate-400 mt-1">Verified work time</div>
            </div>
          </div>

          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-blue-600" />
                <h3 className="text-base font-semibold text-slate-900">
                  Team Performance Matrix
                </h3>
              </div>
              <span className="text-xs text-slate-500">
                Click any row to open detailed individual analysis &amp; evaluation
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-4">Employee</th>
                    <th className="py-2.5 px-4 text-right">Attendance</th>
                    <th className="py-2.5 px-4 text-right">Punctuality</th>
                    <th className="py-2.5 px-4 text-right">Avg Daily Hrs</th>
                    <th className="py-2.5 px-4 text-right">Streak</th>
                    <th className="py-2.5 px-4 text-right">Manager Rating</th>
                    <th className="py-2.5 px-4 text-right">Composite</th>
                    <th className="py-2.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {workforceMetrics.map((m) => (
                    <tr
                      key={m.employee.uid}
                      onClick={() => {
                        onSelectEmployeeId(m.employee.uid);
                        setAdminSubView('individual');
                      }}
                      className="hover:bg-slate-50 cursor-pointer"
                    >
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{m.employee.name}</div>
                        <div className="text-xs text-slate-500">
                          {m.employee.department} · {m.employee.jobTitle}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-right tabular-nums text-slate-800">
                        {m.attendanceRate}%
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-right tabular-nums text-slate-800">
                        {m.punctualityRate}%
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-right tabular-nums text-slate-800">
                        {m.avgDailyHours.toFixed(1)}h
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-right tabular-nums text-slate-700">
                        {m.currentStreak}d
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-right tabular-nums text-slate-700">
                        {m.latestReview ? `${m.latestReview.overallRating}/100` : 'Pending'}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs font-semibold text-right tabular-nums text-blue-700">
                        {m.compositeScore}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <span className="text-xs font-medium text-blue-600">Inspect</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : (
        /* Individual Performance Analysis Page (Employee's own view or Admin Individual Deep Dive) */
        <div className="space-y-6">
          {/* 4-column Performance KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-500">Performance Index</span>
                <Award className="w-4 h-4 text-blue-600" />
              </div>
              <div className="text-2xl font-mono font-semibold text-slate-900 tabular-nums mt-2">
                {targetMetrics.compositeScore}
                <span className="text-sm font-normal text-slate-400"> / 100</span>
              </div>
              <div className="text-xs text-slate-500 mt-1">
                Weighted attendance, punctuality &amp; review
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="text-xs text-slate-500">Attendance Rate</div>
              <div className="text-2xl font-mono font-semibold text-emerald-700 tabular-nums mt-2">
                {targetMetrics.attendanceRate}%
              </div>
              <div className="text-xs text-slate-500 mt-1 tabular-nums">
                {targetMetrics.presentDays + targetMetrics.lateDays + targetMetrics.halfDays} worked ·{' '}
                {targetMetrics.absentDays} absent
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="text-xs text-slate-500">Punctuality Score</div>
              <div className="text-2xl font-mono font-semibold text-slate-900 tabular-nums mt-2">
                {targetMetrics.punctualityRate}%
              </div>
              <div className="text-xs text-slate-500 mt-1 tabular-nums">
                On-time streak: {targetMetrics.currentStreak} days
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="text-xs text-slate-500">Avg Daily Hours</div>
              <div className="text-2xl font-mono font-semibold text-slate-900 tabular-nums mt-2">
                {targetMetrics.avgDailyHours.toFixed(1)}h
              </div>
              <div className="text-xs text-slate-500 mt-1 tabular-nums">
                {targetMetrics.totalHoursWorked.toFixed(1)}h total · {targetMetrics.targetCompletionRate}% of target
              </div>
            </div>
          </div>

          {/* Charts Row: Weekly Hours Trend + Punctuality Distribution */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between space-y-5">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    Weekly Hours Worked vs Target
                  </h3>
                  <p className="text-xs text-slate-500">
                    Last 6 weeks against {targetEmployee.weeklyTargetHours}h weekly benchmark
                  </p>
                </div>
                <div className="flex items-center gap-4 text-xs text-slate-500">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-blue-600 inline-block" />
                    Logged Hours
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-3 border-t-2 border-dashed border-slate-400 inline-block" />
                    Target ({targetEmployee.weeklyTargetHours}h)
                  </span>
                </div>
              </div>

              <div className="w-full pt-2">
                <svg
                  viewBox="0 0 560 190"
                  className="w-full h-48 overflow-visible"
                  role="img"
                  aria-label="Weekly worked hours bar chart"
                >
                  {/* Target Line */}
                  {(() => {
                    const targetY =
                      150 -
                      Math.min(
                        135,
                        ((targetEmployee.weeklyTargetHours || 40) / maxWeeklyHours) * 135
                      );
                    return (
                      <line
                        x1={28}
                        y1={targetY}
                        x2={548}
                        y2={targetY}
                        stroke="#94a3b8"
                        strokeWidth={1.5}
                        strokeDasharray="4 4"
                      />
                    );
                  })()}

                  {/* Baseline */}
                  <line x1={28} y1={150} x2={548} y2={150} stroke="#e2e8f0" strokeWidth={1} />

                  {targetMetrics.weeklySeries.map((wk, idx) => {
                    const barHeight = Math.max(
                      4,
                      (wk.hours / maxWeeklyHours) * 135
                    );
                    const x = 48 + idx * 84;
                    const y = 150 - barHeight;
                    const meetsTarget = wk.hours >= (targetEmployee.weeklyTargetHours || 40);
                    return (
                      <g key={wk.label}>
                        <rect
                          x={x}
                          y={y}
                          width={44}
                          height={barHeight}
                          rx={4}
                          fill={meetsTarget ? '#16a34a' : '#2563eb'}
                        />
                        <text
                          x={x + 22}
                          y={y - 6}
                          textAnchor="middle"
                          className="fill-slate-700 text-[11px] font-mono"
                        >
                          {wk.hours.toFixed(1)}h
                        </text>
                        <text
                          x={x + 22}
                          y={170}
                          textAnchor="middle"
                          className="fill-slate-500 text-[11px]"
                        >
                          {wk.label}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            </section>

            {/* Punctuality & Manager Review Panel */}
            <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    Shift Composition &amp; KPI Review
                  </h3>
                  <p className="text-xs text-slate-500">
                    {targetMetrics.totalDaysLogged} entries in selected window
                  </p>
                </div>
                {mode === 'admin' && (
                  <button
                    type="button"
                    onClick={openEvaluationModal}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 cursor-pointer whitespace-nowrap"
                  >
                    <Pencil className="w-3 h-3" />
                    Evaluate
                  </button>
                )}
              </div>

              {/* Attendance Breakdown List */}
              <div className="space-y-2.5 text-xs">
                {[
                  {
                    label: 'On-Time Present',
                    count: targetMetrics.presentDays,
                    color: 'bg-emerald-500',
                  },
                  {
                    label: 'Late Arrivals',
                    count: targetMetrics.lateDays,
                    color: 'bg-amber-400',
                  },
                  {
                    label: 'Half Days',
                    count: targetMetrics.halfDays,
                    color: 'bg-amber-600',
                  },
                  {
                    label: 'Approved Leave / Absent',
                    count: targetMetrics.onLeaveDays + targetMetrics.absentDays,
                    color: 'bg-slate-400',
                  },
                ].map((row) => {
                  const pct =
                    targetMetrics.totalDaysLogged > 0
                      ? Math.round((row.count / targetMetrics.totalDaysLogged) * 100)
                      : 0;
                  return (
                    <div key={row.label} className="space-y-1">
                      <div className="flex items-center justify-between text-slate-700">
                        <span>{row.label}</span>
                        <span className="font-mono tabular-nums text-slate-900">
                          {row.count}d ({pct}%)
                        </span>
                      </div>
                      <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className={`h-full ${row.color} rounded-full`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Latest Manager Evaluation */}
              <div className="pt-4 border-t border-slate-100 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900">
                    Manager Evaluation{' '}
                    {targetMetrics.latestReview ? `(${targetMetrics.latestReview.period})` : ''}
                  </span>
                  <span className="font-mono text-xs font-semibold text-blue-700 tabular-nums">
                    {targetMetrics.latestReview
                      ? `${targetMetrics.latestReview.overallRating} / 100`
                      : 'Not Evaluated'}
                  </span>
                </div>

                {targetMetrics.latestReview ? (
                  <>
                    <div className="grid grid-cols-3 gap-2 text-xs">
                      <div className="p-2 bg-slate-50 border border-slate-100 rounded-lg">
                        <div className="text-slate-500">Productivity</div>
                        <div className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                          {targetMetrics.latestReview.productivityScore}%
                        </div>
                      </div>
                      <div className="p-2 bg-slate-50 border border-slate-100 rounded-lg">
                        <div className="text-slate-500">Reliability</div>
                        <div className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                          {targetMetrics.latestReview.reliabilityScore}%
                        </div>
                      </div>
                      <div className="p-2 bg-slate-50 border border-slate-100 rounded-lg">
                        <div className="text-slate-500">Teamwork</div>
                        <div className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                          {targetMetrics.latestReview.collaborationScore}%
                        </div>
                      </div>
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      &ldquo;{targetMetrics.latestReview.summary}&rdquo; —{' '}
                      <span className="text-slate-500">
                        {targetMetrics.latestReview.reviewerName}
                      </span>
                    </p>
                  </>
                ) : (
                  <p className="text-xs text-slate-500">
                    No formal manager evaluation has been recorded yet for this employee.
                  </p>
                )}
              </div>
            </section>
          </div>

          {/* 12-Week Attendance Consistency Heatmap */}
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-blue-600" />
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    12-Week Attendance Consistency Heatmap
                  </h3>
                  <p className="text-xs text-slate-500">
                    {hoveredDay
                      ? `${hoveredDay.date} · ${hoveredDay.status.toUpperCase()} · ${hoveredDay.hours.toFixed(2)}h`
                      : 'Hover any day cell to inspect date, status, and hours logged'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-sm bg-emerald-500 inline-block" />
                  Present
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-sm bg-amber-400 inline-block" />
                  Late / Half
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-sm bg-blue-400 inline-block" />
                  On Leave
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-sm bg-red-500 inline-block" />
                  Absent
                </span>
              </div>
            </div>

            <div className="grid grid-cols-12 sm:grid-cols-21 md:grid-cols-28 gap-1.5">
              {targetMetrics.heatmapDays.map((day) => (
                <button
                  key={day.date}
                  type="button"
                  onMouseEnter={() => setHoveredDay(day)}
                  onFocus={() => setHoveredDay(day)}
                  aria-label={`${day.date}: ${day.status}`}
                  className={`h-5 rounded-sm transition-transform hover:scale-110 ${heatmapColor(day.status)}`}
                />
              ))}
            </div>
          </section>

          {/* Recent Evaluated Period Attendance Ledger */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                Period Attendance Breakdown ({rangeDays} Days)
              </h3>
              <span className="text-xs text-slate-500 tabular-nums">
                {targetEmployeeRecords.length} shifts logged
              </span>
            </div>
            {targetEmployeeRecords.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No shifts logged in the last {rangeDays} days.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                      <th className="py-2.5 px-4">Date</th>
                      <th className="py-2.5 px-4">Clock In</th>
                      <th className="py-2.5 px-4">Clock Out</th>
                      <th className="py-2.5 px-4 text-right">Net Hours</th>
                      <th className="py-2.5 px-4">Status</th>
                      <th className="py-2.5 px-4">Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {targetEmployeeRecords.slice(0, 20).map((rec) => (
                      <tr key={rec.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-mono text-xs text-slate-900 tabular-nums">
                          {rec.date}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs text-slate-700 tabular-nums">
                          {rec.clockIn}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs text-slate-700 tabular-nums">
                          {rec.clockOut || 'Active'}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs font-semibold text-slate-900 text-right tabular-nums">
                          {rec.totalHours > 0 ? `${rec.totalHours.toFixed(2)}h` : '—'}
                        </td>
                        <td className="py-2.5 px-4">
                          <AttendanceStatusText status={rec.status} />
                        </td>
                        <td className="py-2.5 px-4 text-xs text-slate-500 max-w-sm truncate">
                          {rec.notes || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* Admin Performance Evaluation Modal */}
      {reviewModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEvaluation}
            className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-slate-900">
                Evaluate {targetEmployee.name}
              </h3>
              <button
                type="button"
                onClick={() => setReviewModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium text-slate-700">Review Period</label>
              <input
                type="text"
                required
                maxLength={20}
                value={reviewForm.period}
                onChange={(e) => setReviewForm({ ...reviewForm, period: e.target.value })}
                placeholder="e.g., 2026-Q4"
                className="w-full h-9 px-3 text-sm border border-slate-200 rounded-lg"
              />
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700">Productivity</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  required
                  value={reviewForm.productivityScore}
                  onChange={(e) =>
                    setReviewForm({ ...reviewForm, productivityScore: Number(e.target.value) })
                  }
                  className="w-full h-9 px-3 text-sm border border-slate-200 rounded-lg tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700">Reliability</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  required
                  value={reviewForm.reliabilityScore}
                  onChange={(e) =>
                    setReviewForm({ ...reviewForm, reliabilityScore: Number(e.target.value) })
                  }
                  className="w-full h-9 px-3 text-sm border border-slate-200 rounded-lg tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700">Collaboration</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  required
                  value={reviewForm.collaborationScore}
                  onChange={(e) =>
                    setReviewForm({ ...reviewForm, collaborationScore: Number(e.target.value) })
                  }
                  className="w-full h-9 px-3 text-sm border border-slate-200 rounded-lg tabular-nums"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium text-slate-700">Manager Summary</label>
              <textarea
                rows={3}
                required
                minLength={3}
                maxLength={500}
                value={reviewForm.summary}
                onChange={(e) => setReviewForm({ ...reviewForm, summary: e.target.value })}
                placeholder="Key strengths, attendance consistency, and focus areas..."
                className="w-full p-3 text-sm border border-slate-200 rounded-lg"
              />
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setReviewModalOpen(false)}
                className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                {busy ? 'Saving...' : 'Save Evaluation'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
