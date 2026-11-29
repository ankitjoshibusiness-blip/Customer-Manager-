import JSZip from 'jszip';

export type LauncherMaskShape = 'squircle' | 'circle' | 'rounded' | 'teardrop';

export interface LauncherIconSpec {
  id: string;
  label: string;
  zipPath: string;
  size: number;
  mask: 'square' | 'circle' | 'rounded';
  density?: string;
}

export const ANDROID_LAUNCHER_SPECS: readonly LauncherIconSpec[] = [
  {
    id: 'mdpi-square',
    label: 'mipmap-mdpi (48×48)',
    zipPath: 'res/mipmap-mdpi/ic_launcher.png',
    size: 48,
    mask: 'rounded',
    density: 'mdpi',
  },
  {
    id: 'mdpi-round',
    label: 'mipmap-mdpi round (48×48)',
    zipPath: 'res/mipmap-mdpi/ic_launcher_round.png',
    size: 48,
    mask: 'circle',
    density: 'mdpi',
  },
  {
    id: 'hdpi-square',
    label: 'mipmap-hdpi (72×72)',
    zipPath: 'res/mipmap-hdpi/ic_launcher.png',
    size: 72,
    mask: 'rounded',
    density: 'hdpi',
  },
  {
    id: 'hdpi-round',
    label: 'mipmap-hdpi round (72×72)',
    zipPath: 'res/mipmap-hdpi/ic_launcher_round.png',
    size: 72,
    mask: 'circle',
    density: 'hdpi',
  },
  {
    id: 'xhdpi-square',
    label: 'mipmap-xhdpi (96×96)',
    zipPath: 'res/mipmap-xhdpi/ic_launcher.png',
    size: 96,
    mask: 'rounded',
    density: 'xhdpi',
  },
  {
    id: 'xhdpi-round',
    label: 'mipmap-xhdpi round (96×96)',
    zipPath: 'res/mipmap-xhdpi/ic_launcher_round.png',
    size: 96,
    mask: 'circle',
    density: 'xhdpi',
  },
  {
    id: 'xxhdpi-square',
    label: 'mipmap-xxhdpi (144×144)',
    zipPath: 'res/mipmap-xxhdpi/ic_launcher.png',
    size: 144,
    mask: 'rounded',
    density: 'xxhdpi',
  },
  {
    id: 'xxhdpi-round',
    label: 'mipmap-xxhdpi round (144×144)',
    zipPath: 'res/mipmap-xxhdpi/ic_launcher_round.png',
    size: 144,
    mask: 'circle',
    density: 'xxhdpi',
  },
  {
    id: 'xxxhdpi-square',
    label: 'mipmap-xxxhdpi (192×192)',
    zipPath: 'res/mipmap-xxxhdpi/ic_launcher.png',
    size: 192,
    mask: 'rounded',
    density: 'xxxhdpi',
  },
  {
    id: 'xxxhdpi-round',
    label: 'mipmap-xxxhdpi round (192×192)',
    zipPath: 'res/mipmap-xxxhdpi/ic_launcher_round.png',
    size: 192,
    mask: 'circle',
    density: 'xxxhdpi',
  },
  {
    id: 'playstore-512',
    label: 'Play Store / Web (512×512)',
    zipPath: 'playstore/ic_launcher_512.png',
    size: 512,
    mask: 'square',
  },
  {
    id: 'apple-touch-180',
    label: 'iOS Home Screen (180×180)',
    zipPath: 'web/apple-touch-icon.png',
    size: 180,
    mask: 'square',
  },
] as const;

export interface AdaptiveSafeMetrics {
  canvasSize: number;
  safeCircleDiameter: number;
  safeInset: number;
  cornerRadius: number;
}

/**
 * Computes Android Adaptive Icon keyline metrics (66dp safe zone inside 108dp full asset).
 */
export function computeAdaptiveSafeMetrics(canvasSize: number): AdaptiveSafeMetrics {
  const safeSize = Math.max(16, Math.round(canvasSize));
  const safeRatio = 66 / 108;
  const safeCircleDiameter = Math.round(safeSize * safeRatio);
  const safeInset = Math.round((safeSize - safeCircleDiameter) / 2);
  const cornerRadius = Math.round(safeSize * 0.22);
  return {
    canvasSize: safeSize,
    safeCircleDiameter,
    safeInset,
    cornerRadius,
  };
}

/**
 * Maps a preview mask shape to a CSS border-radius value matching standard Android/iOS launchers.
 */
export function getMaskBorderRadius(shape: LauncherMaskShape): string {
  switch (shape) {
    case 'circle':
      return '50%';
    case 'squircle':
      return '26%';
    case 'rounded':
      return '20%';
    case 'teardrop':
      return '50% 50% 16% 50%';
  }
}

export function buildAndroidPackReadme(): string {
  return [
    'Customer Manager — Launcher Icon Pack',
    '=====================================',
    '',
    'Included assets:',
    '- res/mipmap-mdpi/ic_launcher.png & ic_launcher_round.png (48x48)',
    '- res/mipmap-hdpi/ic_launcher.png & ic_launcher_round.png (72x72)',
    '- res/mipmap-xhdpi/ic_launcher.png & ic_launcher_round.png (96x96)',
    '- res/mipmap-xxhdpi/ic_launcher.png & ic_launcher_round.png (144x144)',
    '- res/mipmap-xxxhdpi/ic_launcher.png & ic_launcher_round.png (192x192)',
    '- playstore/ic_launcher_512.png (512x512 full-bleed for Google Play & Android Studio Image Asset)',
    '- web/apple-touch-icon.png (180x180 for iOS Add to Home Screen)',
    '',
    'Android Studio installation:',
    '1. Copy the contents of res/ into app/src/main/res/ in your Android Studio project.',
    '2. Or right-click app/src/main/res -> New -> Image Asset and select playstore/ic_launcher_512.png.',
  ].join('\n');
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

export async function renderIconSpecToBlob(
  image: HTMLImageElement,
  size: number,
  mask: 'square' | 'circle' | 'rounded'
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas for launcher icon export.');
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  ctx.save();
  if (mask === 'circle') {
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
  } else if (mask === 'rounded') {
    const metrics = computeAdaptiveSafeMetrics(size);
    drawRoundedRectPath(ctx, 0, 0, size, size, metrics.cornerRadius);
    ctx.clip();
  }

  ctx.drawImage(image, 0, 0, size, size);
  ctx.restore();

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to encode launcher icon PNG.'));
    }, 'image/png');
  });
}

export async function loadLogoImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load launcher logo image.'));
    img.src = src;
  });
}

export async function exportAndroidLauncherPackZip(logoSrc: string): Promise<{
  blob: Blob;
  fileName: string;
}> {
  const image = await loadLogoImageElement(logoSrc);
  const zip = new JSZip();

  for (const spec of ANDROID_LAUNCHER_SPECS) {
    const pngBlob = await renderIconSpecToBlob(image, spec.size, spec.mask);
    zip.file(spec.zipPath, pngBlob);
  }

  zip.file('README.txt', buildAndroidPackReadme());
  const blob = await zip.generateAsync({ type: 'blob' });
  return {
    blob,
    fileName: 'CustomerManager_Launcher_Icons_Android.zip',
  };
}
