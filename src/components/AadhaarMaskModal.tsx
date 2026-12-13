import React, { useEffect, useMemo, useRef, useState } from 'react';
import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { jsPDF } from 'jspdf';
import { Check, Eye, EyeOff, Hand, Lock, Pencil, RotateCcw, RotateCw, X, ZoomIn, ZoomOut } from 'lucide-react';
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
import {
  computeRotationAngleFromCenter,
  normalizeAngleDeg,
  translateMaskWithinBounds,
  type MaskRect,
} from '../utils/maskTransform';
import { getPdfPasswordPromptMessage, isPdfPasswordError } from '../utils/pdfEditorHelpers';
import { BACK_PRIORITY, useBackHandler } from '../utils/backNavigation';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface AadhaarMaskModalProps {
  fileUrl: string;
  fileName: string;
  onClose: () => void;
  onSave: (blob: Blob, fileName: string) => Promise<void>;
}

interface PinchSession {
  pageIndex: number;
  startTransform: ZoomTransform;
  startA: Point2D;
  startB: Point2D;
  pointerA: number;
  pointerB: number;
}

interface PanSession {
  pageIndex: number;
  pointerId: number;
  startTransform: ZoomTransform;
  startPoint: Point2D;
}

interface RotateSession {
  pageIndex: number;
  pointerId: number;
}

interface MoveMaskSession {
  pageIndex: number;
  pointerId: number;
  startMask: MaskRect;
  startCanvasPoint: Point2D;
}

const MIN_SCALE = 1;
const MAX_SCALE = 5;

