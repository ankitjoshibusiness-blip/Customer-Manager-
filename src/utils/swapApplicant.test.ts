import test from 'node:test';
import assert from 'node:assert/strict';
import type { ApplicationDetails, CoApplicantData, Customer } from '../types/customer';
import {
  formatPersonDropdownOption,
  getOrderedPersonIndices,
  getPersonRoleInfo,
  getPersonTabDisplay,
  getTaggedApplicantSummary,
  setApplicantRoleTag,
  setPersonPhotoUri,
} from './swapApplicant';

function makeSampleCustomer(): Customer {
  const details: ApplicationDetails = {
    villageCity: 'Rajula',
    aadhaarNumber: '1111 2222 3333',
    documentChecklist: {
      person_0: {
        files_aadhaar: [{ uri: 'media://app-aadhaar', name: 'ramesh-aadhaar.pdf', source: 'Imported' }],
      },
      person_1: {
        files_aadhaar: [{ uri: 'media://co1-aadhaar', name: 'seeta-aadhaar.pdf', source: 'Imported' }],
      },
    },
  };

  const coApplicants: CoApplicantData[] = [
    {
      name: 'Seetaben Patel',
      photoUri: 'idb://photo-seeta',
      relationship: 'Wife',
      maritalStatus: 'Married',
      fatherName: 'Naranbhai',
      motherName: 'Leelaben',
      spouseName: 'Rameshbhai Patel',
      aadhaarNumber: '4444 5555 6666',
      panNumber: 'FGHIJ5678K',
      mobile: '9825099887',
      address: '45, Patel Nagar, Mahuva',
      addressHouseNo: '45',
      addressStreet: 'Patel Nagar',
      villageCity: 'Mahuva',
      addressTaluka: 'Mahuva',
      addressDistrict: 'Bhavnagar',
      addressState: 'Gujarat',
      addressPinCode: '364290',
      sameAsApplicant: false,
      workStatus: 'Salaried',
      businessName: 'City School',
      businessAddress: 'Mahuva',
      business: 'Teacher',
      salary: '40000',
      salaryMode: 'In Account',
      email: 'seeta@example.com',
      bankAccountNumber: '900080007000',
      bankName: 'HDFC',
      accountHolderName: 'Seetaben Patel',
      ifsc: 'HDFC0004321',
      bankBranch: 'Mahuva',
      checkAvailable: 'Yes',
      itrStatus: 'No',
    },
    {
      name: 'Amitbhai Patel',
      relationship: 'Brother',
      maritalStatus: 'Single',
      fatherName: 'Haribhai',
      motherName: 'Kantaben',
      spouseName: '',
      aadhaarNumber: '7777 8888 9999',
      panNumber: 'LMNOP1111Q',
      mobile: '9898112233',
      address: 'Rajula',
      addressHouseNo: '',
      addressStreet: '',
      villageCity: 'Rajula',
      addressTaluka: '',
      addressDistrict: '',
      addressState: '',
      addressPinCode: '',
      sameAsApplicant: true,
      workStatus: 'Business',
      businessName: '',
      businessAddress: '',
      business: '',
      salary: '',
      salaryMode: '',
      email: '',
      bankAccountNumber: '',
      bankName: '',
      accountHolderName: '',
      ifsc: '',
      bankBranch: '',
      checkAvailable: '',
      itrStatus: 'No',
    },
  ];

  return {
    id: 7,
    name: 'Rameshbhai Patel',
    mobile: '9876543210',
    address: '12, Station Road, Rajula',
    loanType: 'Home Loan',
    loanAmount: '1650000',
    photoUri: 'idb://photo-ramesh',
    photos: '[]',
    documents: '[]',
    videos: '[]',
    notes: 'Priority case',
    createdAt: 1730000000000,
    applicationDetails: JSON.stringify(details),
    coApplicantsJson: JSON.stringify(coApplicants),
    status: 'Approved',
  };
}

test('setApplicantRoleTag swaps ONLY the role tag without transferring any customer fields or documents', () => {
  const original = makeSampleCustomer();
  const updated = setApplicantRoleTag(original, 1);

  // Underlying fields & document buckets remain 100% untouched in place
  assert.equal(updated.name, original.name);
  assert.equal(updated.mobile, original.mobile);
  assert.equal(updated.address, original.address);
  assert.equal(updated.coApplicantsJson, original.coApplicantsJson);

  const origDetails = JSON.parse(original.applicationDetails) as ApplicationDetails;
  const nextDetails = JSON.parse(updated.applicationDetails) as ApplicationDetails;
  assert.equal(nextDetails.primaryApplicantIndex, 1);
  assert.equal(nextDetails.aadhaarNumber, origDetails.aadhaarNumber);
  assert.deepEqual(nextDetails.documentChecklist, origDetails.documentChecklist);

  // Tagged summary reflects the newly tagged Applicant cleanly
  const summary = getTaggedApplicantSummary(updated);
  assert.equal(summary.primaryApplicantIndex, 1);
  assert.equal(summary.name, 'Seetaben Patel');
  assert.equal(summary.mobile, '9825099887');
  assert.equal(summary.city, 'Mahuva');
});

