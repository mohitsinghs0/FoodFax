/**
 * Auth Input Validators & Client Password Hashing Helpers
 */

export async function hashPassword(password: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    try {
      const encoder = new TextEncoder();
      const data = encoder.encode(`foodflow_salt_${password}`);
      const hashBuffer = await crypto.subtle.digest('SHA-256', data);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
    } catch {
      // Fallback below
    }
  }
  let hash = 0;
  const str = `foodflow_salt_${password}`;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return `hash_${Math.abs(hash).toString(16)}`;
}

/**
 * Validates password format:
 * - Minimum 6 characters
 * - At least 1 letter (A-Z or a-z)
 * - At least 1 number (0-9)
 * - No spaces
 */
export function validatePasswordFormat(password: string): {
  isValid: boolean;
  message?: string;
  checks: {
    minLength: boolean;
    hasLetter: boolean;
    hasNumber: boolean;
    noSpaces: boolean;
  };
} {
  const raw = password || '';
  const checks = {
    minLength: raw.length >= 6,
    hasLetter: /[A-Za-z]/.test(raw),
    hasNumber: /[0-9]/.test(raw),
    noSpaces: raw.length > 0 && !/\s/.test(raw),
  };

  if (!raw) {
    return { isValid: false, message: 'Please enter a password.', checks };
  }
  if (!checks.noSpaces) {
    return { isValid: false, message: 'Password must not contain spaces.', checks };
  }
  if (!checks.minLength) {
    return { isValid: false, message: 'Password must be at least 6 characters long.', checks };
  }
  if (!checks.hasLetter || !checks.hasNumber) {
    return {
      isValid: false,
      message: 'Password must include at least 1 letter (A-Z) and 1 number (0-9).',
      checks,
    };
  }

  return { isValid: true, checks };
}

/**
 * Validates whether input is a valid email address or 10-digit Indian mobile number
 */
export function validateEmailOrPhoneInput(input: string): {
  isValid: boolean;
  isEmail: boolean;
  cleanEmail: string;
  last10: string;
  message?: string;
} {
  const trimmed = (input || '').trim();
  if (!trimmed) {
    return {
      isValid: false,
      isEmail: false,
      cleanEmail: '',
      last10: '',
      message: 'Please enter your registered email or 10-digit mobile number.',
    };
  }

  if (trimmed.includes('@')) {
    const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
    return {
      isValid: emailValid,
      isEmail: true,
      cleanEmail: trimmed.toLowerCase(),
      last10: '',
      message: emailValid ? undefined : 'Please enter a valid email address (e.g. name@example.com).',
    };
  }

  const digits = trimmed.replace(/\D/g, '');
  const last10 = digits.length >= 10 ? digits.slice(-10) : digits;
  const phoneValid =
    (digits.length === 10 ||
      (digits.length === 12 && digits.startsWith('91')) ||
      (digits.length === 11 && digits.startsWith('0'))) &&
    /^[6-9]\d{9}$/.test(last10);

  return {
    isValid: phoneValid,
    isEmail: false,
    cleanEmail: '',
    last10,
    message: phoneValid ? undefined : 'Please enter a valid 10-digit mobile number.',
  };
}
