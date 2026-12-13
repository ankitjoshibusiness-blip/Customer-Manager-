import type {
  ApplicationDetails,
  CoApplicantData,
  Customer,
} from '../types/customer';

export interface PersonRoleInfo {
  isPrimary: boolean;
  coNumber: number | null;
}

export interface PersonTabDisplay {
  roleLabel: string;
  nameLabel: string | null;
}

/**
 * Formats the display lines for an Applicant / Co-applicant tab button so each tab
 * clearly shows its role and the actual person's name without duplicating placeholders.
 */
export function getPersonTabDisplay(
  rawName: string | undefined,
  role: PersonRoleInfo,
  applicantRoleLabel = 'Applicant',
  coApplicantRoleLabel = 'Co-applicant'
): PersonTabDisplay {
  const roleLabel = role.isPrimary
    ? applicantRoleLabel
    : `${coApplicantRoleLabel} ${role.coNumber ?? 1}`;
  const trimmed = (rawName || '').trim();
  if (!trimmed) {
    return { roleLabel, nameLabel: null };
  }
  const lower = trimmed.toLowerCase();
  if (
    lower === roleLabel.toLowerCase() ||
    lower === 'applicant' ||
    /^co-?applicant\s*\d*$/i.test(lower)
  ) {
    return { roleLabel, nameLabel: null };
  }
  return { roleLabel, nameLabel: trimmed };
}

/**
 * Formats a single-line label for Applicant / Co-applicant dropdown `<option>` elements.
 */
export function formatPersonDropdownOption(
  rawName: string | undefined,
  role: PersonRoleInfo,
  applicantRoleLabel = 'Applicant',
  coApplicantRoleLabel = 'Co-applicant'
): string {
  const { roleLabel, nameLabel } = getPersonTabDisplay(
    rawName,
    role,
    applicantRoleLabel,
    coApplicantRoleLabel
  );
  return nameLabel ? `${roleLabel} — ${nameLabel}` : roleLabel;
}

export interface TaggedApplicantSummary {
  primaryApplicantIndex: number;
  name: string;
  mobile: string;
  city: string;
  photoUri: string;
}

/**
 * Clamps `primaryApplicantIndex` into valid range `0 .. coApplicantCount`.
 * Slot `0` is the base customer slot; slots `1..N` map to `coApplicants[slot - 1]`.
 */
export function normalizePrimaryApplicantIndex(
  rawIndex: unknown,
  coApplicantCount: number
): number {
  const idx = typeof rawIndex === 'number' && Number.isInteger(rawIndex) ? rawIndex : 0;
  if (idx < 0 || idx > coApplicantCount) return 0;
  return idx;
}

/**
 * Computes the role tag (`Applicant` vs `Co-applicant N`) for any person slot
 * without ever moving or copying underlying data.
 *
 * When slot `K` (> 0) holds the `Applicant` tag, slot `0` receives the exact
 * `Co-applicant K` tag so Applicant <-> Co-applicant K is a clean 1-to-1 tag swap.
 */
export function getPersonRoleInfo(
  personIdx: number,
  primaryApplicantIndex: number
): PersonRoleInfo {
  if (personIdx === primaryApplicantIndex) {
    return { isPrimary: true, coNumber: null };
  }
  if (primaryApplicantIndex > 0 && personIdx === 0) {
    return { isPrimary: false, coNumber: primaryApplicantIndex };
  }
  return { isPrimary: false, coNumber: personIdx };
}

/**
 * Returns slot indices ordered by display role:
 * `[Applicant slot, Co-applicant 1 slot, Co-applicant 2 slot, ...]`.
 */
export function getOrderedPersonIndices(
  coApplicantCount: number,
  primaryApplicantIndex: number
): number[] {
  const safePrimary = normalizePrimaryApplicantIndex(primaryApplicantIndex, coApplicantCount);
  const total = coApplicantCount + 1;
  const all = Array.from({ length: total }, (_, i) => i);
  return all.sort((a, b) => {
    const roleA = getPersonRoleInfo(a, safePrimary);
    const roleB = getPersonRoleInfo(b, safePrimary);
    if (roleA.isPrimary !== roleB.isPrimary) return roleA.isPrimary ? -1 : 1;
    return (roleA.coNumber ?? 0) - (roleB.coNumber ?? 0);
  });
}

