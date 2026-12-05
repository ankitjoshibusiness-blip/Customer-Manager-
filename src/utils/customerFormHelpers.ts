export const MARITAL_STATUS_OPTIONS = [
  'Unmarried',
  'Married',
  'Widowed',
  'Divorced',
] as const;

export function isMarriedStatus(maritalStatus?: string | null): boolean {
  return String(maritalStatus ?? '').trim().toLowerCase() === 'married';
}

export function normalizeSpouseName(
  maritalStatus?: string | null,
  spouseName?: string | null
): string {
  if (!isMarriedStatus(maritalStatus)) return '';
  return String(spouseName ?? '').trim();
}

export interface CoApplicantContentInput {
  name: string;
  mobile: string;
  formattedAddress: string;
  email: string;
  fatherName?: string;
  motherName?: string;
  spouseName?: string;
  businessName?: string;
  businessAddress?: string;
}

export function hasCoApplicantContent(input: CoApplicantContentInput): boolean {
  return Boolean(
    input.name.trim() ||
      input.mobile.trim() ||
      input.formattedAddress.trim() ||
      input.email.trim() ||
      (input.fatherName ?? '').trim() ||
      (input.motherName ?? '').trim() ||
      (input.spouseName ?? '').trim() ||
      (input.businessName ?? '').trim() ||
      (input.businessAddress ?? '').trim()
  );
}

/**
 * Extracts a clean dialable phone string (digits with optional leading +).
 * If multiple numbers are separated by `/`, `,`, `;`, or `|`, uses the first valid segment.
 */
export function normalizeDialablePhone(phone?: string | null): string | null {
  const raw = String(phone ?? '').trim();
  if (!raw) return null;

  const segments = raw.split(/[\/,;|]/);
  for (const segment of segments) {
    const trimmed = segment.trim();
    if (!trimmed) continue;
    const hasLeadingPlus = trimmed.startsWith('+');
    const digits = trimmed.replace(/\D/g, '');
    if (digits.length >= 3) {
      return `${hasLeadingPlus ? '+' : ''}${digits}`;
    }
  }

  return null;
}

export function buildPhoneCallHref(phone?: string | null): string | null {
  const dialable = normalizeDialablePhone(phone);
  return dialable ? `tel:${dialable}` : null;
}

export interface NativeDialerHost {
  AndroidDialer?: {
    openDialer?: (phone: string) => boolean | void;
    dial?: (phone: string) => boolean | void;
  };
  Android?: {
    openDialer?: (phone: string) => boolean | void;
    dial?: (phone: string) => boolean | void;
  };
}

/**
 * Invokes an optional native Android WebView dialer bridge if available.
 * Returns true if the native bridge handled the call so browser navigation can be skipped.
 */
export function tryNativeDialerBridge(
  phone?: string | null,
  host: NativeDialerHost | undefined = typeof window !== 'undefined'
    ? (window as unknown as NativeDialerHost)
    : undefined
): boolean {
  const dialable = normalizeDialablePhone(phone);
  if (!dialable || !host) return false;

  const handlers = [
    host.AndroidDialer?.openDialer,
    host.AndroidDialer?.dial,
    host.Android?.openDialer,
    host.Android?.dial,
  ];

  for (const fn of handlers) {
    if (typeof fn === 'function') {
      try {
        const res = fn(dialable);
        if (res !== false) return true;
      } catch {
        // Fall through to standard tel: href redirect
      }
    }
  }

  return false;
}
