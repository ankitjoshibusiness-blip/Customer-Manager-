import React, { useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  ArrowLeft,
  Camera,
  Check,
  CheckCircle2,
  ClipboardList,
  Download,
  FileSpreadsheet,
  Film,
  Grid,
  Image as ImageIcon,
  List,
  MoreVertical,
  Pencil,
  Plus,
  Share2,
  SlidersHorizontal,
  StickyNote,
  Trash2,
  User,
  Video,
} from 'lucide-react';
import type {
  ApplicationDetails,
  CoApplicantData,
  Customer,
  CustomerStatus,
} from '../types/customer';
import {
  deleteMediaRecord,
  getMediaRecord,
  resolveMediaUrl,
  saveMediaBlob,
} from '../services/db';
import { exportCustomerProfilePdf } from '../services/pdfExport';
import { triggerBlobDownload } from '../services/backup';
import {
  formatLoanAmountDisplay,
  getCustomerInitials,
  normalizeCustomerStatus,
} from '../utils/customerFilter';
import { CustomerChecklist } from './CustomerChecklist';
import { GpsCameraModal } from './GpsCameraModal';
import { ProfilePhotoCropModal } from './ProfilePhotoCropModal';
import {
  DocumentViewerModal,
  PhotoViewerModal,
  VideoViewerModal,
} from './MediaViewers';

interface CustomerProfileViewProps {
  customer: Customer;
  onBack: () => void;
  onEdit: () => void;
  onDelete: () => Promise<void>;
  onCustomerUpdate: (updated: Customer) => Promise<void>;
}

const PROFILE_TABS = [
  { id: 3, label: 'Documents', icon: ClipboardList },
  { id: 1, label: 'Photos', icon: ImageIcon },
  { id: 2, label: 'Videos', icon: Video },
  { id: 0, label: 'Details', icon: User },
  { id: 4, label: 'Notes', icon: StickyNote },
];

const VISIBLE_TABS_KEY = 'customer_manager_visible_tabs';

