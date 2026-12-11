const SAFE_USER_MESSAGES = new Set([
  'Please provide valid start and end dates (YYYY-MM-DD).',
  'Invalid date format.',
  'Username must be 3–32 characters using letters, numbers, dots, underscores, or hyphens.',
  'Password must be at least 6 characters long.',
  'Please enter both username and password.',
  'This username is already assigned to another employee.',
  'Your employee account is inactive. Please contact your administrator.',
  'Your account has not been added by an administrator yet. Ask your admin to create your username and password in the Admin Panel.',
]);

/**
 * Converts raw technical or database errors into plain, user-friendly messages
 * so internal error codes, JSON payloads, or paths are never shown on screen.
 */
export function toFriendlyMessage(error: unknown, fallback: string): string {
  const raw =
    typeof error === 'string'
      ? error
      : error instanceof Error
        ? error.message
        : '';

  if (!raw) return fallback;

  if (SAFE_USER_MESSAGES.has(raw)) {
    return raw;
  }

  let extracted = raw;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.error === 'string') {
      extracted = parsed.error;
    }
  } catch {
    // Not a JSON string
  }

  const lower = extracted.toLowerCase();

  if (
    lower.includes('invalid-credential') ||
    lower.includes('wrong-password') ||
    lower.includes('user-not-found') ||
    lower.includes('invalid-login-credentials') ||
    lower.includes('invalid-email')
  ) {
    return 'Invalid username or password. Please check your credentials and try again.';
  }
  if (lower.includes('user-disabled')) {
    return 'This employee account has been disabled. Please contact your administrator.';
  }
  if (lower.includes('too-many-requests')) {
    return 'Too many sign-in attempts. Please wait a moment and try again.';
  }
  if (lower.includes('email-already-in-use')) {
    return 'This username is already assigned to another employee. Please choose a different username.';
  }
  if (lower.includes('weak-password')) {
    return 'Password must be at least 6 characters long.';
  }
  if (lower.includes('operation-not-allowed')) {
    return 'Username and password sign-in must be enabled in Firebase Console (Authentication → Sign-in method → Email/Password) before adding or signing in employees.';
  }
  if (lower.includes('popup-closed-by-user') || lower.includes('cancelled-popup-request')) {
    return 'Sign-in was cancelled. Please try again.';
  }
  if (lower.includes('popup-blocked')) {
    return 'Sign-in window was blocked by your browser. Please allow pop-ups and try again.';
  }
  if (
    lower.includes('client is offline') ||
    lower.includes('unavailable') ||
    lower.includes('network-request-failed') ||
    lower.includes('failed to fetch')
  ) {
    return 'Unable to connect right now. Please check your internet connection and try again.';
  }
  if (lower.includes('permission') || lower.includes('insufficient')) {
    return 'You do not have permission to perform this action.';
  }
  if (lower.includes('quota')) {
    return 'Daily service limit reached. Please try again later.';
  }

  return fallback;
}
