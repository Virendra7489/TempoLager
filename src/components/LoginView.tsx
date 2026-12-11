import { useEffect, useState } from 'react';
import {
  BarChart3,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  RotateCcw,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { toFriendlyMessage } from '../lib/errors';
import { navigateToUrl, parseLocationRoute } from '../lib/router';

export function LoginView() {
  const {
    user,
    signInWithGoogle,
    signInWithUsernamePassword,
    signOut,
    retryProfileInit,
    loadingData,
    authError,
    clearAuthError,
  } = useApp();

  const [route, setRoute] = useState(() => parseLocationRoute());
  const [rootMode, setRootMode] = useState<'employee' | 'admin'>('employee');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const onPopState = () => {
      setRoute(parseLocationRoute());
      clearAuthError();
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [clearAuthError]);

  const activeLoginMode: 'employee' | 'admin' = !route.isRoot
    ? route.panel
    : rootMode;

  const displayError = authError
    ? toFriendlyMessage(authError, 'Unable to sign in right now. Please try again.')
    : null;

  const targetLabel =
    activeLoginMode === 'admin' ? 'Admin Panel (/admin)' : 'Employee Panel (/employee)';

  const handleEmployeeLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await signInWithUsernamePassword(username, password);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="h-16 px-8 border-b border-slate-200 bg-white flex items-center justify-between gap-8">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            navigateToUrl('/');
          }}
          className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 font-[var(--font-display)]"
        >
          TempoLedger
        </a>
        <nav className="flex items-center gap-6 text-xs font-medium text-slate-600">
          <a
            href="/employee/attendance"
            onClick={(e) => {
              e.preventDefault();
              setRootMode('employee');
              navigateToUrl('/employee/attendance');
            }}
            className={`hover:text-slate-900 whitespace-nowrap ${
              activeLoginMode === 'employee' ? 'text-blue-600 font-semibold' : ''
            }`}
          >
            Employee Panel (/employee)
          </a>
          <a
            href="/admin/overview"
            onClick={(e) => {
              e.preventDefault();
              setRootMode('admin');
              navigateToUrl('/admin/overview');
            }}
            className={`hover:text-slate-900 whitespace-nowrap ${
              activeLoginMode === 'admin' ? 'text-blue-600 font-semibold' : ''
            }`}
          >
            Admin Panel (/admin)
          </a>
        </nav>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-12">
        <div className="max-w-5xl w-full grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-8 flex flex-col justify-between space-y-8">
            <div className="space-y-4">
              <p className="text-xs font-medium text-blue-600 tracking-wide">
                Attendance &amp; Workforce Intelligence
              </p>
              <h1 className="text-3xl font-bold tracking-tight text-slate-900 leading-tight">
                Structured shift tracking, team oversight, and individual performance analysis.
              </h1>
              <p className="text-base text-slate-600 leading-relaxed max-w-xl">
                TempoLedger separates daily employee timekeeping at{' '}
                <span className="font-mono text-sm text-slate-800">/employee</span> from
                administrative workforce governance at{' '}
                <span className="font-mono text-sm text-slate-800">/admin</span> while giving every
                team member transparent access to their attendance metrics.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 pt-6 border-t border-slate-100">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm">
                  <Clock className="w-4 h-4 text-blue-600 shrink-0" />
                  Employee Panel
                </div>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Username &amp; password sign-in, QR code attendance, personal QR badges, and leave requests.
                </p>
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm">
                  <ShieldCheck className="w-4 h-4 text-blue-600 shrink-0" />
                  Admin Panel
                </div>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Add employees with credentials, QR attendance kiosk, shift schedules, and leave approvals.
                </p>
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm">
                  <BarChart3 className="w-4 h-4 text-blue-600 shrink-0" />
                  Performance Analysis
                </div>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Punctuality trends, weekly hour targets, 12-week consistency heatmaps, and reviews.
                </p>
              </div>
            </div>
          </section>

          <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-8 flex flex-col justify-center space-y-6">
            {!user && route.isRoot && (
              <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    setRootMode('employee');
                    clearAuthError();
                  }}
                  className={`py-2 px-3 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    activeLoginMode === 'employee'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Employee Login
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRootMode('admin');
                    clearAuthError();
                  }}
                  className={`py-2 px-3 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    activeLoginMode === 'admin'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Admin Login
                </button>
              </div>
            )}

            <div className="space-y-2">
              <div className="w-10 h-10 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-700">
                {activeLoginMode === 'admin' ? (
                  <Users className="w-5 h-5" />
                ) : (
                  <KeyRound className="w-5 h-5" />
                )}
              </div>
              <h2 className="text-xl font-semibold text-slate-900 pt-2">
                {user ? 'Reconnect Workspace' : `Sign in to ${targetLabel}`}
              </h2>
              <p className="text-sm text-slate-600">
                {user
                  ? `Signed in. Retry loading your workspace profile or sign out.`
                  : activeLoginMode === 'admin'
                    ? 'Sign in with your administrator Google account to manage staff and attendance.'
                    : 'Enter the username and password provided by your administrator.'}
              </p>
            </div>

            {displayError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 break-words">
                {displayError}
              </div>
            )}

            {user ? (
              <div className="space-y-2.5">
                <button
                  type="button"
                  disabled={loadingData}
                  onClick={retryProfileInit}
                  className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4 shrink-0" />
                  {loadingData ? 'Connecting...' : 'Retry Connection'}
                </button>
                <button
                  type="button"
                  onClick={signOut}
                  className="w-full py-2.5 px-4 border border-slate-200 hover:bg-slate-50 text-slate-700 text-sm font-medium rounded-lg transition-colors cursor-pointer"
                >
                  Sign Out
                </button>
              </div>
            ) : activeLoginMode === 'admin' ? (
              <button
                type="button"
                onClick={signInWithGoogle}
                className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2.5 cursor-pointer"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="currentColor"
                    d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27c3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10c5.35 0 9.25-3.67 9.25-9.09c0-1.15-.15-1.81-.15-1.81Z"
                  />
                </svg>
                Continue with Google
              </button>
            ) : (
              <form onSubmit={handleEmployeeLogin} className="space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="emp-username" className="block text-xs font-medium text-slate-700">
                    Username
                  </label>
                  <input
                    id="emp-username"
                    type="text"
                    required
                    autoComplete="username"
                    maxLength={32}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="e.g. elena.vance"
                    className="w-full h-10 px-3 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="emp-password" className="block text-xs font-medium text-slate-700">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="emp-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      maxLength={128}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full h-10 pl-3 pr-10 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting || loadingData}
                  className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-medium rounded-lg transition-colors cursor-pointer"
                >
                  {submitting || loadingData ? 'Signing in...' : 'Sign In to Employee Panel'}
                </button>

                <p className="text-xs text-slate-500">
                  Credentials are created by your administrator in the Admin Panel.
                </p>
              </form>
            )}

            <div className="pt-4 border-t border-slate-100 text-xs text-slate-500 space-y-1">
              <div>
                Employee URL: <span className="font-mono text-slate-700">/employee</span> (Username &amp; Password)
              </div>
              <div>
                Admin URL: <span className="font-mono text-slate-700">/admin</span> (Google Sign-In)
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
