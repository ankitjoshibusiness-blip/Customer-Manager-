import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BadgeCheck,
  Briefcase,
  Camera,
  CheckSquare,
  Copy,
  Download,
  Eye,
  FolderOpen,
  Move,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CloudUpload,
  FileText,
  Image as ImageIcon,
  Landmark,
  Pencil,
  Plus,
  Share2,
  ShieldCheck,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ApplicationDetails,
  ChecklistBucket,
  Customer,
  UploadedDocFile,
} from '../types/customer';
import {
  deleteMediaRecord,
  getMediaRecord,
  getMediaSizes,
  renameMediaRecord,
  resolveMediaUrl,
  saveMediaBlob,
} from '../services/db';
import { DocumentScannerModal } from './DocumentScannerModal';
import { AadhaarMaskModal } from './AadhaarMaskModal';
import { PdfEditorModal } from './PdfEditorModal';
import { duplicateMedia, getExtraDocsData, makeExtraDocId, saveExtraDocsData } from '../services/extraDocs';
import { isMaskedAadhaarFile, partitionAadhaarFiles } from '../utils/aadhaarMaskFiles';
import { isPdfFile } from '../utils/pdfEditorHelpers';
import { formatFileSize } from '../utils/mediaCompression';
import { BACK_PRIORITY, useBackHandler } from '../utils/backNavigation';
import {
  downloadDocumentBlob,
  downloadMultipleOrganizedBlobs,
  shareDocumentBlob,
  shareMultipleMediaBlobs,
  type OrganizedMediaItem,
  type ShareableMediaItem,
} from '../utils/documentShare';
import {
  formatSavedFolderMessage,
  type DownloadFolderContext,
} from '../utils/customerFolderPath';
import { RenameModal, type FileMenuAction } from './FileActionMenu';
import { RightSideActionDrawer } from './RightSideActionDrawer';
import {
  normalizeRenamedFilename,
  useLongPressController,
} from '../utils/fileActions';
import { scanIdentityNumbersFromDocs } from '../services/idDocScanner';
import {
  getOrderedPersonIndices,
  getPersonRoleInfo,
  getPersonTabDisplay,
  normalizePrimaryApplicantIndex,
} from '../utils/swapApplicant';
import { PersonSelectorDropdown, type PersonSelectorOption } from './PersonSelectorDropdown';
import { TransferDestinationSheet } from './TransferDestinationSheet';
import type {
  TransferDestinationOption,
  TransferScopeTab,
} from '../utils/transferDestinationHelper';
import {
  formatDocumentSlotSubtitle,
  inferDocumentMimeType,
  nextSelectionAfterSelectAll,
  nextSelectionAfterToggle,
  toggleExpandedSlotKey,
  toggleInlineFileIndex,
  toggleSelectAllInlineFiles,
  type DocumentPreviewPlaylist,
  type InlineFileSelection,
} from '../utils/multiDocumentNav';

interface CustomerChecklistProps {
  customer: Customer;
  onCustomerUpdate: (updated: Customer) => Promise<void>;
  onOpenDocumentPreview: (
    url: string,
    mimeType: string,
    name: string,
    mediaUri: string,
    folderContext?: DownloadFolderContext,
    playlist?: DocumentPreviewPlaylist
  ) => void;
  resolvedPhotoUrls?: Record<string, string>;
  customerActions?: FileMenuAction[];
  hideRightDrawer?: boolean;
}

type BucketType = 'person' | 'property' | 'other';

interface TransferSource {
  bucketType: BucketType;
  docKey: string;
  docTitle: string;
  indices: number[];
}

interface RenameDocTarget {
  bucketType: BucketType;
  docKey: string;
  fileIndex: number;
  currentName: string;
}

const PROPERTY_DOCS = [
  'Title Deed',
  'Sale Deed',
  'Gift Deed',
  '2 Number',
  'Tax Receipt',
  'Home Plan Permission',
];