test('getPersonRoleInfo and getOrderedPersonIndices perform clean 1-to-1 tag swaps', () => {
  // Default: slot 0 = Applicant, slot 1 = Co-applicant 1, slot 2 = Co-applicant 2
  assert.deepEqual(getOrderedPersonIndices(2, 0), [0, 1, 2]);
  assert.deepEqual(getPersonRoleInfo(0, 0), { isPrimary: true, coNumber: null });
  assert.deepEqual(getPersonRoleInfo(1, 0), { isPrimary: false, coNumber: 1 });
  assert.deepEqual(getPersonRoleInfo(2, 0), { isPrimary: false, coNumber: 2 });

  // Tag swapped with Co-applicant 1 (primaryApplicantIndex = 1):
  // slot 1 -> Applicant, slot 0 -> Co-applicant 1, slot 2 -> Co-applicant 2
  assert.deepEqual(getOrderedPersonIndices(2, 1), [1, 0, 2]);
  assert.deepEqual(getPersonRoleInfo(1, 1), { isPrimary: true, coNumber: null });
  assert.deepEqual(getPersonRoleInfo(0, 1), { isPrimary: false, coNumber: 1 });
  assert.deepEqual(getPersonRoleInfo(2, 1), { isPrimary: false, coNumber: 2 });

  // Tag swapped with Co-applicant 2 (primaryApplicantIndex = 2):
  // slot 2 -> Applicant, slot 1 -> Co-applicant 1, slot 0 -> Co-applicant 2
  assert.deepEqual(getOrderedPersonIndices(2, 2), [2, 1, 0]);
  assert.deepEqual(getPersonRoleInfo(2, 2), { isPrimary: true, coNumber: null });
  assert.deepEqual(getPersonRoleInfo(1, 2), { isPrimary: false, coNumber: 1 });
  assert.deepEqual(getPersonRoleInfo(0, 2), { isPrimary: false, coNumber: 2 });
});

test('getTaggedApplicantSummary returns ONLY the active tagged Applicant photoUri without fallback', () => {
  const original = makeSampleCustomer();

  // Default: slot 0 is Applicant -> shows Ramesh photo
  assert.equal(getTaggedApplicantSummary(original).photoUri, 'idb://photo-ramesh');

  // Tag swapped to slot 1 (Seetaben) -> shows Seeta photo
  const seetaPrimary = setApplicantRoleTag(original, 1);
  assert.equal(getTaggedApplicantSummary(seetaPrimary).photoUri, 'idb://photo-seeta');

  // Tag swapped to slot 2 (Amitbhai, no photo set) -> returns empty string, NEVER Ramesh photo
  const amitPrimary = setApplicantRoleTag(original, 2);
  assert.equal(getTaggedApplicantSummary(amitPrimary).photoUri, '');
});

test('setPersonPhotoUri updates only the targeted person slot', () => {
  const original = makeSampleCustomer();

  const updatedCo = setPersonPhotoUri(original, 2, 'idb://photo-amit');
  assert.equal(updatedCo.photoUri, 'idb://photo-ramesh');
  const parsedCo = JSON.parse(updatedCo.coApplicantsJson) as CoApplicantData[];
  assert.equal(parsedCo[0].photoUri, 'idb://photo-seeta');
  assert.equal(parsedCo[1].photoUri, 'idb://photo-amit');

  const updatedBase = setPersonPhotoUri(updatedCo, 0, 'idb://photo-ramesh-v2');
  assert.equal(updatedBase.photoUri, 'idb://photo-ramesh-v2');
  assert.equal(updatedBase.coApplicantsJson, updatedCo.coApplicantsJson);
});

test('getPersonTabDisplay returns role + person name and avoids repeating blank or generic placeholders', () => {
  assert.deepEqual(
    getPersonTabDisplay('Rameshbhai Patel', { isPrimary: true, coNumber: null }),
    { roleLabel: 'Applicant', nameLabel: 'Rameshbhai Patel' }
  );
  assert.deepEqual(
    getPersonTabDisplay('Seetaben Patel', { isPrimary: false, coNumber: 1 }, 'Applicant', 'Co-Applicant'),
    { roleLabel: 'Co-Applicant 1', nameLabel: 'Seetaben Patel' }
  );
  assert.deepEqual(
    getPersonTabDisplay('   ', { isPrimary: false, coNumber: 2 }),
    { roleLabel: 'Co-applicant 2', nameLabel: null }
  );
  assert.deepEqual(
    getPersonTabDisplay('Co-Applicant 1', { isPrimary: false, coNumber: 1 }),
    { roleLabel: 'Co-applicant 1', nameLabel: null }
  );
});

test('formatPersonDropdownOption formats clean single-line labels for Applicant and Co-applicant dropdowns', () => {
  assert.equal(
    formatPersonDropdownOption('Rameshbhai Patel', { isPrimary: true, coNumber: null }),
    'Applicant — Rameshbhai Patel'
  );
  assert.equal(
    formatPersonDropdownOption('Seetaben Patel', { isPrimary: false, coNumber: 1 }, 'Applicant', 'Co-Applicant'),
    'Co-Applicant 1 — Seetaben Patel'
  );
  assert.equal(
    formatPersonDropdownOption('', { isPrimary: false, coNumber: 2 }),
    'Co-applicant 2'
  );
});
