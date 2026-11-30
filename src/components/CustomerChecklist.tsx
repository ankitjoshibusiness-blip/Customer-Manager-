import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BadgeCheck,
  Briefcase,
  Camera,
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
  Landmark,
  Plus,
  Share2,
  ShieldCheck,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react';
import type {
  ApplicationDetails,
  ChecklistBucket,
  Customer,
  UploadedDocFile,
} from '../types/customer';
import { deleteMediaRecord, getMediaRecord, resolveMediaUrl, saveMediaBlob } from '../services/db';
import { DocumentScannerModal } from './DocumentScannerModal';
import { AadhaarMaskModal } from './AadhaarMaskModal';
import { duplicateMedia, getExtraDocsData, makeExtraDocId, saveExtraDocsData } from '../services/extraDocs';
import { isMaskedAadhaarFile, partitionAadhaarFiles } from '../utils/aadhaarMaskFiles';
import { downloadDocumentBlob, shareDocumentBlob } from '../utils/documentShare';

interface CustomerChecklistProps {
  customer: Customer;
  onCustomerUpdate: (updated: Customer) => Promise<void>;
  onOpenDocumentPreview: (uri: string, mimeType: string, name: string) => void;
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
}) => {
  const details: ApplicationDetails = useMemo(() => {
    try {
      return JSON.parse(customer.applicationDetails || '{}');
    } catch {
      return {};
    }
  }, [customer.applicationDetails]);

  const coApplicants: Array<{ name?: string; workStatus?: string }> = useMemo(() => {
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

  const [selectedPerson, setSelectedPerson] = useState(0);
  const [requiredExpanded, setRequiredExpanded] = useState(true);
  const [categoryIndex, setCategoryIndex] = useState<number>(-1);
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [addMode, setAddMode] = useState<'category' | 'other'>('category');
  const [newDocName, setNewDocName] = useState('');

  // Document action modal state
  const [actionOpen, setActionOpen] = useState(false);
  const [manageMode, setManageMode] = useState(false);
  const [activeDocTitle, setActiveDocTitle] = useState('');
  const [activeDocKey, setActiveDocKey] = useState('');
  const [activeBucketType, setActiveBucketType] = useState<'person' | 'property' | 'other'>('person');
  const [busyUpload, setBusyUpload] = useState(false);
  const [actionError, setActionError] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferIndex, setTransferIndex] = useState<number | null>(null);
  const [transferTarget, setTransferTarget] = useState('');
  const [transferMode, setTransferMode] = useState<'copy' | 'move'>('copy');
  const [aadhaarMaskFile, setAadhaarMaskFile] = useState<{ url: string; name: string } | null>(null);
  const [statusNotice, setStatusNotice] = useState('');
  const [sharingUri, setSharingUri] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const aadhaarImportSideRef = useRef<'front' | 'back' | 'pdf' | null>(null);

  const flashNotice = (message: string) => {
    setStatusNotice(message);
    window.setTimeout(() => {
      setStatusNotice((current) => (current === message ? '' : current));
    }, 3500);
  };

  // Document scanner/dialog is a nested layer and must consume Back first.
  useEffect(() => {
    const handleAndroidBack = (event: Event) => {
      if (scannerOpen) {
        return; // The scanner modal handles Back at the higher visual layer.
      } else if (aadhaarMaskFile) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setAadhaarMaskFile(null);
      } else if (actionOpen) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setActionOpen(false);
      } else if (transferOpen) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setTransferOpen(false);
      } else if (showAddDialog) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setShowAddDialog(false);
      } else if (categoryIndex >= 0) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setCategoryIndex(-1);
      }
    };
    window.addEventListener('androidback', handleAndroidBack, true);
    return () => window.removeEventListener('androidback', handleAndroidBack, true);
  }, [scannerOpen, aadhaarMaskFile, actionOpen, showAddDialog, transferOpen, categoryIndex]);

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

  const getBucket = (bucketType: 'person' | 'property' | 'other'): ChecklistBucket => {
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
    const arr =
      bucket.customDocuments || bucket.customCat_4 || bucket.customOther || [];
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
        ['Occupation', [(workTypes[personIndex] || '').toLowerCase().includes('business') ? 'Business Documents' : 'Salary Slip']],
      ] as Array<[string, string[]]>;
      const bucketName = `person_${personIndex}`;
      const bucket = (checklistRoot[bucketName] || {}) as ChecklistBucket;
      categories.forEach(([categoryName, docs], categoryIndex) => {
        docs.forEach((doc) => targets.push({ bucketName, key: `cat_${categoryIndex}_${doc}`, label: `${person} · ${categoryName} · ${doc}` }));
        const custom = bucket[`customCat_${categoryIndex}`];
        if (Array.isArray(custom)) (custom as string[]).forEach((doc) => targets.push({ bucketName, key: `custom_${categoryIndex}_${doc}`, label: `${person} · ${categoryName} · ${doc}` }));
      });
    });
    PROPERTY_DOCS.forEach((doc) => targets.push({ bucketName: 'propertyDocuments', key: `property_${doc}`, label: `Property · ${doc}` }));
    const otherBucket = (checklistRoot.otherDocuments || checklistRoot.otherDocuments_0 || {}) as ChecklistBucket;
    const otherNames = Array.isArray(otherBucket.customDocuments) ? otherBucket.customDocuments as string[] : additionalOtherDocs;
    otherNames.forEach((doc) => targets.push({ bucketName: 'otherDocuments', key: `custom_${doc}`, label: `Other · ${doc}` }));
    return targets;
  }, [people, workTypes, checklistRoot, additionalOtherDocs]);

  const openStoredDocument = async (file: UploadedDocFile) => {
    const resolved = await resolveMediaUrl(file.uri);
    if (resolved) {
      onOpenDocumentPreview(resolved.url, resolved.mimeType, file.name);
    } else {
      flashNotice('Could not open this document file.');
    }
  };

  const shareStoredDocument = async (file: UploadedDocFile) => {
    if (sharingUri) return;
    setSharingUri(file.uri);
    try {
      const record = await getMediaRecord(file.uri);
      if (!record) {
        flashNotice('Document file could not be loaded for sharing.');
        return;
      }
      const outcome = await shareDocumentBlob(record.blob, file.name || record.name, record.mimeType);
      if (outcome === 'downloaded') {
        flashNotice('Saved to device — ready to share.');
      }
    } catch (error) {
      flashNotice(error instanceof Error ? error.message : 'Could not share this document.');
    } finally {
      setSharingUri(null);
    }
  };

  const downloadStoredDocument = async (file: UploadedDocFile) => {
    if (sharingUri) return;
    setSharingUri(file.uri);
    try {
      const record = await getMediaRecord(file.uri);
      if (!record) {
        flashNotice('Document file could not be loaded for download.');
        return;
      }
      await downloadDocumentBlob(record.blob, file.name || record.name, record.mimeType);
      flashNotice('Masked Aadhaar downloaded.');
    } catch (error) {
      flashNotice(error instanceof Error ? error.message : 'Could not download this document.');
    } finally {
      setSharingUri(null);
    }
  };

  const openDocumentFromTile = async (key: string, bucketType: 'person' | 'property' | 'other') => {
    const files = getBucketFiles(getBucket(bucketType), key);
    const first = files[0];
    if (!first) return;
    await openStoredDocument(first);
  };

  const handleTransferToFolder = async () => {
    if (transferIndex === null || !transferTarget) return;
    const sourceFiles = getBucketFiles(getBucket(activeBucketType), activeDocKey);
    const sourceFile = sourceFiles[transferIndex];
    if (!sourceFile) return;
    if (transferTarget.startsWith('__extraDocs::')) {
      setBusyUpload(true);
      try {
        const folderValue = transferTarget.slice('__extraDocs::'.length);
        const folderId = folderValue === '__root__' ? null : folderValue;
        const extraData = getExtraDocsData();
        const uri = transferMode === 'copy' ? await duplicateMedia(sourceFile.uri, sourceFile.name) : sourceFile.uri;
        saveExtraDocsData({
          ...extraData,
          files: [...extraData.files, { id: makeExtraDocId(), folderId, name: sourceFile.name, uri, source: `From ${customer.name}`, createdAt: Date.now() }],
        });
        if (transferMode === 'move') {
          const remaining = sourceFiles.filter((_, index) => index !== transferIndex);
          await saveBucketUpdate(activeBucketType, (bucket) => ({ ...bucket, [activeDocKey]: remaining.length > 0, [`files_${activeDocKey}`]: remaining }));
        }
        setTransferOpen(false); setTransferIndex(null); setTransferTarget('');
      } catch (error) {
        setActionError(error instanceof Error ? error.message : 'Could not transfer document.');
      } finally { setBusyUpload(false); }
      return;
    }
    const target = documentTargets.find((item) => `${item.bucketName}::${item.key}` === transferTarget);
    if (!target || (target.key === activeDocKey && target.bucketName === (activeBucketType === 'person' ? `person_${selectedPerson}` : activeBucketType === 'property' ? 'propertyDocuments' : 'otherDocuments'))) return;
    setBusyUpload(true);
    try {
      const sourceBucketName = activeBucketType === 'person' ? `person_${selectedPerson}` : activeBucketType === 'property' ? 'propertyDocuments' : 'otherDocuments';
      const root = { ...(details.documentChecklist || {}) };
      const sourceBucket = { ...((root[sourceBucketName] || getBucket(activeBucketType)) as ChecklistBucket) };
      const destinationBucket = target.bucketName === sourceBucketName
        ? sourceBucket
        : { ...((root[target.bucketName] || {}) as ChecklistBucket) };
      const movedUri = transferMode === 'copy' ? await duplicateMedia(sourceFile.uri, sourceFile.name) : sourceFile.uri;
      const destinationFiles = getBucketFiles(destinationBucket, target.key);
      destinationBucket[`files_${target.key}`] = [...destinationFiles, { ...sourceFile, uri: movedUri, source: transferMode === 'copy' ? `Copied from ${activeDocTitle}` : `Moved from ${activeDocTitle}` }];
      destinationBucket[target.key] = true;
      if (transferMode === 'move') {
        const remaining = sourceFiles.filter((_, index) => index !== transferIndex);
        sourceBucket[`files_${activeDocKey}`] = remaining;
        sourceBucket[activeDocKey] = remaining.length > 0;
      }
      root[sourceBucketName] = sourceBucket;
      root[target.bucketName] = destinationBucket;
      await onCustomerUpdate({ ...customer, applicationDetails: JSON.stringify({ ...details, documentChecklist: root }) });
      setTransferOpen(false);
      setTransferIndex(null);
      setTransferTarget('');
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not transfer document.');
    } finally {
      setBusyUpload(false);
    }
  };

  const saveBucketUpdate = async (
    bucketType: 'person' | 'property' | 'other',
    updater: (bucket: ChecklistBucket) => ChecklistBucket
  ) => {
    const bucketName =
      bucketType === 'other'
        ? 'otherDocuments'
        : bucketType === 'property'
          ? 'propertyDocuments'
          : `person_${selectedPerson}`;
    const currentBucket = { ...getBucket(bucketType) };
    const nextBucket = updater(currentBucket);
    const nextDetails: ApplicationDetails = {
      ...details,
      documentChecklist: {
        ...checklistRoot,
        [bucketName]: nextBucket,
      },
    };
    await onCustomerUpdate({
      ...customer,
      applicationDetails: JSON.stringify(nextDetails),
    });
  };

  const openActions = (title: string, key: string, bucketType: 'person' | 'property' | 'other', manage = false) => {
    setActiveDocTitle(title);
    setActiveDocKey(key);
    setActiveBucketType(bucketType);
    setManageMode(manage);
    setActionError('');
    setActionOpen(true);
  };

  const handleImportFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    setBusyUpload(true);
    setActionError('');
    try {
      const added: UploadedDocFile[] = [];
      const aadhaarSide = aadhaarImportSideRef.current;
      for (const file of Array.from(fileList)) {
        const uri = await saveMediaBlob(file, file.name, file.type || 'application/octet-stream');
        const sideLabel = aadhaarSide === 'front' ? 'Front Side - ' : aadhaarSide === 'back' ? 'Back Side - ' : '';
        added.push({ uri, name: `${sideLabel}${file.name}`, source: aadhaarSide ? `Aadhaar ${aadhaarSide === 'pdf' ? 'PDF' : aadhaarSide === 'front' ? 'Front' : 'Back'}` : 'Imported' });
      }
      aadhaarImportSideRef.current = null;
      await saveBucketUpdate(activeBucketType, (bucket) => {
        const existing = getBucketFiles(bucket, activeDocKey);
        return {
          ...bucket,
          [activeDocKey]: true,
          [`files_${activeDocKey}`]: [...existing, ...added],
        };
      });
      setActionOpen(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to import document');
    } finally {
      e.target.value = '';
      aadhaarImportSideRef.current = null;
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
      await saveBucketUpdate(activeBucketType, (bucket) => {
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
      setScannerOpen(false);
      setActionOpen(false);
    } finally {
      setBusyUpload(false);
    }
  };

  const handleDeleteAllFilesForDoc = async (key: string, bucketType: 'person' | 'property' | 'other') => {
    const bucket = getBucket(bucketType);
    const files = getBucketFiles(bucket, key);
    for (const f of files) {
      await deleteMediaRecord(f.uri);
    }
    await saveBucketUpdate(bucketType, (b) => ({
      ...b,
      [key]: false,
      [`files_${key}`]: [],
    }));
  };

  const handleDeleteSingleFile = async (indexToRemove: number) => {
    const bucket = getBucket(activeBucketType);
    const files = getBucketFiles(bucket, activeDocKey);
    const target = files[indexToRemove];
    if (target) await deleteMediaRecord(target.uri);
    const nextFiles = files.filter((_, i) => i !== indexToRemove);
    await saveBucketUpdate(activeBucketType, (b) => ({
      ...b,
      [activeDocKey]: nextFiles.length > 0,
      [`files_${activeDocKey}`]: nextFiles,
    }));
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

  const activeBucket = getBucket(activeBucketType);
  const activeFiles = getBucketFiles(activeBucket, activeDocKey);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-bold text-[#0F172A]">Documents</h3>
          <p className="text-xs text-[#667085]">Track every required document by applicant</p>
        </div>
        <span className="text-xs font-bold text-[#0F766E] tabular-nums">
          {people.length} {people.length === 1 ? 'Person' : 'People'}
        </span>
      </div>

      {/* Person Switcher */}
      <div className="flex flex-wrap gap-2">
        {people.map((personName, idx) => (
          <button
            key={`${personName}-${idx}`}
            type="button"
            onClick={() => {
              setSelectedPerson(idx);
              setCategoryIndex(-1);
            }}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 border transition-colors ${
              selectedPerson === idx
                ? 'bg-[#EDE5FF] text-[#553C8B] border-[#CDBBFA]'
                : 'bg-white text-[#475467] border-[#E4E7EC] hover:bg-[#F8FAFC]'
            }`}
          >
            {idx === 0 ? <User className="w-3.5 h-3.5" /> : <Users className="w-3.5 h-3.5" />}
            <span>{idx === 0 ? 'Applicant' : `Co-Applicant ${idx}`}</span>
          </button>
        ))}
      </div>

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
            <div className="space-y-3">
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
                      onClick={() => setCategoryIndex(idx)}
                      className="text-left bg-white rounded-xl border border-[#E4E7EC] p-3.5 hover:border-[#0F766E]/50 hover:bg-[#F8FAFC] transition-colors flex flex-col gap-2.5"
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
                  const bucket = getBucket('property');
                  const uploadedCount = getBucketFiles(bucket, key).length;
                  return (
                    <ChecklistRow
                      key={key}
                      title={doc}
                      uploadedCount={uploadedCount}
                      onAdd={() => openActions(doc, key, 'property', false)}
                      onManage={() => openActions(doc, key, 'property', true)}
                      onView={() => void openDocumentFromTile(key, 'property')}
                      onDelete={() => handleDeleteAllFilesForDoc(key, 'property')}
                    />
                  );
                })}
                {additionalOtherDocs.map((doc) => {
                  const key = `custom_${doc}`;
                  const bucket = getBucket('other');
                  const uploadedCount = getBucketFiles(bucket, key).length;
                  return (
                    <ChecklistRow
                      key={key}
                      title={doc}
                      uploadedCount={uploadedCount}
                      onAdd={() => openActions(doc, key, 'other', false)}
                      onManage={() => openActions(doc, key, 'other', true)}
                      onView={() => void openDocumentFromTile(key, 'other')}
                      onDelete={() => handleDeleteAllFilesForDoc(key, 'other')}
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
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setCategoryIndex(-1)}
                        className="px-2.5 py-1 rounded-lg border border-[#E4E7EC] bg-white text-xs font-semibold text-[#475467] hover:bg-[#F8FAFC]"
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

                  {statusNotice && (
                    <div
                      role="status"
                      className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2.5 text-xs font-semibold text-[#047857]"
                    >
                      {statusNotice}
                    </div>
                  )}

                  <div className="space-y-2.5">
                    {cat.docs.map((doc) => {
                      const key = `cat_${categoryIndex}_${doc}`;
                      const docFiles = getBucketFiles(bucket, key);
                      const uploadedCount = docFiles.length;
                      const isAadhaar = /aadhaar|aadhar/i.test(doc);
                      const { latestMasked, primaryOriginal } = isAadhaar
                        ? partitionAadhaarFiles(docFiles)
                        : { latestMasked: null, primaryOriginal: docFiles[0] ?? null };
                      return (
                        <div key={key} className="space-y-2">
                          <div className="flex items-center gap-2">
                            <div className="min-w-0 flex-1">
                              <ChecklistRow
                                title={doc}
                                uploadedCount={uploadedCount}
                                onAdd={() => openActions(doc, key, 'person', false)}
                                onManage={() => openActions(doc, key, 'person', true)}
                                onView={() => void openDocumentFromTile(key, 'person')}
                                onDelete={() => handleDeleteAllFilesForDoc(key, 'person')}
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
                                className="shrink-0 rounded-xl border border-[#CCFBF1] bg-[#F0FDFA] px-2.5 py-2 text-[11px] font-bold text-[#0F766E] hover:bg-[#CCFBF1]/60 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                                title={primaryOriginal ? 'Create or update masked Aadhaar copy' : 'Upload Aadhaar first'}
                              >
                                {latestMasked ? 'Re-mask' : 'Mask Aadhaar'}
                              </button>
                            )}
                          </div>

                          {isAadhaar && latestMasked && (
                            <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5]/80 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
                              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                <div className="w-8 h-8 rounded-lg bg-[#0F766E] text-white flex items-center justify-center shrink-0">
                                  <ShieldCheck className="w-4 h-4" />
                                </div>
                                <div className="min-w-0">
                                  <p className="text-xs font-bold text-[#0F172A]">Masked Aadhaar Ready</p>
                                  <p className="text-[11px] text-[#047857] truncate">{latestMasked.name}</p>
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
                                <button
                                  type="button"
                                  disabled={sharingUri === latestMasked.uri}
                                  onClick={() => void downloadStoredDocument(latestMasked)}
                                  aria-label="Download masked Aadhaar"
                                  title="Download masked Aadhaar PDF"
                                  className="p-1.5 rounded-lg bg-white border border-[#A7F3D0] text-[#0F766E] hover:bg-[#F0FDFA] disabled:opacity-50 transition-colors"
                                >
                                  <Download className="w-4 h-4" />
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                    {customDocs.map((doc) => {
                      const key = `custom_${categoryIndex}_${doc}`;
                      const uploadedCount = getBucketFiles(bucket, key).length;
                      return (
                        <ChecklistRow
                          key={key}
                          title={doc}
                          uploadedCount={uploadedCount}
                          onAdd={() => openActions(doc, key, 'person', false)}
                          onManage={() => openActions(doc, key, 'person', true)}
                          onView={() => openActions(doc, key, 'person', true)}
                          onDelete={() => handleDeleteAllFilesForDoc(key, 'person')}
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

      {/* Hidden File Input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,image/*"
        multiple
        onChange={handleImportFiles}
        className="hidden"
      />

      {/* Document Actions Modal */}
      {actionOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E4E7EC] w-full max-w-lg p-6 space-y-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h4 className="text-lg font-bold text-[#0F172A]">
                  {manageMode ? 'Manage Documents' : `Add ${activeDocTitle}`}
                </h4>
                <p className="text-xs text-[#667085]">
                  {manageMode
                    ? `${activeFiles.length} uploaded file(s)`
                    : 'Upload PDFs/images or scan pages to PDF'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActionOpen(false)}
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
              <div className="space-y-3">
                {/aadhaar|aadhar/i.test(activeDocTitle) ? (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {([
                      ['front', 'Front Side', 'Choose Aadhaar front photo'],
                      ['back', 'Back Side', 'Choose Aadhaar back photo'],
                      ['pdf', 'Single PDF', 'Add one complete PDF file'],
                    ] as const).map(([side, title, subtitle]) => (
                      <button
                        key={side}
                        type="button"
                        disabled={busyUpload}
                        onClick={() => {
                          aadhaarImportSideRef.current = side;
                          const input = fileInputRef.current;
                          if (input) {
                            input.accept = side === 'pdf' ? 'application/pdf,.pdf' : 'image/*';
                            input.multiple = false;
                            input.click();
                          }
                        }}
                        className="p-3 rounded-xl bg-[#F3EEFF] border border-[#DDD0FF] hover:bg-[#EDE5FF] hover:border-[#A78BFA] flex flex-col items-center gap-1.5 text-center transition-colors disabled:opacity-50"
                      >
                        <CloudUpload className="w-6 h-6 text-[#8060C8]" />
                        <span className="font-bold text-sm text-[#39285F]">{title}</span>
                        <span className="text-[10px] text-[#75658F]">{subtitle}</span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      disabled={busyUpload}
                      onClick={() => {
                        aadhaarImportSideRef.current = null;
                        const input = fileInputRef.current;
                        if (input) { input.accept = 'application/pdf,image/*'; input.multiple = true; input.click(); }
                      }}
                      className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] hover:border-[#0F766E] hover:bg-[#F0FDFA] flex flex-col items-center gap-2 text-center transition-colors disabled:opacity-50"
                    >
                      <CloudUpload className="w-7 h-7 text-[#0F766E]" />
                      <span className="font-bold text-sm text-[#0F172A]">Import</span>
                      <span className="text-[11px] text-[#667085]">Choose PDF or Images</span>
                    </button>
                    <button
                  type="button"
                  disabled={busyUpload}
                  onClick={() => setScannerOpen(true)}
                  className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] hover:border-[#0F766E] hover:bg-[#F0FDFA] flex flex-col items-center gap-2 text-center transition-colors disabled:opacity-50"
                >
                  <Camera className="w-7 h-7 text-[#0F766E]" />
                  <span className="font-bold text-sm text-[#0F172A]">Google Scanner</span>
                  <span className="text-[11px] text-[#667085]">Auto detect and save as PDF</span>
                </button>
                  </div>
                )}
              </div>
            )}

            <div className="border-t border-[#E4E7EC] pt-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="text-sm font-bold text-[#0F172A]">
                  {manageMode ? 'Uploaded files' : 'Manage Documents'}
                </p>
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

              {activeFiles.length === 0 ? (
                <p className="text-xs text-[#667085] py-2">No documents uploaded yet.</p>
              ) : (
                <div className="space-y-2 max-h-60 overflow-y-auto">
                  {activeFiles.map((file, idx) => {
                    const maskedFile = isMaskedAadhaarFile(file);
                    return (
                      <div
                        key={`${file.uri}-${idx}`}
                        className={`flex items-center justify-between gap-2.5 p-2.5 rounded-xl border ${
                          maskedFile
                            ? 'bg-[#ECFDF5]/60 border-[#A7F3D0]'
                            : 'bg-[#F8FAFC] border-[#E4E7EC]'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {maskedFile ? (
                            <ShieldCheck className="w-5 h-5 text-[#047857] shrink-0" />
                          ) : (
                            <FileText className="w-5 h-5 text-[#0F766E] shrink-0" />
                          )}
                          <button
                            type="button"
                            onClick={() => void openStoredDocument(file)}
                            className="min-w-0 text-left"
                            title="Open document"
                          >
                            <p className="text-xs font-semibold text-[#0F172A] truncate">{file.name}</p>
                            <p className={`text-[10px] ${maskedFile ? 'text-[#047857] font-semibold' : 'text-[#667085]'}`}>
                              {file.source}
                            </p>
                          </button>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => void openStoredDocument(file)}
                            className="p-1.5 rounded-lg text-[#0F172A] hover:bg-white"
                            title="View document"
                            aria-label={`View ${file.name}`}
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            disabled={sharingUri === file.uri}
                            onClick={() => void shareStoredDocument(file)}
                            className="p-1.5 rounded-lg text-[#0F766E] hover:bg-[#F0FDFA] disabled:opacity-50"
                            title="Share document"
                            aria-label={`Share ${file.name}`}
                          >
                            <Share2 className="w-4 h-4" />
                          </button>
                          {/aadhaar|aadhar/i.test(activeDocTitle + ' ' + activeDocKey) && !maskedFile && (
                            <button
                              type="button"
                              onClick={async () => {
                                const resolved = await resolveMediaUrl(file.uri);
                                if (resolved) setAadhaarMaskFile({ url: resolved.url, name: file.name });
                                else setActionError('Could not open this Aadhaar file for masking.');
                              }}
                              className="px-2 py-1.5 rounded-lg text-[10px] font-bold text-[#0F766E] bg-[#F0FDFA] border border-[#CCFBF1] hover:bg-[#CCFBF1]/60"
                              title="Create a masked Aadhaar copy"
                            >
                              Mask
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => { setTransferIndex(idx); setTransferTarget(''); setTransferMode('copy'); setTransferOpen(true); }}
                            className="p-1.5 rounded-lg text-[#0F766E] hover:bg-[#F0FDFA]"
                            title="Copy to another folder"
                          >
                            <Copy className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => { setTransferIndex(idx); setTransferTarget(''); setTransferMode('move'); setTransferOpen(true); }}
                            className="p-1.5 rounded-lg text-[#0F766E] hover:bg-[#F0FDFA]"
                            title="Move to another folder"
                          >
                            <Move className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteSingleFile(idx)}
                            className="p-1.5 rounded-lg text-[#B91C1C] hover:bg-[#FEF2F2]"
                            title="Delete"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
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
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E4E7EC] w-full max-w-sm p-5 space-y-4">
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
      {transferOpen && (
        <div className="fixed inset-0 z-[95] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl border border-[#E4E7EC] bg-white p-5 shadow-xl space-y-3.5">
            <h3 className="text-base font-bold text-[#0F172A]">Copy / Move Document</h3>
            <p className="text-xs text-[#667085]">Choose any other document folder for this customer.</p>
            <select value={transferTarget} onChange={(e) => setTransferTarget(e.target.value)} className="w-full rounded-xl border border-[#D0D5DD] bg-[#F8FAFC] px-3 py-2.5 text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]">
              <option value="">Select destination folder</option>
              <optgroup label="Customer document folders">
                {documentTargets.map((item) => {
                  const value = `${item.bucketName}::${item.key}`;
                  const currentBucket = activeBucketType === 'person' ? `person_${selectedPerson}` : activeBucketType === 'property' ? 'propertyDocuments' : 'otherDocuments';
                  return value !== `${currentBucket}::${activeDocKey}` ? <option key={value} value={value}>{item.label}</option> : null;
                })}
              </optgroup>
              <optgroup label="Extra Documents">
                <option value="__extraDocs::__root__">Extra Documents · All Documents</option>
                {getExtraDocsData().folders.map((folder) => (
                  <option key={folder.id} value={`__extraDocs::${folder.id}`}>Extra Documents · {folder.name}</option>
                ))}
              </optgroup>
            </select>
            <div className="flex gap-2">
              <button type="button" onClick={() => setTransferMode('copy')} className={`flex-1 rounded-xl border px-3 py-2.5 text-sm font-semibold transition-colors ${transferMode === 'copy' ? 'border-[#0F766E] bg-[#F0FDFA] text-[#0F766E]' : 'border-[#E4E7EC] text-[#475467]'}`}>Copy</button>
              <button type="button" onClick={() => setTransferMode('move')} className={`flex-1 rounded-xl border px-3 py-2.5 text-sm font-semibold transition-colors ${transferMode === 'move' ? 'border-[#0F766E] bg-[#F0FDFA] text-[#0F766E]' : 'border-[#E4E7EC] text-[#475467]'}`}>Move</button>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setTransferOpen(false)} className="rounded-xl px-3.5 py-2 text-xs font-semibold text-[#475467] hover:bg-[#F8FAFC]">Cancel</button>
              <button type="button" disabled={!transferTarget || busyUpload} onClick={() => void handleTransferToFolder()} className="rounded-xl bg-[#0F766E] hover:bg-[#115E59] px-4 py-2 text-xs font-bold text-white disabled:opacity-50">{busyUpload ? 'Working…' : 'Continue'}</button>
            </div>
          </div>
        </div>
      )}
      {/* Interactive Document Scanner Modal */}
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
                [`files_${activeDocKey}`]: [...existing, { uri, name: fileName, source: 'Masked Aadhaar' }],
              };
            });
            setAadhaarMaskFile(null);
            flashNotice('Masked Aadhaar saved — tap View or Share below.');
          }}
        />
      )}

      {scannerOpen && (
        <DocumentScannerModal
          docTitle={activeDocTitle}
          onClose={() => setScannerOpen(false)}
          onSavePdf={handleScannerPdfSaved}
        />
      )}
    </div>
  );
};

