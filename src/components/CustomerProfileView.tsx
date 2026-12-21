import React, { useEffect, useMemo, useRef, useState } from 'react';
import { jsPDF } from 'jspdf';
import {
  ArrowLeft,
  Camera,
  Check,
  CheckCircle2,
  ClipboardList,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Film,
  Grid,
  Image as ImageIcon,
  List,
  Loader2,
  Minimize2,
  Move,
  Pencil,
  Plus,
  RefreshCw,
  Share2,
  StickyNote,
  Trash2,
  User,
  Video,
  X,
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
  renameMediaRecord,
  resolveMediaUrl,
  saveMediaBlob,
  updateMediaBlob,
} from '../services/db';
import { compressPhotoBlob } from '../services/mediaCompressor';
import {
  PHOTO_COMPRESSION_PRESETS,
  buildCompressedFileName,
  computeSizeReductionStats,
  formatFileSize,
  parseTargetSizeKb,
  type CompressionPresetId,
} from '../utils/mediaCompression';
import {
  duplicateMedia,
  getExtraDocsData,
  makeExtraDocId,
  saveExtraDocsData,
} from '../services/extraDocs';
import { exportCustomerProfilePdf } from '../services/pdfExport';
import {
  formatLoanAmountDisplay,
  getCustomerInitials,
  normalizeCustomerStatus,
} from '../utils/customerFilter';
import {
  downloadDocumentBlob,
  downloadMultipleOrganizedBlobs,
  shareMultipleMediaBlobs,
} from '../utils/documentShare';
import {
  formatSavedFolderMessage,
  type DownloadFolderContext,
} from '../utils/customerFolderPath';
import {
  normalizeRenamedFilename,
  useLongPressController,
} from '../utils/fileActions';
import { collectIdentityDocUrisForPerson } from '../utils/idCardExtractor';
import { isMarriedStatus, normalizeMaritalStatus } from '../utils/customerFormHelpers';
import { isPdfFile } from '../utils/pdfEditorHelpers';
import { scanIdentityNumbersFromDocs } from '../services/idDocScanner';
import { CustomerChecklist } from './CustomerChecklist';
import { PdfEditorModal } from './PdfEditorModal';
import { RenameModal, type FileMenuAction } from './FileActionMenu';
import { RightSideActionDrawer } from './RightSideActionDrawer';
import { TransferDestinationSheet } from './TransferDestinationSheet';
import type {
  TransferDestinationOption,
  TransferScopeTab,
} from '../utils/transferDestinationHelper';
import {
  clampDocumentIndex,
  inferDocumentMimeType,
  nextSelectionAfterSelectAll,
  nextSelectionAfterToggle,
  type DocumentPreviewPlaylist,
} from '../utils/multiDocumentNav';
import { GpsCameraModal } from './GpsCameraModal';
import { ProfilePhotoCropModal } from './ProfilePhotoCropModal';
import { buildProfilePhotoOptions } from '../utils/photoCropHelpers';
import {
  DocumentViewerModal,
  PhotoViewerModal,
  VideoViewerModal,
} from './MediaViewers';
import { DraggableProfileTabs } from './DraggableProfileTabs';
import { PhoneCallButton } from './PhoneCallButton';
import { RichTextNotesEditor } from './RichTextNotesEditor';
import { htmlNotesToPlainText, sanitizeNotesForStorage } from '../utils/notesFormatting';
import {
  DEFAULT_PROFILE_TAB_ORDER,
  TAB_ORDER_STORAGE_KEY,
  VISIBLE_TABS_STORAGE_KEY,
  loadProfileTabState,
  moveVisibleTab,
  normalizeVisibleTabs,
} from '../utils/profileTabs';
import { useLanguage } from '../contexts/LanguageContext';
import type { TranslationKey } from '../utils/i18n';
import {
  getOrderedPersonIndices,
  getPersonRoleInfo,
  getPersonTabDisplay,
  getTaggedApplicantSummary,
  normalizePrimaryApplicantIndex,
  setPersonPhotoUri,
} from '../utils/swapApplicant';
import { PersonSelectorDropdown, type PersonSelectorOption } from './PersonSelectorDropdown';
import { BACK_PRIORITY, useBackHandler } from '../utils/backNavigation';


async function convertImageBlobToJpeg(blob: Blob): Promise<{ blob: Blob; dataUrl: string; width: number; height: number }> {
  const objectUrl = URL.createObjectURL(blob);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('One of the selected photos could not be opened.'));
      image.src = objectUrl;
    });
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    if (!width || !height) throw new Error('Selected photo has invalid dimensions.');
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Photo conversion is not supported on this device.');
    context.fillStyle = '#FFFFFF';
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    const jpegBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((value) => value ? resolve(value) : reject(new Error('Could not convert photo to JPG.')), 'image/jpeg', 0.92);
    });
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Could not prepare photo.'));
      reader.onerror = () => reject(new Error('Could not read converted photo.'));
      reader.readAsDataURL(jpegBlob);
    });
    return { blob: jpegBlob, dataUrl, width, height };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

interface CustomerProfileViewProps {
  customer: Customer;
  customers?: Customer[];
  onBack: () => void;
  onEdit: () => void;
  onDelete: () => Promise<void>;
  onCustomerUpdate: (updated: Customer) => Promise<void>;
  onRequestStatusChange?: (customer: Customer, status: CustomerStatus) => Promise<void> | void;
}

const PROFILE_TABS: Array<{ id: number; labelKey: TranslationKey; icon: typeof ClipboardList }> = [
  { id: 3, labelKey: 'profile.tab.documents', icon: ClipboardList },
  { id: 1, labelKey: 'profile.tab.photos', icon: ImageIcon },
  { id: 2, labelKey: 'profile.tab.videos', icon: Video },
  { id: 0, labelKey: 'profile.tab.details', icon: User },
  { id: 4, labelKey: 'profile.tab.notes', icon: StickyNote },
];

const PROFILE_TAB_BY_ID = new Map(PROFILE_TABS.map((tab) => [tab.id, tab]));

