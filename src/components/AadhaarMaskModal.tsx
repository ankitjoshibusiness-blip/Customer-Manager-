import React, { useEffect, useRef, useState } from 'react';
import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { jsPDF } from 'jspdf';
import { Check, X } from 'lucide-react';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface AadhaarMaskModalProps {
  fileUrl: string;
  fileName: string;
  onClose: () => void;
  onSave: (blob: Blob, fileName: string) => Promise<void>;
}

interface MaskRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const AadhaarMaskModal: React.FC<AadhaarMaskModalProps> = ({
  fileUrl,
  fileName,
  onClose,
  onSave,
}) => {
  const [pages, setPages] = useState<HTMLCanvasElement[]>([]);
  const [masks, setMasks] = useState<Array<MaskRect | null>>([]);
  const [draft, setDraft] = useState<{ page: number; startX: number; startY: number; x: number; y: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const stageRefs = useRef<Array<HTMLDivElement | null>>([]);
  const [zoom, setZoom] = useState(1);
  const pinchStartRef = useRef<{ distance: number; zoom: number } | null>(null);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError('');
      try {
        const response = await fetch(fileUrl);
        if (!response.ok) throw new Error('Could not read the selected Aadhaar file.');
        const blob = await response.blob();
        const buffer = await blob.arrayBuffer();
        const rendered: HTMLCanvasElement[] = [];
        if (blob.type === 'application/pdf' || fileName.toLowerCase().endsWith('.pdf')) {
          const pdf = await getDocument({ data: new Uint8Array(buffer) }).promise;
          for (let pageNo = 1; pageNo <= pdf.numPages; pageNo += 1) {
            const page = await pdf.getPage(pageNo);
            const base = page.getViewport({ scale: 1 });
            const scale = Math.min(1.8, 1400 / base.width);
            const viewport = page.getViewport({ scale });
            const canvas = document.createElement('canvas');
            canvas.width = Math.ceil(viewport.width);
            canvas.height = Math.ceil(viewport.height);
            const context = canvas.getContext('2d');
            if (!context) throw new Error('Could not prepare the Aadhaar page for masking.');
            await page.render({ canvasContext: context, viewport }).promise;
            rendered.push(canvas);
          }
        } else {
          const image = await createImageBitmap(blob);
          const scale = Math.min(1, 1800 / image.width);
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(image.width * scale));
          canvas.height = Math.max(1, Math.round(image.height * scale));
          const context = canvas.getContext('2d');
          if (!context) throw new Error('Could not prepare the Aadhaar image for masking.');
          context.drawImage(image, 0, 0, canvas.width, canvas.height);
          image.close();
          rendered.push(canvas);
        }
        if (!cancelled) {
          setPages(rendered);
          setMasks(rendered.map(() => null));
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Unable to open this Aadhaar file.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [fileUrl, fileName]);

  const getPoint = (event: React.PointerEvent<HTMLDivElement>, page: number) => {
    const image = event.currentTarget.querySelector('img');
    const rect = (image || event.currentTarget).getBoundingClientRect();
    const canvas = pages[page];
    return {
      x: Math.max(0, Math.min(canvas.width, ((event.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width)),
      y: Math.max(0, Math.min(canvas.height, ((event.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height)),
    };
  };

  const saveMaskedCopy = async () => {
    if (pages.length === 0 || masks.some((mask) => !mask || mask.width < 4 || mask.height < 4)) {
      setError('દરેક પેજ પર Aadhaar નંબરના પહેલા 8 અંક ઉપર કાળો પટ્ટો દોરીને પછી Save કરો.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      let output: jsPDF | undefined;
      for (let index = 0; index < pages.length; index += 1) {
        const page = pages[index];
        const mask = masks[index]!;
        const canvas = document.createElement('canvas');
        canvas.width = page.width;
        canvas.height = page.height;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Could not create the masked Aadhaar page.');
        context.drawImage(page, 0, 0);
        context.fillStyle = '#000000';
        context.fillRect(mask.x, mask.y, mask.width, mask.height);
        const orientation = canvas.width > canvas.height ? 'landscape' : 'portrait';
        if (output === undefined) {
          output = new jsPDF({ orientation, unit: 'px', format: [canvas.width, canvas.height], compress: true });
        } else {
          output.addPage([canvas.width, canvas.height], orientation);
        }
        output.addImage(canvas.toDataURL('image/jpeg', 0.94), 'JPEG', 0, 0, canvas.width, canvas.height);
      }
      if (output === undefined) throw new Error('No Aadhaar page was available to save.');
      const safeName = fileName.replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_-]/g, '_') || 'Aadhaar';
      await onSave(output.output('blob'), `${safeName}_Masked.pdf`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the masked Aadhaar copy.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] bg-slate-900/65 backdrop-blur-[1px] flex items-center justify-center p-3">
      <div className="w-full max-w-2xl max-h-[92vh] overflow-hidden rounded-2xl bg-white border border-[#E4E7EC] shadow-2xl flex flex-col">
        <div className="flex items-center justify-between gap-3 px-4 py-3.5 border-b border-[#E4E7EC]">
          <div>
            <h3 className="text-base font-bold text-[#0F172A]">Mask Aadhaar Number</h3>
            <p className="text-[11px] text-[#667085]">દરેક પેજ પર પહેલા 8 અંક ઉપર કાળો પટ્ટો દોરો; છેલ્લા 4 અંક ખુલ્લા રાખો.</p>
          </div>
          <button type="button" onClick={onClose} className="p-2 rounded-lg text-[#667085] hover:bg-[#F2F4F7] hover:text-[#0F172A]" aria-label="Close masking">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-4 overflow-y-auto space-y-4">
          {loading ? <p className="text-sm text-[#667085] text-center py-10">Aadhaar file loading…</p> : null}
          {error && <p className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3 py-2 text-xs text-[#B91C1C]">{error}</p>}
          {!loading && pages.map((page, index) => (
            <div key={index} className="space-y-1.5">
              <p className="text-xs font-semibold text-[#475467]">Page {index + 1} of {pages.length} — Drag over first 8 digits</p>
              <div
                ref={(node) => { stageRefs.current[index] = node; }}
                className="relative mx-auto w-full touch-none select-none border border-[#E4E7EC] rounded-xl overflow-auto bg-[#F8FAFC] overscroll-contain"
                onPointerDown={(event) => {
                  if (saving) return;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  activePointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
                  if (activePointersRef.current.size >= 2) {
                    const points = Array.from(activePointersRef.current.values());
                    const distance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
                    pinchStartRef.current = { distance, zoom };
                    setDraft(null);
                    return;
                  }
                  const point = getPoint(event, index);
                  setDraft({ page: index, startX: point.x, startY: point.y, x: point.x, y: point.y });
                }}
                onPointerMove={(event) => {
                  if (!activePointersRef.current.has(event.pointerId)) return;
                  activePointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
                  if (activePointersRef.current.size >= 2 && pinchStartRef.current) {
                    const points = Array.from(activePointersRef.current.values());
                    const distance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
                    setZoom(Math.min(3, Math.max(1, pinchStartRef.current.zoom * distance / Math.max(1, pinchStartRef.current.distance))));
                    return;
                  }
                  if (!draft || draft.page !== index) return;
                  const point = getPoint(event, index);
                  setDraft({ ...draft, x: point.x, y: point.y });
                }}
                onPointerUp={(event) => {
                  activePointersRef.current.delete(event.pointerId);
                  if (activePointersRef.current.size < 2) pinchStartRef.current = null;
                  if (!draft || draft.page !== index) return;
                  const x = Math.min(draft.startX, draft.x);
                  const y = Math.min(draft.startY, draft.y);
                  const width = Math.abs(draft.x - draft.startX);
                  const height = Math.abs(draft.y - draft.startY);
                  if (width >= 4 && height >= 4) setMasks((previous) => previous.map((item, i) => i === index ? { x, y, width, height } : item));
                  setDraft(null);
                }}
                onPointerCancel={(event) => {
                  activePointersRef.current.delete(event.pointerId);
                  pinchStartRef.current = null;
                  setDraft(null);
                }}
              >
                <div style={{ width: `${zoom * 100}%`, position: 'relative' }}>
                <img src={page.toDataURL('image/jpeg', 0.9)} alt={`Aadhaar page ${index + 1}`} className="block w-full h-auto pointer-events-none" />
                {masks[index] && (
                  <div className="absolute bg-black pointer-events-none" style={{
                    left: `${(masks[index]!.x / page.width) * 100}%`,
                    top: `${(masks[index]!.y / page.height) * 100}%`,
                    width: `${(masks[index]!.width / page.width) * 100}%`,
                    height: `${(masks[index]!.height / page.height) * 100}%`,
                  }} />
                )}
                {draft?.page === index && (
                  <div className="absolute border-2 border-[#EF4444] bg-black/80 pointer-events-none" style={{
                    left: `${(Math.min(draft.startX, draft.x) / page.width) * 100}%`,
                    top: `${(Math.min(draft.startY, draft.y) / page.height) * 100}%`,
                    width: `${(Math.abs(draft.x - draft.startX) / page.width) * 100}%`,
                    height: `${(Math.abs(draft.y - draft.startY) / page.height) * 100}%`,
                  }} />
                )}
                </div>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[10px] text-[#667085]">Pinch to zoom · {Math.round(zoom * 100)}%</span>
                <button type="button" onClick={() => setZoom(1)} className="text-[10px] font-semibold text-[#0F766E]">Reset zoom</button>
              </div>
              <button type="button" onClick={() => setMasks((previous) => previous.map((item, i) => i === index ? null : item))} className="text-[11px] font-semibold text-[#0F766E] hover:underline">Clear page mask</button>
            </div>
          ))}
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-[#E4E7EC] p-4">
          <span className="text-[11px] text-[#667085] font-mono-nums">{masks.filter(Boolean).length}/{pages.length} pages masked</span>
          <button type="button" disabled={loading || saving || pages.length === 0} onClick={saveMaskedCopy} className="inline-flex items-center gap-2 rounded-xl bg-[#0F766E] hover:bg-[#115E59] px-4 py-2.5 text-xs font-bold text-white disabled:opacity-50 transition-colors">
            <Check className="w-4 h-4" />{saving ? 'Saving…' : 'Save Masked Copy'}
          </button>
        </div>
      </div>
    </div>
  );
};
