import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Hand,
  Highlighter,
  ImagePlus,
  Minus,
  Pen,
  Pencil,
  Plus,
  Redo2,
  RotateCcw,
  Search,
  Sparkles,
  Type,
  Undo2,
  X,
} from 'lucide-react';
import {
  PDF_GRADIENT_PRESETS,
  PDF_QUICK_SWATCHES,
  buildCssLinearGradient,
  clampOpacity,
  hexToHsv,
  hsvToHex,
  normalizeHex,
  pointToWheelHsv,
  wheelHsvToPoint,
  type ColorGradientSpec,
} from '../utils/pdfColorStudio';
import { BACK_PRIORITY, useBackHandler } from '../utils/backNavigation';

export type PdfEditorTool = 'hand' | 'pen' | 'highlight' | 'text' | 'signature';
export type PdfFontKey =
  | 'Helvetica'
  | 'TimesRoman'
  | 'Courier'
  | 'HelveticaBold'
  | 'TimesRomanBold'
  | 'CourierBold';

type Props = {
  open: boolean;
  onClose: () => void;
  tool: PdfEditorTool;
  onSelectTool: (tool: PdfEditorTool) => void;
  onAddImage: () => void;
  onToggleSearch: () => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  selectedKind: 'text' | 'image' | null;
  onEditSelected: () => void;
  color: string;
  onChangeColor: (hex: string) => void;
  gradient: ColorGradientSpec | null;
  onChangeGradient: (gradient: ColorGradientSpec | null) => void;
  opacity: number;
  onChangeOpacity: (alpha: number) => void;
  textFont: PdfFontKey;
  onChangeFont: (font: PdfFontKey) => void;
  penWidth: number;
  onChangePenWidth: (width: number) => void;
  zoom: number;
  onZoomBy: (delta: number) => void;
  onResetZoom: () => void;
};

const WHEEL_SIZE = 148;
const WHEEL_RADIUS = WHEEL_SIZE / 2;
const GRADIENT_ANGLES = [0, 45, 90, 135, 180] as const;

const CHECKERBOARD_BG =
  'repeating-conic-gradient(#334155 0% 25%, #1E293B 0% 50%) 50% / 10px 10px';

