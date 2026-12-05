import React from 'react';
import { Phone } from 'lucide-react';
import {
  buildPhoneCallHref,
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
 * Semantic tel: anchor that redirects straight to the device's phone dialer.
 * Uses target="_top" so dialer navigation works both standalone and inside iframes,
 * stops event propagation so cards underneath aren't clicked, and delegates to an
 * optional Android WebView JS bridge when running inside a native WebView wrapper.
 */
export const PhoneCallButton: React.FC<PhoneCallButtonProps> = ({
  phone,
  label,
  size = 'md',
  showText = false,
  testId = 'call-mobile-link',
  className = '',
}) => {
  const href = buildPhoneCallHref(phone);
  const dialable = normalizeDialablePhone(phone);

  if (!href || !dialable) return null;

  const ariaLabel = label || `Call ${dialable}`;

  const sizeClass = showText
    ? 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold'
    : size === 'xs'
      ? 'inline-flex items-center justify-center w-7 h-7 rounded-full'
      : size === 'sm'
        ? 'inline-flex items-center justify-center w-8 h-8 rounded-full'
        : 'inline-flex items-center justify-center w-8 h-8 rounded-full';

  const iconClass = size === 'xs' ? 'w-3 h-3' : 'w-3.5 h-3.5';

  const handleClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.stopPropagation();
    if (tryNativeDialerBridge(phone)) {
      e.preventDefault();
    }
  };

  return (
    <a
      href={href}
      target="_top"
      rel="external"
      data-testid={testId}
      aria-label={ariaLabel}
      title={ariaLabel}
      onClick={handleClick}
      className={`${sizeClass} bg-[#ECFDF5] border border-[#A7F3D0] text-[#0F766E] hover:bg-[#0F766E] hover:text-white active:scale-95 transition-colors shrink-0 ${className}`}
    >
      <Phone className={iconClass} aria-hidden="true" />
      {showText && <span>Call</span>}
    </a>
  );
};
