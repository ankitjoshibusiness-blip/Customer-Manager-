import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft, ChevronRight, Download, RotateCw, Share2, X, ZoomIn, ZoomOut,
  Play, Pause, Volume2, VolumeX, Maximize, Minimize, SkipBack, SkipForward,
} from 'lucide-react';
import { downloadDocumentBlob, shareDocumentBlob } from '../utils/documentShare';

declare global {
  interface Window {
    AndroidFileDownloader?: {
      saveBase64File: (base64: string, fileName: string, mimeType: string) => boolean;
      shareBase64File?: (base64: string, fileName: string, mimeType: string) => boolean;
    };
  }
}

interface PhotoViewerModalProps {
  urls: string[];
  currentIndex: number;
  onChangeIndex: (idx: number) => void;
  onClose: () => void;
}

export const PhotoViewerModal: React.FC<PhotoViewerModalProps> = ({
  urls, currentIndex, onChangeIndex, onClose,
}) => {
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [showControls, setShowControls] = useState(true);
  const touchStart = useRef<{x:number;y:number}|null>(null);
  const currentUrl = urls[currentIndex];

  useEffect(() => {
    setZoom(1);
    setRotation(0);
  }, [currentIndex, currentUrl]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft' && currentIndex > 0) onChangeIndex(currentIndex - 1);
      if (e.key === 'ArrowRight' && currentIndex < urls.length - 1) onChangeIndex(currentIndex + 1);
      if (e.key === '+' || e.key === '=') setZoom((z) => Math.min(5, z + 0.25));
      if (e.key === '-') setZoom((z) => Math.max(0.5, z - 0.25));
      if (e.key.toLowerCase() === 'r') setRotation((r) => (r + 90) % 360);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [currentIndex, urls.length, onChangeIndex, onClose]);

  if (!currentUrl) return null;
  const downloadPhoto = () => {
    const a = document.createElement('a');
    a.href = currentUrl;
    a.download = `Photo-${currentIndex + 1}.jpg`;
    a.rel = 'noopener';
    a.click();
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#09090B] text-white flex flex-col" onMouseMove={() => setShowControls(true)}>
      <header className={`shrink-0 flex items-center gap-3 px-4 py-3 bg-gradient-to-b from-black/80 to-transparent transition-opacity ${showControls ? 'opacity-100' : 'opacity-60'}`}>
        <button type="button" onClick={onClose} aria-label="Close photo viewer" className="p-2 rounded-full hover:bg-white/10"><X className="w-5 h-5" /></button>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold">Photos</p>
          <p className="text-[11px] text-white/60">{currentIndex + 1} of {urls.length}</p>
        </div>
        <button type="button" onClick={() => setRotation((r) => (r + 90) % 360)} title="Rotate" className="p-2 rounded-full hover:bg-white/10"><RotateCw className="w-5 h-5" /></button>
        <button type="button" onClick={downloadPhoto} title="Download photo" className="p-2 rounded-full hover:bg-white/10"><Download className="w-5 h-5" /></button>
      </header>

      <main
        className="relative flex-1 min-h-0 flex items-center justify-center overflow-hidden px-3"
        onDoubleClick={() => setZoom((z) => z > 1 ? 1 : 2)}
        onWheel={(e) => setZoom((z) => Math.max(0.5, Math.min(5, z + (e.deltaY < 0 ? 0.15 : -0.15))))}
        onTouchStart={(e) => { const t=e.touches[0]; touchStart.current={x:t.clientX,y:t.clientY}; }}
        onTouchEnd={(e) => {
          if (!touchStart.current || zoom > 1) return;
          const dx=e.changedTouches[0].clientX-touchStart.current.x;
          const dy=e.changedTouches[0].clientY-touchStart.current.y;
          if (Math.abs(dx)>65 && Math.abs(dx)>Math.abs(dy)) {
            if (dx<0 && currentIndex<urls.length-1) onChangeIndex(currentIndex+1);
            if (dx>0 && currentIndex>0) onChangeIndex(currentIndex-1);
          }
          touchStart.current=null;
        }}
      >
        {urls.length > 1 && <button type="button" disabled={currentIndex===0} onClick={() => onChangeIndex(currentIndex-1)} aria-label="Previous photo" className="absolute left-3 z-10 p-3 rounded-full bg-black/45 hover:bg-black/70 disabled:opacity-20"><ChevronLeft className="w-6 h-6" /></button>}
        <img
          src={currentUrl}
          alt="Customer photo"
          draggable={false}
          className="max-w-full max-h-full object-contain select-none transition-transform duration-200"
          style={{ transform: `scale(${zoom}) rotate(${rotation}deg)` }}
        />
        {urls.length > 1 && <button type="button" disabled={currentIndex===urls.length-1} onClick={() => onChangeIndex(currentIndex+1)} aria-label="Next photo" className="absolute right-3 z-10 p-3 rounded-full bg-black/45 hover:bg-black/70 disabled:opacity-20"><ChevronRight className="w-6 h-6" /></button>}
      </main>

      <footer className="shrink-0 flex items-center justify-center gap-3 px-4 py-4 bg-gradient-to-t from-black/80 to-transparent">
        <button type="button" onClick={() => setZoom((z) => Math.max(0.5, z-0.25))} title="Zoom out" className="p-2.5 rounded-full bg-white/10 hover:bg-white/20"><ZoomOut className="w-5 h-5" /></button>
        <span className="text-xs tabular-nums text-white/75 min-w-12 text-center">{Math.round(zoom*100)}%</span>
        <button type="button" onClick={() => setZoom((z) => Math.min(5, z+0.25))} title="Zoom in" className="p-2.5 rounded-full bg-white/10 hover:bg-white/20"><ZoomIn className="w-5 h-5" /></button>
        <button type="button" onClick={() => {setZoom(1);setRotation(0);}} title="Reset view" className="px-3 py-2.5 rounded-full bg-white/10 hover:bg-white/20 text-xs">Reset</button>
      </footer>
    </div>
  );
};

