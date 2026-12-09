import type { AdminTab, EmployeeTab, WorkspacePanel } from '../types';

export interface ParsedRoute {
  isRoot: boolean;
  panel: WorkspacePanel;
  employeeTab: EmployeeTab;
  adminTab: AdminTab;
  employeeId?: string;
}

const VALID_EMPLOYEE_TABS: EmployeeTab[] = ['attendance', 'leave', 'performance'];
const VALID_ADMIN_TABS: AdminTab[] = [
  'overview',
  'qr',
  'employees',
  'logs',
  'approvals',
  'performance',
];

export function parseLocationRoute(
  pathname: string = window.location.pathname,
  search: string = window.location.search
): ParsedRoute {
  const clean = pathname.replace(/\/+$/, '') || '/';
  const segments = clean.split('/').filter(Boolean);
  const params = new URLSearchParams(search);
  const employeeId = params.get('employee') || undefined;

  if (segments[0] === 'admin') {
    const candidate = segments[1] as AdminTab | undefined;
    const adminTab: AdminTab =
      candidate && VALID_ADMIN_TABS.includes(candidate) ? candidate : 'overview';
    return {
      isRoot: false,
      panel: 'admin',
      employeeTab: 'attendance',
      adminTab,
      employeeId,
    };
  }

  if (segments[0] === 'employee') {
    const candidate = segments[1] as EmployeeTab | undefined;
    const employeeTab: EmployeeTab =
      candidate && VALID_EMPLOYEE_TABS.includes(candidate) ? candidate : 'attendance';
    return {
      isRoot: false,
      panel: 'employee',
      employeeTab,
      adminTab: 'overview',
      employeeId,
    };
  }

  return {
    isRoot: true,
    panel: 'employee',
    employeeTab: 'attendance',
    adminTab: 'overview',
    employeeId,
  };
}

export function buildRouteUrl(
  panel: WorkspacePanel,
  tab: AdminTab | EmployeeTab,
  employeeId?: string
): string {
  const base = `/${panel}/${tab}`;
  if (panel === 'admin' && tab === 'performance' && employeeId) {
    return `${base}?employee=${encodeURIComponent(employeeId)}`;
  }
  return base;
}

export function navigateToUrl(url: string, replace = false): void {
  if (window.location.pathname + window.location.search === url) return;
  if (replace) {
    window.history.replaceState({}, '', url);
  } else {
    window.history.pushState({}, '', url);
  }
  window.dispatchEvent(new PopStateEvent('popstate'));
}
