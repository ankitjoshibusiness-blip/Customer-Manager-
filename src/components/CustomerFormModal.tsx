import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Camera,
  CheckCircle2,
  CreditCard,
  FileText,
  Loader2,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  AddressDraft,
  ApplicationDetails,
  CoApplicantData,
  Customer,
  DocumentChecklistData,
  UploadedDocFile,
} from '../types/customer';
import {
  formatAadhaarNumber,
  formatPanNumber,
  isGarbledOcrToken,
  reconcileAddressWithPinOffices,
} from '../utils/idCardExtractor';
import {
  hasCoApplicantContent,
  isMarriedStatus,
  MARITAL_STATUS_OPTIONS,
  normalizeSpouseName,
} from '../utils/customerFormHelpers';
import {
  getOrderedPersonIndices,
  getPersonRoleInfo,
  normalizePrimaryApplicantIndex,
} from '../utils/swapApplicant';
import { getCustomerInitials } from '../utils/customerFilter';
import { resolveMediaUrl, saveMediaBlob } from '../services/db';
import { scanIdentityDetailsFromFiles } from '../services/idDocScanner';
import { ProfilePhotoCropModal } from './ProfilePhotoCropModal';

interface CustomerFormModalProps {
  initial: Customer | null;
  onDismiss: () => void;
  onSave: (customer: Omit<Customer, 'id'> & { id?: number }) => Promise<void>;
}

const RELATIONSHIPS = ['Self', 'Husband', 'Wife', 'Brother', 'Mother', 'Father', 'Cousin', 'Uncle', 'Friend', 'Other'];
const WORK_OPTIONS = ['Salaried', 'Business', 'Self Employed', 'Professional', 'Farmer', 'Retired', 'Not Working', 'Other', 'Working'];
const SALARY_MODES = ['In Account', 'Cash'];
const LOAN_TYPES = [
  'Personal Loan',
  'Home Loan',
  'Business Loan',
  'Vehicle Loan',
  'Car Loan',
  'Bike Loan',
  'Gold Loan',
  'Education Loan',
  'Agriculture Loan',
  'Mortgage Loan',
  'Other',
];

const emptyAddress = (): AddressDraft => ({
  houseNo: '',
  street: '',
  villageCity: '',
  taluka: '',
  district: '',
  state: '',
  pinCode: '',
});

function formatAddressDisplay(a: AddressDraft): string {
  return [a.houseNo, a.street, a.villageCity, a.taluka, a.district, a.state, a.pinCode]
    .filter((v) => v.trim().length > 0)
    .join(', ');
}

function addressFromObj(obj: Record<string, unknown>, legacy = ''): AddressDraft {
  return {
    houseNo: String(obj.addressHouseNo ?? ''),
    street: String(obj.addressStreet ?? '') || legacy,
    villageCity: String(obj.villageCity ?? ''),
    taluka: String(obj.addressTaluka ?? ''),
    district: String(obj.addressDistrict ?? ''),
    state: String(obj.addressState ?? ''),
    pinCode: String(obj.addressPinCode ?? ''),
  };
}

function propertyAddressFromObj(obj: Record<string, unknown>): AddressDraft {
  const houseNo = String(obj.propertyAddressHouseNo ?? '');
  const street = String(obj.propertyAddressStreet ?? '');
  const villageCity = String(obj.propertyVillageCity ?? '');
  const taluka = String(obj.propertyAddressTaluka ?? '');
  const district = String(obj.propertyAddressDistrict ?? '');
  const state = String(obj.propertyAddressState ?? '');
  const pinCode = String(obj.propertyAddressPinCode ?? '');
  const hasStructured = Boolean(houseNo || street || villageCity || taluka || district || state || pinCode);
  return {
    houseNo,
    street: hasStructured ? street : String(obj.propertyAddress ?? ''),
    villageCity,
    taluka,
    district,
    state,
    pinCode,
  };
}

interface CoApplicantDraft {
  name: string;
  photoUri: string;
  relationship: string;
  maritalStatus: string;
  fatherName: string;
  motherName: string;
  spouseName: string;
  aadhaarNumber: string;
  panNumber: string;
  mobile: string;
  address: AddressDraft;
  sameAsApplicant: boolean;
  workStatus: string;
  businessName: string;
  businessAddress: string;
  business: string;
  salary: string;
  salaryMode: string;
  email: string;
  bankAccountNumber: string;
  bankName: string;
  accountHolderName: string;
  ifsc: string;
  branchName: string;
  checkAvailable: string;
  itrStatus: string;
}

const emptyCoApplicant = (): CoApplicantDraft => ({
  name: '',
  photoUri: '',
  relationship: '',
  maritalStatus: '',
  fatherName: '',
  motherName: '',
  spouseName: '',
  aadhaarNumber: '',
  panNumber: '',
  mobile: '',
  address: emptyAddress(),
  sameAsApplicant: false,
  workStatus: 'Not Working',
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
  branchName: '',
  checkAvailable: '',
  itrStatus: 'No',
});

interface AddressFieldsProps {
  title: string;
  value: AddressDraft;
  onChange: (next: AddressDraft) => void;
  autoFilledPinStamp?: number;
}

const AddressFields: React.FC<AddressFieldsProps> = ({
  title,
  value,
  onChange,
  autoFilledPinStamp = 0,
}) => {
  const [pinMsg, setPinMsg] = useState('');
  const [pinLoading, setPinLoading] = useState(false);
  const latestValueRef = useRef<AddressDraft>(value);
  latestValueRef.current = value;
  const lastAutoStampRef = useRef<number>(autoFilledPinStamp);

  useEffect(() => {
    const pin = value.pinCode.trim();
    if (pin.length !== 6 || !/^\d{6}$/.test(pin)) {
      setPinMsg('');
      setPinLoading(false);
      return;
    }
    const preferAuthoritative =
      autoFilledPinStamp > 0 && autoFilledPinStamp !== lastAutoStampRef.current;
    if (preferAuthoritative) {
      lastAutoStampRef.current = autoFilledPinStamp;
    }

    let cancelled = false;
    setPinLoading(true);
    setPinMsg('Finding city and address details…');
    fetch(`https://api.postalpincode.in/pincode/${pin}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (cancelled) return;
        const result = Array.isArray(json) ? json[0] : null;
        const offices =
          result?.Status === 'Success' && Array.isArray(result?.PostOffice)
            ? result.PostOffice
            : [];
        if (offices.length > 0) {
          const reconciled = reconcileAddressWithPinOffices(
            latestValueRef.current,
            offices,
            preferAuthoritative
          );
          onChange(reconciled);
          setPinMsg('Address details filled from PIN code');
        } else {
          setPinMsg('PIN code not found. You can enter details manually.');
        }
      })
      .catch(() => {
        if (!cancelled) setPinMsg('Could not fetch address. Enter details manually.');
      })
      .finally(() => {
        if (!cancelled) setPinLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.pinCode, autoFilledPinStamp]);

  return (
    <div className="space-y-2.5">
      <p className="text-xs font-bold tracking-wider uppercase text-[#0F766E]">{title}</p>
      <div className="grid sm:grid-cols-2 gap-2.5">
        <input
          type="text"
          value={value.houseNo}
          onChange={(e) => onChange({ ...value, houseNo: e.target.value })}
          placeholder="House / Flat No. • મકાન નંબર"
          className="px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
        />
        <input
          type="text"
          value={value.street}
          onChange={(e) => onChange({ ...value, street: e.target.value })}
          placeholder="Street / Area • શેરી / વિસ્તાર"
          className="px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
        />
        <input
          type="text"
          value={value.villageCity}
          onChange={(e) => onChange({ ...value, villageCity: e.target.value })}
          placeholder="Village / City • ગામ / શહેર"
          className="px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
        />
        <input
          type="text"
          value={value.taluka}
          onChange={(e) => onChange({ ...value, taluka: e.target.value })}
          placeholder="Taluka • તાલુકો"
          className="px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
        />
        <input
          type="text"
          value={value.district}
          onChange={(e) => onChange({ ...value, district: e.target.value })}
          placeholder="District • જિલ્લો"
          className="px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
        />
        <input
          type="text"
          value={value.state}
          onChange={(e) => onChange({ ...value, state: e.target.value })}
          placeholder="State • રાજ્ય"
          className="px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
        />
      </div>
      <div>
        <div className="relative">
          <input
            type="text"
            inputMode="numeric"
            maxLength={6}
            value={value.pinCode}
            onChange={(e) =>
              onChange({ ...value, pinCode: e.target.value.replace(/\D/g, '').slice(0, 6) })
            }
            placeholder="PIN Code • પિન કોડ (6 digits)"
            className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm font-mono-nums text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
          />
          {pinLoading && (
            <Loader2 className="w-4 h-4 animate-spin text-[#0F766E] absolute right-3 top-1/2 -translate-y-1/2" />
          )}
        </div>
        {pinMsg && <p className="text-[11px] text-[#667085] mt-1">{pinMsg}</p>}
      </div>
    </div>
  );
};

interface BankFieldsProps {
  accountNumber: string;
  onAccountNumber: (v: string) => void;
  bankName: string;
  onBankName: (v: string) => void;
  holderName: string;
  onHolderName: (v: string) => void;
  ifsc: string;
  onIfsc: (v: string) => void;
  branchName: string;
  onBranchName: (v: string) => void;
  checkAvailable: string;
  onCheckAvailable: (v: string) => void;
}

const BankFields: React.FC<BankFieldsProps> = ({
  accountNumber,
  onAccountNumber,
  bankName,
  onBankName,
  holderName,
  onHolderName,
  ifsc,
  onIfsc,
  branchName,
  onBranchName,
  checkAvailable,
  onCheckAvailable,
}) => {
  const [ifscMsg, setIfscMsg] = useState('');
  const [ifscLoading, setIfscLoading] = useState(false);

  useEffect(() => {
    const code = ifsc.trim().toUpperCase();
    if (code.length !== 11 || !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(code)) {
      setIfscMsg('');
      setIfscLoading(false);
      return;
    }
    let cancelled = false;
    setIfscLoading(true);
    setIfscMsg('Finding bank branch…');
    fetch(`https://ifsc.razorpay.com/${code}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((details) => {
        if (cancelled) return;
        if (details) {
          if (details.BRANCH) onBranchName(details.BRANCH);
          if (details.BANK) onBankName(details.BANK);
          setIfscMsg(details.BRANCH ? 'Branch details found' : 'Branch name not available');
        } else {
          setIfscMsg('Invalid IFSC code');
        }
      })
      .catch(() => {
        if (!cancelled) setIfscMsg('Could not fetch branch. Enter details manually.');
      })
      .finally(() => {
        if (!cancelled) setIfscLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ifsc]);

  return (
    <div className="space-y-2.5 pt-2.5 border-t border-[#E4E7EC]">
      <p className="text-xs font-bold tracking-wider uppercase text-[#0F766E]">BANK ACCOUNT DETAILS</p>
      <div className="grid sm:grid-cols-2 gap-2.5">
        <input
          type="text"
          inputMode="numeric"
          value={accountNumber}
          onChange={(e) => onAccountNumber(e.target.value)}
          placeholder="Bank Account Number"
          className="px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm font-mono-nums text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
        />
        <input
          type="text"
          value={bankName}
          onChange={(e) => onBankName(e.target.value)}
          placeholder="Bank Name"
          className="px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
        />
        <input
          type="text"
          value={holderName}
          onChange={(e) => onHolderName(e.target.value)}
          placeholder="Account Holder Name"
          className="px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
        />
        <div>
          <div className="relative">
            <input
              type="text"
              maxLength={11}
              value={ifsc}
              onChange={(e) =>
                onIfsc(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 11))
              }
              placeholder="IFSC Number"
              className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm font-mono-nums uppercase text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
            />
            {ifscLoading && (
              <Loader2 className="w-4 h-4 animate-spin text-[#0F766E] absolute right-3 top-1/2 -translate-y-1/2" />
            )}
          </div>
          {ifscMsg && <p className="text-[11px] text-[#667085] mt-1">{ifscMsg}</p>}
        </div>
        <input
          type="text"
          value={branchName}
          onChange={(e) => onBranchName(e.target.value)}
          placeholder="Branch Name • શાખાનું નામ"
          className="px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
        />
        <select
          value={checkAvailable}
          onChange={(e) => onCheckAvailable(e.target.value)}
          className="px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
        >
          <option value="">Cheque Available?</option>
          <option value="Yes">Yes</option>
          <option value="No">No</option>
        </select>
      </div>
    </div>
  );
};

