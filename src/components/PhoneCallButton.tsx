import React, { useEffect, useState } from 'react';
import { Phone } from 'lucide-react';
import {
  buildPhoneCallHref,
  isEmbeddedInIframe,
  isLegacyAndroidWebViewWithoutDialer,
  normalizeDialablePhone,
  tryNativeDialerBridge,
} from '../utils/customerFormHelpers';

interface PhoneCallButtonProps {
  phone?: string | null;
  label?: string;
  size?: 'xs' | 'sm' | 'md';
  showText?: boolean;
  testId?: string;
  className?: string;
}

/**
 * Semantic tel: anchor that opens the device phone dialer safely across all runtimes:
 * - Native Android APK: invokes window.AndroidDialer.openDialer() (Intent.ACTION_DIAL)
 * - Standalone mobile browser / PWA: uses clean native <a href="tel:...">
 * - Embedded iframe (e.g. AI Studio preview): uses target="_blank" rel="noopener noreferrer"
 *   so the browser can escape iframe sandboxing without rendering an error page inside the frame
 * - Older Android WebView APK without dialer bridge: prevents ERR_UNKNOWN_URL_SCHEME webpage
 *   errors and copies the phone number with a clear notice
 */
export const PhoneCallButton: React.FC<PhoneCallButtonProps> = ({
  phone,
  label,
  size = 'md',
  showText = false,
  testId = 'call-mobile-link',
  className = '',
}) => {
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);
  const href = buildPhoneCallHref(phone);
  const dialable = normalizeDialablePhone(phone);
  const embedded = isEmbeddedInIframe();

  useEffect(() => {
    if (!fallbackNotice) return;
    const timer = window.setTimeout(() => setFallbackNotice(null), 3500);
    return () => window.clearTimeout(timer);
  }, [fallbackNotice]);

  if (!href || !dialable) return null;

  const ariaLabel = label || `Call ${dialable}`;

  const sizeClass = showText
    ? 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold'
    : size === 'xs'
      ? 'inline-flex items-center justify-center w-7 h-7 rounded-full'
      : 'inline-flex items-center justify-center w-8 h-8 rounded-full';

  const iconClass = size === 'xs' ? 'w-3 h-3' : 'w-3.5 h-3.5';

  const handleClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.stopPropagation();

    if (tryNativeDialerBridge(phone)) {
      e.preventDefault();
      return;
    }

    if (isLegacyAndroidWebViewWithoutDialer()) {
      e.preventDefault();
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        void navigator.clipboard.writeText(dialable).catch(() => {});
      }
      setFallbackNotice(`Copied ${dialable} — update app APK for 1-tap dialer`);
    }
  };

  return (
    <>
      <a
        href={href}
        target={embedded ? '_blank' : undefined}
        rel={embedded ? 'noopener noreferrer' : 'external'}
        data-testid={testId}
        aria-label={ariaLabel}
        title={ariaLabel}
        onClick={handleClick}
        className={`${sizeClass} bg-[#ECFDF5] border border-[#A7F3D0] text-[#0F766E] hover:bg-[#0F766E] hover:text-white active:scale-95 transition-colors shrink-0 ${className}`}
      >
        <Phone className={iconClass} aria-hidden="true" />
        {showText && <span>Call</span>}
      </a>
      {fallbackNotice && (
        <div
          role="status"
          onClick={(e) => {
            e.stopPropagation();
            setFallbackNotice(null);
          }}
          className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 max-w-[92vw] px-4 py-2.5 rounded-xl bg-[#0F172A] text-white text-xs font-medium shadow-xl text-center"
        >
          {fallbackNotice}
        </div>
      )}
    </>
  );
};
