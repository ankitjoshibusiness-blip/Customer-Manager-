import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Image as ImageIcon,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Trash2,
  Upload,
  UserRound,
  X,
} from 'lucide-react';
import {
  MAX_PHOTO_ZOOM,
  MIN_PHOTO_ZOOM,
  PHOTO_ZOOM_STEP,
  type CropRotation,
  type ProfilePhotoOption,
  clampCropOffset,
  clampPhotoZoom,
  computeCropDrawGeometry,
  formatZoomPercent,
  getRotatedDimensions,
  rotateClockwise,
  stepPhotoZoom,
} from '../utils/photoCropHelpers';
import { BACK_PRIORITY, useBackHandler } from '../utils/backNavigation';

interface ProfilePhotoCropModalProps {
  title?: string;
  subtitle?: string;
  initialMode?: 'choose' | 'camera';
  currentPhotoUrl?: string;
  currentPhotoUri?: string;
  profilePhotos?: ProfilePhotoOption[];
  onRemove?: () => Promise<void> | void;
  onClose: () => void;
  onSaveCropped: (blob: Blob) => Promise<void>;
}

const STAGE_SIZE = 260;
const OUTPUT_SIZE = 1200;

export const ProfilePhotoCropModal: React.FC<ProfilePhotoCropModalProps> = ({
  title = 'Update Profile Photo',
  subtitle,
  initialMode = 'choose',
  currentPhotoUrl,
  currentPhotoUri,
  profilePhotos = [],
  onRemove,
  onClose,
  onSaveCropped,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [imageUrl, setImageUrl] = useState<string>('');
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [rotation, setRotation] = useState<CropRotation>(0);
  const [isDragging, setIsDragging] = useState(false);
  const [isDropActive, setIsDropActive] = useState(false);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [showProfilePicker, setShowProfilePicker] = useState(false);
  const [loadingProfileUri, setLoadingProfileUri] = useState<string | null>(null);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [cameraError, setCameraError] = useState('');

  // Active pointers for smooth single-finger pan AND two-finger pinch-to-zoom
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const dragOriginRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const pinchOriginRef = useRef<{ distance: number; zoom: number } | null>(null);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraOpen(false);
    setCameraStarting(false);
  }, []);

  const loadImageUrl = useCallback((nextUrl: string) => {
    setImageUrl((prev) => {
      if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
      return nextUrl;
    });
    setNaturalSize(null);
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    setRotation(0);
    setCameraError('');
  }, []);

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      if (imageUrl && imageUrl.startsWith('blob:')) URL.revokeObjectURL(imageUrl);
    };
  }, [imageUrl]);

  const startCamera = useCallback(
    async (mode: 'user' | 'environment' = facingMode) => {
      setCameraError('');
      setCameraStarting(true);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Camera is unavailable in this browser.');
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: mode },
            width: { ideal: 1280 },
            height: { ideal: 1280 },
          },
          audio: false,
        });
        streamRef.current = stream;
        setFacingMode(mode);
        setCameraOpen(true);
        setCameraStarting(false);
        requestAnimationFrame(() => {
          if (videoRef.current) {
            videoRef.current.srcObject = stream;
            void videoRef.current.play().catch(() => {});
          }
        });
      } catch (err) {
        setCameraStarting(false);
        setCameraOpen(false);
        setCameraError(
          err instanceof Error
            ? err.message
            : 'Unable to access camera. You can choose a photo from Gallery instead.'
        );
      }
    },
    [facingMode]
  );

  // Auto-open live camera when launched from the card's direct Camera button
  useEffect(() => {
    if (initialMode === 'camera') {
      void startCamera('user');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialMode]);

  // Escape key & unified device Back support (closes live camera or profile picker first, then modal)
  useBackHandler(BACK_PRIORITY.VIEWER, () => {
    if (cameraOpen) stopCamera();
    else if (showProfilePicker) setShowProfilePicker(false);
    else onClose();
    return true;
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (cameraOpen) stopCamera();
        else if (showProfilePicker) setShowProfilePicker(false);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [cameraOpen, showProfilePicker, stopCamera, onClose]);

  const handleFlipCamera = () => {
    const nextMode = facingMode === 'user' ? 'environment' : 'user';
    void startCamera(nextMode);
  };

  const captureFromCamera = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Mirror selfie capture so it matches the front-camera viewfinder naturally
    if (facingMode === 'user') {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        loadImageUrl(URL.createObjectURL(blob));
        stopCamera();
      },
      'image/jpeg',
      0.95
    );
  };

  const acceptFile = (file: File | null | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setCameraError('Please select a valid image file (JPG, PNG, or WebP).');
      return;
    }
    stopCamera();
    loadImageUrl(URL.createObjectURL(file));
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    acceptFile(file);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDropActive(false);
    const file = e.dataTransfer.files?.[0];
    acceptFile(file);
  };

  const handleSelectProfilePhoto = useCallback(
    async (option: ProfilePhotoOption) => {
      setCameraError('');
      setLoadingProfileUri(option.uri);
      try {
        // Clone into an independent blob URL so modal cleanup never revokes the parent's thumbnail URL.
        const response = await fetch(option.url);
        if (!response.ok) throw new Error('Could not load selected profile photo.');
        const blob = await response.blob();
        if (blob.type && !blob.type.startsWith('image/')) {
          throw new Error('Selected file is not a supported image.');
        }
        stopCamera();
        setShowProfilePicker(false);
        loadImageUrl(URL.createObjectURL(blob));
      } catch (err) {
        setCameraError(
          err instanceof Error ? err.message : 'Unable to open this photo from the profile.'
        );
      } finally {
        setLoadingProfileUri(null);
      }
    },
    [loadImageUrl, stopCamera]
  );

  const applyClampedTransform = useCallback(
    (nextZoom: number, nextOffset: { x: number; y: number }, nextRotation: CropRotation) => {
      const clampedZoom = clampPhotoZoom(nextZoom);
      setZoom(clampedZoom);
      if (naturalSize) {
        const clamped = clampCropOffset({
          offsetX: nextOffset.x,
          offsetY: nextOffset.y,
          naturalWidth: naturalSize.width,
          naturalHeight: naturalSize.height,
          stageSize: STAGE_SIZE,
          zoom: clampedZoom,
          rotation: nextRotation,
        });
        setOffset(clamped);
      } else {
        setOffset(nextOffset);
      }
    },
    [naturalSize]
  );

  const handleZoomChange = (nextZoom: number) => {
    applyClampedTransform(nextZoom, offset, rotation);
  };

  const handleRotate = () => {
    const nextRotation = rotateClockwise(rotation);
    setRotation(nextRotation);
    applyClampedTransform(zoom, offset, nextRotation);
  };

  const handleReset = () => {
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    setRotation(0);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!imageUrl) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointersRef.current.size === 1) {
      setIsDragging(true);
      dragOriginRef.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
      pinchOriginRef.current = null;
    } else if (activePointersRef.current.size === 2) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      pinchOriginRef.current = { distance: Math.max(10, dist), zoom };
      dragOriginRef.current = null;
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!activePointersRef.current.has(e.pointerId)) return;
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointersRef.current.size === 2 && pinchOriginRef.current) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const scaleFactor = dist / pinchOriginRef.current.distance;
      applyClampedTransform(pinchOriginRef.current.zoom * scaleFactor, offset, rotation);
      return;
    }

    if (activePointersRef.current.size === 1 && dragOriginRef.current) {
      const dx = e.clientX - dragOriginRef.current.x;
      const dy = e.clientY - dragOriginRef.current.y;
      applyClampedTransform(
        zoom,
        { x: dragOriginRef.current.ox + dx, y: dragOriginRef.current.oy + dy },
        rotation
      );
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size === 0) {
      setIsDragging(false);
      dragOriginRef.current = null;
      pinchOriginRef.current = null;
    } else if (activePointersRef.current.size === 1) {
      const remaining = Array.from(activePointersRef.current.values())[0];
      dragOriginRef.current = { x: remaining.x, y: remaining.y, ox: offset.x, oy: offset.y };
      pinchOriginRef.current = null;
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!imageUrl) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.1 : -0.1;
    applyClampedTransform(stepPhotoZoom(zoom, delta), offset, rotation);
  };

  const handleSave = async () => {
    const img = imgRef.current;
    if (!img || !img.naturalWidth || !img.naturalHeight) return;
    setSaving(true);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = OUTPUT_SIZE;
      canvas.height = OUTPUT_SIZE;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, OUTPUT_SIZE, OUTPUT_SIZE);

      const geom = computeCropDrawGeometry({
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
        stageSize: STAGE_SIZE,
        outputSize: OUTPUT_SIZE,
        zoom,
        offsetX: offset.x,
        offsetY: offset.y,
        rotation,
      });

      ctx.save();
      ctx.translate(geom.centerX, geom.centerY);
      ctx.rotate(geom.rotationRad);
      ctx.drawImage(
        img,
        -geom.drawWidth / 2,
        -geom.drawHeight / 2,
        geom.drawWidth,
        geom.drawHeight
      );
      ctx.restore();

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Failed to export cropped photo'))),
          'image/jpeg',
          0.93
        );
      });

      await onSaveCropped(blob);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveCurrent = async () => {
    if (!onRemove) return;
    setRemoving(true);
    try {
      await onRemove();
      onClose();
    } finally {
      setRemoving(false);
    }
  };

  // Exact preview image sizing matching exported canvas geometry
  const previewStyle = (() => {
    if (!naturalSize) {
      return {
        width: STAGE_SIZE,
        height: STAGE_SIZE,
      };
    }
    const rotated = getRotatedDimensions(naturalSize.width, naturalSize.height, rotation);
    const baseScale = Math.max(STAGE_SIZE / rotated.width, STAGE_SIZE / rotated.height);
    return {
      width: naturalSize.width * baseScale * zoom,
      height: naturalSize.height * baseScale * zoom,
    };
  })();

  const isModified = zoom !== 1 || offset.x !== 0 || offset.y !== 0 || rotation !== 0;

  const headerSubtitle =
    subtitle ||
    (cameraOpen
      ? 'Align face inside the circle and capture'
      : showProfilePicker
        ? 'Choose a photo saved in this customer profile'
        : imageUrl
          ? 'Drag to frame · Pinch or slide to zoom'
          : 'Upload, capture, or pick from profile photos');

  return (
    <div
      data-testid="profile-photo-crop-modal"
      className="fixed inset-0 z-[70] bg-[#0F172A]/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) {
          stopCamera();
          onClose();
        }
      }}
    >
      <div className="bg-white rounded-t-3xl sm:rounded-2xl border border-[#E4E7EC] max-w-md w-full overflow-hidden shadow-2xl max-h-[92vh] flex flex-col">
        {/* Clean Header */}
        <div className="px-5 py-4 border-b border-[#E4E7EC] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-[#0F172A] truncate leading-tight">{title}</h3>
            <p className="text-xs text-[#667085] mt-0.5 truncate">{headerSubtitle}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            aria-label="Close photo modal"
            className="w-10 h-10 rounded-xl flex items-center justify-center text-[#667085] hover:bg-[#F8FAFC] hover:text-[#0F172A] transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Hidden Gallery File Input */}
        <input
          ref={fileInputRef}
          data-testid="profile-photo-file-input"
          type="file"
          accept="image/*"
          onChange={handleFileChange}
          className="hidden"
        />

        {/* Scrollable Body */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {cameraError && (
            <div
              role="alert"
              className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-medium text-[#B91C1C]"
            >
              {cameraError}
            </div>
          )}

          {/* STATE 1: LIVE CAMERA VIEWFINDER */}
          {cameraOpen || cameraStarting ? (
            <div className="space-y-4">
              <div className="relative mx-auto w-full max-w-[290px] aspect-square rounded-2xl overflow-hidden bg-[#0F172A] shadow-inner">
                {cameraStarting ? (
                  <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-white/80">
                    <Loader2 className="w-6 h-6 animate-spin" />
                    <span className="text-xs font-medium">Starting camera…</span>
                  </div>
                ) : (
                  <>
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      className={`w-full h-full object-cover ${
                        facingMode === 'user' ? 'scale-x-[-1]' : ''
                      }`}
                    />
                    {/* Circular Face Alignment Mask */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 flex items-center justify-center"
                    >
                      <div className="w-[78%] h-[78%] rounded-full border-2 border-white/85 shadow-[0_0_0_9999px_rgba(15,23,42,0.5)]" />
                    </div>
                    {/* Flip Front/Rear Camera Button */}
                    <button
                      type="button"
                      onClick={handleFlipCamera}
                      aria-label="Switch camera"
                      title="Switch camera"
                      className="absolute top-3 right-3 w-10 h-10 rounded-full bg-[#0F172A]/65 hover:bg-[#0F172A]/85 text-white border border-white/20 flex items-center justify-center backdrop-blur-sm transition-colors"
                    >
                      <RefreshCw className="w-4 h-4" />
                    </button>
                  </>
                )}
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={stopCamera}
                  className="min-h-[46px] px-4 rounded-xl border border-[#D0D5DD] bg-white hover:bg-[#F8FAFC] text-xs font-semibold text-[#475467] transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={cameraStarting}
                  onClick={captureFromCamera}
                  className="flex-1 min-h-[46px] rounded-xl bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-sm transition-colors"
                >
                  <Camera className="w-4 h-4" />
                  <span>Capture Photo</span>
                </button>
              </div>
            </div>
          ) : showProfilePicker ? (
            /* STATE 4: IN-APP CUSTOMER PROFILE PHOTOS PICKER */
            <div className="space-y-3" data-testid="photo-modal-profile-grid-panel">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-[#0F172A]">
                  Profile Photos{' '}
                  <span className="font-mono-nums font-medium text-[#667085]">
                    · {profilePhotos.length}
                  </span>
                </p>
                <button
                  type="button"
                  onClick={() => setShowProfilePicker(false)}
                  className="min-h-[36px] px-2.5 rounded-lg text-xs font-semibold text-[#0F766E] hover:bg-[#F0FDFA] transition-colors"
                >
                  Back to options
                </button>
              </div>
              <div
                data-testid="photo-modal-profile-grid"
                className="grid grid-cols-3 gap-2.5 max-h-[320px] overflow-y-auto pr-0.5"
              >
                {profilePhotos.map((option) => {
                  const isCurrent = Boolean(currentPhotoUri && currentPhotoUri === option.uri);
                  const isLoading = loadingProfileUri === option.uri;
                  return (
                    <button
                      key={option.uri}
                      type="button"
                      disabled={Boolean(loadingProfileUri)}
                      onClick={() => void handleSelectProfilePhoto(option)}
                      aria-label={`Use ${option.name} as profile photo`}
                      title={option.name}
                      data-testid="photo-modal-profile-option"
                      className={`group relative aspect-square rounded-xl overflow-hidden border bg-[#F2F4F7] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E] transition-all cursor-pointer disabled:opacity-70 ${
                        isCurrent
                          ? 'border-[#0F766E] ring-2 ring-[#0F766E]/35'
                          : 'border-[#E4E7EC] hover:border-[#0F766E]'
                      }`}
                    >
                      <img
                        src={option.url}
                        alt={option.name}
                        className="w-full h-full object-cover transition-transform duration-150 group-hover:scale-105"
                      />
                      {isLoading && (
                        <span className="absolute inset-0 bg-[#0F172A]/45 flex items-center justify-center">
                          <Loader2 className="w-5 h-5 text-white animate-spin" />
                        </span>
                      )}
                      {isCurrent && !isLoading && (
                        <span className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-[#0F766E] text-white flex items-center justify-center shadow-sm">
                          <Check className="w-3 h-3" strokeWidth={2.5} />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : imageUrl ? (
            /* STATE 2: INTERACTIVE 1:1 CIRCULAR CROP STUDIO */
            <div className="space-y-4">
              <div className="flex flex-col items-center">
                <div
                  data-testid="photo-crop-stage"
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                  onWheel={handleWheel}
                  style={{ width: STAGE_SIZE, height: STAGE_SIZE }}
                  className="relative overflow-hidden rounded-2xl bg-[#0F172A] select-none touch-none cursor-grab active:cursor-grabbing ring-1 ring-[#E4E7EC] shadow-inner"
                >
                  <img
                    ref={imgRef}
                    src={imageUrl}
                    alt="Crop preview"
                    draggable={false}
                    onLoad={(e) => {
                      const el = e.currentTarget;
                      setNaturalSize({ width: el.naturalWidth, height: el.naturalHeight });
                    }}
                    style={{
                      width: `${previewStyle.width}px`,
                      height: `${previewStyle.height}px`,
                      maxWidth: 'none',
                      transform: `translate(calc(-50% + ${offset.x}px), calc(-50% + ${offset.y}px)) rotate(${rotation}deg)`,
                    }}
                    className="absolute left-1/2 top-1/2 pointer-events-none select-none will-change-transform"
                  />

                  {/* Circular Avatar Scrim Preview */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 flex items-center justify-center"
                  >
                    <div
                      className={`w-[232px] h-[232px] rounded-full border-2 transition-colors duration-150 shadow-[0_0_0_9999px_rgba(15,23,42,0.58)] ${
                        isDragging ? 'border-white' : 'border-white/85'
                      }`}
                    />
                  </div>

                  {/* Subtle rule-of-thirds alignment grid while dragging */}
                  <div
                    aria-hidden="true"
                    className={`pointer-events-none absolute inset-0 transition-opacity duration-150 ${
                      isDragging ? 'opacity-100' : 'opacity-0'
                    }`}
                  >
                    <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/30" />
                    <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/30" />
                    <div className="absolute top-1/3 left-0 right-0 h-px bg-white/30" />
                    <div className="absolute top-2/3 left-0 right-0 h-px bg-white/30" />
                  </div>
                </div>

                {/* Quick Replace Strip */}
                <div className="mt-2.5 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs font-semibold text-[#475467]">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 py-1 text-[#0F766E] hover:text-[#115E59] transition-colors"
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>Gallery</span>
                  </button>
                  {profilePhotos.length > 0 && (
                    <>
                      <span aria-hidden="true" className="text-[#CBD5E1]">
                        ·
                      </span>
                      <button
                        type="button"
                        data-testid="photo-crop-replace-profile-btn"
                        onClick={() => setShowProfilePicker(true)}
                        className="inline-flex items-center gap-1.5 py-1 text-[#0F766E] hover:text-[#115E59] transition-colors"
                      >
                        <ImageIcon className="w-3.5 h-3.5" />
                        <span>Profile Photos</span>
                      </button>
                    </>
                  )}
                  <span aria-hidden="true" className="text-[#CBD5E1]">
                    ·
                  </span>
                  <button
                    type="button"
                    onClick={() => void startCamera(facingMode)}
                    className="inline-flex items-center gap-1.5 py-1 text-[#475467] hover:text-[#0F172A] transition-colors"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>Retake</span>
                  </button>
                </div>
              </div>

              {/* Precision Studio Controls */}
              <div className="rounded-2xl border border-[#E4E7EC] bg-[#F8FAFC] p-3.5 space-y-3">
                {/* Zoom Row */}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-label="Zoom out"
                    disabled={zoom <= MIN_PHOTO_ZOOM}
                    onClick={() => handleZoomChange(stepPhotoZoom(zoom, -PHOTO_ZOOM_STEP))}
                    className="w-9 h-9 rounded-lg border border-[#D0D5DD] bg-white hover:bg-[#F1F5F9] disabled:opacity-40 text-[#0F172A] flex items-center justify-center transition-colors shrink-0"
                  >
                    <Minus className="w-4 h-4" />
                  </button>

                  <input
                    type="range"
                    aria-label="Zoom level"
                    min={MIN_PHOTO_ZOOM}
                    max={MAX_PHOTO_ZOOM}
                    step={0.02}
                    value={zoom}
                    onChange={(e) => handleZoomChange(Number(e.target.value))}
                    className="flex-1 accent-[#0F766E] cursor-pointer"
                  />

                  <button
                    type="button"
                    aria-label="Zoom in"
                    disabled={zoom >= MAX_PHOTO_ZOOM}
                    onClick={() => handleZoomChange(stepPhotoZoom(zoom, PHOTO_ZOOM_STEP))}
                    className="w-9 h-9 rounded-lg border border-[#D0D5DD] bg-white hover:bg-[#F1F5F9] disabled:opacity-40 text-[#0F172A] flex items-center justify-center transition-colors shrink-0"
                  >
                    <Plus className="w-4 h-4" />
                  </button>

                  <span
                    data-testid="photo-crop-zoom-readout"
                    className="w-11 text-right text-xs font-semibold font-mono-nums text-[#0F172A] shrink-0"
                  >
                    {formatZoomPercent(zoom)}
                  </span>
                </div>

                {/* Rotate & Reset Row */}
                <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-[#E4E7EC]">
                  <button
                    type="button"
                    data-testid="photo-crop-rotate-btn"
                    onClick={handleRotate}
                    className="min-h-[38px] px-3 rounded-lg border border-[#D0D5DD] bg-white hover:bg-[#F0FDFA] hover:border-[#0F766E]/40 text-xs font-semibold text-[#0F172A] inline-flex items-center gap-1.5 transition-colors"
                  >
                    <RotateCw className="w-3.5 h-3.5 text-[#0F766E]" />
                    <span>Rotate 90°</span>
                  </button>

                  <button
                    type="button"
                    data-testid="photo-crop-reset-btn"
                    disabled={!isModified}
                    onClick={handleReset}
                    className="min-h-[38px] px-3 rounded-lg border border-transparent hover:bg-white disabled:opacity-40 text-xs font-semibold text-[#475467] inline-flex items-center gap-1.5 transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            /* STATE 3: PROFESSIONAL SOURCE PICKER & DROPZONE */
            <div className="space-y-4">
              <div
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDropActive(true);
                }}
                onDragLeave={() => setIsDropActive(false)}
                onDrop={handleDrop}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                data-testid="photo-upload-dropzone"
                className={`rounded-2xl border-2 border-dashed p-6 text-center cursor-pointer transition-colors duration-150 ${
                  isDropActive
                    ? 'border-[#0F766E] bg-[#F0FDFA]'
                    : 'border-[#CBD5E1] bg-[#F8FAFC] hover:border-[#0F766E]/70 hover:bg-[#F0FDFA]/40'
                }`}
              >
                <div className="mx-auto w-20 h-20 rounded-full overflow-hidden flex items-center justify-center mb-3 bg-white border border-[#E4E7EC] shadow-sm">
                  {currentPhotoUrl ? (
                    <img
                      src={currentPhotoUrl}
                      alt="Current profile portrait"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <UserRound className="w-9 h-9 text-[#0F766E]/75" strokeWidth={1.6} />
                  )}
                </div>

                <p className="text-sm font-bold text-[#0F172A]">
                  {currentPhotoUrl ? 'Tap to choose a new photo' : 'Tap to choose a portrait photo'}
                </p>
                <p className="text-xs text-[#667085] mt-1">
                  JPG, PNG or WebP · Auto-cropped to 1:1 circle
                </p>
              </div>

              {/* Dual 44px Primary Source Actions */}
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  data-testid="photo-modal-gallery-btn"
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[46px] inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold shadow-sm transition-colors"
                >
                  <Upload className="w-4 h-4 shrink-0" />
                  <span>Gallery / File</span>
                </button>
                <button
                  type="button"
                  data-testid="photo-modal-camera-btn"
                  onClick={() => void startCamera('user')}
                  className="min-h-[46px] inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl border border-[#D0D5DD] bg-white hover:bg-[#F8FAFC] hover:border-[#0F766E]/40 text-[#0F172A] text-xs font-semibold transition-colors"
                >
                  <Camera className="w-4 h-4 shrink-0 text-[#0F766E]" />
                  <span>Take Photo</span>
                </button>
              </div>

              {/* In-App Customer Profile Photos Quick Picker */}
              <div
                data-testid="photo-modal-profile-section"
                className="pt-3 border-t border-[#E4E7EC] space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[#0F172A]">
                    From Profile Photos
                    {profilePhotos.length > 0 && (
                      <span className="ml-1.5 font-mono-nums font-medium text-[#667085]">
                        · {profilePhotos.length}
                      </span>
                    )}
                  </p>
                  {profilePhotos.length > 4 && (
                    <button
                      type="button"
                      data-testid="photo-modal-profile-view-all"
                      onClick={() => setShowProfilePicker(true)}
                      className="text-xs font-semibold text-[#0F766E] hover:text-[#115E59] transition-colors"
                    >
                      View all
                    </button>
                  )}
                </div>

                {profilePhotos.length > 0 ? (
                  <div className="grid grid-cols-4 gap-2">
                    {profilePhotos.slice(0, 4).map((option) => {
                      const isCurrent = Boolean(currentPhotoUri && currentPhotoUri === option.uri);
                      const isLoading = loadingProfileUri === option.uri;
                      return (
                        <button
                          key={option.uri}
                          type="button"
                          disabled={Boolean(loadingProfileUri)}
                          onClick={() => void handleSelectProfilePhoto(option)}
                          aria-label={`Use ${option.name} as profile photo`}
                          title={option.name}
                          data-testid="photo-modal-profile-option"
                          className={`group relative aspect-square rounded-xl overflow-hidden border bg-[#F2F4F7] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E] transition-all cursor-pointer disabled:opacity-70 ${
                            isCurrent
                              ? 'border-[#0F766E] ring-2 ring-[#0F766E]/35'
                              : 'border-[#E4E7EC] hover:border-[#0F766E]'
                          }`}
                        >
                          <img
                            src={option.url}
                            alt={option.name}
                            className="w-full h-full object-cover transition-transform duration-150 group-hover:scale-105"
                          />
                          {isLoading && (
                            <span className="absolute inset-0 bg-[#0F172A]/45 flex items-center justify-center">
                              <Loader2 className="w-4 h-4 text-white animate-spin" />
                            </span>
                          )}
                          {isCurrent && !isLoading && (
                            <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-[#0F766E] text-white flex items-center justify-center shadow-sm">
                              <Check className="w-2.5 h-2.5" strokeWidth={3} />
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-xs text-[#667085] leading-relaxed">
                    No photos saved in this customer&apos;s Photos tab yet.
                  </p>
                )}
              </div>

              {currentPhotoUrl && onRemove && (
                <div className="pt-1 flex justify-center">
                  <button
                    type="button"
                    data-testid="photo-modal-remove-btn"
                    disabled={removing}
                    onClick={() => void handleRemoveCurrent()}
                    className="min-h-[38px] px-3 rounded-lg text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2] inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
                  >
                    {removing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="w-3.5 h-3.5" />
                    )}
                    <span>Remove current photo</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Clean Action Footer (visible when cropping, browsing profile photos, or choosing) */}
        {!cameraOpen && !cameraStarting && (
          <div className="px-5 py-3.5 border-t border-[#E4E7EC] bg-[#F8FAFC] flex items-center justify-end gap-2.5 shrink-0">
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                if (showProfilePicker) setShowProfilePicker(false);
                else onClose();
              }}
              className="min-h-[44px] px-4 rounded-xl border border-[#D0D5DD] bg-white hover:bg-[#F1F5F9] text-xs font-semibold text-[#475467] transition-colors"
            >
              {showProfilePicker ? 'Back' : 'Cancel'}
            </button>
            {imageUrl && !showProfilePicker && (
              <button
                type="button"
                data-testid="photo-crop-save-btn"
                disabled={saving}
                onClick={() => void handleSave()}
                className="min-h-[44px] px-5 rounded-xl bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-2 shadow-sm transition-colors"
              >
                {saving ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Check className="w-4 h-4" />
                )}
                <span>{saving ? 'Saving…' : 'Save Photo'}</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
