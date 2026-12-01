import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, ArrowDown, ArrowUp, Check, ChevronLeft, ChevronRight, Highlighter, ImagePlus,
  Menu, MoreVertical, Pen, RotateCw, Save, Search, Type, Undo2, Redo2, FilePlus2, Scissors, Layers
} from 'lucide-react';
import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type Tool = 'hand' | 'pen' | 'highlight' | 'text' | 'signature';
type Point = { x: number; y: number };
type Stroke = { page: number; points: Point[]; color: string; width: number; kind: 'pen' | 'highlight' };
type TextMark = { id: string; page: number; x: number; y: number; text: string; size: number; color: string; font: 'Helvetica' | 'TimesRoman' | 'Courier' | 'HelveticaBold' | 'TimesRomanBold' | 'CourierBold'; rotation: number; signature?: boolean };
type ImageMark = { id: string; page: number; x: number; y: number; width: number; height: number; bytes: Uint8Array; type: 'png' | 'jpg'; dataUrl: string; rotation: number };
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
  const [pageOrder, setPageOrder] = useState<number[]>([]);
  const [tool, setTool] = useState<Tool>('hand');
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [texts, setTexts] = useState<TextMark[]>([]);
  const [images, setImages] = useState<ImageMark[]>([]);
  const [selectedObject, setSelectedObject] = useState<{ kind: 'text' | 'image'; id: string } | null>(null);
  const [textFont, setTextFont] = useState<TextMark['font']>('Helvetica');
  const objectDragRef = useRef<{ kind: 'text' | 'image'; id: string; startX: number; startY: number; originX: number; originY: number; originSize?: number; originWidth?: number; originHeight?: number; originRotation?: number; mode: 'move' | 'resize' | 'rotate' } | null>(null);
  const [draftStroke, setDraftStroke] = useState<Point[] | null>(null);
  const [zoom, setZoom] = useState(1);
  const pinchRef = useRef<{ distance: number; zoom: number } | null>(null);
  const [showTextDialog, setShowTextDialog] = useState(false);
  const [textDraft, setTextDraft] = useState('');
  const [textSizeDraft, setTextSizeDraft] = useState(18);
  const [textFontDraft, setTextFontDraft] = useState<TextMark['font']>('Helvetica');
  const textPositionRef = useRef<Point>({ x: .1, y: .1 });
  const [showSignatureDialog, setShowSignatureDialog] = useState(false);
  const signatureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const signatureDrawingRef = useRef(false);
  const signaturePositionRef = useRef<Point>({ x: .1, y: .1 });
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
  const [showExtract, setShowExtract] = useState(false);
  const [showExtractDialog, setShowExtractDialog] = useState(false);
  const [extractPages, setExtractPages] = useState<number[]>([]);
  const [showEditMenu, setShowEditMenu] = useState(false);
  const [showPageMenu, setShowPageMenu] = useState(false);
  const [arrangeMode, setArrangeMode] = useState(false);
  const touchDragPage = useRef<number | null>(null);
  const [dragPage, setDragPage] = useState<number | null>(null);
  const [history, setHistory] = useState<Array<{ strokes: Stroke[]; texts: TextMark[]; images: ImageMark[]; rotation: Record<number, number>; deleted: number[]; order: number[] }>>([]);
  const [redoHistory, setRedoHistory] = useState<typeof history>([]);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pointerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mergeInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    blob.arrayBuffer().then(async (data) => {
      const pdf = await getDocument({ data: new Uint8Array(data.slice(0)) }).promise;
      if (!active) return;
      setBytes(data);
      setPageCount(pdf.numPages);
      setPageOrder(Array.from({ length: pdf.numPages }, (_, index) => index + 1));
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
      const scale = Math.min(3.2, (availableWidth / base.width) * zoom);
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
    setHistory((prev) => [...prev.slice(-39), { strokes, texts, images, rotation, deleted: deletedPages, order: pageOrder }]);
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
    const drag = objectDragRef.current;
    if (drag) {
      const rect = canvasRef.current?.getBoundingClientRect(); if (!rect) return;
      const dx = (event.clientX - drag.startX) / rect.width; const dy = (event.clientY - drag.startY) / rect.height;
      const centerX = rect.left + (drag.originX + (drag.kind === 'image' ? (drag.originWidth || .2) / 2 : .05)) * rect.width;
      const centerY = rect.top + (drag.originY + (drag.kind === 'image' ? (drag.originHeight || .2) / 2 : .025)) * rect.height;
      const angle = (Math.atan2(event.clientY - centerY, event.clientX - centerX) * 180 / Math.PI + 90 + 360) % 360;
      const update = (item: any) => drag.mode === 'rotate' ? { ...item, rotation: angle } : drag.mode === 'resize' ? (drag.kind === 'text' ? { ...item, size: Math.max(7, Math.min(96, (drag.originSize || item.size) + dx * 90)) } : { ...item, width: Math.max(.06, Math.min(.9, (drag.originWidth || item.width) + dx)), height: Math.max(.06, Math.min(.9, (drag.originHeight || item.height) + dy)) }) : { ...item, x: Math.max(0, Math.min(.95, drag.originX + dx)), y: Math.max(0, Math.min(.98, drag.originY + dy)) };
      if (drag.kind === 'text') setTexts(prev => prev.map(t => t.id !== drag.id ? t : update(t)));
      else setImages(prev => prev.map(im => im.id !== drag.id ? im : update(im)));
      return;
    }
    if (pointerRef.current !== event.pointerId || !draftStroke) return;
    setDraftStroke((prev) => prev ? [...prev, localPoint(event)] : [localPoint(event)]);
  };
  const pointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (objectDragRef.current) { objectDragRef.current = null; return; }
    if (pointerRef.current !== event.pointerId) return;
    pointerRef.current = null;
    if (draftStroke && draftStroke.length > 0) {
      pushHistory();
      setStrokes((prev) => [...prev, { page, points: draftStroke, color, width: penWidth, kind: tool as 'pen' | 'highlight' }]);
    }
    setDraftStroke(null);
  };

  const addTextAt = (event: React.PointerEvent<HTMLDivElement>, signature = false) => {
    const p = localPoint(event);
    if (signature) {
      signaturePositionRef.current = p;
      setShowSignatureDialog(true);
      return;
    }
    textPositionRef.current = p;
    setTextDraft('');
    setTextSizeDraft(18);
    setTextFontDraft(textFont);
    setShowTextDialog(true);
  };

  const applyText = () => {
    if (!textDraft.trim()) return;
    pushHistory();
    setTexts(prev => [...prev, { id: `${Date.now()}-${Math.random()}`, page, x: textPositionRef.current.x, y: textPositionRef.current.y, text: textDraft.trim(), size: textSizeDraft, color, font: textFontDraft, rotation: 0 }]);
    setSelectedObject(null);
    setShowTextDialog(false);
    setTool('hand');
  };

  const clearSignature = () => {
    const canvas = signatureCanvasRef.current;
    const context = canvas?.getContext('2d');
    if (canvas && context) context.clearRect(0, 0, canvas.width, canvas.height);
  };

  useEffect(() => { if (showSignatureDialog) clearSignature(); }, [showSignatureDialog]);

  const applySignature = () => {
    const canvas = signatureCanvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    if (!pixels.some((value, index) => index % 4 === 3 && value > 0)) {
      setNotice('Please draw your signature first.');
      return;
    }
    const dataUrl = canvas.toDataURL('image/png');
    const binary = window.atob(dataUrl.split(',')[1]);
    const imageBytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    pushHistory();
    setImages(prev => [...prev, { id: `${Date.now()}-${Math.random()}`, page, x: signaturePositionRef.current.x, y: signaturePositionRef.current.y, width: .38, height: .15, bytes: imageBytes, type: 'png', dataUrl, rotation: 0 }]);
    setShowSignatureDialog(false);
    setTool('hand');
  };

  const undo = () => {
    const previous = history[history.length - 1];
    if (!previous) return;
    setRedoHistory((prev) => [...prev, { strokes, texts, images, rotation, deleted: deletedPages, order: pageOrder }]);
    setStrokes(previous.strokes); setTexts(previous.texts); setImages(previous.images || []); setRotation(previous.rotation); setDeletedPages(previous.deleted); setPageOrder(previous.order || pageOrder);
    setHistory((prev) => prev.slice(0, -1));
  };
  const redo = () => {
    const next = redoHistory[redoHistory.length - 1];
    if (!next) return;
    setHistory((prev) => [...prev, { strokes, texts, images, rotation, deleted: deletedPages, order: pageOrder }]);
    setStrokes(next.strokes); setTexts(next.texts); setImages(next.images || []); setRotation(next.rotation); setDeletedPages(next.deleted); setPageOrder(next.order || pageOrder);
    setRedoHistory((prev) => prev.slice(0, -1));
  };

  const savePdf = async (mode: 'original' | 'new') => {
    if (!bytes || saving) return;
    setSaving(true); setError(''); setNotice('');
    try {
      const sourcePdf = await PDFDocument.load(bytes.slice(0), { updateMetadata: false });
      const pdf = await PDFDocument.create();
      const originalPageNumbers = pageOrder.filter((pageNo) => !deletedPages.includes(pageNo));
      if (!originalPageNumbers.length) throw new Error('PDFમાં ઓછામાં ઓછું એક પેજ રાખવું જરૂરી છે.');
      const copiedPages = await pdf.copyPages(sourcePdf, originalPageNumbers.map((pageNo) => pageNo - 1));
      copiedPages.forEach((copiedPage) => pdf.addPage(copiedPage));
      const fontCache = new Map<string, any>();
      const getFont = async (name: TextMark['font']) => { if (!fontCache.has(name)) fontCache.set(name, await pdf.embedFont(StandardFonts[name])); return fontCache.get(name); };
      const remaining = pdf.getPages();
      for (let index = 0; index < remaining.length; index += 1) {
        const pageNo = originalPageNumbers[index];
        const target = remaining[index];
        const { width, height } = target.getSize();
        for (const mark of images.filter(im => im.page === pageNo)) { const image = mark.type === 'png' ? await pdf.embedPng(mark.bytes) : await pdf.embedJpg(mark.bytes); target.drawImage(image, { x: mark.x * width, y: height - (mark.y + mark.height) * height, width: mark.width * width, height: mark.height * height, rotate: degrees(mark.rotation || 0) }); }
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
        for (const mark of texts.filter((t) => t.page === pageNo)) {
          const c = mark.color.replace('#', '');
          target.drawText(mark.text, {
            x: mark.x * width,
            y: height - mark.y * height,
            size: mark.size * width / canvasWidth,
            font: await getFont(mark.font || 'Helvetica'),
            rotate: degrees(mark.rotation || 0),
            color: rgb(parseInt(c.slice(0, 2), 16) / 255, parseInt(c.slice(2, 4), 16) / 255, parseInt(c.slice(4, 6), 16) / 255),
          });
        }
      }
      // Apply page rotations after annotations; existing page content is preserved.
      for (let index = 0; index < remaining.length; index += 1) {
        const originalPageNo = originalPageNumbers[index];
        const turn = rotation[originalPageNo] || 0;
        if (turn) remaining[index].setRotation(degrees(turn));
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

  const reorderPages = (fromPage: number, toPage: number) => {
    if (fromPage === toPage) return;
    const fromIndex = pageOrder.indexOf(fromPage);
    const toIndex = pageOrder.indexOf(toPage);
    if (fromIndex < 0 || toIndex < 0) return;
    pushHistory();
    setPageOrder((prev) => {
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  };

  const extractSelectedPages = async () => {
    if (!bytes || saving) return;
    const selected = pageOrder.filter((pageNo) => extractPages.includes(pageNo) && !deletedPages.includes(pageNo));
    if (!selected.length) { setError('Extract કરવા માટે ઓછામાં ઓછું એક પેજ પસંદ કરો.'); return; }
    setSaving(true); setError('');
    try {
      const source = await PDFDocument.load(bytes.slice(0), { updateMetadata: false });
      const output = await PDFDocument.create();
      const copied = await output.copyPages(source, selected.map((pageNo) => pageNo - 1));
      copied.forEach((p, index) => {
        const originalNo = selected[index];
        const turn = rotation[originalNo] || 0;
        if (turn) p.setRotation(degrees(turn));
        output.addPage(p);
      });
      const saved = await output.save();
      const outBytes = new Uint8Array(saved.length); outBytes.set(saved);
      const baseName = fileName.replace(/\\.pdf$/i, '');
      await onSave(new Blob([outBytes.buffer], { type: 'application/pdf' }), baseName + '_extracted.pdf', 'new');
      setShowExtract(false); setShowExtractDialog(false); setNotice('પસંદ કરેલા પેજની નવી PDF સેવ થઈ ગઈ.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'પેજ Extract થઈ શક્યા નથી.');
    } finally { setSaving(false); }
  };

  const mergeSelectedFiles = async (files: FileList | null) => {
    if (!files?.length || !bytes || saving) return;
    setSaving(true); setError(''); setNotice('');
    try {
      const output = await PDFDocument.create();
      const current = await PDFDocument.load(bytes.slice(0), { updateMetadata: false });
      const currentPages = await output.copyPages(current, pageOrder.filter(n => !deletedPages.includes(n)).map(n => n - 1));
      currentPages.forEach((p, index) => {
        const originalNo = pageOrder.filter(n => !deletedPages.includes(n))[index];
        const turn = rotation[originalNo] || 0;
        if (turn) p.setRotation(degrees(turn));
        output.addPage(p);
      });
      for (const file of Array.from(files)) {
        if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) continue;
        const input = await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false });
        const pages = await output.copyPages(input, input.getPageIndices());
        pages.forEach(p => output.addPage(p));
      }
      if (output.getPageCount() <= currentPages.length) throw new Error('Merge કરવા માટે બીજી PDF ફાઇલ પસંદ કરો.');
      const saved = await output.save();
      const outBytes = new Uint8Array(saved.length); outBytes.set(saved);
      const baseName = fileName.replace(/\\.pdf$/i, '');
      await onSave(new Blob([outBytes.buffer], { type: 'application/pdf' }), baseName + '_merged.pdf', 'new');
      setNotice('PDF ફાઇલો Merge થઈને નવી PDF સેવ થઈ ગઈ.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'PDF Merge થઈ શક્યું નથી.');
    } finally {
      setSaving(false);
      if (mergeInputRef.current) mergeInputRef.current.value = '';
    }
  };

  const currentOrderIndex = pageOrder.indexOf(page);
  const moveCurrentPage = (direction: -1 | 1) => {
    const targetIndex = currentOrderIndex + direction;
    if (currentOrderIndex < 0 || targetIndex < 0 || targetIndex >= pageOrder.length) return;
    pushHistory();
    setPageOrder((prev) => { const next = [...prev]; [next[currentOrderIndex], next[targetIndex]] = [next[targetIndex], next[currentOrderIndex]]; return next; });
  };

  const deleteCurrentPage = () => {
    if (pageOrder.filter((pageNo) => !deletedPages.includes(pageNo)).length <= 1) { setError('PDFમાં ઓછામાં ઓછું એક પેજ રાખવું જરૂરી છે.'); return; }
    pushHistory(); setDeletedPages((prev) => [...prev, page]);
    const nextPage = pageOrder.slice(currentOrderIndex + 1).find((pageNo) => !deletedPages.includes(pageNo)) ?? [...pageOrder.slice(0, currentOrderIndex)].reverse().find((pageNo) => !deletedPages.includes(pageNo));
    if (nextPage) setPage(nextPage);
  };

  const rotateCurrentPage = () => {
    pushHistory();
    setRotation((prev) => ({ ...prev, [page]: ((prev[page] || 0) + 90) % 360 }));
  };

  const onImageSelected = async (file?: File) => {
    if (!file) return;
    const data = new Uint8Array(await file.arrayBuffer()); const type = file.type === 'image/png' ? 'png' : 'jpg';
    const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(file); });
    pushHistory(); setImages(prev => [...prev, { id: `${Date.now()}-${Math.random()}`, page, x: .12, y: .12, width: .28, height: .22, bytes: data, type, dataUrl, rotation: 0 }]); setNotice('Image added. Tap it to move, resize, edit or delete.');
  };

  const activeStrokes = strokes.filter((s) => s.page === page);
  const activeTexts = texts.filter((t) => t.page === page);
  const activeImages = images.filter((im) => im.page === page);
  const beginObjectDrag = (event: React.PointerEvent<HTMLElement>, kind: 'text' | 'image', id: string, mode: 'move' | 'resize' | 'rotate' = 'move') => {
    event.preventDefault(); event.stopPropagation(); const rect = canvasRef.current?.getBoundingClientRect(); if (!rect) return;
    const item = kind === 'text' ? texts.find(t => t.id === id) : images.find(im => im.id === id); if (!item) return;
    pushHistory(); setSelectedObject({ kind, id });
    event.currentTarget.setPointerCapture(event.pointerId);
    objectDragRef.current = { kind, id, startX: event.clientX, startY: event.clientY, originX: item.x, originY: item.y, originSize: kind === 'text' ? (item as TextMark).size : undefined, originWidth: kind === 'image' ? (item as ImageMark).width : undefined, originHeight: kind === 'image' ? (item as ImageMark).height : undefined, originRotation: item.rotation || 0, mode };
  };
  const editSelected = () => { if (!selectedObject) return; if (selectedObject.kind === 'text') { const item=texts.find(t=>t.id===selectedObject.id); if(!item)return; const value=window.prompt('લખાણમાં ફેરફાર કરો',item.text); if(value===null)return; pushHistory(); setTexts(prev=>prev.map(t=>t.id===item.id?{...t,text:value}:t)); } else { const item=images.find(im=>im.id===selectedObject.id); if(!item)return; const value=window.prompt('Image width percentage (10-90)',String(Math.round(item.width*100))); if(value===null)return; const n=Math.max(10,Math.min(90,Number(value)||25)); pushHistory(); setImages(prev=>prev.map(im=>im.id===item.id?{...im,width:n/100,height:n/100}:im)); } };
  const deleteSelected = () => { if(!selectedObject)return; pushHistory(); if(selectedObject.kind==='text')setTexts(prev=>prev.filter(t=>t.id!==selectedObject.id)); else setImages(prev=>prev.filter(im=>im.id!==selectedObject.id)); setSelectedObject(null); };

  return (
    <div className="fixed inset-0 z-[110] bg-[#101828] text-white flex flex-col">
      <header className="h-14 shrink-0 flex items-center gap-2 px-3 border-b border-white/10 bg-[#0F172A] relative">
        <button onClick={onClose} className="p-2 rounded-lg hover:bg-white/10" aria-label="Close PDF editor"><ArrowLeft size={20}/></button>
        <button onClick={() => { setShowEditMenu(v => !v); setShowPageMenu(false); }} className="p-2 rounded-lg hover:bg-white/10" aria-label="PDF editing tools" title="Editing tools"><Menu size={21}/></button>
        <button onClick={() => { setShowPageMenu(v => !v); setShowEditMenu(false); }} className="p-2 rounded-lg hover:bg-white/10" aria-label="PDF page actions" title="Arrange, merge and extract"><MoreVertical size={21}/></button>
        <div className="min-w-0 flex-1"><p className="text-sm font-semibold truncate">{fileName}</p><p className="text-[10px] text-white/55">PDF Editor · {pageCount} pages</p></div>
        <button onClick={() => void savePdf('new')} disabled={saving || loading} className="px-3 py-2 rounded-lg bg-[#0F766E] text-xs font-bold disabled:opacity-50"><Save size={15} className="inline mr-1"/>Save as New</button>
      </header>
      {showEditMenu && <div className="absolute z-[115] top-14 left-14 w-[min(340px,calc(100vw-5rem))] max-h-[78vh] overflow-y-auto rounded-xl border border-white/15 bg-[#172033] p-3 shadow-2xl">
        <div className="flex items-center justify-between mb-2"><p className="text-xs font-bold text-white/80">PDF EDIT TOOLS</p><button onClick={() => setShowEditMenu(false)} className="text-xs text-white/60 px-2 py-1">Close ✕</button></div>
        <div className="grid grid-cols-2 gap-2">
          {([['hand','Select',null],['pen','Pen',Pen],['highlight','Highlight',Highlighter],['text','Text',Type],['signature','Signature',Check]] as const).map(([id,label,Icon]) => <button key={id} onClick={() => { setTool(id); setShowEditMenu(false); }} className={`px-3 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 ${tool===id?'bg-[#0F766E] text-white':'bg-white/5 text-white/80'}`}>{Icon && <Icon size={15}/ >}{label}</button>)}
          <button onClick={() => { fileInputRef.current?.click(); setShowEditMenu(false); }} className="px-3 py-2 rounded-lg text-xs bg-white/5 flex items-center gap-2"><ImagePlus size={15}/>Add Image</button>
          <button onClick={undo} disabled={!history.length} className="px-3 py-2 rounded-lg text-xs bg-white/5 disabled:opacity-30 flex items-center gap-2"><Undo2 size={15}/>Undo</button>
          <button onClick={redo} disabled={!redoHistory.length} className="px-3 py-2 rounded-lg text-xs bg-white/5 disabled:opacity-30 flex items-center gap-2"><Redo2 size={15}/>Redo</button>
          <button onClick={editSelected} disabled={!selectedObject} className="px-3 py-2 rounded-lg text-xs bg-white/5 disabled:opacity-30 flex items-center gap-2"><Type size={15}/>Edit Selected</button>
          <button onClick={deleteSelected} disabled={!selectedObject} className="px-3 py-2 rounded-lg text-xs bg-red-500/15 text-red-200 disabled:opacity-30">✕ Delete Selected</button>
          <button onClick={() => { setShowSearch(v => !v); setShowEditMenu(false); }} className="px-3 py-2 rounded-lg text-xs bg-white/5 flex items-center gap-2"><Search size={15}/>Search PDF</button>
        </div>
        <div className="mt-3 border-t border-white/10 pt-3">
          <p className="text-[11px] text-white/60 mb-2">Color</p>
          <div className="flex items-center gap-3">{palette.map(c=><button key={c} onClick={()=>setColor(c)} className={`w-7 h-7 rounded-full border-2 ${color===c?'border-white':'border-white/20'}`} style={{background:c}} aria-label={`Color ${c}`}/>)}</div>
          <div className="grid grid-cols-2 gap-3 mt-3">
            <label className="text-[11px] text-white/65">Font
              <select aria-label="Text font" value={textFont} onChange={e=>{const value=e.target.value as TextMark['font'];setTextFont(value);if(selectedObject?.kind==='text'){pushHistory();setTexts(prev=>prev.map(t=>t.id===selectedObject.id?{...t,font:value}:t));}}} className="mt-1 w-full rounded bg-white text-slate-900 px-2 py-2 text-xs"><option value="Helvetica">Sans</option><option value="HelveticaBold">Sans Bold</option><option value="TimesRoman">Serif</option><option value="TimesRomanBold">Serif Bold</option><option value="Courier">Monospace</option><option value="CourierBold">Mono Bold</option></select>
            </label>
            <label className="text-[11px] text-white/65">Pen Width
              <input aria-label="Pen width" type="range" min="1" max="8" step="0.5" value={penWidth} onChange={e=>setPenWidth(Number(e.target.value))} className="mt-3 w-full accent-teal-500"/>
            </label>
          </div>
          <div className="flex items-center gap-3 mt-3">
            <button onClick={()=>setZoom(v=>Math.max(.6,v-.15))} className="px-3 py-2 rounded-lg bg-white/5 text-xs">− Zoom</button>
            <span className="text-xs">{Math.round(zoom*100)}%</span>
            <button onClick={()=>setZoom(v=>Math.min(3.2,v+.15))} className="px-3 py-2 rounded-lg bg-white/5 text-xs">+ Zoom</button>
          </div>
        </div>
      </div>}
      {showPageMenu && <div className="absolute z-[115] top-14 left-24 w-[min(290px,calc(100vw-7rem))] rounded-xl border border-white/15 bg-[#172033] p-3 shadow-2xl">
        <div className="flex items-center justify-between mb-2"><p className="text-xs font-bold text-white/80">PAGE ACTIONS</p><button onClick={()=>setShowPageMenu(false)} className="text-xs text-white/60 px-2 py-1">Close ✕</button></div>
        <button onClick={()=>{setArrangeMode(v=>!v);setShowPageMenu(false);setNotice(arrangeMode?'Page arrangement mode off.':'Page arrangement mode on: drag page number boxes to reorder.');}} className={`w-full text-left px-3 py-2.5 rounded-lg text-xs mb-2 flex items-center gap-2 ${arrangeMode?'bg-teal-700':'bg-white/5'}`}><Layers size={16}/> {arrangeMode?'Finish Arrange Pages':'Arrange Pages (Drag & Drop)'}</button>
        <button onClick={()=>{mergeInputRef.current?.click();setShowPageMenu(false);}} className="w-full text-left px-3 py-2.5 rounded-lg text-xs mb-2 bg-white/5 flex items-center gap-2"><FilePlus2 size={16}/>Merge PDF with another file</button>
        <button onClick={()=>{setExtractPages(pageOrder.filter(n=>!deletedPages.includes(n)));setShowExtract(true);setShowExtractDialog(true);setShowPageMenu(false);}} className="w-full text-left px-3 py-2.5 rounded-lg text-xs mb-2 bg-white/5 flex items-center gap-2"><Scissors size={16}/>Extract Pages</button>
        <div className="grid grid-cols-2 gap-2 mt-2">
          <button onClick={()=>{moveCurrentPage(-1);setShowPageMenu(false);}} disabled={currentOrderIndex<=0} className="px-2 py-2 rounded-lg bg-white/5 text-xs disabled:opacity-30"><ArrowUp size={14} className="inline mr-1"/>Move Up</button>
          <button onClick={()=>{moveCurrentPage(1);setShowPageMenu(false);}} disabled={currentOrderIndex<0||currentOrderIndex>=pageOrder.length-1} className="px-2 py-2 rounded-lg bg-white/5 text-xs disabled:opacity-30"><ArrowDown size={14} className="inline mr-1"/>Move Down</button>
          <button type="button" onClick={()=>{rotateCurrentPage();setShowPageMenu(false);}} aria-label="Rotate current PDF page 90 degrees clockwise" title="Rotate page 90° clockwise" className="min-h-10 px-2 py-2 rounded-lg bg-white/10 hover:bg-teal-700/70 text-white text-xs font-semibold flex items-center justify-center gap-1.5 border border-white/10 active:scale-95 transition-all"><RotateCw size={17} strokeWidth={2.5} className="shrink-0 text-teal-300" aria-hidden="true"/><span>Rotate 90°</span></button>
          <button onClick={()=>{deleteCurrentPage();setShowPageMenu(false);}} className="px-2 py-2 rounded-lg bg-red-500/15 text-red-200 text-xs">Delete Page</button>
        </div>
      </div>}
      {showSearch && <div className="px-3 py-2 bg-[#1E293B]"><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search PDF text (coming in next phase)" className="w-full rounded-lg px-3 py-2 text-sm text-[#0F172A]"/></div>}
      <input ref={fileInputRef} type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e)=>void onImageSelected(e.target.files?.[0])}/>
      <input ref={mergeInputRef} type="file" accept="application/pdf,.pdf" multiple className="hidden" onChange={(e)=>void mergeSelectedFiles(e.target.files)}/>
      <div className="flex gap-1.5 overflow-x-auto px-2 py-2 bg-[#172033] shrink-0">{pageOrder.map((pageNo, index) => <div key={pageNo} className="shrink-0 flex items-stretch gap-0.5">
        <button type="button" data-pdf-page={pageNo} draggable={arrangeMode && !showExtract} onClick={() => setPage(pageNo)} onDragStart={(e) => { if (!arrangeMode || showExtract) { e.preventDefault(); return; } setDragPage(pageNo); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(pageNo)); }} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const from = Number(e.dataTransfer.getData('text/plain')) || dragPage; if (from) reorderPages(from, pageNo); setDragPage(null); }} onDragEnd={() => setDragPage(null)} onTouchStart={() => { if (arrangeMode && !showExtract) touchDragPage.current = pageNo; }} onTouchEnd={(e) => { if (showExtract) return; const from = touchDragPage.current; touchDragPage.current = null; const touch = e.changedTouches[0]; const target = touch ? document.elementFromPoint(touch.clientX, touch.clientY)?.closest('[data-pdf-page]') as HTMLElement | null : null; const to = Number(target?.dataset.pdfPage); if (from && to) reorderPages(from, to); }} className={`min-w-12 min-h-11 px-3 py-2 rounded-l-lg text-xs font-semibold border ${page === pageNo ? 'border-teal-300 bg-teal-700/60' : 'border-white/15 bg-white/10'} ${dragPage === pageNo ? 'opacity-40' : ''}`} title={showExtract ? 'Tap page number to preview' : arrangeMode ? 'Drag to reorder pages' : 'Tap to view page'}>{index + 1}{deletedPages.includes(pageNo) ? ' ×' : ''}</button>
        {showExtract && <button type="button" onClick={() => { if (deletedPages.includes(pageNo)) return; setExtractPages(prev => prev.includes(pageNo) ? prev.filter(n => n !== pageNo) : [...prev, pageNo]); }} disabled={deletedPages.includes(pageNo)} className={`min-w-11 min-h-11 px-2 rounded-r-lg border text-sm font-bold ${extractPages.includes(pageNo) ? 'border-emerald-300 bg-emerald-600 text-white' : 'border-white/15 bg-white/10 text-white/80'} disabled:opacity-30`} aria-label={extractPages.includes(pageNo) ? `Deselect page ${index + 1}` : `Select page ${index + 1}`} title={extractPages.includes(pageNo) ? 'Deselect page' : 'Select page'}>{extractPages.includes(pageNo) ? '✓' : '+'}</button>}
      </div>)}</div>
      <main className="flex-1 min-h-0 overflow-auto bg-[#374151] p-3 flex justify-center items-start">
        {loading && <p className="text-xs text-white/70">Loading PDF page…</p>}
        {error && <p className="text-xs text-red-200 bg-red-950/50 p-3 rounded-lg">{error}</p>}
        <div className="relative shadow-2xl" style={{display: loading?'none':'block'}}>
          <canvas ref={canvasRef} className="block bg-white"/>
          <div className="absolute inset-0 touch-none" onTouchStart={(e) => { if (e.touches.length === 2) { const dx = e.touches[0].clientX - e.touches[1].clientX; const dy = e.touches[0].clientY - e.touches[1].clientY; pinchRef.current = { distance: Math.hypot(dx, dy), zoom }; } }} onTouchMove={(e) => { if (e.touches.length === 2 && pinchRef.current) { e.preventDefault(); const dx = e.touches[0].clientX - e.touches[1].clientX; const dy = e.touches[0].clientY - e.touches[1].clientY; const distance = Math.hypot(dx, dy); setZoom(Math.max(.6, Math.min(3.2, pinchRef.current.zoom * distance / Math.max(1, pinchRef.current.distance)))); } }} onTouchEnd={(e) => { if (e.touches.length < 2) pinchRef.current = null; }} onPointerDown={(e)=>{ if(tool==='text') addTextAt(e); else if(tool==='signature') addTextAt(e,true); else pointerDown(e); }} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp}>
            <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 1 1" preserveAspectRatio="none">
              {activeStrokes.map((s,i)=>s.kind==='highlight'?<polyline key={i} points={s.points.map(p=>`${p.x},${p.y}`).join(' ')} fill="none" stroke={s.color} strokeOpacity=".28" strokeWidth={Math.max(.018,s.width/100)} strokeLinecap="round"/>:<polyline key={i} points={s.points.map(p=>`${p.x},${p.y}`).join(' ')} fill="none" stroke={s.color} strokeWidth={Math.max(.002,s.width/1000)} strokeLinecap="round" strokeLinejoin="round"/>)}
              {draftStroke && <polyline points={draftStroke.map(p=>`${p.x},${p.y}`).join(' ')} fill="none" stroke={color} strokeWidth=".004" strokeLinecap="round"/>}
            </svg>
            {activeImages.map(im=><div key={im.id} className={`absolute border-2 ${selectedObject?.id===im.id?'border-teal-400':'border-transparent'}`} style={{left:`${im.x*100}%`,top:`${im.y*100}%`,width:`${im.width*100}%`,height:`${im.height*100}%`,transform:`rotate(${im.rotation || 0}deg)`,touchAction:'none'}} onPointerDown={e=>beginObjectDrag(e,'image',im.id)}><img src={im.dataUrl} alt="PDF inserted" className="w-full h-full object-fill pointer-events-none"/><button type="button" aria-label="Resize image" className="absolute -right-2 -bottom-2 w-5 h-5 rounded-full bg-teal-500 border-2 border-white touch-none" onPointerDown={e=>beginObjectDrag(e,'image',im.id,'resize')}/>{selectedObject?.id===im.id && <button type="button" aria-label="Rotate image" title="Drag to rotate" className="absolute left-1/2 -top-5 -translate-x-1/2 w-5 h-5 rounded-full bg-amber-500 border-2 border-white touch-none" onPointerDown={e=>beginObjectDrag(e,'image',im.id,'rotate')}>↻</button>}</div>)}
            {activeTexts.map(t=><div key={t.id} className={`absolute whitespace-pre-wrap max-w-[90%] border-2 ${selectedObject?.id===t.id?'border-teal-400':'border-transparent'}`} style={{left:`${t.x*100}%`,top:`${t.y*100}%`,color:t.color,fontSize:`${t.size}px`,fontFamily:t.signature?'cursive':t.font.startsWith('Times')?'serif':t.font.startsWith('Courier')?'monospace':'sans-serif',transform:`rotate(${t.rotation || 0}deg)`,touchAction:'none'}} onPointerDown={e=>beginObjectDrag(e,'text',t.id)}>{t.text}<button type="button" aria-label="Resize text" className="absolute -right-2 -bottom-2 w-4 h-4 rounded-full bg-teal-500 border-2 border-white touch-none" onPointerDown={e=>beginObjectDrag(e,'text',t.id,'resize')}/>{selectedObject?.id===t.id && <button type="button" aria-label="Rotate text" title="Drag to rotate" className="absolute left-1/2 -top-5 -translate-x-1/2 w-5 h-5 rounded-full bg-amber-500 border-2 border-white touch-none" onPointerDown={e=>beginObjectDrag(e,'text',t.id,'rotate')}>↻</button>}</div>)}
          </div>
        </div>
      </main>
      <footer className="shrink-0 flex items-center justify-between gap-2 px-3 py-3 bg-[#0F172A] border-t border-white/10">
        <button disabled={pageOrder.indexOf(page)<=0} onClick={()=>setPage(pageOrder[Math.max(0,pageOrder.indexOf(page)-1)])} className="px-3 py-2 rounded-lg bg-white/10 text-xs disabled:opacity-30"><ChevronLeft size={16} className="inline"/> Previous</button>
        <span className="text-xs text-white/65">{deletedPages.includes(page)?'Marked for deletion':''}</span>
        <button disabled={pageOrder.indexOf(page)>=pageOrder.length-1} onClick={()=>setPage(pageOrder[Math.min(pageOrder.length-1,pageOrder.indexOf(page)+1)])} className="px-3 py-2 rounded-lg bg-white/10 text-xs disabled:opacity-30">Next <ChevronRight size={16} className="inline"/></button>
        <button onClick={()=>void savePdf('original')} disabled={saving || loading} className="px-3 py-2 rounded-lg bg-[#0F766E] text-xs font-bold disabled:opacity-50"><Check size={15} className="inline mr-1"/>Save Original</button>
      </footer>
      {notice && <div className="absolute bottom-20 left-1/2 -translate-x-1/2 bg-white text-[#0F172A] text-xs rounded-lg px-3 py-2 shadow-xl">{notice}</div>}
      {showExtract && !showExtractDialog && <div className="absolute bottom-20 left-2 right-2 z-[110] rounded-xl bg-[#172033] border border-teal-400/50 p-2 shadow-2xl flex flex-wrap items-center gap-2"><span className="text-xs text-white flex-1">{extractPages.filter(n => !deletedPages.includes(n)).length} પેજ પસંદ</span><button onClick={() => setExtractPages(pageOrder.filter(n => !deletedPages.includes(n)))} className="px-2 py-2 rounded-lg bg-white/10 text-white text-xs">Select all</button><button onClick={() => setExtractPages([])} className="px-2 py-2 rounded-lg bg-white/10 text-white text-xs">Clear</button><button onClick={() => { setShowExtract(false); setExtractPages([]); }} className="px-2 py-2 rounded-lg bg-white/10 text-white text-xs">Exit</button><button disabled={!extractPages.some(n => !deletedPages.includes(n)) || saving} onClick={() => void extractSelectedPages()} className="px-3 py-2 rounded-lg bg-teal-600 text-white text-xs font-bold disabled:opacity-40">Extract & Save PDF</button></div>}
      {showExtractDialog && <div className="absolute inset-0 z-[120] bg-black/65 flex items-center justify-center p-4">
        <section className="w-full max-w-md max-h-[80vh] overflow-auto rounded-2xl bg-white text-slate-900 p-4 shadow-2xl">
          <div className="flex items-center justify-between mb-3"><h2 className="font-bold text-base">Extract PDF Pages</h2><button onClick={() => setShowExtractDialog(false)} className="px-2 py-1 rounded bg-slate-100">✕</button></div>
          <p className="text-xs text-slate-600 mb-3">પેજ નંબર પર Tap કરવાથી Preview થશે. તેની બાજુના + બટન પર એક વાર Tap કરવાથી પેજ Select થશે; લીલા ✓ બટન પર Tap કરવાથી Deselect થશે.</p>
          <div className="flex gap-2 mb-3"><button onClick={() => setExtractPages(pageOrder.filter(n => !deletedPages.includes(n)))} className="text-xs px-3 py-2 rounded-lg bg-slate-100">Select all</button><button onClick={() => setExtractPages([])} className="text-xs px-3 py-2 rounded-lg bg-slate-100">Clear</button></div>
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-sm text-slate-700">હાલનું પેજ: <b>{page}</b><br/>પસંદ કરેલા પેજ: <b>{extractPages.filter(n => !deletedPages.includes(n)).length}</b><br/><span className="text-xs text-slate-500">ઉપરના Page Number બોક્સમાંથી જ પેજ પસંદ કરો.</span></div>
          <div className="flex items-center justify-end mt-4"><button disabled={!extractPages.some(n => !deletedPages.includes(n)) || saving} onClick={() => void extractSelectedPages()} className="px-4 py-2 rounded-lg bg-teal-700 text-white text-sm font-bold disabled:opacity-40">Extract & Save PDF</button></div>
        </section>
      </div>}
      {showTextDialog && <div className="absolute inset-0 z-[125] bg-black/65 backdrop-blur-sm flex items-center justify-center p-4">
        <section className="w-full max-w-md rounded-2xl bg-white text-slate-900 shadow-2xl overflow-hidden">
          <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between"><div><p className="text-base font-bold">Add text</p><p className="text-xs text-slate-500 mt-0.5">Place formatted text on this PDF page</p></div><button type="button" onClick={() => setShowTextDialog(false)} className="w-9 h-9 rounded-xl bg-white border border-slate-200 text-slate-500">✕</button></div>
          <div className="p-5 space-y-4">
            <label className="block text-xs font-semibold text-slate-600">TEXT CONTENT<textarea autoFocus value={textDraft} onChange={e => setTextDraft(e.target.value)} rows={4} placeholder="Type your text here…" className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm text-slate-900 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-100 resize-y"/></label>
            <div className="grid grid-cols-2 gap-3">
              <label className="text-xs font-semibold text-slate-600">FONT STYLE<select value={textFontDraft} onChange={e => setTextFontDraft(e.target.value as TextMark['font'])} className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900"><option value="Helvetica">Sans</option><option value="HelveticaBold">Sans Bold</option><option value="TimesRoman">Serif</option><option value="TimesRomanBold">Serif Bold</option><option value="Courier">Monospace</option><option value="CourierBold">Mono Bold</option></select></label>
              <label className="text-xs font-semibold text-slate-600">FONT SIZE<div className="mt-1.5 flex items-center gap-2"><input type="range" min="8" max="48" value={textSizeDraft} onChange={e => setTextSizeDraft(Number(e.target.value))} className="w-full accent-teal-700"/><span className="w-8 text-right text-sm font-bold text-slate-800">{textSizeDraft}</span></div></label>
            </div>
            <div className="flex items-center justify-between"><span className="text-xs font-semibold text-slate-600">TEXT COLOR</span><div className="flex gap-2">{palette.map(c => <button key={c} type="button" onClick={() => setColor(c)} className={`w-7 h-7 rounded-full border-2 ${color === c ? 'border-teal-600 ring-2 ring-teal-100' : 'border-slate-200'}`} style={{background:c}} aria-label={`Text color ${c}`}/>)}</div></div>
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3"><p className="text-[10px] uppercase tracking-wider text-slate-400 font-bold mb-1">Preview</p><p style={{fontSize:`${Math.min(30,textSizeDraft)}px`,fontFamily:textFontDraft.includes('Times')?'serif':textFontDraft.includes('Courier')?'monospace':'sans-serif',color}} className="whitespace-pre-wrap break-words">{textDraft || 'Your text preview'}</p></div>
          </div>
          <div className="px-5 py-4 bg-slate-50 border-t border-slate-200 flex justify-end gap-2"><button type="button" onClick={() => setShowTextDialog(false)} className="px-4 py-2.5 rounded-xl text-sm font-semibold text-slate-600">Cancel</button><button type="button" disabled={!textDraft.trim()} onClick={applyText} className="px-5 py-2.5 rounded-xl bg-teal-700 text-white text-sm font-bold disabled:opacity-40">Add to PDF</button></div>
        </section>
      </div>}
      {showSignatureDialog && <div className="absolute inset-0 z-[125] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
        <section className="w-full max-w-lg rounded-2xl bg-white text-slate-900 shadow-2xl overflow-hidden">
          <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between"><div><p className="text-base font-bold">Draw signature</p><p className="text-xs text-slate-500 mt-0.5">Use your finger to sign in the box below</p></div><button type="button" onClick={() => setShowSignatureDialog(false)} className="w-9 h-9 rounded-xl bg-white border border-slate-200 text-slate-500">✕</button></div>
          <div className="p-5">
            <div className="rounded-xl border-2 border-dashed border-slate-300 bg-white overflow-hidden"><canvas ref={signatureCanvasRef} width={900} height={300} className="block w-full h-36 touch-none cursor-crosshair" onPointerDown={e => { e.preventDefault(); const c=signatureCanvasRef.current; const r=c?.getBoundingClientRect(); const ctx=c?.getContext('2d'); if(!c||!r||!ctx)return; signatureDrawingRef.current=true; c.setPointerCapture(e.pointerId); ctx.strokeStyle=color; ctx.lineWidth=5; ctx.lineCap='round'; ctx.lineJoin='round'; ctx.beginPath(); ctx.moveTo((e.clientX-r.left)*c.width/r.width,(e.clientY-r.top)*c.height/r.height); }} onPointerMove={e => { if(!signatureDrawingRef.current)return; const c=signatureCanvasRef.current; const r=c?.getBoundingClientRect(); const ctx=c?.getContext('2d'); if(!c||!r||!ctx)return; ctx.lineTo((e.clientX-r.left)*c.width/r.width,(e.clientY-r.top)*c.height/r.height); ctx.stroke(); }} onPointerUp={() => { signatureDrawingRef.current=false; }} onPointerCancel={() => { signatureDrawingRef.current=false; }}/></div>
            <p className="text-[11px] text-slate-500 mt-2">Tip: Sign slowly for a clean result. You can clear and draw again.</p>
          </div>
          <div className="px-5 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between"><button type="button" onClick={clearSignature} className="px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700">Clear</button><div className="flex gap-2"><button type="button" onClick={() => setShowSignatureDialog(false)} className="px-4 py-2.5 rounded-xl text-sm font-semibold text-slate-600">Cancel</button><button type="button" onClick={applySignature} className="px-5 py-2.5 rounded-xl bg-teal-700 text-white text-sm font-bold">Apply signature</button></div></div>
        </section>
      </div>}
      {saving && <div className="absolute inset-0 bg-black/45 flex items-center justify-center"><div className="bg-white text-[#0F172A] rounded-xl px-5 py-4 text-sm font-semibold">Saving PDF…</div></div>}
    </div>
  );
};
