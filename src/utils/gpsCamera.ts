export interface CameraAttemptSpec {
  label: string;
  constraints: MediaStreamConstraints;
  videoOnlyFallback: boolean;
  delayBeforeMs: number;
}

/**
 * Builds an ordered fallback ladder of getUserMedia constraints tailored for
 * Android WebView (Camera2 + WebRTC audio) and desktop/mobile browsers.
 *
 * Keeps simple `audio: true` (avoiding rigid APM constraints that reject on many
 * Android WebViews) and gracefully falls back to video-only if the microphone
 * cannot be opened so the video camera preview still starts.
 */
export function buildCameraConstraintLadder(
  videoMode: boolean,
  facingMode: 'environment' | 'user'
): CameraAttemptSpec[] {
  if (videoMode) {
    return [
      {
        label: 'HD video + audio',
        constraints: {
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: true,
        },
        videoOnlyFallback: false,
        delayBeforeMs: 0,
      },
      {
        label: 'SD video + audio',
        constraints: {
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 640 },
            height: { ideal: 480 },
          },
          audio: true,
        },
        videoOnlyFallback: false,
        delayBeforeMs: 450,
      },
      {
        label: 'Default video + audio',
        constraints: {
          video: true,
          audio: true,
        },
        videoOnlyFallback: false,
        delayBeforeMs: 250,
      },
      {
        label: 'HD video without microphone',
        constraints: {
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        },
        videoOnlyFallback: true,
        delayBeforeMs: 250,
      },
      {
        label: 'Default video without microphone',
        constraints: {
          video: true,
          audio: false,
        },
        videoOnlyFallback: true,
        delayBeforeMs: 200,
      },
    ];
  }

  return [
    {
      label: 'HD photo',
      constraints: {
        video: {
          facingMode: { ideal: facingMode },
          width: { ideal: 1600 },
          height: { ideal: 1200 },
        },
        audio: false,
      },
      videoOnlyFallback: false,
      delayBeforeMs: 0,
    },
    {
      label: 'SD photo',
      constraints: {
        video: {
          facingMode: { ideal: facingMode },
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      },
      videoOnlyFallback: false,
      delayBeforeMs: 400,
    },
    {
      label: 'Default photo',
      constraints: {
        video: true,
        audio: false,
      },
      videoOnlyFallback: false,
      delayBeforeMs: 200,
    },
  ];
}

/**
 * Selects a compatible MediaRecorder MIME type based on whether an audio track
 * is actually present on the MediaStream. Requesting `vp8,opus` without an audio
 * track throws NotSupportedError on Android WebView / Chromium.
 */
export function selectVideoRecorderMimeType(
  hasAudio: boolean,
  isTypeSupported: (mime: string) => boolean
): string {
  const candidates = hasAudio
    ? [
        'video/webm;codecs=vp8,opus',
        'video/webm;codecs=vp9,opus',
        'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
        'video/webm',
        'video/mp4',
      ]
    : [
        'video/webm;codecs=vp8',
        'video/webm;codecs=vp9',
        'video/mp4;codecs=avc1.42E01E',
        'video/webm',
        'video/mp4',
      ];

  for (const candidate of candidates) {
    try {
      if (isTypeSupported(candidate)) return candidate;
    } catch {
      // Ignore probe error and try next codec
    }
  }
  return '';
}

/**
 * Computes capped, even-aligned recording dimensions for Android hardware
 * MediaCodec compatibility (odd dimensions can fail to start VP8/H.264 encoders).
 */
export function computeRecordingDimensions(
  srcWidth: number,
  srcHeight: number,
  maxLongEdge = 1280
): { width: number; height: number } {
  const safeW = Math.max(2, Math.round(srcWidth || 640));
  const safeH = Math.max(2, Math.round(srcHeight || 480));
  const longEdge = Math.max(safeW, safeH);
  const scale = longEdge > maxLongEdge ? maxLongEdge / longEdge : 1;
  const even = (n: number) => Math.max(2, Math.floor(n / 2) * 2);
  return {
    width: even(safeW * scale),
    height: even(safeH * scale),
  };
}

export function formatRecordingDuration(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = String(Math.floor(clamped / 60)).padStart(2, '0');
  const secs = String(clamped % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}
