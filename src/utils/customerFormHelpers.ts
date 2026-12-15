export const SALUTATION_OPTIONS = ['Mr.', 'Miss', 'Mrs.'] as const;
export type SalutationOption = (typeof SALUTATION_OPTIONS)[number];

export const GENDER_OPTIONS = ['Male', 'Female'] as const;
export type GenderOption = (typeof GENDER_OPTIONS)[number];

export const MARITAL_STATUS_OPTIONS = [
  'Married',
  'Unmarried',
  'Widow',
] as const;
export type MaritalStatusOption = (typeof MARITAL_STATUS_OPTIONS)[number];

export interface RelationshipGroup {
  id: string;
  label: string;
  options: readonly string[];
}

export const RELATIONSHIP_GROUPS: readonly RelationshipGroup[] = [
  {
    id: 'primary',
    label: 'Self & Spouse',
    options: ['Self', 'Husband', 'Wife'],
  },
  {
    id: 'parents_children',
    label: 'Parents & Children',
    options: ['Father', 'Mother', 'Son', 'Daughter'],
  },
  {
    id: 'siblings_grandparents',
    label: 'Siblings & Grandparents',
    options: ['Brother', 'Sister', 'Grand Father', 'Grand Mother'],
  },
  {
    id: 'extended',
    label: 'Extended Family & Other',
    options: ['Uncle', 'Aunt', 'Cousin', 'Friend', 'Other'],
  },
] as const;

export const RELATIONSHIP_OPTIONS: readonly string[] = RELATIONSHIP_GROUPS.flatMap(
  (group) => group.options
);

export function getRelationshipGroupLabel(relationship?: string | null): string {
  const target = String(relationship ?? '').trim().toLowerCase();
  if (!target) return '';
  const match = RELATIONSHIP_GROUPS.find((group) =>
    group.options.some((opt) => opt.toLowerCase() === target)
  );
  return match ? match.label : '';
}

export function normalizeMaritalStatus(maritalStatus?: string | null): string {
  const trimmed = String(maritalStatus ?? '').trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  if (lower === 'married') return 'Married';
  if (lower === 'unmarried' || lower === 'single') return 'Unmarried';
  if (lower === 'widow' || lower === 'widowed') return 'Widow';
  return trimmed;
}

export function getDefaultGenderForSalutation(salutation?: string | null): GenderOption | '' {
  const normalized = String(salutation ?? '').trim().toLowerCase();
  if (normalized === 'mr.' || normalized === 'mr') return 'Male';
  if (normalized === 'miss' || normalized === 'mrs.' || normalized === 'mrs') return 'Female';
  return '';
}

export function formatNameWithSalutation(name: string, salutation?: string | null): string {
  const cleanName = String(name ?? '').trim();
  const cleanSalutation = String(salutation ?? '').trim();
  if (!cleanName) return cleanSalutation;
  if (!cleanSalutation) return cleanName;
  if (/^(mr\.?|mrs\.?|miss)\s+/i.test(cleanName)) return cleanName;
  return `${cleanSalutation} ${cleanName}`;
}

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
  AndroidDownloader?: unknown;
  AndroidFileDownloader?: unknown;
  AndroidApp?: unknown;
}

/**
 * Returns true if the current page is running inside an iframe (e.g., AI Studio preview).
 */
export function isEmbeddedInIframe(
  win: { self?: unknown; top?: unknown } | undefined = typeof window !== 'undefined'
    ? window
    : undefined
): boolean {
  if (!win) return false;
  try {
    return win.self !== win.top;
  } catch {
    return true;
  }
}

/**
 * Returns true when running inside an older CUBE Android WebView APK that exposes
 * native Android bridges (Downloader/App) but does not yet have AndroidDialer or
 * WebViewClient tel: interception, where navigating to tel: causes ERR_UNKNOWN_URL_SCHEME.
 */
export function isLegacyAndroidWebViewWithoutDialer(
  host: NativeDialerHost | undefined = typeof window !== 'undefined'
    ? (window as unknown as NativeDialerHost)
    : undefined
): boolean {
  if (!host) return false;
  const hasDialerBridge =
    typeof host.AndroidDialer?.openDialer === 'function' ||
    typeof host.AndroidDialer?.dial === 'function' ||
    typeof host.Android?.openDialer === 'function' ||
    typeof host.Android?.dial === 'function';
  if (hasDialerBridge) return false;

  return Boolean(host.AndroidDownloader || host.AndroidFileDownloader || host.AndroidApp);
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