export const CustomerChecklist: React.FC<CustomerChecklistProps> = ({
  customer,
  onCustomerUpdate,
  onOpenDocumentPreview,
  resolvedPhotoUrls,
  customerActions = [],
  hideRightDrawer = false,
}) => {
  const details: ApplicationDetails = useMemo(() => {
    try {
      return JSON.parse(customer.applicationDetails || '{}');
    } catch {
      return {};
    }
  }, [customer.applicationDetails]);

  const [fileSizes, setFileSizes] = useState<Record<string, number>>({});

  useEffect(() => {
    const uris: string[] = [];
    const checklist = details.documentChecklist;
    if (checklist && typeof checklist === 'object') {
      Object.values(checklist).forEach((bucket) => {
        if (!bucket || typeof bucket !== 'object') return;
        Object.entries(bucket).forEach(([key, value]) => {
          if (!key.startsWith('files_') || !Array.isArray(value)) return;
          value.forEach((item) => {
            if (item && typeof item === 'object' && typeof (item as UploadedDocFile).uri === 'string') {
              uris.push((item as UploadedDocFile).uri);
            }
          });
        });
      });
    }
    let cancelled = false;
    if (uris.length === 0) {
      setFileSizes({});
      return;
    }
    void getMediaSizes(uris).then((sizes) => {
      if (!cancelled) setFileSizes(sizes);
    });
    return () => {
      cancelled = true;
    };
  }, [details.documentChecklist]);

  const getPdfSizeLabelForFiles = (files: UploadedDocFile[]): string | undefined => {
    const pdfFiles = files.filter((f) => isPdfFile(f.name) && fileSizes[f.uri] !== undefined);
    if (pdfFiles.length === 0) return undefined;
    const totalBytes = pdfFiles.reduce((sum, f) => sum + (fileSizes[f.uri] ?? 0), 0);
    return formatFileSize(totalBytes);
  };

  const coApplicants: Array<{
    name?: string;
    workStatus?: string;
    relationship?: string;
    photoUri?: string;
  }> = useMemo(() => {
    try {
      const parsed = JSON.parse(customer.coApplicantsJson || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }, [customer.coApplicantsJson]);

  const people = useMemo(
    () => [
      customer.name.trim() || 'Applicant',
      ...coApplicants.map((co, i) => co.name?.trim() || `Co-Applicant ${i + 1}`),
    ],
    [customer.name, coApplicants]
  );

  const workTypes = useMemo(
    () => [
      details.workStatus || 'Not Working',
      ...coApplicants.map((co) => co.workStatus || 'Not Working'),
    ],
    [details.workStatus, coApplicants]
  );

  const primaryApplicantIndex = useMemo(
    () => normalizePrimaryApplicantIndex(details.primaryApplicantIndex, coApplicants.length),
    [details.primaryApplicantIndex, coApplicants.length]
  );

  const orderedPersonIndices = useMemo(
    () => getOrderedPersonIndices(coApplicants.length, primaryApplicantIndex),
    [coApplicants.length, primaryApplicantIndex]
  );

  const [selectedPerson, setSelectedPerson] = useState<number>(primaryApplicantIndex);

  useEffect(() => {
    setSelectedPerson(primaryApplicantIndex);
  }, [customer.id, primaryApplicantIndex]);

  const [requiredExpanded, setRequiredExpanded] = useState(true);
  const [categoryIndex, setCategoryIndex] = useState<number>(-1);
  const [categorySlideDir, setCategorySlideDir] = useState<'right' | 'left' | null>(null);
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [addMode, setAddMode] = useState<'category' | 'other'>('category');
  const [newDocName, setNewDocName] = useState('');

  // Document action modal state
  const [actionOpen, setActionOpen] = useState(false);
  const [manageMode, setManageMode] = useState(false);
  const [activeDocTitle, setActiveDocTitle] = useState('');
  const [activeDocKey, setActiveDocKey] = useState('');
  const [activeBucketType, setActiveBucketType] = useState<BucketType>('person');
  const [busyUpload, setBusyUpload] = useState(false);
  const [actionError, setActionError] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);

  // Selection, rename, inline multi-file expand & transfer state
  const [expandedSlotId, setExpandedSlotId] = useState<string | null>(null);
  const [inlineSelection, setInlineSelection] = useState<InlineFileSelection | null>(null);
  const [slotSelectionMode, setSlotSelectionMode] = useState(false);
  const [selectedSlots, setSelectedSlots] = useState<string[]>([]);
  const [modalSelectionMode, setModalSelectionMode] = useState(false);
  const [selectedModalIndices, setSelectedModalIndices] = useState<number[]>([]);
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferSource, setTransferSource] = useState<TransferSource | null>(null);
  const [transferTarget, setTransferTarget] = useState('');
  const [transferMode, setTransferMode] = useState<'copy' | 'move'>('copy');
  const [renameTarget, setRenameTarget] = useState<RenameDocTarget | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [aadhaarMaskFile, setAadhaarMaskFile] = useState<{ url: string; name: string } | null>(null);
  const [editingPdf, setEditingPdf] = useState<{
    file: UploadedDocFile;
    bucketType: BucketType;
    docKey: string;
    docTitle: string;
    fileIndex: number;
    blob: Blob;
  } | null>(null);
  const [statusNotice, setStatusNotice] = useState('');
  const [sharingUri, setSharingUri] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const slotLongPress = useLongPressController(420);
  const modalLongPress = useLongPressController(420);

  useEffect(() => {
    setExpandedSlotId(null);
    setInlineSelection(null);
  }, [selectedPerson, categoryIndex]);

  const handleToggleExpandSlot = (slotId: string) => {
    setExpandedSlotId((prev) => {
      const next = toggleExpandedSlotKey(prev, slotId);
      if (next !== prev) {
        setInlineSelection(null);
      }
      return next;
    });
  };

  const handleToggleInlineFile = (slotId: string, fileIndex: number) => {
    setSlotSelectionMode(false);
    setSelectedSlots([]);
    setInlineSelection((prev) => toggleInlineFileIndex(prev, slotId, fileIndex));
  };

  const handleSelectAllInline = (slotId: string, totalFiles: number) => {
    setSlotSelectionMode(false);
    setSelectedSlots([]);
    setInlineSelection((prev) => toggleSelectAllInlineFiles(prev, slotId, totalFiles));
  };

  const clearInlineSelection = () => {
    setInlineSelection(null);
  };

  const flashNotice = (message: string) => {
    setStatusNotice(message);
    window.setTimeout(() => {
      setStatusNotice((current) => (current === message ? '' : current));
    }, 3500);
  };

  // Unified device Back handler for Documents checklist sub-layers.
  // Higher-priority overlays (PDF Viewer, Scanner, Aadhaar Mask, Dropdowns) always consume Back first.
  useBackHandler(BACK_PRIORITY.SUBSCREEN, () => {
    if (renameTarget) {
      setRenameTarget(null);
      return true;
    }
    if (transferOpen) {
      setTransferOpen(false);
      return true;
    }
    if (actionOpen) {
      if (modalSelectionMode || selectedModalIndices.length > 0) {
        setModalSelectionMode(false);
        setSelectedModalIndices([]);
      } else {
        setActionOpen(false);
      }
      return true;
    }
    if (showAddDialog) {
      setShowAddDialog(false);
      return true;
    }
    if (inlineSelection && inlineSelection.indices.length > 0) {
      setInlineSelection(null);
      return true;
    }
    if (slotSelectionMode || selectedSlots.length > 0) {
      setSlotSelectionMode(false);
      setSelectedSlots([]);
      return true;
    }
    if (categoryIndex >= 0) {
      setCategorySlideDir('left');
      setCategoryIndex(-1);
      return true;
    }
    return false;
  });

  const personCategories = useMemo(
    () => [
      {
        title: 'Identity',
        subtitle: 'Personal identity proofs',
        icon: BadgeCheck,
        docs: ['Aadhaar Card', 'PAN Card'],
      },
      {
        title: 'Banking',
        subtitle: 'Bank details, cheque and ITR',
        icon: Landmark,
        docs: ['Bank Passbook', 'Bank Statement', 'Cheque', 'ITR'],
      },
      {
        title: 'Occupation',
        subtitle: 'Income and work proof',
        icon: Briefcase,
        docs: [
          (workTypes[selectedPerson] || '').toLowerCase().includes('business')
            ? 'Business Documents'
            : 'Salary Slip',
        ],
      },
    ],
    [workTypes, selectedPerson]
  );

  const checklistRoot = details.documentChecklist || {};

  const getBucketName = (bucketType: BucketType): string => {
    if (bucketType === 'other') return 'otherDocuments';
    if (bucketType === 'property') return 'propertyDocuments';
    return `person_${selectedPerson}`;
  };

  const getBucket = (bucketType: BucketType): ChecklistBucket => {
    if (bucketType === 'other') {
      return checklistRoot.otherDocuments || checklistRoot.otherDocuments_0 || {};
    }
    if (bucketType === 'property') {
      return checklistRoot.propertyDocuments || checklistRoot.propertyDocuments_0 || {};
    }
    return checklistRoot[`person_${selectedPerson}`] || {};
  };

  const getBucketFiles = (bucket: ChecklistBucket, key: string): UploadedDocFile[] => {
    const val = bucket[`files_${key}`];
    return Array.isArray(val) ? (val as UploadedDocFile[]) : [];
  };

  const getCustomDocsForCategory = (catIdx: number): string[] => {
    const bucket = getBucket('person');
    const arr = bucket[`customCat_${catIdx}`];
    return Array.isArray(arr) ? (arr as string[]) : [];
  };

  const additionalOtherDocs: string[] = useMemo(() => {
    const bucket = checklistRoot.otherDocuments || checklistRoot.otherDocuments_0 || {};
    const arr = bucket.customDocuments || bucket.customCat_4 || bucket.customOther || [];
    return Array.isArray(arr) ? (arr as string[]).filter(Boolean) : [];
  }, [checklistRoot]);

  const categoryProgress = (idx: number): [number, number] => {
    const docs = personCategories[idx].docs;
    const bucket = getBucket('person');
    const custom = getCustomDocsForCategory(idx);
    const names = [...docs, ...custom];
    const count = names.filter((name) => {
      const key = docs.includes(name) ? `cat_${idx}_${name}` : `custom_${idx}_${name}`;
      const files = getBucketFiles(bucket, key);
      return Boolean(bucket[key]) || files.length > 0;
    }).length;
    return [count, names.length];
  };

  const documentTargets = useMemo(() => {
    const targets: Array<{ bucketName: string; key: string; label: string }> = [];
    people.forEach((person, personIndex) => {
      const categories = [
        ['Identity', ['Aadhaar Card', 'PAN Card']],
        ['Banking', ['Bank Passbook', 'Bank Statement', 'Cheque', 'ITR']],
        [
          'Occupation',
          [
            (workTypes[personIndex] || '').toLowerCase().includes('business')
              ? 'Business Documents'
              : 'Salary Slip',
          ],
        ],
      ] as Array<[string, string[]]>;
      const bucketName = `person_${personIndex}`;
      const bucket = (checklistRoot[bucketName] || {}) as ChecklistBucket;
      categories.forEach(([categoryName, docs], catIdx) => {
        docs.forEach((doc) =>
          targets.push({
            bucketName,
            key: `cat_${catIdx}_${doc}`,
            label: `${person} · ${categoryName} · ${doc}`,
          })
        );
        const custom = bucket[`customCat_${catIdx}`];
        if (Array.isArray(custom)) {
          (custom as string[]).forEach((doc) =>
            targets.push({
              bucketName,
              key: `custom_${catIdx}_${doc}`,
              label: `${person} · ${categoryName} · ${doc}`,
            })
          );
        }
      });
    });
    PROPERTY_DOCS.forEach((doc) =>
      targets.push({ bucketName: 'propertyDocuments', key: `property_${doc}`, label: `Property · ${doc}` })
    );
    const otherBucket = (checklistRoot.otherDocuments || checklistRoot.otherDocuments_0 || {}) as ChecklistBucket;
    const otherNames = Array.isArray(otherBucket.customDocuments)
      ? (otherBucket.customDocuments as string[])
      : additionalOtherDocs;
    otherNames.forEach((doc) =>
      targets.push({ bucketName: 'otherDocuments', key: `custom_${doc}`, label: `Other · ${doc}` })
    );
    return targets;
  }, [people, workTypes, checklistRoot, additionalOtherDocs]);

  const documentTransferOptions = useMemo((): TransferDestinationOption[] => {
    const extraData = getExtraDocsData();
    const list: TransferDestinationOption[] = [];

    documentTargets.forEach((item) => {
      const value = `${item.bucketName}::${item.key}`;
      if (item.bucketName === 'propertyDocuments') {
        const title = item.key.replace(/^property_/, '');
        list.push({
          value,
          title,
          subtitle: 'Property Documents',
          groupId: 'propertyDocuments',
          groupLabel: 'Property Documents',
          scopeId: 'property_other',
          kind: 'property_doc',
          searchText: item.label,
        });
      } else if (item.bucketName === 'otherDocuments') {
        const title = item.key.replace(/^custom_/, '');
        list.push({
          value,
          title,
          subtitle: 'Other Documents',
          groupId: 'otherDocuments',
          groupLabel: 'Other Documents',
          scopeId: 'property_other',
          kind: 'other_doc',
          searchText: item.label,
        });
      } else {
        const parts = item.label.split(' · ');
        const personLabel = parts[0] || 'Applicant';
        const categoryLabel = parts[1] || 'Documents';
        const docTitle = parts.slice(2).join(' · ') || item.key;
        list.push({
          value,
          title: docTitle,
          subtitle: `${personLabel} · ${categoryLabel}`,
          groupId: item.bucketName,
          groupLabel: personLabel,
          scopeId: 'people',
          kind: 'person_doc',
          searchText: item.label,
        });
      }
    });

    list.push({
      value: '__extraDocs::__root__',
      title: 'All Extra Documents',
      subtitle: 'Extra Docs library',
      groupId: 'extraDocs',
      groupLabel: 'Extra Documents',
      scopeId: 'extra',
      kind: 'extra_doc',
      searchText: 'Extra Documents All Documents',
    });

    extraData.folders.forEach((folder) => {
      list.push({
        value: `__extraDocs::${folder.id}`,
        title: folder.name,
        subtitle: 'Extra Documents folder',
        groupId: 'extraDocs',
        groupLabel: 'Extra Documents',
        scopeId: 'extra',
        kind: 'extra_doc',
        searchText: `Extra Documents ${folder.name}`,
      });
    });

    return list;
  }, [documentTargets, transferOpen]);

  const documentTransferScopes: TransferScopeTab[] = [
    { id: 'all', label: 'All' },
    { id: 'people', label: 'People' },
    { id: 'property_other', label: 'Property & Other' },
    { id: 'extra', label: 'Extra Docs' },
  ];

  const buildDocFolderContext = (
    bucketType: BucketType,
    docTitle?: string
  ): DownloadFolderContext => {
    const customerName = customer.name.trim() || 'Customer';
    let personOrSection: string;
    if (bucketType === 'property') {
      personOrSection = 'Property Documents';
    } else if (bucketType === 'other') {
      personOrSection = 'Other Documents';
    } else {
      const role = getPersonRoleInfo(selectedPerson, primaryApplicantIndex);
      const personName = people[selectedPerson]?.trim() || '';
      if (role.isPrimary) {
        personOrSection =
          personName && personName.toLowerCase() !== customerName.toLowerCase()
            ? `Applicant - ${personName}`
            : 'Applicant';
      } else {
        personOrSection = personName
          ? `Co-applicant ${role.coNumber} - ${personName}`
          : `Co-applicant ${role.coNumber}`;
      }
    }
    return {
      customerName,
      category: 'Documents',
      personOrSection,
      documentTitle: docTitle?.trim() || undefined,
    };
  };

  const openStoredDocument = async (
    file: UploadedDocFile,
    bucketType: BucketType = activeBucketType,
    docTitle: string = activeDocTitle,
    playlist?: DocumentPreviewPlaylist
  ) => {
    const resolved = await resolveMediaUrl(file.uri);
    if (resolved) {
      onOpenDocumentPreview(
        resolved.url,
        resolved.mimeType,
        file.name,
        file.uri,
        buildDocFolderContext(bucketType, docTitle),
        playlist
      );
    } else {
      flashNotice('Could not open this document file.');
    }
  };

  const shareStoredDocument = async (
    file: UploadedDocFile,
    bucketType: BucketType = activeBucketType,
    docTitle: string = activeDocTitle
  ) => {
    if (sharingUri) return;
    setSharingUri(file.uri);
    try {
      const record = await getMediaRecord(file.uri);
      if (!record) {
        flashNotice('Document file could not be loaded for sharing.');
        return;
      }
      const outcome = await shareDocumentBlob(
        record.blob,
        file.name || record.name,
        record.mimeType,
        buildDocFolderContext(bucketType, docTitle)
      );
      if (outcome === 'downloaded') {
        flashNotice('Saved to device — ready to share.');
      }
    } catch (error) {
      flashNotice(error instanceof Error ? error.message : 'Could not share this document.');
    } finally {
      setSharingUri(null);
    }
  };

  const shareMultipleDocuments = async (files: UploadedDocFile[], title: string) => {
    if (sharingUri || files.length === 0) return;
    setSharingUri('__multi__');
    try {
      const items: ShareableMediaItem[] = [];
      for (const file of files) {
        const record = await getMediaRecord(file.uri);
        if (record) {
          items.push({
            blob: record.blob,
            fileName: file.name || record.name,
            mimeType: record.mimeType,
          });
        }
      }
      if (items.length === 0) {
        flashNotice('Could not load selected document files.');
        return;
      }
      const outcome = await shareMultipleMediaBlobs(
        items,
        title,
        buildDocFolderContext(activeBucketType, activeDocTitle)
      );
      if (outcome === 'downloaded') {
        flashNotice('Saved to device — ready to share.');
      }
    } catch (error) {
      flashNotice(error instanceof Error ? error.message : 'Could not share selected documents.');
    } finally {
      setSharingUri(null);
    }
  };

  const downloadStoredDocument = async (
    file: UploadedDocFile,
    bucketType: BucketType = activeBucketType,
    docTitle: string = activeDocTitle
  ) => {
    if (sharingUri) return;
    setSharingUri(file.uri);
    try {
      const record = await getMediaRecord(file.uri);
      if (!record) {
        flashNotice('Document file could not be loaded for download.');
        return;
      }
      const folderContext = buildDocFolderContext(bucketType, docTitle);
      const result = await downloadDocumentBlob(
        record.blob,
        file.name || record.name,
        record.mimeType,
        folderContext
      );
      flashNotice(formatSavedFolderMessage(result.destination, result.folderPath));
    } catch (error) {
      flashNotice(error instanceof Error ? error.message : 'Could not download this document.');
    } finally {
      setSharingUri(null);
    }
  };

  const downloadMultipleStoredDocuments = async (
    entries: Array<{ file: UploadedDocFile; bucketType: BucketType; docTitle: string }>
  ) => {
    if (sharingUri || entries.length === 0) return;
    setSharingUri(entries[0].file.uri);
    try {
      const items: OrganizedMediaItem[] = [];
      for (const entry of entries) {
        const record = await getMediaRecord(entry.file.uri);
        if (record) {
          items.push({
            blob: record.blob,
            fileName: entry.file.name || record.name,
            mimeType: record.mimeType,
            folderContext: buildDocFolderContext(entry.bucketType, entry.docTitle),
          });
        }
      }
      if (items.length === 0) {
        flashNotice('Selected documents could not be loaded for download.');
        return;
      }
      const defaultCtx =
        entries.every(
          (e) => e.docTitle === entries[0].docTitle && e.bucketType === entries[0].bucketType
        )
          ? buildDocFolderContext(entries[0].bucketType, entries[0].docTitle)
          : { customerName: customer.name.trim() || 'Customer', category: 'Documents' as const };
      const result = await downloadMultipleOrganizedBlobs(items, defaultCtx);
      flashNotice(formatSavedFolderMessage(result.destination, result.folderPath, result.count));
    } catch (error) {
      flashNotice(error instanceof Error ? error.message : 'Could not download selected documents.');
    } finally {
      setSharingUri(null);
    }
  };

  const openDocumentFromTile = async (
    key: string,
    bucketType: BucketType,
    docTitle?: string,
    fileIndex = 0
  ) => {
    const files = getBucketFiles(getBucket(bucketType), key);
    if (files.length === 0) return;
    const safeIdx = Math.max(0, Math.min(files.length - 1, fileIndex));
    const target = files[safeIdx];
    const resolvedTitle = docTitle || key.replace(/^(property_|custom_|cat_\d+_)/, '');
    const playlist: DocumentPreviewPlaylist | undefined =
      files.length > 1
        ? {
            docTitle: resolvedTitle,
            files: files.map((item) => ({
              uri: item.uri,
              name: item.name,
              source: item.source,
              size: fileSizes[item.uri],
            })),
            activeIndex: safeIdx,
          }
        : undefined;
    await openStoredDocument(target, bucketType, resolvedTitle, playlist);
  };

  const saveBucketUpdate = async (
    bucketType: BucketType,
    updater: (bucket: ChecklistBucket) => ChecklistBucket
  ): Promise<Customer> => {
    const bucketName = getBucketName(bucketType);
    const currentBucket = { ...getBucket(bucketType) };
    const nextBucket = updater(currentBucket);
    const nextDetails: ApplicationDetails = {
      ...details,
      documentChecklist: {
        ...checklistRoot,
        [bucketName]: nextBucket,
      },
    };
    const updatedCustomer: Customer = {
      ...customer,
      applicationDetails: JSON.stringify(nextDetails),
    };
    await onCustomerUpdate(updatedCustomer);
    return updatedCustomer;
  };

  const tryAutoExtractIdentityFromUpload = async (
    baseCustomer: Customer,
    bucketType: BucketType,
    docKey: string,
    personIndex: number,
    newUris: string[]
  ) => {
    if (bucketType !== 'person' || newUris.length === 0) return;
    const lowerKey = docKey.toLowerCase();
    const isAadhaarSlot = lowerKey.includes('aadhaar') || lowerKey.includes('aadhar');
    const isPanSlot = lowerKey.includes('pan card') || /_pan\b/.test(lowerKey) || lowerKey.endsWith('pan');
    if (!isAadhaarSlot && !isPanSlot) return;

    try {
      const scanResult = await scanIdentityNumbersFromDocs({
        aadhaarUris: isAadhaarSlot ? newUris : [],
        panUris: isPanSlot ? newUris : [],
      });
      const foundAadhaar = scanResult.aadhaarNumber?.trim() || '';
      const foundPan = scanResult.panNumber?.trim() || '';
      if (!foundAadhaar && !foundPan) return;

      if (personIndex === 0) {
        const parsedDetails = JSON.parse(baseCustomer.applicationDetails || '{}') as ApplicationDetails;
        const currentAadhaar = (parsedDetails.aadhaarNumber || '').trim();
        const currentPan = (parsedDetails.panNumber || '').trim();
        const nextAadhaar =
          foundAadhaar && (!currentAadhaar || currentAadhaar.toUpperCase().startsWith('XXXX') || !foundAadhaar.startsWith('XXXX'))
            ? foundAadhaar
            : currentAadhaar;
        const nextPan = foundPan || currentPan;
        if (nextAadhaar !== currentAadhaar || nextPan !== currentPan) {
          await onCustomerUpdate({
            ...baseCustomer,
            applicationDetails: JSON.stringify({
              ...parsedDetails,
              aadhaarNumber: nextAadhaar,
              panNumber: nextPan,
            }),
          });
          flashNotice(
            foundAadhaar && foundPan
              ? 'Aadhaar & PAN numbers fetched into Details.'
              : foundAadhaar
                ? 'Aadhaar Card number fetched into Details.'
                : 'PAN Card number fetched into Details.'
          );
        }
      } else {
        const parsedCo = JSON.parse(baseCustomer.coApplicantsJson || '[]') as Array<Record<string, unknown>>;
        const coIdx = personIndex - 1;
        if (!Array.isArray(parsedCo) || !parsedCo[coIdx]) return;
        const currentAadhaar = String(parsedCo[coIdx].aadhaarNumber ?? '').trim();
        const currentPan = String(parsedCo[coIdx].panNumber ?? '').trim();
        const nextAadhaar =
          foundAadhaar && (!currentAadhaar || currentAadhaar.toUpperCase().startsWith('XXXX') || !foundAadhaar.startsWith('XXXX'))
            ? foundAadhaar
            : currentAadhaar;
        const nextPan = foundPan || currentPan;
        if (nextAadhaar !== currentAadhaar || nextPan !== currentPan) {
          parsedCo[coIdx] = {
            ...parsedCo[coIdx],
            aadhaarNumber: nextAadhaar,
            panNumber: nextPan,
          };
          await onCustomerUpdate({
            ...baseCustomer,
            coApplicantsJson: JSON.stringify(parsedCo),
          });
          flashNotice(
            foundAadhaar && foundPan
              ? 'Co-applicant Aadhaar & PAN fetched into Details.'
              : foundAadhaar
                ? 'Co-applicant Aadhaar number fetched into Details.'
                : 'Co-applicant PAN number fetched into Details.'
          );
        }
      }
    } catch {
      // Non-fatal: Details tab still offers manual "Fetch from Docs"
    }
  };

  const openPdfEditorForDoc = async (
    file: UploadedDocFile,
    bucketType: BucketType,
    docKey: string,
    fileIndex: number,
    docTitle?: string
  ) => {
    try {
      const record = await getMediaRecord(file.uri);
      if (!record || !isPdfFile(file.name, record.mimeType)) {
        flashNotice('Only PDF files can be opened in the PDF Editor.');
        return;
      }
      setEditingPdf({
        file,
        bucketType,
        docKey,
        docTitle: docTitle || activeDocTitle || docKey,
        fileIndex,
        blob: record.blob,
      });
    } catch (error) {
      flashNotice(error instanceof Error ? error.message : 'Could not open PDF Editor.');
    }
  };

  const saveEditedPdf = async (blob: Blob, name: string, mode: 'original' | 'new') => {
    if (!editingPdf) return;
    const current = editingPdf;
    const newUri = await saveMediaBlob(blob, name, 'application/pdf');
    try {
      await saveBucketUpdate(current.bucketType, (bucket) => {
        const files = getBucketFiles(bucket, current.docKey);
        const nextFiles =
          mode === 'original'
            ? files.map((item, index) =>
                index === current.fileIndex ? { ...item, uri: newUri, name, source: 'PDF Editor' } : item
              )
            : [...files, { uri: newUri, name, source: 'PDF Editor' }];
        return { ...bucket, [current.docKey]: true, [`files_${current.docKey}`]: nextFiles };
      });
      if (mode === 'original') await deleteMediaRecord(current.file.uri);
      setEditingPdf(null);
      flashNotice(mode === 'original' ? 'Original PDF updated.' : `Saved "${name}".`);
    } catch (error) {
      await deleteMediaRecord(newUri);
      throw error;
    }
  };

  const openTransferDialog = (source: TransferSource, mode: 'copy' | 'move') => {
    if (source.indices.length === 0) return;
    setTransferSource(source);
    setTransferMode(mode);
    setTransferTarget('');
    setTransferOpen(true);
  };

  const handleTransferToFolder = async () => {
    if (!transferSource || transferSource.indices.length === 0 || !transferTarget) return;
    const { bucketType, docKey, docTitle, indices } = transferSource;
    const sourceFiles = getBucketFiles(getBucket(bucketType), docKey);
    const selectedSet = new Set(indices);
    const movingFiles = sourceFiles.filter((_, idx) => selectedSet.has(idx));
    if (movingFiles.length === 0) return;

    if (transferTarget.startsWith('__extraDocs::')) {
      setBusyUpload(true);
      try {
        const folderValue = transferTarget.slice('__extraDocs::'.length);
        const folderId = folderValue === '__root__' ? null : folderValue;
        const extraData = getExtraDocsData();
        const appended = [];
        for (const sourceFile of movingFiles) {
          const uri =
            transferMode === 'copy'
              ? await duplicateMedia(sourceFile.uri, sourceFile.name)
              : sourceFile.uri;
          appended.push({
            id: makeExtraDocId(),
            folderId,
            name: sourceFile.name,
            uri,
            source: `From ${customer.name}`,
            createdAt: Date.now(),
          });
        }
        saveExtraDocsData({
          ...extraData,
          files: [...extraData.files, ...appended],
        });
        if (transferMode === 'move') {
          const remaining = sourceFiles.filter((_, idx) => !selectedSet.has(idx));
          await saveBucketUpdate(bucketType, (bucket) => ({
            ...bucket,
            [docKey]: remaining.length > 0,
            [`files_${docKey}`]: remaining,
          }));
        }
        setTransferOpen(false);
        setTransferSource(null);
        setTransferTarget('');
        setSelectedModalIndices([]);
        setInlineSelection(null);
        if (transferMode === 'move') {
          const remainingCount = sourceFiles.length - movingFiles.length;
          if (remainingCount <= 1 && expandedSlotId === `${bucketType}::${docKey}`) {
            setExpandedSlotId(null);
          }
        }
        flashNotice(
          transferMode === 'copy'
            ? `Copied ${movingFiles.length} file(s) to Extra Docs.`
            : `Moved ${movingFiles.length} file(s) to Extra Docs.`
        );
      } catch (error) {
        setActionError(error instanceof Error ? error.message : 'Could not transfer document.');
      } finally {
        setBusyUpload(false);
      }
      return;
    }

    const sourceBucketName = getBucketName(bucketType);
    const target = documentTargets.find((item) => `${item.bucketName}::${item.key}` === transferTarget);
    if (!target || (target.key === docKey && target.bucketName === sourceBucketName)) return;

    setBusyUpload(true);
    try {
      const root = { ...(details.documentChecklist || {}) };
      const sourceBucket = { ...((root[sourceBucketName] || getBucket(bucketType)) as ChecklistBucket) };
      const destinationBucket =
        target.bucketName === sourceBucketName
          ? sourceBucket
          : { ...((root[target.bucketName] || {}) as ChecklistBucket) };
      const destinationFiles = getBucketFiles(destinationBucket, target.key);
      const nextEntries: UploadedDocFile[] = [];
      for (const sourceFile of movingFiles) {
        const movedUri =
          transferMode === 'copy'
            ? await duplicateMedia(sourceFile.uri, sourceFile.name)
            : sourceFile.uri;
        nextEntries.push({
          ...sourceFile,
          uri: movedUri,
          source: transferMode === 'copy' ? `Copied from ${docTitle}` : `Moved from ${docTitle}`,
        });
      }
      destinationBucket[`files_${target.key}`] = [...destinationFiles, ...nextEntries];
      destinationBucket[target.key] = true;
      if (transferMode === 'move') {
        const remaining = sourceFiles.filter((_, idx) => !selectedSet.has(idx));
        sourceBucket[`files_${docKey}`] = remaining;
        sourceBucket[docKey] = remaining.length > 0;
      }
      root[sourceBucketName] = sourceBucket;
      root[target.bucketName] = destinationBucket;
      await onCustomerUpdate({
        ...customer,
        applicationDetails: JSON.stringify({ ...details, documentChecklist: root }),
      });
      setTransferOpen(false);
      setTransferSource(null);
      setTransferTarget('');
      setSelectedModalIndices([]);
      setInlineSelection(null);
      if (transferMode === 'move') {
        const remainingCount = sourceFiles.length - movingFiles.length;
        if (remainingCount <= 1 && expandedSlotId === `${bucketType}::${docKey}`) {
          setExpandedSlotId(null);
        }
      }
      flashNotice(
        transferMode === 'copy'
          ? `Copied ${movingFiles.length} file(s).`
          : `Moved ${movingFiles.length} file(s).`
      );
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not transfer document.');
    } finally {
      setBusyUpload(false);
    }
  };

  const handleRenameSubmit = async (requestedName: string) => {
    if (!renameTarget) return;
    setRenaming(true);
    try {
      const { bucketType, docKey, fileIndex, currentName } = renameTarget;
      const normalized = normalizeRenamedFilename(currentName, requestedName);
      const files = getBucketFiles(getBucket(bucketType), docKey);
      const target = files[fileIndex];
      if (!target) {
        setRenameTarget(null);
        return;
      }
      await renameMediaRecord(target.uri, normalized);
      await saveBucketUpdate(bucketType, (bucket) => {
        const current = getBucketFiles(bucket, docKey);
        return {
          ...bucket,
          [`files_${docKey}`]: current.map((item, idx) =>
            idx === fileIndex ? { ...item, name: normalized } : item
          ),
        };
      });
      setRenameTarget(null);
      flashNotice(`Renamed to ${normalized}`);
    } catch (error) {
      flashNotice(error instanceof Error ? error.message : 'Could not rename document.');
    } finally {
      setRenaming(false);
    }
  };

  const openActions = (title: string, key: string, bucketType: BucketType, manage = false) => {
    setActiveDocTitle(title);
    setActiveDocKey(key);
    setActiveBucketType(bucketType);
    setManageMode(manage);
    setModalSelectionMode(false);
    setSelectedModalIndices([]);
    setActionError('');
    setActionOpen(true);
  };

  const toggleSlotSelection = (slotId: string) => {
    const next = nextSelectionAfterToggle(selectedSlots, slotId);
    setSelectedSlots(next.items);
    setSlotSelectionMode(next.active);
  };

  const toggleModalFileSelection = (idx: number) => {
    const next = nextSelectionAfterToggle(selectedModalIndices, idx);
    setSelectedModalIndices(next.items);
    setModalSelectionMode(next.active);
  };

  const toggleSelectAllModalFiles = () => {
    const next = nextSelectionAfterSelectAll(
      activeFiles.map((_, idx) => idx),
      selectedModalIndices
    );
    setSelectedModalIndices(next.items);
    setModalSelectionMode(next.active);
  };

  const handleImportFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(e.target.files || []);
    e.target.value = '';
    if (selectedFiles.length === 0) return;
    setBusyUpload(true);
    setActionError('');
    try {
      const added: UploadedDocFile[] = [];
      for (const file of selectedFiles) {
        const mimeType = inferDocumentMimeType(file.name, file.type);
        const uri = await saveMediaBlob(file, file.name, mimeType);
        added.push({ uri, name: file.name, source: 'Imported' });
      }
      const updatedCustomer = await saveBucketUpdate(activeBucketType, (bucket) => {
        const existing = getBucketFiles(bucket, activeDocKey);
        return {
          ...bucket,
          [activeDocKey]: true,
          [`files_${activeDocKey}`]: [...existing, ...added],
        };
      });
      const uploadBucketType = activeBucketType;
      const uploadDocKey = activeDocKey;
      const uploadPersonIdx = selectedPerson;
      setActionOpen(false);
      flashNotice(`Imported ${added.length} file${added.length === 1 ? '' : 's'}.`);
      void tryAutoExtractIdentityFromUpload(
        updatedCustomer,
        uploadBucketType,
        uploadDocKey,
        uploadPersonIdx,
        added.map((item) => item.uri)
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to import document');
    } finally {
      setBusyUpload(false);
    }
  };

  const handleScannerPdfSaved = async (pdfBlob: Blob, pageCount: number) => {
    setBusyUpload(true);
    setActionError('');
    try {
      const stamp = new Date().toISOString().slice(0, 10);
      const pdfName = `${activeDocTitle} (Scanned ${pageCount}p ${stamp}).pdf`;
      const uri = await saveMediaBlob(pdfBlob, pdfName, 'application/pdf');
      const updatedCustomer = await saveBucketUpdate(activeBucketType, (bucket) => {
        const existing = getBucketFiles(bucket, activeDocKey);
        return {
          ...bucket,
          [activeDocKey]: true,
          [`files_${activeDocKey}`]: [
            ...existing,
            { uri, name: pdfName, source: 'Google Scanner' },
          ],
        };
      });
      const uploadBucketType = activeBucketType;
      const uploadDocKey = activeDocKey;
      const uploadPersonIdx = selectedPerson;
      setScannerOpen(false);
      setActionOpen(false);
      void tryAutoExtractIdentityFromUpload(
        updatedCustomer,
        uploadBucketType,
        uploadDocKey,
        uploadPersonIdx,
        [uri]
      );
    } finally {
      setBusyUpload(false);
    }
  };

  const handleDeleteIndices = async (bucketType: BucketType, docKey: string, indices: number[]) => {
    const removeSet = new Set(indices);
    const bucket = getBucket(bucketType);
    const files = getBucketFiles(bucket, docKey);
    let deletedCount = 0;
    for (let i = 0; i < files.length; i += 1) {
      if (removeSet.has(i)) {
        await deleteMediaRecord(files[i].uri);
        deletedCount += 1;
      }
    }
    const nextFiles = files.filter((_, i) => !removeSet.has(i));
    await saveBucketUpdate(bucketType, (b) => ({
      ...b,
      [docKey]: nextFiles.length > 0,
      [`files_${docKey}`]: nextFiles,
    }));
    setSelectedModalIndices([]);
    setInlineSelection(null);
    if (nextFiles.length <= 1 && expandedSlotId === `${bucketType}::${docKey}`) {
      setExpandedSlotId(null);
    }
    if (deletedCount > 0) {
      flashNotice(`Deleted ${deletedCount} file${deletedCount === 1 ? '' : 's'}.`);
    }
  };

  const handleAddCustomDocument = async () => {
    const trimmed = newDocName.trim();
    if (!trimmed) {
      setShowAddDialog(false);
      return;
    }
    if (addMode === 'other') {
      await saveBucketUpdate('other', (b) => {
        const existing = Array.isArray(b.customDocuments) ? (b.customDocuments as string[]) : [];
        if (existing.some((x) => x.toLowerCase() === trimmed.toLowerCase())) return b;
        return { ...b, customDocuments: [...existing, trimmed] };
      });
    } else if (categoryIndex >= 0) {
      const key = `customCat_${categoryIndex}`;
      await saveBucketUpdate('person', (b) => {
        const existing = Array.isArray(b[key]) ? (b[key] as string[]) : [];
        if (existing.some((x) => x.toLowerCase() === trimmed.toLowerCase())) return b;
        return { ...b, [key]: [...existing, trimmed] };
      });
    }
    setNewDocName('');
    setShowAddDialog(false);
  };

  // Multi-select helpers for checklist slots (hold-to-select on uploaded ChecklistRows)
  const parseSlotId = (slotId: string): { bucketType: BucketType; key: string } => {
    const idx = slotId.indexOf('::');
    return {
      bucketType: slotId.slice(0, idx) as BucketType,
      key: slotId.slice(idx + 2),
    };
  };

  const getSelectedSlotFiles = (): UploadedDocFile[] => {
    const out: UploadedDocFile[] = [];
    for (const slotId of selectedSlots) {
      const { bucketType, key } = parseSlotId(slotId);
      out.push(...getBucketFiles(getBucket(bucketType), key));
    }
    return out;
  };

  const handleDeleteSelectedSlots = async () => {
    if (selectedSlots.length === 0) return;
    const root = { ...(details.documentChecklist || {}) };
    for (const slotId of selectedSlots) {
      const { bucketType, key } = parseSlotId(slotId);
      const bucketName = getBucketName(bucketType);
      const bucket = { ...((root[bucketName] || getBucket(bucketType)) as ChecklistBucket) };
      const files = getBucketFiles(bucket, key);
      for (const file of files) {
        await deleteMediaRecord(file.uri);
      }
      bucket[key] = false;
      bucket[`files_${key}`] = [];
      root[bucketName] = bucket;
    }
    await onCustomerUpdate({
      ...customer,
      applicationDetails: JSON.stringify({ ...details, documentChecklist: root }),
    });
    setSlotSelectionMode(false);
    setSelectedSlots([]);
    flashNotice('Selected documents deleted.');
  };

  const resolveSlotTitle = (bucketType: BucketType, key: string): string => {
    if (bucketType === 'property') return key.replace(/^property_/, '');
    if (bucketType === 'other') return key.replace(/^custom_/, '');
    return key.replace(/^(cat|custom)_\d+_/, '');
  };

  const singleSelectedSlot = useMemo(() => {
    if (selectedSlots.length !== 1) return null;
    const { bucketType, key } = parseSlotId(selectedSlots[0]);
    const files = getBucketFiles(getBucket(bucketType), key);
    if (files.length === 0) return null;
    return {
      bucketType,
      key,
      title: resolveSlotTitle(bucketType, key),
      files,
    };
  }, [selectedSlots, details.documentChecklist, selectedPerson]);

  const clearSlotSelection = () => {
    setSlotSelectionMode(false);
    setSelectedSlots([]);
  };

  const documentsMainMenuActions: FileMenuAction[] = [
    {
      id: 'toggle-select-docs',
      label: slotSelectionMode || selectedSlots.length > 0 ? 'Exit selection' : 'Select documents',
      icon: <CheckSquare className="w-4 h-4" />,
      onClick: () => {
        if (slotSelectionMode || selectedSlots.length > 0) {
          clearSlotSelection();
        } else {
          setInlineSelection(null);
          setSlotSelectionMode(true);
        }
      },
    },
    ...(selectedSlots.length > 0
      ? [
          {
            id: 'main-share',
            label: `Share (${getSelectedSlotFiles().length} file${getSelectedSlotFiles().length === 1 ? '' : 's'})`,
            icon: <Share2 className="w-4 h-4" />,
            dividerBefore: true,
            disabled: Boolean(sharingUri) || getSelectedSlotFiles().length === 0,
            onClick: () =>
              void shareMultipleDocuments(
                getSelectedSlotFiles(),
                singleSelectedSlot ? singleSelectedSlot.title : `${customer.name} Documents`
              ),
          },
          ...(singleSelectedSlot
            ? [
                {
                  id: 'main-manage',
                  label: 'Manage / Upload more',
                  icon: <FolderOpen className="w-4 h-4" />,
                  onClick: () =>
                    openActions(
                      singleSelectedSlot.title,
                      singleSelectedSlot.key,
                      singleSelectedSlot.bucketType,
                      true
                    ),
                },
                ...(isPdfFile(singleSelectedSlot.files[0].name)
                  ? [
                      {
                        id: 'main-edit-pdf',
                        label: 'Edit PDF',
                        icon: <FileText className="w-4 h-4" />,
                        onClick: () =>
                          void openPdfEditorForDoc(
                            singleSelectedSlot.files[0],
                            singleSelectedSlot.bucketType,
                            singleSelectedSlot.key,
                            0,
                            singleSelectedSlot.title
                          ),
                      },
                    ]
                  : []),
                {
                  id: 'main-rename',
                  label: 'Rename',
                  icon: <Pencil className="w-4 h-4" />,
                  onClick: () =>
                    setRenameTarget({
                      bucketType: singleSelectedSlot.bucketType,
                      docKey: singleSelectedSlot.key,
                      fileIndex: 0,
                      currentName: singleSelectedSlot.files[0].name,
                    }),
                },
                {
                  id: 'main-copy',
                  label: 'Copy',
                  icon: <Copy className="w-4 h-4" />,
                  onClick: () =>
                    openTransferDialog(
                      {
                        bucketType: singleSelectedSlot.bucketType,
                        docKey: singleSelectedSlot.key,
                        docTitle: singleSelectedSlot.title,
                        indices: singleSelectedSlot.files.map((_, idx) => idx),
                      },
                      'copy'
                    ),
                },
                {
                  id: 'main-move',
                  label: 'Move',
                  icon: <Move className="w-4 h-4" />,
                  onClick: () =>
                    openTransferDialog(
                      {
                        bucketType: singleSelectedSlot.bucketType,
                        docKey: singleSelectedSlot.key,
                        docTitle: singleSelectedSlot.title,
                        indices: singleSelectedSlot.files.map((_, idx) => idx),
                      },
                      'move'
                    ),
                },
              ]
            : []),
          {
            id: 'main-download',
            label: selectedSlots.length > 1 ? 'Download selected' : 'Download',
            icon: <Download className="w-4 h-4" />,
            disabled: Boolean(sharingUri) || getSelectedSlotFiles().length === 0,
            onClick: () => {
              const allEntries = selectedSlots.flatMap((slotId) => {
                const { bucketType, key } = parseSlotId(slotId);
                const docTitle = resolveSlotTitle(bucketType, key);
                return getBucketFiles(getBucket(bucketType), key).map((file) => ({
                  file,
                  bucketType,
                  docTitle,
                }));
              });
              void downloadMultipleStoredDocuments(allEntries);
            },
          },
          {
            id: 'main-delete',
            label: 'Delete selected',
            icon: <Trash2 className="w-4 h-4" />,
            danger: true,
            dividerBefore: true,
            onClick: () => void handleDeleteSelectedSlots(),
          },
        ]
      : []),
  ];

  const activeBucket = getBucket(activeBucketType);
  const activeFiles = getBucketFiles(activeBucket, activeDocKey);
  const slotSelectionActive = slotSelectionMode || selectedSlots.length > 0;
  const modalSelectionActive = modalSelectionMode || selectedModalIndices.length > 0;

  const modalDrawerActions: FileMenuAction[] = activeFiles.length > 0
    ? [
        {
          id: 'modal-toggle-select',
          label: modalSelectionActive ? 'Exit selection' : 'Select files',
          icon: <CheckSquare className="w-4 h-4" />,
          onClick: () => {
            if (modalSelectionActive) {
              setModalSelectionMode(false);
              setSelectedModalIndices([]);
            } else {
              setModalSelectionMode(true);
            }
          },
        },
        ...(selectedModalIndices.length > 0
          ? [
              {
                id: 'modal-share',
                label: `Share (${selectedModalIndices.length})`,
                icon: <Share2 className="w-4 h-4" />,
                dividerBefore: true,
                disabled: Boolean(sharingUri),
                onClick: () =>
                  void shareMultipleDocuments(
                    selectedModalIndices.map((idx) => activeFiles[idx]).filter(Boolean),
                    activeDocTitle
                  ),
              },
              ...(selectedModalIndices.length === 1 && activeFiles[selectedModalIndices[0]]
                ? [
                    ...(isPdfFile(activeFiles[selectedModalIndices[0]].name)
                      ? [
                          {
                            id: 'modal-edit-pdf',
                            label: 'Edit PDF',
                            icon: <FileText className="w-4 h-4" />,
                            onClick: () => {
                              const idx = selectedModalIndices[0];
                              const f = activeFiles[idx];
                              if (f) {
                                void openPdfEditorForDoc(
                                  f,
                                  activeBucketType,
                                  activeDocKey,
                                  idx,
                                  activeDocTitle
                                );
                              }
                            },
                          },
                        ]
                      : []),
                    {
                      id: 'modal-rename',
                      label: 'Rename',
                      icon: <Pencil className="w-4 h-4" />,
                      onClick: () => {
                        const idx = selectedModalIndices[0];
                        const f = activeFiles[idx];
                        if (f) {
                          setRenameTarget({
                            bucketType: activeBucketType,
                            docKey: activeDocKey,
                            fileIndex: idx,
                            currentName: f.name,
                          });
                        }
                      },
                    },
                    {
                      id: 'modal-download',
                      label: 'Download',
                      icon: <Download className="w-4 h-4" />,
                      onClick: () => {
                        const f = activeFiles[selectedModalIndices[0]];
                        if (f) {
                          void downloadStoredDocument(
                            f,
                            activeBucketType,
                            activeDocTitle
                          );
                        }
                      },
                    },
                    ...(/aadhaar|aadhar/i.test(activeDocTitle + ' ' + activeDocKey) &&
                    !isMaskedAadhaarFile(activeFiles[selectedModalIndices[0]])
                      ? [
                          {
                            id: 'modal-mask',
                            label: 'Mask Aadhaar',
                            icon: <ShieldCheck className="w-4 h-4" />,
                            onClick: async () => {
                              const f = activeFiles[selectedModalIndices[0]];
                              if (!f) return;
                              const resolved = await resolveMediaUrl(f.uri);
                              if (resolved) setAadhaarMaskFile({ url: resolved.url, name: f.name });
                              else setActionError('Could not open this Aadhaar file for masking.');
                            },
                          },
                        ]
                      : []),
                  ]
                : [
                    {
                      id: 'modal-download-multi',
                      label: 'Download selected',
                      icon: <Download className="w-4 h-4" />,
                      onClick: () =>
                        void downloadMultipleStoredDocuments(
                          selectedModalIndices
                            .map((idx) => activeFiles[idx])
                            .filter(Boolean)
                            .map((file) => ({
                              file,
                              bucketType: activeBucketType,
                              docTitle: activeDocTitle,
                            }))
                        ),
                    },
                  ]),
              {
                id: 'modal-copy',
                label: 'Copy',
                icon: <Copy className="w-4 h-4" />,
                onClick: () =>
                  openTransferDialog(
                    {
                      bucketType: activeBucketType,
                      docKey: activeDocKey,
                      docTitle: activeDocTitle,
                      indices: selectedModalIndices,
                    },
                    'copy'
                  ),
              },
              {
                id: 'modal-move',
                label: 'Move',
                icon: <Move className="w-4 h-4" />,
                onClick: () =>
                  openTransferDialog(
                    {
                      bucketType: activeBucketType,
                      docKey: activeDocKey,
                      docTitle: activeDocTitle,
                      indices: selectedModalIndices,
                    },
                    'move'
                  ),
              },
              {
                id: 'modal-delete',
                label: 'Delete selected',
                icon: <Trash2 className="w-4 h-4" />,
                danger: true,
                dividerBefore: true,
                onClick: () =>
                  void handleDeleteIndices(activeBucketType, activeDocKey, selectedModalIndices),
              },
            ]
          : []),
      ]
    : [];

  const activeInlineSlot = useMemo(() => {
    if (!inlineSelection || inlineSelection.indices.length === 0) return null;
    const { bucketType, key } = parseSlotId(inlineSelection.slotId);
    const files = getBucketFiles(getBucket(bucketType), key);
    const validIndices = inlineSelection.indices.filter((idx) => idx >= 0 && idx < files.length);
    if (validIndices.length === 0) return null;
    return {
      slotId: inlineSelection.slotId,
      bucketType,
      key,
      title: resolveSlotTitle(bucketType, key),
      files,
      indices: validIndices,
    };
  }, [inlineSelection, details.documentChecklist, selectedPerson]);

  const inlineSelectionDrawerActions: FileMenuAction[] = activeInlineSlot
    ? (() => {
        const { slotId, bucketType, key, title, files, indices } = activeInlineSlot;
        const selectedFiles = indices.map((idx) => files[idx]).filter(Boolean);
        const allSelected = indices.length === files.length && files.length > 0;
        const singleIdx = indices.length === 1 ? indices[0] : -1;
        const singleFile = singleIdx >= 0 ? files[singleIdx] : null;
        const canEditPdf = Boolean(singleFile && isPdfFile(singleFile.name));
        const canMaskAadhaar = Boolean(
          singleFile &&
            /aadhaar|aadhar/i.test(`${title} ${key}`) &&
            !isMaskedAadhaarFile(singleFile)
        );
        return [
          {
            id: 'inline-exit-select',
            label: 'Exit selection',
            icon: <X className="w-4 h-4" />,
            onClick: clearInlineSelection,
          },
          {
            id: 'inline-select-all',
            label: allSelected ? 'Clear all' : 'Select all',
            icon: <CheckSquare className="w-4 h-4" />,
            onClick: () => handleSelectAllInline(slotId, files.length),
          },
          {
            id: 'inline-copy',
            label: 'Copy',
            icon: <Copy className="w-4 h-4" />,
            dividerBefore: true,
            onClick: () =>
              openTransferDialog(
                { bucketType, docKey: key, docTitle: title, indices },
                'copy'
              ),
          },
          {
            id: 'inline-move',
            label: 'Move',
            icon: <Move className="w-4 h-4" />,
            onClick: () =>
              openTransferDialog(
                { bucketType, docKey: key, docTitle: title, indices },
                'move'
              ),
          },
          {
            id: 'inline-share',
            label: `Share (${indices.length})`,
            icon: <Share2 className="w-4 h-4" />,
            disabled: Boolean(sharingUri) || selectedFiles.length === 0,
            onClick: () => void shareMultipleDocuments(selectedFiles, title),
          },
          {
            id: 'inline-download',
            label: indices.length > 1 ? 'Download selected' : 'Download',
            icon: <Download className="w-4 h-4" />,
            disabled: Boolean(sharingUri) || selectedFiles.length === 0,
            onClick: () => {
              if (singleFile) {
                void downloadStoredDocument(singleFile, bucketType, title);
              } else {
                void downloadMultipleStoredDocuments(
                  selectedFiles.map((file) => ({ file, bucketType, docTitle: title }))
                );
              }
            },
          },
          ...(canEditPdf && singleFile
            ? [
                {
                  id: 'inline-edit-pdf',
                  label: 'Edit PDF',
                  icon: <FileText className="w-4 h-4" />,
                  onClick: () =>
                    void openPdfEditorForDoc(singleFile, bucketType, key, singleIdx, title),
                },
              ]
            : []),
          ...(singleFile
            ? [
                {
                  id: 'inline-rename',
                  label: 'Rename',
                  icon: <Pencil className="w-4 h-4" />,
                  onClick: () =>
                    setRenameTarget({
                      bucketType,
                      docKey: key,
                      fileIndex: singleIdx,
                      currentName: singleFile.name,
                    }),
                },
              ]
            : []),
          ...(canMaskAadhaar && singleFile
            ? [
                {
                  id: 'inline-mask-aadhaar',
                  label: 'Mask Aadhaar',
                  icon: <ShieldCheck className="w-4 h-4" />,
                  onClick: async () => {
                    setActiveBucketType(bucketType);
                    setActiveDocKey(key);
                    setActiveDocTitle(title);
                    const resolved = await resolveMediaUrl(singleFile.uri);
                    if (resolved) setAadhaarMaskFile({ url: resolved.url, name: singleFile.name });
                    else setActionError('Could not open this Aadhaar file for masking.');
                  },
                },
              ]
            : []),
          {
            id: 'inline-delete',
            label: 'Delete selected',
            icon: <Trash2 className="w-4 h-4" />,
            danger: true,
            dividerBefore: true,
            onClick: () => void handleDeleteIndices(bucketType, key, indices),
          },
        ];
      })()
    : [];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-[#0F172A]">Documents</h3>
          <p className="text-xs text-[#667085]">
            Track required documents · Hold any uploaded tile to select
          </p>
        </div>
        <span className="text-xs font-bold text-[#0F766E] tabular-nums shrink-0">
          {people.length} {people.length === 1 ? 'Person' : 'People'}
        </span>
      </div>

      {/* Person Switcher Dropdown */}
      <PersonSelectorDropdown
        testId="docs-person-select"
        ariaLabel="Select Applicant or Co-applicant"
        value={selectedPerson}
        onChange={(slotIdx) => {
          setSelectedPerson(slotIdx);
          setCategorySlideDir(null);
          setCategoryIndex(-1);
          setSelectedSlots([]);
        }}
        options={orderedPersonIndices.map((slotIdx): PersonSelectorOption => {
          const isBase = slotIdx === 0;
          const co = isBase ? null : coApplicants[slotIdx - 1];
          const rawName = isBase ? customer.name : co?.name;
          const role = getPersonRoleInfo(slotIdx, primaryApplicantIndex);
          const display = getPersonTabDisplay(rawName, role, 'Applicant', 'Co-Applicant');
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
            photoUrl: photoUri ? resolvedPhotoUrls?.[photoUri] : undefined,
          };
        })}
      />

      {statusNotice && (
        <div
          role="status"
          className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2.5 text-xs font-semibold text-[#047857] animate-switch-pop"
        >
          {statusNotice}
        </div>
      )}

      {/* Minimal Selection Indicator Bar — all actions live in the right-side drawer menu */}
      {slotSelectionActive && (
        <div
          data-testid="docs-selection-bar"
          className="sticky top-[62px] z-30 flex items-center justify-between gap-2 rounded-xl border border-[#99F6E4] bg-[#F0FDFA]/95 backdrop-blur-md px-3 py-2 shadow-sm animate-switch-pop"
        >
          <span className="text-xs font-bold text-[#0F172A] tabular-nums">
            {selectedSlots.length} selected
          </span>
          <button
            type="button"
            onClick={clearSlotSelection}
            className="rounded-lg px-2 py-1.5 text-xs font-semibold text-[#475467] hover:bg-white transition-colors"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Required Documents Header */}
      <div className="flex items-center justify-between pt-1">
        <p className="text-sm font-bold text-[#0F172A]">Required Documents</p>
        <button
          type="button"
          onClick={() => setRequiredExpanded((v) => !v)}
          className="p-1.5 rounded-lg bg-[#F2F4F7] text-[#475467] hover:bg-[#E4E7EC] hover:text-[#0F172A] transition-colors"
          aria-label={requiredExpanded ? 'Collapse required documents' : 'Expand required documents'}
        >
          {requiredExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>
      </div>

      {requiredExpanded && (
        <>
          {categoryIndex < 0 ? (
            <div
              key={`checklist-overview-${selectedPerson}`}
              className={`space-y-3 ${
                categorySlideDir === 'left' ? 'animate-slide-in-left' : 'animate-switch-pop'
              }`}
            >
              <p className="text-[11px] font-bold tracking-wider text-[#667085]">
                {people[selectedPerson].toUpperCase()} · REQUIRED DOCUMENTS
              </p>

              <div className="grid sm:grid-cols-3 gap-3">
                {personCategories.map((cat, idx) => {
                  const [done, total] = categoryProgress(idx);
                  const pct = total === 0 ? 0 : Math.round((done / total) * 100);
                  const Icon = cat.icon;
                  return (
                    <button
                      key={cat.title}
                      type="button"
                      onClick={() => {
                        setSlotSelectionMode(false);
                        setSelectedSlots([]);
                        setCategorySlideDir('right');
                        setCategoryIndex(idx);
                      }}
                      className="text-left bg-white rounded-xl border border-[#E4E7EC] p-3.5 hover:border-[#0F766E]/50 hover:bg-[#F8FAFC] transition-all active:scale-[0.98] flex flex-col gap-2.5"
                    >
                      <div className="flex items-center justify-between">
                        <div className="w-9 h-9 rounded-lg bg-[#F0FDFA] text-[#0F766E] flex items-center justify-center">
                          <Icon className="w-[18px] h-[18px]" />
                        </div>
                        <ChevronRight className="w-4 h-4 text-[#98A2B3]" />
                      </div>
                      <div>
                        <p className="font-bold text-sm text-[#0F172A]">{cat.title}</p>
                        <p className="text-xs text-[#667085]">{cat.subtitle}</p>
                      </div>
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-[#667085]">received</span>
                          <span className="font-bold font-mono-nums text-[#0F766E]">
                            {done}/{total}
                          </span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-[#ECEFF3] overflow-hidden">
                          <div
                            className="h-full bg-[#10B981] rounded-full transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              <p className="text-[11px] font-bold tracking-wider text-[#667085] pt-3">
                ADDITIONAL DOCUMENTS
              </p>

              <div className="grid sm:grid-cols-2 gap-2.5">
                {PROPERTY_DOCS.map((doc) => {
                  const key = `property_${doc}`;
                  const slotId = `property::${key}`;
                  const files = getBucketFiles(getBucket('property'), key);
                  const isSelected = selectedSlots.includes(slotId);
                  const lp = slotLongPress.bind(
                    () => {
                      toggleSlotSelection(slotId);
                    },
                    files.length > 0
                  );
                  const selectedFileIndices =
                    inlineSelection?.slotId === slotId ? inlineSelection.indices : [];
                  return (
                      <ChecklistRow
                        key={key}
                        title={doc}
                        files={files}
                        fileSizes={fileSizes}
                        uploadedCount={files.length}
                        pdfSizeLabel={getPdfSizeLabelForFiles(files)}
                        expanded={expandedSlotId === slotId}
                        onToggleExpand={() => handleToggleExpandSlot(slotId)}
                        selectedFileIndices={selectedFileIndices}
                        onToggleFileSelect={(fileIdx) => handleToggleInlineFile(slotId, fileIdx)}
                        selectionActive={slotSelectionActive}
                        selected={isSelected}
                        longPress={lp}
                        onAdd={() => openActions(doc, key, 'property', files.length > 0)}
                        onToggleSelect={() => toggleSlotSelection(slotId)}
                        onView={(fileIdx = 0) => void openDocumentFromTile(key, 'property', doc, fileIdx)}
                      />
                    );
                  })}
                  {additionalOtherDocs.map((doc) => {
                    const key = `custom_${doc}`;
                    const slotId = `other::${key}`;
                    const files = getBucketFiles(getBucket('other'), key);
                    const isSelected = selectedSlots.includes(slotId);
                    const lp = slotLongPress.bind(
                      () => {
                        toggleSlotSelection(slotId);
                      },
                      files.length > 0
                    );
                    const selectedFileIndices =
                      inlineSelection?.slotId === slotId ? inlineSelection.indices : [];
                    return (
                      <ChecklistRow
                        key={key}
                        title={doc}
                        files={files}
                        fileSizes={fileSizes}
                        uploadedCount={files.length}
                        pdfSizeLabel={getPdfSizeLabelForFiles(files)}
                        expanded={expandedSlotId === slotId}
                        onToggleExpand={() => handleToggleExpandSlot(slotId)}
                        selectedFileIndices={selectedFileIndices}
                        onToggleFileSelect={(fileIdx) => handleToggleInlineFile(slotId, fileIdx)}
                        selectionActive={slotSelectionActive}
                        selected={isSelected}
                        longPress={lp}
                        onAdd={() => openActions(doc, key, 'other', files.length > 0)}
                        onToggleSelect={() => toggleSlotSelection(slotId)}
                        onView={(fileIdx = 0) => void openDocumentFromTile(key, 'other', doc, fileIdx)}
                      />
                    );
                  })}
              </div>

              <button
                type="button"
                onClick={() => {
                  setAddMode('other');
                  setNewDocName('');
                  setShowAddDialog(true);
                }}
                className="w-full py-2.5 px-4 rounded-xl border border-dashed border-[#CBD5E1] text-[#0F766E] text-xs font-bold flex items-center justify-center gap-2 hover:bg-[#F0FDFA] hover:border-[#0F766E]/50 transition-colors"
              >
                <Plus className="w-4 h-4" />
                Add Other Document
              </button>
            </div>
          ) : (
            (() => {
              const cat = personCategories[categoryIndex];
              const bucket = getBucket('person');
              const customDocs = getCustomDocsForCategory(categoryIndex);
              const [done, total] = categoryProgress(categoryIndex);
              return (
                <div
                  key={`checklist-cat-${selectedPerson}-${categoryIndex}`}
                  className="space-y-3 animate-slide-in-right"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedSlots([]);
                          setCategorySlideDir('left');
                          setCategoryIndex(-1);
                        }}
                        className="px-2.5 py-1 rounded-lg border border-[#E4E7EC] bg-white text-xs font-semibold text-[#475467] hover:bg-[#F8FAFC] transition-colors active:scale-95"
                      >
                        Back
                      </button>
                      <div>
                        <p className="font-bold text-[#0F172A] text-base">{cat.title}</p>
                        <p className="text-xs text-[#667085]">{people[selectedPerson]}</p>
                      </div>
                    </div>
                    <span className="text-xs font-bold font-mono-nums text-[#0F766E]">
                      {done}/{total} received
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {cat.docs.map((doc) => {
                      const key = `cat_${categoryIndex}_${doc}`;
                      const slotId = `person::${key}`;
                      const docFiles = getBucketFiles(bucket, key);
                      const uploadedCount = docFiles.length;
                      const isAadhaar = /aadhaar|aadhar/i.test(doc);
                      const { latestMasked, primaryOriginal } = isAadhaar
                        ? partitionAadhaarFiles(docFiles)
                        : { latestMasked: null, primaryOriginal: docFiles[0] ?? null };
                      const isSelected = selectedSlots.includes(slotId);
                      const lp = slotLongPress.bind(
                        () => {
                          toggleSlotSelection(slotId);
                        },
                        uploadedCount > 0
                      );

                      const selectedFileIndices =
                        inlineSelection?.slotId === slotId ? inlineSelection.indices : [];

                      return (
                        <div key={key} className="space-y-2">
                          <div className="flex items-start gap-2">
                            <div className="min-w-0 flex-1">
                              <ChecklistRow
                                title={doc}
                                files={docFiles}
                                fileSizes={fileSizes}
                                uploadedCount={uploadedCount}
                                pdfSizeLabel={getPdfSizeLabelForFiles(docFiles)}
                                expanded={expandedSlotId === slotId}
                                onToggleExpand={() => handleToggleExpandSlot(slotId)}
                                selectedFileIndices={selectedFileIndices}
                                onToggleFileSelect={(fileIdx) =>
                                  handleToggleInlineFile(slotId, fileIdx)
                                }
                                selectionActive={slotSelectionActive}
                                selected={isSelected}
                                longPress={lp}
                                onAdd={() => openActions(doc, key, 'person', uploadedCount > 0)}
                                onToggleSelect={() => toggleSlotSelection(slotId)}
                                onView={(fileIdx = 0) =>
                                  void openDocumentFromTile(key, 'person', doc, fileIdx)
                                }
                              />
                            </div>
                            {isAadhaar && (
                              <button
                                type="button"
                                disabled={!primaryOriginal}
                                onClick={async () => {
                                  if (!primaryOriginal) return;
                                  const resolved = await resolveMediaUrl(primaryOriginal.uri);
                                  if (!resolved) {
                                    setActionError('Could not open this Aadhaar file for masking.');
                                    openActions(doc, key, 'person', true);
                                    return;
                                  }
                                  setActiveDocTitle(doc);
                                  setActiveDocKey(key);
                                  setActiveBucketType('person');
                                  setAadhaarMaskFile({ url: resolved.url, name: primaryOriginal.name });
                                }}
                                className="mt-2 shrink-0 rounded-xl border border-[#CCFBF1] bg-[#F0FDFA] px-2.5 py-2 text-[11px] font-bold text-[#0F766E] hover:bg-[#CCFBF1]/60 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                                title={
                                  primaryOriginal
                                    ? 'Create or update masked Aadhaar copy'
                                    : 'Upload Aadhaar first'
                                }
                              >
                                {latestMasked ? 'Re-mask' : 'Mask Aadhaar'}
                              </button>
                            )}
                          </div>

                          {isAadhaar && latestMasked && (
                            <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5]/80 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2.5 animate-switch-pop">
                              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                <div className="w-8 h-8 rounded-lg bg-[#0F766E] text-white flex items-center justify-center shrink-0">
                                  <ShieldCheck className="w-4 h-4" />
                                </div>
                                <div className="min-w-0 flex-1">
                                  <p className="text-xs font-bold text-[#0F172A]">Masked Aadhaar Ready</p>
                                  <div className="flex items-center justify-between gap-2 min-w-0">
                                    <p className="text-[11px] text-[#047857] truncate">{latestMasked.name}</p>
                                    {isPdfFile(latestMasked.name) && fileSizes[latestMasked.uri] !== undefined && (
                                      <span className="text-[11px] font-mono-nums font-medium text-[#047857] shrink-0">
                                        {formatFileSize(fileSizes[latestMasked.uri])}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => void openStoredDocument(latestMasked)}
                                  aria-label="View masked Aadhaar"
                                  className="inline-flex items-center gap-1.5 rounded-lg bg-white border border-[#A7F3D0] px-2.5 py-1.5 text-xs font-bold text-[#0F172A] hover:border-[#0F766E] hover:text-[#0F766E] transition-colors"
                                >
                                  <Eye className="w-3.5 h-3.5 text-[#0F766E]" />
                                  <span>View</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={sharingUri === latestMasked.uri}
                                  onClick={() => void shareStoredDocument(latestMasked)}
                                  aria-label="Share masked Aadhaar"
                                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F766E] hover:bg-[#115E59] px-2.5 py-1.5 text-xs font-bold text-white disabled:opacity-50 transition-colors"
                                >
                                  <Share2 className="w-3.5 h-3.5" />
                                  <span>{sharingUri === latestMasked.uri ? 'Sharing…' : 'Share'}</span>
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                    {customDocs.map((doc) => {
                      const key = `custom_${categoryIndex}_${doc}`;
                      const slotId = `person::${key}`;
                      const files = getBucketFiles(bucket, key);
                      const isSelected = selectedSlots.includes(slotId);
                      const lp = slotLongPress.bind(
                        () => {
                          toggleSlotSelection(slotId);
                        },
                        files.length > 0
                      );
                      const selectedFileIndices =
                        inlineSelection?.slotId === slotId ? inlineSelection.indices : [];
                      return (
                        <ChecklistRow
                          key={key}
                          title={doc}
                          files={files}
                          fileSizes={fileSizes}
                          uploadedCount={files.length}
                          pdfSizeLabel={getPdfSizeLabelForFiles(files)}
                          expanded={expandedSlotId === slotId}
                          onToggleExpand={() => handleToggleExpandSlot(slotId)}
                          selectedFileIndices={selectedFileIndices}
                          onToggleFileSelect={(fileIdx) => handleToggleInlineFile(slotId, fileIdx)}
                          selectionActive={slotSelectionActive}
                          selected={isSelected}
                          longPress={lp}
                          onAdd={() => openActions(doc, key, 'person', files.length > 0)}
                          onToggleSelect={() => toggleSlotSelection(slotId)}
                          onView={(fileIdx = 0) =>
                            void openDocumentFromTile(key, 'person', doc, fileIdx)
                          }
                        />
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setAddMode('category');
                      setNewDocName('');
                      setShowAddDialog(true);
                    }}
                    className="w-full py-2.5 px-4 rounded-xl border border-dashed border-[#CBD5E1] text-[#0F766E] text-xs font-bold flex items-center justify-center gap-2 hover:bg-[#F0FDFA] hover:border-[#0F766E]/50 transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                    Add More Documents
                  </button>
                </div>
              );
            })()
          )}
        </>
      )}

      {/* Hidden File & Multi-Photo Inputs */}
      <input
        ref={photoInputRef}
        data-testid="doc-photo-import-input"
        type="file"
        multiple
        accept="image/*"
        onChange={handleImportFiles}
        className="hidden"
      />
      <input
        ref={fileInputRef}
        data-testid="doc-file-import-input"
        type="file"
        multiple
        accept="application/pdf,image/*"
        onChange={handleImportFiles}
        className="hidden"
      />

      {/* Document Actions Modal */}
      {actionOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 animate-modal-backdrop">
          <div className="bg-white rounded-2xl border border-[#E4E7EC] w-full max-w-lg p-5 sm:p-6 space-y-4 animate-modal-pop">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h4 className="text-lg font-bold text-[#0F172A]">
                  {manageMode ? 'Manage Documents' : `Add ${activeDocTitle}`}
                </h4>
                <p className="text-xs text-[#667085]">
                  {manageMode
                    ? `${activeFiles.length} uploaded file(s) · Hold any file to select`
                    : 'Import multiple photos, PDFs/files, or scan pages to PDF'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setModalSelectionMode(false);
                  setSelectedModalIndices([]);
                  setActionOpen(false);
                }}
                aria-label="Close document modal"
                className="p-1.5 rounded-lg text-[#667085] hover:bg-[#F2F4F7] hover:text-[#0F172A]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {actionError && (
              <p className="text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-3 py-2">
                {actionError}
              </p>
            )}

            {!manageMode && (
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    data-testid="doc-import-photos-btn"
                    disabled={busyUpload}
                    onClick={() => photoInputRef.current?.click()}
                    className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] hover:border-[#0F766E] hover:bg-[#F0FDFA] flex flex-col items-center gap-1.5 text-center transition-colors disabled:opacity-50"
                  >
                    <ImageIcon className="w-6 h-6 text-[#0F766E]" />
                    <span className="font-bold text-sm text-[#0F172A]">Import Photos</span>
                    <span className="text-[11px] text-[#667085]">Select multiple photos</span>
                  </button>
                  <button
                    type="button"
                    data-testid="doc-import-files-btn"
                    disabled={busyUpload}
                    onClick={() => fileInputRef.current?.click()}
                    className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] hover:border-[#0F766E] hover:bg-[#F0FDFA] flex flex-col items-center gap-1.5 text-center transition-colors disabled:opacity-50"
                  >
                    <CloudUpload className="w-6 h-6 text-[#0F766E]" />
                    <span className="font-bold text-sm text-[#0F172A]">Import Files</span>
                    <span className="text-[11px] text-[#667085]">Choose PDFs or photos</span>
                  </button>
                </div>
                <button
                  type="button"
                  disabled={busyUpload}
                  onClick={() => setScannerOpen(true)}
                  className="w-full p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] hover:border-[#0F766E] hover:bg-[#F0FDFA] flex items-center justify-center gap-3 text-left transition-colors disabled:opacity-50"
                >
                  <Camera className="w-6 h-6 text-[#0F766E] shrink-0" />
                  <div>
                    <p className="font-bold text-sm text-[#0F172A]">Google Scanner</p>
                    <p className="text-[11px] text-[#667085]">Auto detect and save as PDF</p>
                  </div>
                </button>
              </div>
            )}

            <div className="border-t border-[#E4E7EC] pt-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-bold text-[#0F172A]">
                  {manageMode ? 'Uploaded files' : 'Manage Documents'}
                </p>
                <div className="flex items-center gap-2">
                  {manageMode ? (
                    <button
                      type="button"
                      onClick={() => setManageMode(false)}
                      className="text-xs font-semibold text-[#0F766E] hover:underline"
                    >
                      Upload more
                    </button>
                  ) : (
                    <span className="text-xs font-bold font-mono-nums text-[#0F766E]">
                      {activeFiles.length} FILES
                    </span>
                  )}
                </div>
              </div>

              {modalSelectionActive && (
                <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#99F6E4] bg-[#F0FDFA]/95 backdrop-blur-md px-3 py-2 shadow-xs animate-switch-pop">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-[#0F172A] tabular-nums">
                      {selectedModalIndices.length} selected
                    </span>
                    <button
                      type="button"
                      onClick={toggleSelectAllModalFiles}
                      className="text-[11px] font-semibold text-[#0F766E] hover:underline"
                    >
                      {selectedModalIndices.length === activeFiles.length ? 'Clear all' : 'Select all'}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setModalSelectionMode(false);
                      setSelectedModalIndices([]);
                    }}
                    className="rounded-lg px-2 py-1.5 text-xs font-semibold text-[#475467] hover:bg-white"
                  >
                    Cancel
                  </button>
                </div>
              )}

              {activeFiles.length === 0 ? (
                <p className="text-xs text-[#667085] py-2">No documents uploaded yet.</p>
              ) : (
                <div className="space-y-2 max-h-64 overflow-y-auto pr-0.5">
                  {activeFiles.map((file, idx) => {
                    const maskedFile = isMaskedAadhaarFile(file);
                    const isSelected = selectedModalIndices.includes(idx);
                    const lp = modalLongPress.bind(() => {
                      toggleModalFileSelection(idx);
                    });

                    return (
                      <div
                        key={`${file.uri}-${idx}`}
                        onPointerDown={lp.onPointerDown}
                        onPointerMove={lp.onPointerMove}
                        onPointerUp={lp.onPointerUp}
                        onPointerCancel={lp.onPointerCancel}
                        onPointerLeave={lp.onPointerLeave}
                        onContextMenu={lp.onContextMenu}
                        className={`flex items-center justify-between gap-2.5 p-2.5 rounded-xl border transition-colors select-none ${
                          isSelected
                            ? 'bg-[#F0FDFA] border-[#0F766E]'
                            : maskedFile
                              ? 'bg-[#ECFDF5]/60 border-[#A7F3D0]'
                              : 'bg-[#F8FAFC] border-[#E4E7EC]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (lp.consumeClick()) return;
                            if (modalSelectionActive) {
                              toggleModalFileSelection(idx);
                            } else {
                              const playlist: DocumentPreviewPlaylist | undefined =
                                activeFiles.length > 1
                                  ? {
                                      docTitle: activeDocTitle,
                                      files: activeFiles.map((item) => ({
                                        uri: item.uri,
                                        name: item.name,
                                        source: item.source,
                                        size: fileSizes[item.uri],
                                      })),
                                      activeIndex: idx,
                                    }
                                  : undefined;
                              void openStoredDocument(file, activeBucketType, activeDocTitle, playlist);
                            }
                          }}
                          className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                          title={modalSelectionActive ? 'Toggle selection' : 'Open document'}
                        >
                          {modalSelectionActive ? (
                            isSelected ? (
                              <CheckSquare className="w-5 h-5 text-[#0F766E] shrink-0" />
                            ) : (
                              <Square className="w-5 h-5 text-[#98A2B3] shrink-0" />
                            )
                          ) : maskedFile ? (
                            <ShieldCheck className="w-5 h-5 text-[#047857] shrink-0" />
                          ) : (
                            <FileText className="w-5 h-5 text-[#0F766E] shrink-0" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2 min-w-0">
                              <p className="text-xs font-semibold text-[#0F172A] truncate">{file.name}</p>
                              {isPdfFile(file.name) && fileSizes[file.uri] !== undefined && (
                                <span
                                  data-testid="pdf-size-badge"
                                  className="text-[11px] font-mono-nums font-medium text-[#667085] shrink-0"
                                >
                                  {formatFileSize(fileSizes[file.uri])}
                                </span>
                              )}
                            </div>
                            <p
                              className={`text-[10px] ${
                                maskedFile ? 'text-[#047857] font-semibold' : 'text-[#667085]'
                              }`}
                            >
                              {file.source}
                            </p>
                          </div>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Add Document Name Dialog */}
      {showAddDialog && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 animate-modal-backdrop">
          <div className="bg-white rounded-2xl border border-[#E4E7EC] w-full max-w-sm p-5 space-y-4 animate-modal-pop">
            <h4 className="text-base font-bold text-[#0F172A]">Add document</h4>
            <input
              type="text"
              autoFocus
              value={newDocName}
              onChange={(e) => setNewDocName(e.target.value)}
              placeholder="Document name"
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#D0D5DD] text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddDialog(false)}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-[#475467] hover:bg-[#F8FAFC]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleAddCustomDocument}
                className="px-4 py-2 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold"
              >
                Add
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Redesigned Copy / Move Document Sheet */}
      <TransferDestinationSheet
        open={Boolean(transferOpen && transferSource)}
        mode={transferMode}
        onModeChange={setTransferMode}
        itemCount={transferSource?.indices.length || 1}
        itemNounSingular="Document"
        itemNounPlural="Documents"
        sourceLabel={transferSource?.docTitle}
        options={documentTransferOptions}
        scopes={documentTransferScopes}
        excludedValue={
          transferSource
            ? `${getBucketName(transferSource.bucketType)}::${transferSource.docKey}`
            : undefined
        }
        selectedValue={transferTarget}
        onSelectValue={setTransferTarget}
        busy={busyUpload}
        onCancel={() => setTransferOpen(false)}
        onConfirm={handleTransferToFolder}
      />

      {/* Rename Document Modal */}
      {renameTarget && (
        <RenameModal
          title="Rename document"
          currentName={renameTarget.currentName}
          busy={renaming}
          onCancel={() => setRenameTarget(null)}
          onSave={handleRenameSubmit}
        />
      )}

      {/* Interactive Aadhaar Masking Modal */}
      {aadhaarMaskFile && (
        <AadhaarMaskModal
          fileUrl={aadhaarMaskFile.url}
          fileName={aadhaarMaskFile.name}
          onClose={() => setAadhaarMaskFile(null)}
          onSave={async (blob, fileName) => {
            const uri = await saveMediaBlob(blob, fileName, 'application/pdf');
            await saveBucketUpdate(activeBucketType, (bucket) => {
              const existing = getBucketFiles(bucket, activeDocKey);
              return {
                ...bucket,
                [activeDocKey]: true,
                [`files_${activeDocKey}`]: [
                  ...existing,
                  { uri, name: fileName, source: 'Masked Aadhaar' },
                ],
              };
            });
            setAadhaarMaskFile(null);
            flashNotice('Masked Aadhaar saved — tap View or Share below.');
          }}
        />
      )}
      {editingPdf && (
        <PdfEditorModal
          blob={editingPdf.blob}
          fileName={editingPdf.file.name}
          folderContext={buildDocFolderContext(editingPdf.bucketType, editingPdf.docTitle)}
          onClose={() => setEditingPdf(null)}
          onSave={saveEditedPdf}
        />
      )}

      {/* Interactive Document Scanner Modal */}
      {scannerOpen && (
        <DocumentScannerModal
          docTitle={activeDocTitle}
          onClose={() => setScannerOpen(false)}
          onSavePdf={handleScannerPdfSaved}
        />
      )}

      {/* Collapsible Right-Side Action Navigation Menu */}
      {!hideRightDrawer && !editingPdf && !aadhaarMaskFile && !scannerOpen && !transferOpen && (
        <RightSideActionDrawer
          title={
            actionOpen
              ? activeDocTitle || 'Manage Documents'
              : activeInlineSlot
                ? activeInlineSlot.title
                : 'Document Actions'
          }
          defaultHint={
            actionOpen
              ? 'Hold any file to select'
              : activeInlineSlot
                ? 'Individual file actions'
                : 'Hold any uploaded tile to select'
          }
          selectedCount={
            actionOpen
              ? selectedModalIndices.length
              : activeInlineSlot
                ? activeInlineSlot.indices.length
                : selectedSlots.length
          }
          actions={
            actionOpen
              ? modalDrawerActions
              : activeInlineSlot
                ? inlineSelectionDrawerActions
                : documentsMainMenuActions
          }
          secondaryActions={actionOpen || activeInlineSlot ? [] : customerActions}
          secondaryLabel={customer.name}
        />
      )}
    </div>
  );
};

interface ChecklistRowProps {
  title: string;
  files: UploadedDocFile[];
  fileSizes: Record<string, number>;
  uploadedCount: number;
  pdfSizeLabel?: string;
  expanded: boolean;
  onToggleExpand: () => void;
  selectedFileIndices: number[];
  onToggleFileSelect: (fileIndex: number) => void;
  selectionActive: boolean;
  selected: boolean;
  longPress: ReturnType<ReturnType<typeof useLongPressController>['bind']>;
  onView: (fileIndex?: number) => void;
  onToggleSelect: () => void;
  onAdd: () => void;
}

const ChecklistRow: React.FC<ChecklistRowProps> = ({
  title,
  files,
  fileSizes,
  uploadedCount,
  pdfSizeLabel,
  expanded,
  onToggleExpand,
  selectedFileIndices,
  onToggleFileSelect,
  selectionActive,
  selected,
  longPress,
  onView,
  onToggleSelect,
  onAdd,
}) => {
  const inlineFileLongPress = useLongPressController(380);
  const hasMultiple = uploadedCount > 1;
  const showInlineFiles = hasMultiple && expanded && !selectionActive;
  const hasInlineSelection = selectedFileIndices.length > 0;
  const subtitle = formatDocumentSlotSubtitle(uploadedCount, showInlineFiles);

  return (
    <div
      data-testid="checklist-doc-tile"
      data-expanded={showInlineFiles ? 'true' : 'false'}
      onPointerDown={longPress.onPointerDown}
      onPointerMove={longPress.onPointerMove}
      onPointerUp={longPress.onPointerUp}
      onPointerCancel={longPress.onPointerCancel}
      onPointerLeave={longPress.onPointerLeave}
      onContextMenu={longPress.onContextMenu}
      className={`rounded-xl border transition-colors select-none overflow-hidden ${
        selected
          ? 'bg-[#F0FDFA] border-[#0F766E]'
          : showInlineFiles
            ? 'bg-white border-[#0F766E]/45'
            : 'bg-white border-[#E4E7EC] hover:border-[#CBD5E1]'
      }`}
    >
      <div className="px-3 py-2.5 flex items-center justify-between gap-2.5">
        <button
          type="button"
          aria-expanded={hasMultiple && !selectionActive ? showInlineFiles : undefined}
          onClick={() => {
            if (longPress.consumeClick()) return;
            if (uploadedCount === 0) {
              onAdd();
            } else if (selectionActive) {
              onToggleSelect();
            } else if (hasMultiple) {
              onToggleExpand();
            } else {
              onView(0);
            }
          }}
          className="flex items-center gap-2.5 min-w-0 flex-1 text-left min-h-[40px]"
          title={
            uploadedCount === 0
              ? 'Add document'
              : hasMultiple
                ? showInlineFiles
                  ? 'Collapse uploaded files'
                  : 'Expand to view all uploaded files'
                : 'Open document (hold to select)'
          }
        >
          <div
            className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
              selected
                ? 'bg-[#0F766E] text-white'
                : uploadedCount > 0
                  ? 'bg-[#ECFDF5] text-[#047857]'
                  : 'bg-[#F0FDFA] text-[#0F766E]'
            }`}
          >
            {selectionActive && uploadedCount > 0 ? (
              selected ? (
                <CheckSquare className="w-4 h-4" />
              ) : (
                <Square className="w-4 h-4" />
              )
            ) : (
              <FileText className="w-4 h-4" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2 min-w-0">
              <p className="text-xs font-semibold text-[#0F172A] truncate">{title}</p>
              {pdfSizeLabel && (
                <span
                  data-testid="pdf-size-badge"
                  className="text-[11px] font-mono-nums font-medium text-[#667085] shrink-0"
                >
                  {pdfSizeLabel}
                </span>
              )}
            </div>
            <p
              className={`text-[11px] ${
                uploadedCount > 0 ? 'text-[#047857] font-medium' : 'text-[#667085]'
              }`}
            >
              {subtitle}
            </p>
          </div>
          {hasMultiple && !selectionActive && (
            <span
              aria-hidden="true"
              className="w-7 h-7 rounded-lg text-[#0F766E] bg-[#F0FDFA] flex items-center justify-center shrink-0"
            >
              {showInlineFiles ? (
                <ChevronUp className="w-4 h-4" />
              ) : (
                <ChevronDown className="w-4 h-4" />
              )}
            </span>
          )}
        </button>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onAdd}
            className={
              uploadedCount > 0
                ? 'w-9 h-9 rounded-full border border-[#E4E7EC] bg-[#F8FAFC] text-[#0F766E] flex items-center justify-center hover:bg-[#F0FDFA] hover:border-[#0F766E]/40 transition-colors'
                : 'w-9 h-9 rounded-full bg-[#0F766E] text-white flex items-center justify-center hover:bg-[#115E59] transition-colors'
            }
            title={uploadedCount > 0 ? 'Add or manage files' : 'Add document'}
            aria-label={uploadedCount > 0 ? `Manage ${title}` : `Add ${title}`}
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>
      </div>

      {showInlineFiles && (
        <div
          data-testid="inline-doc-files-list"
          data-no-longpress="true"
          className="border-t border-[#ECEFF3] bg-[#FAFBFC]"
        >
          <div className="divide-y divide-[#ECEFF3]">
            {files.map((file, idx) => {
              const pdf = isPdfFile(file.name);
              const masked = isMaskedAadhaarFile(file);
              const sizeBytes = fileSizes[file.uri];
              const isFileSelected = selectedFileIndices.includes(idx);
              const fileLp = inlineFileLongPress.bind(() => onToggleFileSelect(idx));

              return (
                <div
                  key={`${file.uri}-${idx}`}
                  onPointerDown={fileLp.onPointerDown}
                  onPointerMove={fileLp.onPointerMove}
                  onPointerUp={fileLp.onPointerUp}
                  onPointerCancel={fileLp.onPointerCancel}
                  onPointerLeave={fileLp.onPointerLeave}
                  onContextMenu={fileLp.onContextMenu}
                  className={`flex items-center gap-1.5 pr-3 pl-1.5 transition-colors select-none ${
                    isFileSelected ? 'bg-[#F0FDFA]' : 'hover:bg-[#F8FAFC]'
                  }`}
                >
                  <button
                    type="button"
                    data-testid={`inline-doc-select-${idx}`}
                    aria-label={isFileSelected ? `Deselect ${file.name}` : `Select ${file.name}`}
                    aria-pressed={isFileSelected}
                    onClick={() => onToggleFileSelect(idx)}
                    className={`min-h-[44px] min-w-[40px] flex items-center justify-center rounded-lg shrink-0 transition-colors ${
                      isFileSelected
                        ? 'text-[#0F766E]'
                        : 'text-[#98A2B3] hover:text-[#0F766E]'
                    }`}
                  >
                    {isFileSelected ? (
                      <CheckSquare className="w-4 h-4" />
                    ) : (
                      <Square className="w-4 h-4" />
                    )}
                  </button>

                  <button
                    type="button"
                    data-testid={`inline-doc-file-${idx}`}
                    onClick={() => {
                      if (fileLp.consumeClick()) return;
                      if (hasInlineSelection) {
                        onToggleFileSelect(idx);
                      } else {
                        onView(idx);
                      }
                    }}
                    className="flex-1 min-w-0 min-h-[48px] py-2 flex items-center gap-2.5 text-left"
                  >
                    <span
                      className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                        isFileSelected
                          ? 'bg-[#0F766E] text-white'
                          : masked
                            ? 'bg-[#ECFDF5] text-[#047857]'
                            : 'bg-white border border-[#E4E7EC] text-[#0F766E]'
                      }`}
                    >
                      {masked ? (
                        <ShieldCheck className="w-3.5 h-3.5" />
                      ) : pdf ? (
                        <FileText className="w-3.5 h-3.5" />
                      ) : (
                        <ImageIcon className="w-3.5 h-3.5" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-[#0F172A] truncate">
                        <span className="font-mono-nums text-[#667085] mr-1">{idx + 1}.</span>
                        {file.name}
                      </p>
                      <p className="text-[11px] text-[#667085] truncate">
                        {pdf ? 'PDF' : 'Image'}
                        {sizeBytes !== undefined ? ` · ${formatFileSize(sizeBytes)}` : ''}
                        {file.source ? ` · ${file.source}` : ''}
                      </p>
                    </div>
                    {!hasInlineSelection && (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F766E] whitespace-nowrap shrink-0">
                        <Eye className="w-3.5 h-3.5" />
                        <span>View</span>
                      </span>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