export const CustomerFormModal: React.FC<CustomerFormModalProps> = ({
  initial,
  onDismiss,
  onSave,
}) => {
  const saved: ApplicationDetails = (() => {
    try {
      return JSON.parse(initial?.applicationDetails || '{}');
    } catch {
      return {};
    }
  })();

  const initialCoCount = (() => {
    try {
      const arr = JSON.parse(initial?.coApplicantsJson || '[]');
      return Array.isArray(arr) && arr.length > 0 ? arr.length : 1;
    } catch {
      return 1;
    }
  })();

  const [selectedTab, setSelectedTab] = useState<number>(() =>
    normalizePrimaryApplicantIndex(saved.primaryApplicantIndex, initialCoCount)
  );
  const [photoUri, setPhotoUri] = useState(initial?.photoUri ?? '');
  const [name, setName] = useState(initial?.name ?? '');
  const [relationship, setRelationship] = useState(saved.relationship ?? '');
  const [maritalStatus, setMaritalStatus] = useState(saved.maritalStatus ?? '');
  const [fatherName, setFatherName] = useState(saved.fatherName ?? '');
  const [motherName, setMotherName] = useState(saved.motherName ?? '');
  const [spouseName, setSpouseName] = useState(
    normalizeSpouseName(saved.maritalStatus, saved.spouseName)
  );
  const [aadhaarNumber, setAadhaarNumber] = useState(saved.aadhaarNumber ?? '');
  const [panNumber, setPanNumber] = useState(saved.panNumber ?? '');
  const [mobile, setMobile] = useState(initial?.mobile ?? '');
  const [applicantAddress, setApplicantAddress] = useState<AddressDraft>(() =>
    addressFromObj(saved, initial?.address ?? '')
  );
  const applicantAddressRef = useRef<AddressDraft>(applicantAddress);
  applicantAddressRef.current = applicantAddress;
  const initialPropertyAddress = propertyAddressFromObj(saved);
  const [hasPropertyAddress, setHasPropertyAddress] = useState<boolean>(() =>
    Boolean(saved.hasPropertyAddress || saved.propertyAddress || formatAddressDisplay(initialPropertyAddress))
  );
  const [propertySameAsApplicant, setPropertySameAsApplicant] = useState<boolean>(() =>
    Boolean(saved.propertySameAsApplicant)
  );
  const [propertyAddress, setPropertyAddress] = useState<AddressDraft>(initialPropertyAddress);
  const [workStatus, setWorkStatus] = useState(saved.workStatus ?? 'Not Working');
  const [businessName, setBusinessName] = useState(saved.businessName ?? '');
  const [businessAddress, setBusinessAddress] = useState(saved.businessAddress ?? '');
  const [business, setBusiness] = useState(saved.business ?? '');
  const [salary, setSalary] = useState(saved.salary ?? '');
  const [salaryMode, setSalaryMode] = useState(saved.salaryMode ?? '');
  const [email, setEmail] = useState(saved.email ?? '');
  const [bankAccountNumber, setBankAccountNumber] = useState(saved.bankAccountNumber ?? '');
  const [bankName, setBankName] = useState(saved.bankName ?? '');
  const [accountHolderName, setAccountHolderName] = useState(saved.accountHolderName ?? '');
  const [ifsc, setIfsc] = useState(saved.ifsc ?? '');
  const [bankBranch, setBankBranch] = useState(saved.bankBranch ?? '');
  const [checkAvailable, setCheckAvailable] = useState(saved.checkAvailable ?? '');
  const [totalMembers, setTotalMembers] = useState(saved.totalMembers ?? '');
  const [itrStatus, setItrStatus] = useState(
    saved.itrStatus === 'Yes' || saved.itrStatus === 'Filed' ? 'Yes' : 'No'
  );
  const [loanType, setLoanType] = useState(initial?.loanType ?? '');
  const [loanAmount, setLoanAmount] = useState(initial?.loanAmount ?? '');
  const [customerId, setCustomerId] = useState(saved.customerId ?? '');
  const [loanId, setLoanId] = useState(saved.loanId ?? '');

  const initialCoApplicants: CoApplicantDraft[] = (() => {
    try {
      const arr = JSON.parse(initial?.coApplicantsJson || '[]');
      if (Array.isArray(arr) && arr.length > 0) {
        return arr.map((p: Record<string, unknown>) => {
          const coMaritalStatus = String(p.maritalStatus ?? '');
          return {
            name: String(p.name ?? ''),
            photoUri: String(p.photoUri ?? ''),
            relationship: String(p.relationship ?? ''),
            maritalStatus: coMaritalStatus,
            fatherName: String(p.fatherName ?? ''),
            motherName: String(p.motherName ?? ''),
            spouseName: normalizeSpouseName(coMaritalStatus, String(p.spouseName ?? '')),
            aadhaarNumber: String(p.aadhaarNumber ?? ''),
            panNumber: String(p.panNumber ?? ''),
            mobile: String(p.mobile ?? ''),
            address: addressFromObj(p, String(p.address ?? '')),
            sameAsApplicant: Boolean(p.sameAsApplicant),
            workStatus: String(p.workStatus ?? 'Not Working'),
            businessName: String(p.businessName ?? ''),
            businessAddress: String(p.businessAddress ?? ''),
            business: String(p.business ?? ''),
            salary: String(p.salary ?? ''),
            salaryMode: String(p.salaryMode ?? ''),
            email: String(p.email ?? ''),
            bankAccountNumber: String(p.bankAccountNumber ?? ''),
            bankName: String(p.bankName ?? ''),
            accountHolderName: String(p.accountHolderName ?? ''),
            ifsc: String(p.ifsc ?? ''),
            branchName: String(p.bankBranch ?? ''),
            checkAvailable: String(p.checkAvailable ?? ''),
            itrStatus: p.itrStatus === 'Yes' || p.itrStatus === 'Filed' ? 'Yes' : 'No',
          };
        });
      }
    } catch {
      // ignore
    }
    return [emptyCoApplicant()];
  })();

  const [coApplicants, setCoApplicants] = useState<CoApplicantDraft[]>(initialCoApplicants);
  const [primaryApplicantIndex, setPrimaryApplicantIndex] = useState<number>(() =>
    normalizePrimaryApplicantIndex(saved.primaryApplicantIndex, initialCoApplicants.length)
  );
  const [checklistDraft, setChecklistDraft] = useState<DocumentChecklistData>(
    () => saved.documentChecklist ?? {}
  );
  const [idUploadBusy, setIdUploadBusy] = useState<'aadhaar' | 'pan' | null>(null);
  const [idUploadStatus, setIdUploadStatus] = useState<{
    kind: 'success' | 'info' | 'error';
    message: string;
  } | null>(null);
  const aadhaarInputRef = useRef<HTMLInputElement>(null);
  const panInputRef = useRef<HTMLInputElement>(null);
  const [applicantAutoPinStamp, setApplicantAutoPinStamp] = useState(0);
  const [coAutoPinStamps, setCoAutoPinStamps] = useState<Record<number, number>>({});
  const [swapNotice, setSwapNotice] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [photoCropSlot, setPhotoCropSlot] = useState<number | null>(null);
  const [resolvedPhotoUrls, setResolvedPhotoUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    const uris = [photoUri, ...coApplicants.map((p) => p.photoUri)].filter(Boolean);
    let cancelled = false;
    if (uris.length === 0) {
      setResolvedPhotoUrls({});
      return;
    }
    Promise.all(
      uris.map(async (uri) => {
        const res = await resolveMediaUrl(uri);
        return res ? ([uri, res.url] as const) : null;
      })
    ).then((entries) => {
      if (cancelled) return;
      const map: Record<string, string> = {};
      entries.forEach((entry) => {
        if (entry) map[entry[0]] = entry[1];
      });
      setResolvedPhotoUrls(map);
    });
    return () => {
      cancelled = true;
    };
  }, [photoUri, coApplicants]);

  useEffect(() => {
    const handleAndroidBack = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (photoCropSlot !== null) setPhotoCropSlot(null);
      else if (selectedTab > 0) setSelectedTab((tab) => tab - 1);
      else onDismiss();
    };
    window.addEventListener('androidback', handleAndroidBack, true);
    return () => window.removeEventListener('androidback', handleAndroidBack, true);
  }, [photoCropSlot, selectedTab, onDismiss]);

  const isEmailValid = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

  const handleSave = async () => {
    const filledCoWithSlot = coApplicants
      .map((p, idx) => ({ p, slotIdx: idx + 1 }))
      .filter(({ p, slotIdx }) => {
        const bucket = checklistDraft[`person_${slotIdx}`];
        const hasBucketDocs = Boolean(
          bucket &&
            Object.entries(bucket).some(
              ([k, v]) => k.startsWith('files_') && Array.isArray(v) && v.length > 0
            )
        );
        return (
          Boolean(p.photoUri.trim()) ||
          Boolean(p.aadhaarNumber.trim()) ||
          Boolean(p.panNumber.trim()) ||
          hasBucketDocs ||
          hasCoApplicantContent({
            name: p.name,
            mobile: p.mobile,
            formattedAddress: formatAddressDisplay(p.address),
            email: p.email,
            fatherName: p.fatherName,
            motherName: p.motherName,
            spouseName: normalizeSpouseName(p.maritalStatus, p.spouseName),
            businessName: p.businessName,
            businessAddress: p.businessAddress,
          })
        );
      });
    const filledCo = filledCoWithSlot.map((item) => item.p);

    if (!name.trim()) {
      setSelectedTab(0);
      setError('Name is required');
      return;
    }
    if (mobile.length !== 10) {
      setSelectedTab(0);
      setError('Mobile number must be exactly 10 digits');
      return;
    }
    if (filledCo.some((p) => p.mobile.length > 0 && p.mobile.length !== 10)) {
      setError('Each co-applicant mobile number must be exactly 10 digits');
      return;
    }
    if (email.trim() && !isEmailValid(email)) {
      setSelectedTab(0);
      setError('Enter a valid email address');
      return;
    }
    if (filledCo.some((p) => p.email.trim() && !isEmailValid(p.email))) {
      setError('Enter a valid co-applicant email address');
      return;
    }

    let persistedPrimaryIdx = 0;
    if (primaryApplicantIndex > 0) {
      const survivingIdx = filledCoWithSlot.findIndex(
        (item) => item.slotIdx === primaryApplicantIndex
      );
      persistedPrimaryIdx = survivingIdx >= 0 ? survivingIdx + 1 : 0;
    }

    const formattedPropertyAddress = hasPropertyAddress ? formatAddressDisplay(propertyAddress) : '';

    const detailsObj: ApplicationDetails = {
      ...saved,
      primaryApplicantIndex: persistedPrimaryIdx,
      customerId: customerId.trim(),
      loanId: loanId.trim(),
      relationship,
      maritalStatus,
      fatherName: fatherName.trim(),
      motherName: motherName.trim(),
      spouseName: normalizeSpouseName(maritalStatus, spouseName),
      aadhaarNumber: formatAadhaarNumber(aadhaarNumber),
      panNumber: formatPanNumber(panNumber),
      workStatus,
      businessName: businessName.trim(),
      businessAddress: businessAddress.trim(),
      business,
      salary,
      salaryMode,
      email: email.trim(),
      totalMembers,
      bankAccountNumber,
      bankName,
      accountHolderName,
      ifsc,
      bankBranch,
      checkAvailable,
      addressHouseNo: applicantAddress.houseNo,
      addressStreet: applicantAddress.street,
      villageCity: applicantAddress.villageCity,
      addressTaluka: applicantAddress.taluka,
      addressDistrict: applicantAddress.district,
      addressState: applicantAddress.state,
      addressPinCode: applicantAddress.pinCode,
      hasPropertyAddress,
      propertySameAsApplicant: hasPropertyAddress ? propertySameAsApplicant : false,
      propertyAddress: formattedPropertyAddress,
      propertyAddressHouseNo: hasPropertyAddress ? propertyAddress.houseNo : '',
      propertyAddressStreet: hasPropertyAddress ? propertyAddress.street : '',
      propertyVillageCity: hasPropertyAddress ? propertyAddress.villageCity : '',
      propertyAddressTaluka: hasPropertyAddress ? propertyAddress.taluka : '',
      propertyAddressDistrict: hasPropertyAddress ? propertyAddress.district : '',
      propertyAddressState: hasPropertyAddress ? propertyAddress.state : '',
      propertyAddressPinCode: hasPropertyAddress ? propertyAddress.pinCode : '',
      itrStatus,
      documentChecklist: checklistDraft,
    };

    const coList: CoApplicantData[] = filledCo.map((p) => ({
      name: p.name,
      photoUri: p.photoUri,
      relationship: p.relationship,
      maritalStatus: p.maritalStatus,
      fatherName: p.fatherName.trim(),
      motherName: p.motherName.trim(),
      spouseName: normalizeSpouseName(p.maritalStatus, p.spouseName),
      aadhaarNumber: formatAadhaarNumber(p.aadhaarNumber),
      panNumber: formatPanNumber(p.panNumber),
      mobile: p.mobile,
      address: formatAddressDisplay(p.address),
      addressHouseNo: p.address.houseNo,
      addressStreet: p.address.street,
      villageCity: p.address.villageCity,
      addressTaluka: p.address.taluka,
      addressDistrict: p.address.district,
      addressState: p.address.state,
      addressPinCode: p.address.pinCode,
      sameAsApplicant: p.sameAsApplicant,
      workStatus: p.workStatus,
      businessName: p.businessName.trim(),
      businessAddress: p.businessAddress.trim(),
      business: p.business,
      salary: p.salary,
      salaryMode: p.salaryMode,
      email: p.email.trim(),
      bankAccountNumber: p.bankAccountNumber,
      bankName: p.bankName,
      accountHolderName: p.accountHolderName,
      ifsc: p.ifsc,
      bankBranch: p.branchName,
      checkAvailable: p.checkAvailable,
      itrStatus: p.itrStatus,
    }));

    setSaving(true);
    try {
      await onSave({
        id: initial?.id,
        name: name.trim(),
        mobile,
        address: formatAddressDisplay(applicantAddress),
        loanType: loanType.trim(),
        loanAmount: loanAmount.trim(),
        photoUri,
        photos: initial?.photos ?? '',
        documents: initial?.documents ?? '',
        videos: initial?.videos ?? '',
        notes: initial?.notes ?? '',
        createdAt: initial?.createdAt ?? Date.now(),
        applicationDetails: JSON.stringify(detailsObj),
        coApplicantsJson: JSON.stringify(coList),
        status: initial?.status ?? 'Pending',
      });
    } finally {
      setSaving(false);
    }
  };

  const updateCo = (idx: number, patch: Partial<CoApplicantDraft>) => {
    setCoApplicants((prev) => prev.map((item, i) => (i === idx ? { ...item, ...patch } : item)));
  };

  const orderedTabs = getOrderedPersonIndices(coApplicants.length, primaryApplicantIndex);
  const nonPrimaryTabs = orderedTabs.filter((slot) => slot !== primaryApplicantIndex);

  const getTabPersonName = (slotIdx: number): string => {
    if (slotIdx === 0) return name.trim();
    return coApplicants[slotIdx - 1]?.name.trim() || '';
  };

  const handleSetApplicantTag = (targetSlotIdx: number) => {
    if (targetSlotIdx === primaryApplicantIndex) return;
    const role = getPersonRoleInfo(targetSlotIdx, primaryApplicantIndex);
    setPrimaryApplicantIndex(targetSlotIdx);
    setError('');
    setSwapNotice(
      role.coNumber
        ? `Swapped Applicant tag with Co-applicant ${role.coNumber}. Click Save to apply.`
        : 'Swapped Applicant and Co-applicant tags. Click Save to apply.'
    );
  };

  const handleAddCoApplicant = () => {
    if (coApplicants.length < 10) {
      setCoApplicants((prev) => [...prev, emptyCoApplicant()]);
      setSelectedTab(coApplicants.length + 1);
      setError('');
    } else {
      setError('Maximum 10 co-applicants can be added');
    }
  };

  const getUploadedCountForSlot = (slotIdx: number, docTitle: 'Aadhaar Card' | 'PAN Card'): number => {
    const bucket = checklistDraft[`person_${slotIdx}`];
    const files = bucket?.[`files_${docTitle}`];
    return Array.isArray(files) ? files.length : 0;
  };

  const handleIdDocumentUpload = async (
    docType: 'aadhaar' | 'pan',
    fileList: FileList | null
  ) => {
    const files = fileList ? Array.from(fileList) : [];
    if (files.length === 0) return;

    const targetSlot = selectedTab;
    const docTitle: 'Aadhaar Card' | 'PAN Card' = docType === 'aadhaar' ? 'Aadhaar Card' : 'PAN Card';
    const filesKey = `files_${docTitle}`;
    const bucketKey = `person_${targetSlot}`;

    setIdUploadBusy(docType);
    setIdUploadStatus(null);
    setError('');

    try {
      // 1. Save uploaded file(s) into IndexedDB and attach to this person's Documents checklist
      const savedEntries: UploadedDocFile[] = [];
      for (const file of files) {
        const uri = await saveMediaBlob(
          file,
          file.name || `${docType}_${Date.now()}`,
          file.type || 'application/octet-stream'
        );
        savedEntries.push({
          uri,
          name: file.name || `${docTitle}`,
          source: 'Imported',
        });
      }

      setChecklistDraft((prev) => {
        const existingBucket = prev[bucketKey] ?? {};
        const existingFiles = Array.isArray(existingBucket[filesKey])
          ? (existingBucket[filesKey] as UploadedDocFile[])
          : [];
        return {
          ...prev,
          [bucketKey]: {
            ...existingBucket,
            [docTitle]: true,
            [filesKey]: [...existingFiles, ...savedEntries],
          },
        };
      });

      // 2. Scan and extract details to auto-fill active person's fields
      const scanned = await scanIdentityDetailsFromFiles(files, docType);
      const updatedFields: string[] = [];

      if (docType === 'aadhaar' && scanned.aadhaar) {
        const d = scanned.aadhaar;
        if (targetSlot === 0) {
          if (d.name) {
            setName(d.name);
            updatedFields.push('Name');
          }
          if (d.fatherName) {
            setFatherName(d.fatherName);
            updatedFields.push("Father's Name");
          }
          if (d.spouseName) {
            setSpouseName(d.spouseName);
            setMaritalStatus((prev) => (prev ? prev : 'Married'));
            updatedFields.push("Spouse's Name");
          }
          if (d.aadhaarNumber) {
            setAadhaarNumber(formatAadhaarNumber(d.aadhaarNumber));
            updatedFields.push('Aadhaar No.');
          }
          if (d.mobile && !mobile.trim()) {
            setMobile(d.mobile);
            updatedFields.push('Mobile');
          }
          if (d.address) {
            const parsedAddr = d.address;
            const prevAddr = applicantAddressRef.current;
            const keepClean = (val: string) => (val.trim() && !isGarbledOcrToken(val) ? val : '');
            const nextAddress: AddressDraft = {
              houseNo: parsedAddr.houseNo || keepClean(prevAddr.houseNo),
              street: parsedAddr.street || keepClean(prevAddr.street),
              villageCity: parsedAddr.villageCity || keepClean(prevAddr.villageCity),
              taluka: parsedAddr.taluka || keepClean(prevAddr.taluka),
              district: parsedAddr.district || keepClean(prevAddr.district),
              state: parsedAddr.state || keepClean(prevAddr.state),
              pinCode: parsedAddr.pinCode || prevAddr.pinCode,
            };
            applicantAddressRef.current = nextAddress;
            setApplicantAddress(nextAddress);
            setApplicantAutoPinStamp((s) => s + 1);
            if (propertySameAsApplicant) {
              setPropertyAddress(nextAddress);
            }
            setCoApplicants((prevCo) =>
              prevCo.map((co) => (co.sameAsApplicant ? { ...co, address: nextAddress } : co))
            );
            const hasLocality = Boolean(
              parsedAddr.houseNo ||
                parsedAddr.street ||
                parsedAddr.villageCity ||
                parsedAddr.taluka ||
                parsedAddr.district ||
                parsedAddr.state
            );
            if (hasLocality) updatedFields.push('Address');
            if (parsedAddr.pinCode) updatedFields.push('PIN Code');
          }
        } else {
          const coIdx = targetSlot - 1;
          const keepClean = (val: string) => (val.trim() && !isGarbledOcrToken(val) ? val : '');
          setCoApplicants((prevCo) =>
            prevCo.map((currentCo, idx) => {
              if (idx !== coIdx) return currentCo;
              const next: CoApplicantDraft = { ...currentCo };
              if (d.name) next.name = d.name;
              if (d.fatherName) next.fatherName = d.fatherName;
              if (d.spouseName) {
                next.spouseName = d.spouseName;
                if (!currentCo.maritalStatus) next.maritalStatus = 'Married';
              }
              if (d.aadhaarNumber) next.aadhaarNumber = formatAadhaarNumber(d.aadhaarNumber);
              if (d.mobile && !currentCo.mobile.trim()) next.mobile = d.mobile;
              if (d.address) {
                const parsedAddr = d.address;
                next.sameAsApplicant = false;
                next.address = {
                  houseNo: parsedAddr.houseNo || keepClean(currentCo.address.houseNo),
                  street: parsedAddr.street || keepClean(currentCo.address.street),
                  villageCity: parsedAddr.villageCity || keepClean(currentCo.address.villageCity),
                  taluka: parsedAddr.taluka || keepClean(currentCo.address.taluka),
                  district: parsedAddr.district || keepClean(currentCo.address.district),
                  state: parsedAddr.state || keepClean(currentCo.address.state),
                  pinCode: parsedAddr.pinCode || currentCo.address.pinCode,
                };
              }
              return next;
            })
          );
          if (d.address) {
            setCoAutoPinStamps((prev) => ({ ...prev, [coIdx]: (prev[coIdx] || 0) + 1 }));
          }
          if (d.name) updatedFields.push('Name');
          if (d.fatherName) updatedFields.push("Father's Name");
          if (d.spouseName) updatedFields.push("Spouse's Name");
          if (d.aadhaarNumber) updatedFields.push('Aadhaar No.');
          if (d.mobile && !coApplicants[coIdx]?.mobile.trim()) updatedFields.push('Mobile');
          if (d.address) {
            const hasLocality = Boolean(
              d.address.houseNo ||
                d.address.street ||
                d.address.villageCity ||
                d.address.taluka ||
                d.address.district ||
                d.address.state
            );
            if (hasLocality) updatedFields.push('Address');
            if (d.address.pinCode) updatedFields.push('PIN Code');
          }
        }
      } else if (docType === 'pan' && scanned.pan) {
        const d = scanned.pan;
        if (targetSlot === 0) {
          if (d.panNumber) {
            setPanNumber(formatPanNumber(d.panNumber));
            updatedFields.push('PAN No.');
          }
          if (d.name && !name.trim()) {
            setName(d.name);
            updatedFields.push('Name');
          }
          if (d.fatherName && !fatherName.trim()) {
            setFatherName(d.fatherName);
            updatedFields.push("Father's Name");
          }
        } else {
          const coIdx = targetSlot - 1;
          const currentCo = coApplicants[coIdx];
          if (currentCo) {
            const patch: Partial<CoApplicantDraft> = {};
            if (d.panNumber) {
              patch.panNumber = formatPanNumber(d.panNumber);
              updatedFields.push('PAN No.');
            }
            if (d.name && !currentCo.name.trim()) {
              patch.name = d.name;
              updatedFields.push('Name');
            }
            if (d.fatherName && !currentCo.fatherName.trim()) {
              patch.fatherName = d.fatherName;
              updatedFields.push("Father's Name");
            }
            if (Object.keys(patch).length > 0) {
              updateCo(coIdx, patch);
            }
          }
        }
      }

      if (updatedFields.length > 0) {
        const missingAddressHint =
          docType === 'aadhaar' &&
          !updatedFields.includes('Address') &&
          !updatedFields.includes('PIN Code')
            ? ' (Upload back side too to auto-fill Address)'
            : '';
        setIdUploadStatus({
          kind: 'success',
          message: `Fetched from ${docTitle}: ${updatedFields.join(', ')}${missingAddressHint}`,
        });
      } else {
        setIdUploadStatus({
          kind: 'info',
          message: `${docTitle} saved to Documents. Could not read text clearly—please verify or enter details manually.`,
        });
      }
    } catch {
      setIdUploadStatus({
        kind: 'error',
        message: `Could not process ${docTitle}. Please try a clearer image or PDF.`,
      });
    } finally {
      setIdUploadBusy(null);
    }
  };

  const loanOptions = loanType && !LOAN_TYPES.includes(loanType) ? [loanType, ...LOAN_TYPES] : LOAN_TYPES;
  const activeSlotRole = getPersonRoleInfo(selectedTab, primaryApplicantIndex);
  const aadhaarUploadedCount = getUploadedCountForSlot(selectedTab, 'Aadhaar Card');
  const panUploadedCount = getUploadedCountForSlot(selectedTab, 'PAN Card');

  return (
    <div data-customer-form-modal="true" className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="bg-[#F7F8FA] rounded-2xl border border-[#E4E7EC] w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-[#E4E7EC] flex items-start justify-between gap-4 bg-white">
          <div className="min-w-0">
            <h2 className="text-lg font-bold tracking-tight text-[#0F172A]">
              {initial ? 'Edit customer' : 'Add customer'}
            </h2>
            <p className="text-xs text-[#667085]">
              Manage applicant and co-applicant profiles separately
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-testid="form-add-coapplicant-icon-btn"
              onClick={handleAddCoApplicant}
              className="p-2 rounded-xl bg-[#F0FDFA] text-[#0F766E] border border-[#99F6E4] hover:bg-[#CCFBF1] transition-colors"
              aria-label="Add Co-applicant"
              title="Add Co-applicant"
            >
              <UserPlus className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onDismiss}
              className="p-1.5 rounded-lg text-[#667085] hover:bg-[#F2F4F7] hover:text-[#0F172A]"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Person Tabs */}
        <div className="px-6 pt-3 pb-2.5 bg-white border-b border-[#E4E7EC] flex items-center gap-2 overflow-x-auto">
          {orderedTabs.map((slotIdx) => {
            const role = getPersonRoleInfo(slotIdx, primaryApplicantIndex);
            return (
              <button
                key={slotIdx}
                type="button"
                data-testid={role.isPrimary ? 'form-tab-applicant' : `form-tab-co-${role.coNumber}`}
                onClick={() => {
                  setSelectedTab(slotIdx);
                  setIdUploadStatus(null);
                }}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  selectedTab === slotIdx
                    ? 'bg-[#EDE5FF] text-[#553C8B] border border-[#CDBBFA]'
                    : 'bg-[#F2F4F7] text-[#475467] hover:text-[#0F172A]'
                }`}
              >
                {role.isPrimary ? 'Applicant' : `Co-applicant ${role.coNumber}`}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          {/* Quick Aadhaar & PAN Upload with Auto-Fill */}
          <div
            data-testid="form-id-upload-bar"
            className="p-3 rounded-xl bg-white border border-[#E4E7EC] shadow-xs space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <Upload className="w-3.5 h-3.5 text-[#0F766E] shrink-0" />
                <p className="text-xs font-bold text-[#0F172A] truncate">
                  Quick ID Upload & Auto-Fill
                </p>
              </div>
              <span className="text-[11px] font-semibold text-[#667085] shrink-0">
                {activeSlotRole.isPrimary ? 'Applicant' : `Co-applicant ${activeSlotRole.coNumber}`}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <input
                ref={aadhaarInputRef}
                type="file"
                accept="image/*,application/pdf"
                multiple
                data-testid="form-upload-aadhaar-input"
                className="hidden"
                onChange={(e) => {
                  const files = e.target.files;
                  void handleIdDocumentUpload('aadhaar', files).finally(() => {
                    e.target.value = '';
                  });
                }}
              />
              <button
                type="button"
                data-testid="form-upload-aadhaar-btn"
                disabled={idUploadBusy !== null}
                onClick={() => aadhaarInputRef.current?.click()}
                className="flex items-center gap-2 px-2.5 py-2.5 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] hover:bg-[#F0FDFA] hover:border-[#0F766E]/50 text-left transition-colors disabled:opacity-60"
              >
                <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-[#E6F4F1] text-[#0F766E] flex items-center justify-center shrink-0">
                  {idUploadBusy === 'aadhaar' ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : aadhaarUploadedCount > 0 ? (
                    <CheckCircle2 className="w-4 h-4" />
                  ) : (
                    <CreditCard className="w-4 h-4" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-[12px] font-bold text-[#0F172A] leading-tight whitespace-nowrap">
                    Aadhaar Card
                  </p>
                  <p className="text-[11px] text-[#667085] leading-tight mt-0.5 truncate">
                    {idUploadBusy === 'aadhaar'
                      ? 'Fetching…'
                      : aadhaarUploadedCount > 0
                        ? `Uploaded (${aadhaarUploadedCount})`
                        : 'Auto-fill'}
                  </p>
                </div>
              </button>

              <input
                ref={panInputRef}
                type="file"
                accept="image/*,application/pdf"
                data-testid="form-upload-pan-input"
                className="hidden"
                onChange={(e) => {
                  const files = e.target.files;
                  void handleIdDocumentUpload('pan', files).finally(() => {
                    e.target.value = '';
                  });
                }}
              />
              <button
                type="button"
                data-testid="form-upload-pan-btn"
                disabled={idUploadBusy !== null}
                onClick={() => panInputRef.current?.click()}
                className="flex items-center gap-2 px-2.5 py-2.5 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] hover:bg-[#F5F3FF] hover:border-[#6D28D9]/40 text-left transition-colors disabled:opacity-60"
              >
                <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-[#EDE9FE] text-[#5B21B6] flex items-center justify-center shrink-0">
                  {idUploadBusy === 'pan' ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : panUploadedCount > 0 ? (
                    <CheckCircle2 className="w-4 h-4" />
                  ) : (
                    <FileText className="w-4 h-4" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-[12px] font-bold text-[#0F172A] leading-tight whitespace-nowrap">
                    PAN Card
                  </p>
                  <p className="text-[11px] text-[#667085] leading-tight mt-0.5 truncate">
                    {idUploadBusy === 'pan'
                      ? 'Fetching…'
                      : panUploadedCount > 0
                        ? `Uploaded (${panUploadedCount})`
                        : 'Auto-fill'}
                  </p>
                </div>
              </button>
            </div>

            {idUploadStatus && (
              <div
                data-testid="form-id-upload-status"
                className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs font-medium ${
                  idUploadStatus.kind === 'success'
                    ? 'bg-[#F0FDFA] border border-[#99F6E4] text-[#115E59]'
                    : idUploadStatus.kind === 'error'
                      ? 'bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C]'
                      : 'bg-[#F8FAFC] border border-[#E2E8F0] text-[#475467]'
                }`}
              >
                <span>{idUploadStatus.message}</span>
                <button
                  type="button"
                  onClick={() => setIdUploadStatus(null)}
                  className="p-0.5 opacity-75 hover:opacity-100 shrink-0"
                  aria-label="Dismiss status"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {swapNotice && (
            <div
              data-testid="form-swap-notice"
              className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[#F0FDFA] border border-[#99F6E4] text-xs font-medium text-[#115E59]"
            >
              <span>{swapNotice}</span>
              <button
                type="button"
                onClick={() => setSwapNotice('')}
                className="text-[#0F766E] hover:text-[#115E59] p-0.5"
                aria-label="Dismiss notice"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {selectedTab === 0 ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p
                  data-testid="form-section-role-heading"
                  className="text-xs font-bold tracking-wider uppercase text-[#0F766E]"
                >
                  {activeSlotRole.isPrimary
                    ? 'APPLICANT DETAILS'
                    : `CO-APPLICANT ${activeSlotRole.coNumber} DETAILS`}
                </p>
                {activeSlotRole.isPrimary ? (
                  nonPrimaryTabs.length > 0 &&
                  (nonPrimaryTabs.length === 1 ? (
                    <button
                      type="button"
                      data-testid="form-swap-with-co-btn"
                      onClick={() => handleSetApplicantTag(nonPrimaryTabs[0])}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#0F766E]/25 bg-[#F0FDFA] hover:bg-[#CCFBF1]/70 text-xs font-semibold text-[#0F766E] transition-colors"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                      Swap with Co-applicant 1
                    </button>
                  ) : (
                    <div className="inline-flex items-center gap-1.5">
                      <ArrowLeftRight className="w-3.5 h-3.5 text-[#0F766E]" />
                      <select
                        aria-label="Swap Applicant tag with Co-applicant"
                        defaultValue=""
                        onChange={(e) => {
                          if (e.target.value !== '') {
                            handleSetApplicantTag(Number(e.target.value));
                            e.target.value = '';
                          }
                        }}
                        className="px-2.5 py-1.5 rounded-lg border border-[#0F766E]/25 bg-[#F0FDFA] text-xs font-semibold text-[#0F766E] focus:outline-none cursor-pointer"
                      >
                        <option value="">Swap with Co-applicant…</option>
                        {nonPrimaryTabs.map((slotIdx) => {
                          const role = getPersonRoleInfo(slotIdx, primaryApplicantIndex);
                          const personLabel = getTabPersonName(slotIdx);
                          return (
                            <option key={slotIdx} value={slotIdx}>
                              Co-applicant {role.coNumber}{personLabel ? `: ${personLabel}` : ''}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                  ))
                ) : (
                  <button
                    type="button"
                    data-testid="form-make-applicant-btn"
                    onClick={() => handleSetApplicantTag(0)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold transition-colors"
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" />
                    Make Applicant
                  </button>
                )}
              </div>

              {/* Profile Photo Card for Slot 0 */}
              <div
                data-testid="form-person-photo-card"
                data-photo-uri={photoUri}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-white border border-[#E4E7EC]"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => setPhotoCropSlot(0)}
                    aria-label={photoUri ? 'Change photo' : 'Add photo'}
                    className="w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-[#334155] text-white overflow-hidden flex items-center justify-center shrink-0 hover:ring-2 hover:ring-[#0F766E] transition-all text-sm font-bold relative group"
                  >
                    {photoUri && resolvedPhotoUrls[photoUri] ? (
                      <img
                        src={resolvedPhotoUrls[photoUri]}
                        alt={name || 'Profile photo'}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span>{getCustomerInitials(name || (activeSlotRole.isPrimary ? 'Applicant' : 'Co-applicant'))}</span>
                    )}
                    <span className="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                      <Camera className="w-4 h-4 text-white" />
                    </span>
                  </button>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#0F172A]">
                      {activeSlotRole.isPrimary
                        ? 'Applicant Photo'
                        : `Co-applicant ${activeSlotRole.coNumber} Photo`}
                    </p>
                    <p className="text-[11px] text-[#667085] mt-0.5 leading-snug">
                      {activeSlotRole.isPrimary
                        ? 'Shown on profile and dashboard'
                        : 'Shown automatically when set as Applicant'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0 sm:pl-2">
                  <button
                    type="button"
                    data-testid="form-edit-photo-btn"
                    onClick={() => setPhotoCropSlot(0)}
                    className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D0D5DD] bg-[#F8FAFC] hover:bg-[#F0FDFA] hover:border-[#0F766E]/40 text-xs font-semibold text-[#0F172A] transition-colors"
                  >
                    <Camera className="w-3.5 h-3.5 text-[#0F766E]" />
                    <span>{photoUri ? 'Change Photo' : 'Add Photo'}</span>
                  </button>
                  {photoUri && (
                    <button
                      type="button"
                      data-testid="form-remove-photo-btn"
                      onClick={() => setPhotoUri('')}
                      aria-label="Remove photo"
                      className="p-1.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#B91C1C] transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#475467] mb-1">
                    {activeSlotRole.isPrimary ? 'Applicant Name *' : 'Co-applicant Name *'}
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      setError('');
                    }}
                    placeholder="Full name"
                    className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#475467] mb-1">
                    Relationship
                  </label>
                  <select
                    value={relationship}
                    onChange={(e) => setRelationship(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                  >
                    <option value="">Select relationship</option>
                    {RELATIONSHIPS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="applicant-father-name" className="block text-xs font-semibold text-[#475467] mb-1">
                    Father&apos;s Name
                  </label>
                  <input
                    id="applicant-father-name"
                    type="text"
                    value={fatherName}
                    onChange={(e) => setFatherName(e.target.value)}
                    placeholder="Enter father's full name"
                    className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                  />
                </div>
                <div>
                  <label htmlFor="applicant-mother-name" className="block text-xs font-semibold text-[#475467] mb-1">
                    Mother&apos;s Name
                  </label>
                  <input
                    id="applicant-mother-name"
                    type="text"
                    value={motherName}
                    onChange={(e) => setMotherName(e.target.value)}
                    placeholder="Enter mother's full name"
                    className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="applicant-marital-status" className="block text-xs font-semibold text-[#475467] mb-1">
                    Marital Status
                  </label>
                  <select
                    id="applicant-marital-status"
                    value={maritalStatus}
                    onChange={(e) => {
                      const val = e.target.value;
                      setMaritalStatus(val);
                      if (!isMarriedStatus(val)) {
                        setSpouseName('');
                      }
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                  >
                    <option value="">Select marital status</option>
                    {MARITAL_STATUS_OPTIONS.map((status) => (
                      <option key={status} value={status}>
                        {status}
                      </option>
                    ))}
                  </select>
                </div>
                {isMarriedStatus(maritalStatus) && (
                  <div>
                    <label htmlFor="applicant-spouse-name" className="block text-xs font-semibold text-[#475467] mb-1">
                      Spouse&apos;s Name
                    </label>
                    <input
                      id="applicant-spouse-name"
                      type="text"
                      value={spouseName}
                      onChange={(e) => setSpouseName(e.target.value)}
                      placeholder="Enter spouse's full name"
                      className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#475467] mb-1">
                  Mobile Number * (10 digits)
                </label>
                <div className="flex items-center gap-3">
                  <input
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    value={mobile}
                    onChange={(e) => {
                      setMobile(e.target.value.replace(/\D/g, '').slice(0, 10));
                      setError('');
                    }}
                    placeholder="10-digit mobile number"
                    className="flex-1 px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm font-mono-nums text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                  />
                  <span className="text-xs font-mono-nums text-[#667085]">{mobile.length}/10 digits</span>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#475467] mb-1">
                    Aadhaar Card Number (Auto-fetched from docs)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={14}
                    value={aadhaarNumber}
                    onChange={(e) => setAadhaarNumber(formatAadhaarNumber(e.target.value))}
                    placeholder="XXXX XXXX XXXX"
                    className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm font-mono-nums text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#475467] mb-1">
                    PAN Card Number (Auto-fetched from docs)
                  </label>
                  <input
                    type="text"
                    maxLength={10}
                    value={panNumber}
                    onChange={(e) => setPanNumber(formatPanNumber(e.target.value))}
                    placeholder="ABCDE1234F"
                    className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm font-mono-nums uppercase text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                  />
                </div>
              </div>

              <AddressFields
                title="CURRENT ADDRESS • વર્તમાન સરનામું"
                value={applicantAddress}
                autoFilledPinStamp={applicantAutoPinStamp}
                onChange={(updated) => {
                  setApplicantAddress(updated);
                  if (propertySameAsApplicant) {
                    setPropertyAddress(updated);
                  }
                  setCoApplicants((prev) =>
                    prev.map((co) => (co.sameAsApplicant ? { ...co, address: updated } : co))
                  );
                }}
              />

              <div className="space-y-3 rounded-xl bg-white border border-[#E4E7EC] p-3.5">
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <div>
                    <p className="text-xs font-bold tracking-wider uppercase text-[#0F766E]">
                      PROPERTY ADDRESS • મિલકતનું સરનામું
                    </p>
                    <p className="text-[11px] text-[#667085] mt-0.5">
                      Add separate property address for this loan application
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={hasPropertyAddress}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setHasPropertyAddress(checked);
                      if (!checked) {
                        setPropertySameAsApplicant(false);
                      }
                    }}
                    className="w-4 h-4 accent-[#0F766E] shrink-0"
                  />
                </label>

                {hasPropertyAddress && (
                  <div className="space-y-3 pt-2 border-t border-[#F2F4F7]">
                    <label className="flex items-center gap-2 text-xs font-semibold text-[#0F766E] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={propertySameAsApplicant}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setPropertySameAsApplicant(checked);
                          if (checked) {
                            setPropertyAddress(applicantAddress);
                          }
                        }}
                        className="w-4 h-4 accent-[#0F766E]"
                      />
                      Same as Current Address • વર્તમાન સરનામા જેવું જ મિલકતનું સરનામું
                    </label>
                    <AddressFields
                      title="PROPERTY ADDRESS DETAILS • મિલકતની વિગતો"
                      value={propertyAddress}
                      onChange={(updated) => {
                        setPropertyAddress(updated);
                        setPropertySameAsApplicant(false);
                      }}
                    />
                  </div>
                )}
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#475467] mb-1">
                    Working or Not Working
                  </label>
                  <select
                    value={workStatus}
                    onChange={(e) => {
                      const val = e.target.value;
                      setWorkStatus(val);
                      if (val === 'Not Working') {
                        setBusinessName('');
                        setBusinessAddress('');
                        setBusiness('');
                        setSalary('');
                        setSalaryMode('');
                        setBankAccountNumber('');
                        setBankName('');
                        setAccountHolderName('');
                        setIfsc('');
                        setBankBranch('');
                        setCheckAvailable('');
                      }
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                  >
                    {WORK_OPTIONS.map((w) => (
                      <option key={w} value={w}>
                        {w}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#475467] mb-1">
                    ITR Available?
                  </label>
                  <select
                    value={itrStatus}
                    onChange={(e) => setItrStatus(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                  >
                    <option value="No">No</option>
                    <option value="Yes">Yes</option>
                  </select>
                </div>
              </div>

              {workStatus !== 'Not Working' && (
                <div className="space-y-3 p-4 rounded-xl bg-white border border-[#E4E7EC]">
                  <div>
                    <label htmlFor="applicant-business-name" className="block text-xs font-semibold text-[#475467] mb-1">
                      Business Name
                    </label>
                    <input
                      id="applicant-business-name"
                      type="text"
                      value={businessName}
                      onChange={(e) => setBusinessName(e.target.value)}
                      placeholder="Enter business or company name"
                      className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                    />
                  </div>
                  <div>
                    <label htmlFor="applicant-business-address" className="block text-xs font-semibold text-[#475467] mb-1">
                      Business Address
                    </label>
                    <textarea
                      id="applicant-business-address"
                      rows={2}
                      value={businessAddress}
                      onChange={(e) => setBusinessAddress(e.target.value)}
                      placeholder="Enter business or office address"
                      className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                    />
                  </div>
                  <div>
                    <label htmlFor="applicant-business-description" className="block text-xs font-semibold text-[#475467] mb-1">
                      Business Description
                    </label>
                    <textarea
                      id="applicant-business-description"
                      rows={2}
                      value={business}
                      onChange={(e) => setBusiness(e.target.value)}
                      placeholder="Describe occupation or business"
                      className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                    />
                  </div>
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[#475467] mb-1">
                        Salary / Income
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={salary}
                        onChange={(e) => setSalary(e.target.value.replace(/[^\d.,]/g, ''))}
                        placeholder="Monthly income"
                        className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm font-mono-nums text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#475467] mb-1">
                        Salary in Account or Cash
                      </label>
                      <select
                        value={salaryMode}
                        onChange={(e) => setSalaryMode(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                      >
                        <option value="">Select mode</option>
                        {SALARY_MODES.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  {salaryMode === 'In Account' && (
                    <BankFields
                      accountNumber={bankAccountNumber}
                      onAccountNumber={setBankAccountNumber}
                      bankName={bankName}
                      onBankName={setBankName}
                      holderName={accountHolderName}
                      onHolderName={setAccountHolderName}
                      ifsc={ifsc}
                      onIfsc={setIfsc}
                      branchName={bankBranch}
                      onBranchName={setBankBranch}
                      checkAvailable={checkAvailable}
                      onCheckAvailable={setCheckAvailable}
                    />
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#475467] mb-1">Email ID</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value.trim())}
                  placeholder="applicant@example.com"
                  className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                />
              </div>

              <div className="pt-3 border-t border-[#E4E7EC] space-y-3">
                <p className="text-xs font-bold tracking-wider uppercase text-[#0F766E]">HOUSEHOLD & LOAN DETAILS</p>
                <div className="grid sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#475467] mb-1">
                      Total Members in Home
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={3}
                      value={totalMembers}
                      onChange={(e) => setTotalMembers(e.target.value.replace(/\D/g, '').slice(0, 3))}
                      placeholder="e.g. 4"
                      className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm font-mono-nums text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#475467] mb-1">
                      Loan Type
                    </label>
                    <select
                      value={loanType}
                      onChange={(e) => setLoanType(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                    >
                      <option value="">Select loan type</option>
                      {loanOptions.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#475467] mb-1">
                      Loan amount
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={loanAmount}
                      onChange={(e) => setLoanAmount(e.target.value.replace(/[^\d.,]/g, ''))}
                      placeholder="e.g. 500000"
                      className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm font-mono-nums text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                    />
                  </div>
                </div>
                <div className="grid sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="block text-xs font-semibold text-[#475467] mb-1">
                      Customer ID
                    </label>
                    <input
                      type="text"
                      value={customerId}
                      onChange={(e) => setCustomerId(e.target.value)}
                      placeholder="Enter Customer ID"
                      className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm font-mono-nums text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#475467] mb-1">
                      Loan ID
                    </label>
                    <input
                      type="text"
                      value={loanId}
                      onChange={(e) => setLoanId(e.target.value)}
                      placeholder="Enter Loan ID"
                      className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm font-mono-nums text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                    />
                  </div>
                </div>
                <p className="text-[11px] text-[#667085]">
                  Customer ID and Loan ID reflect on the dashboard and profile when file status is Approved.
                </p>
              </div>
            </div>
          ) : (
            (() => {
              const idx = selectedTab - 1;
              const person = coApplicants[idx];
              if (!person) return null;
              return (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p
                      data-testid="form-section-role-heading"
                      className="text-xs font-bold tracking-wider uppercase text-[#0F766E]"
                    >
                      {activeSlotRole.isPrimary
                        ? 'APPLICANT DETAILS'
                        : `CO-APPLICANT ${activeSlotRole.coNumber} DETAILS`}
                    </p>
                    <div className="flex items-center gap-3">
                      {activeSlotRole.isPrimary ? (
                        nonPrimaryTabs.length === 1 ? (
                          <button
                            type="button"
                            data-testid="form-swap-with-co-btn"
                            onClick={() => handleSetApplicantTag(nonPrimaryTabs[0])}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#0F766E]/25 bg-[#F0FDFA] hover:bg-[#CCFBF1]/70 text-xs font-semibold text-[#0F766E] transition-colors"
                          >
                            <ArrowLeftRight className="w-3.5 h-3.5" />
                            Swap with Co-applicant 1
                          </button>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <ArrowLeftRight className="w-3.5 h-3.5 text-[#0F766E]" />
                            <select
                              aria-label="Swap Applicant tag with Co-applicant"
                              defaultValue=""
                              onChange={(e) => {
                                if (e.target.value !== '') {
                                  handleSetApplicantTag(Number(e.target.value));
                                  e.target.value = '';
                                }
                              }}
                              className="px-2.5 py-1.5 rounded-lg border border-[#0F766E]/25 bg-[#F0FDFA] text-xs font-semibold text-[#0F766E] focus:outline-none cursor-pointer"
                            >
                              <option value="">Swap with Co-applicant…</option>
                              {nonPrimaryTabs.map((slotIdx) => {
                                const role = getPersonRoleInfo(slotIdx, primaryApplicantIndex);
                                const personLabel = getTabPersonName(slotIdx);
                                return (
                                  <option key={slotIdx} value={slotIdx}>
                                    Co-applicant {role.coNumber}{personLabel ? `: ${personLabel}` : ''}
                                  </option>
                                );
                              })}
                            </select>
                          </div>
                        )
                      ) : (
                        <button
                          type="button"
                          data-testid="form-make-applicant-btn"
                          onClick={() => handleSetApplicantTag(selectedTab)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold transition-colors"
                        >
                          <ArrowLeftRight className="w-3.5 h-3.5" />
                          Make Applicant
                        </button>
                      )}
                      {coApplicants.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            const removedSlot = idx + 1;
                            setCoApplicants((prev) => prev.filter((_, i) => i !== idx));
                            setPrimaryApplicantIndex((prev) => {
                              if (prev === removedSlot) return 0;
                              if (prev > removedSlot) return prev - 1;
                              return prev;
                            });
                            setSelectedTab((prev) =>
                              prev === removedSlot ? 0 : prev > removedSlot ? prev - 1 : prev
                            );
                          }}
                          className="text-xs font-semibold text-[#B91C1C] flex items-center gap-1 hover:underline"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Remove
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Profile Photo Card for Co-applicant Slot */}
                  <div
                    data-testid="form-person-photo-card"
                    data-photo-uri={person.photoUri}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-white border border-[#E4E7EC]"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <button
                        type="button"
                        onClick={() => setPhotoCropSlot(selectedTab)}
                        aria-label={person.photoUri ? 'Change photo' : 'Add photo'}
                        className="w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-[#334155] text-white overflow-hidden flex items-center justify-center shrink-0 hover:ring-2 hover:ring-[#0F766E] transition-all text-sm font-bold relative group"
                      >
                        {person.photoUri && resolvedPhotoUrls[person.photoUri] ? (
                          <img
                            src={resolvedPhotoUrls[person.photoUri]}
                            alt={person.name || 'Profile photo'}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span>
                            {getCustomerInitials(
                              person.name || (activeSlotRole.isPrimary ? 'Applicant' : 'Co-applicant')
                            )}
                          </span>
                        )}
                        <span className="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                          <Camera className="w-4 h-4 text-white" />
                        </span>
                      </button>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#0F172A]">
                          {activeSlotRole.isPrimary
                            ? 'Applicant Photo'
                            : `Co-applicant ${activeSlotRole.coNumber} Photo`}
                        </p>
                        <p className="text-[11px] text-[#667085] mt-0.5 leading-snug">
                          {activeSlotRole.isPrimary
                            ? 'Shown on profile and dashboard'
                            : 'Shown automatically when set as Applicant'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 sm:pl-2">
                      <button
                        type="button"
                        data-testid="form-edit-photo-btn"
                        onClick={() => setPhotoCropSlot(selectedTab)}
                        className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D0D5DD] bg-[#F8FAFC] hover:bg-[#F0FDFA] hover:border-[#0F766E]/40 text-xs font-semibold text-[#0F172A] transition-colors"
                      >
                        <Camera className="w-3.5 h-3.5 text-[#0F766E]" />
                        <span>{person.photoUri ? 'Change Photo' : 'Add Photo'}</span>
                      </button>
                      {person.photoUri && (
                        <button
                          type="button"
                          data-testid="form-remove-photo-btn"
                          onClick={() => updateCo(idx, { photoUri: '' })}
                          aria-label="Remove photo"
                          className="p-1.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#B91C1C] transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[#475467] mb-1">
                        {activeSlotRole.isPrimary ? 'Applicant Name' : 'Co-applicant Name'}
                      </label>
                      <input
                        type="text"
                        value={person.name}
                        onChange={(e) => updateCo(idx, { name: e.target.value })}
                        placeholder="Full name"
                        className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#475467] mb-1">
                        Relationship
                      </label>
                      <select
                        value={person.relationship}
                        onChange={(e) => updateCo(idx, { relationship: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                      >
                        <option value="">Select relationship</option>
                        {RELATIONSHIPS.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor={`co-${idx}-father-name`} className="block text-xs font-semibold text-[#475467] mb-1">
                        Father&apos;s Name
                      </label>
                      <input
                        id={`co-${idx}-father-name`}
                        type="text"
                        value={person.fatherName}
                        onChange={(e) => updateCo(idx, { fatherName: e.target.value })}
                        placeholder="Enter father's full name"
                        className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                      />
                    </div>
                    <div>
                      <label htmlFor={`co-${idx}-mother-name`} className="block text-xs font-semibold text-[#475467] mb-1">
                        Mother&apos;s Name
                      </label>
                      <input
                        id={`co-${idx}-mother-name`}
                        type="text"
                        value={person.motherName}
                        onChange={(e) => updateCo(idx, { motherName: e.target.value })}
                        placeholder="Enter mother's full name"
                        className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                      />
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor={`co-${idx}-marital-status`} className="block text-xs font-semibold text-[#475467] mb-1">
                        Marital Status
                      </label>
                      <select
                        id={`co-${idx}-marital-status`}
                        value={person.maritalStatus}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateCo(idx, {
                            maritalStatus: val,
                            spouseName: isMarriedStatus(val) ? person.spouseName : '',
                          });
                        }}
                        className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                      >
                        <option value="">Select marital status</option>
                        {MARITAL_STATUS_OPTIONS.map((status) => (
                          <option key={status} value={status}>
                            {status}
                          </option>
                        ))}
                      </select>
                    </div>
                    {isMarriedStatus(person.maritalStatus) && (
                      <div>
                        <label htmlFor={`co-${idx}-spouse-name`} className="block text-xs font-semibold text-[#475467] mb-1">
                          Spouse&apos;s Name
                        </label>
                        <input
                          id={`co-${idx}-spouse-name`}
                          type="text"
                          value={person.spouseName}
                          onChange={(e) => updateCo(idx, { spouseName: e.target.value })}
                          placeholder="Enter spouse's full name"
                          className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                        />
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#475467] mb-1">
                      Mobile Number (10 digits)
                    </label>
                    <div className="flex items-center gap-3">
                      <input
                        type="tel"
                        inputMode="numeric"
                        maxLength={10}
                        value={person.mobile}
                        onChange={(e) =>
                          updateCo(idx, { mobile: e.target.value.replace(/\D/g, '').slice(0, 10) })
                        }
                        placeholder="10-digit mobile number"
                        className="flex-1 px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm font-mono-nums text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                      />
                      <span className="text-xs font-mono-nums text-[#667085]">
                        {person.mobile.length}/10 digits
                      </span>
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[#475467] mb-1">
                        Aadhaar Card Number
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={14}
                        value={person.aadhaarNumber}
                        onChange={(e) =>
                          updateCo(idx, { aadhaarNumber: formatAadhaarNumber(e.target.value) })
                        }
                        placeholder="XXXX XXXX XXXX"
                        className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm font-mono-nums text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#475467] mb-1">
                        PAN Card Number
                      </label>
                      <input
                        type="text"
                        maxLength={10}
                        value={person.panNumber}
                        onChange={(e) =>
                          updateCo(idx, { panNumber: formatPanNumber(e.target.value) })
                        }
                        placeholder="ABCDE1234F"
                        className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm font-mono-nums uppercase text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                      />
                    </div>
                  </div>

                  <label className="flex items-center gap-2 text-xs font-semibold text-[#0F766E] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={person.sameAsApplicant}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        updateCo(idx, {
                          sameAsApplicant: checked,
                          address: checked ? applicantAddress : person.address,
                        });
                      }}
                      className="w-4 h-4 accent-[#0F766E]"
                    />
                    Same as Applicant • અરજદાર જેવું જ સરનામું
                  </label>

                  <AddressFields
                    title="CURRENT ADDRESS • વર્તમાન સરનામું"
                    value={person.address}
                    autoFilledPinStamp={coAutoPinStamps[idx] || 0}
                    onChange={(updated) =>
                      updateCo(idx, { address: updated, sameAsApplicant: false })
                    }
                  />

                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[#475467] mb-1">
                        Working or Not Working
                      </label>
                      <select
                        value={person.workStatus}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val === 'Not Working') {
                            updateCo(idx, {
                              workStatus: val,
                              businessName: '',
                              businessAddress: '',
                              business: '',
                              salary: '',
                              salaryMode: '',
                              bankAccountNumber: '',
                              bankName: '',
                              accountHolderName: '',
                              ifsc: '',
                              branchName: '',
                              checkAvailable: '',
                            });
                          } else {
                            updateCo(idx, { workStatus: val });
                          }
                        }}
                        className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                      >
                        {WORK_OPTIONS.map((w) => (
                          <option key={w} value={w}>
                            {w}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#475467] mb-1">
                        ITR Available?
                      </label>
                      <select
                        value={person.itrStatus}
                        onChange={(e) => updateCo(idx, { itrStatus: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                      >
                        <option value="No">No</option>
                        <option value="Yes">Yes</option>
                      </select>
                    </div>
                  </div>

                  {person.workStatus !== 'Not Working' && (
                    <div className="space-y-3 p-4 rounded-xl bg-white border border-[#E4E7EC]">
                      <div>
                        <label htmlFor={`co-${idx}-business-name`} className="block text-xs font-semibold text-[#475467] mb-1">
                          Business Name
                        </label>
                        <input
                          id={`co-${idx}-business-name`}
                          type="text"
                          value={person.businessName}
                          onChange={(e) => updateCo(idx, { businessName: e.target.value })}
                          placeholder="Enter business or company name"
                          className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                        />
                      </div>
                      <div>
                        <label htmlFor={`co-${idx}-business-address`} className="block text-xs font-semibold text-[#475467] mb-1">
                          Business Address
                        </label>
                        <textarea
                          id={`co-${idx}-business-address`}
                          rows={2}
                          value={person.businessAddress}
                          onChange={(e) => updateCo(idx, { businessAddress: e.target.value })}
                          placeholder="Enter business or office address"
                          className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                        />
                      </div>
                      <div>
                        <label htmlFor={`co-${idx}-business-description`} className="block text-xs font-semibold text-[#475467] mb-1">
                          Business Description
                        </label>
                        <textarea
                          id={`co-${idx}-business-description`}
                          rows={2}
                          value={person.business}
                          onChange={(e) => updateCo(idx, { business: e.target.value })}
                          placeholder="Describe occupation or business"
                          className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                        />
                      </div>
                      <div className="grid sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-[#475467] mb-1">
                            Salary / Income
                          </label>
                          <input
                            type="text"
                            inputMode="decimal"
                            value={person.salary}
                            onChange={(e) =>
                              updateCo(idx, { salary: e.target.value.replace(/[^\d.,]/g, '') })
                            }
                            placeholder="Monthly income"
                            className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm font-mono-nums text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-[#475467] mb-1">
                            Salary in Account or Cash
                          </label>
                          <select
                            value={person.salaryMode}
                            onChange={(e) => updateCo(idx, { salaryMode: e.target.value })}
                            className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                          >
                            <option value="">Select mode</option>
                            {SALARY_MODES.map((m) => (
                              <option key={m} value={m}>
                                {m}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                      {person.salaryMode === 'In Account' && (
                        <BankFields
                          accountNumber={person.bankAccountNumber}
                          onAccountNumber={(v) => updateCo(idx, { bankAccountNumber: v })}
                          bankName={person.bankName}
                          onBankName={(v) => updateCo(idx, { bankName: v })}
                          holderName={person.accountHolderName}
                          onHolderName={(v) => updateCo(idx, { accountHolderName: v })}
                          ifsc={person.ifsc}
                          onIfsc={(v) => updateCo(idx, { ifsc: v })}
                          branchName={person.branchName}
                          onBranchName={(v) => updateCo(idx, { branchName: v })}
                          checkAvailable={person.checkAvailable}
                          onCheckAvailable={(v) => updateCo(idx, { checkAvailable: v })}
                        />
                      )}
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-semibold text-[#475467] mb-1">Email ID</label>
                    <input
                      type="email"
                      value={person.email}
                      onChange={(e) => updateCo(idx, { email: e.target.value.trim() })}
                      placeholder="coapplicant@example.com"
                      className="w-full px-3 py-2 rounded-xl border border-[#D0D5DD] bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
                    />
                  </div>
                </div>
              );
            })()
          )}

          {error && <p className="text-xs font-semibold text-[#B91C1C]">{error}</p>}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-white border-t border-[#E4E7EC] flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onDismiss}
            className="px-4 py-2 rounded-xl text-sm font-semibold text-[#475467] hover:bg-[#F8FAFC] transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="px-5 py-2.5 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-sm font-semibold transition-colors disabled:opacity-60"
          >
            {saving ? 'Saving…' : 'Save customer'}
          </button>
        </div>
      </div>

      {photoCropSlot !== null && (
        <ProfilePhotoCropModal
          title={(() => {
            const role = getPersonRoleInfo(photoCropSlot, primaryApplicantIndex);
            return role.isPrimary ? 'Applicant Photo' : `Co-applicant ${role.coNumber} Photo`;
          })()}
          onClose={() => setPhotoCropSlot(null)}
          onSaveCropped={async (blob) => {
            const uri = await saveMediaBlob(blob, `profile_slot_${photoCropSlot}_${Date.now()}.jpg`, 'image/jpeg');
            if (photoCropSlot === 0) {
              setPhotoUri(uri);
            } else {
              updateCo(photoCropSlot - 1, { photoUri: uri });
            }
          }}
        />
      )}
    </div>
  );
};