export const CustomerProfileView: React.FC<CustomerProfileViewProps> = ({
  customer,
  customers = [],
  onBack,
  onEdit,
  onDelete,
  onCustomerUpdate,
  onRequestStatusChange,
}) => {
  const { t } = useLanguage();
  const initialTabLayout = useMemo(
    () =>
      loadProfileTabState(
        typeof window !== 'undefined' ? localStorage.getItem(TAB_ORDER_STORAGE_KEY) : null,
        typeof window !== 'undefined' ? localStorage.getItem(VISIBLE_TABS_STORAGE_KEY) : null
      ),
    []
  );

  const [tabOrder, setTabOrder] = useState<number[]>(() => initialTabLayout.tabOrder);
  const [visibleTabs, setVisibleTabs] = useState<number[]>(() => initialTabLayout.visibleTabs);

  const [profileTab, setProfileTab] = useState<number>(() => initialTabLayout.visibleTabs[0] ?? 3);
  const [tabSlideDir, setTabSlideDir] = useState<'right' | 'left'>('right');
  const [showNavSettings, setShowNavSettings] = useState(false);

  const persistTabLayout = (nextOrder: number[], nextVisible: number[]) => {
    setTabOrder(nextOrder);
    setVisibleTabs(nextVisible);
    try {
      localStorage.setItem(TAB_ORDER_STORAGE_KEY, JSON.stringify(nextOrder));
      localStorage.setItem(VISIBLE_TABS_STORAGE_KEY, JSON.stringify(nextVisible));
    } catch {
      // ignore storage errors
    }
  };

  const orderedAllTabs = useMemo(
    () =>
      tabOrder
        .map((id) => PROFILE_TAB_BY_ID.get(id))
        .filter((tab): tab is (typeof PROFILE_TABS)[number] => Boolean(tab)),
    [tabOrder]
  );

  const orderedVisibleTabItems = useMemo(
    () =>
      visibleTabs
        .map((id) => PROFILE_TAB_BY_ID.get(id))
        .filter((tab): tab is (typeof PROFILE_TABS)[number] => Boolean(tab))
        .map((tab) => ({ id: tab.id, label: t(tab.labelKey) })),
    [visibleTabs, t]
  );

  const handleReorderTab = (draggedTabId: number, targetIndex: number) => {
    const next = moveVisibleTab(tabOrder, visibleTabs, draggedTabId, targetIndex);
    persistTabLayout(next.tabOrder, next.visibleTabs);
  };

  const switchProfileTab = (nextTabId: number) => {
    if (nextTabId === profileTab) return;
    const currentIdx = visibleTabs.indexOf(profileTab);
    const nextIdx = visibleTabs.indexOf(nextTabId);
    setTabSlideDir(nextIdx >= currentIdx ? 'right' : 'left');
    setProfileTab(nextTabId);
  };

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

  const primaryApplicantIndex = useMemo(
    () => normalizePrimaryApplicantIndex(details.primaryApplicantIndex, coApplicants.length),
    [details.primaryApplicantIndex, coApplicants.length]
  );

  const orderedPersonIndices = useMemo(
    () => getOrderedPersonIndices(coApplicants.length, primaryApplicantIndex),
    [coApplicants.length, primaryApplicantIndex]
  );

  const taggedApplicant = useMemo(() => getTaggedApplicantSummary(customer), [customer]);

  // Application profile person tab (defaults to whichever slot holds the Applicant tag)
  const [selectedPersonIdx, setSelectedPersonIdx] = useState<number>(primaryApplicantIndex);

  // Media state
  const [gridMode, setGridMode] = useState(true);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedPhotos, setSelectedPhotos] = useState<string[]>([]);
  const [selectedVideos, setSelectedVideos] = useState<string[]>([]);
  const [showDeleteMediaConfirm, setShowDeleteMediaConfirm] = useState(false);
  const [pendingDeleteUris, setPendingDeleteUris] = useState<string[] | null>(null);
  const [renameMediaTarget, setRenameMediaTarget] = useState<{ uri: string; name: string } | null>(null);
  const [mediaTransferState, setMediaTransferState] = useState<{
    uris: string[];
    mode: 'copy' | 'move';
  } | null>(null);
  const [mediaTransferTarget, setMediaTransferTarget] = useState('');
  const [mediaActionBusy, setMediaActionBusy] = useState(false);
  const [mediaToast, setMediaToast] = useState('');
  const [showDeleteCustomerConfirm, setShowDeleteCustomerConfirm] = useState(false);

  // Camera & photo crop modals
  const [photoCropSlot, setPhotoCropSlot] = useState<number | null>(null);
  const [showGpsCamera, setShowGpsCamera] = useState(false);
  const [gpsCameraVideoMode, setGpsCameraVideoMode] = useState(false);

  // Viewers
  const [photoViewerState, setPhotoViewerState] = useState<{
    urls: string[];
    index: number;
  } | null>(null);
  const [videoViewerState, setVideoViewerState] = useState<{ url: string; name: string } | null>(null);
  const [docViewerState, setDocViewerState] = useState<{
    url: string;
    mimeType: string;
    name: string;
    mediaUri: string;
    folderContext?: DownloadFolderContext;
    playlist?: DocumentPreviewPlaylist;
  } | null>(null);
  const [editingPdf, setEditingPdf] = useState<{
    uri: string;
    name: string;
    blob: Blob;
    folderContext?: DownloadFolderContext;
    playlist?: DocumentPreviewPlaylist;
  } | null>(null);
  const [docSwitching, setDocSwitching] = useState(false);

  const openDocumentEntry = async (
    url: string,
    mimeType: string,
    name: string,
    mediaUri: string,
    folderContext?: DownloadFolderContext,
    playlist?: DocumentPreviewPlaylist
  ) => {
    const resolvedFolder: DownloadFolderContext = folderContext ?? {
      customerName: customer.name.trim() || 'Customer',
      category: 'Documents',
    };
    if (isPdfFile(name, mimeType)) {
      const record = await getMediaRecord(mediaUri);
      if (!record) {
        flashMediaToast('Could not open this PDF file.');
        return;
      }
      setDocViewerState(null);
      setEditingPdf({
        uri: mediaUri,
        name,
        blob: record.blob,
        folderContext: resolvedFolder,
        playlist,
      });
      return;
    }
    setEditingPdf(null);
    setDocViewerState({
      url,
      mimeType,
      name,
      mediaUri,
      folderContext: resolvedFolder,
      playlist,
    });
  };

  const handleSelectDocumentPlaylistIndex = async (
    playlist: DocumentPreviewPlaylist,
    nextIndex: number,
    folderContext?: DownloadFolderContext
  ) => {
    if (docSwitching || playlist.files.length <= 1) return;
    const safeIdx = clampDocumentIndex(nextIndex, playlist.files.length);
    const target = playlist.files[safeIdx];
    if (!target) return;
    setDocSwitching(true);
    try {
      const nextPlaylist: DocumentPreviewPlaylist = {
        ...playlist,
        activeIndex: safeIdx,
      };
      const resolved = await resolveMediaUrl(target.uri);
      if (!resolved) {
        flashMediaToast('Could not load that document file.');
        return;
      }
      await openDocumentEntry(
        resolved.url,
        resolved.mimeType,
        target.name,
        target.uri,
        folderContext,
        nextPlaylist
      );
    } catch (err) {
      flashMediaToast(err instanceof Error ? err.message : 'Could not switch document.');
    } finally {
      setDocSwitching(false);
    }
  };

  // Notes state
  const [noteDraft, setNoteDraft] = useState(customer.notes);
  const [noteSavedToast, setNoteSavedToast] = useState('');

  useEffect(() => {
    setNoteDraft(customer.notes || '');
  }, [customer.id, customer.notes]);

  // Resolved URLs map for idb:// media
  const [resolvedUrls, setResolvedUrls] = useState<
    Record<string, { url: string; name: string; size: number }>
  >({});
  const [mediaVersion, setMediaVersion] = useState(0);
  const [photoCompressState, setPhotoCompressState] = useState<{
    uris: string[];
    preset: CompressionPresetId;
    targetSizeKb: string;
    busy: boolean;
    saving: boolean;
    progress: string;
    error: string;
    results: Array<{
      uri: string;
      originalName: string;
      compressedName: string;
      originalBytes: number;
      compressedBytes: number;
      blob: Blob;
    }> | null;
  } | null>(null);
  const attachInputRef = useRef<HTMLInputElement | null>(null);
  const longPress = useLongPressController();

  const flashMediaToast = (message: string) => {
    setMediaToast(message);
    window.setTimeout(() => {
      setMediaToast((prev) => (prev === message ? '' : prev));
    }, 3000);
  };

  // Unified device Back handler for CustomerProfileView.
  // Higher-priority layers (PDF Editor, Photo/Video/Doc Viewers, Photo Cropper, Customer Form,
  // Person Dropdown, and CustomerChecklist sub-layers) automatically run before this screen layer.
  useBackHandler(BACK_PRIORITY.SCREEN, () => {
    if (photoCompressState) {
      if (!photoCompressState.busy && !photoCompressState.saving) {
        setPhotoCompressState(null);
      }
      return true;
    }
    if (showGpsCamera) {
      setShowGpsCamera(false);
      return true;
    }
    if (renameMediaTarget) {
      setRenameMediaTarget(null);
      return true;
    }
    if (mediaTransferState) {
      setMediaTransferState(null);
      return true;
    }
    if (showNavSettings) {
      setShowNavSettings(false);
      return true;
    }
    if (showDeleteMediaConfirm) {
      setShowDeleteMediaConfirm(false);
      setPendingDeleteUris(null);
      return true;
    }
    if (showDeleteCustomerConfirm) {
      setShowDeleteCustomerConfirm(false);
      return true;
    }
    if (selectionMode || selectedPhotos.length > 0 || selectedVideos.length > 0) {
      setSelectionMode(false);
      setSelectedPhotos([]);
      setSelectedVideos([]);
      return true;
    }
    if (profileTab === 0 && selectedPersonIdx !== primaryApplicantIndex) {
      setSelectedPersonIdx(primaryApplicantIndex);
      return true;
    }
    const defaultTab = visibleTabs.includes(3) ? 3 : visibleTabs[0] ?? 3;
    if (profileTab !== defaultTab) {
      switchProfileTab(defaultTab);
      return true;
    }
    onBack();
    return true;
  });

  useEffect(() => {
    setSelectedPersonIdx(primaryApplicantIndex);
    // Reset to tagged primary applicant only when switching to a different customer
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customer.id]);

  useEffect(() => {
    setSelectionMode(false);
    setSelectedPhotos([]);
    setSelectedVideos([]);
    setPendingDeleteUris(null);
    setRenameMediaTarget(null);
    setMediaTransferState(null);
  }, [customer.id, profileTab]);

  const photoList = useMemo(
    () => customer.photos.split('|').filter(Boolean),
    [customer.photos]
  );
  const videoList = useMemo(
    () => customer.videos.split('|').filter(Boolean),
    [customer.videos]
  );

  const coApplicantPhotoUris = useMemo(
    () => coApplicants.map((co) => co.photoUri || '').filter(Boolean),
    [coApplicants]
  );

  // Resolve all media URLs for person avatars, photos, and videos
  useEffect(() => {
    const uris = [customer.photoUri, ...coApplicantPhotoUris, ...photoList, ...videoList].filter(Boolean);
    let cancelled = false;
    Promise.all(
      uris.map(async (uri) => {
        const res = await resolveMediaUrl(uri);
        return res ? ([uri, { url: res.url, name: res.name, size: res.size }] as const) : null;
      })
    ).then((entries) => {
      if (cancelled) return;
      const map: Record<string, { url: string; name: string; size: number }> = {};
      entries.forEach((e) => {
        if (e) map[e[0]] = e[1];
      });
      setResolvedUrls(map);
    });
    return () => {
      cancelled = true;
    };
  }, [customer.photoUri, coApplicantPhotoUris, photoList, videoList, mediaVersion]);


  // Auto-fetch Aadhaar & PAN numbers from uploaded documents in Details tab
  const [identityScanning, setIdentityScanning] = useState(false);
  const [identityScanNote, setIdentityScanNote] = useState('');
  const [pendingIdentityResult, setPendingIdentityResult] = useState<{
    targetIdx: number;
    aadhaarNumber: string;
    panNumber: string;
  } | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const autoScannedKeysRef = useRef<Set<string>>(new Set());

  const personIdentityDocs = useMemo(
    () => collectIdentityDocUrisForPerson(details.documentChecklist, selectedPersonIdx),
    [details.documentChecklist, selectedPersonIdx]
  );

  const handleCopyField = async (key: string, value: string) => {
    if (!value.trim()) return;
    try {
      await navigator.clipboard.writeText(value.trim());
      setCopiedField(key);
      window.setTimeout(() => {
        setCopiedField((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      flashMediaToast('Could not copy to clipboard.');
    }
  };

  const fetchIdentityNumbersForSelectedPerson = async (manual = false) => {
    const targetIdx = selectedPersonIdx;
    const docs = collectIdentityDocUrisForPerson(details.documentChecklist, targetIdx);
    if (docs.aadhaarUris.length === 0 && docs.panUris.length === 0) {
      if (manual) setIdentityScanNote('Upload Aadhaar Card or PAN Card in Documents tab to fetch.');
      return;
    }

    setIdentityScanning(true);
    setIdentityScanNote('');
    setPendingIdentityResult(null);
    try {
      const result = await scanIdentityNumbersFromDocs({
        aadhaarUris: docs.aadhaarUris,
        panUris: docs.panUris,
      });
      const foundAadhaar = result.aadhaarNumber?.trim() || '';
      const foundPan = result.panNumber?.trim() || '';
      if (!foundAadhaar && !foundPan) {
        setIdentityScanNote('Could not detect a valid Aadhaar or PAN number. Please check the document and enter it manually if needed.');
        return;
      }
      setPendingIdentityResult({ targetIdx, aadhaarNumber: foundAadhaar, panNumber: foundPan });
      setIdentityScanNote('Review the detected numbers below. Nothing has been saved yet.');
    } catch {
      setIdentityScanNote('Could not read identity numbers from uploaded documents.');
    } finally {
      setIdentityScanning(false);
    }
  };

  const confirmIdentityNumbers = async () => {
    if (!pendingIdentityResult) return;
    const { targetIdx, aadhaarNumber, panNumber } = pendingIdentityResult;
    try {
      if (targetIdx === 0) {
        const nextDetails: ApplicationDetails = {
          ...details,
          ...(aadhaarNumber ? { aadhaarNumber } : {}),
          ...(panNumber ? { panNumber } : {}),
        };
        await onCustomerUpdate({ ...customer, applicationDetails: JSON.stringify(nextDetails) });
      } else {
        const coIdx = targetIdx - 1;
        const nextCoList = coApplicants.map((item, idx) =>
          idx === coIdx
            ? { ...item, ...(aadhaarNumber ? { aadhaarNumber } : {}), ...(panNumber ? { panNumber } : {}) }
            : item
        );
        if (!nextCoList[coIdx]) return;
        await onCustomerUpdate({ ...customer, coApplicantsJson: JSON.stringify(nextCoList) });
      }
      setPendingIdentityResult(null);
      setIdentityScanNote('Identity details saved after your confirmation.');
      flashMediaToast('Aadhaar / PAN details saved.');
    } catch {
      setIdentityScanNote('Could not save the confirmed identity details. Please try again.');
    }
  };

  const renderIdentityReview = () => {
    if (!pendingIdentityResult || pendingIdentityResult.targetIdx !== selectedPersonIdx) return null;
    return (
      <div className="mt-3 rounded-xl border border-[#99D6C9] bg-[#F0FDFA] p-3 space-y-2.5">
        <p className="text-xs font-bold text-[#0F766E]">Review detected identity details</p>
        {pendingIdentityResult.aadhaarNumber && (
          <div className="flex justify-between gap-2 text-xs">
            <span className="text-[#475467]">Aadhaar</span>
            <span className="font-mono font-semibold text-[#0F172A]">{pendingIdentityResult.aadhaarNumber}</span>
          </div>
        )}
        {pendingIdentityResult.panNumber && (
          <div className="flex justify-between gap-2 text-xs">
            <span className="text-[#475467]">PAN</span>
            <span className="font-mono font-semibold text-[#0F172A]">{pendingIdentityResult.panNumber}</span>
          </div>
        )}
        <p className="text-[11px] text-[#667085]">Verify these values against the uploaded document before saving.</p>
        <div className="flex gap-2">
          <button type="button" onClick={() => void confirmIdentityNumbers()} className="flex-1 rounded-lg bg-[#0F766E] px-3 py-2 text-xs font-bold text-white">
            Confirm &amp; Save
          </button>
          <button type="button" onClick={() => { setPendingIdentityResult(null); setIdentityScanNote('Detected values discarded.'); }} className="rounded-lg border border-[#D0D5DD] bg-white px-3 py-2 text-xs font-semibold text-[#475467]">
            Discard
          </button>
        </div>
      </div>
    );
  };

  useEffect(() => {
    setIdentityScanNote('');
    setPendingIdentityResult(null);
  }, [customer.id, selectedPersonIdx, profileTab]);

  useEffect(() => {
    if (profileTab !== 0) return;
    if (personIdentityDocs.aadhaarUris.length === 0 && personIdentityDocs.panUris.length === 0) return;

    const currentAadhaar =
      selectedPersonIdx === 0
        ? (details.aadhaarNumber || '').trim()
        : (coApplicants[selectedPersonIdx - 1]?.aadhaarNumber || '').trim();
    const currentPan =
      selectedPersonIdx === 0
        ? (details.panNumber || '').trim()
        : (coApplicants[selectedPersonIdx - 1]?.panNumber || '').trim();

    const needsAadhaar =
      personIdentityDocs.aadhaarUris.length > 0 &&
      (!currentAadhaar || currentAadhaar.toUpperCase().startsWith('XXXX'));
    const needsPan = personIdentityDocs.panUris.length > 0 && !currentPan;

    if (!needsAadhaar && !needsPan) return;

    const scanKey = `${customer.id}:${selectedPersonIdx}:${personIdentityDocs.signature}`;
    if (autoScannedKeysRef.current.has(scanKey)) return;
    autoScannedKeysRef.current.add(scanKey);

    void fetchIdentityNumbersForSelectedPerson(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    profileTab,
    customer.id,
    selectedPersonIdx,
    personIdentityDocs.signature,
    details.aadhaarNumber,
    details.panNumber,
    coApplicants,
  ]);

  const mediaSubTab = profileTab === 2 ? 1 : 0; // 0 = Photos, 1 = Videos
  const activeMediaFiles = mediaSubTab === 0 ? photoList : videoList;
  const activeSelectedMedia = mediaSubTab === 0 ? selectedPhotos : selectedVideos;

  const toggleMediaSelection = (uri: string) => {
    if (mediaSubTab === 0) {
      const next = nextSelectionAfterToggle(selectedPhotos, uri);
      setSelectedPhotos(next.items);
      setSelectionMode(next.active);
    } else {
      const next = nextSelectionAfterToggle(selectedVideos, uri);
      setSelectedVideos(next.items);
      setSelectionMode(next.active);
    }
  };

  const startHoldSelectMedia = (uri: string) => {
    setSelectionMode(true);
    if (mediaSubTab === 0) {
      setSelectedPhotos((prev) => (prev.includes(uri) ? prev : [...prev, uri]));
    } else {
      setSelectedVideos((prev) => (prev.includes(uri) ? prev : [...prev, uri]));
    }
  };

  const clearMediaSelection = () => {
    setSelectionMode(false);
    setSelectedPhotos([]);
    setSelectedVideos([]);
  };

  const handleAttachMedia = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(e.target.files || []);
    e.target.value = '';
    if (selectedFiles.length === 0) return;
    const incoming: string[] = [];
    for (const file of selectedFiles) {
      const mimeType = inferDocumentMimeType(file.name, file.type);
      const uri = await saveMediaBlob(file, file.name, mimeType);
      incoming.push(uri);
    }
    if (mediaSubTab === 0) {
      const next = Array.from(new Set([...photoList, ...incoming])).join('|');
      await onCustomerUpdate({ ...customer, photos: next });
    } else {
      const next = Array.from(new Set([...videoList, ...incoming])).join('|');
      await onCustomerUpdate({ ...customer, videos: next });
    }
  };

  const handleDownloadMediaUris = async (uris: string[], category: 'Photos' | 'Videos') => {
    if (uris.length === 0) return;
    setMediaActionBusy(true);
    try {
      const folderContext: DownloadFolderContext = {
        customerName: customer.name.trim() || 'Customer',
        category,
      };
      const items = [];
      for (let i = 0; i < uris.length; i++) {
        const rec = await getMediaRecord(uris[i]);
        if (rec) {
          items.push({
            blob: rec.blob,
            fileName: rec.name || `${category === 'Photos' ? 'Photo' : 'Video'}_${i + 1}`,
            mimeType: rec.mimeType,
            folderContext,
          });
        }
      }
      if (items.length === 0) return;
      const result = await downloadMultipleOrganizedBlobs(items, folderContext);
      flashMediaToast(
        formatSavedFolderMessage(result.destination, result.folderPath, result.count)
      );
    } catch (error) {
      flashMediaToast(error instanceof Error ? error.message : 'Could not download selected files.');
    } finally {
      setMediaActionBusy(false);
    }
  };

  const handleShareMediaUris = async (uris: string[]) => {
    if (uris.length === 0) return;
    setMediaActionBusy(true);
    try {
      const category = mediaSubTab === 0 ? 'Photos' : 'Videos';
      const items = [];
      for (const uri of uris) {
        const rec = await getMediaRecord(uri);
        if (rec) {
          items.push({ blob: rec.blob, fileName: rec.name, mimeType: rec.mimeType });
        }
      }
      if (items.length === 0) return;
      const outcome = await shareMultipleMediaBlobs(items, `${customer.name} Media`, {
        customerName: customer.name.trim() || 'Customer',
        category,
      });
      if (outcome === 'downloaded') {
        flashMediaToast('Saved to device — ready to share.');
      }
    } catch (error) {
      flashMediaToast(error instanceof Error ? error.message : 'Could not share selected files.');
    } finally {
      setMediaActionBusy(false);
    }
  };


  const handleSharePhotosAsPdf = async () => {
    if (selectedPhotos.length === 0 || mediaActionBusy) return;
    setMediaActionBusy(true);
    try {
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4', compress: true });
      const pageWidth = pdf.internal.pageSize.getWidth();
      const pageHeight = pdf.internal.pageSize.getHeight();
      const margin = 28;
      let added = 0;
      for (const uri of selectedPhotos) {
        const record = await getMediaRecord(uri);
        if (!record) continue;
        const photo = await convertImageBlobToJpeg(record.blob);
        if (added > 0) pdf.addPage();
        const scale = Math.min((pageWidth - margin * 2) / photo.width, (pageHeight - margin * 2) / photo.height);
        const width = photo.width * scale;
        const height = photo.height * scale;
        pdf.addImage(photo.dataUrl, 'JPEG', (pageWidth - width) / 2, (pageHeight - height) / 2, width, height, undefined, 'FAST');
        added += 1;
      }
      if (added === 0) throw new Error('Selected photos could not be loaded.');
      const safeCustomerName = (customer.name || 'Customer').replace(/[^A-Za-z0-9_-]/g, '_');
      const fileName = `${safeCustomerName}_Photos_${new Date().toISOString().slice(0, 10)}.pdf`;
      const outcome = await shareMultipleMediaBlobs(
        [{ blob: pdf.output('blob'), fileName, mimeType: 'application/pdf' }],
        `${customer.name} Photos (PDF)`,
        { customerName: customer.name.trim() || 'Customer', category: 'Photos' }
      );
      if (outcome === 'downloaded') flashMediaToast('PDF saved to device — ready to share.');
    } catch (error) {
      flashMediaToast(error instanceof Error ? error.message : 'Could not create PDF from selected photos.');
    } finally {
      setMediaActionBusy(false);
    }
  };

  const openPhotoCompressModal = (uris: string[]) => {
    if (uris.length === 0) return;
    setPhotoCompressState({
      uris,
      preset: 'balanced',
      targetSizeKb: '',
      busy: false,
      saving: false,
      progress: '',
      error: '',
      results: null,
    });
  };

  const handleRunPhotoCompression = async () => {
    if (!photoCompressState || photoCompressState.busy || photoCompressState.saving) return;
    const { uris, preset, targetSizeKb } = photoCompressState;
    const parsedTarget = parseTargetSizeKb(targetSizeKb);
    setPhotoCompressState((prev) =>
      prev ? { ...prev, busy: true, error: '', results: null, progress: `Compressing 1 of ${uris.length}…` } : null
    );
    try {
      const results: Array<{
        uri: string;
        originalName: string;
        compressedName: string;
        originalBytes: number;
        compressedBytes: number;
        blob: Blob;
      }> = [];
      for (let i = 0; i < uris.length; i++) {
        const uri = uris[i];
        setPhotoCompressState((prev) =>
          prev ? { ...prev, progress: `Compressing ${i + 1} of ${uris.length}…` } : null
        );
        const rec = await getMediaRecord(uri);
        if (!rec) continue;
        const compressedBlob = await compressPhotoBlob(rec.blob, {
          preset,
          targetSizeKb: parsedTarget,
        });
        results.push({
          uri,
          originalName: rec.name || resolvedUrls[uri]?.name || `Photo_${i + 1}.jpg`,
          compressedName: buildCompressedFileName(rec.name || `Photo_${i + 1}.jpg`, 'jpg'),
          originalBytes: rec.blob.size,
          compressedBytes: compressedBlob.size,
          blob: compressedBlob,
        });
      }
      if (results.length === 0) {
        throw new Error('Selected photos could not be loaded for compression.');
      }
      setPhotoCompressState((prev) =>
        prev ? { ...prev, busy: false, progress: '', results } : null
      );
    } catch (error) {
      setPhotoCompressState((prev) =>
        prev
          ? {
              ...prev,
              busy: false,
              progress: '',
              error: error instanceof Error ? error.message : 'Could not reduce photo size.',
            }
          : null
      );
    }
  };

  const handleApplyPhotoCompression = async (mode: 'original' | 'new') => {
    if (!photoCompressState?.results || photoCompressState.saving) return;
    const items = photoCompressState.results;
    setPhotoCompressState((prev) => (prev ? { ...prev, saving: true, error: '' } : null));
    try {
      const totalOriginal = items.reduce((sum, item) => sum + item.originalBytes, 0);
      const totalCompressed = items.reduce((sum, item) => sum + item.compressedBytes, 0);
      const stats = computeSizeReductionStats(totalOriginal, totalCompressed);

      if (mode === 'original') {
        for (const item of items) {
          const updatedName = item.originalName.replace(/\.[^.]+$/, '') + '.jpg';
          await updateMediaBlob(item.uri, item.blob, updatedName, 'image/jpeg');
        }
        setMediaVersion((v) => v + 1);
        setPhotoViewerState(null);
        setPhotoCompressState(null);
        clearMediaSelection();
        flashMediaToast(
          `Reduced ${items.length} photo${items.length > 1 ? 's' : ''} (${formatFileSize(totalOriginal)} → ${formatFileSize(totalCompressed)}${
            stats.isSmaller ? `, ${stats.savedPercent}% smaller` : ''
          }).`
        );
      } else {
        const addedUris: string[] = [];
        for (const item of items) {
          const newUri = await saveMediaBlob(item.blob, item.compressedName, 'image/jpeg');
          addedUris.push(newUri);
        }
        const nextPhotos = Array.from(new Set([...photoList, ...addedUris])).join('|');
        await onCustomerUpdate({ ...customer, photos: nextPhotos });
        setPhotoCompressState(null);
        clearMediaSelection();
        flashMediaToast(
          `Saved ${addedUris.length} compressed photo${addedUris.length > 1 ? 's' : ''} (${formatFileSize(totalCompressed)}).`
        );
      }
    } catch (error) {
      setPhotoCompressState((prev) =>
        prev
          ? {
              ...prev,
              saving: false,
              error: error instanceof Error ? error.message : 'Could not save compressed photo.',
            }
          : null
      );
    }
  };

  const handleRenameMedia = async (requestedName: string) => {
    if (!renameMediaTarget) return;
    const normalized = normalizeRenamedFilename(renameMediaTarget.name, requestedName);
    setMediaActionBusy(true);
    try {
      const updated = await renameMediaRecord(renameMediaTarget.uri, normalized);
      if (updated) {
        setResolvedUrls((prev) => {
          const cur = prev[renameMediaTarget.uri];
          if (!cur) return prev;
          return { ...prev, [renameMediaTarget.uri]: { ...cur, name: updated } };
        });
        flashMediaToast(`Renamed to ${updated}`);
      }
      setRenameMediaTarget(null);
    } finally {
      setMediaActionBusy(false);
    }
  };

  const handleTransferMedia = async () => {
    if (!mediaTransferState || !mediaTransferTarget || mediaTransferState.uris.length === 0) return;
    setMediaActionBusy(true);
    try {
      const { uris, mode } = mediaTransferState;
      if (mediaTransferTarget.startsWith('__extraDocs::')) {
        const folderValue = mediaTransferTarget.slice('__extraDocs::'.length);
        const folderId = folderValue === '__root__' ? null : folderValue;
        const extraData = getExtraDocsData();
        const added = [];
        for (const uri of uris) {
          const rec = await getMediaRecord(uri);
          const name = rec?.name || resolvedUrls[uri]?.name || 'Media_file';
          const targetUri = mode === 'copy' ? await duplicateMedia(uri, name) : uri;
          added.push({
            id: makeExtraDocId(),
            folderId,
            name,
            uri: targetUri,
            source: `From ${customer.name}`,
            createdAt: Date.now(),
          });
        }
        saveExtraDocsData({ ...extraData, files: [...extraData.files, ...added] });
      } else if (mediaTransferTarget.startsWith('__customer::')) {
        const destId = Number(mediaTransferTarget.slice('__customer::'.length));
        const destCustomer = customers.find((c) => c.id === destId);
        if (!destCustomer) return;
        const transferredUris: string[] = [];
        for (const uri of uris) {
          const rec = await getMediaRecord(uri);
          const name = rec?.name || resolvedUrls[uri]?.name || 'Media_file';
          transferredUris.push(mode === 'copy' ? await duplicateMedia(uri, name) : uri);
        }
        if (mediaSubTab === 0) {
          const destPhotos = destCustomer.photos.split('|').filter(Boolean);
          await onCustomerUpdate({
            ...destCustomer,
            photos: Array.from(new Set([...destPhotos, ...transferredUris])).join('|'),
          });
        } else {
          const destVideos = destCustomer.videos.split('|').filter(Boolean);
          await onCustomerUpdate({
            ...destCustomer,
            videos: Array.from(new Set([...destVideos, ...transferredUris])).join('|'),
          });
        }
      }

      if (mode === 'move') {
        const removeSet = new Set(uris);
        if (mediaSubTab === 0) {
          const remaining = photoList.filter((u) => !removeSet.has(u)).join('|');
          await onCustomerUpdate({ ...customer, photos: remaining });
        } else {
          const remaining = videoList.filter((u) => !removeSet.has(u)).join('|');
          await onCustomerUpdate({ ...customer, videos: remaining });
        }
      }

      flashMediaToast(
        `${mode === 'copy' ? 'Copied' : 'Moved'} ${uris.length} ${mediaSubTab === 0 ? 'photo(s)' : 'video(s)'}.`
      );
      setMediaTransferState(null);
      setMediaTransferTarget('');
      clearMediaSelection();
    } finally {
      setMediaActionBusy(false);
    }
  };

  const handleConfirmDeleteMedia = async () => {
    const targets = pendingDeleteUris ?? activeSelectedMedia;
    if (targets.length === 0) {
      setShowDeleteMediaConfirm(false);
      setPendingDeleteUris(null);
      return;
    }
    const toDelete = new Set(targets);
    for (const uri of toDelete) {
      await deleteMediaRecord(uri);
    }
    if (mediaSubTab === 0) {
      const remaining = photoList.filter((u) => !toDelete.has(u)).join('|');
      await onCustomerUpdate({ ...customer, photos: remaining });
    } else {
      const remaining = videoList.filter((u) => !toDelete.has(u)).join('|');
      await onCustomerUpdate({ ...customer, videos: remaining });
    }
    setPendingDeleteUris(null);
    clearMediaSelection();
    setShowDeleteMediaConfirm(false);
    flashMediaToast(`Deleted ${targets.length} item(s).`);
  };

  const handleSaveNotes = async () => {
    const cleanNotes = sanitizeNotesForStorage(noteDraft);
    setNoteDraft(cleanNotes);
    await onCustomerUpdate({ ...customer, notes: cleanNotes });
    setNoteSavedToast('Notes saved');
    window.setTimeout(() => setNoteSavedToast(''), 2500);
  };

  const handleShareNotes = async () => {
    const plainNotes = htmlNotesToPlainText(noteDraft);
    const fileName = `${customer.name || 'Customer'}-notes.txt`;
    const blob = new Blob([plainNotes], { type: 'text/plain;charset=utf-8' });
    if (navigator.share) {
      try {
        await navigator.share({ title: fileName, text: plainNotes });
        return;
      } catch {
        // fallback to download
      }
    }
    await downloadDocumentBlob(blob, fileName, 'text/plain', {
      customerName: customer.name.trim() || 'Customer',
      category: 'Documents',
    });
  };

  const avatarUrl = taggedApplicant.photoUri ? resolvedUrls[taggedApplicant.photoUri]?.url : undefined;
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

  const mediaTransferOptions = useMemo((): TransferDestinationOption[] => {
    const extraData = getExtraDocsData();
    const list: TransferDestinationOption[] = [
      {
        value: '__extraDocs::__root__',
        title: 'All Extra Documents',
        subtitle: 'Extra Docs library',
        groupId: 'extraDocs',
        groupLabel: 'Extra Documents',
        scopeId: 'extra',
        kind: 'extra_doc',
        searchText: 'Extra Documents All Documents',
      },
      ...extraData.folders.map((folder): TransferDestinationOption => ({
        value: `__extraDocs::${folder.id}`,
        title: folder.name,
        subtitle: 'Extra Documents folder',
        groupId: 'extraDocs',
        groupLabel: 'Extra Documents',
        scopeId: 'extra',
        kind: 'extra_doc',
        searchText: `Extra Documents ${folder.name}`,
      })),
    ];

    const mediaLabel = mediaSubTab === 0 ? 'Photos' : 'Videos';
    customers
      .filter((c) => c.id !== customer.id)
      .forEach((other) => {
        list.push({
          value: `__customer::${other.id}`,
          title: other.name,
          subtitle: `${other.mobile || 'No mobile'} · ${mediaLabel}`,
          groupId: 'otherCustomers',
          groupLabel: `Other Customer ${mediaLabel}`,
          scopeId: 'customers',
          kind: 'customer_media',
          searchText: `${other.name} ${other.mobile || ''} ${other.loanType || ''}`,
        });
      });

    return list;
  }, [customers, customer.id, mediaSubTab, mediaTransferState]);

  const mediaTransferScopes = useMemo((): TransferScopeTab[] => {
    const hasOthers = customers.some((c) => c.id !== customer.id);
    if (!hasOthers) return [];
    return [
      { id: 'all', label: 'All' },
      { id: 'customers', label: 'Other Customers' },
      { id: 'extra', label: 'Extra Docs' },
    ];
  }, [customers, customer.id]);

  const customerProfileActions: FileMenuAction[] = [
    {
      id: 'profile-edit',
      label: 'Edit Customer',
      icon: <Pencil className="w-4 h-4" />,
      onClick: onEdit,
    },
    {
      id: 'profile-export-pdf',
      label: t('profile.exportPdf'),
      icon: <FileSpreadsheet className="w-4 h-4" />,
      onClick: () => exportCustomerProfilePdf(customer),
    },
    {
      id: 'profile-delete',
      label: 'Delete Customer',
      icon: <Trash2 className="w-4 h-4" />,
      danger: true,
      dividerBefore: true,
      onClick: () => setShowDeleteCustomerConfirm(true),
    },
  ];

  const mediaDrawerActions: FileMenuAction[] = [
    {
      id: 'toggle-select',
      label: selectionMode || activeSelectedMedia.length > 0 ? 'Exit selection' : 'Select items',
      icon: <Check className="w-4 h-4" />,
      disabled: activeMediaFiles.length === 0,
      onClick: () => {
        if (selectionMode || activeSelectedMedia.length > 0) {
          clearMediaSelection();
        } else {
          setSelectionMode(true);
        }
      },
    },
    {
      id: 'toggle-view',
      label: gridMode ? 'List view' : 'Grid view',
      icon: gridMode ? <List className="w-4 h-4" /> : <Grid className="w-4 h-4" />,
      onClick: () => setGridMode((v) => !v),
    },
    ...(mediaSubTab === 0 && photoList.length > 0
      ? [
          {
            id: 'reduce-photo-size',
            label:
              activeSelectedMedia.length > 0
                ? `Reduce photo size (${activeSelectedMedia.length})`
                : 'Reduce photo size',
            icon: <Minimize2 className="w-4 h-4" />,
            onClick: () => {
              const targets =
                activeSelectedMedia.length > 0 ? [...activeSelectedMedia] : [...photoList];
              openPhotoCompressModal(targets);
            },
          },
        ]
      : []),
    ...(activeSelectedMedia.length > 0
      ? [
          {
            id: 'bulk-copy',
            label: 'Copy selected',
            icon: <Copy className="w-4 h-4" />,
            dividerBefore: true,
            onClick: () => {
              setMediaTransferTarget('');
              setMediaTransferState({ uris: [...activeSelectedMedia], mode: 'copy' });
            },
          },
          {
            id: 'bulk-move',
            label: 'Move selected',
            icon: <Move className="w-4 h-4" />,
            onClick: () => {
              setMediaTransferTarget('');
              setMediaTransferState({ uris: [...activeSelectedMedia], mode: 'move' });
            },
          },
          {
            id: 'bulk-share',
            label: `Share (${activeSelectedMedia.length})`,
            icon: <Share2 className="w-4 h-4" />,
            dividerBefore: true,
            disabled: mediaActionBusy,
            onClick: () => void handleShareMediaUris(activeSelectedMedia),
          },
          ...(mediaSubTab === 0
            ? [
                {
                  id: 'bulk-share-pdf',
                  label: mediaActionBusy ? 'Preparing PDF…' : 'Share as PDF',
                  icon: <FileText className="w-4 h-4" />,
                  disabled: mediaActionBusy,
                  onClick: () => void handleSharePhotosAsPdf(),
                },
              ]
            : []),
          {
            id: 'bulk-download',
            label: 'Download selected',
            icon: <Download className="w-4 h-4" />,
            disabled: mediaActionBusy,
            onClick: () =>
              void handleDownloadMediaUris(
                activeSelectedMedia,
                mediaSubTab === 0 ? 'Photos' : 'Videos'
              ),
          },
          ...(activeSelectedMedia.length === 1
            ? [
                {
                  id: 'bulk-rename',
                  label: 'Rename',
                  icon: <Pencil className="w-4 h-4" />,
                  onClick: () => {
                    const uri = activeSelectedMedia[0];
                    setRenameMediaTarget({
                      uri,
                      name: resolvedUrls[uri]?.name || 'Media_file',
                    });
                  },
                },
              ]
            : []),
          {
            id: 'bulk-delete',
            label: 'Delete selected',
            icon: <Trash2 className="w-4 h-4" />,
            danger: true,
            dividerBefore: true,
            onClick: () => {
              setPendingDeleteUris([...activeSelectedMedia]);
              setShowDeleteMediaConfirm(true);
            },
          },
        ]
      : []),
  ];

  const isBlockingOverlayOpen =
    showGpsCamera ||
    photoCropSlot !== null ||
    Boolean(photoViewerState) ||
    Boolean(videoViewerState) ||
    Boolean(docViewerState) ||
    Boolean(editingPdf) ||
    Boolean(mediaTransferState) ||
    Boolean(photoCompressState) ||
    Boolean(renameMediaTarget) ||
    showDeleteMediaConfirm ||
    showDeleteCustomerConfirm;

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
          <span>{t('profile.title')}</span>
        </button>

        <div className="flex items-center gap-1.5 sm:gap-2 relative shrink-0">
          <button
            type="button"
            onClick={onEdit}
            aria-label={`Edit ${customer.name}`}
            title={t('dash.edit')}
            className="min-h-[40px] min-w-[40px] sm:px-3 rounded-xl bg-white border border-[#E4E7EC] text-[#344054] hover:border-[#0F766E]/40 hover:text-[#0F766E] flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors"
          >
            <Pencil className="w-4 h-4" />
            <span className="hidden sm:inline">{t('dash.edit')}</span>
          </button>
          <button
            type="button"
            onClick={() => exportCustomerProfilePdf(customer)}
            className="min-h-[40px] px-2.5 sm:px-3.5 rounded-xl bg-white border border-[#E4E7EC] text-[#0F766E] hover:bg-[#F0FDFA] hover:border-[#99F6E4] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <FileSpreadsheet className="w-4 h-4 shrink-0" />
            <span>{t('profile.exportPdf')}</span>
          </button>
        </div>
      </div>

      {/* Redesigned Profile Header Card with 3-Column Financial Summary Strip */}
      <div className="bg-white rounded-2xl border border-[#E4E7EC] overflow-hidden">
        <div className="p-4 sm:p-5 flex items-center gap-4">
          <button
            type="button"
            data-testid="profile-header-avatar"
            data-photo-uri={taggedApplicant.photoUri}
            onClick={() => setPhotoCropSlot(primaryApplicantIndex)}
            className="relative shrink-0 group focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E] focus-visible:ring-offset-2 rounded-full"
            title="Update profile photo"
          >
            <span className="w-14 h-14 rounded-full bg-[#334155] text-white overflow-hidden flex items-center justify-center ring-2 ring-[#E4E7EC] group-hover:ring-[#0F766E]/40 transition-all text-base font-bold relative">
              {avatarUrl ? (
                <img src={avatarUrl} alt={taggedApplicant.name || customer.name} className="w-full h-full object-cover" />
              ) : (
                <span>{getCustomerInitials(taggedApplicant.name || customer.name)}</span>
              )}
              <span className="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                <Camera className="w-4 h-4 text-white" />
              </span>
            </span>
            <span
              aria-hidden="true"
              className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-[#0F766E] text-white border-2 border-white shadow-sm flex items-center justify-center group-hover:bg-[#115E59] transition-colors"
            >
              <Camera className="w-2.5 h-2.5" />
            </span>
          </button>

          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-bold text-lg text-[#0F172A] truncate leading-tight">
                {taggedApplicant.name || customer.name}
              </h2>
              <select
                value={customer.status}
                onChange={(e) => {
                  const nextStatus = e.target.value as CustomerStatus;
                  if (onRequestStatusChange) {
                    void onRequestStatusChange(customer, nextStatus);
                  } else {
                    void onCustomerUpdate({ ...customer, status: nextStatus });
                  }
                }}
                aria-label={`Status for ${taggedApplicant.name || customer.name}`}
                className={`px-2.5 py-1 rounded-lg border text-xs font-semibold focus:outline-none cursor-pointer shrink-0 ${statusSelectStyle}`}
              >
                <option value="Pending">Pending</option>
                <option value="Approved">Approved</option>
                <option value="Reject">Reject</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#475467] mt-1">
              <span className="inline-flex items-center gap-1.5">
                <span className="font-mono-nums">{taggedApplicant.mobile || 'No mobile'}</span>
                <PhoneCallButton
                  phone={taggedApplicant.mobile}
                  label={`Call ${taggedApplicant.name || 'Customer'}`}
                  size="xs"
                  testId="profile-header-call-link"
                />
              </span>
              <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
              <span className="truncate">{taggedApplicant.city || 'Village not set'}</span>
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
            <p className="text-[11px] font-medium text-[#667085]">{t('profile.loanAmount')}</p>
            <p className="text-sm sm:text-base font-bold font-mono-nums text-[#0F172A] mt-0.5 truncate">
              {formatLoanAmountDisplay(customer.loanAmount)}
            </p>
            {normalizedStatus === 'Approved' && details.approvedLoanAmount?.trim() && (
              <p
                data-testid="profile-header-approved-amount"
                className="text-[11px] font-bold font-mono-nums text-[#047857] mt-0.5 truncate"
              >
                Approved: {formatLoanAmountDisplay(details.approvedLoanAmount)}
              </p>
            )}
          </div>
          <div className="px-3 sm:px-5 py-3 text-center">
            <p className="text-[11px] font-medium text-[#667085]">{t('profile.loanType')}</p>
            <p className="text-sm sm:text-base font-bold text-[#0F172A] mt-0.5 truncate">
              {customer.loanType || t('dash.notSet')}
            </p>
          </div>
          <div className="px-3 sm:px-5 py-3 text-center">
            <p className="text-[11px] font-medium text-[#667085]">{t('profile.status')}</p>
            <p className={`text-sm sm:text-base font-bold mt-0.5 truncate ${statusTextColor}`}>
              {normalizedStatus === 'Approved'
                ? t('dash.approved')
                : normalizedStatus === 'Reject'
                  ? t('dash.reject')
                  : t('dash.pending')}
            </p>
          </div>
        </div>
      </div>

      {/* Clean Underlined Horizontal Profile Tabs (Hold & Drag to Reorder) + Content Viewport */}
      <div className={profileTab === 4 ? 'space-y-0' : 'space-y-5'}>
        <DraggableProfileTabs
          tabs={orderedVisibleTabItems}
          activeTabId={profileTab}
          onSelectTab={switchProfileTab}
          onReorderTab={handleReorderTab}
          onOpenCustomize={() => setShowNavSettings(true)}
        />

        {/* Main Content Viewport */}
        <div
          key={`profile-tab-${profileTab}`}
          data-testid="profile-tab-viewport"
          data-slide-dir={tabSlideDir}
          className={`w-full min-w-0 ${
            tabSlideDir === 'right' ? 'animate-slide-in-right' : 'animate-slide-in-left'
          }`}
        >
        {profileTab === 0 && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[#0F172A]">{t('profile.applicantFamily')}</h3>
                <p className="text-xs text-[#667085]">
                  {coApplicants.length + 1} member(s) on this loan application
                </p>
              </div>
              <PersonSelectorDropdown
                testId="details-person-select"
                ariaLabel="Select Applicant or Co-applicant"
                value={selectedPersonIdx}
                onChange={(slotIdx) => setSelectedPersonIdx(slotIdx)}
                options={orderedPersonIndices.map((slotIdx): PersonSelectorOption => {
                  const isBase = slotIdx === 0;
                  const co = isBase ? null : coApplicants[slotIdx - 1];
                  const rawName = isBase ? customer.name : co?.name;
                  const role = getPersonRoleInfo(slotIdx, primaryApplicantIndex);
                  const display = getPersonTabDisplay(
                    rawName,
                    role,
                    t('profile.applicant'),
                    t('profile.coApplicant')
                  );
                  const photoUri = isBase ? customer.photoUri : co?.photoUri;
                  const subtitle = isBase
                    ? (details.relationship || '').trim() || undefined
                    : (co?.relationship || '').trim() || undefined;
                  return {
                    value: slotIdx,
                    roleLabel: display.roleLabel,
                    nameLabel: display.nameLabel,
                    isPrimary: role.isPrimary,
                    subtitle,
                    photoUrl: photoUri ? resolvedUrls[photoUri]?.url : undefined,
                  };
                })}
              />
            </div>

            {mediaToast && (
              <div
                role="status"
                data-testid="details-tag-swap-toast"
                className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2 text-xs font-semibold text-[#047857] animate-switch-pop"
              >
                {mediaToast}
              </div>
            )}

            <div
              key={`person-card-${selectedPersonIdx}`}
              className="bg-white rounded-2xl border border-[#E4E7EC] p-5 sm:p-6 space-y-5 animate-switch-pop"
            >
              {selectedPersonIdx === 0 ? (
                (() => {
                  const slotRole = getPersonRoleInfo(0, primaryApplicantIndex);
                  return (
                    <>
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          data-testid="details-person-avatar"
                          data-photo-uri={customer.photoUri || ''}
                          className="w-11 h-11 rounded-full bg-[#334155] text-white overflow-hidden flex items-center justify-center shrink-0 text-xs font-bold"
                        >
                          {customer.photoUri && resolvedUrls[customer.photoUri]?.url ? (
                            <img
                              src={resolvedUrls[customer.photoUri].url}
                              alt={customer.name}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <span>{getCustomerInitials(customer.name)}</span>
                          )}
                        </div>
                        <div className="min-w-0">
                          <h4 className="text-lg font-bold text-[#0F172A] truncate">{customer.name}</h4>
                          <p
                            data-testid="person-role-subtitle"
                            className="text-xs font-semibold text-[#0F766E] mt-0.5"
                          >
                            {slotRole.isPrimary
                              ? t('profile.primaryApplicant')
                              : t('profile.coApplicantDetails')}
                          </p>
                        </div>
                      </div>
                  <div className="border-t border-[#E4E7EC] pt-3.5">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <p className="text-sm font-bold text-[#0F172A]">{t('profile.identityDetails')}</p>
                      {(personIdentityDocs.aadhaarUris.length > 0 || personIdentityDocs.panUris.length > 0) && (
                        <button
                          type="button"
                          disabled={identityScanning}
                          onClick={() => void fetchIdentityNumbersForSelectedPerson(true)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#E4E7EC] bg-[#F7F8FA] text-xs font-semibold text-[#0F766E] hover:bg-[#EDF7F6] disabled:opacity-60 whitespace-nowrap"
                        >
                          {identityScanning ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="w-3.5 h-3.5" />
                          )}
                          <span>{identityScanning ? 'Fetching…' : 'Fetch from Docs'}</span>
                        </button>
                      )}
                    </div>
                    <div className="divide-y divide-[#F2F4F7]">
                      <ProfileRow
                        label="Aadhaar Card Number"
                        value={details.aadhaarNumber}
                        mono
                        onCopy={
                          details.aadhaarNumber?.trim()
                            ? () => void handleCopyField('applicant-aadhaar', details.aadhaarNumber || '')
                            : undefined
                        }
                        copied={copiedField === 'applicant-aadhaar'}
                      />
                      <ProfileRow
                        label="PAN Card Number"
                        value={details.panNumber}
                        mono
                        onCopy={
                          details.panNumber?.trim()
                            ? () => void handleCopyField('applicant-pan', details.panNumber || '')
                            : undefined
                        }
                        copied={copiedField === 'applicant-pan'}
                      />
                    </div>
                    {renderIdentityReview()}
                    {identityScanning ? (
                      <p className="text-[11px] text-[#0F766E] mt-1.5">
                        Reading Aadhaar &amp; PAN numbers from uploaded documents…
                      </p>
                    ) : identityScanNote ? (
                      <p className="text-[11px] text-[#667085] mt-1.5">{identityScanNote}</p>
                    ) : !details.aadhaarNumber?.trim() &&
                      !details.panNumber?.trim() &&
                      personIdentityDocs.aadhaarUris.length === 0 &&
                      personIdentityDocs.panUris.length === 0 ? (
                      <p className="text-[11px] text-[#667085] mt-1.5">
                        Upload Aadhaar Card or PAN Card in the Documents tab to fetch automatically.
                      </p>
                    ) : null}
                  </div>
                  <div className="border-t border-[#E4E7EC] pt-3 divide-y divide-[#F2F4F7]">
                    <ProfileRow label="Title" value={details.salutation} />
                    <ProfileRow label="Gender" value={details.gender} />
                    <ProfileRow label="Relationship" value={details.relationship} />
                    <ProfileRow label="Father's Name" value={details.fatherName} />
                    <ProfileRow label="Mother's Name" value={details.motherName} />
                    <ProfileRow
                      label="Marital Status"
                      value={normalizeMaritalStatus(details.maritalStatus)}
                    />
                    {isMarriedStatus(details.maritalStatus) && (
                      <ProfileRow label="Spouse's Name" value={details.spouseName} />
                    )}
                    <ProfileRow
                      label="Mobile Number"
                      value={customer.mobile}
                      mono
                      callPhone={customer.mobile}
                      callLabel={`Call ${customer.name || 'Applicant'}`}
                    />
                    <ProfileRow label="Current Address" value={customer.address} />
                    <ProfileRow label="Property Address" value={details.propertyAddress} />
                    <ProfileRow label="Work Status" value={details.workStatus} />
                    {details.workStatus && details.workStatus !== 'Not Working' && (
                      <>
                        <ProfileRow label="Business Name" value={details.businessName} />
                        <ProfileRow label="Business Address" value={details.businessAddress} />
                        <ProfileRow label="Business Description" value={details.business} />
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
                      {normalizedStatus === 'Approved' && details.approvedLoanAmount?.trim() && (
                        <ProfileRow
                          label="Approved Loan Amount"
                          value={formatLoanAmountDisplay(details.approvedLoanAmount)}
                          mono
                          valueClassName="font-bold text-[#047857]"
                          testId="details-approved-amount"
                        />
                      )}
                      {normalizedStatus === 'Reject' && details.rejectionReason?.trim() && (
                        <ProfileRow
                          label="Rejection Reason"
                          value={details.rejectionReason}
                          valueClassName="font-semibold text-[#B91C1C]"
                          testId="details-rejection-reason"
                        />
                      )}
                      {normalizedStatus === 'Approved' && (
                        <>
                          <ProfileRow label="Customer ID" value={details.customerId} mono />
                          <ProfileRow label="Loan ID" value={details.loanId} mono />
                        </>
                      )}
                    </div>
                  </div>
                    </>
                  );
                })()
              ) : (
                (() => {
                  const p = coApplicants[selectedPersonIdx - 1];
                  if (!p) return null;
                  const slotRole = getPersonRoleInfo(selectedPersonIdx, primaryApplicantIndex);
                  return (
                    <>
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          data-testid="details-person-avatar"
                          data-photo-uri={p.photoUri || ''}
                          className="w-11 h-11 rounded-full bg-[#334155] text-white overflow-hidden flex items-center justify-center shrink-0 text-xs font-bold"
                        >
                          {p.photoUri && resolvedUrls[p.photoUri]?.url ? (
                            <img
                              src={resolvedUrls[p.photoUri].url}
                              alt={p.name || `Co-applicant ${selectedPersonIdx}`}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <span>{getCustomerInitials(p.name || `Co-applicant ${selectedPersonIdx}`)}</span>
                          )}
                        </div>
                        <div className="min-w-0">
                          <h4 className="text-lg font-bold text-[#0F172A] truncate">
                            {p.name || `Co-applicant ${selectedPersonIdx}`}
                          </h4>
                          <p
                            data-testid="person-role-subtitle"
                            className="text-xs font-semibold text-[#0F766E] mt-0.5"
                          >
                            {slotRole.isPrimary
                              ? t('profile.primaryApplicant')
                              : t('profile.coApplicantDetails')}
                          </p>
                        </div>
                      </div>
                      <div className="border-t border-[#E4E7EC] pt-3.5">
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <p className="text-sm font-bold text-[#0F172A]">Identity Details</p>
                          {(personIdentityDocs.aadhaarUris.length > 0 || personIdentityDocs.panUris.length > 0) && (
                            <button
                              type="button"
                              disabled={identityScanning}
                              onClick={() => void fetchIdentityNumbersForSelectedPerson(true)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#E4E7EC] bg-[#F7F8FA] text-xs font-semibold text-[#0F766E] hover:bg-[#EDF7F6] disabled:opacity-60 whitespace-nowrap"
                            >
                              {identityScanning ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <RefreshCw className="w-3.5 h-3.5" />
                              )}
                              <span>{identityScanning ? 'Fetching…' : 'Fetch from Docs'}</span>
                            </button>
                          )}
                        </div>
                        <div className="divide-y divide-[#F2F4F7]">
                          <ProfileRow
                            label="Aadhaar Card Number"
                            value={p.aadhaarNumber}
                            mono
                            onCopy={
                              p.aadhaarNumber?.trim()
                                ? () => void handleCopyField(`co-${selectedPersonIdx}-aadhaar`, p.aadhaarNumber || '')
                                : undefined
                            }
                            copied={copiedField === `co-${selectedPersonIdx}-aadhaar`}
                          />
                          <ProfileRow
                            label="PAN Card Number"
                            value={p.panNumber}
                            mono
                            onCopy={
                              p.panNumber?.trim()
                                ? () => void handleCopyField(`co-${selectedPersonIdx}-pan`, p.panNumber || '')
                                : undefined
                            }
                            copied={copiedField === `co-${selectedPersonIdx}-pan`}
                          />
                        </div>
                        {renderIdentityReview()}
                        {identityScanning ? (
                          <p className="text-[11px] text-[#0F766E] mt-1.5">
                            Reading Aadhaar &amp; PAN numbers from uploaded documents…
                          </p>
                        ) : identityScanNote ? (
                          <p className="text-[11px] text-[#667085] mt-1.5">{identityScanNote}</p>
                        ) : !p.aadhaarNumber?.trim() &&
                          !p.panNumber?.trim() &&
                          personIdentityDocs.aadhaarUris.length === 0 &&
                          personIdentityDocs.panUris.length === 0 ? (
                          <p className="text-[11px] text-[#667085] mt-1.5">
                            Upload Aadhaar Card or PAN Card in the Documents tab to fetch automatically.
                          </p>
                        ) : null}
                      </div>
                      <div className="border-t border-[#E4E7EC] pt-3 divide-y divide-[#F2F4F7]">
                        <ProfileRow label="Title" value={p.salutation} />
                        <ProfileRow label="Gender" value={p.gender} />
                        <ProfileRow label="Relationship" value={p.relationship} />
                        <ProfileRow label="Father's Name" value={p.fatherName} />
                        <ProfileRow label="Mother's Name" value={p.motherName} />
                        <ProfileRow
                          label="Marital Status"
                          value={normalizeMaritalStatus(p.maritalStatus)}
                        />
                        {isMarriedStatus(p.maritalStatus) && (
                          <ProfileRow label="Spouse's Name" value={p.spouseName} />
                        )}
                        <ProfileRow
                          label="Mobile Number"
                          value={p.mobile}
                          mono
                          callPhone={p.mobile}
                          callLabel={`Call ${p.name || `Co-applicant ${selectedPersonIdx}`}`}
                        />
                        <ProfileRow label="Current Address" value={p.address} />
                        <ProfileRow label="Work Status" value={p.workStatus} />
                        {p.workStatus && p.workStatus !== 'Not Working' && (
                          <>
                            <ProfileRow label="Business Name" value={p.businessName} />
                            <ProfileRow label="Business Address" value={p.businessAddress} />
                            <ProfileRow label="Business Description" value={p.business} />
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
                  {activeMediaFiles.length} item(s) saved{activeMediaFiles.length > 0 ? ' · Hold any item to select' : ''}
                </p>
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

            {mediaToast && (
              <div
                role="status"
                className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2 text-xs font-semibold text-[#047857] animate-switch-pop"
              >
                {mediaToast}
              </div>
            )}

            {(selectionMode || activeSelectedMedia.length > 0) && (
              <div
                data-testid="media-selection-bar"
                className="sticky top-[62px] z-30 bg-[#F0FDFA]/95 backdrop-blur-md rounded-xl border border-[#99F6E4] px-3 py-2.5 flex items-center justify-between gap-2 shadow-sm animate-switch-pop"
              >
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-[#0F172A] tabular-nums">
                    {activeSelectedMedia.length} selected
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const next = nextSelectionAfterSelectAll(activeMediaFiles, activeSelectedMedia);
                      if (mediaSubTab === 0) setSelectedPhotos(next.items);
                      else setSelectedVideos(next.items);
                      setSelectionMode(next.active);
                    }}
                    className="text-xs font-semibold text-[#0F766E] hover:underline"
                  >
                    {activeSelectedMedia.length === activeMediaFiles.length ? 'Clear all' : 'Select all'}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={clearMediaSelection}
                  className="px-2.5 py-1.5 text-xs font-semibold text-[#667085] hover:text-[#0F172A]"
                >
                  Cancel
                </button>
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
                  const fileName = resolved?.name || 'Media file';
                  const isSelected = activeSelectedMedia.includes(uri);
                  const lp = longPress.bind(() => startHoldSelectMedia(uri));
                  return (
                    <div
                      key={uri}
                      onPointerDown={lp.onPointerDown}
                      onPointerMove={lp.onPointerMove}
                      onPointerUp={lp.onPointerUp}
                      onPointerCancel={lp.onPointerCancel}
                      onPointerLeave={lp.onPointerLeave}
                      onContextMenu={lp.onContextMenu}
                      onClick={() => {
                        if (lp.consumeClick()) return;
                        if (selectionMode || activeSelectedMedia.length > 0) {
                          toggleMediaSelection(uri);
                        } else if (mediaSubTab === 0) {
                          const urls = activeMediaFiles
                            .map((u) => resolvedUrls[u]?.url)
                            .filter(Boolean) as string[];
                          setPhotoViewerState({ urls, index: idx });
                        } else if (resolved?.url) {
                          setVideoViewerState({
                            url: resolved.url,
                            name: resolved.name || `Video-${idx + 1}.mp4`,
                          });
                        }
                      }}
                      className={`rounded-xl border p-2 cursor-pointer transition-colors relative select-none ${
                        isSelected
                          ? 'border-[#0F766E] bg-[#F0FDFA]'
                          : 'bg-white border-[#E4E7EC] hover:border-[#0F766E]/50'
                      }`}
                    >
                      <div className="h-32 rounded-lg overflow-hidden bg-[#F2F4F7] relative flex items-center justify-center">
                        {mediaSubTab === 0 && resolved?.url ? (
                          <img
                            src={resolved.url}
                            alt={fileName}
                            draggable={false}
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
                      <div className="mt-1.5 flex items-center justify-between gap-1 min-w-0">
                        <div className="min-w-0 flex-1">
                          <p className="text-[11px] font-semibold text-[#0F172A] truncate leading-snug">
                            {fileName}
                          </p>
                          {resolved?.size != null && (
                            <span
                              data-testid={mediaSubTab === 0 ? 'photo-size-badge' : 'video-size-badge'}
                              className="block text-[10px] font-mono-nums font-medium text-[#667085]"
                            >
                              {formatFileSize(resolved.size)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-xl border border-[#E4E7EC] divide-y divide-[#F2F4F7]">
                {activeMediaFiles.map((uri, idx) => {
                  const resolved = resolvedUrls[uri];
                  const fileName = resolved?.name || 'Media file';
                  const isSelected = activeSelectedMedia.includes(uri);
                  const lp = longPress.bind(() => startHoldSelectMedia(uri));
                  return (
                    <div
                      key={uri}
                      onPointerDown={lp.onPointerDown}
                      onPointerMove={lp.onPointerMove}
                      onPointerUp={lp.onPointerUp}
                      onPointerCancel={lp.onPointerCancel}
                      onPointerLeave={lp.onPointerLeave}
                      onContextMenu={lp.onContextMenu}
                      onClick={() => {
                        if (lp.consumeClick()) return;
                        if (selectionMode || activeSelectedMedia.length > 0) {
                          toggleMediaSelection(uri);
                        } else if (mediaSubTab === 0) {
                          const urls = activeMediaFiles
                            .map((u) => resolvedUrls[u]?.url)
                            .filter(Boolean) as string[];
                          setPhotoViewerState({ urls, index: idx });
                        } else if (resolved?.url) {
                          setVideoViewerState({
                            url: resolved.url,
                            name: resolved.name || `Video-${idx + 1}.mp4`,
                          });
                        }
                      }}
                      className={`p-3 flex items-center gap-3 cursor-pointer select-none transition-colors ${
                        isSelected ? 'bg-[#F0FDFA]' : 'hover:bg-[#F7F8FA]'
                      }`}
                    >
                      <div className="w-12 h-12 rounded-lg overflow-hidden bg-[#F2F4F7] shrink-0 flex items-center justify-center relative">
                        {mediaSubTab === 0 && resolved?.url ? (
                          <img
                            src={resolved.url}
                            alt={fileName}
                            draggable={false}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Film className="w-5 h-5 text-[#0F766E]" />
                        )}
                        {isSelected && (
                          <div className="absolute inset-0 bg-black/45 flex items-center justify-center">
                            <CheckCircle2 className="w-5 h-5 text-[#10B981]" />
                          </div>
                        )}
                      </div>
                      <p className="flex-1 text-xs font-semibold text-[#0F172A] truncate min-w-0">
                        {fileName}
                      </p>
                      {resolved?.size != null && (
                        <span
                          data-testid={mediaSubTab === 0 ? 'photo-size-badge' : 'video-size-badge'}
                          className="shrink-0 text-[11px] font-mono-nums font-semibold text-[#667085]"
                        >
                          {formatFileSize(resolved.size)}
                        </span>
                      )}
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
            customerActions={customerProfileActions}
            hideRightDrawer={isBlockingOverlayOpen}
            resolvedPhotoUrls={Object.fromEntries(
              Object.entries(resolvedUrls).map(([uri, media]) => [uri, media.url])
            )}
            onOpenDocumentPreview={(url, mimeType, name, mediaUri, folderContext, playlist) => {
              void openDocumentEntry(url, mimeType, name, mediaUri, folderContext, playlist).catch(
                (err) => {
                  flashMediaToast(
                    err instanceof Error ? err.message : 'Could not open this document file.'
                  );
                }
              );
            }}
          />
        )}

        {profileTab === 4 && (
          <div className="bg-white rounded-b-2xl rounded-t-none border-x border-b border-[#E4E7EC] p-4 sm:p-5 space-y-4 relative">
            <RichTextNotesEditor
              value={noteDraft}
              onChange={setNoteDraft}
              placeholder="Write all notes for this customer here..."
              rightStatusContent={
                noteSavedToast ? (
                  <span
                    data-testid="notes-saved-toast"
                    className="text-xs font-semibold text-[#047857]"
                  >
                    {noteSavedToast}
                  </span>
                ) : (
                  <span className="hidden md:inline text-xs font-semibold text-[#0F172A]">
                    Customer notes
                  </span>
                )
              }
              beforeEditorSlot={
                normalizedStatus === 'Reject' && details.rejectionReason?.trim() ? (
                  <div
                    data-testid="notes-rejection-reason"
                    className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 space-y-0.5"
                  >
                    <p className="text-[11px] font-bold uppercase tracking-wide text-[#B91C1C]">
                      Rejection Reason
                    </p>
                    <p className="text-xs sm:text-sm font-medium text-[#7F1D1D] break-words">
                      {details.rejectionReason}
                    </p>
                  </div>
                ) : null
              }
            />
            <div className="flex flex-col sm:flex-row gap-3">
              <button
                type="button"
                data-testid="notes-save-button"
                onClick={handleSaveNotes}
                className="flex-1 py-2.5 px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                Save notes
              </button>
              <button
                type="button"
                data-testid="notes-share-button"
                onClick={handleShareNotes}
                className="flex-1 py-2.5 px-4 rounded-xl bg-white border border-[#E4E7EC] text-[#344054] hover:bg-[#F7F8FA] text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Share2 className="w-4 h-4 text-[#0F766E]" />
                Share Notes (.txt)
              </button>
            </div>
          </div>
        )}
        </div>
      </div>

      {/* Customize Navigation Modal */}
      {showNavSettings && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E4E7EC] max-w-sm w-full p-5 space-y-4 shadow-xl">
            <h4 className="text-base font-bold text-[#0F172A]">Customize profile tabs</h4>
            <p className="text-xs text-[#667085]">
              Choose which sections appear in the customer profile tab bar. Hold and drag any tab name on the bar to arrange its order.
            </p>
            <div className="space-y-2.5">
              {orderedAllTabs.map((tab) => {
                const checked = visibleTabs.includes(tab.id);
                return (
                  <label key={tab.id} className="flex items-center gap-2.5 text-sm text-[#0F172A] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        const rawNext = e.target.checked
                          ? [...visibleTabs, tab.id]
                          : visibleTabs.filter((x) => x !== tab.id);
                        if (rawNext.length === 0) return;
                        const nextVisible = normalizeVisibleTabs(rawNext, tabOrder);
                        persistTabLayout(tabOrder, nextVisible);
                        if (!nextVisible.includes(profileTab)) setProfileTab(nextVisible[0]);
                      }}
                      className="w-4 h-4 accent-[#0F766E]"
                    />
                    {t(tab.labelKey)}
                  </label>
                );
              })}
            </div>
            <div className="flex justify-between pt-2">
              <button
                type="button"
                onClick={() => {
                  const defaultOrder = [...DEFAULT_PROFILE_TAB_ORDER];
                  persistTabLayout(defaultOrder, defaultOrder);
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

      {/* Delete Selected Media Confirmation (Photos & Videos) */}
      {showDeleteMediaConfirm && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E4E7EC] max-w-sm w-full p-5 space-y-4 shadow-xl">
            <h4 className="text-base font-bold text-[#0F172A]">
              Delete selected {mediaSubTab === 0 ? 'photo(s)' : 'video(s)'}?
            </h4>
            <p className="text-sm text-[#475467]">
              Permanently delete {(pendingDeleteUris ?? activeSelectedMedia).length} selected{' '}
              {mediaSubTab === 0 ? 'photo(s)' : 'video(s)'} from this customer?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowDeleteMediaConfirm(false);
                  setPendingDeleteUris(null);
                }}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-[#475467] hover:bg-[#F7F8FA]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDeleteMedia()}
                className="px-4 py-2 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-semibold"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rename Media Modal */}
      {renameMediaTarget && (
        <RenameModal
          title={mediaSubTab === 0 ? 'Rename photo' : 'Rename video'}
          currentName={renameMediaTarget.name}
          busy={mediaActionBusy}
          onCancel={() => setRenameMediaTarget(null)}
          onSave={handleRenameMedia}
        />
      )}

      {/* Redesigned Copy / Move Media Sheet */}
      <TransferDestinationSheet
        open={Boolean(mediaTransferState)}
        mode={mediaTransferState?.mode || 'copy'}
        onModeChange={(nextMode) =>
          setMediaTransferState((prev) => (prev ? { ...prev, mode: nextMode } : null))
        }
        itemCount={mediaTransferState?.uris.length || 1}
        itemNounSingular={mediaSubTab === 0 ? 'Photo' : 'Video'}
        itemNounPlural={mediaSubTab === 0 ? 'Photos' : 'Videos'}
        sourceLabel={`${customer.name} · ${mediaSubTab === 0 ? 'Photos' : 'Videos'}`}
        options={mediaTransferOptions}
        scopes={mediaTransferScopes}
        selectedValue={mediaTransferTarget}
        onSelectValue={setMediaTransferTarget}
        busy={mediaActionBusy}
        onCancel={() => setMediaTransferState(null)}
        onConfirm={handleTransferMedia}
      />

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
      {photoCropSlot !== null && (() => {
        const slot = photoCropSlot;
        const role = getPersonRoleInfo(slot, primaryApplicantIndex);
        const personName =
          slot === 0
            ? customer.name
            : coApplicants[slot - 1]?.name || `${t('profile.coApplicant')} ${role.coNumber}`;
        const currentUri =
          slot === 0 ? customer.photoUri || '' : coApplicants[slot - 1]?.photoUri || '';
        const currentUrl = currentUri ? resolvedUrls[currentUri]?.url : undefined;
        const profilePhotoOptions = buildProfilePhotoOptions(photoList, resolvedUrls);
        return (
          <ProfilePhotoCropModal
            title={`${personName || (role.isPrimary ? t('profile.applicant') : `${t('profile.coApplicant')} ${role.coNumber}`)} Photo`}
            currentPhotoUrl={currentUrl}
            currentPhotoUri={currentUri}
            profilePhotos={profilePhotoOptions}
            onRemove={
              currentUri
                ? async () => {
                    await onCustomerUpdate(setPersonPhotoUri(customer, slot, ''));
                  }
                : undefined
            }
            onClose={() => setPhotoCropSlot(null)}
            onSaveCropped={async (blob) => {
              const uri = await saveMediaBlob(
                blob,
                `profile_slot_${slot}_${Date.now()}.jpg`,
                'image/jpeg'
              );
              await onCustomerUpdate(setPersonPhotoUri(customer, slot, uri));
            }}
          />
        );
      })()}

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
          fileNames={photoList.map((u, idx) => resolvedUrls[u]?.name || `Photo-${idx + 1}.jpg`)}
          sizes={photoList.map((u) => resolvedUrls[u]?.size)}
          currentIndex={photoViewerState.index}
          folderContext={{
            customerName: customer.name.trim() || 'Customer',
            category: 'Photos',
          }}
          onChangeIndex={(index) => setPhotoViewerState({ ...photoViewerState, index })}
          onReducePhotoSize={(idx) => {
            const targetUri = photoList[idx];
            if (targetUri) {
              setPhotoViewerState(null);
              openPhotoCompressModal([targetUri]);
            }
          }}
          onClose={() => setPhotoViewerState(null)}
        />
      )}

      {/* Reduce Photo Size Modal */}
      {photoCompressState && (() => {
        const totalOriginal = photoCompressState.uris.reduce(
          (sum, uri) => sum + (resolvedUrls[uri]?.size || 0),
          0
        );
        const resultOriginal = photoCompressState.results
          ? photoCompressState.results.reduce((sum, item) => sum + item.originalBytes, 0)
          : totalOriginal;
        const resultCompressed = photoCompressState.results
          ? photoCompressState.results.reduce((sum, item) => sum + item.compressedBytes, 0)
          : 0;
        const resultStats = photoCompressState.results
          ? computeSizeReductionStats(resultOriginal, resultCompressed)
          : null;
        return (
          <div
            data-testid="photo-compress-modal"
            className="fixed inset-0 z-[95] bg-slate-900/55 backdrop-blur-[1px] flex items-center justify-center p-4"
          >
            <div className="w-full max-w-md rounded-2xl border border-[#E4E7EC] bg-white p-5 shadow-2xl space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Minimize2 className="w-4 h-4 text-[#0F766E] shrink-0" />
                    <h3 className="text-base font-bold text-[#0F172A]">Reduce Photo Size</h3>
                  </div>
                  <p className="text-xs text-[#667085] mt-1 font-mono-nums">
                    {photoCompressState.uris.length} photo
                    {photoCompressState.uris.length > 1 ? 's' : ''} · Current total{' '}
                    {formatFileSize(totalOriginal)}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={photoCompressState.busy || photoCompressState.saving}
                  onClick={() => setPhotoCompressState(null)}
                  aria-label="Close reduce photo size modal"
                  className="p-1.5 rounded-lg text-[#667085] hover:bg-[#F2F4F7] hover:text-[#0F172A] disabled:opacity-40"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold text-[#344054]">Compression Quality</p>
                <div className="grid grid-cols-3 gap-2">
                  {PHOTO_COMPRESSION_PRESETS.map((preset) => {
                    const active = photoCompressState.preset === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        disabled={photoCompressState.busy || photoCompressState.saving}
                        onClick={() =>
                          setPhotoCompressState((prev) =>
                            prev ? { ...prev, preset: preset.id, results: null, error: '' } : null
                          )
                        }
                        className={`rounded-xl border px-2.5 py-2.5 text-left transition-colors ${
                          active
                            ? 'border-[#0F766E] bg-[#F0FDFA] text-[#0F766E]'
                            : 'border-[#E4E7EC] bg-[#F8FAFC] text-[#344054] hover:border-[#CBD5E1]'
                        }`}
                      >
                        <p className="text-xs font-bold leading-tight">{preset.label}</p>
                        <p className="text-[10px] text-[#667085] mt-0.5 leading-snug">
                          {preset.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label
                  htmlFor="photo-target-kb"
                  className="block text-xs font-semibold text-[#344054] mb-1.5"
                >
                  Target Size per Photo in KB (optional)
                </label>
                <input
                  id="photo-target-kb"
                  type="number"
                  min={20}
                  max={50000}
                  inputMode="numeric"
                  placeholder="e.g. 200 (leave blank for preset)"
                  disabled={photoCompressState.busy || photoCompressState.saving}
                  value={photoCompressState.targetSizeKb}
                  onChange={(e) =>
                    setPhotoCompressState((prev) =>
                      prev ? { ...prev, targetSizeKb: e.target.value, results: null, error: '' } : null
                    )
                  }
                  className="w-full rounded-xl border border-[#D0D5DD] bg-[#F8FAFC] px-3 py-2 text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E] focus:bg-white font-mono-nums"
                />
              </div>

              {photoCompressState.error && (
                <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
                  {photoCompressState.error}
                </div>
              )}

              {photoCompressState.busy && (
                <div className="flex items-center gap-2 rounded-xl border border-[#99F6E4] bg-[#F0FDFA] px-3 py-2.5 text-xs font-semibold text-[#0F766E]">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>{photoCompressState.progress || 'Compressing photos…'}</span>
                </div>
              )}

              {photoCompressState.results && resultStats && (
                <div
                  data-testid="photo-compress-result"
                  className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-3.5 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-[#475467] font-medium">Size Comparison</span>
                    <span className="font-mono-nums font-bold text-[#047857]">
                      {resultStats.isSmaller ? `${resultStats.savedPercent}% smaller` : 'Already compact'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-sm font-mono-nums">
                    <span className="text-[#667085] line-through">
                      {formatFileSize(resultOriginal)}
                    </span>
                    <span className="font-bold text-[#0F172A]">
                      → {formatFileSize(resultCompressed)}
                    </span>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                {!photoCompressState.results ? (
                  <>
                    <button
                      type="button"
                      disabled={photoCompressState.busy}
                      onClick={() => setPhotoCompressState(null)}
                      className="rounded-xl px-3.5 py-2 text-xs font-semibold text-[#475467] hover:bg-[#F7F8FA]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={photoCompressState.busy}
                      onClick={() => void handleRunPhotoCompression()}
                      className="rounded-xl bg-[#0F766E] hover:bg-[#115E59] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
                    >
                      {photoCompressState.busy
                        ? 'Compressing…'
                        : photoCompressState.uris.length > 1
                          ? `Compress ${photoCompressState.uris.length} Photos`
                          : 'Compress Photo'}
                    </button>
                  </>
                ) : (
                  <div className="w-full flex items-center justify-between gap-2">
                    <button
                      type="button"
                      disabled={photoCompressState.saving}
                      onClick={() => void handleRunPhotoCompression()}
                      className="rounded-xl px-2.5 py-2 text-xs font-semibold text-[#475467] hover:bg-[#F7F8FA] disabled:opacity-50 shrink-0"
                    >
                      Retry
                    </button>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={photoCompressState.saving}
                        onClick={() => void handleApplyPhotoCompression('new')}
                        className="rounded-xl border border-[#0F766E] bg-white px-3 py-2 text-xs font-bold text-[#0F766E] hover:bg-[#F0FDFA] disabled:opacity-50 whitespace-nowrap"
                      >
                        Save as New
                      </button>
                      <button
                        type="button"
                        disabled={photoCompressState.saving}
                        onClick={() => void handleApplyPhotoCompression('original')}
                        className="rounded-xl bg-[#0F766E] hover:bg-[#115E59] px-3.5 py-2 text-xs font-bold text-white disabled:opacity-50 whitespace-nowrap"
                      >
                        {photoCompressState.saving ? 'Saving…' : 'Replace Original'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {videoViewerState && (
        <VideoViewerModal
          url={videoViewerState.url}
          fileName={videoViewerState.name}
          folderContext={{
            customerName: customer.name.trim() || 'Customer',
            category: 'Videos',
          }}
          onClose={() => setVideoViewerState(null)}
        />
      )}

      {docViewerState && (
        <DocumentViewerModal
          url={docViewerState.url}
          mimeType={docViewerState.mimeType}
          name={docViewerState.name}
          folderContext={docViewerState.folderContext}
          playlist={docViewerState.playlist}
          switching={docSwitching}
          onSelectPlaylistIndex={
            docViewerState.playlist
              ? (nextIdx) =>
                  void handleSelectDocumentPlaylistIndex(
                    docViewerState.playlist!,
                    nextIdx,
                    docViewerState.folderContext
                  )
              : undefined
          }
          onClose={() => setDocViewerState(null)}
        />
      )}

      {editingPdf && (
        <PdfEditorModal
          key={editingPdf.uri}
          blob={editingPdf.blob}
          fileName={editingPdf.name}
          folderContext={editingPdf.folderContext}
          playlist={editingPdf.playlist}
          switching={docSwitching}
          onSelectPlaylistIndex={
            editingPdf.playlist
              ? (nextIdx) =>
                  void handleSelectDocumentPlaylistIndex(
                    editingPdf.playlist!,
                    nextIdx,
                    editingPdf.folderContext
                  )
              : undefined
          }
          onClose={() => setEditingPdf(null)}
          onSave={async (blob, name, mode) => {
            const current = editingPdf;
            const newUri = await saveMediaBlob(blob, name, 'application/pdf');
            try {
              const parsed = JSON.parse(customer.applicationDetails || '{}') as Record<string, any>;
              let matchedInChecklist = false;
              const updateNode = (node: unknown): unknown => {
                if (Array.isArray(node)) {
                  const found = node.find(
                    (item) => item && typeof item === 'object' && (item as { uri?: string }).uri === current.uri
                  );
                  if (found) {
                    matchedInChecklist = true;
                    return mode === 'original'
                      ? node.map((item) =>
                          item && typeof item === 'object' && (item as { uri?: string }).uri === current.uri
                            ? { ...item, uri: newUri, name, source: 'PDF Editor' }
                            : item
                        )
                      : [...node, { ...found, uri: newUri, name, source: 'PDF Editor' }];
                  }
                  return node.map(updateNode);
                }
                if (node && typeof node === 'object') {
                  return Object.fromEntries(
                    Object.entries(node as Record<string, unknown>).map(([key, value]) => [key, updateNode(value)])
                  );
                }
                return node;
              };
              parsed.documentChecklist = updateNode(parsed.documentChecklist);
              const legacyDocs = (customer.documents || '').split('|').filter(Boolean);
              const matchedInLegacy = !matchedInChecklist && legacyDocs.includes(current.uri);
              const updatedDocuments = matchedInLegacy
                ? mode === 'original'
                  ? legacyDocs.map((u) => (u === current.uri ? newUri : u)).join('|')
                  : [...legacyDocs, newUri].join('|')
                : customer.documents;
              await onCustomerUpdate({
                ...customer,
                documents: updatedDocuments,
                applicationDetails: JSON.stringify(parsed),
              });
              if (mode === 'original' && (matchedInChecklist || matchedInLegacy)) {
                await deleteMediaRecord(current.uri);
              }
              setEditingPdf(null);
              flashMediaToast(mode === 'original' ? 'Original PDF updated.' : `Saved "${name}".`);
            } catch (error) {
              await deleteMediaRecord(newUri);
              throw error;
            }
          }}
        />
      )}

      {profileTab !== 3 && !isBlockingOverlayOpen && (
        <RightSideActionDrawer
          title={
            profileTab === 1
              ? 'Photo Actions'
              : profileTab === 2
                ? 'Video Actions'
                : 'Customer Actions'
          }
          defaultHint={
            profileTab === 1 || profileTab === 2
              ? 'Hold any item to select'
              : customer.name
          }
          selectedCount={profileTab === 1 || profileTab === 2 ? activeSelectedMedia.length : 0}
          actions={
            profileTab === 1 || profileTab === 2
              ? mediaDrawerActions
              : customerProfileActions
          }
          secondaryActions={
            profileTab === 1 || profileTab === 2 ? customerProfileActions : undefined
          }
          secondaryLabel={customer.name}
        />
      )}

    </div>
  );
};

const ProfileRow: React.FC<{
  label: string;
  value?: string;
  mono?: boolean;
  valueClassName?: string;
  testId?: string;
  onCopy?: () => void;
  copied?: boolean;
  callPhone?: string | null;
  callLabel?: string;
}> = ({ label, value, mono, valueClassName, testId, onCopy, copied, callPhone, callLabel }) => (
  <div
    data-testid={testId}
    className={`py-2.5 flex gap-3 text-xs sm:text-sm ${
      callPhone && value?.trim() ? 'items-center' : 'items-start'
    }`}
  >
    <span className="w-36 sm:w-48 shrink-0 text-[#667085]">{label}</span>
    <div className="flex-1 min-w-0 flex items-center gap-2">
      <span
        className={`break-words ${valueClassName || 'font-medium text-[#0F172A]'} ${
          mono ? 'font-mono-nums' : ''
        }`}
      >
        {value?.trim() ? value : '—'}
      </span>
      {callPhone && value?.trim() && (
        <PhoneCallButton
          phone={callPhone}
          label={callLabel || `Call ${value.trim()}`}
          size="md"
          testId="call-mobile-link"
        />
      )}
    </div>
    {onCopy && value?.trim() && (
      <button
        type="button"
        onClick={onCopy}
        aria-label={`Copy ${label}`}
        className="shrink-0 p-1 rounded-md text-[#667085] hover:text-[#0F766E] hover:bg-[#F2F4F7] transition-colors"
      >
        {copied ? <Check className="w-3.5 h-3.5 text-[#0F766E]" /> : <Copy className="w-3.5 h-3.5" />}
      </button>
    )}
  </div>
);
