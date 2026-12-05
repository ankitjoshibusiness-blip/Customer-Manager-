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

export function buildPhoneCallHref(phone?: string | null): string | null {
  const raw = String(phone ?? '').trim();
  if (!raw) return null;
  const hasLeadingPlus = raw.startsWith('+');
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 3) return null;
  return `tel:${hasLeadingPlus ? '+' : ''}${digits}`;
}
