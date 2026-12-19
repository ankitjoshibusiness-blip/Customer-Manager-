import React, { useEffect, useState } from 'react';
import { AnimatedCubeLogo } from './CubeLogo';

export const APP_TAGLINE = 'Smart Loan Workspace · Docs & EMI';
/**
 * Total splash duration matches the logo animation choreography (4.0s <= 5.0s max):
 * 0.00–0.60s  Badge container arrives
 * 0.50–1.85s  Left, right & top isometric cube faces assemble
 * 1.75–2.60s  Edge strokes draw, cube settles, diagonal sheen sweeps
 * 2.30–3.10s  Wordmark & tagline glide in
 * 3.10–3.60s  Hold assembled brand frame
 * 3.60–4.00s  Smooth fade out into lock screen
 */
export const SPLASH_VISIBLE_MS = 3600;
export const SPLASH_FADE_MS = 400;
export const SPLASH_TOTAL_MS = SPLASH_VISIBLE_MS + SPLASH_FADE_MS;

interface SplashScreenProps {
  onComplete: () => void;
}

/**
 * Minimal cold-launch splash screen synchronized to the animated CUBE mark.
 */
export const SplashScreen: React.FC<SplashScreenProps> = ({ onComplete }) => {
  const [fading, setFading] = useState(false);

  useEffect(() => {
    const fadeTimer = window.setTimeout(() => setFading(true), SPLASH_VISIBLE_MS);
    const doneTimer = window.setTimeout(() => onComplete(), SPLASH_TOTAL_MS);

    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(doneTimer);
    };
  }, [onComplete]);

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Loading CUBE"
      data-testid="app-splash-screen"
      data-state={fading ? 'fading' : 'visible'}
      data-duration-ms={SPLASH_TOTAL_MS}
      className={`fixed inset-0 z-[200] flex flex-col items-center justify-center px-6 bg-[#F7F8FA] transition-opacity duration-[400ms] ease-out ${
        fading ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      {/* Subtle tonal surface glow centered behind the brand mark */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_45%,rgba(15,118,110,0.09)_0%,rgba(247,248,250,0)_52%)]"
      />

      <div className="relative flex flex-col items-center text-center max-w-sm">
        <AnimatedCubeLogo size={96} />

        <h1 className="mt-7 font-display text-[32px] leading-none font-bold tracking-[0.16em] text-[#0F172A] animate-splash-title">
          CUBE
        </h1>

        <p className="mt-3 text-[13px] sm:text-sm font-medium leading-snug tracking-[0.01em] text-[#475467] text-balance animate-splash-tagline">
          {APP_TAGLINE}
        </p>

        {/* Minimal hairline loading bar synced to SPLASH_VISIBLE_MS */}
        <div
          aria-hidden="true"
          className="mt-9 w-40 h-[3px] rounded-full bg-[#E2E8F0] overflow-hidden animate-splash-bar-wrap"
        >
          <div className="h-full w-full origin-left rounded-full bg-[#0F766E] animate-splash-progress" />
        </div>
      </div>
    </div>
  );
};
