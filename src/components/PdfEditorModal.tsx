import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, Check, ChevronLeft, ChevronRight, Highlighter, ImagePlus, Minus,
  Pen, RotateCw, Save, Search, Type, Undo2, Redo2, ZoomIn
} from 'lucide-react';
import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type Tool = 'hand' | 'pen' | 'highlight' | 'text' | 'signature';
type Point = { x: number; y: number };
type Stroke = { page: number; points: Point[]; color: string; width: number; kind: 'pen' | 'highlight' };
type TextMark = { page: number; x: number; y: number; text: string; size: number; color: string; signature?: boolean };
type Props = {
  blob: Blob;
  fileName: string;
  onClose: () => void;
  onSave: (blob: Blob, fileName: string, mode: 'original' | 'new') => Promise<void>;
};

const palette = ['#111827', '#DC2626', '#2563EB', '#0F766E', '#F59E0B'];

export const PdfEditorModal: React.FC<Props> = ({ blob, fileName, onClose, onSave }) => {
  const [bytes, setBytes] = useState<ArrayBuffer | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [page, setPage] = useState(1);
  const [tool, setTool] = useState<Tool>('hand');
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [texts, setTexts] = useState<TextMark[]>([]);
  const [draftStroke, setDraftStroke] = useState<Point[] | null>(null);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState<Record<number, number>>({});
  const [deletedPages, setDeletedPages] = useState<number[]>([]);
  const [color, setColor] = useState(palette[0]);
  const [penWidth, setPenWidth] = useState(2.5);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const [history, setHistory] = useState<Array<{ strokes: Stroke[]; texts: TextMark[]; rotation: Record<number, number>; deleted: number[] }>>([]);
  const [redoHistory, setRedoHistory] = useState<typeof history>([]);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pointerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [insertImage, setInsertImage] = useState<{ bytes: Uint8Array; type: 'png' | 'jpg' } | null>(null);

  useEffect(() => {
    let active = true;
    blob.arrayBuffer().then(async (data) => {
      const pdf = await getDocument({ data: new Uint8Array(data.slice(0)) }).promise;
      if (!active) return;
      setBytes(data);
      setPageCount(pdf.numPages);
      setLoading(false);
    }).catch((e: unknown) => {
      if (active) { setError(e instanceof Error ? e.message : 'PDF ખોલી શકાયું નથી.'); setLoading(false); }
    });
    return () => { active = false; };
  }, [blob]);

  const renderPage = useCallback(async () => {
    if (!bytes || !canvasRef.current || !pageCount) return;
    try {
      setLoading(true);
      const pdf = await getDocument({ data: new Uint8Array(bytes.slice(0)) }).promise;
      const pdfPage = await pdf.getPage(page);
      const base = pdfPage.getViewport({ scale: 1 });
      const availableWidth = Math.max(260, Math.min(window.innerWidth - 24, 920));
      const scale = Math.min(2.2, (availableWidth / base.width) * zoom);
      const viewport = pdfPage.getViewport({ scale, rotation: rotation[page] || 0 });
      const canvas = canvasRef.current;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Canvas unavailable');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      await pdfPage.render({ canvasContext: context, viewport }).promise;
      setLoading(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Page render failed.');
      setLoading(false);
    }
  }, [bytes, page, pageCount, rotation, zoom]);

  useEffect(() => { void renderPage(); }, [renderPage]);

  const pushHistory = () => {
    setHistory((prev) => [...prev.slice(-39), { strokes, texts, rotation, deleted: deletedPages }]);
    setRedoHistory([]);
  };

  const localPoint = (event: React.PointerEvent<HTMLDivElement>): Point => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height };
  };

  const pointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (tool !== 'pen' && tool !== 'highlight') return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    pointerRef.current = event.pointerId;
    setDraftStroke([localPoint(event)]);
  };
  const pointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (pointerRef.current !== event.pointerId || !draftStroke) return;
    setDraftStroke((prev) => prev ? [...prev, localPoint(event)] : [localPoint(event)]);
  };
  const pointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (pointerRef.current !== event.pointerId) return;
    pointerRef.current = null;
    if (draftStroke && draftStroke.length > 0) {
      pushHistory();
      setStrokes((prev) => [...prev, { page, points: draftStroke, color, width: penWidth, kind: tool as 'pen' | 'highlight' }]);
    }
    setDraftStroke(null);
  };

  const addTextAt = (event: React.PointerEvent<HTMLDivElement>, signature = false) => {
    const value = window.prompt(signature ? 'તમારી સહી લખો' : 'PDF માં ઉમેરવાનું લખાણ');
    if (!value?.trim()) return;
    const p = localPoint(event);
    pushHistory();
    setTexts((prev) => [...prev, { page, x: p.x, y: p.y, text: value.trim(), size: signature ? 24 : 16, color, signature }]);
  };

  const undo = () => {
    const previous = history[history.length - 1];
    if (!previous) return;
    setRedoHistory((prev) => [...prev, { strokes, texts, rotation, deleted: deletedPages }]);
    setStrokes(previous.strokes); setTexts(previous.texts); setRotation(previous.rotation); setDeletedPages(previous.deleted);
    setHistory((prev) => prev.slice(0, -1));
  };
  const redo = () => {
    const next = redoHistory[redoHistory.length - 1];
    if (!next) return;
    setHistory((prev) => [...prev, { strokes, texts, rotation, deleted: deletedPages }]);
    setStrokes(next.strokes); setTexts(next.texts); setRotation(next.rotation); setDeletedPages(next.deleted);
    setRedoHistory((prev) => prev.slice(0, -1));
  };

  const savePdf = async (mode: 'original' | 'new') => {
    if (!bytes || saving) return;
    setSaving(true); setError(''); setNotice('');
    try {
      const pdf = await PDFDocument.load(bytes.slice(0), { updateMetadata: false });
      const font = await pdf.embedFont(StandardFonts.Helvetica);
      const pages = pdf.getPages();
      for (let index = pages.length - 1; index >= 0; index -= 1) {
        if (deletedPages.includes(index + 1)) pdf.removePage(index);
      }
      const remaining = pdf.getPages();
      const originalPageNumbers = Array.from({ length: pageCount }, (_, index) => index + 1)
        .filter((pageNo) => !deletedPages.includes(pageNo));
      for (let index = 0; index < remaining.length; index += 1) {
        const pageNo = originalPageNumbers[index];
        const target = remaining[index];
        const { width, height } = target.getSize();
        const canvas = canvasRef.current;
        const canvasWidth = canvas?.width || 1;
        strokes.filter((s) => s.page === pageNo).forEach((stroke) => {
          for (let i = 1; i < stroke.points.length; i += 1) {
            const a = stroke.points[i - 1]; const b = stroke.points[i];
            const c = stroke.color.replace('#', '');
            const r = parseInt(c.slice(0, 2), 16) / 255;
            const g = parseInt(c.slice(2, 4), 16) / 255;
            const bl = parseInt(c.slice(4, 6), 16) / 255;
            target.drawLine({
              start: { x: a.x * width, y: height - a.y * height },
              end: { x: b.x * width, y: height - b.y * height },
              thickness: stroke.kind === 'highlight' ? Math.max(10, stroke.width * 5) : stroke.width * width / canvasWidth,
              color: rgb(r, g, bl),
              opacity: stroke.kind === 'highlight' ? 0.28 : 1,
            });
          }
        });
        texts.filter((t) => t.page === pageNo).forEach((mark) => {
          const c = mark.color.replace('#', '');
          target.drawText(mark.text, {
            x: mark.x * width,
            y: height - mark.y * height,
            size: mark.size * width / canvasWidth,
            font,
            color: rgb(parseInt(c.slice(0, 2), 16) / 255, parseInt(c.slice(2, 4), 16) / 255, parseInt(c.slice(4, 6), 16) / 255),
          });
        });
      }
      // Apply page rotations after annotations; existing page content is preserved.
      for (let index = 0; index < remaining.length; index += 1) {
        const originalPageNo = originalPageNumbers[index];
        const turn = rotation[originalPageNo] || 0;
        if (turn) remaining[index].setRotation(degrees(turn));
      }
      if (insertImage) {
        const originalPageIndex = originalPageNumbers.indexOf(page);
        const target = remaining[Math.max(0, originalPageIndex)];
        if (target) {
          const image = insertImage.type === 'png' ? await pdf.embedPng(insertImage.bytes) : await pdf.embedJpg(insertImage.bytes);
          const size = image.scale(0.25);
          target.drawImage(image, { x: 24, y: 24, width: Math.min(size.width, target.getWidth() / 2), height: Math.min(size.height, target.getHeight() / 2) });
        }
      }
      const output = await pdf.save();
      const outputBytes = new Uint8Array(output.length);
      outputBytes.set(output);
      const result = new Blob([outputBytes.buffer], { type: 'application/pdf' });
      const cleanName = fileName.toLowerCase().endsWith('.pdf') ? fileName : `${fileName}.pdf`;
      await onSave(result, cleanName, mode);
      setNotice(mode === 'original' ? 'Original PDF updated.' : 'A new PDF copy was saved.');
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'PDF save failed. Original file is unchanged.');
    } finally {
      setSaving(false);
    }
  };

  const deleteCurrentPage = () => {
    if (pageCount - deletedPages.length <= 1) { setError('PDFમાં ઓછામાં ઓછું એક પેજ રાખવું જરૂરી છે.'); return; }
    pushHistory();
    setDeletedPages((prev) => [...prev, page]);
    const next = page >= pageCount ? Math.max(1, page - 1) : page;
    setPage(next);
  };

  const rotateCurrentPage = () => {
    pushHistory();
    setRotation((prev) => ({ ...prev, [page]: ((prev[page] || 0) + 90) % 360 }));
  };

  const onImageSelected = async (file?: File) => {
    if (!file) return;
    const data = new Uint8Array(await file.arrayBuffer());
    const type = file.type === 'image/png' ? 'png' : 'jpg';
    setInsertImage({ bytes: data, type });
    setNotice('Image queued for insertion on the current page.');
  };

  const activeStrokes = strokes.filter((s) => s.page === page);
  const activeTexts = texts.filter((t) => t.page === page);

  return (
    <div className="fixed inset-0 z-[110] bg-[#101828] text-white flex flex-col">
      <header className="h-14 shrink-0 flex items-center gap-2 px-3 border-b border-white/10 bg-[#0F172A]">
        <button onClick={onClose} className="p-2 rounded-lg hover:bg-white/10" aria-label="Close PDF editor"><ArrowLeft size={20}/></button>
        <div className="min-w-0 flex-1"><p className="text-sm font-semibold truncate">{fileName}</p><p className="text-[10px] text-white/55">PDF Editor · {pageCount} pages</p></div>
        <button onClick={undo} disabled={!history.length} className="p-2 rounded-lg hover:bg-white/10 disabled:opacity-30" title="Undo"><Undo2 size={18}/></button>
        <button onClick={redo} disabled={!redoHistory.length} className="p-2 rounded-lg hover:bg-white/10 disabled:opacity-30" title="Redo"><Redo2 size={18}/></button>
        <button onClick={() => setShowSearch((v) => !v)} className="p-2 rounded-lg hover:bg-white/10" title="Search"><Search size={18}/></button>
        <button onClick={() => void savePdf('new')} disabled={saving || loading} className="px-3 py-2 rounded-lg bg-[#0F766E] text-xs font-bold disabled:opacity-50"><Save size={15} className="inline mr-1"/>Save as New</button>
      </header>
      {showSearch && <div className="px-3 py-2 bg-[#1E293B]"><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search PDF text (coming in next phase)" className="w-full rounded-lg px-3 py-2 text-sm text-[#0F172A]"/></div>}
      <div className="flex items-center gap-1.5 px-2 py-2 bg-[#1E293B] overflow-x-auto">
        {([
          ['hand','Select',null],['pen','Pen',Pen],['highlight','Highlight',Highlighter],['text','Text',Type],['signature','Signature',Check]
        ] as const).map(([id,label,Icon]) => <button key={id} onClick={() => setTool(id)} className={`shrink-0 px-3 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 ${tool===id?'bg-[#0F766E] text-white':'bg-white/5 text-white/75'}`}>{Icon && <Icon size={15}/ >}{label}</button>)}
        <button onClick={() => fileInputRef.current?.click()} className="shrink-0 px-3 py-2 rounded-lg text-xs bg-white/5 flex items-center gap-1.5"><ImagePlus size={15}/>Image</button>
        <input ref={fileInputRef} type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e)=>void onImageSelected(e.target.files?.[0])}/>
        <span className="w-px h-6 bg-white/15 mx-1"/>
        <button onClick={rotateCurrentPage} className="p-2 rounded-lg bg-white/5" title="Rotate page"><RotateCw size={17}/></button>
        <button onClick={deleteCurrentPage} className="px-2.5 py-2 rounded-lg bg-red-500/15 text-red-200 text-xs">Delete page</button>
        <button onClick={()=>setZoom((v)=>Math.max(0.6,v-0.15))} className="p-2 rounded-lg bg-white/5"><Minus size={17}/></button>
        <span className="text-xs min-w-10 text-center">{Math.round(zoom*100)}%</span>
        <button onClick={()=>setZoom((v)=>Math.min(2.2,v+0.15))} className="p-2 rounded-lg bg-white/5"><ZoomIn size={17}/></button>
      </div>
      <div className="flex items-center gap-2 px-3 py-1.5 bg-[#0B1220]">
        <span className="text-[11px] text-white/60">Color</span>
        {palette.map((c)=><button key={c} onClick={()=>setColor(c)} className={`w-5 h-5 rounded-full border-2 ${color===c?'border-white':'border-white/20'}`} style={{background:c}} aria-label={`Color ${c}`}/>)}
        <label className="ml-2 flex items-center gap-1 text-[10px] text-white/60">Width
          <input aria-label="Pen width" type="range" min="1" max="8" step="0.5" value={penWidth} onChange={(e) => setPenWidth(Number(e.target.value))} className="w-16 accent-teal-500"/>
        </label>
        <span className="ml-auto text-[11px] text-white/60">Page {page} / {pageCount}</span>
      </div>
      <main className="flex-1 min-h-0 overflow-auto bg-[#374151] p-3 flex justify-center items-start">
        {loading && <p className="text-xs text-white/70">Loading PDF page…</p>}
        {error && <p className="text-xs text-red-200 bg-red-950/50 p-3 rounded-lg">{error}</p>}
        <div className="relative shadow-2xl" style={{display: loading?'none':'block'}}>
          <canvas ref={canvasRef} className="block bg-white"/>
          <div ref={overlayRef} className="absolute inset-0 touch-none" onPointerDown={(e)=>{ if(tool==='text') addTextAt(e); else if(tool==='signature') addTextAt(e,true); else pointerDown(e); }} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp}>
            <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 1 1" preserveAspectRatio="none">
              {activeStrokes.map((s,i)=>s.kind==='highlight'?<polyline key={i} points={s.points.map(p=>`${p.x},${p.y}`).join(' ')} fill="none" stroke={s.color} strokeOpacity=".28" strokeWidth={Math.max(.018,s.width/100)} strokeLinecap="round"/>:<polyline key={i} points={s.points.map(p=>`${p.x},${p.y}`).join(' ')} fill="none" stroke={s.color} strokeWidth={Math.max(.002,s.width/1000)} strokeLinecap="round" strokeLinejoin="round"/>)}
              {draftStroke && <polyline points={draftStroke.map(p=>`${p.x},${p.y}`).join(' ')} fill="none" stroke={color} strokeWidth=".004" strokeLinecap="round"/>}
            </svg>
            {activeTexts.map((t,i)=><span key={i} className="absolute whitespace-pre text-sm pointer-events-none" style={{left:`${t.x*100}%`,top:`${t.y*100}%`,color:t.color,fontSize:`${t.signature?22:15}px`,fontFamily:t.signature?'cursive':'sans-serif'}}>{t.text}</span>)}
          </div>
        </div>
      </main>
      <footer className="shrink-0 flex items-center justify-between gap-2 px-3 py-3 bg-[#0F172A] border-t border-white/10">
        <button disabled={page<=1} onClick={()=>setPage((p)=>Math.max(1,p-1))} className="px-3 py-2 rounded-lg bg-white/10 text-xs disabled:opacity-30"><ChevronLeft size={16} className="inline"/> Previous</button>
        <span className="text-xs text-white/65">{deletedPages.includes(page)?'Marked for deletion':''}</span>
        <button disabled={page>=pageCount} onClick={()=>setPage((p)=>Math.min(pageCount,p+1))} className="px-3 py-2 rounded-lg bg-white/10 text-xs disabled:opacity-30">Next <ChevronRight size={16} className="inline"/></button>
        <button onClick={()=>void savePdf('original')} disabled={saving || loading} className="px-3 py-2 rounded-lg bg-[#0F766E] text-xs font-bold disabled:opacity-50"><Check size={15} className="inline mr-1"/>Save Original</button>
      </footer>
      {notice && <div className="absolute bottom-20 left-1/2 -translate-x-1/2 bg-white text-[#0F172A] text-xs rounded-lg px-3 py-2 shadow-xl">{notice}</div>}
      {saving && <div className="absolute inset-0 bg-black/45 flex items-center justify-center"><div className="bg-white text-[#0F172A] rounded-xl px-5 py-4 text-sm font-semibold">Saving PDF…</div></div>}
    </div>
  );
};
