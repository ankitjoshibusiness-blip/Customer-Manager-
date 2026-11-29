import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Copy, FileText, Folder, FolderPlus, Move, Trash2, Upload, MoreVertical, Check, X } from 'lucide-react';
import type { Customer, ApplicationDetails, ChecklistBucket, UploadedDocFile } from '../types/customer';
import { resolveMediaUrl, saveMediaBlob } from '../services/db';
import { duplicateMedia, getExtraDocsData, makeExtraDocId, saveExtraDocsData, type ExtraDocItem } from '../services/extraDocs';
import { DocumentScannerModal } from './DocumentScannerModal';
import { DocumentViewerModal } from './MediaViewers';

interface Props { customers: Customer[]; onCustomerUpdate: (customer: Customer) => Promise<void>; }
export const ExtraDocsManager: React.FC<Props> = ({ customers, onCustomerUpdate }) => {
  const [data, setData] = useState(getExtraDocsData);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [selectionMode, setSelectionMode] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [showFolder, setShowFolder] = useState(false);
  const [folderName, setFolderName] = useState('');
  const [showTransfer, setShowTransfer] = useState(false);
  const [targetCustomer, setTargetCustomer] = useState('');
  const [targetFolder, setTargetFolder] = useState('');
  const [transferMode, setTransferMode] = useState<'copy' | 'move'>('copy');
  const [showScanner, setShowScanner] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [viewer, setViewer] = useState<{url:string; mimeType:string; name:string} | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const currentFiles = useMemo(() => data.files.filter(f => f.folderId === folderId), [data.files, folderId]);
  const currentFolder = data.folders.find(f => f.id === folderId);

  useEffect(() => {
    const handleAndroidBack = (event: Event) => {
      if (viewer) {
        event.preventDefault(); event.stopImmediatePropagation(); setViewer(null);
      } else if (showTransfer) {
        event.preventDefault(); event.stopImmediatePropagation(); setShowTransfer(false);
      } else if (showFolder) {
        event.preventDefault(); event.stopImmediatePropagation(); setShowFolder(false);
      } else if (showScanner) {
        return; // Scanner handles its own Android Back event.
      } else if (menuOpen) {
        event.preventDefault(); event.stopImmediatePropagation(); setMenuOpen(false);
      } else if (selectionMode) {
        event.preventDefault(); event.stopImmediatePropagation(); setSelectionMode(false); setSelected([]);
      } else if (folderId) {
        event.preventDefault(); event.stopImmediatePropagation(); setFolderId(currentFolder?.parentId ?? null);
      }
    };
    window.addEventListener('androidback', handleAndroidBack, true);
    return () => window.removeEventListener('androidback', handleAndroidBack, true);
  }, [viewer, showTransfer, showFolder, showScanner, menuOpen, selectionMode, folderId, currentFolder]);


  const commit = (next: typeof data) => { saveExtraDocsData(next); setData(next); setSelected([]); setSelectionMode(false); setMenuOpen(false); };
  const addFiles = async (files: FileList | File[]) => {
    setBusy(true); setError('');
    try {
      const added: ExtraDocItem[] = [];
      for (const file of Array.from(files)) {
        const uri = await saveMediaBlob(file, file.name, file.type || 'application/octet-stream');
        added.push({ id: makeExtraDocId(), folderId, name: file.name, uri, source: 'Imported', createdAt: Date.now() });
      }
      commit({ ...data, files: [...data.files, ...added] });
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not add documents.'); }
    finally { setBusy(false); }
  };
  const saveScan = async (blob: Blob, pages: number) => {
    const name = `Extra Scan ${new Date().toISOString().slice(0,10)} (${pages}p).pdf`;
    const uri = await saveMediaBlob(blob, name, 'application/pdf');
    commit({ ...data, files: [...data.files, { id: makeExtraDocId(), folderId, name, uri, source: 'Google Scanner', createdAt: Date.now() }] });
    setShowScanner(false);
  };
  const createFolder = () => {
    const name = folderName.trim(); if (!name) return;
    commit({ ...data, folders: [...data.folders, { id: makeExtraDocId(), name, parentId: folderId, createdAt: Date.now() }] });
    setFolderName(''); setShowFolder(false);
  };
  const deleteSelected = async () => {
    if (!selected.length) return;
    const remove = new Set(selected);
    commit({ ...data, files: data.files.filter(f => !remove.has(f.id)) });
  };
  const transferToCustomer = async () => {
    const customer = customers.find(c => String(c.id) === targetCustomer);
    if (!customer || !selected.length || !targetFolder) return;
    const parts = targetFolder.split('::');
    const bucketType = parts[0]; const bucketKey = parts[1];
    setBusy(true); setError('');
    try {
      const chosen = data.files.filter(f => selected.includes(f.id));
      const details: ApplicationDetails = (() => { try { return JSON.parse(customer.applicationDetails || '{}'); } catch { return {}; } })();
      const root = details.documentChecklist || {};
      const bucketName = bucketType === 'property' ? 'propertyDocuments' : bucketType === 'other' ? 'otherDocuments' : bucketType;
      const bucket: ChecklistBucket = { ...((root[bucketName] || {}) as ChecklistBucket) };
      const existing = [...((bucket['files_' + bucketKey] || []) as UploadedDocFile[])];
      const transferred: UploadedDocFile[] = [];
      for (const file of chosen) { const uri = transferMode === 'copy' ? await duplicateMedia(file.uri, file.name) : file.uri; transferred.push({ uri, name: file.name, source: 'Extra Docs' }); }
      bucket['files_' + bucketKey] = [...existing, ...transferred]; bucket[bucketKey] = true;
      if (bucketType === 'other' && bucketKey.startsWith('custom_')) { const docName = bucketKey.slice(7); const names = Array.isArray(bucket.customDocuments) ? bucket.customDocuments as string[] : []; bucket.customDocuments = names.includes(docName) ? names : [...names, docName]; }
      await onCustomerUpdate({ ...customer, applicationDetails: JSON.stringify({ ...details, documentChecklist: { ...root, [bucketName]: bucket } }) });
      if (transferMode === 'move') commit({ ...data, files: data.files.filter(f => !selected.includes(f.id)) }); else setSelected([]);
      setShowTransfer(false); setTargetCustomer(''); setTargetFolder('');
    } catch (e) { setError(e instanceof Error ? e.message : 'Transfer failed.'); }
    finally { setBusy(false); }
  };
  const openFile = async (file: ExtraDocItem) => {
    const resolved = await resolveMediaUrl(file.uri);
    if (resolved) setViewer({ url: resolved.url, mimeType: resolved.mimeType, name: file.name });
  };
  const moveIntoFolder = (target: string | null) => {
    const ids = new Set(selected);
    commit({ ...data, files: data.files.map(f => ids.has(f.id) ? { ...f, folderId: target } : f) });
  };
  const copySelected = async () => {
    const copies: ExtraDocItem[] = [];
    for (const file of data.files.filter(f => selected.includes(f.id))) {
      copies.push({ ...file, id: makeExtraDocId(), uri: await duplicateMedia(file.uri, file.name), createdAt: Date.now() });
    }
    commit({ ...data, files: [...data.files, ...copies] });
  };
  const deleteFolder = (id: string) => {
    const childFolderIds = new Set([id]);
    let changed = true;
    while (changed) { changed = false; data.folders.forEach(f => { if (f.parentId && childFolderIds.has(f.parentId) && !childFolderIds.has(f.id)) { childFolderIds.add(f.id); changed = true; } }); }
    commit({ folders: data.folders.filter(f => !childFolderIds.has(f.id)), files: data.files.filter(f => !childFolderIds.has(f.folderId || '')).map(f => f.folderId === id ? { ...f, folderId: null } : f) });
    if (folderId && childFolderIds.has(folderId)) setFolderId(null);
  };

  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-xl font-bold text-[#211936]">Extra Docs</h2><p className="text-xs text-[#77718A]">Scan and organize documents outside customer profiles</p></div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setShowFolder(true)} className="px-3 py-2 rounded-xl bg-white border border-[#E3D9F4] text-xs font-semibold text-[#7042C1] flex items-center gap-1"><FolderPlus className="w-4 h-4"/>New Folder</button>
        <button type="button" onClick={() => fileRef.current?.click()} disabled={busy} className="px-3 py-2 rounded-xl bg-white border border-[#E3D9F4] text-xs font-semibold text-[#7042C1] flex items-center gap-1"><Upload className="w-4 h-4"/>Import</button>
        <button type="button" onClick={() => setShowScanner(true)} disabled={busy} className="px-3 py-2 rounded-xl bg-[#7042C1] text-white text-xs font-semibold flex items-center gap-1"><Camera className="w-4 h-4"/>Scan</button>
        <div className="relative">
          <button type="button" aria-label="Extra Docs menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(v => !v)} className="p-2 rounded-xl border border-[#E3D9F4] bg-white text-[#625A78]"><MoreVertical className="w-5 h-5"/></button>
          {menuOpen && <div className="absolute right-0 top-full mt-2 z-40 w-56 rounded-xl border border-[#E3D9F4] bg-white p-1.5 shadow-xl">
            {!selectionMode ? <button type="button" onClick={() => { setSelectionMode(true); setSelected([]); setMenuOpen(false); }} className="w-full rounded-lg px-3 py-2.5 text-left text-xs font-semibold text-[#403653] flex items-center gap-2 hover:bg-[#F8F4FF]"><Check className="w-4 h-4"/>Select</button> : <>
              <div className="px-3 py-2 text-[11px] font-bold text-[#77718A]">{selected.length} selected</div>
              <button type="button" disabled={!selected.length || busy} onClick={() => { void copySelected(); setMenuOpen(false); }} className="w-full rounded-lg px-3 py-2.5 text-left text-xs flex items-center gap-2 hover:bg-[#F8F4FF] disabled:opacity-40"><Copy className="w-4 h-4"/>Copy</button>
              <label className="block px-3 py-2 text-xs text-[#403653]">Move to folder
                <select aria-label="Move selected documents to folder" disabled={!selected.length} value="" onChange={e => { if (e.target.value === '__root__') moveIntoFolder(null); else if (e.target.value) moveIntoFolder(e.target.value); setMenuOpen(false); }} className="mt-1 w-full rounded-lg border border-[#E3D9F4] bg-white px-2 py-2 text-xs">
                  <option value="">Choose folder…</option><option value="__root__">All Documents</option>{data.folders.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
              </label>
              <button type="button" disabled={!selected.length} onClick={() => { setShowTransfer(true); setMenuOpen(false); }} className="w-full rounded-lg px-3 py-2.5 text-left text-xs flex items-center gap-2 hover:bg-[#F8F4FF] disabled:opacity-40"><Move className="w-4 h-4"/>Copy / Move to Customer</button>
              <button type="button" disabled={!selected.length} onClick={() => { void deleteSelected(); setMenuOpen(false); }} className="w-full rounded-lg px-3 py-2.5 text-left text-xs text-[#B3261E] flex items-center gap-2 hover:bg-[#FFF2F1] disabled:opacity-40"><Trash2 className="w-4 h-4"/>Delete selected</button>
              <div className="my-1 border-t border-[#EEE8F6]"/>
              <button type="button" onClick={() => { setSelectionMode(false); setSelected([]); setMenuOpen(false); }} className="w-full rounded-lg px-3 py-2.5 text-left text-xs flex items-center gap-2 hover:bg-[#F8F4FF]"><X className="w-4 h-4"/>Done</button>
            </>}
          </div>}
        </div>
      </div>
    </div>
    <input ref={fileRef} type="file" multiple accept="application/pdf,image/*" className="hidden" onChange={e => { if (e.target.files?.length) void addFiles(e.target.files); e.target.value=''; }} />
    {error && <p className="text-xs text-[#B3261E] bg-[#FEE4E2] rounded-xl p-3">{error}</p>}
    <div className="bg-white rounded-2xl border border-[#E3D9F4] p-3 flex items-center gap-2 text-xs">
      <button type="button" onClick={() => setFolderId(null)} className={folderId === null ? 'font-bold text-[#7042C1]' : 'text-[#625A78]'}>All Documents</button>
      {currentFolder && <><span className="text-[#AAA]">/</span><span className="font-semibold">{currentFolder.name}</span></>}
      <span className="ml-auto text-[#77718A]">{currentFiles.length} item(s)</span>
    </div>
    <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
      {data.folders.filter(f => f.parentId === folderId).map(folder => <div key={folder.id} className="bg-white rounded-xl border border-[#E3D9F4] p-3 flex items-center gap-2">
        <button type="button" onClick={() => setFolderId(folder.id)} className="flex-1 min-w-0 flex items-center gap-2 text-left"><Folder className="w-5 h-5 text-[#7042C1]"/><span className="text-sm font-semibold truncate">{folder.name}</span></button>
        <button type="button" title="Delete folder" onClick={() => deleteFolder(folder.id)} className="p-1.5 text-[#B3261E]"><Trash2 className="w-4 h-4"/></button>
      </div>)}
      {currentFiles.map(file => <div key={file.id} className={`bg-white rounded-xl border p-3 ${selected.includes(file.id) ? 'border-[#7042C1] bg-[#F8F4FF]' : 'border-[#E3D9F4]'}`}>
        <div className="flex items-center gap-2"><FileText className="w-5 h-5 text-[#7042C1]"/><button type="button" onClick={() => selectionMode ? setSelected(prev => prev.includes(file.id) ? prev.filter(x => x !== file.id) : [...prev, file.id]) : void openFile(file)} className="min-w-0 flex-1 text-left text-xs font-semibold truncate">{file.name}</button>{selectionMode && <input aria-label="Select document" type="checkbox" checked={selected.includes(file.id)} onChange={e => setSelected(prev => e.target.checked ? [...prev,file.id] : prev.filter(x => x!==file.id))}/>}</div>
        <p className="text-[10px] text-[#77718A] mt-1">{file.source}</p>
      </div>)}
    </div>

    {showFolder && <div className="fixed inset-0 z-[90] bg-black/40 flex items-center justify-center p-4"><div className="bg-white rounded-2xl p-5 w-full max-w-sm space-y-3"><h3 className="font-bold">New Folder</h3><input autoFocus value={folderName} onChange={e=>setFolderName(e.target.value)} placeholder="Folder name" className="w-full border rounded-xl p-3 text-sm"/><div className="flex justify-end gap-2"><button type="button" onClick={()=>setShowFolder(false)} className="px-3 py-2 text-xs">Cancel</button><button type="button" onClick={createFolder} className="px-4 py-2 bg-[#7042C1] text-white rounded-xl text-xs">Create</button></div></div></div>}
    {showTransfer && <div className="fixed inset-0 z-[90] bg-black/40 flex items-center justify-center p-4"><div className="bg-white rounded-2xl p-5 w-full max-w-sm space-y-3"><h3 className="font-bold">Transfer to Customer</h3><select value={targetCustomer} onChange={e=>{setTargetCustomer(e.target.value);setTargetFolder("");}} className="w-full border rounded-xl p-3 text-sm"><option value="">Select customer</option>{customers.map(c=><option key={c.id} value={String(c.id)}>{c.name} · {c.mobile}</option>)}</select>
{targetCustomer && <select aria-label="Destination document folder" value={targetFolder} onChange={e=>setTargetFolder(e.target.value)} className="w-full border rounded-xl p-3 text-sm">
<option value="">Choose customer document folder / tile</option>
<optgroup label="Applicant / Identity"><option value="person_0::cat_0_Aadhaar Card">Aadhaar Card</option><option value="person_0::cat_0_PAN Card">PAN Card</option></optgroup>
<optgroup label="Applicant / Banking"><option value="person_0::cat_1_Bank Passbook">Bank Passbook</option><option value="person_0::cat_1_Bank Statement">Bank Statement</option><option value="person_0::cat_1_Cheque">Cheque</option><option value="person_0::cat_1_ITR">ITR</option></optgroup>
<optgroup label="Applicant / Occupation"><option value="person_0::cat_2_Salary Slip">Salary Slip</option><option value="person_0::cat_2_Business Documents">Business Documents</option></optgroup>
<optgroup label="Property Documents"><option value="property::property_Title Deed">Title Deed</option><option value="property::property_Sale Deed">Sale Deed</option><option value="property::property_Gift Deed">Gift Deed</option><option value="property::property_2 Number">2 Number</option><option value="property::property_Tax Receipt">Tax Receipt</option><option value="property::property_Home Plan Permission">Home Plan Permission</option></optgroup>
<option value="other::custom_Extra Documents">Other Documents / Extra Documents</option>
</select>}
<div className="flex gap-4 text-sm"><label><input type="radio" checked={transferMode==='copy'} onChange={()=>setTransferMode('copy')}/> Copy</label><label><input type="radio" checked={transferMode==='move'} onChange={()=>setTransferMode('move')}/> Move</label></div><div className="flex justify-end gap-2"><button type="button" onClick={()=>setShowTransfer(false)} className="px-3 py-2 text-xs">Cancel</button><button type="button" disabled={!targetCustomer || !targetFolder || busy} onClick={()=>void transferToCustomer()} className="px-4 py-2 bg-[#7042C1] text-white rounded-xl text-xs disabled:opacity-50">{busy?'Working…':'Continue'}</button></div></div></div>}
    {showScanner && <DocumentScannerModal docTitle="Extra Docs" onClose={()=>setShowScanner(false)} onSavePdf={saveScan}/>}
    {viewer && <DocumentViewerModal url={viewer.url} mimeType={viewer.mimeType} name={viewer.name} onClose={()=>setViewer(null)}/>}
  </div>;
};
