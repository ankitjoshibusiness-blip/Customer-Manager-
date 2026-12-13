import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  FilePlus2,
  Layers,
  Loader2,
  Lock,
  Minimize2,
  MoreVertical,
  Pencil,
  RotateCw,
  Save,
  Scissors,
  Search,
  Share2,
  X,
} from 'lucide-react';
import { GlobalWorkerOptions, getDocument, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import {
  BASE_PDF_EDIT_WIDTH,
  buildDownloadPdfFileName,
  buildEditedPdfFileName,
  computePdfPageRotation,
  computeRelativeRotationDegrees,
  cssToPdfRotationDegrees,
  getPdfPasswordPromptMessage,
  hasPdfEditorChanges,
  isEncryptedPdfLibError,
  isPdfFile,
  isPdfPasswordError,
  needsUnicodeRasterization,
  stripPdfExtension,
} from '../utils/pdfEditorHelpers';
import {
  computePageCurlGeometry,
  renderPageCurl3D,
  sampleAutoCurlPoint,
  type CurlDirection,
  type Vec2,
} from '../utils/pageCurl3d';
import {
  IDENTITY_ZOOM_TRANSFORM,
  applyPanGesture,
  applyPinchGesture,
  clampZoomTransform,
  zoomAroundFocalPoint,
  type Point2D,
  type ViewportMetrics,
  type ZoomTransform,
} from '../utils/pinchZoom';
import { downloadDocumentBlob, shareDocumentBlob } from '../utils/documentShare';
import {
  buildCompressedFileName,
  computeSizeReductionStats,
  formatFileSize,
  parseTargetSizeKb,
  PDF_COMPRESSION_PRESETS,
  type CompressionPresetId,
  type PdfCompressionProgressInfo,
} from '../utils/mediaCompression';
import { compressPdfDocument } from '../services/mediaCompressor';
import { PdfToolsBottomSheet } from './PdfToolsBottomSheet';
import {
  buildCssLinearGradient,
  clampOpacity,
  effectiveStrokeOpacity,
  gradientAngleToUnitLine,
  interpolateHexColor,
  normalizeHex,
  type ColorGradientSpec,
} from '../utils/pdfColorStudio';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const CURL_OVERFLOW_PAD = 64;
const MIN_PDF_ZOOM = 1;
const MAX_PDF_ZOOM = 4;

type Tool = 'hand' | 'pen' | 'highlight' | 'text' | 'signature';
type Point = { x: number; y: number };
type Stroke = {
  page: number;
  points: Point[];
  color: string;
  gradient?: ColorGradientSpec | null;
  opacity?: number;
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
  gradient?: ColorGradientSpec | null;
  opacity?: number;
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
  opacity?: number;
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

type RealisticCurlSession = {
  mode: 'drag' | 'animate';
  direction: CurlDirection;
  targetPage: number;
  pointerId: number | null;
  anchorTop: boolean;
  width: number;
  height: number;
  dpr: number;
  peelPoint: Vec2;
  frontCanvas: HTMLCanvasElement;
  underCanvas: HTMLCanvasElement | null;
  lastClientX: number;
  lastTime: number;
  velocityX: number;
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
  ctx.globalAlpha = clampOpacity(mark.opacity ?? 1);
  if (mark.gradient) {
    const line = gradientAngleToUnitLine(mark.gradient.angle);
    const canvasGrad = ctx.createLinearGradient(
      line.x1 * widthPt,
      line.y1 * heightPt,
      line.x2 * widthPt,
      line.y2 * heightPt
    );
    canvasGrad.addColorStop(0, normalizeHex(mark.gradient.from));
    canvasGrad.addColorStop(1, normalizeHex(mark.gradient.to));
    ctx.fillStyle = canvasGrad;
  } else {
    ctx.fillStyle = mark.color;
  }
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
    rotateCenterX?: number;
    rotateCenterY?: number;
    mode: 'move' | 'resize' | 'rotate';
  } | null>(null);
  const [draftStroke, setDraftStroke] = useState<Point[] | null>(null);
  const viewportRef = useRef<HTMLElement | null>(null);
  const [pageBaseSize, setPageBaseSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const pageBaseSizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
  const [viewTransform, setViewTransform] = useState<ZoomTransform>({ ...IDENTITY_ZOOM_TRANSFORM });
  const viewTransformRef = useRef<ZoomTransform>({ ...IDENTITY_ZOOM_TRANSFORM });
  const [renderZoomQuality, setRenderZoomQuality] = useState(1);
  const lastRenderedPageRef = useRef<number | null>(null);
  const activePointersRef = useRef<Map<number, Point2D>>(new Map());
  const pinchRef = useRef<{
    startTransform: ZoomTransform;
    pointerA: number;
    pointerB: number;
    startA: Point2D;
    startB: Point2D;
  } | null>(null);
  const panRef = useRef<{
    pointerId: number;
    startTransform: ZoomTransform;
    startPoint: Point2D;
  } | null>(null);
  const lastTapRef = useRef<number>(0);
  const zoom = viewTransform.scale;
  const [curlActive, setCurlActive] = useState(false);
  const [sharingPdf, setSharingPdf] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const curlCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const curlSessionRef = useRef<RealisticCurlSession | null>(null);
  const curlRafRef = useRef<number | null>(null);
  const curlTokenRef = useRef(0);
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
  const [activeGradient, setActiveGradient] = useState<ColorGradientSpec | null>(null);
  const [activeOpacity, setActiveOpacity] = useState(1);
  const styleHistoryCommittedRef = useRef(false);
  const [penWidth, setPenWidth] = useState(2.5);
  const [initialLoading, setInitialLoading] = useState(true);
  const [renderingPage, setRenderingPage] = useState(false);
  const [passwordPromptOpen, setPasswordPromptOpen] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [showPasswordText, setShowPasswordText] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [unlockingPdf, setUnlockingPdf] = useState(false);
  const [isPasswordProtected, setIsPasswordProtected] = useState(false);
  const passwordUpdateRef = useRef<((password: string) => void) | null>(null);
  const loadingTaskRef = useRef<ReturnType<typeof getDocument> | null>(null);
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
  const [showCompressDialog, setShowCompressDialog] = useState(false);
  const [compressPreset, setCompressPreset] = useState<CompressionPresetId>('balanced');
  const [compressTargetKb, setCompressTargetKb] = useState('');
  const [compressingPdf, setCompressingPdf] = useState(false);
  const [compressProgress, setCompressProgress] = useState<PdfCompressionProgressInfo | null>(null);
  const [compressError, setCompressError] = useState('');
  const [compressedResult, setCompressedResult] = useState<Blob | null>(null);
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
      if (curlRafRef.current !== null) window.cancelAnimationFrame(curlRafRef.current);
    };
  }, []);

  // Load the PDF document once per blob and prompt for password if encrypted.
  useEffect(() => {
    let active = true;
    let loadedDoc: PDFDocumentProxy | null = null;
    setInitialLoading(true);
    setError('');
    setPasswordPromptOpen(false);
    setPasswordInput('');
    setShowPasswordText(false);
    setPasswordError('');
    setUnlockingPdf(false);
    setIsPasswordProtected(false);
    passwordUpdateRef.current = null;

    blob
      .arrayBuffer()
      .then(async (data) => {
        if (!active) return;
        const loadingTask = getDocument({ data: new Uint8Array(data.slice(0)) });
        loadingTaskRef.current = loadingTask;
        loadingTask.onPassword = (updatePassword: (password: string) => void, reason: number) => {
          if (!active) return;
          passwordUpdateRef.current = updatePassword;
          setIsPasswordProtected(true);
          setInitialLoading(false);
          setUnlockingPdf(false);
          setPasswordPromptOpen(true);
          setPasswordError(getPdfPasswordPromptMessage(reason));
        };
        const doc = await loadingTask.promise;
        if (!active) {
          void doc.destroy();
          return;
        }
        loadingTaskRef.current = null;
        passwordUpdateRef.current = null;
        loadedDoc = doc;
        setPasswordPromptOpen(false);
        setPasswordInput('');
        setPasswordError('');
        setUnlockingPdf(false);
        setBytes(data);
        setPdfDoc(doc);
        setPageCount(doc.numPages);
        setPage(1);
        setPageOrder(Array.from({ length: doc.numPages }, (_, index) => index + 1));
        setInitialLoading(false);
      })
      .catch((e: unknown) => {
        if (!active) return;
        loadingTaskRef.current = null;
        passwordUpdateRef.current = null;
        setUnlockingPdf(false);
        if (isPdfPasswordError(e)) {
          setIsPasswordProtected(true);
          setPasswordPromptOpen(true);
          setPasswordError('This PDF is password protected. Enter the password to open it.');
          setInitialLoading(false);
          return;
        }
        setError(e instanceof Error ? e.message : 'Could not open this PDF file.');
        setInitialLoading(false);
      });
    return () => {
      active = false;
      passwordUpdateRef.current = null;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // Ignore cancel error
        }
        renderTaskRef.current = null;
      }
      if (loadingTaskRef.current) {
        try {
          void loadingTaskRef.current.destroy();
        } catch {
          // Ignore destroy error
        }
        loadingTaskRef.current = null;
      }
      if (loadedDoc) {
        void loadedDoc.destroy();
      }
    };
  }, [blob]);

  const submitPdfPassword = (event?: React.FormEvent) => {
    event?.preventDefault();
    if (unlockingPdf) return;
    if (!passwordInput) {
      setPasswordError('Please enter the PDF password.');
      return;
    }
    if (!passwordUpdateRef.current) {
      setPasswordError('Unable to submit password. Close and reopen this PDF.');
      return;
    }
    setUnlockingPdf(true);
    setPasswordError('');
    passwordUpdateRef.current(passwordInput);
  };

  // Android Back closes inner editor dialogs/menus first before closing the editor.
  useEffect(() => {
    const handleAndroidBack = (event: Event) => {
      if (showCompressDialog) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!compressingPdf) setShowCompressDialog(false);
      } else if (confirmSaveOriginal) {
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
    showCompressDialog,
    compressingPdf,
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

  const getViewportMetrics = useCallback(
    (overrideContent?: { width: number; height: number }): ViewportMetrics => {
      const vp = viewportRef.current;
      const viewWidth = Math.max(1, vp?.clientWidth || window.innerWidth || 360);
      const viewHeight = Math.max(1, vp?.clientHeight || Math.max(300, window.innerHeight - 170));
      const content = overrideContent || pageBaseSizeRef.current;
      const contentWidth = content.width > 0 ? content.width : Math.max(240, Math.min(viewWidth - 24, 920));
      const contentHeight = content.height > 0 ? content.height : Math.max(240, viewHeight - 24);
      return { viewWidth, viewHeight, contentWidth, contentHeight };
    },
    []
  );

  const commitViewTransform = useCallback((next: ZoomTransform) => {
    viewTransformRef.current = next;
    setViewTransform(next);
  }, []);

  const resetPdfZoom = useCallback(
    (overrideContent?: { width: number; height: number }) => {
      const centered = clampZoomTransform(
        { ...IDENTITY_ZOOM_TRANSFORM },
        getViewportMetrics(overrideContent),
        MIN_PDF_ZOOM,
        MAX_PDF_ZOOM
      );
      commitViewTransform(centered);
      setRenderZoomQuality(1);
    },
    [commitViewTransform, getViewportMetrics]
  );

  const zoomPdfBy = useCallback(
    (delta: number, focal?: Point2D) => {
      const metrics = getViewportMetrics();
      const targetFocal = focal || { x: metrics.viewWidth / 2, y: metrics.viewHeight / 2 };
      const current = viewTransformRef.current;
      const next = zoomAroundFocalPoint(
        current,
        Number((current.scale + delta).toFixed(2)),
        targetFocal,
        metrics,
        MIN_PDF_ZOOM,
        MAX_PDF_ZOOM
      );
      commitViewTransform(next);
    },
    [commitViewTransform, getViewportMetrics]
  );

  const getViewportLocalPoint = (clientX: number, clientY: number): Point2D => {
    const vp = viewportRef.current;
    if (!vp) return { x: 0, y: 0 };
    const rect = vp.getBoundingClientRect();
    return { x: clientX - rect.left, y: clientY - rect.top };
  };

  // Debounce high-DPI vector sharpening after a pinch or button zoom settles.
  useEffect(() => {
    const targetQuality = Math.min(3, Math.max(1, Number(viewTransform.scale.toFixed(2))));
    if (Math.abs(targetQuality - renderZoomQuality) < 0.08) return;
    const timer = window.setTimeout(() => {
      setRenderZoomQuality(targetQuality);
    }, 140);
    return () => window.clearTimeout(timer);
  }, [renderZoomQuality, viewTransform.scale]);

  // Keep PDF centered and clamped cleanly when the viewport resizes (e.g. phone orientation change).
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (pageBaseSizeRef.current.width <= 0) return;
      const clamped = clampZoomTransform(
        viewTransformRef.current,
        getViewportMetrics(),
        MIN_PDF_ZOOM,
        MAX_PDF_ZOOM
      );
      commitViewTransform(clamped);
    });
    observer.observe(vp);
    return () => observer.disconnect();
  }, [commitViewTransform, getViewportMetrics]);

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
      const isNewPage = lastRenderedPageRef.current !== page;
      if (isNewPage) {
        setRenderingPage(true);
      }
      setError('');
      const pdfPage = await pdfDoc.getPage(page);
      const effectiveRotation = computePdfPageRotation(pdfPage.rotate, rotation[page] || 0);
      const base = pdfPage.getViewport({ scale: 1, rotation: effectiveRotation });
      const vp = viewportRef.current;
      const vpW = vp?.clientWidth || window.innerWidth || 390;
      const vpH = vp?.clientHeight || Math.max(320, window.innerHeight - 170);
      const maxW = Math.max(240, Math.min(vpW - 24, 920));
      const maxH = Math.max(240, vpH - 24);
      const fitScale = Math.min(maxW / Math.max(1, base.width), maxH / Math.max(1, base.height));
      const baseViewport = pdfPage.getViewport({ scale: fitScale, rotation: effectiveRotation });
      const baseW = Math.max(1, Math.round(baseViewport.width));
      const baseH = Math.max(1, Math.round(baseViewport.height));

      const sizeChanged =
        pageBaseSizeRef.current.width !== baseW || pageBaseSizeRef.current.height !== baseH;
      if (sizeChanged) {
        pageBaseSizeRef.current = { width: baseW, height: baseH };
        setPageBaseSize({ width: baseW, height: baseH });
      }
      if (isNewPage) {
        lastRenderedPageRef.current = page;
        resetPdfZoom({ width: baseW, height: baseH });
      } else if (sizeChanged) {
        const clamped = clampZoomTransform(
          viewTransformRef.current,
          getViewportMetrics({ width: baseW, height: baseH }),
          MIN_PDF_ZOOM,
          MAX_PDF_ZOOM
        );
        commitViewTransform(clamped);
      }

      const baseDpr = Math.min(window.devicePixelRatio || 1, 2);
      const qualityBoost = isNewPage ? 1 : renderZoomQuality;
      const maxCanvasPixels = 2400;
      const maxScaleCap = maxCanvasPixels / Math.max(1, baseW, baseH);
      const effectiveDpr = Math.min(baseDpr * qualityBoost, Math.max(1, maxScaleCap));
      const renderViewport = pdfPage.getViewport({
        scale: fitScale * effectiveDpr,
        rotation: effectiveRotation,
      });

      const offscreen = document.createElement('canvas');
      offscreen.width = Math.max(1, Math.ceil(renderViewport.width));
      offscreen.height = Math.max(1, Math.ceil(renderViewport.height));
      const offCtx = offscreen.getContext('2d');
      if (!offCtx) throw new Error('Canvas unavailable');
      offCtx.fillStyle = '#FFFFFF';
      offCtx.fillRect(0, 0, offscreen.width, offscreen.height);

      const task = pdfPage.render({ canvasContext: offCtx, viewport: renderViewport });
      renderTaskRef.current = task;
      await task.promise;
      if (renderTaskRef.current === task) {
        renderTaskRef.current = null;
      }

      const canvas = canvasRef.current;
      if (!canvas) return;
      canvas.width = offscreen.width;
      canvas.height = offscreen.height;
      canvas.style.width = `${baseW}px`;
      canvas.style.height = `${baseH}px`;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Canvas unavailable');
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.drawImage(offscreen, 0, 0);
      setRenderingPage(false);
    } catch (e: unknown) {
      const name = (e as { name?: string })?.name;
      if (name === 'RenderingCancelledException') return;
      setError(e instanceof Error ? e.message : 'Page render failed.');
      setRenderingPage(false);
    }
  }, [commitViewTransform, getViewportMetrics, page, pageCount, pdfDoc, renderZoomQuality, resetPdfZoom, rotation]);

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

  const clearRealisticCurl = useCallback(() => {
    curlTokenRef.current += 1;
    if (curlRafRef.current !== null) {
      window.cancelAnimationFrame(curlRafRef.current);
      curlRafRef.current = null;
    }
    curlSessionRef.current = null;
    const overlay = curlCanvasRef.current;
    if (overlay) {
      const ctx = overlay.getContext('2d');
      ctx?.clearRect(0, 0, overlay.width, overlay.height);
    }
    setCurlActive(false);
  }, []);

  const drawCurlSession = useCallback((session: RealisticCurlSession) => {
    const overlay = curlCanvasRef.current;
    if (!overlay) return;
    const totalW = session.width + CURL_OVERFLOW_PAD * 2;
    const totalH = session.height + CURL_OVERFLOW_PAD * 2;
    const pixelW = Math.max(1, Math.ceil(totalW * session.dpr));
    const pixelH = Math.max(1, Math.ceil(totalH * session.dpr));
    if (overlay.width !== pixelW || overlay.height !== pixelH) {
      overlay.width = pixelW;
      overlay.height = pixelH;
      overlay.style.width = `${totalW}px`;
      overlay.style.height = `${totalH}px`;
    }
    const ctx = overlay.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(session.dpr, 0, 0, session.dpr, 0, 0);
    const geom = computePageCurlGeometry(
      session.width,
      session.height,
      session.peelPoint,
      session.anchorTop
    );
    renderPageCurl3D(
      ctx,
      session.frontCanvas,
      session.underCanvas,
      session.width,
      session.height,
      geom,
      CURL_OVERFLOW_PAD
    );
  }, []);

  const snapshotCurrentPageCanvas = useCallback((): {
    canvas: HTMLCanvasElement;
    width: number;
    height: number;
    dpr: number;
  } | null => {
    const src = canvasRef.current;
    if (!src || src.width < 1 || src.height < 1) return null;
    const rect = src.getBoundingClientRect();
    const width = Math.max(1, rect.width);
    const height = Math.max(1, rect.height);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const copy = document.createElement('canvas');
    copy.width = src.width;
    copy.height = src.height;
    const ctx = copy.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(src, 0, 0);
    return { canvas: copy, width, height, dpr };
  }, []);

  const renderTargetPageCanvas = useCallback(
    async (
      targetPageNo: number,
      width: number,
      height: number,
      dpr: number
    ): Promise<HTMLCanvasElement | null> => {
      if (!pdfDoc) return null;
      try {
        const target = await pdfDoc.getPage(targetPageNo);
        const effectiveRotation = computePdfPageRotation(target.rotate, rotation[targetPageNo] || 0);
        const base = target.getViewport({ scale: 1, rotation: effectiveRotation });
        const scale = Math.min(3.2, width / Math.max(1, base.width));
        const viewport = target.getViewport({ scale, rotation: effectiveRotation });
        const off = document.createElement('canvas');
        off.width = Math.max(1, Math.ceil(width * dpr));
        off.height = Math.max(1, Math.ceil(height * dpr));
        const ctx = off.getContext('2d');
        if (!ctx) return null;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        const drawX = (width - viewport.width) * 0.5;
        const drawY = (height - viewport.height) * 0.5;
        if (drawX !== 0 || drawY !== 0) ctx.translate(drawX, drawY);
        await target.render({ canvasContext: ctx, viewport }).promise;
        return off;
      } catch {
        return null;
      }
    },
    [pdfDoc, rotation]
  );

  const settleCurlSession = useCallback(
    (commit: boolean) => {
      const session = curlSessionRef.current;
      if (!session) return;
      if (curlRafRef.current !== null) {
        window.cancelAnimationFrame(curlRafRef.current);
        curlRafRef.current = null;
      }

      const geom = computePageCurlGeometry(
        session.width,
        session.height,
        session.peelPoint,
        session.anchorTop
      );
      const isNext = session.direction === 'next';
      const shouldFlip =
        commit &&
        (isNext
          ? geom.progress >= 0.28 || session.velocityX < -0.45
          : geom.progress <= 0.72 || session.velocityX > 0.45);

      const startPt: Vec2 = { ...session.peelPoint };
      const cornerY = session.anchorTop ? 0 : session.height;
      // For 'next': flip finishes past left spine (-W), cancel returns to right edge (+W).
      // For 'previous': flip flattens previous page to right edge (+W), cancel folds back to left (-W).
      const targetX = isNext
        ? shouldFlip
          ? -session.width * 1.04
          : session.width
        : shouldFlip
          ? session.width
          : -session.width * 1.04;
      const endPt: Vec2 = { x: targetX, y: cornerY };
      const controlPt: Vec2 = {
        x: (startPt.x + endPt.x) * 0.5,
        y: session.anchorTop
          ? Math.max(0, Math.min(startPt.y, session.height * 0.2))
          : Math.min(session.height, Math.max(startPt.y - session.height * 0.08, session.height * 0.74)),
      };

      session.mode = 'animate';
      session.pointerId = null;
      const token = ++curlTokenRef.current;
      const startTime = performance.now();
      const durationMs = shouldFlip ? 300 : 240;

      const step = (now: number) => {
        if (curlTokenRef.current !== token || curlSessionRef.current !== session) return;
        const rawT = Math.min(1, (now - startTime) / durationMs);
        const eased = 1 - Math.pow(1 - rawT, 3);
        const inv = 1 - eased;
        session.peelPoint = {
          x: inv * inv * startPt.x + 2 * inv * eased * controlPt.x + eased * eased * endPt.x,
          y: inv * inv * startPt.y + 2 * inv * eased * controlPt.y + eased * eased * endPt.y,
        };
        drawCurlSession(session);
        if (rawT < 1) {
          curlRafRef.current = window.requestAnimationFrame(step);
        } else {
          curlRafRef.current = null;
          if (shouldFlip) {
            const nextCanvas = isNext ? session.underCanvas : session.frontCanvas;
            if (nextCanvas && canvasRef.current) {
              const mainCtx = canvasRef.current.getContext('2d');
              if (mainCtx) {
                mainCtx.setTransform(1, 0, 0, 1, 0, 0);
                mainCtx.drawImage(nextCanvas, 0, 0, canvasRef.current.width, canvasRef.current.height);
              }
            }
            setPage(session.targetPage);
          }
          clearRealisticCurl();
        }
      };

      curlRafRef.current = window.requestAnimationFrame(step);
    },
    [clearRealisticCurl, drawCurlSession]
  );

  const animateCurlToPage = useCallback(
    async (targetPageNo: number) => {
      if (targetPageNo === page) return;
      if (viewTransformRef.current.scale > 1.05) {
        resetPdfZoom();
      }
      if (!pdfDoc || initialLoading || renderingPage || arrangeMode || showExtract) {
        setPage(targetPageNo);
        return;
      }
      const snap = snapshotCurrentPageCanvas();
      if (!snap) {
        setPage(targetPageNo);
        return;
      }

      clearRealisticCurl();
      const token = ++curlTokenRef.current;
      const currentIdx = pageOrder.indexOf(page);
      const targetIdx = pageOrder.indexOf(targetPageNo);
      const direction: CurlDirection = targetIdx >= currentIdx ? 'next' : 'previous';
      const targetCanvas = await renderTargetPageCanvas(targetPageNo, snap.width, snap.height, snap.dpr);
      if (curlTokenRef.current !== token) return;

      const frontCanvas = direction === 'next' ? snap.canvas : targetCanvas || snap.canvas;
      const underCanvas = direction === 'next' ? targetCanvas : snap.canvas;
      const startT = direction === 'next' ? 0.01 : 0.99;

      const session: RealisticCurlSession = {
        mode: 'animate',
        direction,
        targetPage: targetPageNo,
        pointerId: null,
        anchorTop: false,
        width: snap.width,
        height: snap.height,
        dpr: snap.dpr,
        peelPoint: sampleAutoCurlPoint(snap.width, snap.height, startT, false),
        frontCanvas,
        underCanvas,
        lastClientX: 0,
        lastTime: performance.now(),
        velocityX: 0,
      };
      curlSessionRef.current = session;
      setCurlActive(true);
      drawCurlSession(session);

      const startTime = performance.now();
      const durationMs = 380;

      const tick = (now: number) => {
        if (curlTokenRef.current !== token || curlSessionRef.current !== session) return;
        const raw = Math.min(1, (now - startTime) / durationMs);
        // Smooth S-curve acceleration for natural paper weight
        const eased = raw < 0.5 ? 2 * raw * raw : 1 - Math.pow(-2 * raw + 2, 2) / 2;
        const curveT = direction === 'next' ? eased : 1 - eased;
        session.peelPoint = sampleAutoCurlPoint(session.width, session.height, curveT, false);
        drawCurlSession(session);

        if (raw < 1) {
          curlRafRef.current = window.requestAnimationFrame(tick);
        } else {
          curlRafRef.current = null;
          if (targetCanvas && canvasRef.current) {
            const mainCtx = canvasRef.current.getContext('2d');
            if (mainCtx) {
              mainCtx.setTransform(1, 0, 0, 1, 0, 0);
              mainCtx.drawImage(targetCanvas, 0, 0, canvasRef.current.width, canvasRef.current.height);
            }
          }
          setPage(targetPageNo);
          clearRealisticCurl();
        }
      };

      curlRafRef.current = window.requestAnimationFrame(tick);
    },
    [
      arrangeMode,
      clearRealisticCurl,
      drawCurlSession,
      initialLoading,
      page,
      pageOrder,
      pdfDoc,
      renderTargetPageCanvas,
      renderingPage,
      resetPdfZoom,
      showExtract,
      snapshotCurrentPageCanvas,
    ]
  );

  const beginCurlDrag = useCallback(
    async (event: React.PointerEvent<HTMLDivElement>) => {
      if (
        !pdfDoc ||
        initialLoading ||
        renderingPage ||
        arrangeMode ||
        showExtract ||
        viewTransformRef.current.scale > 1.05 ||
        activePointersRef.current.size >= 2 ||
        pinchRef.current
      ) {
        return false;
      }
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect || rect.width < 1 || rect.height < 1) return false;

      const normX = (event.clientX - rect.left) / rect.width;
      const normY = (event.clientY - rect.top) / rect.height;
      const activePages = pageOrder.filter((pageNo) => !deletedPages.includes(pageNo));
      const currentIndex = activePages.indexOf(page);

      const direction: CurlDirection | null =
        normX >= 0.7 && currentIndex < activePages.length - 1
          ? 'next'
          : normX <= 0.3 && currentIndex > 0
            ? 'previous'
            : null;
      if (!direction) return false;

      const snap = snapshotCurrentPageCanvas();
      if (!snap) return false;

      const targetPage = activePages[currentIndex + (direction === 'next' ? 1 : -1)];
      const anchorTop = normY < 0.42;
      clearRealisticCurl();
      const token = ++curlTokenRef.current;

      const localX = event.clientX - rect.left;
      const localY = event.clientY - rect.top;
      const initialPeel: Vec2 =
        direction === 'next'
          ? { x: Math.min(snap.width - 8, localX), y: localY }
          : { x: -snap.width + Math.max(8, localX * 2), y: localY };

      const blankTarget = document.createElement('canvas');
      blankTarget.width = snap.canvas.width;
      blankTarget.height = snap.canvas.height;
      const bctx = blankTarget.getContext('2d');
      if (bctx) {
        bctx.fillStyle = '#FFFFFF';
        bctx.fillRect(0, 0, blankTarget.width, blankTarget.height);
      }

      const session: RealisticCurlSession = {
        mode: 'drag',
        direction,
        targetPage,
        pointerId: event.pointerId,
        anchorTop,
        width: snap.width,
        height: snap.height,
        dpr: snap.dpr,
        peelPoint: initialPeel,
        frontCanvas: direction === 'next' ? snap.canvas : blankTarget,
        underCanvas: direction === 'next' ? blankTarget : snap.canvas,
        lastClientX: event.clientX,
        lastTime: performance.now(),
        velocityX: 0,
      };
      curlSessionRef.current = session;
      setCurlActive(true);
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // ignore synthetic events
      }
      event.preventDefault();
      event.stopPropagation();
      drawCurlSession(session);

      const renderedTarget = await renderTargetPageCanvas(targetPage, snap.width, snap.height, snap.dpr);
      if (renderedTarget && curlTokenRef.current === token && curlSessionRef.current === session) {
        if (direction === 'next') session.underCanvas = renderedTarget;
        else session.frontCanvas = renderedTarget;
        drawCurlSession(session);
      }
      return true;
    },
    [
      arrangeMode,
      clearRealisticCurl,
      deletedPages,
      drawCurlSession,
      initialLoading,
      page,
      pageOrder,
      pdfDoc,
      renderTargetPageCanvas,
      renderingPage,
      showExtract,
      snapshotCurrentPageCanvas,
    ]
  );

  // Keyboard arrow navigation triggers realistic 3D page curl when viewing
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if (showTextDialog || showSignatureDialog || showExtractDialog || confirmSaveOriginal) return;
      if (event.key === 'Escape') {
        onClose();
        return;
      }
      const idx = pageOrder.indexOf(page);
      if (event.key === 'ArrowRight' && idx >= 0 && idx < pageOrder.length - 1) {
        event.preventDefault();
        void animateCurlToPage(pageOrder[idx + 1]);
      } else if (event.key === 'ArrowLeft' && idx > 0) {
        event.preventDefault();
        void animateCurlToPage(pageOrder[idx - 1]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    animateCurlToPage,
    confirmSaveOriginal,
    onClose,
    page,
    pageOrder,
    showExtractDialog,
    showSignatureDialog,
    showTextDialog,
  ]);

  const handleSharePdf = async () => {
    if (sharingPdf) return;
    setSharingPdf(true);
    try {
      const outcome = await shareDocumentBlob(blob, fileName || 'Document.pdf', 'application/pdf');
      if (outcome === 'downloaded') {
        flashNotice('Saved to device — ready to share.');
      }
    } catch (e) {
      flashNotice(e instanceof Error ? e.message : 'Could not share this PDF.');
    } finally {
      setSharingPdf(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (downloadingPdf) return;
    setDownloadingPdf(true);
    setError('');
    try {
      const edited =
        !passwordPromptOpen &&
        Boolean(bytes) &&
        hasPdfEditorChanges({
          strokeCount: strokes.length,
          textCount: texts.length,
          imageCount: images.length,
          deletedPages,
          rotation,
          pageOrder,
        });
      const exportBlob = edited ? await buildEditedPdfBlob() : blob;
      const downloadName = buildDownloadPdfFileName(fileName || 'Document.pdf', edited);
      const dest = await downloadDocumentBlob(exportBlob, downloadName, 'application/pdf');
      flashNotice(
        dest === 'android'
          ? 'Saved to File Manager (Downloads/Customer Manager).'
          : `Downloaded "${downloadName}" to File Manager / Downloads.`
      );
    } catch (e) {
      flashNotice(e instanceof Error ? e.message : 'Could not download this PDF.');
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleDownloadCompressedPdf = async () => {
    if (!compressedResult || downloadingPdf) return;
    setDownloadingPdf(true);
    setCompressError('');
    try {
      const downloadName = buildCompressedFileName(fileName || 'Document.pdf', 'pdf');
      const dest = await downloadDocumentBlob(compressedResult, downloadName, 'application/pdf');
      flashNotice(
        dest === 'android'
          ? 'Saved compressed PDF to File Manager (Downloads/Customer Manager).'
          : `Downloaded "${downloadName}" to File Manager / Downloads.`
      );
    } catch (e) {
      setCompressError(e instanceof Error ? e.message : 'Could not download compressed PDF.');
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleRunPdfCompression = async () => {
    if (!pdfDoc || compressingPdf) return;
    const activePages = pageOrder.filter((pageNo) => !deletedPages.includes(pageNo));
    if (!activePages.length) {
      setCompressError('At least one page is required to compress this PDF.');
      return;
    }
    const targetKb = compressTargetKb.trim() ? parseTargetSizeKb(compressTargetKb) : null;
    if (compressTargetKb.trim() && targetKb === null) {
      setCompressError('Enter a valid target size between 10 KB and 50,000 KB.');
      return;
    }
    setCompressingPdf(true);
    setCompressError('');
    setCompressedResult(null);
    setCompressProgress({
      percent: 5,
      pageDone: 0,
      totalPages: activePages.length,
      passIndex: 1,
      totalPasses: targetKb ? 5 : 1,
      phase: 'rendering',
      label: `Compressing page 1 of ${activePages.length}…`,
    });
    try {
      const resultBlob = await compressPdfDocument(
        pdfDoc,
        activePages,
        {
          preset: compressPreset,
          targetSizeKb: targetKb,
          pageRotations: rotation,
        },
        (progressInfo) => setCompressProgress(progressInfo)
      );
      setCompressedResult(resultBlob);
    } catch (e) {
      setCompressProgress(null);
      setCompressError(e instanceof Error ? e.message : 'Could not compress this PDF.');
    } finally {
      setCompressingPdf(false);
    }
  };

  const handleSaveCompressedPdf = async (mode: 'new' | 'original') => {
    if (!compressedResult || saving) return;
    setSaving(true);
    setCompressError('');
    try {
      const targetName =
        mode === 'original' ? fileName : buildCompressedFileName(fileName, 'pdf');
      await onSave(compressedResult, targetName, mode);
      setShowCompressDialog(false);
      setCompressedResult(null);
    } catch (e) {
      setCompressError(e instanceof Error ? e.message : 'Could not save compressed PDF.');
    } finally {
      setSaving(false);
    }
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
    const curl = curlSessionRef.current;
    if (curl && curl.mode === 'drag' && curl.pointerId === event.pointerId) {
      event.preventDefault();
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect || rect.width < 1) return;
      const now = performance.now();
      const dt = Math.max(1, now - curl.lastTime);
      curl.velocityX = (event.clientX - curl.lastClientX) / dt;
      curl.lastClientX = event.clientX;
      curl.lastTime = now;

      const localX = event.clientX - rect.left;
      const localY = event.clientY - rect.top;
      if (curl.direction === 'next') {
        // Map drag from right edge (W) across left edge (0) cleanly into spine range [W .. -W]
        const normFromRight = Math.max(0, Math.min(1.15, (curl.width - localX) / curl.width));
        curl.peelPoint = {
          x: curl.width * (1 - normFromRight * 2.0),
          y: localY,
        };
      } else {
        // Map drag from left edge (0) across right edge (W) cleanly into [-W .. W]
        const normFromLeft = Math.max(0, Math.min(1.05, localX / curl.width));
        curl.peelPoint = {
          x: -curl.width + normFromLeft * curl.width * 2.0,
          y: localY,
        };
      }
      drawCurlSession(curl);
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
        drag.rotateCenterX ??
        rect.left +
          (drag.originX + (drag.kind === 'image' ? (drag.originWidth || 0.2) / 2 : 0.05)) * rect.width;
      const centerY =
        drag.rotateCenterY ??
        rect.top +
          (drag.originY + (drag.kind === 'image' ? (drag.originHeight || 0.2) / 2 : 0.025)) * rect.height;
      const angle = computeRelativeRotationDegrees(
        drag.originRotation || 0,
        centerX,
        centerY,
        drag.startX,
        drag.startY,
        event.clientX,
        event.clientY
      );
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
    if (curlSessionRef.current?.mode === 'drag' && curlSessionRef.current.pointerId === event.pointerId) {
      settleCurlSession(true);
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
        {
          page,
          points: draftStroke,
          color,
          gradient: activeGradient,
          opacity: activeOpacity,
          width: penWidth,
          kind: tool as 'pen' | 'highlight',
        },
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
            ? {
                ...t,
                text: textDraft.trim(),
                size: textSizeDraft,
                font: textFontDraft,
                color,
                gradient: activeGradient,
                opacity: activeOpacity,
              }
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
          gradient: activeGradient,
          opacity: activeOpacity,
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
        opacity: activeOpacity,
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

  /**
   * Copies pages into `output`. For normal PDFs this uses vector pdf-lib copying.
   * For password-protected PDFs unlocked via pdfjs-dist, rasterizes decrypted pages
   * cleanly at high resolution so edits, extractions, and merges succeed without encryption errors.
   */
  const appendSourcePagesToPdf = async (
    output: PDFDocument,
    targetPageNumbers: number[]
  ): Promise<void> => {
    if (!bytes) throw new Error('PDF data is not ready.');
    if (!isPasswordProtected) {
      try {
        const sourcePdf = await PDFDocument.load(bytes.slice(0), { updateMetadata: false });
        const copiedPages = await output.copyPages(
          sourcePdf,
          targetPageNumbers.map((pageNo) => pageNo - 1)
        );
        copiedPages.forEach((copiedPage) => output.addPage(copiedPage));
        return;
      } catch (err) {
        if (!isEncryptedPdfLibError(err) || !pdfDoc) {
          throw err;
        }
      }
    }
    if (!pdfDoc) {
      throw new Error('Unlock the password-protected PDF before saving.');
    }
    for (const pageNo of targetPageNumbers) {
      const pdfPage = await pdfDoc.getPage(pageNo);
      const baseViewport = pdfPage.getViewport({ scale: 1 });
      const maxEdge = Math.max(baseViewport.width, baseViewport.height, 1);
      const renderScale = Math.min(2.2, 2000 / maxEdge);
      const renderViewport = pdfPage.getViewport({ scale: renderScale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.ceil(renderViewport.width));
      canvas.height = Math.max(1, Math.ceil(renderViewport.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable for PDF export.');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await pdfPage.render({ canvasContext: ctx, viewport: renderViewport }).promise;
      const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
      const binary = window.atob(dataUrl.split(',')[1]);
      const jpgBytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
      const embedded = await output.embedJpg(jpgBytes);
      const newPage = output.addPage([baseViewport.width, baseViewport.height]);
      newPage.drawImage(embedded, {
        x: 0,
        y: 0,
        width: baseViewport.width,
        height: baseViewport.height,
      });
    }
  };

  const buildEditedPdfBlob = async (): Promise<Blob> => {
    const pdf = await PDFDocument.create();
    const originalPageNumbers = pageOrder.filter((pageNo) => !deletedPages.includes(pageNo));
    if (!originalPageNumbers.length) {
      throw new Error('At least one page must remain in the PDF.');
    }
    await appendSourcePagesToPdf(pdf, originalPageNumbers);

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
          opacity: clampOpacity(mark.opacity ?? 1),
        });
      }

      // Pen & highlight strokes (zoom-independent, supports gradients & transparency)
      strokes
        .filter((s) => s.page === pageNo)
        .forEach((stroke) => {
          const strokeAlpha = effectiveStrokeOpacity(stroke.kind, stroke.opacity);
          const thickness =
            stroke.kind === 'highlight'
              ? Math.max(10, stroke.width * 5) * scaleFromEdit
              : Math.max(0.8, stroke.width) * scaleFromEdit;
          if (stroke.points.length === 1) {
            const p = stroke.points[0];
            const baseHex = stroke.gradient ? stroke.gradient.from : stroke.color;
            const [r, g, b] = hexToRgbTuple(baseHex);
            target.drawCircle({
              x: p.x * width,
              y: height - p.y * height,
              size: thickness / 2,
              color: rgb(r, g, b),
              opacity: strokeAlpha,
            });
            return;
          }
          const segCount = Math.max(1, stroke.points.length - 1);
          for (let i = 1; i < stroke.points.length; i += 1) {
            const a = stroke.points[i - 1];
            const bPt = stroke.points[i];
            const segHex = stroke.gradient
              ? interpolateHexColor(stroke.gradient.from, stroke.gradient.to, (i - 1) / segCount)
              : stroke.color;
            const [r, g, b] = hexToRgbTuple(segHex);
            target.drawLine({
              start: { x: a.x * width, y: height - a.y * height },
              end: { x: bPt.x * width, y: height - bPt.y * height },
              thickness,
              color: rgb(r, g, b),
              opacity: strokeAlpha,
            });
          }
        });

      // Text annotations (ASCII solid via vector font; Unicode or Gradient via crisp 3x PNG)
      for (const mark of texts.filter((t) => t.page === pageNo)) {
        const pdfFontSize = Math.max(6, mark.size * scaleFromEdit);
        const pdfRot = cssToPdfRotationDegrees(mark.rotation || 0);
        if (needsUnicodeRasterization(mark.text) || Boolean(mark.gradient)) {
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
          const textAlpha = clampOpacity(mark.opacity ?? 1);
          lines.forEach((line, lineIdx) => {
            target.drawText(line, {
              x: mark.x * width,
              y: height - mark.y * height - pdfFontSize * 0.85 - lineIdx * lineHeight,
              size: pdfFontSize,
              font,
              rotate: degrees(pdfRot),
              color: rgb(r, g, b),
              opacity: textAlpha,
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
    return new Blob([outputBytes.buffer], { type: 'application/pdf' });
  };

  const savePdf = async (mode: 'original' | 'new') => {
    if (!bytes || saving || passwordPromptOpen) return;
    setSaving(true);
    setError('');
    try {
      const result = await buildEditedPdfBlob();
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
    if (!bytes || saving || passwordPromptOpen) return;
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
      const output = await PDFDocument.create();
      await appendSourcePagesToPdf(output, selected);
      output.getPages().forEach((p, index) => {
        const originalNo = selected[index];
        const turn = rotation[originalNo] || 0;
        if (turn) {
          p.setRotation(degrees(computePdfPageRotation(p.getRotation().angle, turn)));
        }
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
    if (!files?.length || !bytes || saving || passwordPromptOpen) return;
    setSaving(true);
    setError('');
    try {
      const output = await PDFDocument.create();
      const keptPages = pageOrder.filter((n) => !deletedPages.includes(n));
      await appendSourcePagesToPdf(output, keptPages);
      const baseCount = output.getPageCount();
      output.getPages().forEach((p, index) => {
        const originalNo = keptPages[index];
        const turn = rotation[originalNo] || 0;
        if (turn) {
          p.setRotation(degrees(computePdfPageRotation(p.getRotation().angle, turn)));
        }
      });
      for (const file of Array.from(files)) {
        if (!isPdfFile(file.name, file.type)) continue;
        const input = await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false });
        const pages = await output.copyPages(input, input.getPageIndices());
        pages.forEach((p) => output.addPage(p));
      }
      if (output.getPageCount() <= baseCount) {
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
          opacity: activeOpacity,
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
    const boxRect =
      mode === 'rotate'
        ? event.currentTarget.parentElement?.getBoundingClientRect()
        : undefined;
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
      rotateCenterX: boxRect ? boxRect.left + boxRect.width / 2 : undefined,
      rotateCenterY: boxRect ? boxRect.top + boxRect.height / 2 : undefined,
      mode,
    };
  };

  const openObjectToolsMenu = (kind: 'text' | 'image', id: string) => {
    setSelectedObject({ kind, id });
    styleHistoryCommittedRef.current = false;
    if (kind === 'text') {
      const item = texts.find((t) => t.id === id);
      if (item) {
        setColor(item.color);
        setActiveGradient(item.gradient ?? null);
        setActiveOpacity(clampOpacity(item.opacity ?? 1));
        setTextFont(item.font);
      }
    } else {
      const item = images.find((im) => im.id === id);
      if (item) {
        setActiveOpacity(clampOpacity(item.opacity ?? 1));
      }
    }
    setShowPageMenu(false);
    setShowEditMenu(true);
  };

  const commitStyleHistoryOnce = () => {
    if (!styleHistoryCommittedRef.current) {
      pushHistory();
      styleHistoryCommittedRef.current = true;
    }
  };

  const handleStudioColorChange = (hex: string) => {
    const clean = normalizeHex(hex);
    setColor(clean);
    setActiveGradient(null);
    if (selectedObject?.kind === 'text') {
      commitStyleHistoryOnce();
      setTexts((prev) =>
        prev.map((t) => (t.id === selectedObject.id ? { ...t, color: clean, gradient: null } : t))
      );
    }
  };

  const handleStudioGradientChange = (grad: ColorGradientSpec | null) => {
    setActiveGradient(grad);
    if (selectedObject?.kind === 'text') {
      commitStyleHistoryOnce();
      setTexts((prev) =>
        prev.map((t) => (t.id === selectedObject.id ? { ...t, gradient: grad } : t))
      );
    }
  };

  const handleStudioOpacityChange = (alpha: number) => {
    const clamped = clampOpacity(alpha);
    setActiveOpacity(clamped);
    if (selectedObject?.kind === 'text') {
      commitStyleHistoryOnce();
      setTexts((prev) =>
        prev.map((t) => (t.id === selectedObject.id ? { ...t, opacity: clamped } : t))
      );
    } else if (selectedObject?.kind === 'image') {
      commitStyleHistoryOnce();
      setImages((prev) =>
        prev.map((im) => (im.id === selectedObject.id ? { ...im, opacity: clamped } : im))
      );
    }
  };

  const handleStudioFontChange = (value: FontKey) => {
    setTextFont(value);
    if (selectedObject?.kind === 'text') {
      pushHistory();
      setTexts((prev) =>
        prev.map((t) => (t.id === selectedObject.id ? { ...t, font: value } : t))
      );
    }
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
      setActiveGradient(item.gradient ?? null);
      setActiveOpacity(clampOpacity(item.opacity ?? 1));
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

  const deleteObject = (kind: 'text' | 'image', id: string) => {
    pushHistory();
    if (kind === 'text') {
      setTexts((prev) => prev.filter((t) => t.id !== id));
    } else {
      setImages((prev) => prev.filter((im) => im.id !== id));
    }
    setSelectedObject((prev) => (prev && prev.kind === kind && prev.id === id ? null : prev));
    setShowEditMenu(false);
  };

  const handleSelectTool = (nextTool: Tool) => {
    if (nextTool === 'text') {
      textPositionRef.current = { x: 0.2, y: 0.32 };
      setEditingTextId(null);
      setTextDraft('');
      setTextSizeDraft(18);
      setTextFontDraft(textFont);
      setTool('text');
      setShowEditMenu(false);
      setShowTextDialog(true);
      return;
    }
    if (nextTool === 'signature') {
      signaturePositionRef.current = { x: 0.28, y: 0.58 };
      setTool('signature');
      setShowEditMenu(false);
      setShowSignatureDialog(true);
      return;
    }
    setTool(nextTool);
  };

  const cancelTextDialog = () => {
    setShowTextDialog(false);
    setEditingTextId(null);
    setTool('hand');
    setSelectedObject(null);
    setShowEditMenu(false);
  };

  const cancelSignatureDialog = () => {
    setShowSignatureDialog(false);
    setTool('hand');
    setSelectedObject(null);
    setShowEditMenu(false);
  };

  const cancelImageResizeDialog = () => {
    setEditingImageId(null);
    setTool('hand');
    setSelectedObject(null);
    setShowEditMenu(false);
  };

  const displayScaleRatio = canvasRef.current
    ? parseFloat(canvasRef.current.style.width || String(BASE_PDF_EDIT_WIDTH)) / BASE_PDF_EDIT_WIDTH
    : 1;

  const showFloatingEditBtn = !(
    showEditMenu ||
    showPageMenu ||
    showTextDialog ||
    showSignatureDialog ||
    editingImageId !== null ||
    selectedObject !== null ||
    draftStroke !== null ||
    tool === 'text' ||
    tool === 'signature' ||
    initialLoading ||
    passwordPromptOpen ||
    showExtractDialog ||
    showCompressDialog ||
    confirmSaveOriginal
  );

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
          <div className="flex items-center justify-between gap-2 min-w-0">
            <p className="text-sm font-semibold truncate">{fileName}</p>
            <span
              data-testid="pdf-viewer-size"
              className="text-[11px] font-mono-nums text-white/70 shrink-0"
            >
              {formatFileSize(blob.size)}
            </span>
          </div>
          <p className="text-[10px] text-white/60 tabular-nums truncate">
            {passwordPromptOpen
              ? 'Password protected'
              : `${pageCount} ${pageCount === 1 ? 'page' : 'pages'} · ${Math.round(zoom * 100)}%${isPasswordProtected ? ' · Unlocked' : ''}`}
          </p>
        </div>
        <button
          type="button"
          data-testid="pdf-header-download-btn"
          onClick={() => void handleDownloadPdf()}
          disabled={downloadingPdf || initialLoading}
          className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white disabled:opacity-40 shrink-0"
          aria-label="Download PDF to File Manager"
          title="Download to File Manager"
        >
          {downloadingPdf ? <Loader2 size={17} className="animate-spin" /> : <Download size={17} />}
        </button>
        <button
          type="button"
          onClick={() => void handleSharePdf()}
          disabled={sharingPdf || initialLoading}
          className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white disabled:opacity-40 shrink-0"
          aria-label="Share PDF"
          title="Share PDF"
        >
          <Share2 size={17} />
        </button>
        <button
          type="button"
          onClick={() => void savePdf('new')}
          disabled={saving || initialLoading || passwordPromptOpen}
          className="px-2.5 sm:px-3 py-2 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-xs font-bold disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <Save size={14} className="inline mr-1" />
          Save as New
        </button>
      </header>

      <PdfToolsBottomSheet
        open={showEditMenu}
        onClose={() => setShowEditMenu(false)}
        tool={tool}
        onSelectTool={handleSelectTool}
        onAddImage={() => fileInputRef.current?.click()}
        onToggleSearch={() => setShowSearch((v) => !v)}
        onUndo={undo}
        onRedo={redo}
        canUndo={history.length > 0}
        canRedo={redoHistory.length > 0}
        selectedKind={selectedObject?.kind ?? null}
        onEditSelected={editSelected}
        color={color}
        onChangeColor={handleStudioColorChange}
        gradient={activeGradient}
        onChangeGradient={handleStudioGradientChange}
        opacity={activeOpacity}
        onChangeOpacity={handleStudioOpacityChange}
        textFont={textFont}
        onChangeFont={handleStudioFontChange}
        penWidth={penWidth}
        onChangePenWidth={setPenWidth}
        zoom={zoom}
        onZoomBy={(delta) => zoomPdfBy(delta)}
        onResetZoom={() => resetPdfZoom()}
      />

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
          <button
            type="button"
            disabled={initialLoading || passwordPromptOpen || !pdfDoc}
            onClick={() => {
              setCompressedResult(null);
              setCompressError('');
              setCompressProgress(null);
              setShowCompressDialog(true);
              setShowPageMenu(false);
            }}
            className="w-full text-left px-3 py-2.5 rounded-lg text-xs mb-2 bg-teal-600/20 hover:bg-teal-600/30 border border-teal-400/25 text-teal-200 font-semibold flex items-center justify-between gap-2 disabled:opacity-40"
          >
            <span className="flex items-center gap-2">
              <Minimize2 size={16} />
              Reduce PDF Size
            </span>
            <span className="text-[11px] font-mono-nums text-teal-200/80">
              {formatFileSize(blob.size)}
            </span>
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
          <div className="grid grid-cols-2 gap-2 mt-2 pt-2 border-t border-white/10">
            <button
              type="button"
              disabled={sharingPdf}
              onClick={() => {
                setShowPageMenu(false);
                void handleSharePdf();
              }}
              className="px-2 py-2 rounded-lg bg-white/5 hover:bg-white/10 text-xs flex items-center justify-center gap-1.5 disabled:opacity-40"
            >
              <Share2 size={14} />
              <span>Share PDF</span>
            </button>
            <button
              type="button"
              data-testid="pdf-menu-download-btn"
              disabled={downloadingPdf}
              onClick={() => {
                setShowPageMenu(false);
                void handleDownloadPdf();
              }}
              className="px-2 py-2 rounded-lg bg-white/5 hover:bg-white/10 text-xs flex items-center justify-center gap-1.5 disabled:opacity-40"
            >
              <Download size={14} />
              <span>Save to Files</span>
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
              onClick={() => void animateCurlToPage(pageNo)}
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

      <main
        ref={viewportRef}
        data-testid="pdf-viewport"
        data-scale={viewTransform.scale}
        data-tx={viewTransform.tx}
        data-ty={viewTransform.ty}
        className="flex-1 min-h-0 overflow-hidden bg-[#374151] relative touch-none select-none"
        onWheel={(event) => {
          event.preventDefault();
          zoomPdfBy(event.deltaY < 0 ? 0.25 : -0.25, getViewportLocalPoint(event.clientX, event.clientY));
        }}
        onPointerDownCapture={(event) => {
          if (event.pointerType === 'mouse' && event.button !== 0) return;
          if ((event.target as HTMLElement | null)?.closest('button')) return;
          const pt = getViewportLocalPoint(event.clientX, event.clientY);
          activePointersRef.current.set(event.pointerId, pt);

          if (activePointersRef.current.size >= 2) {
            // Cancel any single-finger draw, pan, object drag, or curl when 2nd finger lands
            pointerRef.current = null;
            setDraftStroke(null);
            objectDragRef.current = null;
            panRef.current = null;
            if (curlSessionRef.current) clearRealisticCurl();

            const entries = Array.from(activePointersRef.current.entries());
            pinchRef.current = {
              startTransform: viewTransformRef.current,
              pointerA: entries[0][0],
              startA: entries[0][1],
              pointerB: entries[1][0],
              startB: entries[1][1],
            };
            try {
              event.currentTarget.setPointerCapture(entries[0][0]);
            } catch {
              // ignore synthetic events
            }
            try {
              event.currentTarget.setPointerCapture(entries[1][0]);
            } catch {
              // ignore synthetic events
            }
            event.preventDefault();
            event.stopPropagation();
          }
        }}
        onPointerMoveCapture={(event) => {
          if (!activePointersRef.current.has(event.pointerId)) return;
          const pt = getViewportLocalPoint(event.clientX, event.clientY);
          activePointersRef.current.set(event.pointerId, pt);

          if (pinchRef.current && activePointersRef.current.size >= 2) {
            const a = activePointersRef.current.get(pinchRef.current.pointerA);
            const b = activePointersRef.current.get(pinchRef.current.pointerB);
            if (a && b) {
              const next = applyPinchGesture(
                pinchRef.current.startTransform,
                pinchRef.current.startA,
                pinchRef.current.startB,
                a,
                b,
                getViewportMetrics(),
                MIN_PDF_ZOOM,
                MAX_PDF_ZOOM
              );
              commitViewTransform(next);
            }
            event.preventDefault();
            event.stopPropagation();
          }
        }}
        onPointerUpCapture={(event) => {
          activePointersRef.current.delete(event.pointerId);
          if (pinchRef.current && activePointersRef.current.size < 2) {
            pinchRef.current = null;
            // Seamlessly hand off to single-finger pan if 1 finger stays down while zoomed
            if (
              activePointersRef.current.size === 1 &&
              tool === 'hand' &&
              viewTransformRef.current.scale > 1.02
            ) {
              const remaining = Array.from(activePointersRef.current.entries())[0];
              panRef.current = {
                pointerId: remaining[0],
                startTransform: viewTransformRef.current,
                startPoint: remaining[1],
              };
            }
          }
        }}
        onPointerCancelCapture={(event) => {
          activePointersRef.current.delete(event.pointerId);
          if (pinchRef.current && activePointersRef.current.size < 2) {
            pinchRef.current = null;
          }
          if (panRef.current?.pointerId === event.pointerId) {
            panRef.current = null;
          }
        }}
        onPointerDown={(event) => {
          if (event.pointerType === 'mouse' && event.button !== 0) return;
          if ((event.target as HTMLElement | null)?.closest('button')) return;
          if (pinchRef.current || activePointersRef.current.size >= 2) return;
          if (tool !== 'hand' || curlSessionRef.current) return;

          const pt = getViewportLocalPoint(event.clientX, event.clientY);
          const now = Date.now();
          if (now - lastTapRef.current < 280) {
            lastTapRef.current = 0;
            const current = viewTransformRef.current;
            if (current.scale > 1.05) {
              resetPdfZoom();
            } else {
              const next = zoomAroundFocalPoint(
                current,
                2.25,
                pt,
                getViewportMetrics(),
                MIN_PDF_ZOOM,
                MAX_PDF_ZOOM
              );
              commitViewTransform(next);
            }
            return;
          }
          lastTapRef.current = now;

          if (viewTransformRef.current.scale > 1.02) {
            try {
              event.currentTarget.setPointerCapture(event.pointerId);
            } catch {
              // ignore synthetic events
            }
            panRef.current = {
              pointerId: event.pointerId,
              startTransform: viewTransformRef.current,
              startPoint: pt,
            };
          }
        }}
        onPointerMove={(event) => {
          if (pinchRef.current || activePointersRef.current.size >= 2) return;
          if (panRef.current && panRef.current.pointerId === event.pointerId) {
            const pt = getViewportLocalPoint(event.clientX, event.clientY);
            const next = applyPanGesture(
              panRef.current.startTransform,
              panRef.current.startPoint,
              pt,
              getViewportMetrics(),
              MIN_PDF_ZOOM,
              MAX_PDF_ZOOM
            );
            commitViewTransform(next);
          }
        }}
        onPointerUp={(event) => {
          if (panRef.current?.pointerId === event.pointerId) {
            panRef.current = null;
          }
        }}
        onPointerCancel={(event) => {
          if (panRef.current?.pointerId === event.pointerId) {
            panRef.current = null;
          }
        }}
      >
        {initialLoading && (
          <p className="text-xs text-white/70 absolute inset-x-0 top-10 text-center">Loading PDF page…</p>
        )}
        {error && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-[40] w-[min(420px,calc(100%-1.5rem))] text-xs text-red-100 bg-red-950/90 border border-red-400/30 p-3 rounded-xl flex items-center gap-2 shadow-xl">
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
        {zoom > 1.05 && !initialLoading && (
          <button
            type="button"
            onClick={() => resetPdfZoom()}
            className="absolute bottom-4 left-4 z-[40] rounded-lg bg-[#0F172A]/90 border border-white/15 px-2.5 py-1.5 text-[11px] font-semibold text-white shadow-lg hover:bg-[#1E293B] tabular-nums"
            aria-label="Reset PDF zoom"
          >
            {Math.round(zoom * 100)}% · Fit
          </button>
        )}
        {showFloatingEditBtn && (
          <button
            type="button"
            data-testid="pdf-floating-edit-btn"
            aria-label="Open PDF edit tools"
            title="Edit PDF tools"
            onPointerDown={(e) => {
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.stopPropagation();
              styleHistoryCommittedRef.current = false;
              setShowPageMenu(false);
              setShowEditMenu(true);
            }}
            className="absolute bottom-5 right-5 z-[45] w-14 h-14 rounded-full bg-[#0F766E] hover:bg-[#115E59] text-white ring-2 ring-white/25 shadow-[0_10px_28px_rgba(15,118,110,0.5)] flex items-center justify-center transition-transform active:scale-95 animate-switch-pop cursor-pointer"
          >
            <Pencil size={22} strokeWidth={2.25} aria-hidden="true" />
          </button>
        )}
        <div
          data-testid="pdf-editor-stage"
          className="absolute top-0 left-0 shadow-2xl will-change-transform"
          style={{
            display: initialLoading ? 'none' : 'block',
            width: pageBaseSize.width > 0 ? `${pageBaseSize.width}px` : undefined,
            height: pageBaseSize.height > 0 ? `${pageBaseSize.height}px` : undefined,
            transform: `translate3d(${viewTransform.tx}px, ${viewTransform.ty}px, 0) scale(${viewTransform.scale})`,
            transformOrigin: '0 0',
          }}
        >
          <canvas ref={canvasRef} className="block bg-white" />
          <canvas
            ref={curlCanvasRef}
            data-testid="pdf-3d-page-curl"
            aria-hidden="true"
            className="pointer-events-none absolute z-[30]"
            style={{
              left: -CURL_OVERFLOW_PAD,
              top: -CURL_OVERFLOW_PAD,
              display: curlActive ? 'block' : 'none',
            }}
          />
          {renderingPage && !initialLoading && !curlActive && (
            <div className="pointer-events-none absolute top-2 right-2 rounded-lg bg-slate-900/75 px-2 py-1 text-[10px] font-semibold text-white/90">
              Rendering…
            </div>
          )}
          <div
            className="absolute inset-0 touch-none"
            onPointerDown={(e) => {
              if (pinchRef.current || activePointersRef.current.size >= 2) return;
              if (tool === 'text') addTextAt(e);
              else if (tool === 'signature') addTextAt(e, true);
              else if (tool === 'hand') {
                setSelectedObject(null);
                void beginCurlDrag(e);
              } else pointerDown(e);
            }}
            onPointerMove={pointerMove}
            onPointerUp={pointerUp}
            onPointerCancel={(e) => {
              if (curlSessionRef.current?.mode === 'drag' && curlSessionRef.current.pointerId === e.pointerId) {
                settleCurlSession(false);
              } else {
                pointerUp(e);
              }
            }}
          >
            <svg
              className="absolute inset-0 w-full h-full pointer-events-none"
              viewBox="0 0 1 1"
              preserveAspectRatio="none"
            >
              <defs>
                {activeStrokes.map((s, i) => {
                  if (!s.gradient) return null;
                  const line = gradientAngleToUnitLine(s.gradient.angle);
                  return (
                    <linearGradient
                      key={`sg-${i}`}
                      id={`pdf-stroke-grad-${i}`}
                      x1={line.x1}
                      y1={line.y1}
                      x2={line.x2}
                      y2={line.y2}
                      gradientUnits="objectBoundingBox"
                    >
                      <stop offset="0%" stopColor={normalizeHex(s.gradient.from)} />
                      <stop offset="100%" stopColor={normalizeHex(s.gradient.to)} />
                    </linearGradient>
                  );
                })}
                {activeGradient && (() => {
                  const line = gradientAngleToUnitLine(activeGradient.angle);
                  return (
                    <linearGradient
                      id="pdf-draft-stroke-grad"
                      x1={line.x1}
                      y1={line.y1}
                      x2={line.x2}
                      y2={line.y2}
                      gradientUnits="objectBoundingBox"
                    >
                      <stop offset="0%" stopColor={normalizeHex(activeGradient.from)} />
                      <stop offset="100%" stopColor={normalizeHex(activeGradient.to)} />
                    </linearGradient>
                  );
                })()}
              </defs>
              {activeStrokes.map((s, i) => {
                const strokePaint = s.gradient ? `url(#pdf-stroke-grad-${i})` : s.color;
                const strokeAlpha = effectiveStrokeOpacity(s.kind, s.opacity);
                return s.kind === 'highlight' ? (
                  <polyline
                    key={i}
                    points={s.points.map((p) => `${p.x},${p.y}`).join(' ')}
                    fill="none"
                    stroke={strokePaint}
                    strokeOpacity={strokeAlpha}
                    strokeWidth={Math.max(0.018, s.width / 100)}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ) : (
                  <polyline
                    key={i}
                    points={s.points.map((p) => `${p.x},${p.y}`).join(' ')}
                    fill="none"
                    stroke={strokePaint}
                    strokeOpacity={strokeAlpha}
                    strokeWidth={Math.max(0.002, s.width / 600)}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                );
              })}
              {draftStroke && (
                <polyline
                  points={draftStroke.map((p) => `${p.x},${p.y}`).join(' ')}
                  fill="none"
                  stroke={activeGradient ? 'url(#pdf-draft-stroke-grad)' : color}
                  strokeOpacity={effectiveStrokeOpacity(
                    tool === 'highlight' ? 'highlight' : 'pen',
                    activeOpacity
                  )}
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
                data-testid="pdf-image-object"
                data-selected={selectedObject?.id === im.id ? 'true' : 'false'}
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
                <img
                  src={im.dataUrl}
                  alt="PDF inserted"
                  style={{ opacity: clampOpacity(im.opacity ?? 1) }}
                  className="w-full h-full object-fill pointer-events-none"
                />
                {selectedObject?.id === im.id && (
                  <>
                    <button
                      type="button"
                      data-testid="pdf-object-delete-btn"
                      aria-label="Delete image"
                      title="Delete"
                      className="absolute -left-3 -top-3 w-6 h-6 rounded-full bg-rose-500 hover:bg-rose-600 text-white border-2 border-white shadow-md flex items-center justify-center touch-none cursor-pointer"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteObject('image', im.id);
                      }}
                    >
                      <X size={12} strokeWidth={2.75} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      data-testid="pdf-object-rotate-btn"
                      aria-label="Rotate image"
                      title="Drag to rotate"
                      className="absolute -right-3 -top-3 w-6 h-6 rounded-full bg-amber-500 hover:bg-amber-600 text-white border-2 border-white shadow-md flex items-center justify-center touch-none cursor-grab active:cursor-grabbing"
                      onPointerDown={(e) => beginObjectDrag(e, 'image', im.id, 'rotate')}
                    >
                      <RotateCw size={12} strokeWidth={2.5} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      data-testid="pdf-object-edit-btn"
                      aria-label="Edit image tools"
                      title="Open edit menu"
                      className="absolute -left-3 -bottom-3 w-6 h-6 rounded-full bg-sky-500 hover:bg-sky-600 text-white border-2 border-white shadow-md flex items-center justify-center touch-none cursor-pointer"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        openObjectToolsMenu('image', im.id);
                      }}
                    >
                      <Pencil size={11} strokeWidth={2.5} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      data-testid="pdf-object-resize-btn"
                      aria-label="Resize image"
                      title="Drag to resize"
                      className="absolute -right-2.5 -bottom-2.5 w-5 h-5 rounded-full bg-teal-500 border-2 border-white shadow-md touch-none cursor-nwse-resize"
                      onPointerDown={(e) => beginObjectDrag(e, 'image', im.id, 'resize')}
                    />
                  </>
                )}
              </div>
            ))}

            {activeTexts.map((t) => {
              const textOpacity = clampOpacity(t.opacity ?? 1);
              return (
                <div
                  key={t.id}
                  data-testid="pdf-text-object"
                  data-selected={selectedObject?.id === t.id ? 'true' : 'false'}
                  data-opacity={textOpacity}
                  data-gradient={t.gradient ? t.gradient.id : 'solid'}
                  className={`absolute whitespace-pre-wrap max-w-[90%] min-w-[56px] min-h-[34px] px-2.5 py-1.5 border-2 rounded-sm ${
                    selectedObject?.id === t.id ? 'border-teal-400' : 'border-transparent'
                  }`}
                  style={{
                    left: `${t.x * 100}%`,
                    top: `${t.y * 100}%`,
                    fontSize: `${Math.max(8, t.size * displayScaleRatio)}px`,
                    fontWeight: isBoldFont(t.font) ? 700 : 400,
                    fontFamily: cssFontFamily(t.font, t.signature),
                    transform: `rotate(${t.rotation || 0}deg)`,
                    touchAction: 'none',
                  }}
                  onPointerDown={(e) => beginObjectDrag(e, 'text', t.id)}
                >
                  <span
                    className="inline-block"
                    style={
                      t.gradient
                        ? {
                            backgroundImage: buildCssLinearGradient(t.gradient),
                            WebkitBackgroundClip: 'text',
                            backgroundClip: 'text',
                            WebkitTextFillColor: 'transparent',
                            color: 'transparent',
                            opacity: textOpacity,
                          }
                        : {
                            color: t.color,
                            opacity: textOpacity,
                          }
                    }
                  >
                    {t.text}
                  </span>
                  {selectedObject?.id === t.id && (
                    <>
                      <button
                        type="button"
                        data-testid="pdf-object-delete-btn"
                        aria-label="Delete text"
                        title="Delete"
                        className="absolute -left-3 -top-3 w-6 h-6 rounded-full bg-rose-500 hover:bg-rose-600 text-white border-2 border-white shadow-md flex items-center justify-center touch-none cursor-pointer"
                        onPointerDown={(e) => {
                          e.stopPropagation();
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteObject('text', t.id);
                        }}
                      >
                        <X size={12} strokeWidth={2.75} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        data-testid="pdf-object-rotate-btn"
                        aria-label="Rotate text"
                        title="Drag to rotate"
                        className="absolute -right-3 -top-3 w-6 h-6 rounded-full bg-amber-500 hover:bg-amber-600 text-white border-2 border-white shadow-md flex items-center justify-center touch-none cursor-grab active:cursor-grabbing"
                        onPointerDown={(e) => beginObjectDrag(e, 'text', t.id, 'rotate')}
                      >
                        <RotateCw size={12} strokeWidth={2.5} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        data-testid="pdf-object-edit-btn"
                        aria-label="Edit text tools"
                        title="Open edit menu"
                        className="absolute -left-3 -bottom-3 w-6 h-6 rounded-full bg-sky-500 hover:bg-sky-600 text-white border-2 border-white shadow-md flex items-center justify-center touch-none cursor-pointer"
                        onPointerDown={(e) => {
                          e.stopPropagation();
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          openObjectToolsMenu('text', t.id);
                        }}
                      >
                        <Pencil size={11} strokeWidth={2.5} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        data-testid="pdf-object-resize-btn"
                        aria-label="Resize text"
                        title="Drag to resize"
                        className="absolute -right-2.5 -bottom-2.5 w-5 h-5 rounded-full bg-teal-500 border-2 border-white shadow-md touch-none cursor-nwse-resize"
                        onPointerDown={(e) => beginObjectDrag(e, 'text', t.id, 'resize')}
                      />
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </main>

      <footer className="shrink-0 flex items-center justify-between gap-2 px-3 py-2.5 bg-[#0F172A] border-t border-white/10">
        <button
          type="button"
          aria-label="Previous page"
          disabled={pageOrder.indexOf(page) <= 0}
          onClick={() => void animateCurlToPage(pageOrder[Math.max(0, pageOrder.indexOf(page) - 1)])}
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
          aria-label="Next page"
          disabled={pageOrder.indexOf(page) >= pageOrder.length - 1}
          onClick={() =>
            void animateCurlToPage(pageOrder[Math.min(pageOrder.length - 1, pageOrder.indexOf(page) + 1)])
          }
          className="px-3 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs disabled:opacity-30"
        >
          Next <ChevronRight size={15} className="inline" />
        </button>
        <button
          type="button"
          onClick={() => setConfirmSaveOriginal(true)}
          disabled={saving || initialLoading || passwordPromptOpen}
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
        <div className="absolute inset-0 z-[130] bg-black/65 backdrop-blur-sm flex items-center justify-center p-4 animate-modal-backdrop">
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
                onClick={cancelTextDialog}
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
                onClick={cancelTextDialog}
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
        <div className="absolute inset-0 z-[130] bg-black/65 backdrop-blur-sm flex items-center justify-center p-4 animate-modal-backdrop">
          <section className="w-full max-w-sm rounded-2xl bg-white text-slate-900 shadow-2xl overflow-hidden animate-modal-pop">
            <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <p className="text-base font-bold">Resize Image</p>
              <button
                type="button"
                aria-label="Close image resize dialog"
                onClick={cancelImageResizeDialog}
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
                onClick={cancelImageResizeDialog}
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
        <div className="absolute inset-0 z-[130] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 animate-modal-backdrop">
          <section className="w-full max-w-lg rounded-2xl bg-white text-slate-900 shadow-2xl overflow-hidden animate-modal-pop">
            <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <div>
                <p className="text-base font-bold">Draw signature</p>
                <p className="text-xs text-slate-500 mt-0.5">Use your finger to sign in the box below</p>
              </div>
              <button
                type="button"
                aria-label="Close signature dialog"
                onClick={cancelSignatureDialog}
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
                  onClick={cancelSignatureDialog}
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

      {passwordPromptOpen && (
        <div
          data-testid="pdf-password-modal"
          className="absolute inset-0 z-[132] bg-[#0B1220]/85 backdrop-blur-sm flex items-center justify-center p-4 animate-modal-backdrop"
        >
          <form
            onSubmit={submitPdfPassword}
            className="w-full max-w-sm rounded-2xl bg-[#172033] border border-white/15 text-white p-5 shadow-2xl space-y-4 animate-modal-pop"
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-teal-500/15 border border-teal-400/25 flex items-center justify-center text-teal-300 shrink-0">
                <Lock size={19} />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-bold text-white">Password Protected PDF</h3>
                <p className="text-xs text-white/65 mt-0.5 truncate" title={fileName}>
                  {fileName}
                </p>
              </div>
            </div>

            <p className="text-xs text-white/75 leading-relaxed">
              Enter the password to unlock and view this PDF document.
            </p>

            <div className="space-y-1.5">
              <label htmlFor="pdf-unlock-password" className="block text-[11px] font-semibold text-white/75">
                PDF Password
              </label>
              <div className="relative">
                <input
                  id="pdf-unlock-password"
                  type={showPasswordText ? 'text' : 'password'}
                  value={passwordInput}
                  onChange={(e) => {
                    setPasswordInput(e.target.value);
                    if (passwordError) setPasswordError('');
                  }}
                  placeholder="Enter PDF password"
                  autoFocus
                  autoComplete="off"
                  className="w-full rounded-xl bg-[#0F172A] border border-white/15 focus:border-teal-400 focus:outline-none px-3.5 py-2.5 pr-10 text-sm text-white placeholder:text-white/35"
                />
                <button
                  type="button"
                  onClick={() => setShowPasswordText((v) => !v)}
                  aria-label={showPasswordText ? 'Hide password' : 'Show password'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-white/60 hover:text-white hover:bg-white/10"
                >
                  {showPasswordText ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              {passwordError && (
                <p
                  role="alert"
                  className="text-xs text-red-300 bg-red-950/60 border border-red-400/30 rounded-lg px-2.5 py-1.5"
                >
                  {passwordError}
                </p>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-white/75 hover:text-white hover:bg-white/10"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={unlockingPdf}
                className="px-4 py-2 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-bold disabled:opacity-50"
              >
                {unlockingPdf ? 'Unlocking…' : 'Unlock PDF'}
              </button>
            </div>
          </form>
        </div>
      )}

      {showCompressDialog && (
        <div
          data-testid="pdf-compress-modal"
          className="absolute inset-0 z-[133] bg-[#0B1220]/85 backdrop-blur-sm flex items-center justify-center p-4 animate-modal-backdrop"
        >
          <section className="w-full max-w-md rounded-2xl bg-[#172033] border border-white/15 text-white p-5 shadow-2xl space-y-4 animate-modal-pop max-h-[88vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-teal-500/15 border border-teal-400/25 flex items-center justify-center text-teal-300 shrink-0">
                  <Minimize2 size={19} />
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-bold text-white">Reduce PDF Size</h3>
                  <p className="text-xs text-white/65 truncate" title={fileName}>
                    {fileName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={compressingPdf}
                onClick={() => setShowCompressDialog(false)}
                aria-label="Close reduce PDF size"
                className="p-1.5 rounded-lg text-white/60 hover:text-white hover:bg-white/10 disabled:opacity-40"
              >
                <X size={16} />
              </button>
            </div>

            <div className="rounded-xl bg-[#0F172A] border border-white/10 px-3.5 py-2.5 flex items-center justify-between text-xs">
              <span className="text-white/65">Current PDF size</span>
              <span className="font-mono-nums font-bold text-white">
                {formatFileSize(blob.size)} · {pageOrder.filter((n) => !deletedPages.includes(n)).length} page(s)
              </span>
            </div>

            <div className="space-y-2">
              <p className="text-[11px] font-semibold text-white/75 uppercase tracking-wider">
                Compression Level
              </p>
              <div className="grid gap-2">
                {PDF_COMPRESSION_PRESETS.map((preset) => {
                  const active = compressPreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={compressingPdf}
                      onClick={() => {
                        setCompressPreset(preset.id);
                        setCompressedResult(null);
                        setCompressProgress(null);
                      }}
                      className={`w-full text-left px-3.5 py-2.5 rounded-xl border transition-colors ${
                        active
                          ? 'bg-teal-500/15 border-teal-400 text-white'
                          : 'bg-[#0F172A] border-white/10 text-white/80 hover:border-white/25'
                      }`}
                    >
                      <p className="text-xs font-bold">{preset.label}</p>
                      <p className="text-[11px] text-white/60 mt-0.5">{preset.description}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="pdf-target-kb" className="block text-[11px] font-semibold text-white/75">
                Optional Target Size (KB)
              </label>
              <input
                id="pdf-target-kb"
                type="text"
                inputMode="numeric"
                value={compressTargetKb}
                onChange={(e) => {
                  setCompressTargetKb(e.target.value.replace(/[^\d]/g, '').slice(0, 5));
                  setCompressedResult(null);
                  setCompressProgress(null);
                  setCompressError('');
                }}
                placeholder="e.g. 200 or 500 (optional)"
                className="w-full rounded-xl bg-[#0F172A] border border-white/15 focus:border-teal-400 focus:outline-none px-3.5 py-2 text-sm font-mono-nums text-white placeholder:text-white/35"
              />
            </div>

            {compressError && (
              <p
                role="alert"
                className="text-xs text-red-300 bg-red-950/60 border border-red-400/30 rounded-lg px-3 py-2"
              >
                {compressError}
              </p>
            )}

            {(compressingPdf || compressProgress) && (
              <div
                data-testid="pdf-compress-progress"
                className="rounded-xl bg-[#0F172A] border border-teal-400/25 p-3 space-y-2"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-1.5 text-white/80 font-medium min-w-0 truncate">
                    {compressingPdf ? (
                      <Loader2 size={14} className="animate-spin text-teal-300 shrink-0" />
                    ) : (
                      <Check size={14} className="text-teal-300 shrink-0" />
                    )}
                    <span className="truncate">
                      {compressProgress?.label || 'Compressing PDF…'}
                    </span>
                  </span>
                  <span
                    data-testid="pdf-compress-percent"
                    className="font-mono-nums font-bold text-teal-300 shrink-0"
                  >
                    {compressProgress?.percent ?? 0}%
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label="PDF compression progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={compressProgress?.percent ?? 0}
                  className="w-full h-2 rounded-full bg-white/10 overflow-hidden"
                >
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#0F766E] to-[#2DD4BF] transition-[width] duration-200 ease-out"
                    style={{ width: `${compressProgress?.percent ?? 0}%` }}
                  />
                </div>
              </div>
            )}

            {compressedResult && (() => {
              const stats = computeSizeReductionStats(blob.size, compressedResult.size);
              return (
                <div
                  data-testid="pdf-compress-result"
                  className="rounded-xl bg-teal-950/50 border border-teal-400/35 p-3.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-white/70">Compressed Size</span>
                    <span className="font-mono-nums font-bold text-teal-300">
                      {formatFileSize(stats.originalBytes)} → {formatFileSize(stats.compressedBytes)}
                    </span>
                  </div>
                  <p className="text-[11px] text-teal-200/90">
                    {stats.isSmaller
                      ? `Reduced by ${formatFileSize(stats.savedBytes)} (${stats.savedPercent}% smaller).`
                      : 'This PDF is already compact at the chosen setting. Try Smallest Size or a lower target KB.'}
                  </p>
                </div>
              );
            })()}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={compressingPdf}
                onClick={() => setShowCompressDialog(false)}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-white/75 hover:text-white hover:bg-white/10 disabled:opacity-40"
              >
                Cancel
              </button>
              {!compressedResult ? (
                <button
                  type="button"
                  disabled={compressingPdf}
                  onClick={() => void handleRunPdfCompression()}
                  className="px-4 py-2 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-bold disabled:opacity-50 font-mono-nums"
                >
                  {compressingPdf
                    ? `Compressing… ${compressProgress?.percent ?? 0}%`
                    : 'Compress PDF'}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    data-testid="pdf-compress-download-btn"
                    disabled={downloadingPdf || saving}
                    onClick={() => void handleDownloadCompressedPdf()}
                    className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40"
                  >
                    <Download size={14} />
                    <span>Download</span>
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveCompressedPdf('original')}
                    className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold disabled:opacity-40"
                  >
                    Replace Original
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveCompressedPdf('new')}
                    className="px-4 py-2 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-bold disabled:opacity-50"
                  >
                    Save as New
                  </button>
                </>
              )}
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
