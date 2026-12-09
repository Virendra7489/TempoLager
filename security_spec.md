# Security Specification: Employee Attendance & Performance Management System

## 1. Data Invariants & Master Source of Truth

1. **Identity & Role Authority**:
   - Roles are determined solely by server-trusted documents (`/admins/{uid}`) or the verified bootstrapped admin email (`virendramalviya748929@gmail.com` with `email_verified == true`), never client-editable claims.
   - An employee creating their own `/employees/{uid}` profile cannot self-assign `role: 'admin'` unless they match the verified bootstrapped admin email.
2. **PII Isolation**:
   - `/employees/{employeeId}` contains PII (`email`, `name`, `jobTitle`). Only the owning user (`employeeId == request.auth.uid`) or an `isAdmin()` may read (`get` or `list`) it.
3. **Referential Integrity**:
   - Every `/attendance/{recordId}`, `/leaveRequests/{requestId}`, and `/performanceReviews/{reviewId}` document must reference an existing `/employees/{employeeId}` document at creation time.
4. **Immutable Ownership & Temporal Integrity**:
   - `createdAt` and `employeeId`/`uid` are immutable after creation.
   - `createdAt` on create and `updatedAt` on create/update must strictly equal `request.time`.
5. **Terminal State Locking**:
   - Once an employee clocks out (`existing().clockOut != ''`), they cannot edit their completed attendance log; only an `isAdmin()` may correct it.
   - Once a leave request leaves `'pending'` (`'approved'` or `'rejected'`), the employee cannot mutate it; only an `isAdmin()` may revise it.
6. **Admin-Only Performance Reviews**:
   - Only `isAdmin()` may create, update, or delete `/performanceReviews/{reviewId}`. Employees may only read/list reviews where `employeeId == request.auth.uid`.

## 2. The "Dirty Dozen" Attack Payloads

1. **Self-Role Escalation on Profile Create**: Non-admin user attempts `POST /employees/{uid}` with `role: "admin"`. -> `PERMISSION_DENIED`.
2. **Profile Role Escalation on Update**: Non-admin employee attempts `PATCH /employees/{uid}` changing `role` from `"employee"` to `"admin"` or `status` to `"inactive"`. -> `PERMISSION_DENIED`.
3. **Cross-User PII Snooping (Get)**: Non-admin employee A attempts `GET /employees/{uidB}`. -> `PERMISSION_DENIED`.
4. **Unscoped List Query (Query Trust Attack)**: Non-admin employee executes `list` on `/employees` or `/attendance` without constraining `uid == request.auth.uid`. -> `PERMISSION_DENIED`.
5. **Shadow / Ghost Field Injection**: User includes an undocumented field `isVerified: true` on `/employees/{uid}` or `/attendance/{id}`. -> `PERMISSION_DENIED`.
6. **Attendance Spoofing for Another Employee**: Non-admin employee A creates `/attendance/{id}` with `employeeId: uidB`. -> `PERMISSION_DENIED`.
7. **Post-Clock-Out Tampering**: Employee tries to update `clockIn` or `totalHours` on an attendance record where `clockOut` is already set. -> `PERMISSION_DENIED`.
8. **Self-Approving Leave Request**: Employee updates `/leaveRequests/{id}` setting `status: "approved"` and `reviewerId: uid`. -> `PERMISSION_DENIED`.
9. **Forcing Fake Client Timestamps**: Client sends a past `createdAt` or future `updatedAt` instead of `request.time`. -> `PERMISSION_DENIED`.
10. **1MB Resource Poisoning in ID/String Fields**: Client passes a 2,000-character `recordId` or a 5,000-character `notes` field. -> `PERMISSION_DENIED`.
11. **Employee Writing Own Performance Review**: Non-admin employee creates or updates `/performanceReviews/{id}` with `overallRating: 100`. -> `PERMISSION_DENIED`.
12. **Unverified Email / Spoofed Admin Token**: Unverified token (`email_verified == false`) attempts any write or admin action even with matching email string. -> `PERMISSION_DENIED`.
