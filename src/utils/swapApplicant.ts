import type {
  ApplicationDetails,
  CoApplicantData,
  Customer,
  DocumentChecklistData,
} from '../types/customer';

function hasAnyAddressFields(obj: {
  address?: string;
  addressHouseNo?: string;
  addressStreet?: string;
  villageCity?: string;
  addressTaluka?: string;
  addressDistrict?: string;
  addressState?: string;
  addressPinCode?: string;
}): boolean {
  return Boolean(
    (obj.address || '').trim() ||
      (obj.addressHouseNo || '').trim() ||
      (obj.addressStreet || '').trim() ||
      (obj.villageCity || '').trim() ||
      (obj.addressTaluka || '').trim() ||
      (obj.addressDistrict || '').trim() ||
      (obj.addressState || '').trim() ||
      (obj.addressPinCode || '').trim()
  );
}

/**
 * Swaps per-person document checklist buckets (`person_0` <-> `person_${coIndex + 1}`)
 * so uploaded Aadhaar, PAN, Bank, and other documents stay attached to the right person.
 */
export function swapChecklistPersonBuckets(
  checklist: DocumentChecklistData | undefined,
  coIndex: number
): DocumentChecklistData | undefined {
  if (!checklist || typeof checklist !== 'object' || coIndex < 0) return checklist;

  const applicantKey = 'person_0';
  const coKey = `person_${coIndex + 1}`;
  const hasApp = Object.prototype.hasOwnProperty.call(checklist, applicantKey);
  const hasCo = Object.prototype.hasOwnProperty.call(checklist, coKey);
  if (!hasApp && !hasCo) return checklist;

  const next: DocumentChecklistData = { ...checklist };
  const appBucket = checklist[applicantKey];
  const coBucket = checklist[coKey];

  if (hasCo && coBucket !== undefined) {
    next[applicantKey] = coBucket;
  } else {
    delete next[applicantKey];
  }

  if (hasApp && appBucket !== undefined) {
    next[coKey] = appBucket;
  } else {
    delete next[coKey];
  }

  return next;
}

/**
 * Swaps the primary Applicant with the Co-applicant at `coIndex` (0-based)
 * on a saved Customer record. Preserves all loan-level fields (loanType,
 * loanAmount, status, customerId, loanId, totalMembers, property address, etc.)
 * and swaps personal, identity, work, bank, address, and document checklist buckets.
 */
export function swapApplicantWithCoApplicant(
  customer: Customer,
  coIndex: number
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

  let coApplicants: CoApplicantData[] = [];
  try {
    const parsed = JSON.parse(customer.coApplicantsJson || '[]');
    if (Array.isArray(parsed)) {
      coApplicants = parsed as CoApplicantData[];
    }
  } catch {
    coApplicants = [];
  }

  if (coIndex < 0 || coIndex >= coApplicants.length) {
    return customer;
  }

  const targetCo = coApplicants[coIndex];

  // If co-applicant was marked "same as applicant" and had empty address fields,
  // carry the applicant's address forward so the promoted applicant keeps a full address.
  const coAddressMissing = !hasAnyAddressFields(targetCo);
  const inheritApplicantAddress = Boolean(targetCo.sameAsApplicant) && coAddressMissing;

  const nextApplicantAddress = inheritApplicantAddress ? customer.address : targetCo.address || '';
  const nextApplicantHouseNo = inheritApplicantAddress
    ? details.addressHouseNo || ''
    : targetCo.addressHouseNo || '';
  const nextApplicantStreet = inheritApplicantAddress
    ? details.addressStreet || ''
    : targetCo.addressStreet || '';
  const nextApplicantVillageCity = inheritApplicantAddress
    ? details.villageCity || ''
    : targetCo.villageCity || '';
  const nextApplicantTaluka = inheritApplicantAddress
    ? details.addressTaluka || ''
    : targetCo.addressTaluka || '';
  const nextApplicantDistrict = inheritApplicantAddress
    ? details.addressDistrict || ''
    : targetCo.addressDistrict || '';
  const nextApplicantState = inheritApplicantAddress
    ? details.addressState || ''
    : targetCo.addressState || '';
  const nextApplicantPinCode = inheritApplicantAddress
    ? details.addressPinCode || ''
    : targetCo.addressPinCode || '';

  const demotedApplicantAsCo: CoApplicantData = {
    name: customer.name || '',
    relationship: details.relationship || '',
    maritalStatus: details.maritalStatus || '',
    fatherName: details.fatherName || '',
    motherName: details.motherName || '',
    spouseName: details.spouseName || '',
    aadhaarNumber: details.aadhaarNumber || '',
    panNumber: details.panNumber || '',
    mobile: customer.mobile || '',
    address: customer.address || '',
    addressHouseNo: details.addressHouseNo || '',
    addressStreet: details.addressStreet || '',
    villageCity: details.villageCity || '',
    addressTaluka: details.addressTaluka || '',
    addressDistrict: details.addressDistrict || '',
    addressState: details.addressState || '',
    addressPinCode: details.addressPinCode || '',
    sameAsApplicant: Boolean(targetCo.sameAsApplicant),
    workStatus: details.workStatus || 'Not Working',
    businessName: details.businessName || '',
    businessAddress: details.businessAddress || '',
    business: details.business || '',
    salary: details.salary || '',
    salaryMode: details.salaryMode || '',
    email: details.email || '',
    bankAccountNumber: details.bankAccountNumber || '',
    bankName: details.bankName || '',
    accountHolderName: details.accountHolderName || '',
    ifsc: details.ifsc || '',
    bankBranch: details.bankBranch || '',
    checkAvailable: details.checkAvailable || '',
    itrStatus: details.itrStatus || 'No',
  };

  const nextDetails: ApplicationDetails = {
    ...details,
    relationship: targetCo.relationship || '',
    maritalStatus: targetCo.maritalStatus || '',
    fatherName: targetCo.fatherName || '',
    motherName: targetCo.motherName || '',
    spouseName: targetCo.spouseName || '',
    aadhaarNumber: targetCo.aadhaarNumber || '',
    panNumber: targetCo.panNumber || '',
    addressHouseNo: nextApplicantHouseNo,
    addressStreet: nextApplicantStreet,
    villageCity: nextApplicantVillageCity,
    addressTaluka: nextApplicantTaluka,
    addressDistrict: nextApplicantDistrict,
    addressState: nextApplicantState,
    addressPinCode: nextApplicantPinCode,
    workStatus: targetCo.workStatus || 'Not Working',
    businessName: targetCo.businessName || '',
    businessAddress: targetCo.businessAddress || '',
    business: targetCo.business || '',
    salary: targetCo.salary || '',
    salaryMode: targetCo.salaryMode || '',
    email: targetCo.email || '',
    bankAccountNumber: targetCo.bankAccountNumber || '',
    bankName: targetCo.bankName || '',
    accountHolderName: targetCo.accountHolderName || '',
    ifsc: targetCo.ifsc || '',
    bankBranch: targetCo.bankBranch || '',
    checkAvailable: targetCo.checkAvailable || '',
    itrStatus: targetCo.itrStatus || 'No',
    documentChecklist: swapChecklistPersonBuckets(details.documentChecklist, coIndex),
  };

  const nextCoApplicants = coApplicants.map((item, idx) =>
    idx === coIndex ? demotedApplicantAsCo : item
  );

  return {
    ...customer,
    name: targetCo.name || '',
    mobile: targetCo.mobile || '',
    address: nextApplicantAddress,
    applicationDetails: JSON.stringify(nextDetails),
    coApplicantsJson: JSON.stringify(nextCoApplicants),
  };
}
