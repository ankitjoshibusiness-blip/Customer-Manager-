export type ColorGradientSpec = {
  id: string;
  label: string;
  from: string;
  to: string;
  angle: number;
};

export const PDF_QUICK_SWATCHES: readonly string[] = [
  '#0F172A',
  '#DC2626',
  '#2563EB',
  '#0F766E',
  '#D97706',
  '#7C3AED',
  '#DB2777',
  '#FFFFFF',
];

export const PDF_GRADIENT_PRESETS: readonly ColorGradientSpec[] = [
  { id: 'ocean-teal', label: 'Ocean', from: '#0F766E', to: '#0284C7', angle: 135 },
  { id: 'sunset-coral', label: 'Sunset', from: '#EA580C', to: '#E11D48', angle: 135 },
  { id: 'royal-indigo', label: 'Indigo', from: '#4F46E5', to: '#9333EA', angle: 135 },
  { id: 'emerald-mint', label: 'Mint', from: '#059669', to: '#14B8A6', angle: 135 },
  { id: 'amber-gold', label: 'Amber', from: '#D97706', to: '#EAB308', angle: 135 },
  { id: 'rose-plum', label: 'Berry', from: '#BE185D', to: '#7E22CE', angle: 135 },
  { id: 'graphite-ink', label: 'Slate', from: '#0F172A', to: '#475569', angle: 135 },
];

export const MIN_ANNOTATION_OPACITY = 0.1;
export const MAX_ANNOTATION_OPACITY = 1;

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

export function normalizeHex(input: string, fallback = '#0F172A'): string {
  const trimmed = (input || '').trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(trimmed)) {
    const expanded = trimmed
      .split('')
      .map((c) => c + c)
      .join('');
    return `#${expanded.toUpperCase()}`;
  }
  if (/^[0-9a-fA-F]{6}$/.test(trimmed)) {
    return `#${trimmed.toUpperCase()}`;
  }
  return fallback;
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = normalizeHex(hex).slice(1);
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toByte = (v: number) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0');
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`.toUpperCase();
}

export function hsvToHex(h: number, s: number, v: number): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = clamp(s, 0, 1);
  const val = clamp(v, 0, 1);

  const c = val * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = val - c;

  let rp = 0;
  let gp = 0;
  let bp = 0;

  if (hue < 60) {
    rp = c;
    gp = x;
  } else if (hue < 120) {
    rp = x;
    gp = c;
  } else if (hue < 180) {
    gp = c;
    bp = x;
  } else if (hue < 240) {
    gp = x;
    bp = c;
  } else if (hue < 300) {
    rp = x;
    bp = c;
  } else {
    rp = c;
    bp = x;
  }

  return rgbToHex((rp + m) * 255, (gp + m) * 255, (bp + m) * 255);
}

export function hexToHsv(hex: string): { h: number; s: number; v: number } {
  const { r, g, b } = hexToRgb(hex);
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;

  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;

  let h = 0;
  if (delta > 0) {
    if (max === rn) {
      h = 60 * (((gn - bn) / delta) % 6);
    } else if (max === gn) {
      h = 60 * ((bn - rn) / delta + 2);
    } else {
      h = 60 * ((rn - gn) / delta + 4);
    }
  }
  if (h < 0) h += 360;

  const s = max === 0 ? 0 : delta / max;
  return { h, s, v: max };
}

/**
 * Converts pointer offset `(dx, dy)` relative to the color wheel center into HSV.
 * Values outside the circle smoothly clamp to saturation = 1 at the wheel rim.
 */
export function pointToWheelHsv(
  dx: number,
  dy: number,
  radius: number,
  value: number
): { h: number; s: number; v: number } {
  const safeRadius = Math.max(1, radius);
  const dist = Math.hypot(dx, dy);
  const s = clamp(dist / safeRadius, 0, 1);
  let angle = (Math.atan2(dy, dx) * 180) / Math.PI;
  if (angle < 0) angle += 360;
  return {
    h: angle,
    s,
    v: clamp(value, 0, 1),
  };
}

/**
 * Converts HSV `(h, s)` into `(x, y)` coordinates inside a wheel of size `radius * 2`.
 */
export function wheelHsvToPoint(h: number, s: number, radius: number): { x: number; y: number } {
  const safeRadius = Math.max(1, radius);
  const rad = (((h % 360) + 360) % 360) * (Math.PI / 180);
  const r = clamp(s, 0, 1) * safeRadius;
  return {
    x: safeRadius + Math.cos(rad) * r,
    y: safeRadius + Math.sin(rad) * r,
  };
}

export function interpolateHexColor(hexA: string, hexB: string, t: number): string {
  const ratio = clamp(t, 0, 1);
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  return rgbToHex(
    a.r + (b.r - a.r) * ratio,
    a.g + (b.g - a.g) * ratio,
    a.b + (b.b - a.b) * ratio
  );
}

export function buildCssLinearGradient(grad: ColorGradientSpec): string {
  const angle = Math.round(((grad.angle % 360) + 360) % 360);
  return `linear-gradient(${angle}deg, ${normalizeHex(grad.from)}, ${normalizeHex(grad.to)})`;
}

export function clampOpacity(alpha: number): number {
  const clamped = clamp(alpha, MIN_ANNOTATION_OPACITY, MAX_ANNOTATION_OPACITY);
  return Math.round(clamped * 100) / 100;
}

export function effectiveStrokeOpacity(kind: 'pen' | 'highlight', opacity?: number): number {
  const base = clampOpacity(opacity ?? 1);
  if (kind === 'highlight') {
    return Math.round(0.32 * base * 1000) / 1000;
  }
  return base;
}

/**
 * Converts a CSS linear-gradient angle (0deg = bottom->top, 90deg = left->right)
 * to normalized unit square coordinates `(x1, y1) -> (x2, y2)` for SVG/Canvas gradients.
 */
export function gradientAngleToUnitLine(angleDeg: number): {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
} {
  const rad = ((((angleDeg % 360) + 360) % 360) * Math.PI) / 180;
  const vx = Math.sin(rad);
  const vy = -Math.cos(rad);
  return {
    x1: 0.5 - vx * 0.5,
    y1: 0.5 - vy * 0.5,
    x2: 0.5 + vx * 0.5,
    y2: 0.5 + vy * 0.5,
  };
}