export const PdfToolsBottomSheet: React.FC<Props> = ({
  open,
  onClose,
  tool,
  onSelectTool,
  onAddImage,
  onToggleSearch,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  selectedKind,
  onEditSelected,
  color,
  onChangeColor,
  gradient,
  onChangeGradient,
  opacity,
  onChangeOpacity,
  textFont,
  onChangeFont,
  penWidth,
  onChangePenWidth,
  zoom,
  onZoomBy,
  onResetZoom,
}) => {
  const [rendered, setRendered] = useState(open);
  const [entered, setEntered] = useState(false);
  const [dragOffsetY, setDragOffsetY] = useState(0);
  const [isDraggingSheet, setIsDraggingSheet] = useState(false);
  const sheetDragStartRef = useRef<{ pointerId: number; startY: number } | null>(null);

  const [colorMode, setColorMode] = useState<'solid' | 'gradient'>(gradient ? 'gradient' : 'solid');
  const [hsv, setHsv] = useState(() => hexToHsv(color));
  const [customGradient, setCustomGradient] = useState<ColorGradientSpec>(
    () => gradient ?? PDF_GRADIENT_PRESETS[0]
  );

  const wheelCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const wheelDraggingRef = useRef(false);

  useBackHandler(
    BACK_PRIORITY.VIEWER_SHEET,
    () => {
      onClose();
      return true;
    },
    open
  );

  // Sync mount/unmount with smooth slide-up (open) and slide-down (close) animation
  useEffect(() => {
    if (open) {
      setRendered(true);
      setDragOffsetY(0);
      let raf1 = 0;
      let raf2 = 0;
      raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          setEntered(true);
        });
      });
      return () => {
        window.cancelAnimationFrame(raf1);
        window.cancelAnimationFrame(raf2);
      };
    }
    setEntered(false);
    setDragOffsetY(0);
    setIsDraggingSheet(false);
    const timer = window.setTimeout(() => {
      setRendered(false);
    }, 310);
    return () => window.clearTimeout(timer);
  }, [open]);

  // Keep local wheel/gradient controls aligned when external selection changes
  useEffect(() => {
    const normalized = normalizeHex(color);
    const currentHex = hsvToHex(hsv.h, hsv.s, hsv.v);
    if (normalized !== currentHex) {
      setHsv(hexToHsv(normalized));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [color]);

  useEffect(() => {
    if (gradient) {
      setCustomGradient(gradient);
      setColorMode('gradient');
    }
  }, [gradient]);

  // Paint vibrant full-brightness HSV radial color wheel on canvas whenever sheet opens in solid mode
  useEffect(() => {
    if (!rendered || colorMode !== 'solid') return;
    const canvas = wheelCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pixelSize = Math.round(WHEEL_SIZE * dpr);
    if (canvas.width !== pixelSize || canvas.height !== pixelSize) {
      canvas.width = pixelSize;
      canvas.height = pixelSize;
    }

    const imageData = ctx.createImageData(pixelSize, pixelSize);
    const data = imageData.data;
    const radius = pixelSize / 2;
    const v = 1;

    for (let y = 0; y < pixelSize; y += 1) {
      for (let x = 0; x < pixelSize; x += 1) {
        const dx = x - radius + 0.5;
        const dy = y - radius + 0.5;
        const dist = Math.hypot(dx, dy);
        const idx = (y * pixelSize + x) * 4;
        if (dist > radius) {
          data[idx + 3] = 0;
          continue;
        }
        const sat = Math.min(1, dist / radius);
        let hue = (Math.atan2(dy, dx) * 180) / Math.PI;
        if (hue < 0) hue += 360;

        const c = v * sat;
        const xVal = c * (1 - Math.abs(((hue / 60) % 2) - 1));
        const m = v - c;
        let rp = 0;
        let gp = 0;
        let bp = 0;
        if (hue < 60) {
          rp = c;
          gp = xVal;
        } else if (hue < 120) {
          rp = xVal;
          gp = c;
        } else if (hue < 180) {
          gp = c;
          bp = xVal;
        } else if (hue < 240) {
          gp = xVal;
          bp = c;
        } else if (hue < 300) {
          rp = xVal;
          bp = c;
        } else {
          rp = c;
          bp = xVal;
        }

        const edgeAlpha = dist > radius - 1.2 ? Math.max(0, (radius - dist) / 1.2) : 1;
        data[idx] = Math.round((rp + m) * 255);
        data[idx + 1] = Math.round((gp + m) * 255);
        data[idx + 2] = Math.round((bp + m) * 255);
        data[idx + 3] = Math.round(edgeAlpha * 255);
      }
    }
    ctx.putImageData(imageData, 0, 0);
  }, [rendered, colorMode]);

  const wheelMarker = useMemo(
    () => wheelHsvToPoint(hsv.h, hsv.s, WHEEL_RADIUS),
    [hsv.h, hsv.s]
  );

  const fullBrightnessHueHex = useMemo(() => hsvToHex(hsv.h, hsv.s, 1), [hsv.h, hsv.s]);
  const activeHex = useMemo(() => normalizeHex(color), [color]);
  const activeOpacity = clampOpacity(opacity);
  const opacityPercent = Math.round(activeOpacity * 100);

  const activeFillCss = useMemo(() => {
    if (colorMode === 'gradient' && gradient) {
      return buildCssLinearGradient(gradient);
    }
    return activeHex;
  }, [colorMode, gradient, activeHex]);

  const opacityTrackGradient = useMemo(() => {
    if (colorMode === 'gradient' && gradient) {
      return `linear-gradient(90deg, transparent 0%, ${normalizeHex(gradient.from)} 50%, ${normalizeHex(gradient.to)} 100%)`;
    }
    return `linear-gradient(90deg, transparent 0%, ${activeHex} 100%)`;
  }, [colorMode, gradient, activeHex]);

  if (!rendered) return null;

  const pickWheelColor = (clientX: number, clientY: number) => {
    const canvas = wheelCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const radius = rect.width / 2;
    const dx = clientX - (rect.left + radius);
    const dy = clientY - (rect.top + radius);
    const targetValue = hsv.v < 0.25 ? 0.92 : hsv.v;
    const nextHsv = pointToWheelHsv(dx, dy, radius, targetValue);
    setHsv(nextHsv);
    const nextHex = hsvToHex(nextHsv.h, nextHsv.s, nextHsv.v);
    if (gradient) onChangeGradient(null);
    onChangeColor(nextHex);
  };

  const handleBrightnessChange = (valPct: number) => {
    const nextV = Math.max(0.05, Math.min(1, valPct / 100));
    const nextHsv = { ...hsv, v: nextV };
    setHsv(nextHsv);
    const nextHex = hsvToHex(nextHsv.h, nextHsv.s, nextHsv.v);
    if (gradient) onChangeGradient(null);
    onChangeColor(nextHex);
  };

  const handleSwitchMode = (mode: 'solid' | 'gradient') => {
    setColorMode(mode);
    if (mode === 'solid') {
      onChangeGradient(null);
    } else {
      const nextGrad = gradient ?? customGradient;
      setCustomGradient(nextGrad);
      onChangeGradient(nextGrad);
    }
  };

  const applyGradientChange = (nextGrad: ColorGradientSpec) => {
    setCustomGradient(nextGrad);
    setColorMode('gradient');
    onChangeGradient(nextGrad);
  };

  const handleSheetDragStart = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    sheetDragStartRef.current = { pointerId: event.pointerId, startY: event.clientY };
    setIsDraggingSheet(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // ignore synthetic events
    }
  };

  const handleSheetDragMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = sheetDragStartRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dy = Math.max(0, event.clientY - drag.startY);
    setDragOffsetY(dy);
  };

  const handleSheetDragEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = sheetDragStartRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dy = Math.max(0, event.clientY - drag.startY);
    sheetDragStartRef.current = null;
    setIsDraggingSheet(false);
    if (dy > 72) {
      setDragOffsetY(0);
      onClose();
    } else {
      setDragOffsetY(0);
    }
  };

  const toolItems: Array<{
    id: PdfEditorTool;
    label: string;
    Icon: React.FC<{ size?: number; className?: string }>;
  }> = [
    { id: 'hand', label: 'Select', Icon: Hand },
    { id: 'pen', label: 'Pen', Icon: Pen },
    { id: 'highlight', label: 'Highlight', Icon: Highlighter },
    { id: 'text', label: 'Text', Icon: Type },
    { id: 'signature', label: 'Sign', Icon: Check },
  ];

  const headerTitle =
    selectedKind === 'text'
      ? 'Edit Selected Text'
      : selectedKind === 'image'
      ? 'Edit Selected Item'
      : 'PDF Studio Tools';

  const sheetTransform = !entered
    ? 'translate3d(0, 100%, 0)'
    : dragOffsetY > 0
    ? `translate3d(0, ${dragOffsetY}px, 0)`
    : 'translate3d(0, 0, 0)';

  return (
    <div
      className="fixed inset-0 z-[125] flex items-end justify-center"
      role="dialog"
      aria-modal="true"
      aria-label="PDF editing tools"
    >
      {/* Dimmed backdrop */}
      <div
        data-testid="pdf-bottom-sheet-backdrop"
        onClick={onClose}
        className={`absolute inset-0 bg-slate-950/60 backdrop-blur-[2px] transition-opacity duration-300 motion-reduce:transition-none ${
          entered ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {/* Bottom Sheet Panel */}
      <div
        data-testid="pdf-tools-bottom-sheet"
        data-state={entered ? 'open' : 'closing'}
        style={{ transform: sheetTransform }}
        className={`relative z-10 w-full max-w-xl max-h-[84dvh] flex flex-col rounded-t-3xl bg-[#0F172A] border-t border-x border-white/12 shadow-[0_-18px_50px_rgba(2,6,23,0.72)] text-white will-change-transform ${
          isDraggingSheet
            ? 'transition-none'
            : 'transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none'
        }`}
      >
        {/* Swipe Drag Handle */}
        <div
          onPointerDown={handleSheetDragStart}
          onPointerMove={handleSheetDragMove}
          onPointerUp={handleSheetDragEnd}
          onPointerCancel={handleSheetDragEnd}
          className="pt-2.5 pb-1.5 flex justify-center cursor-grab active:cursor-grabbing touch-none shrink-0"
          aria-hidden="true"
        >
          <span className="w-11 h-1.5 rounded-full bg-white/25" />
        </div>

        {/* Sheet Header */}
        <div className="px-4 pb-3 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-8 h-8 rounded-xl border border-white/20 overflow-hidden shrink-0 relative"
              style={{ background: CHECKERBOARD_BG }}
              aria-hidden="true"
            >
              <span
                className="absolute inset-0"
                style={{ background: activeFillCss, opacity: activeOpacity }}
              />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-bold tracking-tight text-white truncate font-display">
                {headerTitle}
              </h2>
              <p className="text-[11px] text-slate-400 truncate tabular-nums">
                {colorMode === 'gradient' && gradient ? gradient.label : activeHex} · {opacityPercent}% opacity
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onUndo}
              disabled={!canUndo}
              aria-label="Undo"
              title="Undo"
              className="min-w-[40px] min-h-[40px] rounded-xl bg-white/5 hover:bg-white/12 disabled:opacity-30 flex items-center justify-center transition-colors"
            >
              <Undo2 size={16} />
            </button>
            <button
              type="button"
              onClick={onRedo}
              disabled={!canRedo}
              aria-label="Redo"
              title="Redo"
              className="min-w-[40px] min-h-[40px] rounded-xl bg-white/5 hover:bg-white/12 disabled:opacity-30 flex items-center justify-center transition-colors"
            >
              <Redo2 size={16} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close edit menu"
              className="min-w-[40px] min-h-[40px] rounded-xl bg-white/8 hover:bg-white/15 flex items-center justify-center transition-colors"
            >
              <X size={17} />
            </button>
          </div>
        </div>

        {/* Scrollable Sheet Body */}
        <div className="overflow-y-auto px-4 py-3.5 space-y-4 pb-safe">
          {/* 1. Primary Tools Grid (No Delete Selected button) */}
          <section aria-label="Drawing and annotation tools">
            <div className="grid grid-cols-4 gap-2">
              {toolItems.map(({ id, label, Icon }) => {
                const active = tool === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      onSelectTool(id);
                      onClose();
                    }}
                    className={`min-h-[54px] px-2 py-2 rounded-2xl border text-[11px] font-semibold flex flex-col items-center justify-center gap-1 transition-colors ${
                      active
                        ? 'bg-teal-600 border-teal-400/50 text-white shadow-sm'
                        : 'bg-slate-800/75 border-white/8 text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    <Icon size={16} />
                    <span>{label}</span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => {
                  onAddImage();
                  onClose();
                }}
                className="min-h-[54px] px-2 py-2 rounded-2xl border border-white/8 bg-slate-800/75 hover:bg-slate-800 text-slate-200 text-[11px] font-semibold flex flex-col items-center justify-center gap-1 transition-colors"
              >
                <ImagePlus size={16} />
                <span>Image</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onToggleSearch();
                  onClose();
                }}
                className="min-h-[54px] px-2 py-2 rounded-2xl border border-white/8 bg-slate-800/75 hover:bg-slate-800 text-slate-200 text-[11px] font-semibold flex flex-col items-center justify-center gap-1 transition-colors"
              >
                <Search size={16} />
                <span>Search</span>
              </button>

              <button
                type="button"
                onClick={onEditSelected}
                disabled={!selectedKind}
                className={`min-h-[54px] px-2 py-2 rounded-2xl border text-[11px] font-semibold flex flex-col items-center justify-center gap-1 transition-colors ${
                  selectedKind
                    ? 'bg-sky-500/18 border-sky-400/35 text-sky-200 hover:bg-sky-500/28'
                    : 'bg-slate-800/40 border-white/5 text-slate-500 cursor-not-allowed'
                }`}
              >
                <Pencil size={16} />
                <span>{selectedKind === 'image' ? 'Resize' : 'Edit Text'}</span>
              </button>
            </div>
          </section>

          {/* 2. Color Studio: Color Wheel + Gradient + Transparency Level Bar */}
          <section
            aria-label="Color studio"
            className="rounded-2xl bg-slate-900/90 border border-white/10 p-3.5 space-y-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Sparkles size={14} className="text-teal-400" aria-hidden="true" />
                <span className="text-xs font-bold tracking-wide text-slate-200">Color Studio</span>
              </div>
              {/* Segmented Switch: Solid Wheel vs Gradient */}
              <div
                className="inline-flex rounded-xl bg-slate-800/90 p-0.5 border border-white/8"
                role="tablist"
                aria-label="Color fill mode"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={colorMode === 'solid'}
                  data-testid="pdf-color-mode-solid"
                  onClick={() => handleSwitchMode('solid')}
                  className={`min-h-[32px] px-3 rounded-[10px] text-[11px] font-semibold transition-colors ${
                    colorMode === 'solid'
                      ? 'bg-teal-600 text-white shadow-sm'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Color Wheel
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={colorMode === 'gradient'}
                  data-testid="pdf-color-mode-gradient"
                  onClick={() => handleSwitchMode('gradient')}
                  className={`min-h-[32px] px-3 rounded-[10px] text-[11px] font-semibold transition-colors ${
                    colorMode === 'gradient'
                      ? 'bg-teal-600 text-white shadow-sm'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Gradient
                </button>
              </div>
            </div>

            {colorMode === 'solid' ? (
              <div className="grid grid-cols-[148px_1fr] gap-3.5 items-center">
                {/* Interactive HSV Color Wheel */}
                <div className="relative w-[148px] h-[148px] mx-auto shrink-0 select-none">
                  <canvas
                    ref={wheelCanvasRef}
                    data-testid="pdf-color-wheel"
                    aria-label="Color wheel picker"
                    role="application"
                    width={WHEEL_SIZE}
                    height={WHEEL_SIZE}
                    style={{ width: WHEEL_SIZE, height: WHEEL_SIZE }}
                    className="rounded-full shadow-inner ring-2 ring-white/15 touch-none cursor-crosshair block"
                    onPointerDown={(e) => {
                      e.preventDefault();
                      wheelDraggingRef.current = true;
                      try {
                        e.currentTarget.setPointerCapture(e.pointerId);
                      } catch {
                        // ignore synthetic events
                      }
                      pickWheelColor(e.clientX, e.clientY);
                    }}
                    onPointerMove={(e) => {
                      if (!wheelDraggingRef.current) return;
                      pickWheelColor(e.clientX, e.clientY);
                    }}
                    onPointerUp={() => {
                      wheelDraggingRef.current = false;
                    }}
                    onPointerCancel={() => {
                      wheelDraggingRef.current = false;
                    }}
                  />
                  {/* Crosshair Marker */}
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute w-4 h-4 -ml-2 -mt-2 rounded-full border-2 border-white shadow-[0_0_0_1.5px_rgba(15,23,42,0.85)]"
                    style={{
                      left: `${wheelMarker.x}px`,
                      top: `${wheelMarker.y}px`,
                      backgroundColor: activeHex,
                    }}
                  />
                </div>

                {/* Brightness Slider + Hex Readout + Quick Swatches */}
                <div className="space-y-3 min-w-0">
                  <div className="flex items-center justify-between gap-2 rounded-xl bg-slate-800/80 border border-white/8 px-2.5 py-1.5">
                    <span className="text-[11px] text-slate-400">Hex</span>
                    <span
                      data-testid="pdf-active-color-hex"
                      className="text-xs font-mono-nums font-semibold text-white"
                    >
                      {activeHex}
                    </span>
                  </div>

                  {/* Brightness / Value Bar */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] text-slate-300">
                      <span>Brightness</span>
                      <span className="font-mono-nums text-slate-400">
                        {Math.round(hsv.v * 100)}%
                      </span>
                    </div>
                    <div
                      className="relative h-5 rounded-full border border-white/15 flex items-center px-1"
                      style={{
                        background: `linear-gradient(90deg, #000000 0%, ${fullBrightnessHueHex} 100%)`,
                      }}
                    >
                      <input
                        type="range"
                        aria-label="Color brightness"
                        min={5}
                        max={100}
                        value={Math.round(hsv.v * 100)}
                        onChange={(e) => handleBrightnessChange(Number(e.target.value))}
                        className="w-full h-5 appearance-none bg-transparent cursor-pointer accent-white"
                      />
                    </div>
                  </div>

                  {/* Quick Swatches */}
                  <div className="grid grid-cols-4 gap-2">
                    {PDF_QUICK_SWATCHES.map((swatch) => {
                      const isSelected = activeHex === normalizeHex(swatch) && !gradient;
                      return (
                        <button
                          key={swatch}
                          type="button"
                          onClick={() => {
                            if (gradient) onChangeGradient(null);
                            onChangeColor(swatch);
                            setHsv(hexToHsv(swatch));
                          }}
                          aria-label={`Select color ${swatch}`}
                          className={`w-7 h-7 mx-auto rounded-full border-2 transition-transform ${
                            isSelected
                              ? 'border-teal-300 scale-110 ring-2 ring-teal-400/40'
                              : 'border-white/25 hover:scale-105'
                          }`}
                          style={{ backgroundColor: swatch }}
                        />
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : (
              /* Gradient Studio */
              <div className="space-y-3" data-testid="pdf-gradient-studio">
                {/* Live Gradient Preview over Checkerboard */}
                <div
                  className="h-9 rounded-xl border border-white/15 overflow-hidden relative"
                  style={{ background: CHECKERBOARD_BG }}
                >
                  <div
                    className="absolute inset-0"
                    style={{
                      background: buildCssLinearGradient(customGradient),
                      opacity: activeOpacity,
                    }}
                  />
                </div>

                {/* Preset Swatches */}
                <div className="grid grid-cols-4 sm:grid-cols-7 gap-2">
                  {PDF_GRADIENT_PRESETS.map((preset) => {
                    const isActive =
                      gradient?.from === preset.from &&
                      gradient?.to === preset.to &&
                      gradient?.angle === preset.angle;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        data-testid={`pdf-gradient-preset-${preset.id}`}
                        onClick={() => applyGradientChange(preset)}
                        className={`min-h-[44px] rounded-xl p-1 border flex flex-col items-center justify-center gap-1 transition-all ${
                          isActive
                            ? 'border-teal-300 bg-teal-500/15 ring-1 ring-teal-400/40'
                            : 'border-white/10 bg-slate-800/70 hover:border-white/25'
                        }`}
                      >
                        <span
                          className="w-full h-5 rounded-lg border border-white/15"
                          style={{ background: buildCssLinearGradient(preset) }}
                          aria-hidden="true"
                        />
                        <span className="text-[10px] font-medium text-slate-200 leading-none">
                          {preset.label}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Custom Gradient Endpoints + Angle (stacked cleanly for narrow screens) */}
                <div className="space-y-2 pt-0.5">
                  <div className="grid grid-cols-2 gap-2">
                    <label className="flex items-center justify-between gap-2 rounded-xl bg-slate-800/80 border border-white/10 px-2.5 py-1.5 text-[11px] text-slate-300 cursor-pointer">
                      <span>Start Color</span>
                      <input
                        type="color"
                        aria-label="Gradient start color"
                        value={normalizeHex(customGradient.from)}
                        onChange={(e) =>
                          applyGradientChange({
                            ...customGradient,
                            id: 'custom',
                            label: 'Custom',
                            from: normalizeHex(e.target.value),
                          })
                        }
                        className="w-6 h-6 rounded border-0 bg-transparent cursor-pointer p-0"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2 rounded-xl bg-slate-800/80 border border-white/10 px-2.5 py-1.5 text-[11px] text-slate-300 cursor-pointer">
                      <span>End Color</span>
                      <input
                        type="color"
                        aria-label="Gradient end color"
                        value={normalizeHex(customGradient.to)}
                        onChange={(e) =>
                          applyGradientChange({
                            ...customGradient,
                            id: 'custom',
                            label: 'Custom',
                            to: normalizeHex(e.target.value),
                          })
                        }
                        className="w-6 h-6 rounded border-0 bg-transparent cursor-pointer p-0"
                      />
                    </label>
                  </div>
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[11px] text-slate-400 shrink-0">Direction</span>
                    <div className="flex items-center gap-1">
                      {GRADIENT_ANGLES.map((deg) => (
                        <button
                          key={deg}
                          type="button"
                          onClick={() => applyGradientChange({ ...customGradient, angle: deg })}
                          className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-mono-nums font-semibold border transition-colors ${
                            customGradient.angle === deg
                              ? 'bg-teal-600 border-teal-400/50 text-white'
                              : 'bg-slate-800/80 border-white/10 text-slate-300 hover:text-white'
                          }`}
                        >
                          {deg}°
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Transparency / Opacity Level Bar */}
            <div className="pt-2.5 border-t border-white/10 space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <label htmlFor="pdf-opacity-range" className="font-semibold text-slate-200">
                  Transparency Level
                </label>
                <span
                  data-testid="pdf-opacity-value"
                  className="font-mono-nums text-teal-300 font-semibold"
                >
                  {opacityPercent}%
                </span>
              </div>
              <div
                className="relative h-7 rounded-full border border-white/15 overflow-hidden flex items-center px-1.5"
                style={{ background: CHECKERBOARD_BG }}
              >
                <div
                  className="pointer-events-none absolute inset-0"
                  style={{ background: opacityTrackGradient }}
                  aria-hidden="true"
                />
                <input
                  id="pdf-opacity-range"
                  data-testid="pdf-opacity-slider"
                  aria-label="Transparency level"
                  type="range"
                  min={10}
                  max={100}
                  step={1}
                  value={opacityPercent}
                  onChange={(e) => onChangeOpacity(clampOpacity(Number(e.target.value) / 100))}
                  className="relative z-10 w-full h-7 appearance-none bg-transparent cursor-pointer accent-white"
                />
              </div>
            </div>
          </section>

          {/* 3. Typography, Pen Stroke & Zoom Row */}
          <section
            aria-label="Font, stroke size, and zoom"
            className="grid grid-cols-1 sm:grid-cols-2 gap-3"
          >
            <label className="block rounded-2xl bg-slate-800/70 border border-white/8 p-3 text-[11px] text-slate-300">
              <span className="font-semibold block mb-1.5">Font Style</span>
              <select
                aria-label="Text font"
                value={textFont}
                onChange={(e) => onChangeFont(e.target.value as PdfFontKey)}
                className="w-full min-h-[40px] rounded-xl bg-slate-900 border border-white/12 text-white px-2.5 py-2 text-xs font-medium outline-none focus:border-teal-400"
              >
                <option value="Helvetica">Sans</option>
                <option value="HelveticaBold">Sans Bold</option>
                <option value="TimesRoman">Serif</option>
                <option value="TimesRomanBold">Serif Bold</option>
                <option value="Courier">Monospace</option>
                <option value="CourierBold">Mono Bold</option>
              </select>
            </label>

            <div className="rounded-2xl bg-slate-800/70 border border-white/8 p-3 space-y-2">
              <div className="flex items-center justify-between text-[11px] text-slate-300">
                <span className="font-semibold">Pen Size</span>
                <span className="flex items-center gap-2 font-mono-nums text-slate-200">
                  <span
                    className="inline-block rounded-full"
                    style={{
                      width: `${Math.max(4, penWidth * 2)}px`,
                      height: `${Math.max(4, penWidth * 2)}px`,
                      background: activeFillCss,
                      opacity: activeOpacity,
                    }}
                    aria-hidden="true"
                  />
                  {penWidth.toFixed(1)}px
                </span>
              </div>
              <input
                aria-label="Pen width"
                type="range"
                min={1}
                max={8}
                step={0.5}
                value={penWidth}
                onChange={(e) => onChangePenWidth(Number(e.target.value))}
                className="w-full accent-teal-400 cursor-pointer"
              />
            </div>
          </section>

          {/* Compact Zoom Controls */}
          <div className="flex items-center justify-between gap-2 rounded-2xl bg-slate-800/60 border border-white/8 px-3 py-2">
            <span className="text-[11px] font-semibold text-slate-300">Page Zoom</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onZoomBy(-0.25)}
                aria-label="Zoom out"
                className="min-w-[38px] min-h-[38px] rounded-xl bg-white/8 hover:bg-white/15 flex items-center justify-center transition-colors"
              >
                <Minus size={15} />
              </button>
              <span className="text-xs font-mono-nums font-semibold min-w-[46px] text-center">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => onZoomBy(0.25)}
                aria-label="Zoom in"
                className="min-w-[38px] min-h-[38px] rounded-xl bg-white/8 hover:bg-white/15 flex items-center justify-center transition-colors"
              >
                <Plus size={15} />
              </button>
              {zoom > 1.02 && (
                <button
                  type="button"
                  onClick={onResetZoom}
                  aria-label="Reset zoom"
                  className="min-h-[38px] px-2.5 rounded-xl bg-teal-600/25 hover:bg-teal-600/40 text-teal-200 text-xs font-semibold flex items-center gap-1"
                >
                  <RotateCcw size={13} />
                  Fit
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
