import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pencil } from 'lucide-react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  RotateCw,
  RotateCcw,
  Share2,
  X,
  ZoomIn,
  ZoomOut,
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { downloadDocumentBlob, shareDocumentBlob } from '../utils/documentShare';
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

const MIN_VIEWER_SCALE = 1;
const MAX_VIEWER_SCALE = 5;

interface PinchGestureState {
  startTransform: ZoomTransform;
  pointerA: number;
  pointerB: number;
  startA: Point2D;
  startB: Point2D;
}

interface PanGestureState {
  pointerId: number;
  startTransform: ZoomTransform;
  startPoint: Point2D;
}

interface PhotoViewerModalProps {
  urls: string[];
  currentIndex: number;
  onChangeIndex: (idx: number) => void;
  onClose: () => void;
}

export const PhotoViewerModal: React.FC<PhotoViewerModalProps> = ({
  urls,
  currentIndex,
  onChangeIndex,
  onClose,
}) => {
  const [transform, setTransform] = useState<ZoomTransform>({ ...IDENTITY_ZOOM_TRANSFORM });
  const [rotation, setRotation] = useState(0);
  const [showControls, setShowControls] = useState(true);
  const [photoSlideDir, setPhotoSlideDir] = useState<'next' | 'prev' | null>(null);
  const [swipeOffsetX, setSwipeOffsetX] = useState(0);
  const stageRef = useRef<HTMLElement | null>(null);
  const pointersRef = useRef<Map<number, Point2D>>(new Map());
  const pinchRef = useRef<PinchGestureState | null>(null);
  const panRef = useRef<PanGestureState | null>(null);
  const swipeStartRef = useRef<Point2D | null>(null);
  const lastTapRef = useRef<number>(0);
  const currentUrl = urls[currentIndex];

  const changePhoto = useCallback(
    (nextIndex: number) => {
      if (nextIndex < 0 || nextIndex >= urls.length || nextIndex === currentIndex) return;
      setPhotoSlideDir(nextIndex > currentIndex ? 'next' : 'prev');
      setSwipeOffsetX(0);
      onChangeIndex(nextIndex);
    },
    [currentIndex, onChangeIndex, urls.length]
  );

  const getMetrics = useCallback((): ViewportMetrics => {
    const stage = stageRef.current;
    const w = stage?.clientWidth || 1;
    const h = stage?.clientHeight || 1;
    return { viewWidth: w, viewHeight: h, contentWidth: w, contentHeight: h };
  }, []);

  const getLocalPoint = (clientX: number, clientY: number): Point2D => {
    const stage = stageRef.current;
    if (!stage) return { x: 0, y: 0 };
    const rect = stage.getBoundingClientRect();
    return { x: clientX - rect.left, y: clientY - rect.top };
  };

  const resetView = useCallback(() => {
    setTransform({ ...IDENTITY_ZOOM_TRANSFORM });
    setRotation(0);
    setSwipeOffsetX(0);
  }, []);

  const zoomBy = useCallback(
    (delta: number, focal?: Point2D) => {
      const metrics = getMetrics();
      const targetFocal = focal || { x: metrics.viewWidth / 2, y: metrics.viewHeight / 2 };
      setTransform((prev) =>
        zoomAroundFocalPoint(
          prev,
          Number((prev.scale + delta).toFixed(2)),
          targetFocal,
          metrics,
          MIN_VIEWER_SCALE,
          MAX_VIEWER_SCALE
        )
      );
    },
    [getMetrics]
  );

  useEffect(() => {
    resetView();
  }, [currentIndex, currentUrl, resetView]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft' && currentIndex > 0) changePhoto(currentIndex - 1);
      if (e.key === 'ArrowRight' && currentIndex < urls.length - 1) changePhoto(currentIndex + 1);
      if (e.key === '+' || e.key === '=') zoomBy(0.35);
      if (e.key === '-') zoomBy(-0.35);
      if (e.key.toLowerCase() === 'r') setRotation((r) => (r + 90) % 360);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [currentIndex, urls.length, changePhoto, onClose, zoomBy]);

  if (!currentUrl) return null;

  const downloadPhoto = async () => {
    try {
      const response = await fetch(currentUrl);
      const blob = await response.blob();
      await downloadDocumentBlob(blob, `Photo-${currentIndex + 1}.jpg`, blob.type || 'image/jpeg');
    } catch {
      const a = document.createElement('a');
      a.href = currentUrl;
      a.download = `Photo-${currentIndex + 1}.jpg`;
      a.rel = 'noopener';
      a.click();
    }
  };

  const sharePhoto = async () => {
    try {
      const response = await fetch(currentUrl);
      const blob = await response.blob();
      await shareDocumentBlob(blob, `Photo-${currentIndex + 1}.jpg`, blob.type || 'image/jpeg');
    } catch {
      // ignore cancelled share
    }
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if ((event.target as HTMLElement | null)?.closest('button')) return;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // ignore synthetic events
    }

    const pt = getLocalPoint(event.clientX, event.clientY);
    pointersRef.current.set(event.pointerId, pt);

    if (pointersRef.current.size >= 2) {
      panRef.current = null;
      swipeStartRef.current = null;
      setSwipeOffsetX(0);
      const entries = Array.from(pointersRef.current.entries());
      pinchRef.current = {
        startTransform: transform,
        pointerA: entries[0][0],
        startA: entries[0][1],
        pointerB: entries[1][0],
        startB: entries[1][1],
      };
      return;
    }

    const now = Date.now();
    if (now - lastTapRef.current < 280) {
      lastTapRef.current = 0;
      const metrics = getMetrics();
      setTransform((prev) =>
        prev.scale > 1.05
          ? { ...IDENTITY_ZOOM_TRANSFORM }
          : zoomAroundFocalPoint(prev, 2.25, pt, metrics, MIN_VIEWER_SCALE, MAX_VIEWER_SCALE)
      );
      return;
    }
    lastTapRef.current = now;

    if (transform.scale > 1.01) {
      panRef.current = {
        pointerId: event.pointerId,
        startTransform: transform,
        startPoint: pt,
      };
    } else {
      swipeStartRef.current = pt;
    }
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLElement>) => {
    const pt = getLocalPoint(event.clientX, event.clientY);
    if (pointersRef.current.has(event.pointerId)) {
      pointersRef.current.set(event.pointerId, pt);
    }

    if (pinchRef.current && pointersRef.current.size >= 2) {
      const a = pointersRef.current.get(pinchRef.current.pointerA);
      const b = pointersRef.current.get(pinchRef.current.pointerB);
      if (a && b) {
        const next = applyPinchGesture(
          pinchRef.current.startTransform,
          pinchRef.current.startA,
          pinchRef.current.startB,
          a,
          b,
          getMetrics(),
          MIN_VIEWER_SCALE,
          MAX_VIEWER_SCALE
        );
        setTransform(next);
      }
      return;
    }

    if (panRef.current && panRef.current.pointerId === event.pointerId) {
      const next = applyPanGesture(
        panRef.current.startTransform,
        panRef.current.startPoint,
        pt,
        getMetrics(),
        MIN_VIEWER_SCALE,
        MAX_VIEWER_SCALE
      );
      setTransform(next);
      return;
    }

    if (swipeStartRef.current && transform.scale <= 1.02 && urls.length > 1) {
      const dx = pt.x - swipeStartRef.current.x;
      const dy = pt.y - swipeStartRef.current.y;
      if (Math.abs(dx) > Math.abs(dy)) {
        const atEdge = (dx > 0 && currentIndex === 0) || (dx < 0 && currentIndex === urls.length - 1);
        setSwipeOffsetX(atEdge ? dx * 0.22 : Math.max(-180, Math.min(180, dx * 0.72)));
      }
    }
  };

  const handlePointerEnd = (event: React.PointerEvent<HTMLElement>) => {
    const pt = getLocalPoint(event.clientX, event.clientY);
    pointersRef.current.delete(event.pointerId);

    if (pinchRef.current && pointersRef.current.size < 2) {
      pinchRef.current = null;
    }
    if (panRef.current && panRef.current.pointerId === event.pointerId) {
      panRef.current = null;
    }
    if (swipeStartRef.current && transform.scale <= 1.02 && pointersRef.current.size === 0) {
      const dx = pt.x - swipeStartRef.current.x;
      const dy = pt.y - swipeStartRef.current.y;
      if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy)) {
        if (dx < 0 && currentIndex < urls.length - 1) changePhoto(currentIndex + 1);
        else if (dx > 0 && currentIndex > 0) changePhoto(currentIndex - 1);
        else setSwipeOffsetX(0);
      } else {
        setSwipeOffsetX(0);
      }
    } else {
      setSwipeOffsetX(0);
    }
    swipeStartRef.current = null;
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#09090B] text-white flex flex-col animate-modal-backdrop"
      onMouseMove={() => setShowControls(true)}
    >
      <header
        className={`shrink-0 flex items-center gap-2 sm:gap-3 px-4 py-3 bg-gradient-to-b from-black/80 to-transparent transition-opacity ${
          showControls ? 'opacity-100' : 'opacity-60'
        }`}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close photo viewer"
          className="p-2 rounded-full hover:bg-white/10"
        >
          <X className="w-5 h-5" />
        </button>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold">Photos</p>
          <p className="text-[11px] text-white/60">
            {currentIndex + 1} of {urls.length}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void sharePhoto()}
          title="Share photo"
          aria-label="Share photo"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold transition-colors"
        >
          <Share2 className="w-4 h-4" />
          <span>Share</span>
        </button>
        <button
          type="button"
          onClick={() => setRotation((r) => (r + 90) % 360)}
          title="Rotate"
          aria-label="Rotate photo"
          className="p-2 rounded-full hover:bg-white/10"
        >
          <RotateCw className="w-5 h-5" />
        </button>
        <button
          type="button"
          onClick={() => void downloadPhoto()}
          title="Download photo"
          aria-label="Download photo"
          className="p-2 rounded-full hover:bg-white/10"
        >
          <Download className="w-5 h-5" />
        </button>
      </header>

      <main
        ref={stageRef}
        data-testid="photo-viewer-stage"
        data-scale={transform.scale}
        data-tx={transform.tx}
        data-ty={transform.ty}
        className="relative flex-1 min-h-0 overflow-hidden touch-none select-none"
        onWheel={(e) => {
          e.preventDefault();
          zoomBy(e.deltaY < 0 ? 0.25 : -0.25, getLocalPoint(e.clientX, e.clientY));
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
      >
        {urls.length > 1 && (
          <button
            type="button"
            disabled={currentIndex === 0}
            onClick={() => changePhoto(currentIndex - 1)}
            aria-label="Previous photo"
            className="absolute left-3 top-1/2 -translate-y-1/2 z-10 p-3 rounded-full bg-black/45 hover:bg-black/70 disabled:opacity-20 transition-transform active:scale-95"
          >
            <ChevronLeft className="w-6 h-6" />
          </button>
        )}
        <div
          className="w-full h-full flex items-center justify-center px-3 will-change-transform"
          style={{
            transform: `translate3d(${transform.tx + swipeOffsetX}px, ${transform.ty}px, 0) scale(${transform.scale})`,
            transformOrigin: '0 0',
            transition: swipeStartRef.current ? 'none' : 'transform 160ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          <div
            key={`photo-slide-${currentIndex}`}
            className={`w-full h-full flex items-center justify-center ${
              photoSlideDir === 'next'
                ? 'animate-page-slide-next'
                : photoSlideDir === 'prev'
                  ? 'animate-page-slide-prev'
                  : ''
            }`}
          >
            <img
              src={currentUrl}
              alt="Customer photo"
              draggable={false}
              className="max-w-full max-h-full object-contain select-none pointer-events-none transition-transform duration-200"
              style={{ transform: `rotate(${rotation}deg)` }}
            />
          </div>
        </div>
        {urls.length > 1 && (
          <button
            type="button"
            disabled={currentIndex === urls.length - 1}
            onClick={() => changePhoto(currentIndex + 1)}
            aria-label="Next photo"
            className="absolute right-3 top-1/2 -translate-y-1/2 z-10 p-3 rounded-full bg-black/45 hover:bg-black/70 disabled:opacity-20 transition-transform active:scale-95"
          >
            <ChevronRight className="w-6 h-6" />
          </button>
        )}
      </main>

      <footer className="shrink-0 flex items-center justify-center gap-3 px-4 py-4 bg-gradient-to-t from-black/80 to-transparent">
        <button
          type="button"
          onClick={() => zoomBy(-0.35)}
          title="Zoom out"
          aria-label="Zoom out photo"
          className="p-2.5 rounded-full bg-white/10 hover:bg-white/20"
        >
          <ZoomOut className="w-5 h-5" />
        </button>
        <span className="text-xs tabular-nums text-white/75 min-w-12 text-center">
          {Math.round(transform.scale * 100)}%
        </span>
        <button
          type="button"
          onClick={() => zoomBy(0.35)}
          title="Zoom in"
          aria-label="Zoom in photo"
          className="p-2.5 rounded-full bg-white/10 hover:bg-white/20"
        >
          <ZoomIn className="w-5 h-5" />
        </button>
        <button
          type="button"
          onClick={resetView}
          title="Reset view"
          className="px-3 py-2.5 rounded-full bg-white/10 hover:bg-white/20 text-xs"
        >
          Reset
        </button>
      </footer>
    </div>
  );
};

interface VideoViewerModalProps {
  url: string;
  onClose: () => void;
}

export const VideoViewerModal: React.FC<VideoViewerModalProps> = ({ url, onClose }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [playbackError, setPlaybackError] = useState('');

  useEffect(() => {
    const video = videoRef.current;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (!video) return;
      if (e.key === ' ') {
        e.preventDefault();
        if (video.paused) void video.play();
        else video.pause();
      }
      if (e.key === 'ArrowRight') video.currentTime = Math.min(video.duration || 0, video.currentTime + 10);
      if (e.key === 'ArrowLeft') video.currentTime = Math.max(0, video.currentTime - 10);
    };
    const onFullscreen = () => setIsFullscreen(Boolean(document.fullscreenElement));
    window.addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', onFullscreen);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFullscreen);
    };
  }, [onClose]);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      setPlaybackError('');
      void v
        .play()
        .catch((error: unknown) =>
          setPlaybackError(
            error instanceof Error
              ? error.message
              : 'Video playback failed. Tap play again or check the video format.'
          )
        );
    } else v.pause();
  };

  const toggleFullscreen = async () => {
    const v = videoRef.current;
    if (!v) return;
    try {
      if (!document.fullscreenElement) await v.parentElement?.requestFullscreen();
      else await document.exitFullscreen();
    } catch {
      /* Fullscreen may be unavailable in some WebViews. */
    }
  };

  const shareVideo = async () => {
    try {
      const response = await fetch(url);
      const blob = await response.blob();
      const ext = (blob.type || '').includes('mp4') ? 'mp4' : 'webm';
      await shareDocumentBlob(blob, `Video_${Date.now()}.${ext}`, blob.type || 'video/webm');
    } catch {
      // ignore cancelled share
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#09090B] text-white flex flex-col animate-modal-backdrop">
      <header className="shrink-0 flex items-center gap-2 sm:gap-3 px-4 py-3 bg-gradient-to-b from-black/80 to-transparent">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close video player"
          className="p-2 rounded-full hover:bg-white/10"
        >
          <X className="w-5 h-5" />
        </button>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold">Videos</p>
          <p className="text-[11px] text-white/60">Video player</p>
        </div>
        <button
          type="button"
          onClick={() => void shareVideo()}
          title="Share video"
          aria-label="Share video"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold transition-colors"
        >
          <Share2 className="w-4 h-4" />
          <span>Share</span>
        </button>
        <select
          aria-label="Playback speed"
          value={speed}
          onChange={(e) => {
            const n = Number(e.target.value);
            setSpeed(n);
            if (videoRef.current) videoRef.current.playbackRate = n;
          }}
          className="bg-white/10 border border-white/15 rounded-lg px-2 py-1.5 text-xs text-white"
        >
          {[0.5, 0.75, 1, 1.25, 1.5, 2].map((n) => (
            <option key={n} value={n} className="bg-[#202124]">
              {n}x
            </option>
          ))}
        </select>
      </header>
      <main className="flex-1 min-h-0 flex items-center justify-center bg-black p-2">
        <div className="relative w-full h-full flex items-center justify-center">
          <video
            ref={videoRef}
            src={url}
            controls
            playsInline
            preload="metadata"
            muted={false}
            onLoadedMetadata={(e) => {
              e.currentTarget.muted = false;
              e.currentTarget.volume = 1;
              setMuted(false);
              setPlaybackError('');
            }}
            onCanPlay={() => setPlaybackError('')}
            onError={(e) => {
              const code = e.currentTarget.error?.code;
              setPlaybackError(
                code === 4
                  ? 'This video format or audio codec is not supported by this Android device.'
                  : 'Unable to play this video. Check the file and try again.'
              );
              setPlaying(false);
            }}
            onPlay={() => {
              setPlaying(true);
              setPlaybackError('');
            }}
            onPause={() => setPlaying(false)}
            onVolumeChange={(e) => setMuted(e.currentTarget.muted || e.currentTarget.volume === 0)}
            className="max-w-full max-h-full w-full h-full object-contain"
          />
          {playbackError && (
            <div className="absolute bottom-4 left-3 right-3 mx-auto max-w-lg rounded-xl bg-black/85 border border-white/15 p-3 text-center text-xs text-red-200">
              {playbackError}
            </div>
          )}
          {!playing && !playbackError && (
            <button
              type="button"
              onClick={togglePlay}
              aria-label="Play video"
              className="absolute p-4 rounded-full bg-black/55 hover:bg-black/75"
            >
              <Play className="w-8 h-8 fill-current" />
            </button>
          )}
        </div>
      </main>
      <footer className="shrink-0 flex items-center justify-center gap-3 px-4 py-3 bg-gradient-to-t from-black/80 to-transparent">
        <button
          type="button"
          onClick={() => {
            const v = videoRef.current;
            if (v) v.currentTime = Math.max(0, v.currentTime - 10);
          }}
          title="Back 10 seconds"
          className="p-2.5 rounded-full bg-white/10 hover:bg-white/20"
        >
          <SkipBack className="w-5 h-5" />
        </button>
        <button
          type="button"
          onClick={togglePlay}
          title={playing ? 'Pause' : 'Play'}
          className="p-3 rounded-full bg-white text-black hover:bg-white/85"
        >
          {playing ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current" />}
        </button>
        <button
          type="button"
          onClick={() => {
            const v = videoRef.current;
            if (v) v.currentTime = Math.min(v.duration || 0, v.currentTime + 10);
          }}
          title="Forward 10 seconds"
          className="p-2.5 rounded-full bg-white/10 hover:bg-white/20"
        >
          <SkipForward className="w-5 h-5" />
        </button>
        <button
          type="button"
          onClick={() => {
            const v = videoRef.current;
            if (v) {
              v.muted = !v.muted;
              setMuted(v.muted);
            }
          }}
          title={muted ? 'Unmute' : 'Mute'}
          className="p-2.5 rounded-full bg-white/10 hover:bg-white/20"
        >
          {muted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
        </button>
        <button
          type="button"
          onClick={toggleFullscreen}
          title="Fullscreen"
          className="p-2.5 rounded-full bg-white/10 hover:bg-white/20"
        >
          {isFullscreen ? <Minimize className="w-5 h-5" /> : <Maximize className="w-5 h-5" />}
        </button>
      </footer>
    </div>
  );
};

interface DocumentViewerModalProps {
  url: string;
  mimeType: string;
  name: string;
  onClose: () => void;
  onEditPdf?: () => void;
}

export const DocumentViewerModal: React.FC<DocumentViewerModalProps> = ({
  url,
  mimeType,
  name,
  onClose,
  onEditPdf,
}) => {
  const isImage = mimeType.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(name);
  const isPdf = mimeType.toLowerCase().includes('pdf') || /\.pdf$/i.test(name);
  const pdfForwardedRef = useRef(false);
  useEffect(() => {
    if (isPdf && !pdfForwardedRef.current) {
      pdfForwardedRef.current = true;
      onEditPdf?.();
    }
  }, [isPdf, onEditPdf]);
  const [pdfDocument, setPdfDocument] = useState<any>(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [downloadError, setDownloadError] = useState('');
  const [shareStatus, setShareStatus] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [rendering, setRendering] = useState(false);

  // Interactive focal-point pinch zoom & pan state (shared for both PDF and image documents)
  const [transform, setTransform] = useState<ZoomTransform>({ ...IDENTITY_ZOOM_TRANSFORM });
  const [settledQualityScale, setSettledQualityScale] = useState(1);
  const [baseSize, setBaseSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [pageSlideDir, setPageSlideDir] = useState<'next' | 'prev' | null>(null);
  const [swipeOffsetX, setSwipeOffsetX] = useState(0);

  const stageRef = useRef<HTMLElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const transformRef = useRef<ZoomTransform>(transform);
  const pointersRef = useRef<Map<number, Point2D>>(new Map());
  const pinchRef = useRef<PinchGestureState | null>(null);
  const panRef = useRef<PanGestureState | null>(null);
  const swipeStartRef = useRef<Point2D | null>(null);
  const lastTapRef = useRef<number>(0);

  const goToPage = useCallback(
    (targetPage: number) => {
      if (!pdfDocument) return;
      const clamped = Math.min(pdfDocument.numPages, Math.max(1, Math.round(targetPage)));
      setSwipeOffsetX(0);
      setPageNumber((prev) => {
        if (clamped === prev) return prev;
        setPageSlideDir(clamped > prev ? 'next' : 'prev');
        return clamped;
      });
    },
    [pdfDocument]
  );

  useEffect(() => {
    transformRef.current = transform;
  }, [transform]);

  // Track stage container size for accurate fit-to-width & symmetric centering
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const syncSize = () => {
      setStageSize({
        width: Math.max(1, stage.clientWidth),
        height: Math.max(1, stage.clientHeight),
      });
    };
    syncSize();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncSize) : null;
    observer?.observe(stage);
    window.addEventListener('resize', syncSize);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', syncSize);
    };
  }, []);

  const getMetrics = useCallback((): ViewportMetrics => {
    const viewWidth = stageRef.current?.clientWidth || stageSize.width || 1;
    const viewHeight = stageRef.current?.clientHeight || stageSize.height || 1;
    const contentWidth = baseSize.width > 0 ? baseSize.width : viewWidth;
    const contentHeight = baseSize.height > 0 ? baseSize.height : viewHeight;
    return { viewWidth, viewHeight, contentWidth, contentHeight };
  }, [baseSize.height, baseSize.width, stageSize.height, stageSize.width]);

  const getLocalPoint = (clientX: number, clientY: number): Point2D => {
    const stage = stageRef.current;
    if (!stage) return { x: 0, y: 0 };
    const rect = stage.getBoundingClientRect();
    return { x: clientX - rect.left, y: clientY - rect.top };
  };

  const resetZoom = useCallback(
    (overrideSize?: { width: number; height: number }) => {
      const viewWidth = stageRef.current?.clientWidth || stageSize.width || 1;
      const viewHeight = stageRef.current?.clientHeight || stageSize.height || 1;
      const cw = overrideSize?.width || baseSize.width || viewWidth;
      const ch = overrideSize?.height || baseSize.height || viewHeight;
      const clamped = clampZoomTransform(
        { ...IDENTITY_ZOOM_TRANSFORM },
        { viewWidth, viewHeight, contentWidth: cw, contentHeight: ch },
        MIN_VIEWER_SCALE,
        MAX_VIEWER_SCALE
      );
      transformRef.current = clamped;
      setTransform(clamped);
    },
    [baseSize.height, baseSize.width, stageSize.height, stageSize.width]
  );

  const zoomBy = useCallback(
    (delta: number, focal?: Point2D) => {
      const metrics = getMetrics();
      const targetFocal = focal || { x: metrics.viewWidth / 2, y: metrics.viewHeight / 2 };
      setTransform((prev) => {
        const next = zoomAroundFocalPoint(
          prev,
          Number((prev.scale + delta).toFixed(2)),
          targetFocal,
          metrics,
          MIN_VIEWER_SCALE,
          MAX_VIEWER_SCALE
        );
        transformRef.current = next;
        return next;
      });
    },
    [getMetrics]
  );

  // Debounce high-resolution PDF re-rendering so pinch stays silky 60fps and text sharpens on settle
  useEffect(() => {
    if (!isPdf) return;
    const targetQuality = Math.min(3, Math.max(1, Number(transform.scale.toFixed(2))));
    if (Math.abs(targetQuality - settledQualityScale) < 0.15) return;
    const timer = window.setTimeout(() => {
      setSettledQualityScale(targetQuality);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [isPdf, transform.scale, settledQualityScale]);

  useEffect(() => {
    if (!isPdf || onEditPdf) return;
    let active = true;
    let loadedDocument: any = null;
    setLoading(true);
    setError('');
    setPdfDocument(null);
    setPageNumber(1);
    setPageSlideDir(null);
    setSwipeOffsetX(0);
    setSettledQualityScale(1);

    import('pdfjs-dist')
      .then(async (pdfjs: any) => {
        const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
        const task = pdfjs.getDocument({ url });
        loadedDocument = await task.promise;
        if (!active) {
          await loadedDocument.destroy();
          return;
        }
        setPdfDocument(loadedDocument);
        setLoading(false);
      })
      .catch((reason: unknown) => {
        if (!active) return;
        setError(reason instanceof Error ? reason.message : 'Unable to open this PDF');
        setLoading(false);
      });

    return () => {
      active = false;
      if (loadedDocument) void loadedDocument.destroy();
    };
  }, [url, isPdf]);

  // Reset zoom cleanly whenever switching PDF page or rotation
  useEffect(() => {
    if (!isPdf) return;
    setSettledQualityScale(1);
    resetZoom();
  }, [isPdf, pageNumber, rotation]);

  useEffect(() => {
    if (!pdfDocument || !canvasRef.current || stageSize.width <= 1) return;
    let cancelled = false;
    let renderTask: any = null;

    const drawPage = async () => {
      setRendering(true);
      setError('');
      try {
        const page = await pdfDocument.getPage(pageNumber);
        if (cancelled || !canvasRef.current) return;

        // Fit page width comfortably inside the viewport (with padding) at scale = 1
        const unscaledViewport = page.getViewport({ scale: 1, rotation });
        const maxDisplayWidth = Math.max(220, stageSize.width - 24);
        const maxDisplayHeight = Math.max(260, stageSize.height - 24);
        const fitWidthScale = maxDisplayWidth / unscaledViewport.width;
        const fitHeightScale = maxDisplayHeight / unscaledViewport.height;
        const fitScale = Math.min(fitWidthScale, Math.max(fitHeightScale, fitWidthScale * 0.85));
        const displayWidth = Math.round(unscaledViewport.width * fitScale);
        const displayHeight = Math.round(unscaledViewport.height * fitScale);

        const nextBaseSize = { width: displayWidth, height: displayHeight };
        setBaseSize((prev) =>
          prev.width === nextBaseSize.width && prev.height === nextBaseSize.height ? prev : nextBaseSize
        );
        setTransform((prev) => {
          const clamped = clampZoomTransform(
            prev,
            {
              viewWidth: stageSize.width,
              viewHeight: stageSize.height,
              contentWidth: displayWidth,
              contentHeight: displayHeight,
            },
            MIN_VIEWER_SCALE,
            MAX_VIEWER_SCALE
          );
          transformRef.current = clamped;
          return clamped;
        });

        const viewport = page.getViewport({ scale: fitScale, rotation });
        const canvas = canvasRef.current;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Canvas rendering is not supported on this device');

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const renderMultiplier = Math.min(3.5, dpr * settledQualityScale);
        canvas.width = Math.max(1, Math.floor(viewport.width * renderMultiplier));
        canvas.height = Math.max(1, Math.floor(viewport.height * renderMultiplier));
        canvas.style.width = `${displayWidth}px`;
        canvas.style.height = `${displayHeight}px`;

        renderTask = page.render({
          canvasContext: context,
          viewport,
          transform: renderMultiplier !== 1 ? [renderMultiplier, 0, 0, renderMultiplier, 0, 0] : null,
        });
        await renderTask.promise;
      } catch (reason: any) {
        if (!cancelled && reason?.name !== 'RenderingCancelledException') {
          setError(reason instanceof Error ? reason.message : 'Unable to render this PDF page');
        }
      } finally {
        if (!cancelled) setRendering(false);
      }
    };

    void drawPage();
    return () => {
      cancelled = true;
      if (renderTask) renderTask.cancel();
    };
  }, [pdfDocument, pageNumber, rotation, stageSize.width, stageSize.height, settledQualityScale]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key === 'ArrowLeft') goToPage(pageNumber - 1);
      if (event.key === 'ArrowRight' && pdfDocument) {
        goToPage(pageNumber + 1);
      }
      if (event.key === '+' || event.key === '=') zoomBy(0.35);
      if (event.key === '-') zoomBy(-0.35);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, pdfDocument, pageNumber, goToPage, zoomBy]);

  const handleStagePointerDown = (event: React.PointerEvent<HTMLElement>) => {
    if (!isPdf && !isImage) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if ((event.target as HTMLElement | null)?.closest('button')) return;

    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // ignore synthetic events
    }

    const pt = getLocalPoint(event.clientX, event.clientY);
    pointersRef.current.set(event.pointerId, pt);
    const currentTransform = transformRef.current;

    if (pointersRef.current.size >= 2) {
      panRef.current = null;
      swipeStartRef.current = null;
      setSwipeOffsetX(0);
      const entries = Array.from(pointersRef.current.entries());
      pinchRef.current = {
        startTransform: currentTransform,
        pointerA: entries[0][0],
        startA: entries[0][1],
        pointerB: entries[1][0],
        startB: entries[1][1],
      };
      return;
    }

    const now = Date.now();
    if (now - lastTapRef.current < 280) {
      lastTapRef.current = 0;
      const metrics = getMetrics();
      const next =
        currentTransform.scale > 1.05
          ? clampZoomTransform({ ...IDENTITY_ZOOM_TRANSFORM }, metrics, MIN_VIEWER_SCALE, MAX_VIEWER_SCALE)
          : zoomAroundFocalPoint(currentTransform, 2.25, pt, metrics, MIN_VIEWER_SCALE, MAX_VIEWER_SCALE);
      transformRef.current = next;
      setTransform(next);
      return;
    }
    lastTapRef.current = now;

    const metrics = getMetrics();
    const canPan =
      currentTransform.scale > 1.01 ||
      metrics.contentWidth * currentTransform.scale > metrics.viewWidth + 1 ||
      metrics.contentHeight * currentTransform.scale > metrics.viewHeight + 1;

    if (canPan) {
      panRef.current = {
        pointerId: event.pointerId,
        startTransform: currentTransform,
        startPoint: pt,
      };
    } else if (isPdf && pdfDocument?.numPages > 1) {
      swipeStartRef.current = pt;
    }
  };

  const handleStagePointerMove = (event: React.PointerEvent<HTMLElement>) => {
    if (!isPdf && !isImage) return;
    const pt = getLocalPoint(event.clientX, event.clientY);
    if (pointersRef.current.has(event.pointerId)) {
      pointersRef.current.set(event.pointerId, pt);
    }

    if (pinchRef.current && pointersRef.current.size >= 2) {
      const a = pointersRef.current.get(pinchRef.current.pointerA);
      const b = pointersRef.current.get(pinchRef.current.pointerB);
      if (a && b) {
        const next = applyPinchGesture(
          pinchRef.current.startTransform,
          pinchRef.current.startA,
          pinchRef.current.startB,
          a,
          b,
          getMetrics(),
          MIN_VIEWER_SCALE,
          MAX_VIEWER_SCALE
        );
        transformRef.current = next;
        setTransform(next);
      }
      return;
    }

    if (panRef.current && panRef.current.pointerId === event.pointerId) {
      const next = applyPanGesture(
        panRef.current.startTransform,
        panRef.current.startPoint,
        pt,
        getMetrics(),
        MIN_VIEWER_SCALE,
        MAX_VIEWER_SCALE
      );
      transformRef.current = next;
      setTransform(next);
      return;
    }

    if (swipeStartRef.current && isPdf && pdfDocument?.numPages > 1 && transformRef.current.scale <= 1.02) {
      const dx = pt.x - swipeStartRef.current.x;
      const dy = pt.y - swipeStartRef.current.y;
      if (Math.abs(dx) > Math.abs(dy)) {
        const atEdge = (dx > 0 && pageNumber <= 1) || (dx < 0 && pageNumber >= pdfDocument.numPages);
        setSwipeOffsetX(atEdge ? dx * 0.22 : Math.max(-180, Math.min(180, dx * 0.72)));
      }
    }
  };

  const handleStagePointerEnd = (event: React.PointerEvent<HTMLElement>) => {
    if (!isPdf && !isImage) return;
    const pt = getLocalPoint(event.clientX, event.clientY);
    pointersRef.current.delete(event.pointerId);

    if (pinchRef.current && pointersRef.current.size < 2) {
      pinchRef.current = null;
    }
    if (panRef.current && panRef.current.pointerId === event.pointerId) {
      panRef.current = null;
    }
    if (swipeStartRef.current && isPdf && pdfDocument && transformRef.current.scale <= 1.02 && pointersRef.current.size === 0) {
      const dx = pt.x - swipeStartRef.current.x;
      const dy = pt.y - swipeStartRef.current.y;
      if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy)) {
        if (dx < 0 && pageNumber < pdfDocument.numPages) goToPage(pageNumber + 1);
        else if (dx > 0 && pageNumber > 1) goToPage(pageNumber - 1);
        else setSwipeOffsetX(0);
      } else {
        setSwipeOffsetX(0);
      }
    } else {
      setSwipeOffsetX(0);
    }
    swipeStartRef.current = null;
  };

  const handleStageWheel = (event: React.WheelEvent<HTMLElement>) => {
    if (!isPdf && !isImage) return;
    event.preventDefault();
    zoomBy(event.deltaY < 0 ? 0.25 : -0.25, getLocalPoint(event.clientX, event.clientY));
  };

  const downloadFile = async () => {
    if (downloading) return;
    setDownloading(true);
    setDownloadError('');
    setShareStatus('');
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error('Could not read the document for download');
      const blob = await response.blob();
      const fileName = name || 'Scanned_Document.pdf';
      await downloadDocumentBlob(
        blob,
        fileName,
        mimeType || blob.type || (isPdf ? 'application/pdf' : 'application/octet-stream')
      );
      setShareStatus('Document downloaded');
      window.setTimeout(() => setShareStatus(''), 2500);
    } catch (reason) {
      setDownloadError(reason instanceof Error ? reason.message : 'Could not download this document');
    } finally {
      setDownloading(false);
    }
  };

  const shareFile = async () => {
    if (sharing) return;
    setSharing(true);
    setDownloadError('');
    setShareStatus('');
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error('Could not read the document for sharing');
      const blob = await response.blob();
      const fileName = name || 'Scanned_Document.pdf';
      const outcome = await shareDocumentBlob(
        blob,
        fileName,
        mimeType || blob.type || (isPdf ? 'application/pdf' : 'application/octet-stream')
      );
      if (outcome === 'downloaded') {
        setShareStatus('Saved to device — ready to share');
        window.setTimeout(() => setShareStatus(''), 3000);
      }
    } catch (reason) {
      setDownloadError(reason instanceof Error ? reason.message : 'Could not share this document');
    } finally {
      setSharing(false);
    }
  };

  // Never render the legacy PDF preview. All PDFs are opened in PdfEditorModal.
  if (isPdf) return null;

  return (
    <div className="fixed inset-0 z-50 bg-[#202124] flex items-center justify-center animate-modal-backdrop">
      <div className="w-full h-full flex flex-col overflow-hidden bg-[#F1F3F4]">
        <header className="h-14 shrink-0 bg-[#0F172A] text-white flex items-center gap-2 sm:gap-3 px-3 sm:px-5 shadow-md">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close viewer"
            className="p-2 rounded-full hover:bg-white/10"
          >
            <X className="w-5 h-5" />
          </button>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium truncate">{name}</p>
            <p className="text-[10px] text-white/60">
              {isPdf
                ? pdfDocument?.numPages > 1
                  ? 'PDF · Swipe page · Pinch to zoom'
                  : 'PDF document · Pinch to zoom'
                : 'Document preview · Pinch to zoom'}
            </p>
          </div>
          {isPdf && onEditPdf && (
            <button
              type="button"
              onClick={onEditPdf}
              disabled={!pdfDocument || loading || rendering}
              title="Edit PDF"
              aria-label="Edit PDF"
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 border border-white/15 text-white text-xs font-semibold disabled:opacity-40 whitespace-nowrap shrink-0 transition-colors"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Edit PDF</span>
              <span className="sm:hidden">Edit</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void shareFile()}
            disabled={sharing}
            title={sharing ? 'Preparing share…' : 'Share document'}
            aria-label="Share document"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold disabled:opacity-50 transition-colors"
          >
            <Share2 className="w-4 h-4" />
            <span>Share</span>
          </button>
          <button
            type="button"
            onClick={() => void downloadFile()}
            disabled={downloading}
            title={downloading ? 'Saving…' : 'Download'}
            aria-label="Download document"
            className="p-2 rounded-full hover:bg-white/10 disabled:opacity-50"
          >
            <Download className="w-5 h-5" />
          </button>
        </header>

        {(isPdf || isImage) && (
          <div className="min-h-11 shrink-0 bg-[#1E293B] text-white flex items-center justify-center gap-1 sm:gap-2.5 px-2 py-1.5 overflow-x-auto">
            {isPdf && (
              <>
                <button
                  type="button"
                  disabled={!pdfDocument || pageNumber <= 1}
                  onClick={() => goToPage(pageNumber - 1)}
                  aria-label="Previous page"
                  className="p-1.5 rounded-lg hover:bg-white/10 disabled:opacity-30 shrink-0 transition-transform active:scale-90"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <div className="flex items-center gap-1 text-xs shrink-0">
                  <input
                    aria-label="Page number"
                    type="number"
                    min={1}
                    max={pdfDocument?.numPages || 1}
                    value={pageNumber}
                    onChange={(event) => {
                      const value = Number(event.target.value);
                      if (Number.isFinite(value) && pdfDocument) {
                        goToPage(value);
                      }
                    }}
                    className="w-9 rounded bg-[#0F172A] border border-white/20 px-1 py-0.5 text-center text-xs text-white"
                  />
                  <span className="text-white/70">/ {pdfDocument?.numPages || '—'}</span>
                </div>
                <button
                  type="button"
                  disabled={!pdfDocument || pageNumber >= pdfDocument.numPages}
                  onClick={() => goToPage(pageNumber + 1)}
                  aria-label="Next page"
                  className="p-1.5 rounded-lg hover:bg-white/10 disabled:opacity-30 shrink-0 transition-transform active:scale-90"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <span className="h-4 w-px bg-white/20 mx-0.5 shrink-0" />
              </>
            )}

            <button
              type="button"
              disabled={(isPdf && !pdfDocument) || transform.scale <= MIN_VIEWER_SCALE}
              onClick={() => zoomBy(-0.35)}
              title="Zoom out"
              aria-label="Zoom out document"
              className="p-1.5 rounded-lg hover:bg-white/10 disabled:opacity-30 shrink-0"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <span
              data-testid="doc-viewer-zoom"
              className="text-xs tabular-nums min-w-10 text-center font-semibold shrink-0"
            >
              {Math.round(transform.scale * 100)}%
            </span>
            <button
              type="button"
              disabled={(isPdf && !pdfDocument) || transform.scale >= MAX_VIEWER_SCALE}
              onClick={() => zoomBy(0.35)}
              title="Zoom in"
              aria-label="Zoom in document"
              className="p-1.5 rounded-lg hover:bg-white/10 disabled:opacity-30 shrink-0"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            {transform.scale > 1.01 && (
              <button
                type="button"
                onClick={() => resetZoom()}
                title="Reset zoom"
                aria-label="Reset document zoom"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-semibold shrink-0"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>
            )}
            {isPdf && (
              <button
                type="button"
                disabled={!pdfDocument}
                onClick={() => setRotation((r) => (r + 90) % 360)}
                title="Rotate page"
                aria-label="Rotate page"
                className="p-1.5 rounded-lg hover:bg-white/10 disabled:opacity-30 shrink-0"
              >
                <RotateCw className="w-4 h-4" />
              </button>
            )}
          </div>
        )}

        {downloadError && (
          <div role="status" className="shrink-0 px-4 py-2 bg-[#FEF2F2] text-[#B91C1C] text-xs text-center">
            {downloadError}
          </div>
        )}
        {shareStatus && !downloadError && (
          <div
            role="status"
            className="shrink-0 px-4 py-2 bg-[#ECFDF5] text-[#047857] text-xs font-medium text-center"
          >
            {shareStatus}
          </div>
        )}

        <main
          ref={stageRef}
          data-testid="doc-viewer-stage"
          data-scale={transform.scale}
          data-tx={transform.tx}
          data-ty={transform.ty}
          data-page-num={pageNumber}
          data-slide-dir={pageSlideDir || ''}
          className={`relative flex-1 min-h-0 overflow-hidden bg-[#E5E7EB] ${
            isPdf || isImage ? 'touch-none select-none' : 'overflow-auto p-3 sm:p-6'
          }`}
          onPointerDown={handleStagePointerDown}
          onPointerMove={handleStagePointerMove}
          onPointerUp={handleStagePointerEnd}
          onPointerCancel={handleStagePointerEnd}
          onWheel={handleStageWheel}
        >
          {isImage ? (
            <div
              className="w-full h-full flex items-center justify-center p-3 will-change-transform"
              style={{
                transform: `translate3d(${transform.tx}px, ${transform.ty}px, 0) scale(${transform.scale})`,
                transformOrigin: '0 0',
              }}
            >
              <img
                src={url}
                alt={name}
                draggable={false}
                onLoad={() => {
                  const w = stageRef.current?.clientWidth || stageSize.width || 1;
                  const h = stageRef.current?.clientHeight || stageSize.height || 1;
                  setBaseSize({ width: w, height: h });
                  resetZoom({ width: w, height: h });
                }}
                className="max-w-full max-h-full object-contain bg-white shadow-lg pointer-events-none select-none animate-modal-pop"
              />
            </div>
          ) : isPdf ? (
            <>
              {(loading || rendering) && (
                <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-20 text-xs text-[#475467] bg-white/95 border border-[#E4E7EC] rounded-full px-3.5 py-1.5 shadow-sm">
                  {loading ? 'Opening PDF…' : 'Rendering crisp page…'}
                </div>
              )}
              {error ? (
                <div className="w-full h-full flex items-center justify-center p-4">
                  <div className="max-w-md bg-white rounded-2xl border border-[#E4E7EC] p-5 text-center shadow-sm">
                    <p className="text-sm font-semibold text-[#B91C1C]">Could not open PDF</p>
                    <p className="text-xs text-[#667085] mt-2 break-words">{error}</p>
                    <button
                      type="button"
                      onClick={downloadFile}
                      className="mt-4 px-4 py-2 rounded-lg bg-[#0F766E] text-white text-xs font-semibold"
                    >
                      Download PDF
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  className="absolute top-0 left-0 will-change-transform"
                  style={{
                    transform: `translate3d(${transform.tx + swipeOffsetX}px, ${transform.ty}px, 0) scale(${transform.scale})`,
                    transformOrigin: '0 0',
                    transition:
                      swipeStartRef.current || pinchRef.current || panRef.current
                        ? 'none'
                        : 'transform 160ms cubic-bezier(0.22, 1, 0.36, 1)',
                  }}
                >
                  <div
                    key={`pdf-page-${pageNumber}`}
                    data-testid="pdf-page-slide-wrapper"
                    className={
                      pageSlideDir === 'next'
                        ? 'animate-page-slide-next'
                        : pageSlideDir === 'prev'
                          ? 'animate-page-slide-prev'
                          : ''
                    }
                  >
                    <canvas ref={canvasRef} className="block bg-white shadow-lg rounded-sm" />
                  </div>
                </div>
              )}
            </>
          ) : (
            <iframe src={url} title={name} className="w-full h-full rounded-lg bg-white border border-[#DADCE0]" />
          )}
        </main>
      </div>
    </div>
  );
};
