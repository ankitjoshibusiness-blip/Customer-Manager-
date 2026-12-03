import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, FileText, LoaderCircle, X } from 'lucide-react';
import { extractDocumentTextWithOcr, type GenericOcrProgress } from '../services/genericOcr';

type Props = { blob: Blob; fileName: string; onClose: () => void };

export const GenericOcrModal: React.FC<Props> = ({ blob, fileName, onClose }) => {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [progress, setProgress] = useState<GenericOcrProgress>({ currentPage: 0, totalPages: 0, phase: 'reading' });
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    setBusy(true);
    setError('');
    setText('');
    extractDocumentTextWithOcr(blob, fileName, (next) => {
      if (active) setProgress(next);
    }).then((result) => {
      if (active) setText(result);
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : 'Could not extract text from this document.');
    }).finally(() => {
      if (active) setBusy(false);
    });
    return () => { active = false; };
  }, [blob, fileName]);

  useEffect(() => {
    const handleBack = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('androidback', handleBack, true);
    return () => window.removeEventListener('androidback', handleBack, true);
  }, [onClose]);

  const copyText = async () => {
    if (!text.trim()) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError('Clipboard access is unavailable. You can still download the TXT file.');
    }
  };

  const downloadText = () => {
    if (!text.trim()) return;
    const safeName = fileName.replace(/\.[^.]+$/, '').replace(/[^a-z0-9-_ ]/gi, '_') || 'document';
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${safeName}_OCR.txt`;
    document.body.appendChild(anchor);
    // Android WebView may begin processing the download asynchronously.
    // Revoking the Blob URL immediately after click can cancel the TXT download.
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  return (
    <div className="fixed inset-0 z-[110] bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5">
      <section className="w-full max-w-2xl max-h-[92vh] bg-white rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        <header className="px-4 py-3 border-b border-[#E4E7EC] flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#F0FDFA] text-[#0F766E] flex items-center justify-center shrink-0"><FileText className="w-5 h-5" /></div>
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-bold text-[#0F172A]">Document OCR</h3>
            <p className="text-[11px] text-[#667085] truncate">{fileName} · English / Hindi / Gujarati</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close OCR" className="p-2 rounded-lg hover:bg-[#F2F4F7] text-[#475467]"><X className="w-5 h-5" /></button>
        </header>
        {busy ? (
          <div className="p-6 flex flex-col items-center gap-3 text-center">
            <LoaderCircle className="w-8 h-8 text-[#0F766E] animate-spin" />
            <p className="text-sm font-semibold text-[#0F172A]">{progress.phase === 'recognizing' ? 'Recognizing text…' : 'Reading document…'}</p>
            {progress.totalPages > 0 && <p className="text-xs text-[#667085]">Page {progress.currentPage} of {progress.totalPages}</p>}
            {progress.totalPages > 0 && <div className="w-full max-w-xs h-2 rounded-full bg-[#E4E7EC] overflow-hidden"><div className="h-full bg-[#0F766E] transition-all" style={{ width: `${Math.round((progress.currentPage / progress.totalPages) * 100)}%` }} /></div>}
            <p className="text-[11px] text-[#98A2B3]">Large documents may take a little longer. Keep this screen open.</p>
          </div>
        ) : (
          <>
            {error && <p className="mx-4 mt-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] p-3 text-xs text-[#B91C1C]">{error}</p>}
            <div className="px-4 py-2 flex items-center justify-between gap-2 border-b border-[#F2F4F7]">
              <p className="text-xs text-[#667085]">{text ? `${text.length.toLocaleString()} characters extracted` : 'No readable text detected'}</p>
              <div className="flex gap-2">
                <button type="button" disabled={!text.trim()} onClick={() => void copyText()} className="px-3 py-2 rounded-lg border border-[#D0D5DD] text-xs font-semibold text-[#344054] disabled:opacity-40 flex items-center gap-1.5">{copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}{copied ? 'Copied' : 'Copy'}</button>
                <button type="button" disabled={!text.trim()} onClick={downloadText} className="px-3 py-2 rounded-lg bg-[#0F766E] text-white text-xs font-semibold disabled:opacity-40 flex items-center gap-1.5"><Download className="w-3.5 h-3.5" />Save TXT</button>
              </div>
            </div>
            <textarea readOnly value={text} placeholder="Extracted document text will appear here…" className="min-h-[260px] flex-1 w-full resize-none p-4 text-sm leading-6 text-[#1D2939] focus:outline-none" />
          </>
        )}
        <footer className="px-4 py-3 border-t border-[#E4E7EC] flex items-center justify-between gap-3">
          <p className="text-[10px] text-[#98A2B3]">OCR results can contain mistakes. Verify important details against the original.</p>
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-[#D0D5DD] text-xs font-semibold text-[#475467]">Close</button>
        </footer>
      </section>
    </div>
  );
};