export const CustomerProfileView: React.FC<CustomerProfileViewProps> = ({
  customer,
  onBack,
  onEdit,
  onDelete,
  onCustomerUpdate,
}) => {
  const [visibleTabs, setVisibleTabs] = useState<number[]>(() => {
    try {
      const saved = localStorage.getItem(VISIBLE_TABS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as number[];
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore
    }
    return [3, 1, 2, 0, 4];
  });

  const [profileTab, setProfileTab] = useState(3);
  const [showNavSettings, setShowNavSettings] = useState(false);

  // Application profile person tab
  const [selectedPersonIdx, setSelectedPersonIdx] = useState(0);

  // Media state
  const [gridMode, setGridMode] = useState(true);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedPhotos, setSelectedPhotos] = useState<string[]>([]);
  const [selectedVideos, setSelectedVideos] = useState<string[]>([]);
  const [showDeleteMediaConfirm, setShowDeleteMediaConfirm] = useState(false);
  const [showDeleteCustomerConfirm, setShowDeleteCustomerConfirm] = useState(false);
  const [showCustomerActions, setShowCustomerActions] = useState(false);
  const [mediaActionsOpen, setMediaActionsOpen] = useState(false);

  // Camera & photo crop modals
  const [showPhotoCrop, setShowPhotoCrop] = useState(false);
  const [showGpsCamera, setShowGpsCamera] = useState(false);
  const [gpsCameraVideoMode, setGpsCameraVideoMode] = useState(false);

  // Viewers
  const [photoViewerState, setPhotoViewerState] = useState<{
    urls: string[];
    index: number;
  } | null>(null);
  const [videoViewerUrl, setVideoViewerUrl] = useState<string | null>(null);
  const [docViewerState, setDocViewerState] = useState<{
    url: string;
    mimeType: string;
    name: string;
  } | null>(null);

  // Notes state
  const [noteDraft, setNoteDraft] = useState(customer.notes);
  const [noteSavedToast, setNoteSavedToast] = useState('');

  // Resolved URLs map for idb:// media
  const [resolvedUrls, setResolvedUrls] = useState<Record<string, { url: string; name: string }>>({});
  const attachInputRef = useRef<HTMLInputElement | null>(null);
  const mediaLongPressTimerRef = useRef<number | null>(null);
  const longPressHandledRef = useRef(false);

  // Capture the device Back event before the app-level fallback handler.
  useEffect(() => {
    const handleAndroidBack = (event: Event) => {
      // Nested forms and the Documents checklist consume Back before this profile.
      if (document.querySelector('[data-customer-form-modal="true"]')) return;
      if (profileTab === 3) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (docViewerState) setDocViewerState(null);
      else if (videoViewerUrl) setVideoViewerUrl(null);
      else if (photoViewerState) setPhotoViewerState(null);
      else if (showGpsCamera) setShowGpsCamera(false);
      else if (showPhotoCrop) setShowPhotoCrop(false);
      else if (showNavSettings) setShowNavSettings(false);
      else if (showDeleteMediaConfirm) setShowDeleteMediaConfirm(false);
      else if (showDeleteCustomerConfirm) setShowDeleteCustomerConfirm(false);
      else if (selectionMode) {
        setSelectionMode(false);
        setSelectedPhotos([]);
        setSelectedVideos([]);
      } else if (selectedPersonIdx > 0) setSelectedPersonIdx(0);
      else if (profileTab !== 3) setProfileTab(3);
      else onBack();
    };
    window.addEventListener('androidback', handleAndroidBack, true);
    return () => window.removeEventListener('androidback', handleAndroidBack, true);
  }, [docViewerState, videoViewerUrl, photoViewerState, showGpsCamera, showPhotoCrop, showNavSettings, showDeleteMediaConfirm, showDeleteCustomerConfirm, selectionMode, selectedPersonIdx, profileTab, onBack]);

  useEffect(() => {
    setNoteDraft(customer.notes);
    setSelectedPersonIdx(0);
  }, [customer.id, customer.notes]);

  useEffect(() => {
    setSelectionMode(false);
    setSelectedPhotos([]);
    setSelectedVideos([]);
  }, [customer.id, profileTab]);

  const photoList = useMemo(
    () => customer.photos.split('|').filter(Boolean),
    [customer.photos]
  );
  const videoList = useMemo(
    () => customer.videos.split('|').filter(Boolean),
    [customer.videos]
  );

  // Resolve all media URLs for avatar, photos, and videos
  useEffect(() => {
    const uris = [customer.photoUri, ...photoList, ...videoList].filter(Boolean);
    let cancelled = false;
    Promise.all(
      uris.map(async (uri) => {
        const res = await resolveMediaUrl(uri);
        return res ? ([uri, { url: res.url, name: res.name }] as const) : null;
      })
    ).then((entries) => {
      if (cancelled) return;
      const map: Record<string, { url: string; name: string }> = {};
      entries.forEach((e) => {
        if (e) map[e[0]] = e[1];
      });
      setResolvedUrls(map);
    });
    return () => {
      cancelled = true;
    };
  }, [customer.photoUri, photoList, videoList]);

  const details: ApplicationDetails = useMemo(() => {
    try {
      return JSON.parse(customer.applicationDetails || '{}');
    } catch {
      return {};
    }
  }, [customer.applicationDetails]);

  const coApplicants: CoApplicantData[] = useMemo(() => {
    try {
      const arr = JSON.parse(customer.coApplicantsJson || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }, [customer.coApplicantsJson]);

  const mediaSubTab = profileTab === 2 ? 1 : 0; // 0 = Photos, 1 = Videos
  const activeMediaFiles = mediaSubTab === 0 ? photoList : videoList;
  const activeSelectedMedia = mediaSubTab === 0 ? selectedPhotos : selectedVideos;

  const startMediaLongPress = (uri: string) => {
    longPressHandledRef.current = false;
    if (mediaLongPressTimerRef.current !== null) window.clearTimeout(mediaLongPressTimerRef.current);
    mediaLongPressTimerRef.current = window.setTimeout(() => {
      longPressHandledRef.current = true;
      setSelectionMode(true);
      toggleMediaSelection(uri);
    }, 450);
  };

  const cancelMediaLongPress = () => {
    if (mediaLongPressTimerRef.current !== null) {
      window.clearTimeout(mediaLongPressTimerRef.current);
      mediaLongPressTimerRef.current = null;
    }
  };

  const toggleMediaSelection = (uri: string) => {
    if (mediaSubTab === 0) {
      setSelectedPhotos((prev) =>
        prev.includes(uri) ? prev.filter((x) => x !== uri) : [...prev, uri]
      );
    } else {
      setSelectedVideos((prev) =>
        prev.includes(uri) ? prev.filter((x) => x !== uri) : [...prev, uri]
      );
    }
  };

  const handleAttachMedia = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const incoming: string[] = [];
    for (const file of Array.from(files)) {
      const uri = await saveMediaBlob(file, file.name, file.type);
      incoming.push(uri);
    }
    if (mediaSubTab === 0) {
      const next = Array.from(new Set([...photoList, ...incoming])).join('|');
      await onCustomerUpdate({ ...customer, photos: next });
    } else {
      const next = Array.from(new Set([...videoList, ...incoming])).join('|');
      await onCustomerUpdate({ ...customer, videos: next });
    }
    e.target.value = '';
  };

  const handleDownloadSelectedMedia = async () => {
    if (activeSelectedMedia.length === 0) return;
    if (activeSelectedMedia.length === 1) {
      const rec = await getMediaRecord(activeSelectedMedia[0]);
      if (rec) triggerBlobDownload(rec.blob, rec.name);
      return;
    }
    const zip = new JSZip();
    for (let i = 0; i < activeSelectedMedia.length; i++) {
      const rec = await getMediaRecord(activeSelectedMedia[i]);
      if (rec) {
        zip.file(`${i + 1}_${rec.name}`, rec.blob);
      }
    }
    const zipBlob = await zip.generateAsync({ type: 'blob' });
    triggerBlobDownload(zipBlob, `CustomerMedia_${Date.now()}.zip`);
  };

  const handleShareSelectedMedia = async () => {
    if (activeSelectedMedia.length === 0) return;
    const files: File[] = [];
    for (const uri of activeSelectedMedia) {
      const rec = await getMediaRecord(uri);
      if (rec) {
        files.push(new File([rec.blob], rec.name, { type: rec.mimeType }));
      }
    }
    if (files.length > 0 && navigator.canShare && navigator.canShare({ files })) {
      try {
        await navigator.share({
          files,
          title: `${customer.name} Media`,
        });
        return;
      } catch {
        // fallback to download
      }
    }
    await handleDownloadSelectedMedia();
  };

  const handleDeleteSelectedPhotos = async () => {
    const toDelete = new Set(selectedPhotos);
    for (const uri of toDelete) {
      await deleteMediaRecord(uri);
    }
    const remaining = photoList.filter((u) => !toDelete.has(u)).join('|');
    await onCustomerUpdate({ ...customer, photos: remaining });
    setSelectedPhotos([]);
    setSelectionMode(false);
    setShowDeleteMediaConfirm(false);
  };

  const handleSaveNotes = async () => {
    await onCustomerUpdate({ ...customer, notes: noteDraft.trim() });
    setNoteSavedToast('Notes saved');
    window.setTimeout(() => setNoteSavedToast(''), 2500);
  };

  const handleShareNotes = async () => {
    const fileName = `${customer.name || 'Customer'}-notes.txt`;
    const blob = new Blob([noteDraft], { type: 'text/plain;charset=utf-8' });
    if (navigator.share) {
      try {
        await navigator.share({ title: fileName, text: noteDraft });
        return;
      } catch {
        // fallback to download
      }
    }
    triggerBlobDownload(blob, fileName);
  };

  const avatarUrl = customer.photoUri ? resolvedUrls[customer.photoUri]?.url : undefined;
  const normalizedStatus = normalizeCustomerStatus(customer.status);
  const statusSelectStyle =
    normalizedStatus === 'Approved'
      ? 'text-[#047857] bg-[#ECFDF5] border-[#A7F3D0]'
      : normalizedStatus === 'Reject'
        ? 'text-[#B91C1C] bg-[#FEF2F2] border-[#FECACA]'
        : 'text-[#B45309] bg-[#FFFBEB] border-[#FDE68A]';

  const statusTextColor =
    normalizedStatus === 'Approved'
      ? 'text-[#047857]'
      : normalizedStatus === 'Reject'
        ? 'text-[#B91C1C]'
        : 'text-[#B45309]';

  return (
    <div className="max-w-5xl mx-auto space-y-5">
      {/* Profile Top Action Bar */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 sm:gap-2 text-sm sm:text-base font-bold text-[#0F172A] hover:text-[#0F766E] min-h-[40px] pr-1 whitespace-nowrap shrink-0 transition-colors"
        >
          <ArrowLeft className="w-4 h-4 shrink-0" />
          <span>Customer Profile</span>
        </button>

        <div className="flex items-center gap-1.5 sm:gap-2 relative shrink-0">
          <button
            type="button"
            onClick={onEdit}
            aria-label={`Edit ${customer.name}`}
            title="Edit customer"
            className="min-h-[40px] min-w-[40px] sm:px-3 rounded-xl bg-white border border-[#E4E7EC] text-[#344054] hover:border-[#0F766E]/40 hover:text-[#0F766E] flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors"
          >
            <Pencil className="w-4 h-4" />
            <span className="hidden sm:inline">Edit</span>
          </button>
          <button
            type="button"
            onClick={() => exportCustomerProfilePdf(customer)}
            className="min-h-[40px] px-2.5 sm:px-3.5 rounded-xl bg-white border border-[#E4E7EC] text-[#0F766E] hover:bg-[#F0FDFA] hover:border-[#99F6E4] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <FileSpreadsheet className="w-4 h-4 shrink-0" />
            <span>Export PDF</span>
          </button>
          <button
            type="button"
            onClick={() => setShowCustomerActions((open) => !open)}
            aria-label={`Customer actions for ${customer.name}`}
            aria-expanded={showCustomerActions}
            className="min-h-[40px] min-w-[40px] rounded-xl bg-white border border-[#E4E7EC] text-[#475467] hover:bg-[#F2F4F7] flex items-center justify-center shrink-0"
          >
            <MoreVertical className="w-4 h-4" />
          </button>
          {showCustomerActions && (
            <div className="absolute right-0 top-full z-40 mt-1.5 w-44 rounded-xl border border-[#E4E7EC] bg-white p-1.5 shadow-xl">
              <button
                type="button"
                onClick={() => {
                  setShowCustomerActions(false);
                  onEdit();
                }}
                className="w-full flex items-center gap-2 rounded-lg px-3 py-2.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F7F8FA]"
              >
                <Pencil className="w-4 h-4" /> Edit Customer
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowCustomerActions(false);
                  setShowDeleteCustomerConfirm(true);
                }}
                className="w-full flex items-center gap-2 rounded-lg px-3 py-2.5 text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2]"
              >
                <Trash2 className="w-4 h-4" /> Delete Customer
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Redesigned Profile Header Card with 3-Column Financial Summary Strip */}
      <div className="bg-white rounded-2xl border border-[#E4E7EC] overflow-hidden">
        <div className="p-4 sm:p-5 flex items-center gap-4">
          <button
            type="button"
            onClick={() => setShowPhotoCrop(true)}
            className="w-14 h-14 rounded-full bg-[#334155] text-white overflow-hidden flex items-center justify-center shrink-0 hover:ring-2 hover:ring-[#0F766E] transition-all text-base font-bold relative group"
            title="Update profile photo"
          >
            {avatarUrl ? (
              <img src={avatarUrl} alt={customer.name} className="w-full h-full object-cover" />
            ) : (
              <span>{getCustomerInitials(customer.name)}</span>
            )}
            <span className="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
              <Camera className="w-4 h-4 text-white" />
            </span>
          </button>

          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-bold text-lg text-[#0F172A] truncate leading-tight">
                {customer.name}
              </h2>
              <select
                value={customer.status}
                onChange={(e) =>
                  onCustomerUpdate({ ...customer, status: e.target.value as CustomerStatus })
                }
                aria-label={`Status for ${customer.name}`}
                className={`px-2.5 py-1 rounded-lg border text-xs font-semibold focus:outline-none cursor-pointer shrink-0 ${statusSelectStyle}`}
              >
                <option value="Pending">Pending</option>
                <option value="Approved">Approved</option>
                <option value="Reject">Reject</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#475467] mt-1">
              <span className="font-mono-nums">{customer.mobile || 'No mobile'}</span>
              <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
              <span className="truncate">{details.villageCity || 'Village not set'}</span>
            </div>

            {normalizedStatus === 'Approved' && (
              <div className="flex flex-wrap items-center gap-x-2.5 text-xs text-[#475467] mt-1">
                <span>
                  Customer ID:{' '}
                  <span className="font-mono-nums font-semibold text-[#0F172A]">
                    {details.customerId?.trim() || '—'}
                  </span>
                </span>
                <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                <span>
                  Loan ID:{' '}
                  <span className="font-mono-nums font-semibold text-[#0F172A]">
                    {details.loanId?.trim() || '—'}
                  </span>
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Hairline-Divided 3-Column Financial Summary Strip */}
        <div className="grid grid-cols-3 divide-x divide-[#E4E7EC] border-t border-[#E4E7EC] bg-[#FAFBFC]">
          <div className="px-3 sm:px-5 py-3 text-center">
            <p className="text-[11px] font-medium text-[#667085]">Loan Amount</p>
            <p className="text-sm sm:text-base font-bold font-mono-nums text-[#0F172A] mt-0.5 truncate">
              {formatLoanAmountDisplay(customer.loanAmount)}
            </p>
          </div>
          <div className="px-3 sm:px-5 py-3 text-center">
            <p className="text-[11px] font-medium text-[#667085]">Loan Type</p>
            <p className="text-sm sm:text-base font-bold text-[#0F172A] mt-0.5 truncate">
              {customer.loanType || 'Not set'}
            </p>
          </div>
          <div className="px-3 sm:px-5 py-3 text-center">
            <p className="text-[11px] font-medium text-[#667085]">Status</p>
            <p className={`text-sm sm:text-base font-bold mt-0.5 truncate ${statusTextColor}`}>
              {customer.status}
            </p>
          </div>
        </div>
      </div>

      {/* Clean Underlined Horizontal Profile Tabs */}
      <div className="flex items-center justify-between gap-1.5 sm:gap-2 border-b border-[#E4E7EC]">
        <div className="flex items-center gap-0.5 sm:gap-1 overflow-x-auto min-w-0">
          {PROFILE_TABS.filter((t) => visibleTabs.includes(t.id)).map((tab) => {
            const active = profileTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setProfileTab(tab.id)}
                className={`px-2.5 sm:px-4 py-2.5 sm:py-3 text-[13px] sm:text-sm font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-[#0F766E] text-[#0F766E]'
                    : 'border-transparent text-[#475467] hover:text-[#0F172A]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          onClick={() => setShowNavSettings(true)}
          className="p-2 rounded-lg text-[#667085] hover:text-[#0F766E] hover:bg-[#ECEFF3] shrink-0"
          title="Customize tabs"
          aria-label="Customize profile tabs"
        >
          <SlidersHorizontal className="w-4 h-4" />
        </button>
      </div>

      {/* Main Content Viewport */}
      <div className="w-full min-w-0">
        {profileTab === 0 && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[#0F172A]">Applicant & family details</h3>
                <p className="text-xs text-[#667085]">
                  {coApplicants.length + 1} member(s) on this loan application
                </p>
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto">
                <button
                  type="button"
                  onClick={() => setSelectedPersonIdx(0)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${
                    selectedPersonIdx === 0
                      ? 'bg-[#EDE5FF] text-[#553C8B] border border-[#CDBBFA]'
                      : 'bg-white border border-[#E4E7EC] text-[#475467] hover:text-[#0F172A]'
                  }`}
                >
                  Applicant
                </button>
                {coApplicants.map((_, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setSelectedPersonIdx(idx + 1)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${
                      selectedPersonIdx === idx + 1
                        ? 'bg-[#0F172A] text-white'
                        : 'bg-white border border-[#E4E7EC] text-[#475467] hover:text-[#0F172A]'
                    }`}
                  >
                    Co-applicant {idx + 1}
                  </button>
                ))}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-[#E4E7EC] p-5 sm:p-6 space-y-5">
              {selectedPersonIdx === 0 ? (
                <>
                  <div>
                    <h4 className="text-lg font-bold text-[#0F172A]">{customer.name}</h4>
                    <p className="text-xs font-semibold text-[#0F766E] mt-0.5">Primary Applicant</p>
                  </div>
                  <div className="border-t border-[#E4E7EC] pt-3 divide-y divide-[#F2F4F7]">
                    <ProfileRow label="Relationship" value={details.relationship} />
                    <ProfileRow label="Mobile Number" value={customer.mobile} mono />
                    <ProfileRow label="Address" value={customer.address} />
                    <ProfileRow label="Work Status" value={details.workStatus} />
                    {details.workStatus && details.workStatus !== 'Not Working' && (
                      <>
                        <ProfileRow label="Business" value={details.business} />
                        <ProfileRow label="Salary" value={details.salary} mono />
                        <ProfileRow label="Salary Mode" value={details.salaryMode} />
                      </>
                    )}
                    <ProfileRow label="Email" value={details.email} />
                  </div>
                  <div className="border-t border-[#E4E7EC] pt-4">
                    <p className="text-sm font-bold text-[#0F172A] mb-2">Bank Account Details</p>
                    <div className="divide-y divide-[#F2F4F7]">
                      <ProfileRow label="Account Holder Name" value={details.accountHolderName} />
                      <ProfileRow label="Account Number" value={details.bankAccountNumber} mono />
                      <ProfileRow label="Bank Name" value={details.bankName} />
                      <ProfileRow label="IFSC Code" value={details.ifsc} mono />
                      <ProfileRow label="Branch Name" value={details.bankBranch} />
                      <ProfileRow label="Cheque Available" value={details.checkAvailable} />
                    </div>
                  </div>
                  <div className="border-t border-[#E4E7EC] pt-4">
                    <p className="text-sm font-bold text-[#0F172A] mb-2">Household & Loan</p>
                    <div className="divide-y divide-[#F2F4F7]">
                      <ProfileRow label="Total Members at Home" value={details.totalMembers} mono />
                      <ProfileRow label="Loan Type" value={customer.loanType} />
                      <ProfileRow label="Loan Amount" value={formatLoanAmountDisplay(customer.loanAmount)} mono />
                      {normalizedStatus === 'Approved' && (
                        <>
                          <ProfileRow label="Customer ID" value={details.customerId} mono />
                          <ProfileRow label="Loan ID" value={details.loanId} mono />
                        </>
                      )}
                    </div>
                  </div>
                </>
              ) : (
                (() => {
                  const p = coApplicants[selectedPersonIdx - 1];
                  if (!p) return null;
                  return (
                    <>
                      <div>
                        <h4 className="text-lg font-bold text-[#0F172A]">
                          {p.name || `Co-applicant ${selectedPersonIdx}`}
                        </h4>
                        <p className="text-xs font-semibold text-[#0F766E] mt-0.5">
                          Co-applicant details
                        </p>
                      </div>
                      <div className="border-t border-[#E4E7EC] pt-3 divide-y divide-[#F2F4F7]">
                        <ProfileRow label="Relationship" value={p.relationship} />
                        <ProfileRow label="Mobile Number" value={p.mobile} mono />
                        <ProfileRow label="Address" value={p.address} />
                        <ProfileRow label="Work Status" value={p.workStatus} />
                        {p.workStatus && p.workStatus !== 'Not Working' && (
                          <>
                            <ProfileRow label="Business" value={p.business} />
                            <ProfileRow label="Salary" value={p.salary} mono />
                            <ProfileRow label="Salary Mode" value={p.salaryMode} />
                          </>
                        )}
                        <ProfileRow label="Email" value={p.email} />
                      </div>
                      <div className="border-t border-[#E4E7EC] pt-4">
                        <p className="text-sm font-bold text-[#0F172A] mb-2">Bank Account Details</p>
                        <div className="divide-y divide-[#F2F4F7]">
                          <ProfileRow label="Account Holder Name" value={p.accountHolderName} />
                          <ProfileRow label="Account Number" value={p.bankAccountNumber} mono />
                          <ProfileRow label="Bank Name" value={p.bankName} />
                          <ProfileRow label="IFSC Code" value={p.ifsc} mono />
                          <ProfileRow label="Branch Name" value={p.bankBranch} />
                          <ProfileRow label="Cheque Available" value={p.checkAvailable} />
                        </div>
                      </div>
                    </>
                  );
                })()
              )}
            </div>
          </div>
        )}

        {(profileTab === 1 || profileTab === 2) && (
          <div className="bg-white rounded-2xl border border-[#E4E7EC] p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-[#0F172A] text-base">
                  {mediaSubTab === 0 ? 'Customer Photos' : 'Customer Videos'}
                </h3>
                <p className="text-xs text-[#667085] font-mono-nums">
                  {activeMediaFiles.length} item(s) saved
                </p>
              </div>
              <div className="flex items-center gap-2 relative">
                {activeMediaFiles.length > 0 && (
                  <div className="relative">
                    <button type="button" onClick={() => setMediaActionsOpen((open) => !open)} aria-label="Media actions" aria-expanded={mediaActionsOpen} className="p-2 rounded-xl bg-white border border-[#E4E7EC] hover:bg-[#F7F8FA] text-[#344054]">
                      <MoreVertical className="w-4 h-4" />
                    </button>
                    {mediaActionsOpen && (
                      <div className="absolute right-0 top-full z-30 mt-1 w-48 rounded-xl border border-[#E4E7EC] bg-white p-1.5 shadow-xl">
                        {!selectionMode && <button type="button" onClick={() => { setSelectionMode(true); setMediaActionsOpen(false); }} className="w-full rounded-lg px-3 py-2 text-left text-xs font-semibold text-[#344054] hover:bg-[#F7F8FA]">Select files</button>}
                        {activeSelectedMedia.length > 0 && <>
                          <button type="button" onClick={() => { setMediaActionsOpen(false); void handleDownloadSelectedMedia(); }} className="w-full rounded-lg px-3 py-2 text-left text-xs font-semibold text-[#344054] hover:bg-[#F7F8FA]">Download selected</button>
                          <button type="button" onClick={() => { setMediaActionsOpen(false); void handleShareSelectedMedia(); }} className="w-full rounded-lg px-3 py-2 text-left text-xs font-semibold text-[#344054] hover:bg-[#F7F8FA]">Share selected</button>
                          {mediaSubTab === 0 && <button type="button" onClick={() => { setMediaActionsOpen(false); setShowDeleteMediaConfirm(true); }} className="w-full rounded-lg px-3 py-2 text-left text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2]">Delete selected</button>}
                        </>}
                      </div>
                    )}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => setGridMode((v) => !v)}
                  className="p-2 rounded-xl bg-white border border-[#E4E7EC] hover:bg-[#F7F8FA] text-[#344054]"
                  title="Toggle grid or list view"
                  aria-label="Toggle grid or list view"
                >
                  {gridMode ? <List className="w-4 h-4" /> : <Grid className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setGpsCameraVideoMode(mediaSubTab === 1);
                  setShowGpsCamera(true);
                }}
                className="py-2.5 px-3.5 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
              >
                <Camera className="w-4 h-4" />
                GPS Camera
              </button>
              <button
                type="button"
                onClick={() => attachInputRef.current?.click()}
                className="py-2.5 px-3.5 rounded-xl bg-white border border-[#E4E7EC] hover:bg-[#F7F8FA] text-[#0F172A] text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
              >
                <Plus className="w-4 h-4 text-[#0F766E]" />
                Attach {mediaSubTab === 0 ? 'Photos' : 'Videos'}
              </button>
            </div>

            <input
              ref={attachInputRef}
              type="file"
              multiple
              accept={mediaSubTab === 0 ? 'image/*' : 'video/*'}
              onChange={handleAttachMedia}
              className="hidden"
            />

            {(selectionMode || activeSelectedMedia.length > 0) && (
              <div className="bg-[#F3EEFF] rounded-xl border border-[#DDD0FF] p-3 flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#553C8B]">{activeSelectedMedia.length} {mediaSubTab === 0 ? 'photo(s)' : 'video(s)'} selected</span>
                <button type="button" onClick={() => { setSelectionMode(false); setSelectedPhotos([]); setSelectedVideos([]); setMediaActionsOpen(false); }} className="px-2.5 py-1.5 text-xs font-semibold text-[#75658F]">Cancel</button>
              </div>
            )}

            {activeMediaFiles.length === 0 ? (
              <div className="py-12 text-center space-y-1">
                <p className="text-sm font-medium text-[#475467]">
                  No {mediaSubTab === 0 ? 'photos' : 'videos'} added yet
                </p>
                <p className="text-xs text-[#667085]">
                  Use GPS Camera or Attach to save media for {customer.name}.
                </p>
              </div>
            ) : gridMode ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {activeMediaFiles.map((uri, idx) => {
                  const resolved = resolvedUrls[uri];
                  const isSelected = activeSelectedMedia.includes(uri);
                  return (
                    <div
                      key={uri}
                      onTouchStart={() => startMediaLongPress(uri)}
                      onTouchEnd={cancelMediaLongPress}
                      onTouchMove={cancelMediaLongPress}
                      onContextMenu={(event) => event.preventDefault()}
                      onClick={() => {
                        if (longPressHandledRef.current) {
                          longPressHandledRef.current = false;
                          return;
                        }
                        if (selectionMode || activeSelectedMedia.length > 0) {
                          toggleMediaSelection(uri);
                        } else if (mediaSubTab === 0) {
                          const urls = activeMediaFiles
                            .map((u) => resolvedUrls[u]?.url)
                            .filter(Boolean) as string[];
                          setPhotoViewerState({ urls, index: idx });
                        } else if (resolved?.url) {
                          setVideoViewerUrl(resolved.url);
                        }
                      }}
                      className="bg-white rounded-xl border border-[#E4E7EC] p-2 cursor-pointer hover:border-[#0F766E]/50 transition-colors relative group"
                    >
                      <div className="h-32 rounded-lg overflow-hidden bg-[#F2F4F7] relative flex items-center justify-center">
                        {mediaSubTab === 0 && resolved?.url ? (
                          <img
                            src={resolved.url}
                            alt={resolved.name}
                            className="w-full h-full object-cover"
                          />
                        ) : mediaSubTab === 1 && resolved?.url ? (
                          <>
                            <video
                              src={resolved.url}
                              className="w-full h-full object-cover"
                              muted
                            />
                            <div className="absolute inset-0 flex items-center justify-center bg-black/25">
                              <Film className="w-8 h-8 text-white" />
                            </div>
                          </>
                        ) : (
                          <ImageIcon className="w-7 h-7 text-[#98A2B3]" />
                        )}
                        {isSelected && (
                          <div className="absolute inset-0 bg-black/45 flex items-center justify-center">
                            <CheckCircle2 className="w-8 h-8 text-[#10B981]" />
                          </div>
                        )}
                      </div>
                      <p className="mt-1.5 text-[11px] font-medium text-[#344054] truncate">
                        {resolved?.name || 'Media file'}
                      </p>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-xl border border-[#E4E7EC] divide-y divide-[#F2F4F7] overflow-hidden">
                {activeMediaFiles.map((uri, idx) => {
                  const resolved = resolvedUrls[uri];
                  const isSelected = activeSelectedMedia.includes(uri);
                  return (
                    <div
                      key={uri}
                      onTouchStart={() => startMediaLongPress(uri)}
                      onTouchEnd={cancelMediaLongPress}
                      onTouchMove={cancelMediaLongPress}
                      onContextMenu={(event) => event.preventDefault()}
                      onClick={() => {
                        if (longPressHandledRef.current) {
                          longPressHandledRef.current = false;
                          return;
                        }
                        if (selectionMode || activeSelectedMedia.length > 0) {
                          toggleMediaSelection(uri);
                        } else if (mediaSubTab === 0) {
                          const urls = activeMediaFiles
                            .map((u) => resolvedUrls[u]?.url)
                            .filter(Boolean) as string[];
                          setPhotoViewerState({ urls, index: idx });
                        } else if (resolved?.url) {
                          setVideoViewerUrl(resolved.url);
                        }
                      }}
                      className="p-3 flex items-center gap-3 cursor-pointer hover:bg-[#F7F8FA]"
                    >
                      <div className="w-12 h-12 rounded-lg overflow-hidden bg-[#F2F4F7] shrink-0 flex items-center justify-center">
                        {mediaSubTab === 0 && resolved?.url ? (
                          <img
                            src={resolved.url}
                            alt={resolved.name}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Film className="w-5 h-5 text-[#0F766E]" />
                        )}
                      </div>
                      <p className="flex-1 text-xs font-semibold text-[#0F172A] truncate">
                        {resolved?.name || 'Media file'}
                      </p>
                      {isSelected && <Check className="w-4 h-4 text-[#0F766E]" />}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {profileTab === 3 && (
          <CustomerChecklist
            customer={customer}
            onCustomerUpdate={onCustomerUpdate}
            onOpenDocumentPreview={(url, mimeType, name) =>
              setDocViewerState({ url, mimeType, name })
            }
          />
        )}

        {profileTab === 4 && (
          <div className="bg-white rounded-2xl border border-[#E4E7EC] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#0F172A]">Customer notes</h3>
              {noteSavedToast && (
                <span className="text-xs font-semibold text-[#047857]">{noteSavedToast}</span>
              )}
            </div>
            <textarea
              rows={10}
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              placeholder="Write all notes for this customer here..."
              className="w-full p-3.5 rounded-xl border border-[#D0D5DD] bg-[#F8FAFC] text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E] focus:bg-white"
            />
            <div className="flex flex-col sm:flex-row gap-3">
              <button
                type="button"
                onClick={handleSaveNotes}
                className="flex-1 py-2.5 px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-sm font-semibold transition-colors"
              >
                Save notes
              </button>
              <button
                type="button"
                onClick={handleShareNotes}
                className="flex-1 py-2.5 px-4 rounded-xl bg-white border border-[#E4E7EC] text-[#344054] hover:bg-[#F7F8FA] text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
              >
                <Share2 className="w-4 h-4 text-[#0F766E]" />
                Share Notes (.txt)
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Customize Navigation Modal */}
      {showNavSettings && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E4E7EC] max-w-sm w-full p-5 space-y-4 shadow-xl">
            <h4 className="text-base font-bold text-[#0F172A]">Customize profile tabs</h4>
            <p className="text-xs text-[#667085]">
              Choose which sections appear in the customer profile tab bar.
            </p>
            <div className="space-y-2.5">
              {PROFILE_TABS.map((tab) => {
                const checked = visibleTabs.includes(tab.id);
                return (
                  <label key={tab.id} className="flex items-center gap-2.5 text-sm text-[#0F172A] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        const next = e.target.checked
                          ? Array.from(new Set([...visibleTabs, tab.id]))
                          : visibleTabs.filter((x) => x !== tab.id);
                        if (next.length === 0) return;
                        setVisibleTabs(next);
                        localStorage.setItem(VISIBLE_TABS_KEY, JSON.stringify(next));
                        if (!next.includes(profileTab)) setProfileTab(next[0]);
                      }}
                      className="w-4 h-4 accent-[#0F766E]"
                    />
                    {tab.label}
                  </label>
                );
              })}
            </div>
            <div className="flex justify-between pt-2">
              <button
                type="button"
                onClick={() => {
                  const all = [3, 1, 2, 0, 4];
                  setVisibleTabs(all);
                  localStorage.setItem(VISIBLE_TABS_KEY, JSON.stringify(all));
                }}
                className="text-xs font-semibold text-[#0F766E] hover:underline"
              >
                Reset
              </button>
              <button
                type="button"
                onClick={() => setShowNavSettings(false)}
                className="px-4 py-2 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Selected Photos Confirmation */}
      {showDeleteMediaConfirm && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E4E7EC] max-w-sm w-full p-5 space-y-4 shadow-xl">
            <h4 className="text-base font-bold text-[#0F172A]">Delete selected photos?</h4>
            <p className="text-sm text-[#475467]">
              Permanently delete {selectedPhotos.length} selected photo(s) from this customer?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowDeleteMediaConfirm(false)}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-[#475467] hover:bg-[#F7F8FA]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteSelectedPhotos}
                className="px-4 py-2 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-semibold"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Customer Confirmation */}
      {showDeleteCustomerConfirm && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E4E7EC] max-w-sm w-full p-5 space-y-4 shadow-xl">
            <h4 className="text-base font-bold text-[#0F172A]">Delete customer?</h4>
            <p className="text-sm text-[#475467]">
              This will permanently remove {customer.name} and all saved media records.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowDeleteCustomerConfirm(false)}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-[#475467] hover:bg-[#F7F8FA]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  setShowDeleteCustomerConfirm(false);
                  await onDelete();
                }}
                className="px-4 py-2 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-semibold"
              >
                Delete customer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Profile Photo Crop Modal */}
      {showPhotoCrop && (
        <ProfilePhotoCropModal
          onClose={() => setShowPhotoCrop(false)}
          onSaveCropped={async (blob) => {
            const uri = await saveMediaBlob(blob, `profile_${Date.now()}.jpg`, 'image/jpeg');
            await onCustomerUpdate({ ...customer, photoUri: uri });
          }}
        />
      )}

      {/* GPS Camera Modal */}
      {showGpsCamera && (
        <GpsCameraModal
          customerName={customer.name}
          initialVideoMode={gpsCameraVideoMode}
          onPhotoCaptured={async (blob, fileName) => {
            const uri = await saveMediaBlob(blob, fileName, 'image/jpeg');
            const next = Array.from(new Set([...photoList, uri])).join('|');
            await onCustomerUpdate({ ...customer, photos: next });
          }}
          onVideoCaptured={async (blob, fileName) => {
            const uri = await saveMediaBlob(blob, fileName, blob.type || 'video/webm');
            const next = Array.from(new Set([...videoList, uri])).join('|');
            await onCustomerUpdate({ ...customer, videos: next });
          }}
        />
      )}

      {/* Photo / Video / Document Viewers */}
      {photoViewerState && (
        <PhotoViewerModal
          urls={photoViewerState.urls}
          currentIndex={photoViewerState.index}
          onChangeIndex={(index) => setPhotoViewerState({ ...photoViewerState, index })}
          onClose={() => setPhotoViewerState(null)}
        />
      )}

      {videoViewerUrl && (
        <VideoViewerModal url={videoViewerUrl} onClose={() => setVideoViewerUrl(null)} />
      )}

      {docViewerState && (
        <DocumentViewerModal
          url={docViewerState.url}
          mimeType={docViewerState.mimeType}
          name={docViewerState.name}
          onClose={() => setDocViewerState(null)}
        />
      )}
    </div>
  );
};

const ProfileRow: React.FC<{ label: string; value?: string; mono?: boolean }> = ({
  label,
  value,
  mono,
}) => (
  <div className="py-2.5 flex items-start gap-4 text-xs sm:text-sm">
    <span className="w-36 sm:w-48 shrink-0 text-[#667085]">{label}</span>
    <span
      className={`flex-1 font-medium text-[#0F172A] break-words ${
        mono ? 'font-mono-nums' : ''
      }`}
    >
      {value?.trim() ? value : '—'}
    </span>
  </div>
);
