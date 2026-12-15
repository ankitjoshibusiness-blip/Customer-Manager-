export type CustomerStatus = 'Pending' | 'Approved' | 'Reject';

export interface AddressDraft {
  houseNo: string;
  street: string;
  villageCity: string;
  taluka: string;
  district: string;
  state: string;
  pinCode: string;
}

export interface UploadedDocFile {
  uri: string;
  name: string;
  source: 'Imported' | 'Scanner' | string;
}

export interface ChecklistBucket {
  [key: string]: boolean | string[] | UploadedDocFile[] | undefined;
}

export interface DocumentChecklistData {
  [bucketKey: string]: ChecklistBucket | undefined;
}

export interface ApplicationDetails {
  primaryApplicantIndex?: number;
  customerId?: string;
  loanId?: string;
  salutation?: string;
  gender?: string;
  relationship?: string;
  maritalStatus?: string;
  fatherName?: string;
  motherName?: string;
  spouseName?: string;
  aadhaarNumber?: string;
  panNumber?: string;
  workStatus?: string;
  businessName?: string;
  businessAddress?: string;
  business?: string;
  salary?: string;
  salaryMode?: string;
  email?: string;
  totalMembers?: string;
  bankAccountNumber?: string;
  bankName?: string;
  accountHolderName?: string;
  ifsc?: string;
  bankBranch?: string;
  checkAvailable?: string;
  addressHouseNo?: string;
  addressStreet?: string;
  villageCity?: string;
  addressTaluka?: string;
  addressDistrict?: string;
  addressState?: string;
  addressPinCode?: string;
  hasPropertyAddress?: boolean;
  propertySameAsApplicant?: boolean;
  propertyAddress?: string;
  propertyAddressHouseNo?: string;
  propertyAddressStreet?: string;
  propertyVillageCity?: string;
  propertyAddressTaluka?: string;
  propertyAddressDistrict?: string;
  propertyAddressState?: string;
  propertyAddressPinCode?: string;
  itrStatus?: string;
  approvedLoanAmount?: string;
  approvedAt?: number;
  rejectionReason?: string;
  rejectedAt?: number;
  documentChecklist?: DocumentChecklistData;
  [key: string]: unknown;
}

export interface CoApplicantData {
  salutation?: string;
  name: string;
  gender?: string;
  photoUri?: string;
  relationship: string;
  maritalStatus?: string;
  fatherName?: string;
  motherName?: string;
  spouseName?: string;
  aadhaarNumber?: string;
  panNumber?: string;
  mobile: string;
  address: string;
  addressHouseNo: string;
  addressStreet: string;
  villageCity: string;
  addressTaluka: string;
  addressDistrict: string;
  addressState: string;
  addressPinCode: string;
  sameAsApplicant: boolean;
  workStatus: string;
  businessName?: string;
  businessAddress?: string;
  business: string;
  salary: string;
  salaryMode: string;
  email: string;
  bankAccountNumber: string;
  bankName: string;
  accountHolderName: string;
  ifsc: string;
  bankBranch: string;
  checkAvailable: string;
  itrStatus: string;
}

export interface Customer {
  id: number;
  name: string;
  mobile: string;
  address: string;
  loanType: string;
  loanAmount: string;
  photoUri: string;
  photos: string;
  documents: string;
  videos: string;
  notes: string;
  createdAt: number;
  applicationDetails: string;
  coApplicantsJson: string;
  status: CustomerStatus;
}

export interface StoredBackupInfo {
  id: string;
  fileName: string;
  size: number;
  createdAt: number;
  blob: Blob;
}
