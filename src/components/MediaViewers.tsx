import React, { useCallback, useEffect, useRef, useState } from 'react';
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
  Minimize2,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { downloadDocumentBlob, shareDocumentBlob } from '../utils/documentShare';
import {
  formatSavedFolderMessage,
  type DownloadFolderContext,
} from '../utils/customerFolderPath';
import { formatFileSize } from '../utils/mediaCompression';
import { BACK_PRIORITY, useBackHandler } from '../utils/backNavigation';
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
import { DocumentSwitcherBar } from './DocumentSwitcherBar';
import {
  canStepDocument,
  getAdjacentDocumentIndex,
  type DocumentPreviewPlaylist,
} from '../utils/multiDocumentNav';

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
  fileNames?: string[];
  sizes?: (number | undefined)[];
  currentIndex: number;
  folderContext?: DownloadFolderContext;
  onChangeIndex: (idx: number) => void;
  onReducePhotoSize?: (idx: number) => void;
  onClose: () => void;
}

export const PhotoViewerModal: React.FC<PhotoViewerModalProps> = ({
  urls,
  fileNames,
  sizes,
  currentIndex,
  folderContext,
  onChangeIndex,
  onReducePhotoSize,
  onClose,
}) => {
  const [transform, setTransform] = useState<ZoomTransform>({ ...IDENTITY_ZOOM_TRANSFORM });
  const transformRef = useRef<ZoomTransform>(transform);
  const [rotation, setRotation] = useState(0);
  const [showControls, setShowControls] = useState(true);
  const [photoSlideDir, setPhotoSlideDir] = useState<'next' | 'prev' | null>(null);
  const [swipeOffsetX, setSwipeOffsetX] = useState(0);
  const [downloadNotice, setDownloadNotice] = useState('');
  const stageRef = useRef<HTMLElement | null>(null);
  const pointersRef = useRef<Map<number, Point2D>>(new Map());
  const pinchRef = useRef<PinchGestureState | null>(null);
  const panRef = useRef<PanGestureState | null>(null);
  const swipeStartRef = useRef<Point2D | null>(null);
  const lastTapRef = useRef<number>(0);
  const currentUrl = urls[currentIndex];

  const commitTransform = useCallback((next: ZoomTransform) => {
    transformRef.current = next;
    setTransform(next);
  }, []);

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
    commitTransform({ ...IDENTITY_ZOOM_TRANSFORM });
    setRotation(0);
    setSwipeOffsetX(0);
  }, [commitTransform]);

  const zoomBy = useCallback(
    (delta: number, focal?: Point2D) => {
      const metrics = getMetrics();
      const targetFocal = focal || { x: metrics.viewWidth / 2, y: metrics.viewHeight / 2 };
      const prev = transformRef.current;
      const next = zoomAroundFocalPoint(
        prev,
        Number((prev.scale + delta).toFixed(2)),
        targetFocal,
        metrics,
        MIN_VIEWER_SCALE,
        MAX_VIEWER_SCALE
      );
      commitTransform(next);
    },
    [commitTransform, getMetrics]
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

  useBackHandler(BACK_PRIORITY.VIEWER, () => {
    onClose();
    return true;
  });

  if (!currentUrl) return null;

  const downloadPhoto = async () => {
    const fileName = fileNames?.[currentIndex] || `Photo-${currentIndex + 1}.jpg`;
    try {
      const response = await fetch(currentUrl);
      const blob = await response.blob();
      const result = await downloadDocumentBlob(
        blob,
        fileName,
        blob.type || 'image/jpeg',
        folderContext
      );
      setDownloadNotice(formatSavedFolderMessage(result.destination, result.folderPath));
      window.setTimeout(() => setDownloadNotice(''), 2800);
    } catch {
      const a = document.createElement('a');
      a.href = currentUrl;
      a.download = fileName;
      a.rel = 'noopener';
      a.click();
    }
  };

  const sharePhoto = async () => {
    const fileName = fileNames?.[currentIndex] || `Photo-${currentIndex + 1}.jpg`;
    try {
      const response = await fetch(currentUrl);
      const blob = await response.blob();
      await shareDocumentBlob(blob, fileName, blob.type || 'image/jpeg', folderContext);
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
        startTransform: transformRef.current,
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
      const prev = transformRef.current;
      commitTransform(
        prev.scale > 1.05
          ? { ...IDENTITY_ZOOM_TRANSFORM }
          : zoomAroundFocalPoint(prev, 2.25, pt, metrics, MIN_VIEWER_SCALE, MAX_VIEWER_SCALE)
      );
      return;
    }
    lastTapRef.current = now;

    if (transformRef.current.scale > 1.01) {
      panRef.current = {
        pointerId: event.pointerId,
        startTransform: transformRef.current,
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
        commitTransform(next);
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
      commitTransform(next);
      return;
    }

    if (swipeStartRef.current && transformRef.current.scale <= 1.02 && urls.length > 1) {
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
          <p className="text-[11px] text-white/60 font-mono-nums">
            {currentIndex + 1} of {urls.length}
            {sizes?.[currentIndex] != null ? ` · ${formatFileSize(sizes[currentIndex] as number)}` : ''}
          </p>
        </div>
        {onReducePhotoSize && (
          <button
            type="button"
            onClick={() => onReducePhotoSize(currentIndex)}
            title="Reduce photo size"
            aria-label="Reduce photo size"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-semibold transition-colors"
          >
            <Minimize2 className="w-4 h-4" />
            <span className="hidden sm:inline">Reduce Size</span>
          </button>
        )}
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
          data-testid="photo-viewer-download-btn"
          onClick={() => void downloadPhoto()}
          title="Download photo"
          aria-label="Download photo"
          className="p-2 rounded-full hover:bg-white/10"
        >
          <Download className="w-5 h-5" />
        </button>
      </header>
      {downloadNotice && (
        <div
          data-testid="photo-viewer-download-status"
          className="fixed top-16 left-1/2 -translate-x-1/2 z-30 max-w-[90vw] px-3.5 py-2 rounded-xl bg-[#0F766E] text-white text-xs font-semibold shadow-lg text-center"
        >
          {downloadNotice}
        </div>
      )}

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
            transition:
              pinchRef.current || panRef.current || swipeStartRef.current
                ? 'none'
                : 'transform 160ms cubic-bezier(0.22, 1, 0.36, 1)',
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
  fileName?: string;
  folderContext?: DownloadFolderContext;
  onClose: () => void;
}

export const VideoViewerModal: React.FC<VideoViewerModalProps> = ({
  url,
  fileName,
  folderContext,
  onClose,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [playbackError, setPlaybackError] = useState('');
  const [downloadingVideo, setDownloadingVideo] = useState(false);
  const [videoNotice, setVideoNotice] = useState('');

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

  useBackHandler(BACK_PRIORITY.VIEWER, () => {
    onClose();
    return true;
  });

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

  const downloadVideo = async () => {
    if (downloadingVideo) return;
    setDownloadingVideo(true);
    try {
      const response = await fetch(url);
      const blob = await response.blob();
      const ext = (blob.type || '').includes('mp4') ? 'mp4' : 'webm';
      const targetName = fileName || `Video_${Date.now()}.${ext}`;
      const result = await downloadDocumentBlob(
        blob,
        targetName,
        blob.type || 'video/webm',
        folderContext
      );
      setVideoNotice(formatSavedFolderMessage(result.destination, result.folderPath));
      window.setTimeout(() => setVideoNotice(''), 2800);
    } catch (error) {
      setVideoNotice(error instanceof Error ? error.message : 'Could not download this video.');
      window.setTimeout(() => setVideoNotice(''), 3000);
    } finally {
      setDownloadingVideo(false);
    }
  };

  const shareVideo = async () => {
    try {
      const response = await fetch(url);
      const blob = await response.blob();
      const ext = (blob.type || '').includes('mp4') ? 'mp4' : 'webm';
      const targetName = fileName || `Video_${Date.now()}.${ext}`;
      await shareDocumentBlob(blob, targetName, blob.type || 'video/webm', folderContext);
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
          <p className="text-sm font-semibold truncate">{fileName || 'Videos'}</p>
          <p className="text-[11px] text-white/60">Video player</p>
        </div>
        <button
          type="button"
          data-testid="video-viewer-download-btn"
          disabled={downloadingVideo}
          onClick={() => void downloadVideo()}
          title="Download video to File Manager"
          aria-label="Download video"
          className="p-2 rounded-full hover:bg-white/10 disabled:opacity-50"
        >
          <Download className="w-5 h-5" />
        </button>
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
      {videoNotice && (
        <div
          data-testid="video-viewer-download-status"
          className="mx-auto mt-1 mb-1 max-w-[90vw] px-3.5 py-1.5 rounded-xl bg-[#0F766E] text-white text-xs font-semibold text-center"
        >
          {videoNotice}
        </div>
      )}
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
  folderContext?: DownloadFolderContext;
  playlist?: DocumentPreviewPlaylist;
  onSelectPlaylistIndex?: (index: number) => void;
  switching?: boolean;
  onClose: () => void;
}

export const DocumentViewerModal: React.FC<DocumentViewerModalProps> = ({
  url,
  mimeType,
  name,
  folderContext,
  playlist,
  onSelectPlaylistIndex,
  switching = false,
  onClose,
}) => {
  const isImage = mimeType.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(name);
  const [downloadError, setDownloadError] = useState('');
  const [shareStatus, setShareStatus] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [swipeOffsetX, setSwipeOffsetX] = useState(0);
  const swipeStartRef = useRef<Point2D | null>(null);
  const hasPlaylist = Boolean(playlist && playlist.files.length > 1 && onSelectPlaylistIndex);

  // Interactive focal-point pinch zoom & pan state for image documents
  const [transform, setTransform] = useState<ZoomTransform>({ ...IDENTITY_ZOOM_TRANSFORM });
  const [baseSize, setBaseSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });

  const stageRef = useRef<HTMLElement | null>(null);
  const transformRef = useRef<ZoomTransform>(transform);
  const pointersRef = useRef<Map<number, Point2D>>(new Map());
  const pinchRef = useRef<PinchGestureState | null>(null);
  const panRef = useRef<PanGestureState | null>(null);
  const lastTapRef = useRef<number>(0);

  useEffect(() => {
    transformRef.current = transform;
  }, [transform]);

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

  useEffect(() => {
    setSwipeOffsetX(0);
    setDownloadError('');
    setShareStatus('');
  }, [url]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key === '+' || event.key === '=') zoomBy(0.35);
      if (event.key === '-') zoomBy(-0.35);
      if (hasPlaylist && playlist && onSelectPlaylistIndex && !switching) {
        if (
          event.key === 'ArrowRight' &&
          canStepDocument(playlist.activeIndex, playlist.files.length, 'next')
        ) {
          onSelectPlaylistIndex(
            getAdjacentDocumentIndex(playlist.activeIndex, playlist.files.length, 'next')
          );
        } else if (
          event.key === 'ArrowLeft' &&
          canStepDocument(playlist.activeIndex, playlist.files.length, 'prev')
        ) {
          onSelectPlaylistIndex(
            getAdjacentDocumentIndex(playlist.activeIndex, playlist.files.length, 'prev')
          );
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hasPlaylist, onClose, onSelectPlaylistIndex, playlist, switching, zoomBy]);

  useBackHandler(BACK_PRIORITY.VIEWER, () => {
    onClose();
    return true;
  });

  const handleStagePointerDown = (event: React.PointerEvent<HTMLElement>) => {
    if (!isImage) return;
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

    if (currentTransform.scale > 1.01) {
      panRef.current = {
        pointerId: event.pointerId,
        startTransform: currentTransform,
        startPoint: pt,
      };
    } else if (hasPlaylist) {
      swipeStartRef.current = pt;
    }
  };

  const handleStagePointerMove = (event: React.PointerEvent<HTMLElement>) => {
    if (!isImage) return;
    const pt = getLocalPoint(event.clientX, event.clientY);
    if (pointersRef.current.has(event.pointerId)) {
      pointersRef.current.set(event.pointerId, pt);
    }

    if (pinchRef.current && pointersRef.current.size >= 2) {
      swipeStartRef.current = null;
      setSwipeOffsetX(0);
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

    if (
      swipeStartRef.current &&
      transformRef.current.scale <= 1.02 &&
      hasPlaylist &&
      playlist
    ) {
      const dx = pt.x - swipeStartRef.current.x;
      const dy = pt.y - swipeStartRef.current.y;
      if (Math.abs(dx) > Math.abs(dy)) {
        const atEdge =
          (dx > 0 && !canStepDocument(playlist.activeIndex, playlist.files.length, 'prev')) ||
          (dx < 0 && !canStepDocument(playlist.activeIndex, playlist.files.length, 'next'));
        setSwipeOffsetX(atEdge ? dx * 0.22 : Math.max(-160, Math.min(160, dx * 0.65)));
      }
    }
  };

  const handleStagePointerEnd = (event: React.PointerEvent<HTMLElement>) => {
    if (!isImage) return;
    const pt = getLocalPoint(event.clientX, event.clientY);
    pointersRef.current.delete(event.pointerId);
    if (pinchRef.current && pointersRef.current.size < 2) {
      pinchRef.current = null;
    }
    if (panRef.current && panRef.current.pointerId === event.pointerId) {
      panRef.current = null;
    }
    if (
      swipeStartRef.current &&
      transformRef.current.scale <= 1.02 &&
      pointersRef.current.size === 0 &&
      hasPlaylist &&
      playlist &&
      onSelectPlaylistIndex &&
      !switching
    ) {
      const dx = pt.x - swipeStartRef.current.x;
      const dy = pt.y - swipeStartRef.current.y;
      if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy)) {
        if (dx < 0 && canStepDocument(playlist.activeIndex, playlist.files.length, 'next')) {
          onSelectPlaylistIndex(
            getAdjacentDocumentIndex(playlist.activeIndex, playlist.files.length, 'next')
          );
        } else if (dx > 0 && canStepDocument(playlist.activeIndex, playlist.files.length, 'prev')) {
          onSelectPlaylistIndex(
            getAdjacentDocumentIndex(playlist.activeIndex, playlist.files.length, 'prev')
          );
        }
      }
    }
    swipeStartRef.current = null;
    setSwipeOffsetX(0);
  };

  const handleStageWheel = (event: React.WheelEvent<HTMLElement>) => {
    if (!isImage) return;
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
      const fileName = name || 'Document';
      const result = await downloadDocumentBlob(
        blob,
        fileName,
        mimeType || blob.type || 'application/octet-stream',
        folderContext
      );
      setShareStatus(formatSavedFolderMessage(result.destination, result.folderPath));
      window.setTimeout(() => setShareStatus(''), 2800);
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
      const fileName = name || 'Document';
      const outcome = await shareDocumentBlob(
        blob,
        fileName,
        mimeType || blob.type || 'application/octet-stream',
        folderContext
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
            <p className="text-[10px] text-white/60 truncate">
              {hasPlaylist && playlist
                ? `${playlist.docTitle} · File ${playlist.activeIndex + 1} of ${playlist.files.length} · Swipe or tap bar to switch`
                : 'Document preview · Pinch to zoom'}
            </p>
          </div>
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
            title={downloading ? 'Saving…' : 'Download to File Manager'}
            aria-label="Download document to File Manager"
            className="p-2 rounded-full hover:bg-white/10 disabled:opacity-50"
          >
            <Download className="w-5 h-5" />
          </button>
        </header>

        {hasPlaylist && playlist && onSelectPlaylistIndex && (
          <DocumentSwitcherBar
            docTitle={playlist.docTitle}
            files={playlist.files}
            activeIndex={playlist.activeIndex}
            loading={switching}
            onSelectIndex={onSelectPlaylistIndex}
          />
        )}

        {isImage && (
          <div className="min-h-11 shrink-0 bg-[#1E293B] text-white flex items-center justify-center gap-1 sm:gap-2.5 px-2 py-1.5 overflow-x-auto">
            <button
              type="button"
              disabled={transform.scale <= MIN_VIEWER_SCALE}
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
              disabled={transform.scale >= MAX_VIEWER_SCALE}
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
          className={`relative flex-1 min-h-0 overflow-hidden bg-[#E5E7EB] ${
            isImage ? 'touch-none select-none' : 'overflow-auto p-3 sm:p-6'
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
                transform: `translate3d(${transform.tx + swipeOffsetX}px, ${transform.ty}px, 0) scale(${transform.scale})`,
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
          ) : /^(blob:|https?:)/i.test(url) ? (
            <iframe
              src={url}
              title={name}
              sandbox="allow-same-origin"
              className="w-full h-full rounded-lg bg-white border border-[#DADCE0]"
            />
          ) : (
            <div className="w-full h-full rounded-lg bg-white border border-[#DADCE0] flex items-center justify-center p-6 text-sm text-[#667085]">
              Preview unavailable for this file format. Use Download to open it on your device.
            </div>
          )}
        </main>
      </div>
    </div>
  );
};
