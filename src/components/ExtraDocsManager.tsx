import React, { useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import {
  ArrowDown,
  ArrowUp,
  Camera,
  Check,
  CheckSquare,
  CloudUpload,
  Copy,
  Download,
  FileArchive,
  FileText,
  Film,
  Folder,
  FolderPlus,
  Image as ImageIcon,
  Move,
  Pencil,
  Share2,
  Square,
  Trash2,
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
import {
  duplicateMedia,
  getExtraDocsData,
  makeExtraDocId,
  saveExtraDocsData,
  type ExtraDocItem,
} from '../services/extraDocs';
import {
  downloadDocumentBlob,
  downloadMultipleOrganizedBlobs,
  shareMultipleMediaBlobs,
  type OrganizedMediaItem,
} from '../utils/documentShare';
import {
  formatSavedFolderMessage,
  sanitizeDownloadFileName,
  type DownloadFolderContext,
} from '../utils/customerFolderPath';
import {
  normalizeRenamedFilename,
  useLongPressController,
} from '../utils/fileActions';
import {
  clampDocumentIndex,
  inferDocumentMimeType,
  nextSelectionAfterSelectAll,
  nextSelectionAfterToggle,
  type DocumentPreviewPlaylist,
} from '../utils/multiDocumentNav';
import { DocumentScannerModal } from './DocumentScannerModal';
import { RenameModal, type FileMenuAction } from './FileActionMenu';
import { RightSideActionDrawer } from './RightSideActionDrawer';
import { DocumentViewerModal } from './MediaViewers';
import { PdfEditorModal } from './PdfEditorModal';
import { isPdfFile } from '../utils/pdfEditorHelpers';
import { formatFileSize } from '../utils/mediaCompression';
import { BACK_PRIORITY, useBackHandler } from '../utils/backNavigation';
import { useLanguage } from '../contexts/LanguageContext';

interface Props {
  customers: Customer[];
  onCustomerUpdate: (customer: Customer) => Promise<void>;
}

function isImageFileName(name: string): boolean {
  return /\.(png|jpe?g|webp|gif|heic|heif|bmp|svg)$/i.test(name || '');
}

function isVideoFileName(name: string): boolean {
  return /\.(mp4|mov|webm|mkv|avi|3gp)$/i.test(name || '');
}

export const ExtraDocsManager: React.FC<Props> = ({ customers, onCustomerUpdate }) => {
  const { t } = useLanguage();
  const [data, setData] = useState(getExtraDocsData);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [selectionMode, setSelectionMode] = useState(false);
  const [showFolder, setShowFolder] = useState(false);
  const [folderName, setFolderName] = useState('');
  const [showTransfer, setShowTransfer] = useState(false);
  const [transferIds, setTransferIds] = useState<string[]>([]);
  const [targetCustomer, setTargetCustomer] = useState('');
  const [targetFolder, setTargetFolder] = useState('');
  const [transferMode, setTransferMode] = useState<'copy' | 'move'>('copy');
  const [showFolderMove, setShowFolderMove] = useState<{ ids: string[]; mode: 'copy' | 'move' } | null>(null);
  const [folderMoveDest, setFolderMoveDest] = useState('__root__');
  const [renameTarget, setRenameTarget] = useState<{
    kind: 'file' | 'folder';
    id: string;
    name: string;
    uri?: string;
  } | null>(null);
  const [showScanner, setShowScanner] = useState(false);
  const [showMerge, setShowMerge] = useState(false);
  const [mergeOrder, setMergeOrder] = useState<string[]>([]);
  const [mergeName, setMergeName] = useState('Merged Documents.pdf');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [viewer, setViewer] = useState<{
    url: string;
    mimeType: string;
    name: string;
    uri: string;
    playlist?: DocumentPreviewPlaylist;
  } | null>(null);
  const [switchingViewer, setSwitchingViewer] = useState(false);
  const [editingPdf, setEditingPdf] = useState<{ file: ExtraDocItem; blob: Blob } | null>(null);

  const photoRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const longPress = useLongPressController(420);

  const currentFiles = useMemo(
    () => data.files.filter((f) => f.folderId === folderId),
    [data.files, folderId]
  );
  const currentFolders = useMemo(
    () => data.folders.filter((f) => f.parentId === folderId),
    [data.folders, folderId]
  );
  const [fileSizes, setFileSizes] = useState<Record<string, number>>({});
  const currentFolder = data.folders.find((f) => f.id === folderId);
  const selectedPdfFiles = useMemo(
    () =>
      selected
        .map((id) => data.files.find((file) => file.id === id))
        .filter((file): file is ExtraDocItem => !!file && isPdfFile(file.name)),
    [data.files, selected]
  );
  const selectionActive = selectionMode || selected.length > 0;

  useEffect(() => {
    let cancelled = false;
    const uris = currentFiles.map((f) => f.uri);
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
  }, [currentFiles]);

  const flashNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((prev) => (prev === msg ? '' : prev)), 3200);
  };

  const clearSelection = () => {
    setSelectionMode(false);
    setSelected([]);
  };

  const navigateFolder = (nextFolderId: string | null) => {
    clearSelection();
    setFolderId(nextFolderId);
  };

  useBackHandler(BACK_PRIORITY.SCREEN, () => {
    if (showMerge) {
      setShowMerge(false);
      return true;
    }
    if (renameTarget) {
      setRenameTarget(null);
      return true;
    }
    if (showFolderMove) {
      setShowFolderMove(null);
      return true;
    }
    if (showTransfer) {
      setShowTransfer(false);
      return true;
    }
    if (showFolder) {
      setShowFolder(false);
      return true;
    }
    if (selectionActive) {
      clearSelection();
      return true;
    }
    if (folderId) {
      navigateFolder(currentFolder?.parentId ?? null);
      return true;
    }
    return false;
  });

  const commit = (next: typeof data) => {
    saveExtraDocsData(next);
    setData(next);
    setSelected([]);
    setSelectionMode(false);
  };

  const addFiles = async (incomingFiles: File[]) => {
    if (incomingFiles.length === 0) return;
    setBusy(true);
    setError('');
    try {
      const added: ExtraDocItem[] = [];
      for (const file of incomingFiles) {
        const mimeType = inferDocumentMimeType(file.name, file.type);
        const uri = await saveMediaBlob(file, file.name, mimeType);
        added.push({
          id: makeExtraDocId(),
          folderId,
          name: file.name,
          uri,
          source: 'Imported',
          createdAt: Date.now(),
        });
      }
      commit({ ...data, files: [...data.files, ...added] });
      flashNotice(`Imported ${added.length} file${added.length === 1 ? '' : 's'}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not add documents.');
    } finally {
      setBusy(false);
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    if (picked.length > 0) {
      void addFiles(picked);
    }
  };

  const saveScan = async (blob: Blob, pages: number) => {
    const name = `Extra Scan ${new Date().toISOString().slice(0, 10)} (${pages}p).pdf`;
    const uri = await saveMediaBlob(blob, name, 'application/pdf');
    commit({
      ...data,
      files: [
        ...data.files,
        { id: makeExtraDocId(), folderId, name, uri, source: 'Google Scanner', createdAt: Date.now() },
      ],
    });
    setShowScanner(false);
    flashNotice(`Saved scanned PDF (${pages} page${pages === 1 ? '' : 's'}).`);
  };

  const createFolder = () => {
    const name = folderName.trim();
    if (!name) return;
    commit({
      ...data,
      folders: [...data.folders, { id: makeExtraDocId(), name, parentId: folderId, createdAt: Date.now() }],
    });
    setFolderName('');
    setShowFolder(false);
    flashNotice(`Created folder "${name}".`);
  };

  const deleteFileIds = async (ids: string[]) => {
    if (!ids.length) return;
    const remove = new Set(ids);
    for (const file of data.files.filter((f) => remove.has(f.id))) {
      await deleteMediaRecord(file.uri);
    }
    commit({ ...data, files: data.files.filter((f) => !remove.has(f.id)) });
    flashNotice(`Deleted ${ids.length} document${ids.length === 1 ? '' : 's'}.`);
  };

  const shareFileIds = async (ids: string[]) => {
    if (!ids.length) return;
    setBusy(true);
    setError('');
    try {
      const chosen = data.files.filter((f) => ids.includes(f.id));
      const items = [];
      for (const file of chosen) {
        const rec = await getMediaRecord(file.uri);
        if (rec) items.push({ blob: rec.blob, fileName: file.name || rec.name, mimeType: rec.mimeType });
      }
      if (!items.length) return;
      const outcome = await shareMultipleMediaBlobs(items, 'Extra Documents');
      if (outcome === 'downloaded') {
        flashNotice('Saved to device — ready to share.');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not share documents.');
    } finally {
      setBusy(false);
    }
  };

  const downloadSelectedFiles = async (ids: string[]) => {
    if (!ids.length) return;
    setBusy(true);
    setError('');
    try {
      const chosen = data.files.filter((f) => ids.includes(f.id));
      const folderContext: DownloadFolderContext = {
        category: 'Extra Docs',
        documentTitle: currentFolder?.name || undefined,
      };
      const items: OrganizedMediaItem[] = [];
      for (const file of chosen) {
        const rec = await getMediaRecord(file.uri);
        if (rec) {
          items.push({
            blob: rec.blob,
            fileName: file.name || rec.name,
            mimeType: rec.mimeType,
            folderContext,
          });
        }
      }
      if (!items.length) return;
      const result = await downloadMultipleOrganizedBlobs(items, folderContext);
      flashNotice(formatSavedFolderMessage(result.destination, result.folderPath));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Download failed.');
    } finally {
      setBusy(false);
    }
  };

  const buildFolderPathSegments = (targetFolderId: string | null): string[] => {
    const segments: string[] = [];
    let cursor = targetFolderId;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      const found = data.folders.find((f) => f.id === cursor);
      if (!found) break;
      segments.unshift(sanitizeDownloadFileName(found.name, 'Folder'));
      cursor = found.parentId;
    }
    return segments;
  };

  const exportExtraDocsZip = async (scope: 'selected' | 'current') => {
    const targetFiles =
      scope === 'selected'
        ? data.files.filter((f) => selected.includes(f.id))
        : folderId
          ? currentFiles
          : data.files;

    if (targetFiles.length === 0) {
      flashNotice('No documents available to export.');
      return;
    }

    setBusy(true);
    setError('');
    try {
      const zip = new JSZip();
      const usedPaths = new Set<string>();
      let addedCount = 0;

      for (const file of targetFiles) {
        const rec = await getMediaRecord(file.uri);
        if (!rec) continue;
        const folderParts = buildFolderPathSegments(file.folderId);
        const safeFileName = sanitizeDownloadFileName(file.name || rec.name, 'Document');
        let entryPath = [...folderParts, safeFileName].join('/');
        if (usedPaths.has(entryPath.toLowerCase())) {
          const dotIdx = safeFileName.lastIndexOf('.');
          const stem = dotIdx > 0 ? safeFileName.slice(0, dotIdx) : safeFileName;
          const ext = dotIdx > 0 ? safeFileName.slice(dotIdx) : '';
          let counter = 2;
          while (usedPaths.has([...folderParts, `${stem}_${counter}${ext}`].join('/').toLowerCase())) {
            counter++;
          }
          entryPath = [...folderParts, `${stem}_${counter}${ext}`].join('/');
        }
        usedPaths.add(entryPath.toLowerCase());
        zip.file(entryPath, rec.blob);
        addedCount++;
      }

      if (addedCount === 0) {
        flashNotice('Could not read any documents for ZIP export.');
        return;
      }

      const zipBlob = await zip.generateAsync({ type: 'blob' });
      const stamp = new Date().toISOString().slice(0, 10);
      const label =
        scope === 'selected'
          ? `ExtraDocs_Selected_${addedCount}_${stamp}.zip`
          : currentFolder
            ? `ExtraDocs_${sanitizeDownloadFileName(currentFolder.name, 'Folder')}_${stamp}.zip`
            : `ExtraDocs_All_${stamp}.zip`;

      const result = await downloadDocumentBlob(zipBlob, label, 'application/zip', {
        category: 'Extra Docs',
        documentTitle: currentFolder?.name || undefined,
      });
      flashNotice(
        `Exported ${addedCount} file${addedCount === 1 ? '' : 's'} (${formatSavedFolderMessage(
          result.destination,
          result.folderPath
        )})`
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'ZIP export failed.');
    } finally {
      setBusy(false);
    }
  };

  const moveMergeItem = (index: number, direction: -1 | 1) => {
    setMergeOrder((prev) => {
      const next = [...prev];
      const target = index + direction;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const mergeSelectedPdfs = async () => {
    if (mergeOrder.length < 2 || busy) return;
    const cleanName = mergeName.trim().replace(/\.pdf$/i, '');
    if (!cleanName) {
      setError('Please enter a file name for the merged PDF.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const merged = await PDFDocument.create();
      for (const id of mergeOrder) {
        const file = data.files.find((item) => item.id === id);
        if (!file) continue;
        const record = await getMediaRecord(file.uri);
        if (!record) throw new Error(`Could not read ${file.name}.`);
        const source = await PDFDocument.load(await record.blob.arrayBuffer());
        const pages = await merged.copyPages(source, source.getPageIndices());
        pages.forEach((page) => merged.addPage(page));
      }
      if (merged.getPageCount() === 0) throw new Error('No PDF pages were found to merge.');
      const bytes = await merged.save();
      const fileName = `${cleanName}.pdf`;
      const outputBuffer = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(outputBuffer).set(bytes);
      const blob = new Blob([outputBuffer], { type: 'application/pdf' });
      const uri = await saveMediaBlob(blob, fileName, 'application/pdf');
      const newFile: ExtraDocItem = {
        id: makeExtraDocId(),
        folderId,
        name: fileName,
        uri,
        source: 'PDF Merge',
        createdAt: Date.now(),
      };
      commit({ ...data, files: [...data.files, newFile] });
      setShowMerge(false);
      setMergeOrder([]);
      flashNotice(`Merged ${mergeOrder.length} PDFs into ${fileName}.`);
      const outcome = await shareMultipleMediaBlobs(
        [{ blob, fileName, mimeType: 'application/pdf' }],
        fileName
      );
      if (outcome === 'downloaded') {
        flashNotice('Merged PDF saved in Extra Docs and downloaded — ready to share.');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not merge the selected PDFs.');
    } finally {
      setBusy(false);
    }
  };

  const handleRenameConfirm = async (requestedName: string) => {
    if (!renameTarget) return;
    setBusy(true);
    try {
      if (renameTarget.kind === 'folder') {
        const clean = requestedName.trim();
        if (!clean) return;
        commit({
          ...data,
          folders: data.folders.map((f) => (f.id === renameTarget.id ? { ...f, name: clean } : f)),
        });
        flashNotice(`Renamed folder to ${clean}`);
      } else {
        const nextName = normalizeRenamedFilename(renameTarget.name, requestedName);
        if (renameTarget.uri) {
          await renameMediaRecord(renameTarget.uri, nextName);
        }
        commit({
          ...data,
          files: data.files.map((f) => (f.id === renameTarget.id ? { ...f, name: nextName } : f)),
        });
        flashNotice(`Renamed to ${nextName}`);
      }
      setRenameTarget(null);
    } finally {
      setBusy(false);
    }
  };

  const handleFolderMoveOrCopy = async () => {
    if (!showFolderMove || showFolderMove.ids.length === 0) return;
    setBusy(true);
    try {
      const destId = folderMoveDest === '__root__' ? null : folderMoveDest;
      const idSet = new Set(showFolderMove.ids);
      if (showFolderMove.mode === 'move') {
        commit({
          ...data,
          files: data.files.map((f) => (idSet.has(f.id) ? { ...f, folderId: destId } : f)),
        });
        flashNotice(`Moved ${showFolderMove.ids.length} document(s).`);
      } else {
        const copies: ExtraDocItem[] = [];
        for (const file of data.files.filter((f) => idSet.has(f.id))) {
          copies.push({
            ...file,
            id: makeExtraDocId(),
            folderId: destId,
            uri: await duplicateMedia(file.uri, file.name),
            createdAt: Date.now(),
          });
        }
        commit({ ...data, files: [...data.files, ...copies] });
        flashNotice(`Copied ${copies.length} document(s).`);
      }
      setShowFolderMove(null);
    } finally {
      setBusy(false);
    }
  };

  const transferToCustomer = async () => {
    const customer = customers.find((c) => String(c.id) === targetCustomer);
    const ids = transferIds.length > 0 ? transferIds : selected;
    if (!customer || !ids.length || !targetFolder) return;
    const parts = targetFolder.split('::');
    const bucketType = parts[0];
    const bucketKey = parts[1];
    setBusy(true);
    setError('');
    try {
      const chosen = data.files.filter((f) => ids.includes(f.id));
      const details: ApplicationDetails = (() => {
        try {
          return JSON.parse(customer.applicationDetails || '{}');
        } catch {
          return {};
        }
      })();
      const root = details.documentChecklist || {};
      const bucketName =
        bucketType === 'property'
          ? 'propertyDocuments'
          : bucketType === 'other'
            ? 'otherDocuments'
            : bucketType;
      const bucket: ChecklistBucket = { ...((root[bucketName] || {}) as ChecklistBucket) };
      const existing = [...((bucket['files_' + bucketKey] || []) as UploadedDocFile[])];
      const transferred: UploadedDocFile[] = [];
      for (const file of chosen) {
        const uri = transferMode === 'copy' ? await duplicateMedia(file.uri, file.name) : file.uri;
        transferred.push({ uri, name: file.name, source: 'Extra Docs' });
      }
      bucket['files_' + bucketKey] = [...existing, ...transferred];
      bucket[bucketKey] = true;
      if (bucketType === 'other' && bucketKey.startsWith('custom_')) {
        const docName = bucketKey.slice(7);
        const names = Array.isArray(bucket.customDocuments) ? (bucket.customDocuments as string[]) : [];
        bucket.customDocuments = names.includes(docName) ? names : [...names, docName];
      }
      await onCustomerUpdate({
        ...customer,
        applicationDetails: JSON.stringify({ ...details, documentChecklist: { ...root, [bucketName]: bucket } }),
      });
      if (transferMode === 'move') {
        const remove = new Set(ids);
        commit({ ...data, files: data.files.filter((f) => !remove.has(f.id)) });
      } else {
        clearSelection();
      }
      setShowTransfer(false);
      setTransferIds([]);
      setTargetCustomer('');
      setTargetFolder('');
      flashNotice(`${transferMode === 'copy' ? 'Copied' : 'Moved'} ${chosen.length} file(s) to ${customer.name}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Transfer failed.');
    } finally {
      setBusy(false);
    }
  };

  const openFile = async (file: ExtraDocItem) => {
    const resolved = await resolveMediaUrl(file.uri);
    if (!resolved) return;
    if (isPdfFile(file.name, resolved.mimeType)) {
      await openPdfEditor(file);
      return;
    }
    const siblingFiles = currentFiles.filter((f) => !isPdfFile(f.name));
    const idx = siblingFiles.findIndex((f) => f.id === file.id);
    const playlist: DocumentPreviewPlaylist | undefined =
      siblingFiles.length > 1 && idx >= 0
        ? {
            docTitle: currentFolder?.name || 'Extra Documents',
            files: siblingFiles.map((item) => ({
              uri: item.uri,
              name: item.name,
              source: item.source,
              size: fileSizes[item.uri],
            })),
            activeIndex: idx,
          }
        : undefined;
    setViewer({
      url: resolved.url,
      mimeType: resolved.mimeType,
      name: file.name,
      uri: file.uri,
      playlist,
    });
  };

  const handleSwitchViewerPlaylistIndex = async (nextIdx: number) => {
    if (!viewer?.playlist || switchingViewer) return;
    const targetIdx = clampDocumentIndex(nextIdx, viewer.playlist.files.length);
    if (targetIdx === viewer.playlist.activeIndex) return;
    const targetItem = viewer.playlist.files[targetIdx];
    if (!targetItem) return;
    setSwitchingViewer(true);
    try {
      const resolved = await resolveMediaUrl(targetItem.uri);
      if (!resolved) return;
      setViewer({
        url: resolved.url,
        mimeType: resolved.mimeType,
        name: targetItem.name,
        uri: targetItem.uri,
        playlist: {
          ...viewer.playlist,
          activeIndex: targetIdx,
        },
      });
    } finally {
      setSwitchingViewer(false);
    }
  };

  const openPdfEditor = async (file: ExtraDocItem) => {
    try {
      const record = await getMediaRecord(file.uri);
      if (!record || !isPdfFile(file.name, record.mimeType)) {
        setError('Only PDF files can be opened in the PDF Editor.');
        return;
      }
      setEditingPdf({ file, blob: record.blob });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open PDF Editor.');
    }
  };

  const saveEditedPdf = async (blob: Blob, name: string, mode: 'original' | 'new') => {
    if (!editingPdf) return;
    const oldFile = editingPdf.file;
    const newUri = await saveMediaBlob(blob, name, 'application/pdf');
    try {
      if (mode === 'original') {
        const next = {
          ...data,
          files: data.files.map((item) => (item.id === oldFile.id ? { ...item, uri: newUri, name } : item)),
        };
        commit(next);
        await deleteMediaRecord(oldFile.uri);
        flashNotice('Original PDF updated.');
      } else {
        const copy: ExtraDocItem = {
          ...oldFile,
          id: makeExtraDocId(),
          uri: newUri,
          name,
          source: 'PDF Editor',
          createdAt: Date.now(),
        };
        commit({ ...data, files: [...data.files, copy] });
        flashNotice(`Saved "${name}".`);
      }
      setEditingPdf(null);
    } catch (err) {
      await deleteMediaRecord(newUri);
      throw err;
    }
  };

  const deleteFolder = (id: string) => {
    const childFolderIds = new Set([id]);
    let changed = true;
    while (changed) {
      changed = false;
      data.folders.forEach((f) => {
        if (f.parentId && childFolderIds.has(f.parentId) && !childFolderIds.has(f.id)) {
          childFolderIds.add(f.id);
          changed = true;
        }
      });
    }
    commit({
      folders: data.folders.filter((f) => !childFolderIds.has(f.id)),
      files: data.files
        .filter((f) => !childFolderIds.has(f.folderId || ''))
        .map((f) => (f.folderId === id ? { ...f, folderId: null } : f)),
    });
    if (folderId && childFolderIds.has(folderId)) setFolderId(null);
    flashNotice('Folder deleted.');
  };

  const openCustomerTransfer = (ids: string[], mode: 'copy' | 'move') => {
    setTransferIds(ids);
    setTransferMode(mode);
    setTargetCustomer('');
    setTargetFolder('');
    setShowTransfer(true);
  };

  const exportableCount = folderId ? currentFiles.length : data.files.length;

  const drawerActions: FileMenuAction[] = useMemo(() => {
    if (selected.length > 0) {
      return [
        {
          id: 'share-sel',
          label: `Share (${selected.length})`,
          icon: <Share2 className="w-4 h-4" />,
          disabled: busy,
          onClick: () => void shareFileIds(selected),
        },
        {
          id: 'download-sel',
          label: `Download (${selected.length})`,
          icon: <Download className="w-4 h-4" />,
          disabled: busy,
          onClick: () => void downloadSelectedFiles(selected),
        },
        {
          id: 'export-zip-sel',
          label: `Export ZIP (${selected.length})`,
          icon: <FileArchive className="w-4 h-4" />,
          disabled: busy,
          onClick: () => void exportExtraDocsZip('selected'),
        },
        ...(selectedPdfFiles.length >= 2
          ? [
              {
                id: 'merge-pdfs',
                label: `Merge PDFs (${selectedPdfFiles.length})`,
                icon: <FileText className="w-4 h-4" />,
                dividerBefore: true,
                onClick: () => {
                  setMergeOrder(selectedPdfFiles.map((file) => file.id));
                  setMergeName('Merged Documents.pdf');
                  setShowMerge(true);
                },
              },
            ]
          : []),
        ...(selected.length === 1
          ? [
              ...(selectedPdfFiles.length === 1
                ? [
                    {
                      id: 'edit-pdf-sel',
                      label: 'Edit PDF',
                      icon: <FileText className="w-4 h-4" />,
                      dividerBefore: selectedPdfFiles.length < 2,
                      onClick: () => void openPdfEditor(selectedPdfFiles[0]),
                    },
                  ]
                : []),
              {
                id: 'rename-sel',
                label: 'Rename',
                icon: <Pencil className="w-4 h-4" />,
                dividerBefore: selectedPdfFiles.length !== 1,
                onClick: () => {
                  const file = data.files.find((f) => f.id === selected[0]);
                  if (file) {
                    setRenameTarget({ kind: 'file', id: file.id, name: file.name, uri: file.uri });
                  }
                },
              },
            ]
          : []),
        {
          id: 'copy-folder',
          label: 'Copy to folder',
          icon: <Copy className="w-4 h-4" />,
          dividerBefore: selected.length > 1 && selectedPdfFiles.length < 2,
          onClick: () => {
            setFolderMoveDest(folderId ?? '__root__');
            setShowFolderMove({ ids: [...selected], mode: 'copy' });
          },
        },
        {
          id: 'move-folder',
          label: 'Move to folder',
          icon: <Move className="w-4 h-4" />,
          onClick: () => {
            setFolderMoveDest(folderId ?? '__root__');
            setShowFolderMove({ ids: [...selected], mode: 'move' });
          },
        },
        {
          id: 'to-customer',
          label: 'Copy / Move to Customer',
          icon: <Move className="w-4 h-4" />,
          onClick: () => openCustomerTransfer([...selected], 'copy'),
        },
        {
          id: 'delete-sel',
          label: `Delete selected (${selected.length})`,
          icon: <Trash2 className="w-4 h-4" />,
          danger: true,
          dividerBefore: true,
          onClick: () => void deleteFileIds(selected),
        },
        {
          id: 'exit-select',
          label: 'Exit selection',
          icon: <Check className="w-4 h-4" />,
          dividerBefore: true,
          onClick: clearSelection,
        },
      ];
    }

    return [
      {
        id: 'toggle-select',
        label: selectionMode ? 'Exit selection' : 'Select files',
        icon: <Check className="w-4 h-4" />,
        disabled: currentFiles.length === 0,
        onClick: () => {
          if (selectionMode) {
            clearSelection();
          } else {
            setSelectionMode(true);
          }
        },
      },
      {
        id: 'import-photos',
        label: 'Import Photos',
        icon: <ImageIcon className="w-4 h-4" />,
        dividerBefore: true,
        disabled: busy,
        onClick: () => photoRef.current?.click(),
      },
      {
        id: 'import-files',
        label: 'Import Files',
        icon: <CloudUpload className="w-4 h-4" />,
        disabled: busy,
        onClick: () => fileRef.current?.click(),
      },
      {
        id: 'scan-doc',
        label: 'Google Scanner',
        icon: <Camera className="w-4 h-4" />,
        disabled: busy,
        onClick: () => setShowScanner(true),
      },
      {
        id: 'new-folder',
        label: 'New Folder',
        icon: <FolderPlus className="w-4 h-4" />,
        dividerBefore: true,
        onClick: () => setShowFolder(true),
      },
      {
        id: 'export-zip-all',
        label: currentFolder ? 'Export Folder ZIP' : 'Export All ZIP',
        icon: <FileArchive className="w-4 h-4" />,
        disabled: busy || exportableCount === 0,
        onClick: () => void exportExtraDocsZip('current'),
      },
      ...(currentFolder
        ? [
            {
              id: 'rename-cur-folder',
              label: 'Rename folder',
              icon: <Pencil className="w-4 h-4" />,
              dividerBefore: true,
              onClick: () =>
                setRenameTarget({ kind: 'folder', id: currentFolder.id, name: currentFolder.name }),
            },
            {
              id: 'delete-cur-folder',
              label: 'Delete folder',
              icon: <Trash2 className="w-4 h-4" />,
              danger: true,
              onClick: () => deleteFolder(currentFolder.id),
            },
          ]
        : []),
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, selectionMode, busy, currentFiles.length, selectedPdfFiles, currentFolder, folderId, exportableCount, data.files]);

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-bold tracking-tight text-[#0F172A]">{t('extra.title')}</h2>
        <p className="text-xs text-[#667085]">{t('extra.subtitle')}</p>
      </div>

      {/* Hidden Multi-Photo & Multi-File Inputs */}
      <input
        ref={photoRef}
        data-testid="extra-photo-import-input"
        type="file"
        multiple
        accept="image/*"
        className="hidden"
        onChange={handleFileInputChange}
      />
      <input
        ref={fileRef}
        data-testid="extra-file-import-input"
        type="file"
        multiple
        accept="application/pdf,image/*,video/*"
        className="hidden"
        onChange={handleFileInputChange}
      />

      {error && (
        <p className="text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-xl p-3">
          {error}
        </p>
      )}
      {notice && !error && (
        <p
          role="status"
          className="text-xs font-semibold text-[#047857] bg-[#ECFDF5] border border-[#A7F3D0] rounded-xl px-3.5 py-2.5 animate-switch-pop"
        >
          {notice}
        </p>
      )}

      {/* Minimal Sticky Selection Bar — all actions live in RightSideActionDrawer */}
      {selectionActive && (
        <div
          data-testid="extra-selection-bar"
          className="sticky top-[62px] z-30 bg-[#F0FDFA]/95 backdrop-blur-md rounded-xl border border-[#99F6E4] px-3.5 py-2.5 flex items-center justify-between gap-2 shadow-sm animate-switch-pop"
        >
          <div className="flex items-center gap-2.5">
            <span className="text-xs font-bold text-[#0F172A] tabular-nums">
              {selected.length} selected
            </span>
            <button
              type="button"
              onClick={() => {
                const next = nextSelectionAfterSelectAll(
                  currentFiles.map((f) => f.id),
                  selected
                );
                setSelected(next.items);
                setSelectionMode(next.active);
              }}
              className="text-xs font-semibold text-[#0F766E] hover:underline"
            >
              {selected.length === currentFiles.length && currentFiles.length > 0 ? 'Clear all' : 'Select all'}
            </button>
          </div>
          <button
            type="button"
            onClick={clearSelection}
            className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-[#475467] hover:bg-white hover:text-[#0F172A] transition-colors"
          >
            Cancel
          </button>
        </div>
      )}

      <div className="bg-white rounded-xl border border-[#E4E7EC] px-3.5 py-2.5 flex items-center gap-2 text-xs">
        <button
          type="button"
          onClick={() => navigateFolder(null)}
          className={folderId === null ? 'font-bold text-[#0F766E]' : 'text-[#667085] hover:text-[#0F172A]'}
        >
          All Documents
        </button>
        {currentFolder && (
          <>
            <span className="text-[#98A2B3]">/</span>
            <span className="font-semibold text-[#0F172A]">{currentFolder.name}</span>
          </>
        )}
        <span className="ml-auto text-[#667085] font-mono-nums">{currentFiles.length} item(s)</span>
      </div>

      {currentFolders.length === 0 && currentFiles.length === 0 ? (
        <div className="bg-white rounded-2xl border border-[#E4E7EC] py-12 px-5 text-center space-y-2">
          <p className="text-sm font-semibold text-[#0F172A]">No documents here yet</p>
          <p className="text-xs text-[#667085]">
            Open the right-side menu to import photos, files, scan documents, or create a folder.
          </p>
        </div>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {currentFolders.map((folder) => (
            <button
              key={folder.id}
              type="button"
              onClick={() => navigateFolder(folder.id)}
              className="bg-white rounded-xl border border-[#E4E7EC] hover:border-[#0F766E]/40 p-3 flex items-center gap-2.5 text-left transition-colors"
            >
              <div className="w-8 h-8 rounded-lg bg-[#F0FDFA] text-[#0F766E] flex items-center justify-center shrink-0">
                <Folder className="w-4 h-4" />
              </div>
              <span className="text-sm font-semibold text-[#0F172A] truncate flex-1 min-w-0">
                {folder.name}
              </span>
            </button>
          ))}

          {currentFiles.map((file) => {
            const isSelected = selected.includes(file.id);
            const lp = longPress.bind(() => {
              const next = nextSelectionAfterToggle(selected, file.id);
              setSelected(next.items);
              setSelectionMode(next.active);
            });
            const isImg = isImageFileName(file.name);
            const isVid = isVideoFileName(file.name);
            const fileSize = fileSizes[file.uri];

            return (
              <div
                key={file.id}
                onPointerDown={lp.onPointerDown}
                onPointerMove={lp.onPointerMove}
                onPointerUp={lp.onPointerUp}
                onPointerCancel={lp.onPointerCancel}
                onPointerLeave={lp.onPointerLeave}
                onContextMenu={lp.onContextMenu}
                onClick={() => {
                  if (lp.consumeClick()) return;
                  if (selectionActive) {
                    const next = nextSelectionAfterToggle(selected, file.id);
                    setSelected(next.items);
                    setSelectionMode(next.active);
                  } else {
                    void openFile(file);
                  }
                }}
                className={`rounded-xl border p-3 cursor-pointer select-none transition-colors ${
                  isSelected
                    ? 'border-[#0F766E] bg-[#F0FDFA]'
                    : 'bg-white border-[#E4E7EC] hover:border-[#CBD5E1]'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-[#F0FDFA] text-[#0F766E] flex items-center justify-center shrink-0">
                    {selectionActive ? (
                      isSelected ? (
                        <CheckSquare className="w-4 h-4 text-[#0F766E]" />
                      ) : (
                        <Square className="w-4 h-4 text-[#98A2B3]" />
                      )
                    ) : isImg ? (
                      <ImageIcon className="w-4 h-4" />
                    ) : isVid ? (
                      <Film className="w-4 h-4" />
                    ) : (
                      <FileText className="w-4 h-4" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <p className="text-xs font-semibold text-[#0F172A] truncate">{file.name}</p>
                      {fileSize !== undefined && (
                        <span
                          data-testid={isPdfFile(file.name) ? 'pdf-size-badge' : 'extra-size-badge'}
                          className="text-[11px] font-mono-nums font-medium text-[#667085] shrink-0"
                        >
                          {formatFileSize(fileSize)}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#667085] truncate">{file.source}</p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Docked Right-Side Collapsible Action Drawer (matching Customer Profile) */}
      <RightSideActionDrawer
        title="Extra Docs"
        defaultHint={currentFolder ? currentFolder.name : 'Hold any file to select'}
        selectedCount={selected.length}
        actions={drawerActions}
      />

      {showFolder && (
        <div className="fixed inset-0 z-[90] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E4E7EC] p-5 w-full max-w-sm space-y-4">
            <h3 className="font-bold text-[#0F172A]">New Folder</h3>
            <input
              autoFocus
              value={folderName}
              onChange={(e) => setFolderName(e.target.value)}
              placeholder="Folder name"
              className="w-full border border-[#D0D5DD] rounded-xl px-3.5 py-2.5 text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowFolder(false)}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-[#475467] hover:bg-[#F8FAFC]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={createFolder}
                className="px-4 py-2 bg-[#0F766E] hover:bg-[#115E59] text-white rounded-xl text-xs font-semibold"
              >
                Create
              </button>
            </div>
          </div>
        </div>
      )}

      {showFolderMove && (
        <div className="fixed inset-0 z-[92] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E4E7EC] p-5 w-full max-w-sm space-y-3.5 shadow-xl">
            <h3 className="font-bold text-[#0F172A]">
              {showFolderMove.mode === 'copy' ? 'Copy' : 'Move'} to Folder
            </h3>
            <select
              aria-label="Destination Extra Docs folder"
              value={folderMoveDest}
              onChange={(e) => setFolderMoveDest(e.target.value)}
              className="w-full border border-[#D0D5DD] bg-[#F8FAFC] rounded-xl px-3 py-2.5 text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
            >
              <option value="__root__">All Documents (Root)</option>
              {data.folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setShowFolderMove((prev) => (prev ? { ...prev, mode: 'copy' } : null))}
                className={`flex-1 rounded-xl border px-3 py-2 text-xs font-semibold ${
                  showFolderMove.mode === 'copy'
                    ? 'border-[#0F766E] bg-[#F0FDFA] text-[#0F766E]'
                    : 'border-[#E4E7EC] text-[#475467]'
                }`}
              >
                Copy
              </button>
              <button
                type="button"
                onClick={() => setShowFolderMove((prev) => (prev ? { ...prev, mode: 'move' } : null))}
                className={`flex-1 rounded-xl border px-3 py-2 text-xs font-semibold ${
                  showFolderMove.mode === 'move'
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
                onClick={() => setShowFolderMove(null)}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-[#475467] hover:bg-[#F8FAFC]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleFolderMoveOrCopy()}
                className="px-4 py-2 bg-[#0F766E] hover:bg-[#115E59] text-white rounded-xl text-xs font-semibold disabled:opacity-50"
              >
                {busy ? 'Working…' : 'Continue'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showTransfer && (
        <div className="fixed inset-0 z-[90] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E4E7EC] p-5 w-full max-w-sm space-y-3.5">
            <h3 className="font-bold text-[#0F172A]">Transfer to Customer</h3>
            <select
              value={targetCustomer}
              onChange={(e) => {
                setTargetCustomer(e.target.value);
                setTargetFolder('');
              }}
              className="w-full border border-[#D0D5DD] bg-[#F8FAFC] rounded-xl px-3 py-2.5 text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
            >
              <option value="">Select customer</option>
              {customers.map((c) => (
                <option key={c.id} value={String(c.id)}>
                  {c.name} · {c.mobile}
                </option>
              ))}
            </select>
            {targetCustomer && (
              <select
                aria-label="Destination document folder"
                value={targetFolder}
                onChange={(e) => setTargetFolder(e.target.value)}
                className="w-full border border-[#D0D5DD] bg-[#F8FAFC] rounded-xl px-3 py-2.5 text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
              >
                <option value="">Choose customer document folder / tile</option>
                <optgroup label="Applicant / Identity">
                  <option value="person_0::cat_0_Aadhaar Card">Aadhaar Card</option>
                  <option value="person_0::cat_0_PAN Card">PAN Card</option>
                </optgroup>
                <optgroup label="Applicant / Banking">
                  <option value="person_0::cat_1_Bank Passbook">Bank Passbook</option>
                  <option value="person_0::cat_1_Bank Statement">Bank Statement</option>
                  <option value="person_0::cat_1_Cheque">Cheque</option>
                  <option value="person_0::cat_1_ITR">ITR</option>
                </optgroup>
                <optgroup label="Applicant / Occupation">
                  <option value="person_0::cat_2_Salary Slip">Salary Slip</option>
                  <option value="person_0::cat_2_Business Documents">Business Documents</option>
                </optgroup>
                <optgroup label="Property Documents">
                  <option value="property::property_Title Deed">Title Deed</option>
                  <option value="property::property_Sale Deed">Sale Deed</option>
                  <option value="property::property_Gift Deed">Gift Deed</option>
                  <option value="property::property_2 Number">2 Number</option>
                  <option value="property::property_Tax Receipt">Tax Receipt</option>
                  <option value="property::property_Home Plan Permission">Home Plan Permission</option>
                </optgroup>
                <option value="other::custom_Extra Documents">Other Documents / Extra Documents</option>
              </select>
            )}
            <div className="flex gap-4 text-sm text-[#0F172A]">
              <label className="flex items-center gap-1.5">
                <input
                  type="radio"
                  className="accent-[#0F766E]"
                  checked={transferMode === 'copy'}
                  onChange={() => setTransferMode('copy')}
                />{' '}
                Copy
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="radio"
                  className="accent-[#0F766E]"
                  checked={transferMode === 'move'}
                  onChange={() => setTransferMode('move')}
                />{' '}
                Move
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowTransfer(false)}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-[#475467] hover:bg-[#F8FAFC]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!targetCustomer || !targetFolder || busy}
                onClick={() => void transferToCustomer()}
                className="px-4 py-2 bg-[#0F766E] hover:bg-[#115E59] text-white rounded-xl text-xs font-semibold disabled:opacity-50"
              >
                {busy ? 'Working…' : 'Continue'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showMerge && (
        <div className="fixed inset-0 z-[95] bg-slate-900/60 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E4E7EC] p-5 w-full max-w-md space-y-4 shadow-xl max-h-[85vh] overflow-y-auto">
            <div>
              <h3 className="font-bold text-[#0F172A]">Merge PDF Files</h3>
              <p className="text-xs text-[#667085] mt-1">
                Reorder files below. Every PDF&apos;s pages stay in their original sequence.
              </p>
            </div>
            <input
              value={mergeName}
              onChange={(e) => setMergeName(e.target.value)}
              placeholder="Merged PDF file name"
              className="w-full border border-[#D0D5DD] rounded-xl px-3.5 py-2.5 text-sm text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
            />
            <div className="space-y-2">
              {mergeOrder.map((id, index) => {
                const file = data.files.find((item) => item.id === id);
                if (!file) return null;
                return (
                  <div key={id} className="flex items-center gap-2 rounded-xl border border-[#E4E7EC] p-2.5">
                    <span className="w-6 text-center text-xs font-bold text-[#0F766E]">{index + 1}</span>
                    <FileText className="w-4 h-4 text-[#0F766E] shrink-0" />
                    <span className="min-w-0 flex-1 text-xs font-semibold text-[#0F172A] truncate">
                      {file.name}
                    </span>
                    <button
                      type="button"
                      aria-label="Move PDF up"
                      disabled={index === 0 || busy}
                      onClick={() => moveMergeItem(index, -1)}
                      className="p-1.5 rounded-lg border border-[#E4E7EC] disabled:opacity-30"
                    >
                      <ArrowUp className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      aria-label="Move PDF down"
                      disabled={index === mergeOrder.length - 1 || busy}
                      onClick={() => moveMergeItem(index, 1)}
                      className="p-1.5 rounded-lg border border-[#E4E7EC] disabled:opacity-30"
                    >
                      <ArrowDown className="w-4 h-4" />
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setShowMerge(false)}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-[#475467] hover:bg-[#F8FAFC]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy || mergeOrder.length < 2 || !mergeName.trim()}
                onClick={() => void mergeSelectedPdfs()}
                className="px-4 py-2 bg-[#0F766E] hover:bg-[#115E59] text-white rounded-xl text-xs font-semibold disabled:opacity-50"
              >
                {busy ? 'Merging…' : 'Merge & Share'}
              </button>
            </div>
          </div>
        </div>
      )}

      {renameTarget && (
        <RenameModal
          title={renameTarget.kind === 'folder' ? 'Rename folder' : 'Rename document'}
          currentName={renameTarget.name}
          busy={busy}
          onCancel={() => setRenameTarget(null)}
          onSave={handleRenameConfirm}
        />
      )}

      {showScanner && (
        <DocumentScannerModal
          docTitle="Extra Docs"
          onClose={() => setShowScanner(false)}
          onSavePdf={saveScan}
        />
      )}

      {viewer && (
        <DocumentViewerModal
          url={viewer.url}
          mimeType={viewer.mimeType}
          name={viewer.name}
          folderContext={{
            category: 'Extra Docs',
            documentTitle: currentFolder?.name || undefined,
          }}
          playlist={viewer.playlist}
          switching={switchingViewer}
          onSelectPlaylistIndex={(idx) => void handleSwitchViewerPlaylistIndex(idx)}
          onClose={() => setViewer(null)}
        />
      )}

      {editingPdf && (
        <PdfEditorModal
          blob={editingPdf.blob}
          fileName={editingPdf.file.name}
          folderContext={{
            category: 'Extra Docs',
            documentTitle: currentFolder?.name || undefined,
          }}
          onClose={() => setEditingPdf(null)}
          onSave={saveEditedPdf}
        />
      )}
    </div>
  );
};
