import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import {
  checkIsAdminUser,
  ensureEmployeeProfile,
} from '../lib/attendanceService';
import {
  fetchServerEmailConfig,
  getSavedEmailRoutingConfig,
  persistEmailRoutingConfig,
  syncServerEmailConfig,
  type EmailRoutingConfig,
} from '../lib/email';
import { toFriendlyMessage } from '../lib/errors';
import { isValidUsername, sanitizeEmail, usernameToAuthEmail } from '../lib/validation';
import type {
  AttendanceRecord,
  EmployeeProfile,
  LeaveRequest,
  PerformanceReview,
  WorkspacePanel,
} from '../types';

interface AppContextValue {
  user: User | null;
  authReady: boolean;
  profile: EmployeeProfile | null;
  isAdmin: boolean;
  loadingData: boolean;
  workspacePanel: WorkspacePanel;
  setWorkspacePanel: (panel: WorkspacePanel) => void;
  employees: EmployeeProfile[];
  attendanceRecords: AttendanceRecord[];
  leaveRequests: LeaveRequest[];
  performanceReviews: PerformanceReview[];
  emailConfig: EmailRoutingConfig;
  updateEmailConfig: (next: EmailRoutingConfig) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signInWithUsernamePassword: (username: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  retryProfileInit: () => Promise<void>;
  authError: string | null;
  clearAuthError: () => void;
}

const AppContext = createContext<AppContextValue | undefined>(undefined);

function isTransientOfflineError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return msg.includes('client is offline') || msg.includes('unavailable');
}

