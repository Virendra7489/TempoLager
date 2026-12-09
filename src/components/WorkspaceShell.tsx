import { useEffect, useState } from 'react';
import {
  BarChart3,
  CalendarClock,
  CheckSquare,
  Clock,
  ClipboardList,
  ExternalLink,
  LayoutDashboard,
  LogOut,
  Menu,
  QrCode,
  Shield,
  ShieldAlert,
  User,
  Users,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { buildRouteUrl, navigateToUrl, parseLocationRoute } from '../lib/router';
import type { AdminTab, EmployeeTab } from '../types';
import { AdminPanel } from './AdminPanel';
import { EmployeePanel } from './EmployeePanel';
import { LoginView } from './LoginView';
import { PerformanceAnalysisPage } from './PerformanceAnalysisPage';

export function WorkspaceShell() {
  const {
    user,
    authReady,
    profile,
    isAdmin,
    loadingData,
    leaveRequests,
    signOut,
  } = useApp();

  const [route, setRoute] = useState(() => parseLocationRoute());
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Sync with browser URL changes (pushState, back/forward)
  useEffect(() => {
    const onPopState = () => {
      setRoute(parseLocationRoute());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Redirect bare `/` to the user's default panel URL once authenticated
  useEffect(() => {
    if (!authReady || !user || !profile) return;
    if (route.isRoot) {
      const targetUrl = isAdmin ? '/admin/overview' : '/employee/attendance';
      navigateToUrl(targetUrl, true);
    }
  }, [authReady, user, profile, isAdmin, route.isRoot]);

  if (!authReady || (user && loadingData && !profile)) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="h-5 w-32 bg-slate-200 rounded animate-pulse" />
          <div className="h-4 w-full bg-slate-100 rounded animate-pulse" />
          <div className="h-4 w-2/3 bg-slate-100 rounded animate-pulse" />
        </div>
      </div>
    );
  }

  if (!user || !profile) {
    return <LoginView />;
  }

  const pendingApprovalsCount = leaveRequests.filter((l) => l.status === 'pending').length;
  const activePanel = route.panel;
  const employeeTab: EmployeeTab = route.employeeTab;
  const adminTab: AdminTab = route.adminTab;
  const inspectedEmployeeId = route.employeeId || profile.uid;

  const go = (url: string) => (e: React.MouseEvent) => {
    // Preserve Cmd/Ctrl+click or middle-click for opening in a new tab
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
      return;
    }
    e.preventDefault();
    navigateToUrl(url);
    setMobileMenuOpen(false);
  };

  const handleInspectEmployee = (employeeId: string) => {
    navigateToUrl(buildRouteUrl('admin', 'performance', employeeId));
    setMobileMenuOpen(false);
  };

  const breadcrumbSection =
    activePanel === 'admin' ? 'Admin Panel (/admin)' : 'Employee Panel (/employee)';
  const breadcrumbPage = (() => {
    if (activePanel === 'employee') {
      if (employeeTab === 'attendance') return 'My Attendance';
      if (employeeTab === 'leave') return 'Leave & Regularization';
      return 'Performance Analysis';
    }
    if (adminTab === 'overview') return 'Workforce Overview';
    if (adminTab === 'qr') return 'QR Attendance';
    if (adminTab === 'employees') return 'Employee Directory';
    if (adminTab === 'logs') return 'Attendance Logs';
    if (adminTab === 'approvals') return 'Leave Approvals';
    return 'Performance Analysis';
  })();

  // Non-admin attempting to open /admin URL directly
  if (activePanel === 'admin' && !isAdmin) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2.5 text-amber-700">
            <ShieldAlert className="w-5 h-5 shrink-0" />
            <h1 className="text-lg font-semibold text-slate-900">Admin Access Required</h1>
          </div>
          <p className="text-sm text-slate-600 leading-relaxed">
            The <span className="font-mono text-slate-800">/admin</span> panel is restricted to authorized administrators. Your account ({profile.email}) has employee access.
          </p>
          <div className="flex items-center gap-3 pt-2">
            <a
              href="/employee/attendance"
              onClick={go('/employee/attendance')}
              className="px-4 py-2 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
            >
              Open Employee Panel
            </a>
            <button
              type="button"
              onClick={signOut}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const sidebarContent = (
    <div className="flex flex-col h-full justify-between p-4 bg-white border-r border-slate-200">
      <div className="space-y-6">
        <div className="px-2 pt-1 flex items-center justify-between">
          <a
            href={isAdmin ? '/admin/overview' : '/employee/attendance'}
            onClick={go(isAdmin ? '/admin/overview' : '/employee/attendance')}
            className="text-lg font-bold tracking-tight text-slate-900 font-[var(--font-display)]"
          >
            TempoLedger
          </a>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1 text-slate-500 hover:text-slate-900"
            aria-label="Close navigation"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Separate Admin (/admin) & Employee (/employee) Panel URL Switcher */}
        {isAdmin && (
          <div className="space-y-1.5">
            <div className="px-2 text-xs font-medium text-slate-400">Panel URL</div>
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
              <a
                href="/admin/overview"
                onClick={go('/admin/overview')}
                className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  activePanel === 'admin'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Shield className="w-3.5 h-3.5 shrink-0" />
                /admin
              </a>
              <a
                href="/employee/attendance"
                onClick={go('/employee/attendance')}
                className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  activePanel === 'employee'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <User className="w-3.5 h-3.5 shrink-0" />
                /employee
              </a>
            </div>
          </div>
        )}

        {/* Navigation Links (Real <a> links with distinct URLs) */}
        <nav className="space-y-1">
          {activePanel === 'employee' ? (
            <>
              <a
                href="/employee/attendance"
                onClick={go('/employee/attendance')}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  employeeTab === 'attendance'
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Clock className="w-4 h-4 shrink-0" />
                My Attendance
              </a>
              <a
                href="/employee/leave"
                onClick={go('/employee/leave')}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  employeeTab === 'leave'
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <CalendarClock className="w-4 h-4 shrink-0" />
                Leave &amp; Regularization
              </a>
              <a
                href="/employee/performance"
                onClick={go('/employee/performance')}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  employeeTab === 'performance'
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <BarChart3 className="w-4 h-4 shrink-0" />
                Performance Analysis
              </a>
            </>
          ) : (
            <>
              <a
                href="/admin/overview"
                onClick={go('/admin/overview')}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  adminTab === 'overview'
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <LayoutDashboard className="w-4 h-4 shrink-0" />
                Workforce Overview
              </a>
              <a
                href="/admin/qr"
                onClick={go('/admin/qr')}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  adminTab === 'qr'
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <QrCode className="w-4 h-4 shrink-0" />
                QR Attendance
              </a>
              <a
                href="/admin/employees"
                onClick={go('/admin/employees')}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  adminTab === 'employees'
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Users className="w-4 h-4 shrink-0" />
                Employee Directory
              </a>
              <a
                href="/admin/logs"
                onClick={go('/admin/logs')}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  adminTab === 'logs'
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <ClipboardList className="w-4 h-4 shrink-0" />
                Attendance Logs
              </a>
              <a
                href="/admin/approvals"
                onClick={go('/admin/approvals')}
                className={`w-full flex items-center justify-between px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  adminTab === 'approvals'
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <CheckSquare className="w-4 h-4 shrink-0" />
                  Leave Approvals
                </span>
                {pendingApprovalsCount > 0 && (
                  <span className="font-mono text-xs text-amber-700 tabular-nums">
                    {pendingApprovalsCount}
                  </span>
                )}
              </a>
              <a
                href="/admin/performance"
                onClick={go('/admin/performance')}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  adminTab === 'performance'
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <BarChart3 className="w-4 h-4 shrink-0" />
                Performance Analysis
              </a>
            </>
          )}
        </nav>
      </div>

      {/* Account Footer */}
      <div className="pt-4 border-t border-slate-200 space-y-3">
        <div className="px-2">
          <div className="text-sm font-medium text-slate-900 truncate">{profile.name}</div>
          <div className="text-xs text-slate-500 truncate">
            {isAdmin ? 'Administrator' : 'Employee'} · {profile.department}
          </div>
        </div>
        <button
          type="button"
          onClick={signOut}
          className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5 shrink-0" />
          Sign Out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-64 max-w-[80vw] h-full z-10">{sidebarContent}</aside>
        </div>
      )}

      {/* Main Content Viewport */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 px-6 lg:px-8 bg-white border-b border-slate-200 flex items-center justify-between gap-8 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 rounded-md"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="text-slate-400 whitespace-nowrap">{breadcrumbSection}</span>
              <span className="text-slate-300" aria-hidden="true">
                /
              </span>
              <h1 className="font-semibold text-slate-900 truncate">{breadcrumbPage}</h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {isAdmin && (
              <a
                href={activePanel === 'admin' ? '/employee/attendance' : '/admin/overview'}
                target="_blank"
                rel="noopener noreferrer"
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                {activePanel === 'admin' ? 'Open Employee URL' : 'Open Admin URL'}
              </a>
            )}
            {activePanel === 'employee' && employeeTab !== 'performance' && (
              <a
                href="/employee/performance"
                onClick={go('/employee/performance')}
                className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                My Performance
              </a>
            )}
            {activePanel === 'admin' && adminTab !== 'performance' && (
              <a
                href="/admin/performance"
                onClick={go('/admin/performance')}
                className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Performance Analysis
              </a>
            )}
          </div>
        </header>

        <main className="flex-1 p-6 lg:p-8 max-w-[1280px] w-full mx-auto">
          {activePanel === 'employee' ? (
            employeeTab === 'performance' ? (
              <PerformanceAnalysisPage
                mode="employee"
                selectedEmployeeId={profile.uid}
                onSelectEmployeeId={() => {}}
              />
            ) : (
              <EmployeePanel activeTab={employeeTab} />
            )
          ) : adminTab === 'performance' ? (
            <PerformanceAnalysisPage
              mode="admin"
              selectedEmployeeId={inspectedEmployeeId}
              initialSubView={route.employeeId ? 'individual' : 'workforce'}
              onSelectEmployeeId={(empId) =>
                navigateToUrl(buildRouteUrl('admin', 'performance', empId))
              }
            />
          ) : (
            <AdminPanel
              activeTab={adminTab}
              onInspectEmployee={handleInspectEmployee}
              onOpenQrTab={() => navigateToUrl('/admin/qr')}
            />
          )}
        </main>
      </div>
    </div>
  );
}
