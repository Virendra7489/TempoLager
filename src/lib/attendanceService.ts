import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  createUserWithEmailAndPassword,
  deleteUser,
  signOut as firebaseSignOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  getProvisioningAuth,
  handleFirestoreError,
  OperationType,
} from './firebase';
import type {
  AttendanceRecord,
  AttendanceStatus,
  EmployeeProfile,
  EmployeeStatus,
  LeaveStatus,
  LeaveType,
  UserRole,
  WorkMode,
} from '../types';
import {
  calculateWorkedHours,
  clampNum,
  DATE_REGEX,
  determineClockInStatus,
  getCurrentHHMM,
  getTodayDateStr,
  isValidUsername,
  LIMITS,
  normalizeUsername,
  sanitizeId,
  sanitizeStr,
  TIME_OR_EMPTY_REGEX,
  TIME_REGEX,
  usernameToAuthEmail,
} from './validation';
import { getQrCooldownStatus, recordQrScanTimestamp } from './qrAttendance';

export async function checkIsAdminUser(user: User): Promise<boolean> {
  if (user.email === BOOTSTRAPPED_ADMIN_EMAIL && user.emailVerified) {
    return true;
  }
  const path = `admins/${user.uid}`;
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function ensureEmployeeProfile(user: User): Promise<EmployeeProfile> {
  const uid = sanitizeId(user.uid);
  const path = `employees/${uid}`;
  let existingSnap;
  try {
    existingSnap = await getDoc(doc(db, 'employees', uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (existingSnap.exists()) {
    const data = existingSnap.data() as Omit<EmployeeProfile, 'id'>;
    if (data.status === 'inactive') {
      throw new Error('Your employee account is inactive. Please contact your administrator.');
    }
    return {
      id: existingSnap.id,
      ...data,
    };
  }

  const isBootstrapped = user.email === BOOTSTRAPPED_ADMIN_EMAIL && user.emailVerified;
  if (!isBootstrapped) {
    throw new Error(
      'Your account has not been added by an administrator yet. Ask your admin to create your username and password in the Admin Panel.'
    );
  }
  const role: UserRole = 'admin';

  const profilePayload = {
    uid,
    name: sanitizeStr(user.displayName || user.email?.split('@')[0] || 'Employee', LIMITS.nameMax),
    email: sanitizeStr(user.email || 'user@company.com', LIMITS.emailMax),
    department: isBootstrapped ? 'Operations' : 'Engineering',
    jobTitle: isBootstrapped ? 'Operations Administrator' : 'Associate Specialist',
    role,
    workMode: 'office' as WorkMode,
    shiftStart: '09:00',
    shiftEnd: '18:00',
    weeklyTargetHours: 40,
    status: 'active' as EmployeeStatus,
    isSeeded: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'employees', uid), profilePayload);
    if (isBootstrapped) {
      const adminRef = doc(db, 'admins', uid);
      const adminSnap = await getDoc(adminRef);
      if (!adminSnap.exists()) {
        await setDoc(adminRef, {
          uid,
          email: profilePayload.email,
          grantedBy: uid,
          createdAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }

  return {
    id: uid,
    uid: profilePayload.uid,
    name: profilePayload.name,
    email: profilePayload.email,
    department: profilePayload.department,
    jobTitle: profilePayload.jobTitle,
    role: profilePayload.role,
    workMode: profilePayload.workMode,
    shiftStart: profilePayload.shiftStart,
    shiftEnd: profilePayload.shiftEnd,
    weeklyTargetHours: profilePayload.weeklyTargetHours,
    status: profilePayload.status,
    isSeeded: profilePayload.isSeeded,
  };
}

export async function clockInEmployee(
  profile: EmployeeProfile,
  workMode: WorkMode,
  notes: string
): Promise<{ status: 'present' | 'late'; clockIn: string; date: string }> {
  const date = getTodayDateStr();
  const recordId = sanitizeId(`${profile.uid}_${date}`);
  const clockIn = getCurrentHHMM();
  const status = determineClockInStatus(clockIn, profile.shiftStart || '09:00');
  const path = `attendance/${recordId}`;

  try {
    await setDoc(doc(db, 'attendance', recordId), {
      employeeId: profile.uid,
      employeeName: sanitizeStr(profile.name, LIMITS.nameMax),
      department: sanitizeStr(profile.department, LIMITS.departmentMax),
      date,
      clockIn,
      clockOut: '',
      breakMinutes: 0,
      totalHours: 0,
      status,
      workMode,
      notes: sanitizeStr(notes, LIMITS.notesMax),
      regularized: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { status, clockIn, date };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function clockOutEmployee(
  record: AttendanceRecord,
  breakMinutes: number,
  notes: string
): Promise<void> {
  const clockOut = getCurrentHHMM();
  const safeBreak = clampNum(Math.round(breakMinutes), 0, 480);
  const totalHours = calculateWorkedHours(record.clockIn, clockOut, safeBreak);
  const nextStatus: AttendanceStatus =
    totalHours > 0 && totalHours < 4.5 ? 'half-day' : record.status;
  const path = `attendance/${record.id}`;

  try {
    await updateDoc(doc(db, 'attendance', record.id), {
      clockOut,
      breakMinutes: safeBreak,
      totalHours,
      status: nextStatus,
      notes: sanitizeStr(notes, LIMITS.notesMax),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export type QrAttendanceOutcome =
  | { status: 'clocked-in'; attendanceStatus: 'present' | 'late'; clockIn: string; date: string }
  | { status: 'clocked-out' }
  | { status: 'already-completed' }
  | {
      status: 'cooldown';
      remainingMinutes: number;
      lastScanTime: string;
      nextAllowedTime: string;
    };

export async function qrTakeAttendance(
  employee: EmployeeProfile,
  existingTodayRecord: AttendanceRecord | null,
  stationLabel: string
): Promise<QrAttendanceOutcome> {
  const cooldown = getQrCooldownStatus(employee.uid, existingTodayRecord);
  if (cooldown.blocked) {
    return {
      status: 'cooldown',
      remainingMinutes: cooldown.remainingMinutes,
      lastScanTime: cooldown.lastScanTimeLabel,
      nextAllowedTime: cooldown.nextAllowedTimeLabel,
    };
  }

  if (!existingTodayRecord) {
    const result = await clockInEmployee(
      employee,
      'office',
      `QR check-in (${sanitizeStr(stationLabel, 60) || 'Station'})`
    );
    recordQrScanTimestamp(employee.uid);
    return {
      status: 'clocked-in',
      attendanceStatus: result.status,
      clockIn: result.clockIn,
      date: result.date,
    };
  }

  if (!existingTodayRecord.clockOut) {
    const notePrefix = existingTodayRecord.notes ? `${existingTodayRecord.notes} · ` : '';
    await clockOutEmployee(
      existingTodayRecord,
      existingTodayRecord.breakMinutes || 30,
      `${notePrefix}QR check-out (${sanitizeStr(stationLabel, 60) || 'Station'})`
    );
    recordQrScanTimestamp(employee.uid);
    return { status: 'clocked-out' };
  }

  return { status: 'already-completed' };
}

export async function updateOwnWorkProfile(
  uid: string,
  payload: {
    name: string;
    department: string;
    jobTitle: string;
    workMode: WorkMode;
  }
): Promise<void> {
  const path = `employees/${uid}`;
  try {
    await updateDoc(doc(db, 'employees', uid), {
      name: sanitizeStr(payload.name, LIMITS.nameMax),
      department: sanitizeStr(payload.department, LIMITS.departmentMax),
      jobTitle: sanitizeStr(payload.jobTitle, LIMITS.jobTitleMax),
      workMode: payload.workMode,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function submitLeaveRequest(
  profile: EmployeeProfile,
  payload: { type: LeaveType; startDate: string; endDate: string; reason: string }
): Promise<void> {
  if (!DATE_REGEX.test(payload.startDate) || !DATE_REGEX.test(payload.endDate)) {
    throw new Error('Please provide valid start and end dates (YYYY-MM-DD).');
  }
  const path = 'leaveRequests';
  try {
    await addDoc(collection(db, path), {
      employeeId: profile.uid,
      employeeName: sanitizeStr(profile.name, LIMITS.nameMax),
      department: sanitizeStr(profile.department, LIMITS.departmentMax),
      type: payload.type,
      startDate: payload.startDate,
      endDate: payload.endDate,
      reason: sanitizeStr(payload.reason, LIMITS.reasonMax),
      status: 'pending' as LeaveStatus,
      reviewerId: '',
      reviewerNote: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function withdrawLeaveRequest(requestId: string): Promise<void> {
  const path = `leaveRequests/${requestId}`;
  try {
    await deleteDoc(doc(db, 'leaveRequests', requestId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ── Admin Operations ────────────────────────────────────────────────────────

export async function adminUpsertEmployee(
  existingId: string | null,
  payload: {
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
    username?: string;
    password?: string;
  },
  actorUid: string
): Promise<void> {
  const shiftStart = TIME_REGEX.test(payload.shiftStart) ? payload.shiftStart : '09:00';
  const shiftEnd = TIME_REGEX.test(payload.shiftEnd) ? payload.shiftEnd : '18:00';
  const weeklyTargetHours = clampNum(Math.round(payload.weeklyTargetHours), 1, 80);

  if (existingId) {
    const path = `employees/${existingId}`;
    try {
      await updateDoc(doc(db, 'employees', existingId), {
        name: sanitizeStr(payload.name, LIMITS.nameMax),
        email: sanitizeStr(payload.email, LIMITS.emailMax),
        department: sanitizeStr(payload.department, LIMITS.departmentMax),
        jobTitle: sanitizeStr(payload.jobTitle, LIMITS.jobTitleMax),
        role: payload.role,
        workMode: payload.workMode,
        shiftStart,
        shiftEnd,
        weeklyTargetHours,
        status: payload.status,
        updatedAt: serverTimestamp(),
      });

      // Keep /admins collection synced if role changed for real users
      const adminRef = doc(db, 'admins', existingId);
      const adminSnap = await getDoc(adminRef);
      if (payload.role === 'admin' && !adminSnap.exists()) {
        await setDoc(adminRef, {
          uid: existingId,
          email: sanitizeStr(payload.email, LIMITS.emailMax),
          grantedBy: actorUid,
          createdAt: serverTimestamp(),
        });
      } else if (payload.role === 'employee' && adminSnap.exists() && existingId !== actorUid) {
        await deleteDoc(adminRef);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
    return;
  }

  const rawUsername = (payload.username || '').trim().toLowerCase();
  if (!isValidUsername(rawUsername)) {
    throw new Error(
      'Username must be 3–32 characters using letters, numbers, dots, underscores, or hyphens.'
    );
  }
  const cleanUsername = normalizeUsername(rawUsername);
  const password = payload.password || '';
  if (password.length < LIMITS.passwordMin) {
    throw new Error('Password must be at least 6 characters long.');
  }

  const provAuth = getProvisioningAuth();
  const authEmail = usernameToAuthEmail(cleanUsername);
  const cred = await createUserWithEmailAndPassword(provAuth, authEmail, password);
  const newId = sanitizeId(cred.user.uid);
  const path = `employees/${newId}`;

  try {
    await updateProfile(cred.user, {
      displayName: sanitizeStr(payload.name, LIMITS.nameMax),
    }).catch(() => {});

    await setDoc(doc(db, 'employees', newId), {
      uid: newId,
      username: cleanUsername,
      name: sanitizeStr(payload.name, LIMITS.nameMax),
      email: sanitizeStr(payload.email, LIMITS.emailMax),
      department: sanitizeStr(payload.department, LIMITS.departmentMax),
      jobTitle: sanitizeStr(payload.jobTitle, LIMITS.jobTitleMax),
      role: payload.role,
      workMode: payload.workMode,
      shiftStart,
      shiftEnd,
      weeklyTargetHours,
      status: payload.status,
      isSeeded: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    await deleteUser(cred.user).catch(() => {});
    handleFirestoreError(error, OperationType.CREATE, path);
  } finally {
    await firebaseSignOut(provAuth).catch(() => {});
  }
}

export async function adminSaveAttendanceLog(
  recordId: string | null,
  employee: EmployeeProfile,
  payload: {
    date: string;
    clockIn: string;
    clockOut: string;
    breakMinutes: number;
    status: AttendanceStatus;
    workMode: WorkMode;
    notes: string;
    regularized: boolean;
  }
): Promise<void> {
  if (!DATE_REGEX.test(payload.date)) {
    throw new Error('Invalid date format.');
  }
  const clockIn = TIME_REGEX.test(payload.clockIn) ? payload.clockIn : '09:00';
  const clockOut = TIME_OR_EMPTY_REGEX.test(payload.clockOut) ? payload.clockOut : '';
  const breakMinutes = clampNum(Math.round(payload.breakMinutes), 0, 480);
  const totalHours = clockOut ? calculateWorkedHours(clockIn, clockOut, breakMinutes) : 0;

  const targetId = recordId || sanitizeId(`${employee.uid}_${payload.date}`);
  const path = `attendance/${targetId}`;

  try {
    const existing = await getDoc(doc(db, 'attendance', targetId));
    if (existing.exists()) {
      await updateDoc(doc(db, 'attendance', targetId), {
        employeeName: sanitizeStr(employee.name, LIMITS.nameMax),
        department: sanitizeStr(employee.department, LIMITS.departmentMax),
        clockIn,
        clockOut,
        breakMinutes,
        totalHours,
        status: payload.status,
        workMode: payload.workMode,
        notes: sanitizeStr(payload.notes, LIMITS.notesMax),
        regularized: payload.regularized,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'attendance', targetId), {
        employeeId: employee.uid,
        employeeName: sanitizeStr(employee.name, LIMITS.nameMax),
        department: sanitizeStr(employee.department, LIMITS.departmentMax),
        date: payload.date,
        clockIn,
        clockOut,
        breakMinutes,
        totalHours,
        status: payload.status,
        workMode: payload.workMode,
        notes: sanitizeStr(payload.notes, LIMITS.notesMax),
        regularized: payload.regularized,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function adminDeleteAttendanceLog(recordId: string): Promise<void> {
  const path = `attendance/${recordId}`;
  try {
    await deleteDoc(doc(db, 'attendance', recordId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function adminReviewLeaveRequest(
  requestId: string,
  status: 'approved' | 'rejected',
  reviewerId: string,
  reviewerNote: string
): Promise<void> {
  const path = `leaveRequests/${requestId}`;
  try {
    await updateDoc(doc(db, 'leaveRequests', requestId), {
      status,
      reviewerId,
      reviewerNote: sanitizeStr(reviewerNote, LIMITS.reviewerNoteMax),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminSavePerformanceReview(
  adminProfile: EmployeeProfile,
  employee: EmployeeProfile,
  payload: {
    period: string;
    productivityScore: number;
    reliabilityScore: number;
    collaborationScore: number;
    summary: string;
  }
): Promise<void> {
  const productivityScore = clampNum(Math.round(payload.productivityScore), 0, 100);
  const reliabilityScore = clampNum(Math.round(payload.reliabilityScore), 0, 100);
  const collaborationScore = clampNum(Math.round(payload.collaborationScore), 0, 100);
  const overallRating = Math.round(
    (productivityScore + reliabilityScore + collaborationScore) / 3
  );
  const period = sanitizeStr(payload.period, LIMITS.periodMax) || '2026-Q4';
  const reviewId = sanitizeId(`${employee.uid}_${period}`);
  const path = `performanceReviews/${reviewId}`;

  try {
    const existing = await getDoc(doc(db, 'performanceReviews', reviewId));
    if (existing.exists()) {
      await updateDoc(doc(db, 'performanceReviews', reviewId), {
        employeeName: sanitizeStr(employee.name, LIMITS.nameMax),
        period,
        productivityScore,
        reliabilityScore,
        collaborationScore,
        overallRating,
        summary: sanitizeStr(payload.summary, LIMITS.summaryMax),
        reviewerId: adminProfile.uid,
        reviewerName: sanitizeStr(adminProfile.name, LIMITS.nameMax),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'performanceReviews', reviewId), {
        employeeId: employee.uid,
        employeeName: sanitizeStr(employee.name, LIMITS.nameMax),
        period,
        productivityScore,
        reliabilityScore,
        collaborationScore,
        overallRating,
        summary: sanitizeStr(payload.summary, LIMITS.summaryMax),
        reviewerId: adminProfile.uid,
        reviewerName: sanitizeStr(adminProfile.name, LIMITS.nameMax),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

function getPastDateStr(daysAgo: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

/**
 * Explicit admin-triggered sample dataset (strictly <= 10 docs in one batch, runs once).
 */
export async function seedSampleWorkforce(currentAdmin: EmployeeProfile): Promise<boolean> {
  const sentinelRef = doc(db, 'employees', 'emp_elena_vance');
  const sentinelSnap = await getDoc(sentinelRef);
  if (sentinelSnap.exists()) {
    return false;
  }

  const batch = writeBatch(db);

  const sampleEmployees = [
    {
      uid: 'emp_elena_vance',
      name: 'Elena Vance',
      email: 'elena.vance@tempoledger.io',
      department: 'Engineering',
      jobTitle: 'Staff Frontend Engineer',
      role: 'employee',
      workMode: 'hybrid',
      shiftStart: '09:00',
      shiftEnd: '18:00',
      weeklyTargetHours: 40,
      status: 'active',
      isSeeded: true,
    },
    {
      uid: 'emp_marcus_chen',
      name: 'Marcus Chen',
      email: 'marcus.chen@tempoledger.io',
      department: 'Product Design',
      jobTitle: 'Lead Product Designer',
      role: 'employee',
      workMode: 'remote',
      shiftStart: '09:30',
      shiftEnd: '18:30',
      weeklyTargetHours: 40,
      status: 'active',
      isSeeded: true,
    },
    {
      uid: 'emp_priya_nair',
      name: 'Priya Nair',
      email: 'priya.nair@tempoledger.io',
      department: 'People Ops',
      jobTitle: 'Workforce Analyst',
      role: 'employee',
      workMode: 'office',
      shiftStart: '09:00',
      shiftEnd: '17:30',
      weeklyTargetHours: 38,
      status: 'active',
      isSeeded: true,
    },
  ];

  // 3 employees
  for (const emp of sampleEmployees) {
    batch.set(doc(db, 'employees', emp.uid), {
      ...emp,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  // 5 recent attendance logs across the team & current admin (total = 8 docs so far)
  const sampleLogs = [
    {
      id: sanitizeId(`${currentAdmin.uid}_${getPastDateStr(1)}`),
      employeeId: currentAdmin.uid,
      employeeName: sanitizeStr(currentAdmin.name, LIMITS.nameMax),
      department: sanitizeStr(currentAdmin.department, LIMITS.departmentMax),
      date: getPastDateStr(1),
      clockIn: '08:56',
      clockOut: '18:04',
      breakMinutes: 45,
      totalHours: 8.38,
      status: 'present',
      workMode: 'office',
      notes: 'Completed Q4 shift calibration and payroll audit.',
      regularized: false,
    },
    {
      id: sanitizeId(`${currentAdmin.uid}_${getPastDateStr(2)}`),
      employeeId: currentAdmin.uid,
      employeeName: sanitizeStr(currentAdmin.name, LIMITS.nameMax),
      department: sanitizeStr(currentAdmin.department, LIMITS.departmentMax),
      date: getPastDateStr(2),
      clockIn: '09:04',
      clockOut: '17:58',
      breakMinutes: 45,
      totalHours: 8.15,
      status: 'present',
      workMode: 'hybrid',
      notes: 'Department staffing review and onboarding session.',
      regularized: false,
    },
    {
      id: sanitizeId(`emp_elena_vance_${getPastDateStr(0)}`),
      employeeId: 'emp_elena_vance',
      employeeName: 'Elena Vance',
      department: 'Engineering',
      date: getPastDateStr(0),
      clockIn: '08:52',
      clockOut: '',
      breakMinutes: 0,
      totalHours: 0,
      status: 'present',
      workMode: 'hybrid',
      notes: 'Working on design system release.',
      regularized: false,
    },
    {
      id: sanitizeId(`emp_marcus_chen_${getPastDateStr(0)}`),
      employeeId: 'emp_marcus_chen',
      employeeName: 'Marcus Chen',
      department: 'Product Design',
      date: getPastDateStr(0),
      clockIn: '09:54',
      clockOut: '',
      breakMinutes: 0,
      totalHours: 0,
      status: 'late',
      workMode: 'remote',
      notes: 'Transit delay before morning sync.',
      regularized: false,
    },
    {
      id: sanitizeId(`emp_priya_nair_${getPastDateStr(1)}`),
      employeeId: 'emp_priya_nair',
      employeeName: 'Priya Nair',
      department: 'People Ops',
      date: getPastDateStr(1),
      clockIn: '08:58',
      clockOut: '17:40',
      breakMinutes: 30,
      totalHours: 8.2,
      status: 'present',
      workMode: 'office',
      notes: 'Quarterly attendance reconciliation.',
      regularized: false,
    },
  ];

  for (const log of sampleLogs) {
    const { id, ...data } = log;
    batch.set(doc(db, 'attendance', id), {
      ...data,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  // 1 pending leave request (doc #9)
  batch.set(doc(db, 'leaveRequests', 'req_elena_annual_sample'), {
    employeeId: 'emp_elena_vance',
    employeeName: 'Elena Vance',
    department: 'Engineering',
    type: 'annual',
    startDate: getPastDateStr(-3),
    endDate: getPastDateStr(-1),
    reason: 'Family travel scheduled prior to sprint freeze.',
    status: 'pending',
    reviewerId: '',
    reviewerNote: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // 1 performance review for current user (doc #10)
  batch.set(doc(db, 'performanceReviews', sanitizeId(`${currentAdmin.uid}_2026_Q4`)), {
    employeeId: currentAdmin.uid,
    employeeName: sanitizeStr(currentAdmin.name, LIMITS.nameMax),
    period: '2026-Q4',
    productivityScore: 93,
    reliabilityScore: 96,
    collaborationScore: 91,
    overallRating: 93,
    summary: 'Consistent shift punctuality and high execution reliability across operations reviews.',
    reviewerId: currentAdmin.uid,
    reviewerName: sanitizeStr(currentAdmin.name, LIMITS.nameMax),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'seed_batch');
  }
}