/**
 * Swaps ONLY the Applicant/Co-applicant role tag by updating `primaryApplicantIndex`
 * inside `applicationDetails`. Zero personal fields, co-applicant records, or
 * document checklist buckets are copied or transferred.
 */
export function setApplicantRoleTag(
  customer: Customer,
  targetPersonIdx: number
): Customer {
  let details: ApplicationDetails = {};
  try {
    const parsed = JSON.parse(customer.applicationDetails || '{}');
    if (parsed && typeof parsed === 'object') {
      details = parsed as ApplicationDetails;
    }
  } catch {
    details = {};
  }

  let coCount = 0;
  try {
    const parsed = JSON.parse(customer.coApplicantsJson || '[]');
    if (Array.isArray(parsed)) coCount = parsed.length;
  } catch {
    coCount = 0;
  }

  const nextPrimary = normalizePrimaryApplicantIndex(targetPersonIdx, coCount);
  const nextDetails: ApplicationDetails = {
    ...details,
    primaryApplicantIndex: nextPrimary,
  };

  return {
    ...customer,
    applicationDetails: JSON.stringify(nextDetails),
  };
}

/**
 * Reads display summary (name, mobile, city) for whichever person currently holds
 * the `Applicant` tag, falling back gracefully to slot 0 if fields are blank.
 */
export function getTaggedApplicantSummary(customer: Customer): TaggedApplicantSummary {
  let details: ApplicationDetails = {};
  try {
    const parsed = JSON.parse(customer.applicationDetails || '{}');
    if (parsed && typeof parsed === 'object') details = parsed as ApplicationDetails;
  } catch {
    details = {};
  }

  let coApplicants: CoApplicantData[] = [];
  try {
    const parsed = JSON.parse(customer.coApplicantsJson || '[]');
    if (Array.isArray(parsed)) coApplicants = parsed as CoApplicantData[];
  } catch {
    coApplicants = [];
  }

  const primaryIdx = normalizePrimaryApplicantIndex(
    details.primaryApplicantIndex,
    coApplicants.length
  );

  if (primaryIdx === 0) {
    return {
      primaryApplicantIndex: 0,
      name: customer.name || '',
      mobile: customer.mobile || '',
      city: typeof details.villageCity === 'string' ? details.villageCity : '',
      photoUri: customer.photoUri || '',
    };
  }

  const tagged = coApplicants[primaryIdx - 1];
  return {
    primaryApplicantIndex: primaryIdx,
    name: tagged?.name?.trim() || customer.name || '',
    mobile: tagged?.mobile?.trim() || customer.mobile || '',
    city:
      tagged?.villageCity?.trim() ||
      (typeof details.villageCity === 'string' ? details.villageCity : ''),
    photoUri: typeof tagged?.photoUri === 'string' ? tagged.photoUri : '',
  };
}

/**
 * Updates the profile photo URI for a specific person slot (`0` = base customer slot,
 * `1..N` = `coApplicants[slot - 1]`) without touching any other person's photo or data.
 */
export function setPersonPhotoUri(
  customer: Customer,
  slotIdx: number,
  photoUri: string
): Customer {
  if (slotIdx <= 0) {
    return {
      ...customer,
      photoUri,
    };
  }

  let coApplicants: CoApplicantData[] = [];
  try {
    const parsed = JSON.parse(customer.coApplicantsJson || '[]');
    if (Array.isArray(parsed)) coApplicants = parsed as CoApplicantData[];
  } catch {
    coApplicants = [];
  }

  const coIdx = slotIdx - 1;
  if (coIdx < 0 || coIdx >= coApplicants.length) {
    return customer;
  }

  const nextCo = coApplicants.map((co, idx) =>
    idx === coIdx ? { ...co, photoUri } : co
  );

  return {
    ...customer,
    coApplicantsJson: JSON.stringify(nextCo),
  };
}
