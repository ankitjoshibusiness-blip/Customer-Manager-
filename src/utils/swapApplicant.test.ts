import test from 'node:test';
import assert from 'node:assert/strict';
import type { ApplicationDetails, CoApplicantData, Customer } from '../types/customer';
import { swapApplicantWithCoApplicant, swapChecklistPersonBuckets } from './swapApplicant';

function makeSampleCustomer(): Customer {
  const details: ApplicationDetails = {
    customerId: 'CUST-99',
    loanId: 'LOAN-500',
    totalMembers: '4',
    relationship: 'Self',
    maritalStatus: 'Married',
    fatherName: 'Haribhai Patel',
    motherName: 'Kantaben Patel',
    spouseName: 'Seetaben Patel',
    aadhaarNumber: '1111 2222 3333',
    panNumber: 'ABCDE1234F',
    workStatus: 'Business',
    businessName: 'Patel Agro',
    businessAddress: 'Main Bazar, Rajula',
    business: 'Hardware',
    salary: '75000',
    salaryMode: 'Bank',
    email: 'ramesh@example.com',
    bankAccountNumber: '100020003000',
    bankName: 'SBI',
    accountHolderName: 'Rameshbhai Patel',
    ifsc: 'SBIN0001234',
    bankBranch: 'Rajula',
    checkAvailable: 'Yes',
    itrStatus: 'Yes',
    addressHouseNo: '12',
    addressStreet: 'Station Road',
    villageCity: 'Rajula',
    addressTaluka: 'Rajula',
    addressDistrict: 'Amreli',
    addressState: 'Gujarat',
    addressPinCode: '365560',
    hasPropertyAddress: true,
    propertyAddress: 'Plot 8, Amreli',
    documentChecklist: {
      person_0: {
        files_aadhaar: [{ uri: 'media://app-aadhaar', name: 'ramesh-aadhaar.pdf', source: 'Imported' }],
      },
      person_1: {
        files_aadhaar: [{ uri: 'media://co1-aadhaar', name: 'seeta-aadhaar.pdf', source: 'Imported' }],
      },
      person_2: {
        files_pan: [{ uri: 'media://co2-pan', name: 'co2-pan.pdf', source: 'Imported' }],
      },
    },
  };

  const coApplicants: CoApplicantData[] = [
    {
      name: 'Seetaben Patel',
      relationship: 'Spouse',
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
      workStatus: 'Job',
      businessName: 'City School',
      businessAddress: 'Mahuva',
      business: 'Teacher',
      salary: '40000',
      salaryMode: 'Bank',
      email: 'seeta@example.com',
      bankAccountNumber: '900080007000',
      bankName: 'HDFC',
      accountHolderName: 'Seetaben Patel',
      ifsc: 'HDFC0004321',
      bankBranch: 'Mahuva',
      checkAvailable: 'No',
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
    photoUri: 'media://photo-1',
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

test('swapApplicantWithCoApplicant swaps all personal, identity, bank, address, and checklist data while preserving loan-level fields', () => {
  const original = makeSampleCustomer();
  const swapped = swapApplicantWithCoApplicant(original, 0);

  // Loan-level fields preserved
  assert.equal(swapped.id, 7);
  assert.equal(swapped.loanType, 'Home Loan');
  assert.equal(swapped.loanAmount, '1650000');
  assert.equal(swapped.status, 'Approved');
  assert.equal(swapped.notes, 'Priority case');

  // Promoted Co-applicant -> Applicant
  assert.equal(swapped.name, 'Seetaben Patel');
  assert.equal(swapped.mobile, '9825099887');
  assert.equal(swapped.address, '45, Patel Nagar, Mahuva');

  const swappedDetails = JSON.parse(swapped.applicationDetails) as ApplicationDetails;
  assert.equal(swappedDetails.customerId, 'CUST-99');
  assert.equal(swappedDetails.loanId, 'LOAN-500');
  assert.equal(swappedDetails.totalMembers, '4');
  assert.equal(swappedDetails.propertyAddress, 'Plot 8, Amreli');
  assert.equal(swappedDetails.aadhaarNumber, '4444 5555 6666');
  assert.equal(swappedDetails.panNumber, 'FGHIJ5678K');
  assert.equal(swappedDetails.bankName, 'HDFC');
  assert.equal(swappedDetails.villageCity, 'Mahuva');

  // Demoted Applicant -> Co-applicant 1
  const swappedCoList = JSON.parse(swapped.coApplicantsJson) as CoApplicantData[];
  assert.equal(swappedCoList.length, 1);
  assert.equal(swappedCoList[0].name, 'Rameshbhai Patel');
  assert.equal(swappedCoList[0].mobile, '9876543210');
  assert.equal(swappedCoList[0].address, '12, Station Road, Rajula');
  assert.equal(swappedCoList[0].aadhaarNumber, '1111 2222 3333');
  assert.equal(swappedCoList[0].panNumber, 'ABCDE1234F');
  assert.equal(swappedCoList[0].bankName, 'SBI');
  assert.equal(swappedCoList[0].villageCity, 'Rajula');

  // Document checklist buckets swapped cleanly while leaving person_2 intact
  assert.deepEqual(swappedDetails.documentChecklist?.person_0?.files_aadhaar, [
    { uri: 'media://co1-aadhaar', name: 'seeta-aadhaar.pdf', source: 'Imported' },
  ]);
  assert.deepEqual(swappedDetails.documentChecklist?.person_1?.files_aadhaar, [
    { uri: 'media://app-aadhaar', name: 'ramesh-aadhaar.pdf', source: 'Imported' },
  ]);
  assert.deepEqual(swappedDetails.documentChecklist?.person_2?.files_pan, [
    { uri: 'media://co2-pan', name: 'co2-pan.pdf', source: 'Imported' },
  ]);

  // Double swap round-trips cleanly back to original values
  const roundTripped = swapApplicantWithCoApplicant(swapped, 0);
  assert.equal(roundTripped.name, original.name);
  assert.equal(roundTripped.mobile, original.mobile);
  assert.equal(roundTripped.address, original.address);
  const rtDetails = JSON.parse(roundTripped.applicationDetails) as ApplicationDetails;
  assert.equal(rtDetails.aadhaarNumber, '1111 2222 3333');
  assert.deepEqual(rtDetails.documentChecklist?.person_0?.files_aadhaar, [
    { uri: 'media://app-aadhaar', name: 'ramesh-aadhaar.pdf', source: 'Imported' },
  ]);
});

test('swapApplicantWithCoApplicant inherits applicant address when co-applicant had sameAsApplicant with blank address', () => {
  const base = makeSampleCustomer();
  const coList = JSON.parse(base.coApplicantsJson) as CoApplicantData[];
  coList[0] = {
    ...coList[0],
    sameAsApplicant: true,
    address: '',
    addressHouseNo: '',
    addressStreet: '',
    villageCity: '',
    addressTaluka: '',
    addressDistrict: '',
    addressState: '',
    addressPinCode: '',
  };
  base.coApplicantsJson = JSON.stringify(coList);

  const swapped = swapApplicantWithCoApplicant(base, 0);
  const details = JSON.parse(swapped.applicationDetails) as ApplicationDetails;
  assert.equal(swapped.address, '12, Station Road, Rajula');
  assert.equal(details.villageCity, 'Rajula');
  assert.equal(details.addressPinCode, '365560');
});

test('swapChecklistPersonBuckets safely handles one-sided buckets', () => {
  const swapped = swapChecklistPersonBuckets(
    { person_0: { checked_aadhaar: true } },
    0
  );
  assert.equal(swapped?.person_0, undefined);
  assert.deepEqual(swapped?.person_1, { checked_aadhaar: true });
});
