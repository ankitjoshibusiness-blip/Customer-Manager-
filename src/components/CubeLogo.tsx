import React from 'react';

interface CubeLogoProps {
  className?: string;
  size?: number;
  roundedClass?: string;
  alt?: string;
}

/**
 * Unified CUBE brand emblem used identically on Home header, Security/Lock screens,
 * Launcher studio previews, PWA manifest icons, favicons, and Android APK launcher icons.
 */
export const CubeLogo: React.FC<CubeLogoProps> = ({
  className = '',
  size,
  roundedClass = 'rounded-xl',
  alt = 'CUBE logo',
}) => {
  const gradPrefix = React.useId().replace(/:/g, '');
  const style = size ? { width: size, height: size } : undefined;
  return (
    <span
      role="img"
      aria-label={alt}
      style={style}
      className={`inline-flex items-center justify-center overflow-hidden shrink-0 select-none ${roundedClass} ${className}`}
    >
      <svg viewBox="0 0 512 512" className="w-full h-full block" aria-hidden="true">
        <defs>
          <linearGradient id={`${gradPrefix}-bg`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#148F85" />
            <stop offset="55%" stopColor="#0F766E" />
            <stop offset="100%" stopColor="#0A544F" />
          </linearGradient>
          <linearGradient id={`${gradPrefix}-top`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="100%" stopColor="#CCFBF1" />
          </linearGradient>
          <linearGradient id={`${gradPrefix}-left`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#99F6E4" />
            <stop offset="100%" stopColor="#5EEAD4" />
          </linearGradient>
          <linearGradient id={`${gradPrefix}-right`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#5EEAD4" />
            <stop offset="100%" stopColor="#2DD4BF" />
          </linearGradient>
        </defs>
        <rect width="512" height="512" fill={`url(#${gradPrefix}-bg)`} />
        <g strokeLinejoin="round" strokeLinecap="round">
          <polygon points="256,108 386,182 256,256 126,182" fill={`url(#${gradPrefix}-top)`} />
          <polygon points="126,182 256,256 256,404 126,330" fill={`url(#${gradPrefix}-left)`} />
          <polygon points="386,182 256,256 256,404 386,330" fill={`url(#${gradPrefix}-right)`} />
          <path
            d="M126 182 L256 256 L386 182 M256 256 L256 404"
            fill="none"
            stroke="#0F766E"
            strokeWidth="10"
          />
          <polygon
            points="256,108 386,182 386,330 256,404 126,330 126,182"
            fill="none"
            stroke="#F0FDFA"
            strokeWidth="11"
          />
        </g>
      </svg>
    </span>
  );
};

export const APP_TAGLINE = 'Smart Loan Workspace · Docs & EMI';

/**
 * Animated CUBE brand emblem displayed directly on the Login / Security Gate screen.
 * Uses the exact same SVG coordinates and gradients as CubeLogo so the mark
 * transitions seamlessly into the app icon and header mark.
 */
export const AnimatedCubeLogo: React.FC<{
  size?: number;
  className?: string;
}> = ({ size = 96, className = '' }) => {
  const gradPrefix = React.useId().replace(/:/g, '');
  return (
    <span
      role="img"
      aria-label="CUBE logo"
      style={{ width: size, height: size }}
      className={`relative inline-flex items-center justify-center overflow-hidden shrink-0 select-none rounded-[26px] ring-1 ring-[#0F766E]/15 shadow-[0_20px_48px_-14px_rgba(15,118,110,0.48)] animate-cube-container ${className}`}
    >
      <svg viewBox="0 0 512 512" className="w-full h-full block" aria-hidden="true">
        <defs>
          <linearGradient id={`${gradPrefix}-bg`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#148F85" />
            <stop offset="55%" stopColor="#0F766E" />
            <stop offset="100%" stopColor="#0A544F" />
          </linearGradient>
          <linearGradient id={`${gradPrefix}-top`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="100%" stopColor="#CCFBF1" />
          </linearGradient>
          <linearGradient id={`${gradPrefix}-left`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#99F6E4" />
            <stop offset="100%" stopColor="#5EEAD4" />
          </linearGradient>
          <linearGradient id={`${gradPrefix}-right`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#5EEAD4" />
            <stop offset="100%" stopColor="#2DD4BF" />
          </linearGradient>
          <clipPath id={`${gradPrefix}-clip`}>
            <rect width="512" height="512" />
          </clipPath>
        </defs>

        <rect width="512" height="512" fill={`url(#${gradPrefix}-bg)`} />

        {/* Subtle geometric cube assembly */}
        <g clipPath={`url(#${gradPrefix}-clip)`} strokeLinejoin="round" strokeLinecap="round">
          <g className="animate-cube-settle" style={{ transformOrigin: '256px 256px' }}>
            <polygon
              points="126,182 256,256 256,404 126,330"
              fill={`url(#${gradPrefix}-left)`}
              className="animate-cube-face-left"
            />
            <polygon
              points="386,182 256,256 256,404 386,330"
              fill={`url(#${gradPrefix}-right)`}
              className="animate-cube-face-right"
            />
            <polygon
              points="256,108 386,182 256,256 126,182"
              fill={`url(#${gradPrefix}-top)`}
              className="animate-cube-face-top"
            />
            <path
              d="M126 182 L256 256 L386 182 M256 256 L256 404"
              fill="none"
              stroke="#0F766E"
              strokeWidth="10"
              pathLength="1"
              className="animate-cube-stroke-inner"
            />
            <polygon
              points="256,108 386,182 386,330 256,404 126,330 126,182"
              fill="none"
              stroke="#F0FDFA"
              strokeWidth="11"
              pathLength="1"
              className="animate-cube-stroke-outer"
            />
          </g>
        </g>
      </svg>

      {/* Subtle diagonal glass sheen sweep after assembly completes */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-[-20%] -left-[60%] w-[55%] rotate-[24deg] bg-gradient-to-r from-transparent via-white/35 to-transparent animate-cube-sheen"
      />
    </span>
  );
};
