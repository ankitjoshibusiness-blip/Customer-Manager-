import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  FilePlus2,
  Highlighter,
  ImagePlus,
  Layers,
  Menu,
  MoreVertical,
  Pen,
  Redo2,
  RotateCw,
  Save,
  Scissors,
  Search,
  Trash2,
  Type,
  Undo2,
  X,
} from 'lucide-react';
import { GlobalWorkerOptions, getDocument, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import {
  BASE_PDF_EDIT_WIDTH,
  buildEditedPdfFileName,
  computePdfPageRotation,
  cssToPdfRotationDegrees,
  isPdfFile,
  needsUnicodeRasterization,
  stripPdfExtension,
} from '../utils/pdfEditorHelpers';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type Tool = 'hand' | 'pen' | 'highlight' | 'text' | 'signature';
type Point = { x: number; y: number };
type Stroke = {
  page: number;
  points: Point[];
  color: string;
  width: number;
  kind: 'pen' | 'highlight';
};
type FontKey =
  | 'Helvetica'
  | 'TimesRoman'
  | 'Courier'
  | 'HelveticaBold'
  | 'TimesRomanBold'
  | 'CourierBold';
type TextMark = {
  id: string;
  page: number;
  x: number;
  y: number;
  text: string;
  size: number;
  color: string;
  font: FontKey;
  rotation: number;
  signature?: boolean;
};
type ImageMark = {
  id: string;
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  bytes: Uint8Array;
  type: 'png' | 'jpg';
  dataUrl: string;
  rotation: number;
};

type EditorSnapshot = {
  strokes: Stroke[];
  texts: TextMark[];
  images: ImageMark[];
  rotation: Record<number, number>;
  deleted: number[];
  order: number[];
};

type SearchMatch = {
  pageNo: number;
  snippet: string;
};

type PageCurlState = {
  direction: 'next' | 'previous';
  progress: number;
  phase: 'dragging' | 'settling';
  targetPage: number;
  pointerId: number;
  startX: number;
  startY: number;
  pointerX: number;
  pointerY: number;
  width: number;
  height: number;
  preview: string | null;
};

type Props = {
  blob: Blob;
  fileName: string;
  onClose: () => void;
  onSave: (blob: Blob, fileName: string, mode: 'original' | 'new') => Promise<void>;
};

const PALETTE = ['#111827', '#DC2626', '#2563EB', '#0F766E', '#F59E0B'];

function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return [Number.isFinite(r) ? r : 0, Number.isFinite(g) ? g : 0, Number.isFinite(b) ? b : 0];
}

function cssFontFamily(font: FontKey, signature?: boolean): string {
  if (signature) return 'cursive';
  if (font.startsWith('Times')) return 'serif';
  if (font.startsWith('Courier')) return 'monospace';
  return 'sans-serif';
}

function isBoldFont(font: FontKey): boolean {
  return font.endsWith('Bold');
}

