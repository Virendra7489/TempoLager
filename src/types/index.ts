import type { Timestamp } from 'firebase/firestore';

export type UserRole = 'admin' | 'employee';
export type WorkMode = 'office' | 'remote' | 'hybrid';
export type EmployeeStatus = 'active' | 'inactive';
export type AttendanceStatus = 'present' | 'late' | 'half-day' | 'absent' | 'on-leave';
export type LeaveType = 'annual' | 'sick' | 'personal' | 'regularization';
export type LeaveStatus = 'pending' | 'approved' | 'rejected';

export interface EmployeeProfile {
  id: string;
  uid: string;
  name: string;
  email: string;
  department: string;
  jobTitle: string;
  role: UserRole;
  workMode: WorkMode;
  shiftStart: string;
  shiftEnd: string;
  weeklyTargetHours: number;
  status: EmployeeStatus;
  isSeeded: boolean;
  username?: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface AttendanceRecord {
  id: string;
  employeeId: string;
  employeeName: string;
  department: string;
  date: string; // YYYY-MM-DD
  clockIn: string; // HH:MM
  clockOut: string; // HH:MM or ''
  breakMinutes: number;
  totalHours: number;
  status: AttendanceStatus;
  workMode: WorkMode;
  notes: string;
  regularized: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface LeaveRequest {
  id: string;
  employeeId: string;
  employeeName: string;
  department: string;
  type: LeaveType;
  startDate: string;
  endDate: string;
  reason: string;
  status: LeaveStatus;
  reviewerId: string;
  reviewerNote: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface PerformanceReview {
  id: string;
  employeeId: string;
  employeeName: string;
  period: string;
  productivityScore: number;
  reliabilityScore: number;
  collaborationScore: number;
  overallRating: number;
  summary: string;
  reviewerId: string;
  reviewerName: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type WorkspacePanel = 'employee' | 'admin';

export type EmployeeTab = 'attendance' | 'leave' | 'performance';
export type AdminTab = 'overview' | 'qr' | 'employees' | 'logs' | 'approvals' | 'performance';