interface VideoViewerModalProps {
  url: string;
  onClose: () => void;
}

export const VideoViewerModal: React.FC<VideoViewerModalProps> = ({ url, onClose }) => {
  const videoRef = useRef<HTMLVideoElement|null>(null);
  const [playing,setPlaying] = useState(false);
  const [muted,setMuted] = useState(false);
  const [speed,setSpeed] = useState(1);
  const [isFullscreen,setIsFullscreen] = useState(false);
  const [playbackError,setPlaybackError] = useState('');

  useEffect(() => {
    const video=videoRef.current;
    const onKey=(e:KeyboardEvent) => {
      if(e.key==='Escape') onClose();
      if(!video) return;
      if(e.key===' '){e.preventDefault(); if(video.paused) void video.play(); else video.pause();}
      if(e.key==='ArrowRight') video.currentTime=Math.min(video.duration||0,video.currentTime+10);
      if(e.key==='ArrowLeft') video.currentTime=Math.max(0,video.currentTime-10);
    };
    const onFullscreen=()=>setIsFullscreen(Boolean(document.fullscreenElement));
    window.addEventListener('keydown',onKey);
    document.addEventListener('fullscreenchange',onFullscreen);
    return ()=>{window.removeEventListener('keydown',onKey);document.removeEventListener('fullscreenchange',onFullscreen);};
  },[onClose]);

  const togglePlay=()=>{const v=videoRef.current;if(!v)return;if(v.paused){setPlaybackError('');void v.play().catch((error: unknown)=>setPlaybackError(error instanceof Error ? error.message : 'Video playback failed. Tap play again or check the video format.'));}else v.pause();};
  const toggleFullscreen=async()=>{const v=videoRef.current;if(!v)return;try{if(!document.fullscreenElement)await v.parentElement?.requestFullscreen();else await document.exitFullscreen();}catch{/* Fullscreen may be unavailable in some WebViews. */}};

  return (
    <div className="fixed inset-0 z-50 bg-[#09090B] text-white flex flex-col">
      <header className="shrink-0 flex items-center gap-3 px-4 py-3 bg-gradient-to-b from-black/80 to-transparent">
        <button type="button" onClick={onClose} aria-label="Close video player" className="p-2 rounded-full hover:bg-white/10"><X className="w-5 h-5" /></button>
        <div className="flex-1 min-w-0"><p className="text-sm font-semibold">Videos</p><p className="text-[11px] text-white/60">Video player</p></div>
        <select aria-label="Playback speed" value={speed} onChange={(e)=>{const n=Number(e.target.value);setSpeed(n);if(videoRef.current)videoRef.current.playbackRate=n;}} className="bg-white/10 border border-white/15 rounded-lg px-2 py-1.5 text-xs text-white">
          {[0.5,0.75,1,1.25,1.5,2].map((n)=><option key={n} value={n} className="bg-[#202124]">{n}x</option>)}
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
            onLoadedMetadata={(e)=>{e.currentTarget.muted=false;e.currentTarget.volume=1;setMuted(false);setPlaybackError('');}}
            onCanPlay={()=>setPlaybackError('')}
            onError={(e)=>{const code=e.currentTarget.error?.code;setPlaybackError(code===4?'This video format or audio codec is not supported by this Android device.':'Unable to play this video. Check the file and try again.');setPlaying(false);}}
            onPlay={()=>{setPlaying(true);setPlaybackError('');}}
            onPause={()=>setPlaying(false)}
            onVolumeChange={(e)=>setMuted(e.currentTarget.muted || e.currentTarget.volume===0)}
            className="max-w-full max-h-full w-full h-full object-contain"
          />
          {playbackError && <div className="absolute bottom-4 left-3 right-3 mx-auto max-w-lg rounded-xl bg-black/85 border border-white/15 p-3 text-center text-xs text-red-200">{playbackError}</div>}
          {!playing && !playbackError && <button type="button" onClick={togglePlay} aria-label="Play video" className="absolute p-4 rounded-full bg-black/55 hover:bg-black/75"><Play className="w-8 h-8 fill-current" /></button>}
        </div>
      </main>
      <footer className="shrink-0 flex items-center justify-center gap-3 px-4 py-3 bg-gradient-to-t from-black/80 to-transparent">
        <button type="button" onClick={()=>{const v=videoRef.current;if(v)v.currentTime=Math.max(0,v.currentTime-10);}} title="Back 10 seconds" className="p-2.5 rounded-full bg-white/10 hover:bg-white/20"><SkipBack className="w-5 h-5" /></button>
        <button type="button" onClick={togglePlay} title={playing?'Pause':'Play'} className="p-3 rounded-full bg-white text-black hover:bg-white/85">{playing?<Pause className="w-5 h-5 fill-current"/>:<Play className="w-5 h-5 fill-current"/>}</button>
        <button type="button" onClick={()=>{const v=videoRef.current;if(v)v.currentTime=Math.min(v.duration||0,v.currentTime+10);}} title="Forward 10 seconds" className="p-2.5 rounded-full bg-white/10 hover:bg-white/20"><SkipForward className="w-5 h-5" /></button>
        <button type="button" onClick={()=>{const v=videoRef.current;if(v){v.muted=!v.muted;setMuted(v.muted);}}} title={muted?'Unmute':'Mute'} className="p-2.5 rounded-full bg-white/10 hover:bg-white/20">{muted?<VolumeX className="w-5 h-5"/>:<Volume2 className="w-5 h-5"/>}</button>
        <button type="button" onClick={toggleFullscreen} title="Fullscreen" className="p-2.5 rounded-full bg-white/10 hover:bg-white/20">{isFullscreen?<Minimize className="w-5 h-5"/>:<Maximize className="w-5 h-5"/>}</button>
      </footer>
    </div>
  );
};