async function normalizeImageForPdf(
  file: File
): Promise<{ bytes: Uint8Array; type: 'png' | 'jpg'; dataUrl: string; aspectRatio: number }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Could not decode the selected image.'));
      img.src = objectUrl;
    });
    const maxDim = 1800;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const width = Math.max(1, Math.round((img.naturalWidth || 400) * scale));
    const height = Math.max(1, Math.round((img.naturalHeight || 300) * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable for image processing.');
    const keepAlpha = file.type === 'image/png' || file.type === 'image/webp' || file.type === 'image/gif';
    if (!keepAlpha) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
    }
    ctx.drawImage(img, 0, 0, width, height);
    const mime = keepAlpha ? 'image/png' : 'image/jpeg';
    const dataUrl = canvas.toDataURL(mime, keepAlpha ? undefined : 0.92);
    const binary = window.atob(dataUrl.split(',')[1]);
    const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
    return {
      bytes,
      type: keepAlpha ? 'png' : 'jpg',
      dataUrl,
      aspectRatio: width / height,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function renderTextMarkToPng(
  mark: TextMark,
  pdfFontSize: number
): { bytes: Uint8Array; widthPt: number; heightPt: number } {
  const dpr = 3;
  const lines = mark.text.split(/\r?\n/);
  const lineHeight = pdfFontSize * 1.28;
  const weight = isBoldFont(mark.font) ? '700' : '400';
  const family = cssFontFamily(mark.font, mark.signature);
  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d');
  if (!mctx) throw new Error('Canvas unavailable for text export.');
  mctx.font = `${weight} ${pdfFontSize}px ${family}`;
  const maxLineWidth = Math.max(
    12,
    ...lines.map((line) => mctx.measureText(line || ' ').width)
  );
  const pad = Math.ceil(pdfFontSize * 0.25);
  const widthPt = Math.ceil(maxLineWidth + pad * 2);
  const heightPt = Math.ceil(lines.length * lineHeight + pad * 2);

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, Math.ceil(widthPt * dpr));
  canvas.height = Math.max(2, Math.ceil(heightPt * dpr));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable for text export.');
  ctx.scale(dpr, dpr);
  ctx.font = `${weight} ${pdfFontSize}px ${family}`;
  ctx.fillStyle = mark.color;
  ctx.textBaseline = 'top';
  lines.forEach((line, idx) => {
    ctx.fillText(line, pad, pad + idx * lineHeight);
  });

  const dataUrl = canvas.toDataURL('image/png');
  const binary = window.atob(dataUrl.split(',')[1]);
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  return { bytes, widthPt, heightPt };
}

export const PdfEditorModal: React.FC<Props> = ({ blob, fileName, onClose, onSave }) => {
  const [bytes, setBytes] = useState<ArrayBuffer | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [page, setPage] = useState(1);
  const [pageOrder, setPageOrder] = useState<number[]>([]);
  const [tool, setTool] = useState<Tool>('hand');
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [texts, setTexts] = useState<TextMark[]>([]);
  const [images, setImages] = useState<ImageMark[]>([]);
  const [selectedObject, setSelectedObject] = useState<{ kind: 'text' | 'image'; id: string } | null>(null);
  const [textFont, setTextFont] = useState<FontKey>('Helvetica');
  const objectDragRef = useRef<{
    kind: 'text' | 'image';
    id: string;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    originSize?: number;
    originWidth?: number;
    originHeight?: number;
    originRotation?: number;
    mode: 'move' | 'resize' | 'rotate';
  } | null>(null);
  const [draftStroke, setDraftStroke] = useState<Point[] | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pinchPreviewScale, setPinchPreviewScale] = useState(1);
  const pinchRef = useRef<{ distance: number; startZoom: number; latestZoom: number } | null>(null);
  const [pageCurl, setPageCurl] = useState<PageCurlState | null>(null);
  const pageCurlRef = useRef<PageCurlState | null>(null);
  const pageCurlTimerRef = useRef<number | null>(null);
  const [showTextDialog, setShowTextDialog] = useState(false);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [textDraft, setTextDraft] = useState('');
  const [textSizeDraft, setTextSizeDraft] = useState(18);
  const [textFontDraft, setTextFontDraft] = useState<FontKey>('Helvetica');
  const textPositionRef = useRef<Point>({ x: 0.1, y: 0.1 });
  const [editingImageId, setEditingImageId] = useState<string | null>(null);
  const [imageWidthPctDraft, setImageWidthPctDraft] = useState(28);
  const [showSignatureDialog, setShowSignatureDialog] = useState(false);
  const signatureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const signatureDrawingRef = useRef(false);
  const signaturePositionRef = useRef<Point>({ x: 0.1, y: 0.1 });
  const [rotation, setRotation] = useState<Record<number, number>>({});
  const [deletedPages, setDeletedPages] = useState<number[]>([]);
  const [color, setColor] = useState(PALETTE[0]);
  const [penWidth, setPenWidth] = useState(2.5);
  const [initialLoading, setInitialLoading] = useState(true);
  const [renderingPage, setRenderingPage] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmSaveOriginal, setConfirmSaveOriginal] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const noticeTimerRef = useRef<number | null>(null);
  const [search, setSearch] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchMatches, setSearchMatches] = useState<SearchMatch[]>([]);
  const [searchMatchIdx, setSearchMatchIdx] = useState(0);
  const [showExtract, setShowExtract] = useState(false);
  const [showExtractDialog, setShowExtractDialog] = useState(false);
  const [extractPages, setExtractPages] = useState<number[]>([]);
  const [showEditMenu, setShowEditMenu] = useState(false);
  const [showPageMenu, setShowPageMenu] = useState(false);
  const [arrangeMode, setArrangeMode] = useState(false);
  const touchDragPage = useRef<number | null>(null);
  const [dragPage, setDragPage] = useState<number | null>(null);
  const [history, setHistory] = useState<EditorSnapshot[]>([]);
  const [redoHistory, setRedoHistory] = useState<EditorSnapshot[]>([]);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const pointerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mergeInputRef = useRef<HTMLInputElement | null>(null);

  const flashNotice = useCallback((message: string) => {
    setNotice(message);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice((curr) => (curr === message ? '' : curr));
      noticeTimerRef.current = null;
    }, 3200);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
      if (pageCurlTimerRef.current !== null) window.clearTimeout(pageCurlTimerRef.current);
    };
  }, []);

  // Load the PDF document once per blob and destroy it cleanly on unmount.
  useEffect(() => {
    let active = true;
    let loadedDoc: PDFDocumentProxy | null = null;
    setInitialLoading(true);
    setError('');
    blob
      .arrayBuffer()
      .then(async (data) => {
        const doc = await getDocument({ data: new Uint8Array(data.slice(0)) }).promise;
        if (!active) {
          void doc.destroy();
          return;
        }
        loadedDoc = doc;
        setBytes(data);
        setPdfDoc(doc);
        setPageCount(doc.numPages);
        setPage(1);
        setPageOrder(Array.from({ length: doc.numPages }, (_, index) => index + 1));
        setInitialLoading(false);
      })
      .catch((e: unknown) => {
        if (active) {
          setError(e instanceof Error ? e.message : 'Could not open this PDF file.');
          setInitialLoading(false);
        }
      });
    return () => {
      active = false;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // Ignore cancel error
        }
        renderTaskRef.current = null;
      }
      if (loadedDoc) {
        void loadedDoc.destroy();
      }
    };
  }, [blob]);

  // Android Back closes inner editor dialogs/menus first before closing the editor.
  useEffect(() => {
    const handleAndroidBack = (event: Event) => {
      if (confirmSaveOriginal) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setConfirmSaveOriginal(false);
      } else if (showTextDialog) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setShowTextDialog(false);
      } else if (editingImageId) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setEditingImageId(null);
      } else if (showSignatureDialog) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setShowSignatureDialog(false);
      } else if (showExtractDialog) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setShowExtractDialog(false);
      } else if (showEditMenu || showPageMenu) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setShowEditMenu(false);
        setShowPageMenu(false);
      } else if (showSearch) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setShowSearch(false);
      } else {
        event.preventDefault();
        event.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener('androidback', handleAndroidBack, true);
    return () => window.removeEventListener('androidback', handleAndroidBack, true);
  }, [
    confirmSaveOriginal,
    showTextDialog,
    editingImageId,
    showSignatureDialog,
    showExtractDialog,
    showEditMenu,
    showPageMenu,
    showSearch,
    onClose,
  ]);

  const renderPage = useCallback(async () => {
    if (!pdfDoc || !canvasRef.current || !pageCount) return;
    if (renderTaskRef.current) {
      try {
        renderTaskRef.current.cancel();
      } catch {
        // Ignore cancel errors
      }
      renderTaskRef.current = null;
    }
    try {
      setRenderingPage(true);
      setError('');
      const pdfPage = await pdfDoc.getPage(page);
      const effectiveRotation = computePdfPageRotation(pdfPage.rotate, rotation[page] || 0);
      const base = pdfPage.getViewport({ scale: 1, rotation: effectiveRotation });
      const availableWidth = Math.max(260, Math.min(window.innerWidth - 24, 920));
      const scale = Math.min(3.2, (availableWidth / base.width) * zoom);
      const viewport = pdfPage.getViewport({ scale, rotation: effectiveRotation });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const canvas = canvasRef.current;
      if (!canvas) return;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Canvas unavailable');
      canvas.width = Math.ceil(viewport.width * dpr);
      canvas.height = Math.ceil(viewport.height * dpr);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.fillStyle = '#FFFFFF';
      context.fillRect(0, 0, viewport.width, viewport.height);
      const task = pdfPage.render({ canvasContext: context, viewport });
      renderTaskRef.current = task;
      await task.promise;
      if (renderTaskRef.current === task) {
        renderTaskRef.current = null;
      }
      setRenderingPage(false);
    } catch (e: unknown) {
      const name = (e as { name?: string })?.name;
      if (name === 'RenderingCancelledException') return;
      setError(e instanceof Error ? e.message : 'Page render failed.');
      setRenderingPage(false);
    }
  }, [pdfDoc, page, pageCount, rotation, zoom]);

  useEffect(() => {
    void renderPage();
  }, [renderPage]);

  // Real PDF text search across all active pages.
  const runPdfSearch = useCallback(async () => {
    const query = search.trim().toLowerCase();
    if (!query || !pdfDoc) {
      setSearchMatches([]);
      setSearchMatchIdx(0);
      return;
    }
    setSearching(true);
    try {
      const results: SearchMatch[] = [];
      const activePages = pageOrder.filter((p) => !deletedPages.includes(p));
      for (const pageNo of activePages) {
        const pdfPage = await pdfDoc.getPage(pageNo);
        const content = await pdfPage.getTextContent();
        const fullText = content.items
          .map((item) => ('str' in item ? item.str : ''))
          .join(' ');
        const lower = fullText.toLowerCase();
        let start = 0;
        let idx = lower.indexOf(query, start);
        while (idx !== -1) {
          const snippetStart = Math.max(0, idx - 24);
          const snippetEnd = Math.min(fullText.length, idx + query.length + 32);
          results.push({
            pageNo,
            snippet: fullText.slice(snippetStart, snippetEnd).trim(),
          });
          start = idx + query.length;
          idx = lower.indexOf(query, start);
        }
      }
      setSearchMatches(results);
      setSearchMatchIdx(0);
      if (results.length > 0) {
        setPage(results[0].pageNo);
      } else {
        flashNotice('No text matches found (scanned PDFs may not contain selectable text).');
      }
    } catch {
      flashNotice('Could not search text in this PDF.');
    } finally {
      setSearching(false);
    }
  }, [search, pdfDoc, pageOrder, deletedPages, flashNotice]);

  const jumpSearchMatch = (direction: -1 | 1) => {
    if (searchMatches.length === 0) return;
    const nextIdx = (searchMatchIdx + direction + searchMatches.length) % searchMatches.length;
    setSearchMatchIdx(nextIdx);
    setPage(searchMatches[nextIdx].pageNo);
  };

  const pushHistory = () => {
    setHistory((prev) => [
      ...prev.slice(-39),
      { strokes, texts, images, rotation, deleted: deletedPages, order: pageOrder },
    ]);
    setRedoHistory([]);
  };

  const beginPageCurl = async (event: React.PointerEvent<HTMLDivElement>) => {
    if (!pdfDoc || initialLoading || renderingPage || arrangeMode || showExtract) return false;
    const canvas = canvasRef.current;
    const rect = canvas?.getBoundingClientRect();
    if (!canvas || !rect || rect.width < 1 || rect.height < 1) return false;
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    const activePages = pageOrder.filter((pageNo) => !deletedPages.includes(pageNo));
    const currentIndex = activePages.indexOf(page);
    const direction = x >= 0.68 && y >= 0.72 && currentIndex < activePages.length - 1
      ? 'next'
      : x <= 0.32 && y >= 0.72 && currentIndex > 0
      ? 'previous'
      : null;
    if (!direction) return false;
    const targetPage = activePages[currentIndex + (direction === 'next' ? 1 : -1)];
    const initial: PageCurlState = {
      direction,
      progress: 0,
      phase: 'dragging',
      targetPage,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      pointerX: x,
      pointerY: y,
      width: rect.width,
      height: rect.height,
      preview: null,
    };
    pageCurlRef.current = initial;
    setPageCurl(initial);
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();

    try {
      const target = await pdfDoc.getPage(targetPage);
      const effectiveRotation = computePdfPageRotation(target.rotate, rotation[targetPage] || 0);
      const base = target.getViewport({ scale: 1, rotation: effectiveRotation });
      const availableWidth = Math.max(260, Math.min(window.innerWidth - 24, 920));
      const scale = Math.min(3.2, (availableWidth / base.width) * zoom);
      const viewport = target.getViewport({ scale, rotation: effectiveRotation });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const previewCanvas = document.createElement('canvas');
      previewCanvas.width = Math.ceil(viewport.width * dpr);
      previewCanvas.height = Math.ceil(viewport.height * dpr);
      const context = previewCanvas.getContext('2d');
      if (!context) return true;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.fillStyle = '#FFFFFF';
      context.fillRect(0, 0, viewport.width, viewport.height);
      await target.render({ canvasContext: context, viewport }).promise;
      const preview = previewCanvas.toDataURL('image/jpeg', 0.92);
      const current = pageCurlRef.current;
      if (current && current.pointerId === event.pointerId) {
        const next = { ...current, preview };
        pageCurlRef.current = next;
        setPageCurl(next);
      }
    } catch {
      // The page still changes normally if the preview cannot be rendered.
    }
    return true;
  };

  const finishPageCurl = (commit: boolean) => {
    const current = pageCurlRef.current;
    if (!current) return;
    const shouldFlip = commit && current.progress >= 0.28;
    const next = {
      ...current,
      phase: 'settling' as const,
      progress: shouldFlip ? 1 : 0,
    };
    pageCurlRef.current = next;
    setPageCurl(next);
    if (pageCurlTimerRef.current !== null) window.clearTimeout(pageCurlTimerRef.current);
    pageCurlTimerRef.current = window.setTimeout(() => {
      if (shouldFlip) setPage(current.targetPage);
      pageCurlRef.current = null;
      setPageCurl(null);
      pageCurlTimerRef.current = null;
    }, 300);
  };

  const localPoint = (event: React.PointerEvent<HTMLDivElement>): Point => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return { x: 0, y: 0 };
    return {
      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
    };
  };

  const pointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (pinchRef.current || !event.isPrimary) return;
    if (tool !== 'pen' && tool !== 'highlight') return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    pointerRef.current = event.pointerId;
    setDraftStroke([localPoint(event)]);
  };

  const pointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const curl = pageCurlRef.current;
    if (curl && curl.pointerId === event.pointerId && curl.phase === 'dragging') {
      event.preventDefault();
      const rect = canvasRef.current?.getBoundingClientRect();
      const pointerX = rect ? Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) : curl.pointerX;
      const pointerY = rect ? Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)) : curl.pointerY;
      const distance = curl.direction === 'next' ? curl.startX - event.clientX : event.clientX - curl.startX;
      const verticalLift = Math.max(0, (curl.startY - event.clientY) * 0.22);
      const progress = Math.max(0, Math.min(1, (distance + verticalLift) / Math.max(1, curl.width * 0.72)));
      const next = { ...curl, progress, pointerX, pointerY };
      pageCurlRef.current = next;
      setPageCurl(next);
      return;
    }
    if (pinchRef.current) return;
    const drag = objectDragRef.current;
    if (drag) {
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect || rect.width === 0 || rect.height === 0) return;
      const dx = (event.clientX - drag.startX) / rect.width;
      const dy = (event.clientY - drag.startY) / rect.height;
      const centerX =
        rect.left +
        (drag.originX + (drag.kind === 'image' ? (drag.originWidth || 0.2) / 2 : 0.05)) * rect.width;
      const centerY =
        rect.top +
        (drag.originY + (drag.kind === 'image' ? (drag.originHeight || 0.2) / 2 : 0.025)) * rect.height;
      const angle = ((Math.atan2(event.clientY - centerY, event.clientX - centerX) * 180) / Math.PI + 90 + 360) % 360;
      const updateText = (item: TextMark): TextMark =>
        drag.mode === 'rotate'
          ? { ...item, rotation: Math.round(angle) }
          : drag.mode === 'resize'
          ? { ...item, size: Math.max(8, Math.min(96, Math.round((drag.originSize || item.size) + dx * 90))) }
          : {
              ...item,
              x: Math.max(0, Math.min(0.95, drag.originX + dx)),
              y: Math.max(0, Math.min(0.96, drag.originY + dy)),
            };
      const updateImage = (item: ImageMark): ImageMark =>
        drag.mode === 'rotate'
          ? { ...item, rotation: Math.round(angle) }
          : drag.mode === 'resize'
          ? {
              ...item,
              width: Math.max(0.06, Math.min(0.92, (drag.originWidth || item.width) + dx)),
              height: Math.max(0.06, Math.min(0.92, (drag.originHeight || item.height) + dy)),
            }
          : {
              ...item,
              x: Math.max(0, Math.min(0.95, drag.originX + dx)),
              y: Math.max(0, Math.min(0.95, drag.originY + dy)),
            };
      if (drag.kind === 'text') setTexts((prev) => prev.map((t) => (t.id !== drag.id ? t : updateText(t))));
      else setImages((prev) => prev.map((im) => (im.id !== drag.id ? im : updateImage(im))));
      return;
    }
    if (pointerRef.current !== event.pointerId || !draftStroke) return;
    setDraftStroke((prev) => (prev ? [...prev, localPoint(event)] : [localPoint(event)]));
  };

  const pointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (pageCurlRef.current?.pointerId === event.pointerId) {
      finishPageCurl(true);
      return;
    }
    if (objectDragRef.current) {
      objectDragRef.current = null;
      return;
    }
    if (pointerRef.current !== event.pointerId) return;
    pointerRef.current = null;
    if (draftStroke && draftStroke.length > 0 && !pinchRef.current) {
      pushHistory();
      setStrokes((prev) => [
        ...prev,
        { page, points: draftStroke, color, width: penWidth, kind: tool as 'pen' | 'highlight' },
      ]);
    }
    setDraftStroke(null);
  };

  const addTextAt = (event: React.PointerEvent<HTMLDivElement>, signature = false) => {
    if (pinchRef.current || !event.isPrimary) return;
    const p = localPoint(event);
    if (signature) {
      signaturePositionRef.current = p;
      setShowSignatureDialog(true);
      return;
    }
    textPositionRef.current = p;
    setEditingTextId(null);
    setTextDraft('');
    setTextSizeDraft(18);
    setTextFontDraft(textFont);
    setShowTextDialog(true);
  };

  const applyText = () => {
    if (!textDraft.trim()) return;
    pushHistory();
    if (editingTextId) {
      setTexts((prev) =>
        prev.map((t) =>
          t.id === editingTextId
            ? { ...t, text: textDraft.trim(), size: textSizeDraft, font: textFontDraft, color }
            : t
        )
      );
      setEditingTextId(null);
    } else {
      const id = `${Date.now()}-${Math.random()}`;
      setTexts((prev) => [
        ...prev,
        {
          id,
          page,
          x: textPositionRef.current.x,
          y: textPositionRef.current.y,
          text: textDraft.trim(),
          size: textSizeDraft,
          color,
          font: textFontDraft,
          rotation: 0,
        },
      ]);
      setSelectedObject({ kind: 'text', id });
    }
    setShowTextDialog(false);
    setTool('hand');
  };

  const clearSignature = () => {
    const canvas = signatureCanvasRef.current;
    const context = canvas?.getContext('2d');
    if (canvas && context) context.clearRect(0, 0, canvas.width, canvas.height);
  };

  useEffect(() => {
    if (showSignatureDialog) clearSignature();
  }, [showSignatureDialog]);

  const applySignature = () => {
    const canvas = signatureCanvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    if (!pixels.some((value, index) => index % 4 === 3 && value > 0)) {
      flashNotice('Please draw your signature first.');
      return;
    }
    const dataUrl = canvas.toDataURL('image/png');
    const binary = window.atob(dataUrl.split(',')[1]);
    const imageBytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    pushHistory();
    const id = `${Date.now()}-${Math.random()}`;
    setImages((prev) => [
      ...prev,
      {
        id,
        page,
        x: Math.min(0.6, signaturePositionRef.current.x),
        y: Math.min(0.82, signaturePositionRef.current.y),
        width: 0.36,
        height: 0.14,
        bytes: imageBytes,
        type: 'png',
        dataUrl,
        rotation: 0,
      },
    ]);
    setSelectedObject({ kind: 'image', id });
    setShowSignatureDialog(false);
    setTool('hand');
  };

  const undo = () => {
    const previous = history[history.length - 1];
    if (!previous) return;
    setRedoHistory((prev) => [
      ...prev,
      { strokes, texts, images, rotation, deleted: deletedPages, order: pageOrder },
    ]);
    setStrokes(previous.strokes);
    setTexts(previous.texts);
    setImages(previous.images || []);
    setRotation(previous.rotation);
    setDeletedPages(previous.deleted);
    setPageOrder(previous.order || pageOrder);
    setHistory((prev) => prev.slice(0, -1));
  };

  const redo = () => {
    const next = redoHistory[redoHistory.length - 1];
    if (!next) return;
    setHistory((prev) => [
      ...prev,
      { strokes, texts, images, rotation, deleted: deletedPages, order: pageOrder },
    ]);
    setStrokes(next.strokes);
    setTexts(next.texts);
    setImages(next.images || []);
    setRotation(next.rotation);
    setDeletedPages(next.deleted);
    setPageOrder(next.order || pageOrder);
    setRedoHistory((prev) => prev.slice(0, -1));
  };

  const savePdf = async (mode: 'original' | 'new') => {
    if (!bytes || saving) return;
    setSaving(true);
    setError('');
    try {
      const sourcePdf = await PDFDocument.load(bytes.slice(0), { updateMetadata: false });
      const pdf = await PDFDocument.create();
      const originalPageNumbers = pageOrder.filter((pageNo) => !deletedPages.includes(pageNo));
      if (!originalPageNumbers.length) {
        throw new Error('At least one page must remain in the PDF.');
      }
      const copiedPages = await pdf.copyPages(
        sourcePdf,
        originalPageNumbers.map((pageNo) => pageNo - 1)
      );
      copiedPages.forEach((copiedPage) => pdf.addPage(copiedPage));

      const fontCache = new Map<FontKey, Awaited<ReturnType<PDFDocument['embedFont']>>>();
      const getFont = async (name: FontKey) => {
        const cached = fontCache.get(name);
        if (cached) return cached;
        const embedded = await pdf.embedFont(StandardFonts[name]);
        fontCache.set(name, embedded);
        return embedded;
      };

      const remaining = pdf.getPages();
      for (let index = 0; index < remaining.length; index += 1) {
        const pageNo = originalPageNumbers[index];
        const target = remaining[index];
        const { width, height } = target.getSize();
        const scaleFromEdit = width / BASE_PDF_EDIT_WIDTH;

        // Embedded images & signatures
        for (const mark of images.filter((im) => im.page === pageNo)) {
          const image =
            mark.type === 'png' ? await pdf.embedPng(mark.bytes) : await pdf.embedJpg(mark.bytes);
          target.drawImage(image, {
            x: mark.x * width,
            y: height - (mark.y + mark.height) * height,
            width: mark.width * width,
            height: mark.height * height,
            rotate: degrees(cssToPdfRotationDegrees(mark.rotation || 0)),
          });
        }

        // Pen & highlight strokes (zoom-independent)
        strokes
          .filter((s) => s.page === pageNo)
          .forEach((stroke) => {
            const [r, g, b] = hexToRgbTuple(stroke.color);
            const thickness =
              stroke.kind === 'highlight'
                ? Math.max(10, stroke.width * 5) * scaleFromEdit
                : Math.max(0.8, stroke.width) * scaleFromEdit;
            if (stroke.points.length === 1) {
              const p = stroke.points[0];
              target.drawCircle({
                x: p.x * width,
                y: height - p.y * height,
                size: thickness / 2,
                color: rgb(r, g, b),
                opacity: stroke.kind === 'highlight' ? 0.28 : 1,
              });
              return;
            }
            for (let i = 1; i < stroke.points.length; i += 1) {
              const a = stroke.points[i - 1];
              const bPt = stroke.points[i];
              target.drawLine({
                start: { x: a.x * width, y: height - a.y * height },
                end: { x: bPt.x * width, y: height - bPt.y * height },
                thickness,
                color: rgb(r, g, b),
                opacity: stroke.kind === 'highlight' ? 0.28 : 1,
              });
            }
          });

        // Text annotations (ASCII via vector font, Unicode/Gujarati/Hindi via crisp PNG so WinAnsi never throws)
        for (const mark of texts.filter((t) => t.page === pageNo)) {
          const pdfFontSize = Math.max(6, mark.size * scaleFromEdit);
          const pdfRot = cssToPdfRotationDegrees(mark.rotation || 0);
          if (needsUnicodeRasterization(mark.text)) {
            const raster = renderTextMarkToPng(mark, pdfFontSize);
            const pngImg = await pdf.embedPng(raster.bytes);
            target.drawImage(pngImg, {
              x: mark.x * width,
              y: height - mark.y * height - raster.heightPt,
              width: raster.widthPt,
              height: raster.heightPt,
              rotate: degrees(pdfRot),
            });
          } else {
            const [r, g, b] = hexToRgbTuple(mark.color);
            const font = await getFont(mark.font || 'Helvetica');
            const lines = mark.text.split(/\r?\n/);
            const lineHeight = pdfFontSize * 1.25;
            lines.forEach((line, lineIdx) => {
              target.drawText(line, {
                x: mark.x * width,
                y: height - mark.y * height - pdfFontSize * 0.85 - lineIdx * lineHeight,
                size: pdfFontSize,
                font,
                rotate: degrees(pdfRot),
                color: rgb(r, g, b),
              });
            });
          }
        }
      }

      // Preserve each page's intrinsic rotation when applying user turns
      for (let index = 0; index < remaining.length; index += 1) {
        const originalPageNo = originalPageNumbers[index];
        const turn = rotation[originalPageNo] || 0;
        if (turn) {
          const intrinsic = remaining[index].getRotation().angle;
          remaining[index].setRotation(degrees(computePdfPageRotation(intrinsic, turn)));
        }
      }

      const output = await pdf.save();
      const outputBytes = new Uint8Array(output.length);
      outputBytes.set(output);
      const result = new Blob([outputBytes.buffer], { type: 'application/pdf' });
      const cleanName =
        mode === 'original'
          ? `${stripPdfExtension(fileName)}.pdf`
          : buildEditedPdfFileName(fileName, 'edited');
      await onSave(result, cleanName, mode);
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
    const selected = pageOrder.filter(
      (pageNo) => extractPages.includes(pageNo) && !deletedPages.includes(pageNo)
    );
    if (!selected.length) {
      setError('Select at least one page to extract.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const source = await PDFDocument.load(bytes.slice(0), { updateMetadata: false });
      const output = await PDFDocument.create();
      const copied = await output.copyPages(
        source,
        selected.map((pageNo) => pageNo - 1)
      );
      copied.forEach((p, index) => {
        const originalNo = selected[index];
        const turn = rotation[originalNo] || 0;
        if (turn) {
          p.setRotation(degrees(computePdfPageRotation(p.getRotation().angle, turn)));
        }
        output.addPage(p);
      });
      const saved = await output.save();
      const outBytes = new Uint8Array(saved.length);
      outBytes.set(saved);
      const outName = buildEditedPdfFileName(fileName, 'extracted');
      await onSave(new Blob([outBytes.buffer], { type: 'application/pdf' }), outName, 'new');
      setShowExtract(false);
      setShowExtractDialog(false);
      flashNotice(`Saved extracted pages as ${outName}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not extract the selected pages.');
    } finally {
      setSaving(false);
    }
  };

  const mergeSelectedFiles = async (files: FileList | null) => {
    if (!files?.length || !bytes || saving) return;
    setSaving(true);
    setError('');
    try {
      const output = await PDFDocument.create();
      const current = await PDFDocument.load(bytes.slice(0), { updateMetadata: false });
      const keptPages = pageOrder.filter((n) => !deletedPages.includes(n));
      const currentPages = await output.copyPages(
        current,
        keptPages.map((n) => n - 1)
      );
      currentPages.forEach((p, index) => {
        const originalNo = keptPages[index];
        const turn = rotation[originalNo] || 0;
        if (turn) {
          p.setRotation(degrees(computePdfPageRotation(p.getRotation().angle, turn)));
        }
        output.addPage(p);
      });
      for (const file of Array.from(files)) {
        if (!isPdfFile(file.name, file.type)) continue;
        const input = await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false });
        const pages = await output.copyPages(input, input.getPageIndices());
        pages.forEach((p) => output.addPage(p));
      }
      if (output.getPageCount() <= currentPages.length) {
        throw new Error('Select at least one valid PDF file to merge.');
      }
      const saved = await output.save();
      const outBytes = new Uint8Array(saved.length);
      outBytes.set(saved);
      const outName = buildEditedPdfFileName(fileName, 'merged');
      await onSave(new Blob([outBytes.buffer], { type: 'application/pdf' }), outName, 'new');
      flashNotice(`Saved merged PDF as ${outName}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not merge PDF files.');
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
    setPageOrder((prev) => {
      const next = [...prev];
      [next[currentOrderIndex], next[targetIndex]] = [next[targetIndex], next[currentOrderIndex]];
      return next;
    });
  };

  const deleteCurrentPage = () => {
    if (pageOrder.filter((pageNo) => !deletedPages.includes(pageNo)).length <= 1) {
      setError('At least one page must remain in the PDF.');
      return;
    }
    pushHistory();
    const updatedDeleted = [...deletedPages, page];
    setDeletedPages(updatedDeleted);
    const nextPage =
      pageOrder.slice(currentOrderIndex + 1).find((pageNo) => !updatedDeleted.includes(pageNo)) ??
      [...pageOrder.slice(0, currentOrderIndex)]
        .reverse()
        .find((pageNo) => !updatedDeleted.includes(pageNo));
    if (nextPage) setPage(nextPage);
  };

  const rotateCurrentPage = () => {
    pushHistory();
    setRotation((prev) => ({ ...prev, [page]: ((prev[page] || 0) + 90) % 360 }));
  };

  const onImageSelected = async (file?: File) => {
    if (!file) return;
    try {
      const normalized = await normalizeImageForPdf(file);
      const width = 0.28;
      const height = Math.max(0.08, Math.min(0.55, width / Math.max(0.25, normalized.aspectRatio)));
      pushHistory();
      const id = `${Date.now()}-${Math.random()}`;
      setImages((prev) => [
        ...prev,
        {
          id,
          page,
          x: 0.12,
          y: 0.12,
          width,
          height,
          bytes: normalized.bytes,
          type: normalized.type,
          dataUrl: normalized.dataUrl,
          rotation: 0,
        },
      ]);
      setSelectedObject({ kind: 'image', id });
      flashNotice('Image added. Drag to move, resize, or rotate.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not add this image.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const activeStrokes = strokes.filter((s) => s.page === page);
  const activeTexts = texts.filter((t) => t.page === page);
  const activeImages = images.filter((im) => im.page === page);

  const beginObjectDrag = (
    event: React.PointerEvent<HTMLElement>,
    kind: 'text' | 'image',
    id: string,
    mode: 'move' | 'resize' | 'rotate' = 'move'
  ) => {
    if (pinchRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const item =
      kind === 'text' ? texts.find((t) => t.id === id) : images.find((im) => im.id === id);
    if (!item) return;
    pushHistory();
    setSelectedObject({ kind, id });
    event.currentTarget.setPointerCapture(event.pointerId);
    objectDragRef.current = {
      kind,
      id,
      startX: event.clientX,
      startY: event.clientY,
      originX: item.x,
      originY: item.y,
      originSize: kind === 'text' ? (item as TextMark).size : undefined,
      originWidth: kind === 'image' ? (item as ImageMark).width : undefined,
      originHeight: kind === 'image' ? (item as ImageMark).height : undefined,
      originRotation: item.rotation || 0,
      mode,
    };
  };

  const editSelected = () => {
    if (!selectedObject) return;
    setShowEditMenu(false);
    if (selectedObject.kind === 'text') {
      const item = texts.find((t) => t.id === selectedObject.id);
      if (!item) return;
      setEditingTextId(item.id);
      setTextDraft(item.text);
      setTextSizeDraft(Math.round(item.size));
      setTextFontDraft(item.font);
      setColor(item.color);
      setShowTextDialog(true);
    } else {
      const item = images.find((im) => im.id === selectedObject.id);
      if (!item) return;
      setEditingImageId(item.id);
      setImageWidthPctDraft(Math.round(item.width * 100));
    }
  };

  const applyImageResize = () => {
    if (!editingImageId) return;
    const item = images.find((im) => im.id === editingImageId);
    if (!item) {
      setEditingImageId(null);
      return;
    }
    const clampedPct = Math.max(8, Math.min(92, imageWidthPctDraft));
    const ratio = item.height / Math.max(0.01, item.width);
    const nextWidth = clampedPct / 100;
    const nextHeight = Math.max(0.06, Math.min(0.92, nextWidth * ratio));
    pushHistory();
    setImages((prev) =>
      prev.map((im) =>
        im.id === editingImageId ? { ...im, width: nextWidth, height: nextHeight } : im
      )
    );
    setEditingImageId(null);
  };

  const deleteSelected = () => {
    if (!selectedObject) return;
    pushHistory();
    if (selectedObject.kind === 'text') {
      setTexts((prev) => prev.filter((t) => t.id !== selectedObject.id));
    } else {
      setImages((prev) => prev.filter((im) => im.id !== selectedObject.id));
    }
    setSelectedObject(null);
    setShowEditMenu(false);
  };

  const displayScaleRatio = canvasRef.current
    ? parseFloat(canvasRef.current.style.width || String(BASE_PDF_EDIT_WIDTH)) / BASE_PDF_EDIT_WIDTH
    : 1;

  return (
    <div className="fixed inset-0 z-[110] bg-[#101828] text-white flex flex-col">

      <header className="h-14 shrink-0 flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 border-b border-white/10 bg-[#0F172A] relative">
        <button
          type="button"
          onClick={onClose}
          className="p-2 rounded-lg hover:bg-white/10"
          aria-label="Close PDF editor"
        >
          <ArrowLeft size={20} />
        </button>
        <button
          type="button"
          onClick={() => {
            setShowEditMenu((v) => !v);
            setShowPageMenu(false);
          }}
          className={`p-2 rounded-lg transition-colors ${showEditMenu ? 'bg-white/15' : 'hover:bg-white/10'}`}
          aria-label="PDF editing tools"
          title="Editing tools"
        >
          <Menu size={20} />
        </button>
        <button
          type="button"
          onClick={() => {
            setShowPageMenu((v) => !v);
            setShowEditMenu(false);
          }}
          className={`p-2 rounded-lg transition-colors ${showPageMenu ? 'bg-white/15' : 'hover:bg-white/10'}`}
          aria-label="PDF page actions"
          title="Arrange, merge and extract"
        >
          <MoreVertical size={20} />
        </button>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold truncate">{fileName}</p>
          <p className="text-[10px] text-white/60 tabular-nums truncate">
            PDF Editor · {pageCount} {pageCount === 1 ? 'page' : 'pages'} · {Math.round(zoom * 100)}%
          </p>
        </div>
        <button
          type="button"
          onClick={() => void savePdf('new')}
          disabled={saving || initialLoading}
          className="px-3 py-2 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-xs font-bold disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <Save size={14} className="inline mr-1" />
          Save as New
        </button>
      </header>

      {showEditMenu && (
        <div className="absolute z-[115] top-14 left-3 sm:left-14 w-[min(340px,calc(100vw-1.5rem))] max-h-[78vh] overflow-y-auto rounded-xl border border-white/15 bg-[#172033] p-3 shadow-2xl animate-menu-pop origin-top-left">
          <div className="flex items-center justify-between mb-2">
            <p className="text-xs font-bold text-white/80">PDF Edit Tools</p>
            <button
              type="button"
              onClick={() => setShowEditMenu(false)}
              className="text-xs text-white/60 hover:text-white px-2 py-1"
            >
              Close
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                ['hand', 'Select', null],
                ['pen', 'Pen', Pen],
                ['highlight', 'Highlight', Highlighter],
                ['text', 'Text', Type],
                ['signature', 'Signature', Check],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setTool(id);
                  setShowEditMenu(false);
                }}
                className={`px-3 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 ${
                  tool === id ? 'bg-[#0F766E] text-white' : 'bg-white/5 text-white/80 hover:bg-white/10'
                }`}
              >
                {Icon && <Icon size={15} />}
                {label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                fileInputRef.current?.click();
                setShowEditMenu(false);
              }}
              className="px-3 py-2 rounded-lg text-xs bg-white/5 hover:bg-white/10 flex items-center gap-2"
            >
              <ImagePlus size={15} />
              Add Image
            </button>
            <button
              type="button"
              onClick={undo}
              disabled={!history.length}
              className="px-3 py-2 rounded-lg text-xs bg-white/5 hover:bg-white/10 disabled:opacity-30 flex items-center gap-2"
            >
              <Undo2 size={15} />
              Undo
            </button>
            <button
              type="button"
              onClick={redo}
              disabled={!redoHistory.length}
              className="px-3 py-2 rounded-lg text-xs bg-white/5 hover:bg-white/10 disabled:opacity-30 flex items-center gap-2"
            >
              <Redo2 size={15} />
              Redo
            </button>
            <button
              type="button"
              onClick={editSelected}
              disabled={!selectedObject}
              className="px-3 py-2 rounded-lg text-xs bg-white/5 hover:bg-white/10 disabled:opacity-30 flex items-center gap-2"
            >
              <Type size={15} />
              Edit Selected
            </button>
            <button
              type="button"
              onClick={deleteSelected}
              disabled={!selectedObject}
              className="px-3 py-2 rounded-lg text-xs bg-red-500/15 hover:bg-red-500/25 text-red-200 disabled:opacity-30 flex items-center gap-2"
            >
              <Trash2 size={14} />
              Delete Selected
            </button>
            <button
              type="button"
              onClick={() => {
                setShowSearch((v) => !v);
                setShowEditMenu(false);
              }}
              className="px-3 py-2 rounded-lg text-xs bg-white/5 hover:bg-white/10 flex items-center gap-2"
            >
              <Search size={15} />
              Search PDF
            </button>
          </div>

          <div className="mt-3 border-t border-white/10 pt-3">
            <p className="text-[11px] text-white/60 mb-2">Color</p>
            <div className="flex items-center gap-3">
              {PALETTE.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  className={`w-7 h-7 rounded-full border-2 ${color === c ? 'border-white scale-110' : 'border-white/20'}`}
                  style={{ background: c }}
                  aria-label={`Color ${c}`}
                />
              ))}
            </div>
            <div className="grid grid-cols-2 gap-3 mt-3">
              <label className="text-[11px] text-white/65">
                Font
                <select
                  aria-label="Text font"
                  value={textFont}
                  onChange={(e) => {
                    const value = e.target.value as FontKey;
                    setTextFont(value);
                    if (selectedObject?.kind === 'text') {
                      pushHistory();
                      setTexts((prev) =>
                        prev.map((t) => (t.id === selectedObject.id ? { ...t, font: value } : t))
                      );
                    }
                  }}
                  className="mt-1 w-full rounded bg-white text-slate-900 px-2 py-2 text-xs"
                >
                  <option value="Helvetica">Sans</option>
                  <option value="HelveticaBold">Sans Bold</option>
                  <option value="TimesRoman">Serif</option>
                  <option value="TimesRomanBold">Serif Bold</option>
                  <option value="Courier">Monospace</option>
                  <option value="CourierBold">Mono Bold</option>
                </select>
              </label>
              <label className="text-[11px] text-white/65">
                Pen Width
                <input
                  aria-label="Pen width"
                  type="range"
                  min="1"
                  max="8"
                  step="0.5"
                  value={penWidth}
                  onChange={(e) => setPenWidth(Number(e.target.value))}
                  className="mt-3 w-full accent-teal-500"
                />
              </label>
            </div>
            <div className="flex items-center gap-3 mt-3">
              <button
                type="button"
                onClick={() => setZoom((v) => Math.max(0.6, +(v - 0.15).toFixed(2)))}
                className="px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 text-xs"
              >
                − Zoom
              </button>
              <span className="text-xs tabular-nums">{Math.round(zoom * 100)}%</span>
              <button
                type="button"
                onClick={() => setZoom((v) => Math.min(3.2, +(v + 0.15).toFixed(2)))}
                className="px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 text-xs"
              >
                + Zoom
              </button>
            </div>
          </div>
        </div>
      )}

      {showPageMenu && (
        <div className="absolute z-[115] top-14 left-12 sm:left-24 w-[min(290px,calc(100vw-3.5rem))] rounded-xl border border-white/15 bg-[#172033] p-3 shadow-2xl animate-menu-pop origin-top-left">
          <div className="flex items-center justify-between mb-2">
            <p className="text-xs font-bold text-white/80">Page Actions</p>
            <button
              type="button"
              onClick={() => setShowPageMenu(false)}
              className="text-xs text-white/60 hover:text-white px-2 py-1"
            >
              Close
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              const nextArrange = !arrangeMode;
              setArrangeMode(nextArrange);
              setShowPageMenu(false);
              flashNotice(
                nextArrange
                  ? 'Arrange mode on: drag page number tiles to reorder.'
                  : 'Page arrangement mode off.'
              );
            }}
            className={`w-full text-left px-3 py-2.5 rounded-lg text-xs mb-2 flex items-center gap-2 ${
              arrangeMode ? 'bg-teal-700' : 'bg-white/5 hover:bg-white/10'
            }`}
          >
            <Layers size={16} />
            {arrangeMode ? 'Finish Arrange Pages' : 'Arrange Pages (Drag & Drop)'}
          </button>
          <button
            type="button"
            onClick={() => {
              mergeInputRef.current?.click();
              setShowPageMenu(false);
            }}
            className="w-full text-left px-3 py-2.5 rounded-lg text-xs mb-2 bg-white/5 hover:bg-white/10 flex items-center gap-2"
          >
            <FilePlus2 size={16} />
            Merge PDF with another file
          </button>
          <button
            type="button"
            onClick={() => {
              setExtractPages(pageOrder.filter((n) => !deletedPages.includes(n)));
              setShowExtract(true);
              setShowExtractDialog(true);
              setShowPageMenu(false);
            }}
            className="w-full text-left px-3 py-2.5 rounded-lg text-xs mb-2 bg-white/5 hover:bg-white/10 flex items-center gap-2"
          >
            <Scissors size={16} />
            Extract Pages
          </button>
          <div className="grid grid-cols-2 gap-2 mt-2">
            <button
              type="button"
              onClick={() => {
                moveCurrentPage(-1);
                setShowPageMenu(false);
              }}
              disabled={currentOrderIndex <= 0}
              className="px-2 py-2 rounded-lg bg-white/5 hover:bg-white/10 text-xs disabled:opacity-30"
            >
              <ArrowUp size={14} className="inline mr-1" />
              Move Up
            </button>
            <button
              type="button"
              onClick={() => {
                moveCurrentPage(1);
                setShowPageMenu(false);
              }}
              disabled={currentOrderIndex < 0 || currentOrderIndex >= pageOrder.length - 1}
              className="px-2 py-2 rounded-lg bg-white/5 hover:bg-white/10 text-xs disabled:opacity-30"
            >
              <ArrowDown size={14} className="inline mr-1" />
              Move Down
            </button>
            <button
              type="button"
              onClick={() => {
                rotateCurrentPage();
                setShowPageMenu(false);
              }}
              aria-label="Rotate current PDF page 90 degrees clockwise"
              title="Rotate page 90° clockwise"
              className="min-h-10 px-2 py-2 rounded-lg bg-white/10 hover:bg-teal-700/70 text-white text-xs font-semibold flex items-center justify-center gap-1.5 border border-white/10 active:scale-95 transition-all"
            >
              <RotateCw size={17} strokeWidth={2.5} className="shrink-0 text-teal-300" aria-hidden="true" />
              <span>Rotate 90°</span>
            </button>
            <button
              type="button"
              onClick={() => {
                deleteCurrentPage();
                setShowPageMenu(false);
              }}
              className="px-2 py-2 rounded-lg bg-red-500/15 hover:bg-red-500/25 text-red-200 text-xs"
            >
              Delete Page
            </button>
          </div>
        </div>
      )}

      {showSearch && (
        <div className="px-3 py-2 bg-[#1E293B] border-b border-white/10 space-y-1.5">
          <div className="flex items-center gap-2">
            <div className="flex-1 min-w-0 flex items-center gap-2 bg-white rounded-lg px-2.5">
              <Search size={14} className="text-slate-400 shrink-0" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void runPdfSearch();
                }}
                placeholder="Search text in PDF…"
                className="w-full min-w-0 py-2 text-sm text-[#0F172A] outline-none bg-transparent"
              />
            </div>
            <button
              type="button"
              disabled={searching || !search.trim()}
              onClick={() => void runPdfSearch()}
              className="px-3 py-2 rounded-lg bg-[#0F766E] text-xs font-semibold disabled:opacity-40 shrink-0"
            >
              {searching ? 'Searching…' : 'Find'}
            </button>
            <button
              type="button"
              aria-label="Close search"
              onClick={() => setShowSearch(false)}
              className="p-2 rounded-lg bg-white/10 hover:bg-white/20 shrink-0"
            >
              <X size={14} />
            </button>
          </div>
          {searchMatches.length > 0 && (
            <div className="flex items-center justify-between text-xs pt-0.5">
              <span className="text-white/80 tabular-nums">
                {searchMatchIdx + 1}/{searchMatches.length} (p.{searchMatches[searchMatchIdx]?.pageNo})
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-label="Previous match"
                  onClick={() => jumpSearchMatch(-1)}
                  className="p-1.5 rounded bg-white/10 hover:bg-white/20"
                >
                  <ChevronLeft size={14} />
                </button>
                <button
                  type="button"
                  aria-label="Next match"
                  onClick={() => jumpSearchMatch(1)}
                  className="p-1.5 rounded bg-white/10 hover:bg-white/20"
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => void onImageSelected(e.target.files?.[0])}
      />
      <input
        ref={mergeInputRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        className="hidden"
        onChange={(e) => void mergeSelectedFiles(e.target.files)}
      />

      <div className="flex gap-1.5 overflow-x-auto px-2 py-2 bg-[#172033] shrink-0">
        {pageOrder.map((pageNo, index) => (
          <div key={pageNo} className="shrink-0 flex items-stretch gap-0.5">
            <button
              type="button"
              data-pdf-page={pageNo}
              draggable={arrangeMode && !showExtract}
              onClick={() => setPage(pageNo)}
              onDragStart={(e) => {
                if (!arrangeMode || showExtract) {
                  e.preventDefault();
                  return;
                }
                setDragPage(pageNo);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', String(pageNo));
              }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const from = Number(e.dataTransfer.getData('text/plain')) || dragPage;
                if (from) reorderPages(from, pageNo);
                setDragPage(null);
              }}
              onDragEnd={() => setDragPage(null)}
              onTouchStart={() => {
                if (arrangeMode && !showExtract) touchDragPage.current = pageNo;
              }}
              onTouchEnd={(e) => {
                if (showExtract) return;
                const from = touchDragPage.current;
                touchDragPage.current = null;
                const touch = e.changedTouches[0];
                const target = touch
                  ? (document.elementFromPoint(touch.clientX, touch.clientY)?.closest(
                      '[data-pdf-page]'
                    ) as HTMLElement | null)
                  : null;
                const to = Number(target?.dataset.pdfPage);
                if (from && to) reorderPages(from, to);
              }}
              className={`min-w-12 min-h-11 px-3 py-2 ${
                showExtract ? 'rounded-l-lg' : 'rounded-lg'
              } text-xs font-semibold border tabular-nums ${
                page === pageNo
                  ? 'border-teal-300 bg-teal-700/60'
                  : 'border-white/15 bg-white/10'
              } ${dragPage === pageNo ? 'opacity-40' : ''}`}
              title={
                showExtract
                  ? 'Tap page number to preview'
                  : arrangeMode
                  ? 'Drag to reorder pages'
                  : 'Tap to view page'
              }
            >
              {index + 1}
              {deletedPages.includes(pageNo) ? ' ×' : ''}
            </button>
            {showExtract && (
              <button
                type="button"
                onClick={() => {
                  if (deletedPages.includes(pageNo)) return;
                  setExtractPages((prev) =>
                    prev.includes(pageNo) ? prev.filter((n) => n !== pageNo) : [...prev, pageNo]
                  );
                }}
                disabled={deletedPages.includes(pageNo)}
                className={`min-w-11 min-h-11 px-2 rounded-r-lg border text-sm font-bold ${
                  extractPages.includes(pageNo)
                    ? 'border-emerald-300 bg-emerald-600 text-white'
                    : 'border-white/15 bg-white/10 text-white/80'
                } disabled:opacity-30`}
                aria-label={
                  extractPages.includes(pageNo)
                    ? `Deselect page ${index + 1}`
                    : `Select page ${index + 1}`
                }
              >
                {extractPages.includes(pageNo) ? '✓' : '+'}
              </button>
            )}
          </div>
        ))}
      </div>

      <main className="flex-1 min-h-0 overflow-auto bg-[#374151] p-3 flex justify-center items-start relative" style={{ perspective: '1200px' }}>
        {initialLoading && <p className="text-xs text-white/70 mt-10">Loading PDF page…</p>}
        {error && (
          <div className="max-w-md text-xs text-red-100 bg-red-950/80 border border-red-400/30 p-3 rounded-xl flex items-center gap-2 mb-2">
            <span className="flex-1">{error}</span>
            <button
              type="button"
              onClick={() => setError('')}
              className="px-2 py-1 rounded bg-white/10 text-[11px]"
            >
              Dismiss
            </button>
          </div>
        )}
        <div
          className="relative shadow-2xl origin-top-left"
          style={{
            display: initialLoading ? 'none' : 'block',
            transform: pinchPreviewScale !== 1 ? `scale(${pinchPreviewScale})` : undefined,
            transformStyle: 'preserve-3d',
          }}
        >
          {pageCurl?.preview && (
            <img
              src={pageCurl.preview}
              alt=""
              aria-hidden="true"
              className="absolute inset-0 block w-full h-full object-fill bg-white"
            />
          )}
          {pageCurl && pageCurl.progress > 0 && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 z-[1]"
              style={{
                [pageCurl.direction === 'next' ? 'right' : 'left']: `${Math.max(0, (1 - pageCurl.progress) * 100 - 1)}%`,
                width: `${Math.max(7, pageCurl.progress * 22)}%`,
                background: pageCurl.direction === 'next'
                  ? 'linear-gradient(90deg, rgba(2,6,23,0), rgba(2,6,23,0.18) 32%, rgba(2,6,23,0.34) 72%, rgba(2,6,23,0.08))'
                  : 'linear-gradient(270deg, rgba(2,6,23,0), rgba(2,6,23,0.18) 32%, rgba(2,6,23,0.34) 72%, rgba(2,6,23,0.08))',
                opacity: Math.min(0.9, pageCurl.progress * 1.25),
                filter: 'blur(9px)',
                transform: `scaleX(${0.72 + pageCurl.progress * 0.5})`,
                transition: pageCurl.phase === 'settling' ? 'all 300ms cubic-bezier(0.2, 0.65, 0.3, 1)' : 'none',
              }}
            />
          )}
          <canvas
            ref={canvasRef}
            className="block bg-white"
            style={pageCurl ? (() => {
              const p = pageCurl.progress;
              const w = pageCurl.width;
              const h = pageCurl.height;
              const lift = (0.5 - pageCurl.pointerY) * h * 0.18;
              const bulge = Math.sin(p * Math.PI) * w * 0.12;
              const topX = pageCurl.direction === 'next'
                ? Math.max(0, w - p * w * 0.76 + lift)
                : Math.min(w, p * w * 0.76 - lift);
              const bottomX = pageCurl.direction === 'next' ? Math.max(0, w - p * w) : Math.min(w, p * w);
              const controlX = (topX + bottomX) / 2 + (pageCurl.direction === 'next' ? bulge : -bulge);
              const controlY = Math.max(0, Math.min(h, pageCurl.pointerY * h));
              const clip = pageCurl.direction === 'next'
                ? `path('M 0 0 L ${topX} 0 Q ${controlX} ${controlY} ${bottomX} ${h} L 0 ${h} Z')`
                : `path('M ${topX} 0 L ${w} 0 L ${w} ${h} L ${bottomX} ${h} Q ${controlX} ${controlY} ${topX} 0 Z')`;
              return {
                clipPath: clip,
                filter: p > 0 ? `drop-shadow(${pageCurl.direction === 'next' ? '-' : ''}${Math.round(4 + p * 13)}px 2px ${Math.round(5 + p * 13)}px rgba(2,6,23,${0.2 + p * 0.3}))` : 'none',
                transition: pageCurl.phase === 'settling' ? 'clip-path 300ms cubic-bezier(0.2, 0.65, 0.3, 1), filter 300ms ease' : 'none',
                backfaceVisibility: 'hidden',
              };
            })() : undefined}
          />
          {pageCurl && pageCurl.progress > 0 && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-0 bottom-0"
              style={{
                [pageCurl.direction === 'next' ? 'right' : 'left']: `${Math.max(0, (1 - pageCurl.progress) * 100 - 3)}%`,
                width: `${Math.max(3, pageCurl.progress * 13)}%`,
                background: pageCurl.direction === 'next'
                  ? 'linear-gradient(90deg, rgba(15,23,42,0.02), rgba(15,23,42,0.22) 38%, rgba(255,255,255,0.78) 68%, rgba(15,23,42,0.16))'
                  : 'linear-gradient(270deg, rgba(15,23,42,0.02), rgba(15,23,42,0.22) 38%, rgba(255,255,255,0.78) 68%, rgba(15,23,42,0.16))',
                opacity: Math.min(0.95, pageCurl.progress * 1.15),
                filter: 'blur(1.4px)',
                borderRadius: pageCurl.direction === 'next' ? '58% 0 0 58%' : '0 58% 58% 0',
                boxShadow: pageCurl.direction === 'next'
                  ? '-10px 0 18px rgba(2,6,23,0.32), inset 7px 0 12px rgba(255,255,255,0.35)'
                  : '10px 0 18px rgba(2,6,23,0.32), inset -7px 0 12px rgba(255,255,255,0.35)',
                transform: `scaleY(${0.94 + pageCurl.progress * 0.06})`,
                transition: pageCurl.phase === 'settling' ? 'all 300ms cubic-bezier(0.2, 0.65, 0.3, 1)' : 'none',
              }}
            />
          )}
          {renderingPage && !initialLoading && (
            <div className="pointer-events-none absolute top-2 right-2 rounded-lg bg-slate-900/75 px-2 py-1 text-[10px] font-semibold text-white/90">
              Rendering…
            </div>
          )}
          <div
            className="absolute inset-0 touch-none"
            onTouchStart={(e) => {
              if (e.touches.length === 2) {
                // Cancel any accidental single-finger stroke when 2nd finger lands
                pointerRef.current = null;
                setDraftStroke(null);
                const dx = e.touches[0].clientX - e.touches[1].clientX;
                const dy = e.touches[0].clientY - e.touches[1].clientY;
                pinchRef.current = {
                  distance: Math.max(1, Math.hypot(dx, dy)),
                  startZoom: zoom,
                  latestZoom: zoom,
                };
              }
            }}
            onTouchMove={(e) => {
              if (e.touches.length === 2 && pinchRef.current) {
                e.preventDefault();
                const dx = e.touches[0].clientX - e.touches[1].clientX;
                const dy = e.touches[0].clientY - e.touches[1].clientY;
                const distance = Math.hypot(dx, dy);
                const nextZoom = Math.max(
                  0.6,
                  Math.min(3.2, (pinchRef.current.startZoom * distance) / pinchRef.current.distance)
                );
                pinchRef.current.latestZoom = nextZoom;
                setPinchPreviewScale(nextZoom / pinchRef.current.startZoom);
              }
            }}
            onTouchEnd={(e) => {
              if (e.touches.length < 2 && pinchRef.current) {
                const finalZoom = +pinchRef.current.latestZoom.toFixed(2);
                pinchRef.current = null;
                setPinchPreviewScale(1);
                setZoom(finalZoom);
              }
            }}
            onTouchCancel={() => {
              pinchRef.current = null;
              setPinchPreviewScale(1);
            }}
            onPointerDown={(e) => {
              if (tool === 'text') addTextAt(e);
              else if (tool === 'signature') addTextAt(e, true);
              else if (tool === 'hand') {
                setSelectedObject(null);
                void beginPageCurl(e);
              } else pointerDown(e);
            }}
            onPointerMove={pointerMove}
            onPointerUp={pointerUp}
            onPointerCancel={(e) => {
              if (pageCurlRef.current?.pointerId === e.pointerId) finishPageCurl(false);
              else pointerUp(e);
            }}
          >
            <svg
              className="absolute inset-0 w-full h-full pointer-events-none"
              viewBox="0 0 1 1"
              preserveAspectRatio="none"
            >
              {activeStrokes.map((s, i) =>
                s.kind === 'highlight' ? (
                  <polyline
                    key={i}
                    points={s.points.map((p) => `${p.x},${p.y}`).join(' ')}
                    fill="none"
                    stroke={s.color}
                    strokeOpacity=".28"
                    strokeWidth={Math.max(0.018, s.width / 100)}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ) : (
                  <polyline
                    key={i}
                    points={s.points.map((p) => `${p.x},${p.y}`).join(' ')}
                    fill="none"
                    stroke={s.color}
                    strokeWidth={Math.max(0.002, s.width / 600)}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )
              )}
              {draftStroke && (
                <polyline
                  points={draftStroke.map((p) => `${p.x},${p.y}`).join(' ')}
                  fill="none"
                  stroke={color}
                  strokeOpacity={tool === 'highlight' ? '.28' : '1'}
                  strokeWidth={
                    tool === 'highlight'
                      ? Math.max(0.018, penWidth / 100)
                      : Math.max(0.002, penWidth / 600)
                  }
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}
            </svg>

            {activeImages.map((im) => (
              <div
                key={im.id}
                className={`absolute border-2 ${
                  selectedObject?.id === im.id ? 'border-teal-400' : 'border-transparent'
                }`}
                style={{
                  left: `${im.x * 100}%`,
                  top: `${im.y * 100}%`,
                  width: `${im.width * 100}%`,
                  height: `${im.height * 100}%`,
                  transform: `rotate(${im.rotation || 0}deg)`,
                  touchAction: 'none',
                }}
                onPointerDown={(e) => beginObjectDrag(e, 'image', im.id)}
              >
                <img src={im.dataUrl} alt="PDF inserted" className="w-full h-full object-fill pointer-events-none" />
                <button
                  type="button"
                  aria-label="Resize image"
                  className="absolute -right-2.5 -bottom-2.5 w-5 h-5 rounded-full bg-teal-500 border-2 border-white touch-none"
                  onPointerDown={(e) => beginObjectDrag(e, 'image', im.id, 'resize')}
                />
                {selectedObject?.id === im.id && (
                  <button
                    type="button"
                    aria-label="Rotate image"
                    title="Drag to rotate"
                    className="absolute left-1/2 -top-6 -translate-x-1/2 w-5 h-5 rounded-full bg-amber-500 border-2 border-white text-[10px] leading-none flex items-center justify-center touch-none"
                    onPointerDown={(e) => beginObjectDrag(e, 'image', im.id, 'rotate')}
                  >
                    ↻
                  </button>
                )}
              </div>
            ))}

            {activeTexts.map((t) => (
              <div
                key={t.id}
                className={`absolute whitespace-pre-wrap max-w-[90%] px-1.5 py-0.5 border-2 rounded-sm ${
                  selectedObject?.id === t.id ? 'border-teal-400' : 'border-transparent'
                }`}
                style={{
                  left: `${t.x * 100}%`,
                  top: `${t.y * 100}%`,
                  color: t.color,
                  fontSize: `${Math.max(8, t.size * displayScaleRatio)}px`,
                  fontWeight: isBoldFont(t.font) ? 700 : 400,
                  fontFamily: cssFontFamily(t.font, t.signature),
                  transform: `rotate(${t.rotation || 0}deg)`,
                  touchAction: 'none',
                }}
                onPointerDown={(e) => beginObjectDrag(e, 'text', t.id)}
              >
                {t.text}
                {selectedObject?.id === t.id && (
                  <>
                    <button
                      type="button"
                      aria-label="Resize text"
                      className="absolute -right-2.5 -bottom-2.5 w-4 h-4 rounded-full bg-teal-500 border-2 border-white touch-none"
                      onPointerDown={(e) => beginObjectDrag(e, 'text', t.id, 'resize')}
                    />
                    <button
                      type="button"
                      aria-label="Rotate text"
                      title="Drag to rotate"
                      className="absolute left-1/2 -top-6 -translate-x-1/2 w-5 h-5 rounded-full bg-amber-500 border-2 border-white text-[10px] leading-none flex items-center justify-center touch-none"
                      onPointerDown={(e) => beginObjectDrag(e, 'text', t.id, 'rotate')}
                    >
                      ↻
                    </button>
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      </main>

      <footer className="shrink-0 flex items-center justify-between gap-2 px-3 py-2.5 bg-[#0F172A] border-t border-white/10">
        <button
          type="button"
          disabled={pageOrder.indexOf(page) <= 0}
          onClick={() => setPage(pageOrder[Math.max(0, pageOrder.indexOf(page) - 1)])}
          className="px-3 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs disabled:opacity-30"
        >
          <ChevronLeft size={15} className="inline" /> Prev
        </button>
        <span className="text-xs text-white/65 tabular-nums truncate">
          {deletedPages.includes(page)
            ? 'Marked for deletion'
            : `Page ${Math.max(1, currentOrderIndex + 1)} / ${pageOrder.length}`}
        </span>
        <button
          type="button"
          disabled={pageOrder.indexOf(page) >= pageOrder.length - 1}
          onClick={() => setPage(pageOrder[Math.min(pageOrder.length - 1, pageOrder.indexOf(page) + 1)])}
          className="px-3 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs disabled:opacity-30"
        >
          Next <ChevronRight size={15} className="inline" />
        </button>
        <button
          type="button"
          onClick={() => setConfirmSaveOriginal(true)}
          disabled={saving || initialLoading}
          className="px-3 py-2 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-xs font-bold disabled:opacity-50 whitespace-nowrap"
        >
          <Check size={14} className="inline mr-1" />
          Save Original
        </button>
      </footer>

      {notice && (
        <div className="absolute bottom-20 left-1/2 -translate-x-1/2 z-[118] bg-white text-[#0F172A] text-xs font-medium rounded-xl px-3.5 py-2 shadow-xl max-w-[90vw] text-center animate-switch-pop">
          {notice}
        </div>
      )}

      {showExtract && !showExtractDialog && (
        <div className="absolute bottom-20 left-2 right-2 z-[116] rounded-xl bg-[#172033] border border-teal-400/50 p-2 shadow-2xl flex flex-wrap items-center gap-2">
          <span className="text-xs text-white flex-1 tabular-nums">
            {extractPages.filter((n) => !deletedPages.includes(n)).length} page(s) selected
          </span>
          <button
            type="button"
            onClick={() => setExtractPages(pageOrder.filter((n) => !deletedPages.includes(n)))}
            className="px-2.5 py-2 rounded-lg bg-white/10 text-white text-xs"
          >
            Select all
          </button>
          <button
            type="button"
            onClick={() => setExtractPages([])}
            className="px-2.5 py-2 rounded-lg bg-white/10 text-white text-xs"
          >
            Clear
          </button>
          <button
            type="button"
            onClick={() => {
              setShowExtract(false);
              setExtractPages([]);
            }}
            className="px-2.5 py-2 rounded-lg bg-white/10 text-white text-xs"
          >
            Exit
          </button>
          <button
            type="button"
            disabled={!extractPages.some((n) => !deletedPages.includes(n)) || saving}
            onClick={() => void extractSelectedPages()}
            className="px-3 py-2 rounded-lg bg-teal-600 text-white text-xs font-bold disabled:opacity-40"
          >
            Extract & Save PDF
          </button>
        </div>
      )}

      {showExtractDialog && (
        <div className="absolute inset-0 z-[120] bg-black/65 flex items-center justify-center p-3 animate-modal-backdrop">
          <section className="w-full max-w-md max-h-[86vh] overflow-hidden rounded-2xl bg-white text-slate-900 shadow-2xl animate-modal-pop flex flex-col">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200">
              <div>
                <h2 className="font-bold text-base">Extract PDF Pages</h2>
                <p className="text-[11px] text-slate-500 mt-0.5">Select pages in the order shown in the PDF</p>
              </div>
              <button
                type="button"
                aria-label="Continue page extraction"
                onClick={() => setShowExtractDialog(false)}
                className="w-9 h-9 rounded-lg bg-slate-100 text-slate-700 font-bold"
              >
                ✕
              </button>
            </div>
            <div className="px-4 py-3 flex items-center justify-between gap-2">
              <p className="text-xs text-slate-600 tabular-nums">
                {extractPages.filter((n) => !deletedPages.includes(n)).length} of {pageOrder.filter((n) => !deletedPages.includes(n)).length} pages selected
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setExtractPages(pageOrder.filter((n) => !deletedPages.includes(n)))}
                  className="text-xs px-3 py-2 rounded-lg bg-slate-100 font-semibold"
                >
                  Select all
                </button>
                <button
                  type="button"
                  onClick={() => setExtractPages([])}
                  className="text-xs px-3 py-2 rounded-lg bg-slate-100 font-semibold"
                >
                  Clear
                </button>
              </div>
            </div>
            <div className="px-4 pb-3 overflow-y-auto min-h-0">
              <div className="grid grid-cols-4 sm:grid-cols-5 gap-2">
                {pageOrder.map((pageNo, index) => {
                  const isDeleted = deletedPages.includes(pageNo);
                  const isSelected = extractPages.includes(pageNo) && !isDeleted;
                  return (
                    <button
                      key={pageNo}
                      type="button"
                      disabled={isDeleted}
                      aria-pressed={isSelected}
                      onClick={() => {
                        if (isDeleted) return;
                        setPage(pageNo);
                        setExtractPages((prev) =>
                          prev.includes(pageNo) ? prev.filter((n) => n !== pageNo) : [...prev, pageNo]
                        );
                      }}
                      className={`min-h-[68px] rounded-xl border-2 flex flex-col items-center justify-center gap-1 text-sm font-bold transition-colors ${
                        isSelected
                          ? 'border-teal-600 bg-teal-50 text-teal-800'
                          : 'border-slate-200 bg-slate-50 text-slate-700'
                      } disabled:opacity-30`}
                    >
                      <span className="text-lg">{isSelected ? '✓' : index + 1}</span>
                      <span className="text-[10px] font-medium">Page {pageNo}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowExtractDialog(false);
                  setShowExtract(false);
                  setExtractPages([]);
                }}
                className="px-3 py-2 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => setShowExtractDialog(false)}
                className="px-3 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700"
              >
                Continue
              </button>
              <button
                type="button"
                disabled={!extractPages.some((n) => !deletedPages.includes(n)) || saving}
                onClick={() => void extractSelectedPages()}
                className="px-4 py-2 rounded-lg bg-teal-700 text-white text-sm font-bold disabled:opacity-40"
              >
                {saving ? 'Extracting…' : 'Extract & Save'}
              </button>
            </div>
          </section>
        </div>
      )}

      {showTextDialog && (
        <div className="absolute inset-0 z-[125] bg-black/65 backdrop-blur-sm flex items-center justify-center p-4 animate-modal-backdrop">
          <section className="w-full max-w-md rounded-2xl bg-white text-slate-900 shadow-2xl overflow-hidden animate-modal-pop">
            <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <div>
                <p className="text-base font-bold">{editingTextId ? 'Edit text' : 'Add text'}</p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Supports English, Gujarati, Hindi and multi-line text
                </p>
              </div>
              <button
                type="button"
                aria-label="Close text dialog"
                onClick={() => {
                  setShowTextDialog(false);
                  setEditingTextId(null);
                }}
                className="w-9 h-9 rounded-xl bg-white border border-slate-200 text-slate-500"
              >
                ✕
              </button>
            </div>
            <div className="p-5 space-y-4">
              <label className="block text-xs font-semibold text-slate-600">
                Text content
                <textarea
                  autoFocus
                  value={textDraft}
                  onChange={(e) => setTextDraft(e.target.value)}
                  rows={4}
                  placeholder="Type your text here…"
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm text-slate-900 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-100 resize-y"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="text-xs font-semibold text-slate-600">
                  Font style
                  <select
                    value={textFontDraft}
                    onChange={(e) => setTextFontDraft(e.target.value as FontKey)}
                    className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900"
                  >
                    <option value="Helvetica">Sans</option>
                    <option value="HelveticaBold">Sans Bold</option>
                    <option value="TimesRoman">Serif</option>
                    <option value="TimesRomanBold">Serif Bold</option>
                    <option value="Courier">Monospace</option>
                    <option value="CourierBold">Mono Bold</option>
                  </select>
                </label>
                <label className="text-xs font-semibold text-slate-600">
                  Font size
                  <div className="mt-1.5 flex items-center gap-2">
                    <input
                      type="range"
                      min="8"
                      max="48"
                      value={textSizeDraft}
                      onChange={(e) => setTextSizeDraft(Number(e.target.value))}
                      className="w-full accent-teal-700"
                    />
                    <span className="w-8 text-right text-sm font-bold text-slate-800 tabular-nums">
                      {textSizeDraft}
                    </span>
                  </div>
                </label>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-600">Text color</span>
                <div className="flex gap-2">
                  {PALETTE.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setColor(c)}
                      className={`w-7 h-7 rounded-full border-2 ${
                        color === c ? 'border-teal-600 ring-2 ring-teal-100' : 'border-slate-200'
                      }`}
                      style={{ background: c }}
                      aria-label={`Text color ${c}`}
                    />
                  ))}
                </div>
              </div>
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3">
                <p className="text-[11px] text-slate-400 font-semibold mb-1">Preview</p>
                <p
                  style={{
                    fontSize: `${Math.min(30, textSizeDraft)}px`,
                    fontFamily: cssFontFamily(textFontDraft),
                    fontWeight: isBoldFont(textFontDraft) ? 700 : 400,
                    color,
                  }}
                  className="whitespace-pre-wrap break-words"
                >
                  {textDraft || 'Your text preview'}
                </p>
              </div>
            </div>
            <div className="px-5 py-4 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowTextDialog(false);
                  setEditingTextId(null);
                }}
                className="px-4 py-2.5 rounded-xl text-sm font-semibold text-slate-600"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!textDraft.trim()}
                onClick={applyText}
                className="px-5 py-2.5 rounded-xl bg-teal-700 text-white text-sm font-bold disabled:opacity-40"
              >
                {editingTextId ? 'Update text' : 'Add to PDF'}
              </button>
            </div>
          </section>
        </div>
      )}

      {editingImageId && (
        <div className="absolute inset-0 z-[125] bg-black/65 backdrop-blur-sm flex items-center justify-center p-4 animate-modal-backdrop">
          <section className="w-full max-w-sm rounded-2xl bg-white text-slate-900 shadow-2xl overflow-hidden animate-modal-pop">
            <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <p className="text-base font-bold">Resize Image</p>
              <button
                type="button"
                aria-label="Close image resize dialog"
                onClick={() => setEditingImageId(null)}
                className="w-8 h-8 rounded-lg bg-white border border-slate-200 text-slate-500"
              >
                ✕
              </button>
            </div>
            <div className="p-5 space-y-3">
              <label className="block text-xs font-semibold text-slate-600">
                Width (% of page)
                <div className="mt-2 flex items-center gap-3">
                  <input
                    type="range"
                    min="8"
                    max="92"
                    value={imageWidthPctDraft}
                    onChange={(e) => setImageWidthPctDraft(Number(e.target.value))}
                    className="w-full accent-teal-700"
                  />
                  <span className="w-10 text-right text-sm font-bold tabular-nums">
                    {imageWidthPctDraft}%
                  </span>
                </div>
              </label>
            </div>
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingImageId(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={applyImageResize}
                className="px-4 py-2 rounded-xl bg-teal-700 text-white text-xs font-bold"
              >
                Apply size
              </button>
            </div>
          </section>
        </div>
      )}

      {showSignatureDialog && (
        <div className="absolute inset-0 z-[125] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 animate-modal-backdrop">
          <section className="w-full max-w-lg rounded-2xl bg-white text-slate-900 shadow-2xl overflow-hidden animate-modal-pop">
            <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <div>
                <p className="text-base font-bold">Draw signature</p>
                <p className="text-xs text-slate-500 mt-0.5">Use your finger to sign in the box below</p>
              </div>
              <button
                type="button"
                aria-label="Close signature dialog"
                onClick={() => setShowSignatureDialog(false)}
                className="w-9 h-9 rounded-xl bg-white border border-slate-200 text-slate-500"
              >
                ✕
              </button>
            </div>
            <div className="p-5">
              <div className="rounded-xl border-2 border-dashed border-slate-300 bg-white overflow-hidden">
                <canvas
                  ref={signatureCanvasRef}
                  width={900}
                  height={300}
                  className="block w-full h-36 touch-none cursor-crosshair"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    const c = signatureCanvasRef.current;
                    const r = c?.getBoundingClientRect();
                    const ctx = c?.getContext('2d');
                    if (!c || !r || !ctx) return;
                    signatureDrawingRef.current = true;
                    c.setPointerCapture(e.pointerId);
                    ctx.strokeStyle = color;
                    ctx.lineWidth = 5;
                    ctx.lineCap = 'round';
                    ctx.lineJoin = 'round';
                    ctx.beginPath();
                    ctx.moveTo(
                      ((e.clientX - r.left) * c.width) / r.width,
                      ((e.clientY - r.top) * c.height) / r.height
                    );
                  }}
                  onPointerMove={(e) => {
                    if (!signatureDrawingRef.current) return;
                    const c = signatureCanvasRef.current;
                    const r = c?.getBoundingClientRect();
                    const ctx = c?.getContext('2d');
                    if (!c || !r || !ctx) return;
                    ctx.lineTo(
                      ((e.clientX - r.left) * c.width) / r.width,
                      ((e.clientY - r.top) * c.height) / r.height
                    );
                    ctx.stroke();
                  }}
                  onPointerUp={() => {
                    signatureDrawingRef.current = false;
                  }}
                  onPointerCancel={() => {
                    signatureDrawingRef.current = false;
                  }}
                />
              </div>
              <p className="text-[11px] text-slate-500 mt-2">
                Tip: Sign slowly for a clean result. You can clear and draw again.
              </p>
            </div>
            <div className="px-5 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
              <button
                type="button"
                onClick={clearSignature}
                className="px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700"
              >
                Clear
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowSignatureDialog(false)}
                  className="px-4 py-2.5 rounded-xl text-sm font-semibold text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={applySignature}
                  className="px-5 py-2.5 rounded-xl bg-teal-700 text-white text-sm font-bold"
                >
                  Apply signature
                </button>
              </div>
            </div>
          </section>
        </div>
      )}

      {confirmSaveOriginal && (
        <div className="absolute inset-0 z-[130] bg-black/65 backdrop-blur-sm flex items-center justify-center p-4 animate-modal-backdrop">
          <section className="w-full max-w-sm rounded-2xl bg-white text-slate-900 p-5 shadow-2xl space-y-4 animate-modal-pop">
            <div>
              <h3 className="text-base font-bold">Overwrite Original PDF?</h3>
              <p className="text-xs text-slate-600 mt-1">
                This will replace <b>{fileName}</b> with your edited version. Use “Save as New” if you want to keep the original untouched.
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmSaveOriginal(false)}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmSaveOriginal(false);
                  void savePdf('original');
                }}
                className="px-4 py-2 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-bold"
              >
                Yes, Save Original
              </button>
            </div>
          </section>
        </div>
      )}

      {saving && (
        <div className="absolute inset-0 z-[135] bg-black/45 flex items-center justify-center">
          <div className="bg-white text-[#0F172A] rounded-xl px-5 py-4 text-sm font-semibold shadow-xl">
            Saving PDF…
          </div>
        </div>
      )}
    </div>
  );
};
