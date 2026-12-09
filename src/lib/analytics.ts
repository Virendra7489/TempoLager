import type { AttendanceRecord, EmployeeProfile, LeaveRequest, PerformanceReview } from '../types';

export interface EmployeePerformanceMetrics {
  employee: EmployeeProfile;
  totalDaysLogged: number;
  presentDays: number;
  lateDays: number;
  halfDays: number;
  absentDays: number;
  onLeaveDays: number;
  totalHoursWorked: number;
  avgDailyHours: number;
  attendanceRate: number; // 0-100
  punctualityRate: number; // 0-100
  targetCompletionRate: number; // 0-100+
  currentStreak: number;
  compositeScore: number; // 0-100
  weeklySeries: { label: string; hours: number; target: number; days: number }[];
  heatmapDays: { date: string; status: string; hours: number }[];
  latestReview: PerformanceReview | null;
  approvedLeaveDays: number;
}

export function computeEmployeePerformance(
  employee: EmployeeProfile,
  allRecords: AttendanceRecord[],
  allLeaves: LeaveRequest[],
  allReviews: PerformanceReview[],
  rangeDays: number = 30
): EmployeePerformanceMetrics {
  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - rangeDays);
  const cutoffStr = cutoffDate.toISOString().slice(0, 10);

  const empRecords = allRecords
    .filter((r) => r.employeeId === employee.uid && r.date >= cutoffStr)
    .sort((a, b) => a.date.localeCompare(b.date));

  const empLeaves = allLeaves.filter(
    (l) => l.employeeId === employee.uid && l.status === 'approved'
  );
  const empReviews = allReviews
    .filter((rv) => rv.employeeId === employee.uid)
    .sort((a, b) => b.period.localeCompare(a.period));

  const presentDays = empRecords.filter((r) => r.status === 'present').length;
  const lateDays = empRecords.filter((r) => r.status === 'late').length;
  const halfDays = empRecords.filter((r) => r.status === 'half-day').length;
  const absentDays = empRecords.filter((r) => r.status === 'absent').length;
  const onLeaveDays = empRecords.filter((r) => r.status === 'on-leave').length;

  const workedRecords = empRecords.filter(
    (r) => r.status === 'present' || r.status === 'late' || r.status === 'half-day'
  );
  const totalDaysLogged = empRecords.length;
  const totalHoursWorked = Math.round(
    workedRecords.reduce((acc, r) => acc + (r.totalHours || 0), 0) * 10
  ) / 10;

  const avgDailyHours =
    workedRecords.length > 0
      ? Math.round((totalHoursWorked / workedRecords.length) * 10) / 10
      : 0;

  const attendanceDenominator = workedRecords.length + absentDays;
  const attendanceRate =
    attendanceDenominator > 0
      ? Math.round((workedRecords.length / attendanceDenominator) * 100)
      : 0;

  const punctualityRate =
    workedRecords.length > 0
      ? Math.round((presentDays / workedRecords.length) * 100)
      : 0;

  const expectedDaily = Math.max(1, (employee.weeklyTargetHours || 40) / 5);
  const targetCompletionRate =
    workedRecords.length > 0
      ? Math.min(125, Math.round((avgDailyHours / expectedDaily) * 100))
      : 0;

  // Consecutive on-time (present) streak from most recent records
  let currentStreak = 0;
  const descRecords = [...empRecords].sort((a, b) => b.date.localeCompare(a.date));
  for (const rec of descRecords) {
    if (rec.status === 'present') {
      currentStreak += 1;
    } else if (rec.status === 'on-leave') {
      continue;
    } else {
      break;
    }
  }

  const latestReview = empReviews[0] ?? null;

  // Composite Score weighted from attendance (35%), punctuality (25%), hours target (20%), manager review or consistency (20%)
  const hoursScore = Math.min(100, targetCompletionRate);
  const reviewOrConsistency = latestReview
    ? latestReview.overallRating
    : Math.round((attendanceRate + punctualityRate) / 2);

  const compositeScore =
    totalDaysLogged === 0 && !latestReview
      ? 0
      : Math.round(
          attendanceRate * 0.35 +
            punctualityRate * 0.25 +
            hoursScore * 0.2 +
            reviewOrConsistency * 0.2
        );

  // Weekly Series (last 6 weeks)
  const weeklySeries: { label: string; hours: number; target: number; days: number }[] = [];
  const allEmpRecords = allRecords.filter((r) => r.employeeId === employee.uid);
  const now = new Date();
  for (let w = 5; w >= 0; w--) {
    const weekEnd = new Date(now);
    weekEnd.setDate(now.getDate() - w * 7);
    const weekStart = new Date(weekEnd);
    weekStart.setDate(weekEnd.getDate() - 6);
    const startStr = weekStart.toISOString().slice(0, 10);
    const endStr = weekEnd.toISOString().slice(0, 10);

    const weekLogs = allEmpRecords.filter((r) => r.date >= startStr && r.date <= endStr);
    const hours = Math.round(weekLogs.reduce((s, r) => s + (r.totalHours || 0), 0) * 10) / 10;
    const label = `${weekStart.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
    weeklySeries.push({
      label,
      hours,
      target: employee.weeklyTargetHours || 40,
      days: weekLogs.filter((r) => r.status !== 'absent' && r.status !== 'on-leave').length,
    });
  }

  // 84-day (12-week) Heatmap
  const recordMap = new Map<string, AttendanceRecord>();
  for (const r of allEmpRecords) {
    recordMap.set(r.date, r);
  }
  const heatmapDays: { date: string; status: string; hours: number }[] = [];
  for (let i = 83; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    const dateStr = d.toISOString().slice(0, 10);
    const dayOfWeek = d.getDay();
    const rec = recordMap.get(dateStr);
    if (rec) {
      heatmapDays.push({ date: dateStr, status: rec.status, hours: rec.totalHours });
    } else if (dayOfWeek === 0 || dayOfWeek === 6) {
      heatmapDays.push({ date: dateStr, status: 'weekend', hours: 0 });
    } else {
      heatmapDays.push({ date: dateStr, status: 'none', hours: 0 });
    }
  }

  return {
    employee,
    totalDaysLogged,
    presentDays,
    lateDays,
    halfDays,
    absentDays,
    onLeaveDays,
    totalHoursWorked,
    avgDailyHours,
    attendanceRate,
    punctualityRate,
    targetCompletionRate,
    currentStreak,
    compositeScore,
    weeklySeries,
    heatmapDays,
    latestReview,
    approvedLeaveDays: empLeaves.length,
  };
}

export function exportAttendanceCsv(records: AttendanceRecord[], filename: string) {
  const header = [
    'Date',
    'Employee',
    'Department',
    'Clock In',
    'Clock Out',
    'Break (min)',
    'Total Hours',
    'Status',
    'Regularized',
    'Notes',
  ];
  const rows = records.map((r) => [
    r.date,
    `"${r.employeeName.replace(/"/g, '""')}"`,
    `"${r.department.replace(/"/g, '""')}"`,
    r.clockIn,
    r.clockOut || '-',
    String(r.breakMinutes),
    r.totalHours.toFixed(2),
    r.status,
    r.regularized ? 'Yes' : 'No',
    `"${(r.notes || '').replace(/"/g, '""')}"`,
  ]);
  const csv = [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