interface DocumentViewerModalProps {
  url: string;
  mimeType: string;
  name: string;
  onClose: () => void;
}

export const DocumentViewerModal: React.FC<DocumentViewerModalProps> = ({
  url,
  mimeType,
  name,
  onClose,
}) => {
  const isImage =
    mimeType.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(name);
  const isPdf = mimeType.toLowerCase().includes('pdf') || /\.pdf$/i.test(name);
  const [pdfDocument, setPdfDocument] = React.useState<any>(null);
  const [pageNumber, setPageNumber] = React.useState(1);
  const [scale, setScale] = React.useState(1.15);
  const [fitWidth, setFitWidth] = React.useState(true);
  const [rotation, setRotation] = React.useState(0);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState('');
  const [downloadError, setDownloadError] = React.useState('');
  const [shareStatus, setShareStatus] = React.useState('');
  const [downloading, setDownloading] = React.useState(false);
  const [sharing, setSharing] = React.useState(false);
  const [rendering, setRendering] = React.useState(false);
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const lastRenderedScaleRef = React.useRef(1);
  const pinchStartDistanceRef = React.useRef(0);
  const pinchStartScaleRef = React.useRef(1);
  const pinchCurrentScaleRef = React.useRef(1);
  const [pinchPreviewScale, setPinchPreviewScale] = React.useState(1);

  React.useEffect(() => {
    if (!isPdf) return;
    let active = true;
    let loadedDocument: any = null;
    setLoading(true);
    setError('');
    setPdfDocument(null);
    setPageNumber(1);

    import('pdfjs-dist').then(async (pdfjs: any) => {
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
    }).catch((reason: unknown) => {
      if (!active) return;
      setError(reason instanceof Error ? reason.message : 'Unable to open this PDF');
      setLoading(false);
    });

    return () => {
      active = false;
      if (loadedDocument) void loadedDocument.destroy();
    };
  }, [url, isPdf]);

  React.useEffect(() => {
    if (!pdfDocument || !canvasRef.current) return;
    let cancelled = false;
    let renderTask: any = null;

    const drawPage = async () => {
      setRendering(true);
      setError('');
      try {
        const page = await pdfDocument.getPage(pageNumber);
        if (cancelled || !canvasRef.current) return;
        const baseViewport = page.getViewport({ scale: 1, rotation });
        const availableWidth = Math.max(280, window.innerWidth - 40);
        const effectiveScale = fitWidth ? availableWidth / baseViewport.width : scale;
        lastRenderedScaleRef.current = effectiveScale;
        const viewport = page.getViewport({ scale: effectiveScale, rotation });
        const canvas = canvasRef.current;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Canvas rendering is not supported on this device');
        const outputScale = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.floor(viewport.width * outputScale);
        canvas.height = Math.floor(viewport.height * outputScale);
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;
        renderTask = page.render({
          canvasContext: context,
          viewport,
          transform: outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : null,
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
  }, [pdfDocument, pageNumber, scale, rotation, fitWidth]);

  const getTouchDistance = (touches: React.TouchList) => {
    const dx = touches[0].clientX - touches[1].clientX;
    const dy = touches[0].clientY - touches[1].clientY;
    return Math.hypot(dx, dy);
  };

  const handlePdfTouchStart = (event: React.TouchEvent<HTMLElement>) => {
    if (event.touches.length !== 2 || !isPdf) return;
    pinchStartDistanceRef.current = getTouchDistance(event.touches);
    pinchStartScaleRef.current = fitWidth ? lastRenderedScaleRef.current : scale;
    pinchCurrentScaleRef.current = pinchStartScaleRef.current;
    setPinchPreviewScale(1);
  };

  const handlePdfTouchMove = (event: React.TouchEvent<HTMLElement>) => {
    if (event.touches.length !== 2 || pinchStartDistanceRef.current <= 0 || !isPdf) return;
    event.preventDefault();
    const distance = getTouchDistance(event.touches);
    const nextScale = Math.min(3, Math.max(0.5, pinchStartScaleRef.current * distance / pinchStartDistanceRef.current));
    pinchCurrentScaleRef.current = nextScale;
    setPinchPreviewScale(nextScale / Math.max(0.01, pinchStartScaleRef.current));
  };

  const handlePdfTouchEnd = (event: React.TouchEvent<HTMLElement>) => {
    if (event.touches.length < 2 && pinchStartDistanceRef.current > 0) {
      setFitWidth(false);
      setScale(Number(pinchCurrentScaleRef.current.toFixed(2)));
      setPinchPreviewScale(1);
      pinchStartDistanceRef.current = 0;
    }
  };

  const zoomPdf = (direction: 1 | -1) => {
    const currentScale = fitWidth ? lastRenderedScaleRef.current : scale;
    setFitWidth(false);
    setScale(Number(Math.min(3, Math.max(0.5, currentScale + direction * 0.15)).toFixed(2)));
  };

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key === 'ArrowLeft') setPageNumber((page) => Math.max(1, page - 1));
      if (event.key === 'ArrowRight' && pdfDocument) {
        setPageNumber((page) => Math.min(pdfDocument.numPages, page + 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, pdfDocument]);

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

  return (
    <div className="fixed inset-0 z-[110] bg-[#F3EEFF] flex items-center justify-center">
      <div className="w-full h-full flex flex-col overflow-hidden bg-[#F7F4FF]">
        <header className="shrink-0 bg-white border-b border-[#E5DDF8] shadow-sm flex items-center gap-2 px-3 sm:px-5 py-3">
          <button type="button" onClick={onClose} aria-label="Close viewer" className="p-2 rounded-xl text-[#5B477D] hover:bg-[#F3EEFF]">
            <X className="w-5 h-5" />
          </button>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-[#30234A] truncate">{name}</p>
            <p className="text-[10px] text-[#85769F]">{isPdf ? 'PDF document' : 'Document preview'}</p>
          </div>
          <button type="button" onClick={() => void shareFile()} disabled={sharing} aria-label="Share document" className="inline-flex items-center gap-1.5 rounded-xl bg-[#7653B5] hover:bg-[#62429B] px-3 py-2 text-xs font-bold text-white disabled:opacity-50">
            <Share2 className="w-4 h-4" /><span className="hidden sm:inline">Share</span>
          </button>
          <button type="button" onClick={() => void downloadFile()} disabled={downloading} aria-label="Download document" className="p-2 rounded-xl border border-[#E5DDF8] text-[#7653B5] hover:bg-[#F3EEFF] disabled:opacity-50">
            <Download className="w-5 h-5" />
          </button>
        </header>

        {isPdf && (
          <div className="shrink-0 bg-[#EEE7FC] border-b border-[#DED2F4] px-2 py-2 flex flex-wrap items-center justify-center gap-1.5 sm:gap-3">
            <button type="button" disabled={!pdfDocument || pageNumber <= 1} onClick={() => setPageNumber((p) => Math.max(1, p - 1))} aria-label="Previous page" className="p-2 rounded-lg bg-white text-[#60458F] border border-[#E1D6F4] disabled:opacity-40"><ChevronLeft className="w-5 h-5" /></button>
            <div className="flex items-center gap-1 text-xs text-[#4B386B]">
              <input aria-label="Page number" type="number" min={1} max={pdfDocument?.numPages || 1} value={pageNumber} onChange={(event) => { const value = Number(event.target.value); if (Number.isFinite(value) && pdfDocument) setPageNumber(Math.min(pdfDocument.numPages, Math.max(1, value))); }} className="w-12 rounded-lg bg-white border border-[#D8C9F0] px-1.5 py-1.5 text-center text-[#39285F]" />
              <span>/ {pdfDocument?.numPages || '—'}</span>
            </div>
            <button type="button" disabled={!pdfDocument || pageNumber >= pdfDocument.numPages} onClick={() => setPageNumber((p) => Math.min(pdfDocument.numPages, p + 1))} aria-label="Next page" className="p-2 rounded-lg bg-white text-[#60458F] border border-[#E1D6F4] disabled:opacity-40"><ChevronRight className="w-5 h-5" /></button>
            <span className="hidden sm:block h-6 w-px bg-[#D8C9F0] mx-1" />
            <button type="button" disabled={!pdfDocument} onClick={() => zoomPdf(-1)} title="Zoom out" className="p-2 rounded-lg bg-white border border-[#E1D6F4] text-[#60458F] disabled:opacity-40"><ZoomOut className="w-4 h-4" /></button>
            <span className="text-xs tabular-nums w-11 text-center text-[#4B386B]">{Math.round((fitWidth ? lastRenderedScaleRef.current : scale) * 100)}%</span>
            <button type="button" disabled={!pdfDocument} onClick={() => zoomPdf(1)} title="Zoom in" className="p-2 rounded-lg bg-white border border-[#E1D6F4] text-[#60458F] disabled:opacity-40"><ZoomIn className="w-4 h-4" /></button>
            <button type="button" disabled={!pdfDocument} onClick={() => { setFitWidth(true); setScale(1.15); }} title="Fit page to screen width" className={`px-3 py-2 rounded-lg border text-[11px] font-bold ${fitWidth ? 'bg-[#7653B5] text-white border-[#7653B5]' : 'bg-white text-[#60458F] border-[#E1D6F4]'}`}>Fit</button>
            <button type="button" disabled={!pdfDocument} onClick={() => setRotation((r) => (r + 90) % 360)} title="Rotate page" className="p-2 rounded-lg bg-white border border-[#E1D6F4] text-[#60458F] disabled:opacity-40"><RotateCw className="w-4 h-4" /></button>
          </div>
        )}

        {downloadError && <div role="status" className="shrink-0 px-4 py-2 bg-[#FFF1F2] text-[#B42318] text-xs text-center">{downloadError}</div>}
        {shareStatus && !downloadError && <div role="status" className="shrink-0 px-4 py-2 bg-[#F0FDF4] text-[#166534] text-xs font-medium text-center">{shareStatus}</div>}

        <main onTouchStart={handlePdfTouchStart} onTouchMove={handlePdfTouchMove} onTouchEnd={handlePdfTouchEnd} onTouchCancel={handlePdfTouchEnd} className={`flex-1 min-h-0 overflow-auto flex items-start justify-center p-3 sm:p-6 ${isPdf ? 'touch-none overscroll-contain' : ''}`}>
          {isImage ? (
            <img src={url} alt={name} className="max-w-full max-h-full object-contain bg-white rounded-xl shadow-md" />
          ) : isPdf ? (
            <div className="w-full flex flex-col items-center gap-3">
              {(loading || rendering) && <div className="text-xs text-[#66527F] bg-white rounded-full px-4 py-2 shadow-sm">{loading ? 'Opening PDF…' : 'Rendering page…'}</div>}
              {error ? (
                <div className="max-w-md mt-10 bg-white border border-[#E5DDF8] rounded-2xl p-5 text-center shadow-sm">
                  <p className="text-sm font-bold text-[#8B2C35]">Could not open PDF</p>
                  <p className="text-xs text-[#66527F] mt-2 break-words">{error}</p>
                  <button type="button" onClick={() => void downloadFile()} className="mt-4 px-4 py-2 rounded-lg bg-[#7653B5] text-white text-xs font-semibold">Download PDF</button>
                </div>
              ) : (
                <div className="w-full flex justify-center">
                  <canvas ref={canvasRef} className="h-auto max-w-none bg-white rounded-lg shadow-md" style={{ display: 'block', flexShrink: 0, transform: `scale(${pinchPreviewScale})`, transformOrigin: 'top center', touchAction: 'none' }} />
                </div>
              )}
            </div>
          ) : (
            <iframe src={url} title={name} className="w-full h-full rounded-xl bg-white border border-[#E1D6F4]" />
          )}
        </main>
      </div>
    </div>
  );
};
