import { Mail, X } from 'lucide-react';
import type { LateEmailAlertBundle } from '../lib/email';

export function LateEmailAlertCard({
  alert,
  onDismiss,
}: {
  alert: LateEmailAlertBundle;
  onDismiss: () => void;
}) {
  return (
    <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-3">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-2.5">
          <Mail className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
          <div>
            <div className="text-sm font-semibold text-slate-900">
              Late Arrival Email Alert · {alert.employeeName} ({alert.clockIn})
            </div>
            <p className="text-xs text-slate-600 mt-0.5">
              {alert.autoSent
                ? 'Late arrival email dispatched automatically to both Employee and Admin.'
                : 'Send the pre-filled email message with employee name and arrival time to both Employee and Admin.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
          aria-label="Dismiss email alert"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        <div className="bg-white border border-amber-200/80 rounded-lg p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-slate-800">To Employee ({alert.employeeName})</span>
            {alert.employeeEmail && (
              <span className="font-mono text-slate-500 truncate max-w-[180px]">
                {alert.employeeEmail}
              </span>
            )}
          </div>
          <p className="text-slate-600 leading-relaxed">{alert.employeeMessage}</p>
          <a
            href={alert.employeeMailtoUrl}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-md transition-colors"
          >
            <Mail className="w-3.5 h-3.5" />
            {alert.sentToEmployee ? 'Sent · Open Email App' : 'Send Email to Employee'}
          </a>
        </div>

        <div className="bg-white border border-amber-200/80 rounded-lg p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-slate-800">To Admin</span>
            {alert.adminEmail && (
              <span className="font-mono text-slate-500 truncate max-w-[180px]">
                {alert.adminEmail}
              </span>
            )}
          </div>
          <p className="text-slate-600 leading-relaxed">{alert.adminMessage}</p>
          <a
            href={alert.adminMailtoUrl}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white font-medium rounded-md transition-colors"
          >
            <Mail className="w-3.5 h-3.5" />
            {alert.sentToAdmins > 0 ? 'Sent · Open Email App' : 'Send Email to Admin'}
          </a>
        </div>
      </div>
    </div>
  );
}