export const AadhaarMaskModal: React.FC<AadhaarMaskModalProps> = ({
  fileUrl,
  fileName,
  onClose,
  onSave,
}) => {
  const [pages, setPages] = useState<HTMLCanvasElement[]>([]);
  const [masks, setMasks] = useState<Array<MaskRect | null>>([]);
  const [transforms, setTransforms] = useState<ZoomTransform[]>([]);
  const [interactionMode, setInteractionMode] = useState<'draw' | 'pan'>('draw');
  const [rotatingPage, setRotatingPage] = useState<number | null>(null);
  const [draft, setDraft] = useState<{ page: number; startX: number; startY: number; x: number; y: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useBackHandler(BACK_PRIORITY.VIEWER, () => {
    if (!saving) onClose();
    return true;
  });

  const viewportRefs = useRef<Array<HTMLDivElement | null>>([]);
  const contentRefs = useRef<Array<HTMLDivElement | null>>([]);
  const transformsRef = useRef<ZoomTransform[]>([]);
  const masksRef = useRef<Array<MaskRect | null>>([]);
  const draftRef = useRef<{ page: number; startX: number; startY: number; x: number; y: number } | null>(null);
  const pointersByPageRef = useRef<Map<number, Map<number, Point2D>>>(new Map());
  const pinchSessionRef = useRef<PinchSession | null>(null);
  const panSessionRef = useRef<PanSession | null>(null);
  const rotateSessionRef = useRef<RotateSession | null>(null);
  const moveMaskSessionRef = useRef<MoveMaskSession | null>(null);
  const drawPointerRef = useRef<{ pageIndex: number; pointerId: number } | null>(null);
  const gestureLockPageRef = useRef<number | null>(null);

  useEffect(() => {
    transformsRef.current = transforms;
  }, [transforms]);

  useEffect(() => {
    masksRef.current = masks;
  }, [masks]);

  const pagePreviewUrls = useMemo(
    () => pages.map((canvas) => canvas.toDataURL('image/jpeg', 0.9)),
    [pages]
  );

  const [passwordNeeded, setPasswordNeeded] = useState(false);
  const [pdfPassword, setPdfPassword] = useState('');
  const [showPdfPassword, setShowPdfPassword] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [unlockingPdf, setUnlockingPdf] = useState(false);
  const passwordUpdateRef = useRef<((password: string) => void) | null>(null);
  const loadingTaskRef = useRef<ReturnType<typeof getDocument> | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError('');
      setPasswordNeeded(false);
      setPdfPassword('');
      setPasswordError('');
      setUnlockingPdf(false);
      passwordUpdateRef.current = null;
      try {
        const response = await fetch(fileUrl);
        if (!response.ok) throw new Error('Could not read the selected Aadhaar file.');
        const blob = await response.blob();
        const buffer = await blob.arrayBuffer();
        const rendered: HTMLCanvasElement[] = [];
        if (blob.type === 'application/pdf' || fileName.toLowerCase().endsWith('.pdf')) {
          const loadingTask = getDocument({ data: new Uint8Array(buffer) });
          loadingTaskRef.current = loadingTask;
          loadingTask.onPassword = (updatePassword: (password: string) => void, reason: number) => {
            if (cancelled) return;
            passwordUpdateRef.current = updatePassword;
            setPasswordNeeded(true);
            setUnlockingPdf(false);
            setLoading(false);
            setPasswordError(getPdfPasswordPromptMessage(reason));
          };
          const pdf = await loadingTask.promise;
          loadingTaskRef.current = null;
          passwordUpdateRef.current = null;
          if (!cancelled) {
            setPasswordNeeded(false);
            setPasswordError('');
            setUnlockingPdf(false);
            setLoading(true);
          }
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
          void pdf.destroy();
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
          const initialTransforms = rendered.map(() => ({ ...IDENTITY_ZOOM_TRANSFORM }));
          const initialMasks = rendered.map(() => null);
          transformsRef.current = initialTransforms;
          masksRef.current = initialMasks;
          setPages(rendered);
          setMasks(initialMasks);
          setTransforms(initialTransforms);
        }
      } catch (e) {
        if (!cancelled) {
          setUnlockingPdf(false);
          if (isPdfPasswordError(e)) {
            setPasswordNeeded(true);
            setPasswordError('This Aadhaar PDF is password protected. Enter the password to open it.');
          } else {
            setError(e instanceof Error ? e.message : 'Unable to open this Aadhaar file.');
          }
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
      passwordUpdateRef.current = null;
      if (loadingTaskRef.current) {
        try {
          void loadingTaskRef.current.destroy();
        } catch {
          // ignore destroy error
        }
        loadingTaskRef.current = null;
      }
    };
  }, [fileUrl, fileName]);

  const submitAadhaarPassword = (event: React.FormEvent) => {
    event.preventDefault();
    if (unlockingPdf) return;
    if (!pdfPassword) {
      setPasswordError('Please enter the PDF password.');
      return;
    }
    if (!passwordUpdateRef.current) return;
    setUnlockingPdf(true);
    setPasswordError('');
    passwordUpdateRef.current(pdfPassword);
  };

  const getViewportMetrics = (pageIndex: number): ViewportMetrics => {
    const viewportEl = viewportRefs.current[pageIndex];
    const width = viewportEl?.clientWidth || 1;
    const height = viewportEl?.clientHeight || 1;
    return {
      viewWidth: width,
      viewHeight: height,
      contentWidth: width,
      contentHeight: height,
    };
  };

  const getViewportLocalPoint = (pageIndex: number, clientX: number, clientY: number): Point2D => {
    const viewportEl = viewportRefs.current[pageIndex];
    if (!viewportEl) return { x: 0, y: 0 };
    const rect = viewportEl.getBoundingClientRect();
    return {
      x: clientX - rect.left,
      y: clientY - rect.top,
    };
  };

  const getCanvasPointFromClient = (pageIndex: number, clientX: number, clientY: number): Point2D => {
    const contentEl = contentRefs.current[pageIndex] || viewportRefs.current[pageIndex];
    const canvas = pages[pageIndex];
    if (!contentEl || !canvas) return { x: 0, y: 0 };
    const rect = contentEl.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(canvas.width, ((clientX - rect.left) / Math.max(1, rect.width)) * canvas.width)),
      y: Math.max(0, Math.min(canvas.height, ((clientY - rect.top) / Math.max(1, rect.height)) * canvas.height)),
    };
  };

  const getUnclampedCanvasPoint = (pageIndex: number, clientX: number, clientY: number): Point2D => {
    const contentEl = contentRefs.current[pageIndex] || viewportRefs.current[pageIndex];
    const canvas = pages[pageIndex];
    if (!contentEl || !canvas) return { x: 0, y: 0 };
    const rect = contentEl.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / Math.max(1, rect.width)) * canvas.width,
      y: ((clientY - rect.top) / Math.max(1, rect.height)) * canvas.height,
    };
  };

  const updateMask = (pageIndex: number, updater: (prev: MaskRect | null) => MaskRect | null) => {
    const next = masksRef.current.map((item, i) => (i === pageIndex ? updater(item) : item));
    masksRef.current = next;
    setMasks(next);
  };

  const updatePageTransform = (pageIndex: number, next: ZoomTransform) => {
    const metrics = getViewportMetrics(pageIndex);
    const clamped = clampZoomTransform(next, metrics, MIN_SCALE, MAX_SCALE);
    transformsRef.current = transformsRef.current.map((item, idx) => (idx === pageIndex ? clamped : item));
    setTransforms((prev) => prev.map((item, idx) => (idx === pageIndex ? clamped : item)));
  };

  const adjustPageZoom = (pageIndex: number, delta: number, focalPoint?: Point2D) => {
    const metrics = getViewportMetrics(pageIndex);
    const current = transformsRef.current[pageIndex] || IDENTITY_ZOOM_TRANSFORM;
    const focal = focalPoint || { x: metrics.viewWidth / 2, y: metrics.viewHeight / 2 };
    const next = zoomAroundFocalPoint(
      current,
      Number((current.scale + delta).toFixed(2)),
      focal,
      metrics,
      MIN_SCALE,
      MAX_SCALE
    );
    transformsRef.current = transformsRef.current.map((item, idx) => (idx === pageIndex ? next : item));
    setTransforms((prev) => prev.map((item, idx) => (idx === pageIndex ? next : item)));
  };

  const resetPageZoom = (pageIndex: number) => {
    const reset = { ...IDENTITY_ZOOM_TRANSFORM };
    transformsRef.current = transformsRef.current.map((item, idx) => (idx === pageIndex ? reset : item));
    setTransforms((prev) => prev.map((item, idx) => (idx === pageIndex ? reset : item)));
  };

  const getPagePointerMap = (pageIndex: number): Map<number, Point2D> => {
    let map = pointersByPageRef.current.get(pageIndex);
    if (!map) {
      map = new Map<number, Point2D>();
      pointersByPageRef.current.set(pageIndex, map);
    }
    return map;
  };

  const handleStagePointerDown = (event: React.PointerEvent<HTMLDivElement>, pageIndex: number) => {
    if (saving) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;

    const targetEl = event.target as HTMLElement | null;
    const handleType = targetEl?.closest('[data-mask-handle]')?.getAttribute('data-mask-handle');

    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // ignore synthetic events without active pointer capture
    }

    const localPt = getViewportLocalPoint(pageIndex, event.clientX, event.clientY);
    const pointerMap = getPagePointerMap(pageIndex);
    pointerMap.set(event.pointerId, localPt);

    if (pointerMap.size >= 2) {
      // Cancel any in-progress 1-finger mask draw / rotate / move so pinching is always clean
      if (draftRef.current?.page === pageIndex) {
        draftRef.current = null;
        setDraft(null);
      }
      drawPointerRef.current = null;
      panSessionRef.current = null;
      rotateSessionRef.current = null;
      moveMaskSessionRef.current = null;
      setRotatingPage(null);
      gestureLockPageRef.current = pageIndex;

      const entries = Array.from(pointerMap.entries());
      const [pointerA, startA] = entries[0];
      const [pointerB, startB] = entries[1];
      pinchSessionRef.current = {
        pageIndex,
        startTransform: transformsRef.current[pageIndex] || IDENTITY_ZOOM_TRANSFORM,
        startA,
        startB,
        pointerA,
        pointerB,
      };
      return;
    }

    if (gestureLockPageRef.current === pageIndex) return;

    // 1. Rotation Handle Drag
    if (handleType === 'rotate' && masksRef.current[pageIndex]) {
      rotateSessionRef.current = { pageIndex, pointerId: event.pointerId };
      setRotatingPage(pageIndex);
      return;
    }

    // 2. Reposition existing black patto by dragging its body (in draw mode)
    if (handleType === 'move' && interactionMode === 'draw' && masksRef.current[pageIndex]) {
      const startCanvasPoint = getCanvasPointFromClient(pageIndex, event.clientX, event.clientY);
      moveMaskSessionRef.current = {
        pageIndex,
        pointerId: event.pointerId,
        startMask: { ...masksRef.current[pageIndex]! },
        startCanvasPoint,
      };
      return;
    }

    // 3. 1-finger Pan mode when zoomed in
    const currentTransform = transformsRef.current[pageIndex] || IDENTITY_ZOOM_TRANSFORM;
    if (interactionMode === 'pan' && currentTransform.scale > 1.01) {
      panSessionRef.current = {
        pageIndex,
        pointerId: event.pointerId,
        startTransform: currentTransform,
        startPoint: localPt,
      };
      return;
    }

    // 4. Draw a new black patto
    drawPointerRef.current = { pageIndex, pointerId: event.pointerId };
    const canvasPoint = getCanvasPointFromClient(pageIndex, event.clientX, event.clientY);
    const nextDraft = {
      page: pageIndex,
      startX: canvasPoint.x,
      startY: canvasPoint.y,
      x: canvasPoint.x,
      y: canvasPoint.y,
    };
    draftRef.current = nextDraft;
    setDraft(nextDraft);
  };

  const handleStagePointerMove = (event: React.PointerEvent<HTMLDivElement>, pageIndex: number) => {
    const pointerMap = getPagePointerMap(pageIndex);
    const localPt = getViewportLocalPoint(pageIndex, event.clientX, event.clientY);
    if (pointerMap.has(event.pointerId)) {
      pointerMap.set(event.pointerId, localPt);
    }

    // Priority 1: 2-finger pinch zoom + pan
    const pinch = pinchSessionRef.current;
    if (pinch && pinch.pageIndex === pageIndex && pointerMap.size >= 2) {
      const currentA = pointerMap.get(pinch.pointerA);
      const currentB = pointerMap.get(pinch.pointerB);
      if (currentA && currentB) {
        const metrics = getViewportMetrics(pageIndex);
        const next = applyPinchGesture(
          pinch.startTransform,
          pinch.startA,
          pinch.startB,
          currentA,
          currentB,
          metrics,
          MIN_SCALE,
          MAX_SCALE
        );
        updatePageTransform(pageIndex, next);
      }
      return;
    }

    // Priority 2: Rotating the black patto around its center
    const rotate = rotateSessionRef.current;
    if (rotate && rotate.pageIndex === pageIndex && rotate.pointerId === event.pointerId) {
      const currentMask = masksRef.current[pageIndex];
      if (currentMask) {
        const pointerCanvas = getUnclampedCanvasPoint(pageIndex, event.clientX, event.clientY);
        const center = {
          x: currentMask.x + currentMask.width / 2,
          y: currentMask.y + currentMask.height / 2,
        };
        const nextAngle = computeRotationAngleFromCenter(center, pointerCanvas, 3);
        updateMask(pageIndex, (prev) => (prev ? { ...prev, angle: nextAngle } : prev));
      }
      return;
    }

    // Priority 3: Repositioning the black patto smoothly
    const moveMask = moveMaskSessionRef.current;
    if (moveMask && moveMask.pageIndex === pageIndex && moveMask.pointerId === event.pointerId) {
      const canvas = pages[pageIndex];
      if (canvas) {
        const currCanvasPt = getCanvasPointFromClient(pageIndex, event.clientX, event.clientY);
        const dx = currCanvasPt.x - moveMask.startCanvasPoint.x;
        const dy = currCanvasPt.y - moveMask.startCanvasPoint.y;
        const translated = translateMaskWithinBounds(
          moveMask.startMask,
          dx,
          dy,
          canvas.width,
          canvas.height
        );
        updateMask(pageIndex, () => translated);
      }
      return;
    }

    // Priority 4: 1-finger viewport pan
    const pan = panSessionRef.current;
    if (pan && pan.pageIndex === pageIndex && pan.pointerId === event.pointerId) {
      const metrics = getViewportMetrics(pageIndex);
      const next = applyPanGesture(
        pan.startTransform,
        pan.startPoint,
        localPt,
        metrics,
        MIN_SCALE,
        MAX_SCALE
      );
      updatePageTransform(pageIndex, next);
      return;
    }

    // Priority 5: Drawing new black patto
    const drawPtr = drawPointerRef.current;
    const activeDraft = draftRef.current;
    if (
      drawPtr &&
      drawPtr.pageIndex === pageIndex &&
      drawPtr.pointerId === event.pointerId &&
      activeDraft &&
      activeDraft.page === pageIndex
    ) {
      const canvasPoint = getCanvasPointFromClient(pageIndex, event.clientX, event.clientY);
      const updated = { ...activeDraft, x: canvasPoint.x, y: canvasPoint.y };
      draftRef.current = updated;
      setDraft(updated);
    }
  };

  const handleStagePointerEnd = (event: React.PointerEvent<HTMLDivElement>, pageIndex: number) => {
    const pointerMap = getPagePointerMap(pageIndex);
    pointerMap.delete(event.pointerId);

    if (pinchSessionRef.current?.pageIndex === pageIndex && pointerMap.size < 2) {
      pinchSessionRef.current = null;
    }

    if (rotateSessionRef.current?.pageIndex === pageIndex && rotateSessionRef.current.pointerId === event.pointerId) {
      rotateSessionRef.current = null;
      setRotatingPage(null);
    }

    if (moveMaskSessionRef.current?.pageIndex === pageIndex && moveMaskSessionRef.current.pointerId === event.pointerId) {
      moveMaskSessionRef.current = null;
    }

    if (panSessionRef.current?.pageIndex === pageIndex && panSessionRef.current.pointerId === event.pointerId) {
      panSessionRef.current = null;
    }

    const drawPtr = drawPointerRef.current;
    const activeDraft = draftRef.current;
    if (
      drawPtr &&
      drawPtr.pageIndex === pageIndex &&
      drawPtr.pointerId === event.pointerId &&
      activeDraft &&
      activeDraft.page === pageIndex
    ) {
      const x = Math.min(activeDraft.startX, activeDraft.x);
      const y = Math.min(activeDraft.startY, activeDraft.y);
      const width = Math.abs(activeDraft.x - activeDraft.startX);
      const height = Math.abs(activeDraft.y - activeDraft.startY);
      if (width >= 4 && height >= 4) {
        updateMask(pageIndex, () => ({ x, y, width, height, angle: 0 }));
      }
      draftRef.current = null;
      setDraft(null);
      drawPointerRef.current = null;
    }

    if (pointerMap.size === 0 && gestureLockPageRef.current === pageIndex) {
      gestureLockPageRef.current = null;
    }
  };

  const handleStageWheel = (event: React.WheelEvent<HTMLDivElement>, pageIndex: number) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    const localPt = getViewportLocalPoint(pageIndex, event.clientX, event.clientY);
    const delta = event.deltaY < 0 ? 0.25 : -0.25;
    adjustPageZoom(pageIndex, delta, localPt);
  };

  const nudgeMaskAngle = (pageIndex: number, deltaDeg: number) => {
    updateMask(pageIndex, (prev) =>
      prev ? { ...prev, angle: normalizeAngleDeg(prev.angle + deltaDeg) } : prev
    );
  };

  const resetMaskAngle = (pageIndex: number) => {
    updateMask(pageIndex, (prev) => (prev ? { ...prev, angle: 0 } : prev));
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

        // Bake the rotated black patto accurately around its center
        context.save();
        context.translate(mask.x + mask.width / 2, mask.y + mask.height / 2);
        context.rotate((mask.angle * Math.PI) / 180);
        context.fillStyle = '#000000';
        context.fillRect(-mask.width / 2, -mask.height / 2, mask.width, mask.height);
        context.restore();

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
    <div className="fixed inset-0 z-[100] bg-slate-900/65 backdrop-blur-[1px] flex items-center justify-center p-2.5 sm:p-3 animate-modal-backdrop">
      <div className="w-full max-w-2xl max-h-[94vh] overflow-hidden rounded-2xl bg-white border border-[#E4E7EC] shadow-2xl flex flex-col animate-modal-pop">
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[#E4E7EC]">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-[#0F172A]">Mask Aadhaar Number</h3>
            <p className="text-[11px] text-[#667085]">
              2 આંગળીથી Pinch Zoom કરો · કાળો પટ્ટો દોરીને ઉપરના handle થી rotate અથવા drag કરો.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-[#667085] hover:bg-[#F2F4F7] hover:text-[#0F172A] shrink-0 transition-colors"
            aria-label="Close masking"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 px-4 py-2 bg-[#F8FAFC] border-b border-[#E4E7EC]">
          <div className="inline-flex rounded-lg border border-[#E4E7EC] bg-white p-0.5">
            <button
              type="button"
              onClick={() => setInteractionMode('draw')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-all duration-200 ${
                interactionMode === 'draw'
                  ? 'bg-[#0F766E] text-white shadow-sm'
                  : 'text-[#475467] hover:text-[#0F172A]'
              }`}
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>Draw Mask</span>
            </button>
            <button
              type="button"
              onClick={() => setInteractionMode('pan')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-all duration-200 ${
                interactionMode === 'pan'
                  ? 'bg-[#0F766E] text-white shadow-sm'
                  : 'text-[#475467] hover:text-[#0F172A]'
              }`}
            >
              <Hand className="w-3.5 h-3.5" />
              <span>Move</span>
            </button>
          </div>
          <span className="text-[11px] text-[#667085]">Pinch anywhere to zoom</span>
        </div>

        <div className="p-4 overflow-y-auto space-y-4">
          {loading ? <p className="text-sm text-[#667085] text-center py-10">Aadhaar file loading…</p> : null}
          {passwordNeeded && (
            <form
              onSubmit={submitAadhaarPassword}
              className="max-w-sm mx-auto my-4 rounded-2xl border border-[#E4E7EC] bg-[#F8FAFC] p-5 space-y-3.5"
            >
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] flex items-center justify-center text-[#0F766E] shrink-0">
                  <Lock className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-[#0F172A]">Password Protected Aadhaar PDF</h4>
                  <p className="text-[11px] text-[#667085]">Enter password to unlock and mask</p>
                </div>
              </div>
              <div className="relative">
                <input
                  type={showPdfPassword ? 'text' : 'password'}
                  value={pdfPassword}
                  onChange={(e) => {
                    setPdfPassword(e.target.value);
                    if (passwordError) setPasswordError('');
                  }}
                  placeholder="Enter PDF password"
                  autoFocus
                  autoComplete="off"
                  className="w-full rounded-xl border border-[#D0D5DD] bg-white px-3.5 py-2.5 pr-10 text-sm text-[#0F172A] focus:border-[#0F766E] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPdfPassword((v) => !v)}
                  aria-label={showPdfPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-[#667085] hover:text-[#0F172A]"
                >
                  {showPdfPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {passwordError && (
                <p role="alert" className="rounded-lg bg-[#FEF2F2] border border-[#FECACA] px-2.5 py-1.5 text-xs text-[#B91C1C]">
                  {passwordError}
                </p>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-2 rounded-lg text-xs font-semibold text-[#475467] hover:bg-[#E4E7EC]/60"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={unlockingPdf}
                  className="px-4 py-2 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-bold disabled:opacity-50"
                >
                  {unlockingPdf ? 'Unlocking…' : 'Unlock PDF'}
                </button>
              </div>
            </form>
          )}
          {error && <p className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3 py-2 text-xs text-[#B91C1C] animate-switch-pop">{error}</p>}
          {!loading &&
            !passwordNeeded &&
            pages.map((page, index) => {
              const transform = transforms[index] || IDENTITY_ZOOM_TRANSFORM;
              const zoomPct = Math.round(transform.scale * 100);
              const currentMask = masks[index];
              const inverseHandleScale = 1 / Math.max(1, transform.scale);
              return (
                <div key={index} className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-[#475467]">
                      Page {index + 1} of {pages.length}
                    </p>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => adjustPageZoom(index, -0.5)}
                        disabled={transform.scale <= MIN_SCALE}
                        aria-label={`Zoom out page ${index + 1}`}
                        className="p-1.5 rounded-lg border border-[#E4E7EC] bg-white text-[#475467] hover:bg-[#F8FAFC] disabled:opacity-40 transition-colors"
                      >
                        <ZoomOut className="w-3.5 h-3.5" />
                      </button>
                      <span
                        data-testid={`aadhaar-zoom-${index}`}
                        className="min-w-11 text-center text-[11px] font-bold font-mono-nums text-[#0F172A]"
                      >
                        {zoomPct}%
                      </span>
                      <button
                        type="button"
                        onClick={() => adjustPageZoom(index, 0.5)}
                        disabled={transform.scale >= MAX_SCALE}
                        aria-label={`Zoom in page ${index + 1}`}
                        className="p-1.5 rounded-lg border border-[#E4E7EC] bg-white text-[#475467] hover:bg-[#F8FAFC] disabled:opacity-40 transition-colors"
                      >
                        <ZoomIn className="w-3.5 h-3.5" />
                      </button>
                      {transform.scale > 1.01 && (
                        <button
                          type="button"
                          onClick={() => resetPageZoom(index)}
                          aria-label={`Reset zoom page ${index + 1}`}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[#E4E7EC] bg-white text-[11px] font-semibold text-[#0F766E] hover:bg-[#F0FDFA] transition-colors animate-switch-pop"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Reset</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div
                    ref={(node) => {
                      viewportRefs.current[index] = node;
                    }}
                    data-testid={`aadhaar-stage-${index}`}
                    data-scale={transform.scale}
                    data-tx={transform.tx}
                    data-ty={transform.ty}
                    data-mask-angle={currentMask ? currentMask.angle : ''}
                    className={`relative mx-auto w-full touch-none select-none border border-[#E4E7EC] rounded-xl overflow-hidden bg-[#F8FAFC] ${
                      interactionMode === 'pan' && transform.scale > 1.01
                        ? 'cursor-grab active:cursor-grabbing'
                        : 'cursor-crosshair'
                    }`}
                    onPointerDown={(event) => handleStagePointerDown(event, index)}
                    onPointerMove={(event) => handleStagePointerMove(event, index)}
                    onPointerUp={(event) => handleStagePointerEnd(event, index)}
                    onPointerCancel={(event) => handleStagePointerEnd(event, index)}
                    onWheel={(event) => handleStageWheel(event, index)}
                  >
                    <div
                      ref={(node) => {
                        contentRefs.current[index] = node;
                      }}
                      className="relative w-full will-change-transform"
                      style={{
                        transform: `translate3d(${transform.tx}px, ${transform.ty}px, 0) scale(${transform.scale})`,
                        transformOrigin: '0 0',
                      }}
                    >
                      <img
                        src={pagePreviewUrls[index]}
                        alt={`Aadhaar page ${index + 1}`}
                        draggable={false}
                        className="block w-full h-auto pointer-events-none select-none"
                      />
                      {currentMask && (
                        <div
                          data-testid={`aadhaar-mask-bar-${index}`}
                          data-mask-handle="move"
                          className={`absolute bg-black ${
                            interactionMode === 'draw' ? 'cursor-move ring-1 ring-[#0F766E]/80' : 'pointer-events-none'
                          }`}
                          style={{
                            left: `${(currentMask.x / page.width) * 100}%`,
                            top: `${(currentMask.y / page.height) * 100}%`,
                            width: `${(currentMask.width / page.width) * 100}%`,
                            height: `${(currentMask.height / page.height) * 100}%`,
                            transform: `rotate(${currentMask.angle}deg)`,
                            transformOrigin: 'center center',
                          }}
                        >
                          {/* Top-center Rotation Handle attached to the black patto */}
                          <div
                            className="absolute left-1/2 bottom-full flex flex-col items-center"
                            style={{
                              transform: `translateX(-50%) scale(${inverseHandleScale})`,
                              transformOrigin: 'bottom center',
                            }}
                          >
                            {(rotatingPage === index || currentMask.angle !== 0) && (
                              <span
                                data-testid={`mask-angle-badge-${index}`}
                                style={{ transform: `rotate(${-currentMask.angle}deg)` }}
                                className="mb-1.5 rounded-full bg-[#0F172A] px-2 py-0.5 text-[10px] font-bold font-mono-nums text-white shadow-md whitespace-nowrap pointer-events-none"
                              >
                                {Math.round(currentMask.angle)}°
                              </span>
                            )}
                            <button
                              type="button"
                              data-mask-handle="rotate"
                              data-testid={`mask-rotate-handle-${index}`}
                              aria-label={`Rotate mask on page ${index + 1}`}
                              title="Drag to rotate black mask"
                              onClick={(e) => e.stopPropagation()}
                              className={`w-7 h-7 rounded-full border-2 flex items-center justify-center shadow-md touch-none cursor-grab active:cursor-grabbing transition-colors ${
                                rotatingPage === index
                                  ? 'bg-[#0F766E] border-white text-white scale-110'
                                  : 'bg-white border-[#0F766E] text-[#0F766E] hover:bg-[#F0FDFA]'
                              }`}
                            >
                              <RotateCw className="w-3.5 h-3.5 pointer-events-none" />
                            </button>
                            <div className="w-0.5 h-3 bg-[#0F766E] pointer-events-none" />
                          </div>
                        </div>
                      )}
                      {draft?.page === index && (
                        <div
                          className="absolute border-2 border-[#EF4444] bg-black/80 pointer-events-none"
                          style={{
                            left: `${(Math.min(draft.startX, draft.x) / page.width) * 100}%`,
                            top: `${(Math.min(draft.startY, draft.y) / page.height) * 100}%`,
                            width: `${(Math.abs(draft.x - draft.startX) / page.width) * 100}%`,
                            height: `${(Math.abs(draft.y - draft.startY) / page.height) * 100}%`,
                          }}
                        />
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => updateMask(index, () => null)}
                      className="text-[11px] font-semibold text-[#0F766E] hover:underline"
                    >
                      Clear page mask
                    </button>
                    {currentMask && (
                      <div className="flex items-center gap-1.5 animate-switch-pop">
                        <span className="text-[11px] font-semibold text-[#475467] font-mono-nums">
                          Angle: {Math.round(currentMask.angle)}°
                        </span>
                        <button
                          type="button"
                          onClick={() => nudgeMaskAngle(index, -5)}
                          aria-label={`Rotate mask left page ${index + 1}`}
                          className="px-1.5 py-0.5 rounded-md border border-[#E4E7EC] bg-white text-[10px] font-bold text-[#475467] hover:bg-[#F8FAFC]"
                        >
                          -5°
                        </button>
                        <button
                          type="button"
                          onClick={() => nudgeMaskAngle(index, 5)}
                          aria-label={`Rotate mask right page ${index + 1}`}
                          className="px-1.5 py-0.5 rounded-md border border-[#E4E7EC] bg-white text-[10px] font-bold text-[#475467] hover:bg-[#F8FAFC]"
                        >
                          +5°
                        </button>
                        {currentMask.angle !== 0 && (
                          <button
                            type="button"
                            onClick={() => resetMaskAngle(index)}
                            className="px-1.5 py-0.5 rounded-md bg-[#F0FDFA] text-[10px] font-bold text-[#0F766E] hover:bg-[#CCFBF1]/60"
                          >
                            0°
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-[#E4E7EC] p-4">
          <span className="text-[11px] text-[#667085] font-mono-nums">
            {masks.filter(Boolean).length}/{pages.length} pages masked
          </span>
          <button
            type="button"
            disabled={loading || saving || pages.length === 0}
            onClick={saveMaskedCopy}
            className="inline-flex items-center gap-2 rounded-xl bg-[#0F766E] hover:bg-[#115E59] active:scale-[0.98] px-4 py-2.5 text-xs font-bold text-white disabled:opacity-50 transition-all"
          >
            <Check className="w-4 h-4" />
            {saving ? 'Saving…' : 'Save Masked Copy'}
          </button>
        </div>
      </div>
    </div>
  );
};
