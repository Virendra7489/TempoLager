import { BarChart3, Clock, RotateCcw, ShieldCheck, Users } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { navigateToUrl, parseLocationRoute } from '../lib/router';

function formatAuthError(rawError: string | null): string | null {
  if (!rawError) return null;
  try {
    const parsed = JSON.parse(rawError);
    if (parsed && typeof parsed.error === 'string') {
      return parsed.error;
    }
  } catch {
    // Plain error string
  }
  return rawError;
}

export function LoginView() {
  const { user, signInWithGoogle, signOut, retryProfileInit, loadingData, authError } = useApp();
  const route = parseLocationRoute();
  const displayError = formatAuthError(authError);
  const targetLabel =
    route.panel === 'admin' && !route.isRoot
      ? 'Admin Panel (/admin)'
      : !route.isRoot
        ? 'Employee Panel (/employee)'
        : 'Workspace';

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
              navigateToUrl('/employee/attendance');
            }}
            className={`hover:text-slate-900 whitespace-nowrap ${
              !route.isRoot && route.panel === 'employee' ? 'text-blue-600 font-semibold' : ''
            }`}
          >
            Employee Panel (/employee)
          </a>
          <a
            href="/admin/overview"
            onClick={(e) => {
              e.preventDefault();
              navigateToUrl('/admin/overview');
            }}
            className={`hover:text-slate-900 whitespace-nowrap ${
              !route.isRoot && route.panel === 'admin' ? 'text-blue-600 font-semibold' : ''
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
                TempoLedger separates daily employee timekeeping at <span className="font-mono text-sm text-slate-800">/employee</span> from administrative workforce governance at <span className="font-mono text-sm text-slate-800">/admin</span> while giving every team member transparent access to their attendance metrics.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 pt-6 border-t border-slate-100">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm">
                  <Clock className="w-4 h-4 text-blue-600 shrink-0" />
                  Employee Panel
                </div>
                <p className="text-xs text-slate-500 leading-relaxed">
                  QR code clock-in and clock-out, personal QR badges, attendance logs, and leave requests.
                </p>
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm">
                  <ShieldCheck className="w-4 h-4 text-blue-600 shrink-0" />
                  Admin Panel
                </div>
                <p className="text-xs text-slate-500 leading-relaxed">
                  QR attendance kiosk, directory permissions, shift schedules, and leave approvals.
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
            <div className="space-y-2">
              <div className="w-10 h-10 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-700">
                <Users className="w-5 h-5" />
              </div>
              <h2 className="text-xl font-semibold text-slate-900 pt-2">
                {user ? 'Reconnect Workspace' : `Sign in to ${targetLabel}`}
              </h2>
              <p className="text-sm text-slate-600">
                {user
                  ? `Signed in as ${user.email}. Retry loading your workspace profile or switch accounts.`
                  : 'Authenticate with your Google account to continue directly to your requested portal.'}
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
            ) : (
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
            )}

            <div className="pt-4 border-t border-slate-100 text-xs text-slate-500 space-y-1">
              <div>Employee URL: <span className="font-mono text-slate-700">/employee</span></div>
              <div>Admin URL: <span className="font-mono text-slate-700">/admin</span></div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
