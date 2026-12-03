import React, { useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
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
  Film,
  GripVertical,
  Grid,
  Image as ImageIcon,
  List,
  Loader2,
  MoreVertical,
  Move,
  Pencil,
  Plus,
  RefreshCw,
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
  renameMediaRecord,
  resolveMediaUrl,
  saveMediaBlob,
} from '../services/db';
import {
  duplicateMedia,
  getExtraDocsData,
  makeExtraDocId,
  saveExtraDocsData,
} from '../services/extraDocs';
import { exportCustomerProfilePdf } from '../services/pdfExport';
import { triggerBlobDownload } from '../services/backup';
import {
  formatLoanAmountDisplay,
  getCustomerInitials,
  normalizeCustomerStatus,
} from '../utils/customerFilter';
import {
  downloadDocumentBlob,
  shareMultipleMediaBlobs,
} from '../utils/documentShare';
import {
  normalizeRenamedFilename,
  toggleSelectAllItems,
  toggleSelectionItem,
  useLongPressController,
} from '../utils/fileActions';
import { collectIdentityDocUrisForPerson } from '../utils/idCardExtractor';
import { scanIdentityNumbersFromDocs } from '../services/idDocScanner';
import { CustomerChecklist } from './CustomerChecklist';
import { PdfEditorModal } from './PdfEditorModal';
import { FileActionMenu, RenameModal } from './FileActionMenu';
import { GpsCameraModal } from './GpsCameraModal';
import { ProfilePhotoCropModal } from './ProfilePhotoCropModal';
import {
  DocumentViewerModal,
  PhotoViewerModal,
  VideoViewerModal,
} from './MediaViewers';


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
  customers = [],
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
  const [tabSlideDir, setTabSlideDir] = useState<'right' | 'left'>('right');
  const [showNavSettings, setShowNavSettings] = useState(false);
  const [draggingTabId, setDraggingTabId] = useState<number | null>(null);
  const [dragOverTabId, setDragOverTabId] = useState<number | null>(null);
  const dragHoldTimerRef = useRef<number | null>(null);
  const dragPointerIdRef = useRef<number | null>(null);

  const reorderProfileTabs = (fromId: number, toId: number) => {
    if (fromId === toId) return;
    const fromIndex = visibleTabs.indexOf(fromId);
    const toIndex = visibleTabs.indexOf(toId);
    if (fromIndex < 0 || toIndex < 0) return;
    const next = [...visibleTabs];
    next.splice(fromIndex, 1);
    next.splice(toIndex, 0, fromId);
    setVisibleTabs(next);
    localStorage.setItem(VISIBLE_TABS_KEY, JSON.stringify(next));
  };

  const finishTabDrag = () => {
    if (dragHoldTimerRef.current !== null) {
      window.clearTimeout(dragHoldTimerRef.current);
      dragHoldTimerRef.current = null;
    }
    setDraggingTabId(null);
    setDragOverTabId(null);
    dragPointerIdRef.current = null;
  };

  const switchProfileTab = (nextTabId: number) => {
    if (nextTabId === profileTab) return;
    const orderedIds = [...visibleTabs];
    const currentIdx = orderedIds.indexOf(profileTab);
    const nextIdx = orderedIds.indexOf(nextTabId);
    setTabSlideDir(nextIdx >= currentIdx ? 'right' : 'left');
    setProfileTab(nextTabId);
  };

  // Application profile person tab
  const [selectedPersonIdx, setSelectedPersonIdx] = useState(0);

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
  const [showCustomerActions, setShowCustomerActions] = useState(false);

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
    url: string; mimeType: string; name: string; mediaUri: string;
  } | null>(null);
  const [editingPdf, setEditingPdf] = useState<{ uri: string; name: string; blob: Blob } | null>(null);

  // Notes state
  const [noteDraft, setNoteDraft] = useState(customer.notes);
  const [noteSavedToast, setNoteSavedToast] = useState('');

  // Resolved URLs map for idb:// media
  const [resolvedUrls, setResolvedUrls] = useState<Record<string, { url: string; name: string }>>({});
  const attachInputRef = useRef<HTMLInputElement | null>(null);
  const longPress = useLongPressController();

  const flashMediaToast = (message: string) => {
    setMediaToast(message);
    window.setTimeout(() => {
      setMediaToast((prev) => (prev === message ? '' : prev));
    }, 3000);
  };

  // Capture the device Back event before the app-level fallback handler.
  useEffect(() => {
    const handleAndroidBack = (event: Event) => {
      // Nested forms consume Back before this profile.
      if (document.querySelector('[data-customer-form-modal="true"]')) return;
      // Fullscreen viewers & PDF editor rendered by CustomerProfileView always consume Back first
      // (even when opened from profileTab === 3 / Documents tab).
      if (editingPdf) {
        // PdfEditorModal handles its own Android Back (inner dialogs first, then close).
        return;
      }
      if (docViewerState) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setDocViewerState(null);
        return;
      }
      if (videoViewerUrl) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setVideoViewerUrl(null);
        return;
      }
      if (photoViewerState) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setPhotoViewerState(null);
        return;
      }
      if (showGpsCamera) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setShowGpsCamera(false);
        return;
      }
      if (showPhotoCrop) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setShowPhotoCrop(false);
        return;
      }
      // Documents checklist handles its own Back navigation when no fullscreen viewer is open.
      if (profileTab === 3) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (renameMediaTarget) setRenameMediaTarget(null);
      else if (mediaTransferState) setMediaTransferState(null);
      else if (showNavSettings) setShowNavSettings(false);
      else if (showDeleteMediaConfirm) {
        setShowDeleteMediaConfirm(false);
        setPendingDeleteUris(null);
      } else if (showDeleteCustomerConfirm) setShowDeleteCustomerConfirm(false);
      else if (selectionMode || selectedPhotos.length > 0 || selectedVideos.length > 0) {
        setSelectionMode(false);
        setSelectedPhotos([]);
        setSelectedVideos([]);
      } else if (selectedPersonIdx > 0) setSelectedPersonIdx(0);
      else if (profileTab !== 3) switchProfileTab(3);
      else onBack();
    };
    window.addEventListener('androidback', handleAndroidBack, true);
    return () => window.removeEventListener('androidback', handleAndroidBack, true);
  }, [
    docViewerState,
    editingPdf,
    videoViewerUrl,
    photoViewerState,
    showGpsCamera,
    showPhotoCrop,
    renameMediaTarget,
    mediaTransferState,
    showNavSettings,
    showDeleteMediaConfirm,
    showDeleteCustomerConfirm,
    selectionMode,
    selectedPhotos.length,
    selectedVideos.length,
    selectedPersonIdx,
    profileTab,
    onBack,
  ]);

  useEffect(() => {
    setNoteDraft(customer.notes);
    setSelectedPersonIdx(0);
  }, [customer.id, customer.notes]);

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
      setSelectedPhotos((prev) => toggleSelectionItem(prev, uri));
    } else {
      setSelectedVideos((prev) => toggleSelectionItem(prev, uri));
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

  const handleDownloadMediaUris = async (uris: string[]) => {
    if (uris.length === 0) return;
    setMediaActionBusy(true);
    try {
      if (uris.length === 1) {
        const rec = await getMediaRecord(uris[0]);
        if (rec) {
          await downloadDocumentBlob(rec.blob, rec.name, rec.mimeType);
          flashMediaToast('Downloaded to device.');
        }
        return;
      }
      const zip = new JSZip();
      for (let i = 0; i < uris.length; i++) {
        const rec = await getMediaRecord(uris[i]);
        if (rec) {
          zip.file(`${i + 1}_${rec.name}`, rec.blob);
        }
      }
      const zipBlob = await zip.generateAsync({ type: 'blob' });
      await downloadDocumentBlob(zipBlob, `CustomerMedia_${Date.now()}.zip`, 'application/zip');
      flashMediaToast(`Downloaded ${uris.length} files.`);
    } finally {
      setMediaActionBusy(false);
    }
  };

  const handleShareMediaUris = async (uris: string[]) => {
    if (uris.length === 0) return;
    setMediaActionBusy(true);
    try {
      const items = [];
      for (const uri of uris) {
        const rec = await getMediaRecord(uri);
        if (rec) {
          items.push({ blob: rec.blob, fileName: rec.name, mimeType: rec.mimeType });
        }
      }
      if (items.length === 0) return;
      const outcome = await shareMultipleMediaBlobs(items, `${customer.name} Media`);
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
        `${customer.name} Photos (PDF)`
      );
      if (outcome === 'downloaded') flashMediaToast('PDF saved to device — ready to share.');
    } catch (error) {
      flashMediaToast(error instanceof Error ? error.message : 'Could not create PDF from selected photos.');
    } finally {
      setMediaActionBusy(false);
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
            <div className="absolute right-0 top-full z-40 mt-1.5 w-44 rounded-xl border border-[#E4E7EC] bg-white p-1.5 shadow-xl animate-menu-pop origin-top-right">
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
          {visibleTabs.map((tabId) => PROFILE_TABS.find((t) => t.id === tabId)).filter((tab): tab is (typeof PROFILE_TABS)[number] => Boolean(tab)).map((tab) => {
            const active = profileTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => switchProfileTab(tab.id)}
                className={`px-2.5 sm:px-4 py-2.5 sm:py-3 text-[13px] sm:text-sm font-semibold border-b-2 transition-all whitespace-nowrap shrink-0 active:scale-[0.97] ${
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
                      ? 'bg-[#0F172A] text-white'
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

            <div
              key={`person-card-${selectedPersonIdx}`}
              className="bg-white rounded-2xl border border-[#E4E7EC] p-5 sm:p-6 space-y-5 animate-switch-pop"
            >
              {selectedPersonIdx === 0 ? (
                <>
                  <div>
                    <h4 className="text-lg font-bold text-[#0F172A]">{customer.name}</h4>
                    <p className="text-xs font-semibold text-[#0F766E] mt-0.5">Primary Applicant</p>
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
                    <ProfileRow label="Relationship" value={details.relationship} />
                    <ProfileRow label="Mobile Number" value={customer.mobile} mono />
                    <ProfileRow label="Address" value={customer.address} />
                    <ProfileRow label="Property Address" value={details.propertyAddress} />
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
                  {activeMediaFiles.length} item(s) saved{activeMediaFiles.length > 0 ? ' · Hold any item to select' : ''}
                </p>
              </div>
              <FileActionMenu
                ariaLabel={`${mediaSubTab === 0 ? 'Photos' : 'Videos'} section menu`}
                buttonClassName="p-2 rounded-xl bg-white border border-[#E4E7EC] hover:bg-[#F7F8FA] text-[#344054]"
                actions={[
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
                  ...(activeSelectedMedia.length > 0
                    ? [
                        {
                          id: 'bulk-share',
                          label: `Share (${activeSelectedMedia.length})`,
                          icon: <Share2 className="w-4 h-4" />,
                          dividerBefore: true,
                          onClick: () => void handleShareMediaUris(activeSelectedMedia),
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
                          id: 'bulk-copy',
                          label: 'Copy selected',
                          icon: <Copy className="w-4 h-4" />,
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
                          id: 'bulk-download',
                          label: 'Download selected',
                          icon: <Download className="w-4 h-4" />,
                          onClick: () => void handleDownloadMediaUris(activeSelectedMedia),
                        },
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
                ]}
              />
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
              <div className="bg-[#F8FAFC] rounded-xl border border-[#E4E7EC] px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 animate-switch-pop">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-[#0F172A]">
                    {activeSelectedMedia.length} selected
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const next = toggleSelectAllItems(activeMediaFiles, activeSelectedMedia);
                      if (mediaSubTab === 0) setSelectedPhotos(next);
                      else setSelectedVideos(next);
                    }}
                    className="text-xs font-semibold text-[#0F766E] hover:underline"
                  >
                    {activeSelectedMedia.length === activeMediaFiles.length ? 'Clear all' : 'Select all'}
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  {activeSelectedMedia.length > 0 && (
                    <button
                      type="button"
                      disabled={mediaActionBusy}
                      onClick={() => void handleShareMediaUris(activeSelectedMedia)}
                      className="px-3 py-1.5 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 transition-colors"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      Share
                    </button>
                  )}

                  {mediaSubTab === 0 && (
                    <>
                      <button
                        type="button"
                        disabled={mediaActionBusy}
                        onClick={() => void handleSharePhotosAsPdf()}
                        className="px-3 py-1.5 rounded-lg border border-[#0F766E]/30 bg-white text-[#0F766E] text-xs font-semibold disabled:opacity-50"
                      >
                        {mediaActionBusy ? 'Preparing…' : 'As PDF'}
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={clearMediaSelection}
                    className="px-2.5 py-1.5 text-xs font-semibold text-[#667085] hover:text-[#0F172A]"
                  >
                    Cancel
                  </button>
                </div>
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
                          setVideoViewerUrl(resolved.url);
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
                      <p className="mt-1.5 text-[11px] font-medium text-[#344054] truncate">
                        {fileName}
                      </p>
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
                          setVideoViewerUrl(resolved.url);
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
            onOpenDocumentPreview={(url, mimeType, name, mediaUri) =>
              setDocViewerState({ url, mimeType, name, mediaUri })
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
              Choose which sections appear. Hold the grip icon and drag to change their order.
            </p>
            <div className="space-y-2.5">
              {[...visibleTabs.map((id) => PROFILE_TABS.find((tab) => tab.id === id)).filter((tab): tab is (typeof PROFILE_TABS)[number] => Boolean(tab)), ...PROFILE_TABS.filter((tab) => !visibleTabs.includes(tab.id))].map((tab) => {
                const checked = visibleTabs.includes(tab.id);
                return (
                  <div
                    key={tab.id}
                    data-profile-tab-row={tab.id}
                    className={`flex items-center gap-2.5 rounded-xl px-2 py-2 text-sm text-[#0F172A] transition-all duration-200 ease-out will-change-transform ${draggingTabId === tab.id ? 'bg-[#E6FFFA] ring-2 ring-[#0F766E]/40 shadow-md scale-[1.02] z-10' : dragOverTabId === tab.id ? 'bg-[#E6FFFA] ring-1 ring-[#0F766E]/30' : 'bg-[#F8FAFC]'}`}
                  >
                    <button
                      type="button"
                      disabled={!checked}
                      aria-label={`Hold and drag to reorder ${tab.label}`}
                      title={checked ? 'Hold and drag to reorder' : 'Enable this tab before reordering'}
                      onPointerDown={(event) => {
                        if (!checked) return;
                        dragPointerIdRef.current = event.pointerId;
                        try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* pointer capture may be unavailable */ }
                        dragHoldTimerRef.current = window.setTimeout(() => {
                          setDraggingTabId(tab.id);
                          setDragOverTabId(tab.id);
                        }, 350);
                      }}
                      onPointerMove={(event) => {
                        if (dragPointerIdRef.current !== event.pointerId) return;
                        if (draggingTabId === null) return;
                        event.preventDefault();
                        const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-profile-tab-row]');
                        const targetId = target ? Number(target.dataset.profileTabRow) : NaN;
                        if (Number.isInteger(targetId) && visibleTabs.includes(targetId) && targetId !== dragOverTabId) {
                          setDragOverTabId(targetId);
                          // Reorder only when crossing into a different row; CSS transitions
                          // animate the surrounding rows instead of making the list jump.
                          reorderProfileTabs(draggingTabId, targetId);
                        }
                      }}
                      onPointerUp={() => finishTabDrag()}
                      onPointerCancel={() => finishTabDrag()}
                      onLostPointerCapture={() => finishTabDrag()}
                      className={`p-1 rounded-md touch-none select-none transition-colors duration-150 ${checked ? 'text-[#667085] cursor-grab active:cursor-grabbing hover:bg-[#E4E7EC]' : 'text-[#D0D5DD]'}`}
                    >
                      <GripVertical className="w-4 h-4" />
                    </button>
                    <label className="flex flex-1 items-center gap-2.5 min-w-0 cursor-pointer">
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
                  </div>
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

      {/* Copy / Move Media Modal */}
      {mediaTransferState && (
        <div className="fixed inset-0 z-[95] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl border border-[#E4E7EC] bg-white p-5 shadow-xl space-y-3.5">
            <h3 className="text-base font-bold text-[#0F172A]">
              {mediaTransferState.mode === 'copy' ? 'Copy' : 'Move'}{' '}
              {mediaTransferState.uris.length} {mediaSubTab === 0 ? 'photo(s)' : 'video(s)'}
            </h3>
            <p className="text-xs text-[#667085]">
              Choose Extra Documents or another customer profile.
            </p>
            <select
              aria-label="Media destination"
              value={mediaTransferTarget}
              onChange={(e) => setMediaTransferTarget(e.target.value)}
              className="w-full rounded-xl border border-[#D0D5DD] bg-[#F8FAFC] px-3 py-2.5 text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
            >
              <option value="">Select destination</option>
              <optgroup label="Extra Documents">
                <option value="__extraDocs::__root__">Extra Documents · All Documents</option>
                {getExtraDocsData().folders.map((folder) => (
                  <option key={folder.id} value={`__extraDocs::${folder.id}`}>
                    Extra Documents · {folder.name}
                  </option>
                ))}
              </optgroup>
              {customers.filter((c) => c.id !== customer.id).length > 0 && (
                <optgroup label={`Other Customer ${mediaSubTab === 0 ? 'Photos' : 'Videos'}`}>
                  {customers
                    .filter((c) => c.id !== customer.id)
                    .map((other) => (
                      <option key={other.id} value={`__customer::${other.id}`}>
                        {other.name} · {other.mobile}
                      </option>
                    ))}
                </optgroup>
              )}
            </select>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setMediaTransferState((prev) => (prev ? { ...prev, mode: 'copy' } : null))}
                className={`flex-1 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                  mediaTransferState.mode === 'copy'
                    ? 'border-[#0F766E] bg-[#F0FDFA] text-[#0F766E]'
                    : 'border-[#E4E7EC] text-[#475467]'
                }`}
              >
                Copy
              </button>
              <button
                type="button"
                onClick={() => setMediaTransferState((prev) => (prev ? { ...prev, mode: 'move' } : null))}
                className={`flex-1 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                  mediaTransferState.mode === 'move'
                    ? 'border-[#0F766E] bg-[#F0FDFA] text-[#0F766E]'
                    : 'border-[#E4E7EC] text-[#475467]'
                }`}
              >
                Move
              </button>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setMediaTransferState(null)}
                className="rounded-xl px-3.5 py-2 text-xs font-semibold text-[#475467] hover:bg-[#F8FAFC]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!mediaTransferTarget || mediaActionBusy}
                onClick={() => void handleTransferMedia()}
                className="rounded-xl bg-[#0F766E] hover:bg-[#115E59] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
              >
                {mediaActionBusy ? 'Working…' : 'Continue'}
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
          onEditPdf={async () => {
            if (!docViewerState) return;
            try {
              const record = await getMediaRecord(docViewerState.mediaUri);
              if (!record) { flashMediaToast('PDF ફાઇલ ખોલી શકાતી નથી.'); return; }
              setEditingPdf({ uri: docViewerState.mediaUri, name: docViewerState.name, blob: record.blob });
              setDocViewerState(null);
            } catch (error) { flashMediaToast(error instanceof Error ? error.message : 'PDF Editor ખોલી શકાયો નથી.'); }
          }}
        />
      )}

      {editingPdf && (
        <PdfEditorModal
          blob={editingPdf.blob}
          fileName={editingPdf.name}
          onClose={() => setEditingPdf(null)}
          onSave={async (blob, name, mode) => {
            const current = editingPdf;
            const newUri = await saveMediaBlob(blob, name, 'application/pdf');
            try {
              const parsed = JSON.parse(customer.applicationDetails || '{}') as Record<string, any>;
              const updateNode = (node: unknown): unknown => {
                if (Array.isArray(node)) {
                  const found = node.find(
                    (item) => item && typeof item === 'object' && (item as { uri?: string }).uri === current.uri
                  );
                  if (found) {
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
              await onCustomerUpdate({ ...customer, applicationDetails: JSON.stringify(parsed) });
              if (mode === 'original') await deleteMediaRecord(current.uri);
              setEditingPdf(null);
              flashMediaToast(mode === 'original' ? 'Original PDF updated.' : `Saved "${name}".`);
            } catch (error) {
              await deleteMediaRecord(newUri);
              throw error;
            }
          }}
        />
      )}
    </div>
  );
};

const ProfileRow: React.FC<{
  label: string;
  value?: string;
  mono?: boolean;
  onCopy?: () => void;
  copied?: boolean;
}> = ({ label, value, mono, onCopy, copied }) => (
  <div className="py-2.5 flex items-start gap-3 text-xs sm:text-sm">
    <span className="w-36 sm:w-48 shrink-0 text-[#667085]">{label}</span>
    <span
      className={`flex-1 font-medium text-[#0F172A] break-words ${
        mono ? 'font-mono-nums' : ''
      }`}
    >
      {value?.trim() ? value : '—'}
    </span>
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