interface ChecklistRowProps {
  title: string;
  uploadedCount: number;
  onView: () => void;
  onManage: () => void;
  onDelete: () => void;
  onAdd: () => void;
}

const ChecklistRow: React.FC<ChecklistRowProps> = ({
  title,
  uploadedCount,
  onView,
  onManage,
  onDelete,
  onAdd,
}) => (
  <div className="bg-white rounded-xl border border-[#E4E7EC] hover:border-[#CBD5E1] px-3 py-2.5 flex items-center justify-between gap-2.5 transition-colors">
    <button
      type="button"
      onClick={uploadedCount > 0 ? onView : onAdd}
      className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
      title={uploadedCount > 0 ? 'Open document' : 'Add document'}
    >
      <div
        className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
          uploadedCount > 0 ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#F0FDFA] text-[#0F766E]'
        }`}
      >
        <FileText className="w-4 h-4" />
      </div>
      <div className="min-w-0">
        <p className="text-xs font-semibold text-[#0F172A] truncate">{title}</p>
        <p className={`text-[11px] ${uploadedCount > 0 ? 'text-[#047857] font-medium' : 'text-[#667085]'}`}>
          {uploadedCount > 0 ? `${uploadedCount} file(s) uploaded` : 'Awaiting document'}
        </p>
      </div>
    </button>
    <div className="flex items-center gap-1 shrink-0">
      {uploadedCount > 0 ? (
        <>
          <button
            type="button"
            onClick={onManage}
            className="p-1.5 rounded-lg text-[#0F766E] hover:bg-[#F0FDFA]"
            title="Manage / share uploaded files"
            aria-label={`Manage files for ${title}`}
          >
            <FolderOpen className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onDelete}
            className="p-1.5 rounded-lg text-[#B91C1C] hover:bg-[#FEF2F2]"
            title="Delete uploaded document"
            aria-label={`Delete ${title}`}
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={onAdd}
          className="w-8 h-8 rounded-full bg-[#0F766E] text-white flex items-center justify-center hover:bg-[#115E59] transition-colors"
          title="Add document"
          aria-label={`Add ${title}`}
        >
          <Plus className="w-4 h-4" />
        </button>
      )}
    </div>
  </div>
);