function isUnprovisionedOrInactiveError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return msg.includes('not been added by an administrator') || msg.includes('account is inactive');
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profile, setProfile] = useState<EmployeeProfile | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loadingData, setLoadingData] = useState(false);
  const [workspacePanel, setWorkspacePanel] = useState<WorkspacePanel>('employee');
  const [authError, setAuthError] = useState<string | null>(null);
  const preserveAuthErrorRef = useRef(false);

  const [employees, setEmployees] = useState<EmployeeProfile[]>([]);
  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceRecord[]>([]);
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequest[]>([]);
  const [performanceReviews, setPerformanceReviews] = useState<PerformanceReview[]>([]);
  const [emailConfig, setEmailConfig] = useState<EmailRoutingConfig>(() =>
    getSavedEmailRoutingConfig()
  );

  const initializeUserSession = async (firebaseUser: User) => {
    setAuthError(null);
    setLoadingData(true);
    try {
      let attempt = 0;
      while (true) {
        try {
          const [adminFlag, empProfile] = await Promise.all([
            checkIsAdminUser(firebaseUser),
            ensureEmployeeProfile(firebaseUser),
          ]);
          setIsAdmin(adminFlag);
          setProfile(empProfile);
          setWorkspacePanel(adminFlag ? 'admin' : 'employee');
          break;
        } catch (err) {
          if (attempt < 1 && isTransientOfflineError(err)) {
            attempt += 1;
            await new Promise((resolve) => setTimeout(resolve, 1500));
            continue;
          }
          throw err;
        }
      }
    } catch (err) {
      console.error('Auth initialization error:', err);
      const friendly = toFriendlyMessage(
        err,
        'Unable to load your workspace right now. Please try again.'
      );
      if (isUnprovisionedOrInactiveError(err)) {
        preserveAuthErrorRef.current = true;
        setAuthError(friendly);
        await firebaseSignOut(auth).catch(() => {});
      } else {
        setAuthError(friendly);
      }
    } finally {
      setAuthReady(true);
      setLoadingData(false);
    }
  };

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      if (preserveAuthErrorRef.current) {
        preserveAuthErrorRef.current = false;
      } else {
        setAuthError(null);
      }
      if (!firebaseUser) {
        setProfile(null);
        setIsAdmin(false);
        setEmployees([]);
        setAttendanceRecords([]);
        setLeaveRequests([]);
        setPerformanceReviews([]);
        setWorkspacePanel('employee');
        setAuthReady(true);
        return;
      }

      await initializeUserSession(firebaseUser);
    });
    return unsub;
  }, []);

  // Scoped real-time subscriptions strictly gated on authReady + uid + profile
  useEffect(() => {
    if (!authReady || !user || !profile) return;

    const uid = user.uid;

    const empQuery = isAdmin
      ? query(collection(db, 'employees'), limit(100))
      : query(collection(db, 'employees'), where('uid', '==', uid), limit(1));

    const attQuery = isAdmin
      ? query(collection(db, 'attendance'), orderBy('date', 'desc'), limit(250))
      : query(
          collection(db, 'attendance'),
          where('employeeId', '==', uid),
          limit(150)
        );

    const leaveQuery = isAdmin
      ? query(collection(db, 'leaveRequests'), orderBy('startDate', 'desc'), limit(150))
      : query(
          collection(db, 'leaveRequests'),
          where('employeeId', '==', uid),
          limit(100)
        );

    const reviewQuery = isAdmin
      ? query(collection(db, 'performanceReviews'), limit(150))
      : query(
          collection(db, 'performanceReviews'),
          where('employeeId', '==', uid),
          limit(50)
        );

    const unsubEmployees = onSnapshot(
      empQuery,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<EmployeeProfile, 'id'>),
        }));
        list.sort((a, b) => a.name.localeCompare(b.name));
        setEmployees(list);
        const me = list.find((e) => e.uid === uid);
        if (me) setProfile(me);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'employees');
      }
    );

    const unsubAttendance = onSnapshot(
      attQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<AttendanceRecord, 'id'>),
          }))
          .sort((a, b) => b.date.localeCompare(a.date));
        setAttendanceRecords(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'attendance');
      }
    );

    const unsubLeaves = onSnapshot(
      leaveQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<LeaveRequest, 'id'>),
          }))
          .sort((a, b) => b.startDate.localeCompare(a.startDate));
        setLeaveRequests(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'leaveRequests');
      }
    );

    const unsubReviews = onSnapshot(
      reviewQuery,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<PerformanceReview, 'id'>),
        }));
        setPerformanceReviews(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'performanceReviews');
      }
    );

    return () => {
      unsubEmployees();
      unsubAttendance();
      unsubLeaves();
      unsubReviews();
    };
  }, [authReady, user?.uid, profile?.uid, isAdmin]);

  // Auto-select EMAIL_FROM & ADMIN_ALERT_EMAIL from the signed-in user/admin and sync with server
  useEffect(() => {
    if (!authReady || !user || !profile) return;
    let active = true;

    const syncRouting = async () => {
      try {
        const idToken = await user.getIdToken();
        const saved = getSavedEmailRoutingConfig();
        const userEmail = sanitizeEmail(profile.email || user.email || '');

        if (isAdmin) {
          const initialConfig: EmailRoutingConfig = {
            emailFrom: saved.emailFrom || userEmail,
            adminAlertEmail: saved.adminAlertEmail || userEmail,
          };
          persistEmailRoutingConfig(initialConfig);
          const synced = await syncServerEmailConfig(idToken, initialConfig);
          if (active) setEmailConfig(synced);
        } else {
          const serverCfg = await fetchServerEmailConfig(idToken);
          const resolved: EmailRoutingConfig = {
            emailFrom: serverCfg.emailFrom || userEmail,
            adminAlertEmail: serverCfg.adminAlertEmail || saved.adminAlertEmail,
          };
          if (active) setEmailConfig(resolved);
        }
      } catch {
        // Non-blocking auto-selection fallback
      }
    };

    void syncRouting();
    return () => {
      active = false;
    };
  }, [authReady, user, profile?.uid, profile?.email, isAdmin]);

  const updateEmailConfig = async (next: EmailRoutingConfig) => {
    const cleaned: EmailRoutingConfig = {
      emailFrom: sanitizeEmail(next.emailFrom) || sanitizeEmail(profile?.email || ''),
      adminAlertEmail: sanitizeEmail(next.adminAlertEmail) || sanitizeEmail(profile?.email || ''),
    };
    persistEmailRoutingConfig(cleaned);
    setEmailConfig(cleaned);
    if (user && isAdmin) {
      const idToken = await user.getIdToken();
      const synced = await syncServerEmailConfig(idToken, cleaned);
      setEmailConfig(synced);
    }
  };

  const signInWithGoogle = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(toFriendlyMessage(err, 'Unable to sign in right now. Please try again.'));
    }
  };

  const signInWithUsernamePassword = async (username: string, password: string) => {
    setAuthError(null);
    const trimmedUser = username.trim().toLowerCase();
    if (!trimmedUser || !password) {
      setAuthError('Please enter both username and password.');
      return;
    }
    if (!isValidUsername(trimmedUser)) {
      setAuthError(
        'Username must be 3–32 characters using letters, numbers, dots, underscores, or hyphens.'
      );
      return;
    }
    try {
      const authEmail = usernameToAuthEmail(trimmedUser);
      await signInWithEmailAndPassword(auth, authEmail, password);
    } catch (err) {
      setAuthError(
        toFriendlyMessage(err, 'Invalid username or password. Please check your credentials and try again.')
      );
    }
  };

  const signOut = async () => {
    preserveAuthErrorRef.current = false;
    setAuthError(null);
    await firebaseSignOut(auth);
  };

  const retryProfileInit = async () => {
    if (!auth.currentUser) return;
    await initializeUserSession(auth.currentUser);
  };

  const clearAuthError = () => setAuthError(null);

  return (
    <AppContext.Provider
      value={{
        user,
        authReady,
        profile,
        isAdmin,
        loadingData,
        workspacePanel,
        setWorkspacePanel,
        employees,
        attendanceRecords,
        leaveRequests,
        performanceReviews,
        emailConfig,
        updateEmailConfig,
        signInWithGoogle,
        signInWithUsernamePassword,
        signOut,
        retryProfileInit,
        authError,
        clearAuthError,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
