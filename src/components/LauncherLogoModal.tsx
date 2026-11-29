import React, { useEffect, useState } from 'react';
import {
  Check,
  Download,
  FolderArchive,
  Grid,
  Moon,
  Smartphone,
  Sun,
  X,
} from 'lucide-react';
import launcherLogoImg from '../assets/images/customer_manager_launcher_logo_1795861839502.jpg';
import { triggerBlobDownload } from '../services/backup';
import {
  ANDROID_LAUNCHER_SPECS,
  exportAndroidLauncherPackZip,
  getMaskBorderRadius,
  loadLogoImageElement,
  renderIconSpecToBlob,
  type LauncherMaskShape,
} from '../utils/launcherIcon';

interface LauncherLogoModalProps {
  onDismiss: () => void;
}

const SHAPE_OPTIONS: Array<{ id: LauncherMaskShape; label: string }> = [
  { id: 'squircle', label: 'Squircle' },
  { id: 'circle', label: 'Android Circle' },
  { id: 'rounded', label: 'iOS Rounded' },
  { id: 'teardrop', label: 'Teardrop' },
];

export const LauncherLogoModal: React.FC<LauncherLogoModalProps> = ({ onDismiss }) => {
  const [shape, setShape] = useState<LauncherMaskShape>('squircle');
  const [darkWallpaper, setDarkWallpaper] = useState(true);
  const [showKeylines, setShowKeylines] = useState(false);
  const [busyAction, setBusyAction] = useState<'png512' | 'png192' | 'zip' | null>(null);
  const [doneMessage, setDoneMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    const handleAndroidBack = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      onDismiss();
    };
    window.addEventListener('androidback', handleAndroidBack, true);
    return () => window.removeEventListener('androidback', handleAndroidBack, true);
  }, [onDismiss]);

  const handleDownloadSingle = async (size: 512 | 192) => {
    const key = size === 512 ? 'png512' : 'png192';
    setBusyAction(key);
    setErrorMessage(null);
    setDoneMessage(null);
    try {
      const img = await loadLogoImageElement(launcherLogoImg);
      const blob = await renderIconSpecToBlob(img, size, size === 512 ? 'square' : 'rounded');
      triggerBlobDownload(blob, `customer_manager_ic_launcher_${size}.png`);
      setDoneMessage(`Downloaded ${size}×${size} PNG launcher icon.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to export PNG icon.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadAndroidZip = async () => {
    setBusyAction('zip');
    setErrorMessage(null);
    setDoneMessage(null);
    try {
      const { blob, fileName } = await exportAndroidLauncherPackZip(launcherLogoImg);
      triggerBlobDownload(blob, fileName);
      setDoneMessage('Downloaded Android mipmap + Play Store ZIP pack.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to generate Android ZIP pack.');
    } finally {
      setBusyAction(null);
    }
  };

  const borderRadius = getMaskBorderRadius(shape);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="launcher-logo-title"
      data-testid="launcher-logo-modal"
      className="fixed inset-0 z-50 bg-[#1B1330]/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
      onClick={onDismiss}
    >
      <div
        className="w-full max-w-3xl bg-white rounded-[28px] border border-[#E3D9F4] shadow-2xl overflow-hidden my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#E3D9F4] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <img
              src={launcherLogoImg}
              alt="Customer Manager launcher icon"
              referrerPolicy="no-referrer"
              className="w-10 h-10 rounded-xl object-cover shadow-sm"
            />
            <div>
              <h2 id="launcher-logo-title" className="text-lg font-bold text-[#211936]">
                App Launcher Logo
              </h2>
              <p className="text-xs text-[#77718A]">
                Customer Manager adaptive icon for Android, iOS &amp; Web Home Screen
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Close launcher logo studio"
            className="p-2 rounded-xl text-[#625A78] hover:bg-[#F5F1FC] hover:text-[#211936] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 grid md:grid-cols-12 gap-6 items-start">
          {/* Left: Adaptive Shape Showcase */}
          <div className="md:col-span-7 space-y-5">
            <div className="rounded-2xl bg-[#F5F1FC] border border-[#E3D9F4] p-6 flex flex-col items-center gap-5">
              <div className="flex items-center justify-between w-full">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#77718A]">
                  Adaptive Mask Preview
                </span>
                <button
                  type="button"
                  onClick={() => setShowKeylines((v) => !v)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1.5 border transition-colors ${
                    showKeylines
                      ? 'bg-[#7042C1] text-white border-[#7042C1]'
                      : 'bg-white text-[#625A78] border-[#E3D9F4] hover:border-[#7042C1]/40'
                  }`}
                >
                  <Grid className="w-3.5 h-3.5" />
                  Safe Zone
                </button>
              </div>

              {/* Large Icon Preview */}
              <div className="relative w-44 h-44 flex items-center justify-center">
                <div
                  className="w-40 h-40 overflow-hidden shadow-[0_18px_38px_-12px_rgba(76,29,149,0.45)] transition-all duration-300 relative"
                  style={{ borderRadius }}
                >
                  <img
                    src={launcherLogoImg}
                    alt="Customer Manager launcher icon preview"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover select-none"
                  />
                  {showKeylines && (
                    <div
                      aria-hidden="true"
                      className="absolute inset-0 pointer-events-none flex items-center justify-center"
                    >
                      <div className="w-[66%] h-[66%] rounded-full border border-dashed border-white/80" />
                      <div className="absolute inset-x-0 top-1/2 border-t border-white/30" />
                      <div className="absolute inset-y-0 left-1/2 border-l border-white/30" />
                    </div>
                  )}
                </div>
              </div>

              {/* Mask Selector */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 w-full">
                {SHAPE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setShape(opt.id)}
                    className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                      shape === opt.id
                        ? 'bg-[#7042C1] text-white border-[#7042C1]'
                        : 'bg-white text-[#625A78] border-[#E3D9F4] hover:border-[#7042C1]/40'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Density Preview Row */}
            <div className="rounded-2xl border border-[#E3D9F4] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold text-[#211936]">Multi-Size Legibility Check</p>
                <span className="text-[11px] font-mono-nums text-[#77718A]">
                  {ANDROID_LAUNCHER_SPECS.length} export assets
                </span>
              </div>
              <div className="flex items-end justify-between gap-3 pt-1">
                {[
                  { size: 64, label: 'xxhdpi' },
                  { size: 48, label: 'xhdpi' },
                  { size: 36, label: 'hdpi' },
                  { size: 28, label: 'mdpi' },
                  { size: 20, label: 'tab' },
                ].map((item) => (
                  <div key={item.label} className="flex flex-col items-center gap-1.5">
                    <div
                      className="overflow-hidden shadow-sm border border-[#E3D9F4]/60"
                      style={{
                        width: item.size,
                        height: item.size,
                        borderRadius,
                      }}
                    >
                      <img
                        src={launcherLogoImg}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <span className="text-[10px] font-mono-nums text-[#77718A]">{item.label}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Right: Phone Launcher Home Preview + Exports */}
          <div className="md:col-span-5 space-y-4">
            {/* Realistic Phone Launcher Preview */}
            <div className="rounded-2xl border border-[#E3D9F4] overflow-hidden">
              <div className="px-3.5 py-2.5 bg-[#FAF8FD] border-b border-[#E3D9F4] flex items-center justify-between">
                <span className="text-xs font-bold text-[#211936] flex items-center gap-1.5">
                  <Smartphone className="w-3.5 h-3.5 text-[#7042C1]" />
                  Home Screen Preview
                </span>
                <button
                  type="button"
                  onClick={() => setDarkWallpaper((v) => !v)}
                  aria-label="Toggle wallpaper theme"
                  className="px-2 py-1 rounded-lg bg-white border border-[#E3D9F4] text-[11px] font-semibold text-[#625A78] flex items-center gap-1 hover:text-[#211936]"
                >
                  {darkWallpaper ? <Sun className="w-3 h-3" /> : <Moon className="w-3 h-3" />}
                  {darkWallpaper ? 'Light' : 'Dark'}
                </button>
              </div>

              <div
                className={`p-5 transition-colors ${
                  darkWallpaper
                    ? 'bg-gradient-to-br from-[#161224] via-[#221A3D] to-[#13192B] text-white'
                    : 'bg-gradient-to-br from-[#EAE3FA] via-[#F7F3FF] to-[#DFECFA] text-[#1F1733]'
                }`}
              >
                <div className="flex items-center justify-between text-[10px] font-mono-nums opacity-75 mb-5">
                  <span>9:41</span>
                  <span>5G · 100%</span>
                </div>

                <div className="grid grid-cols-3 gap-4 items-start justify-items-center">
                  {/* Placeholder sibling app 1 */}
                  <div className="flex flex-col items-center gap-1.5 opacity-70">
                    <div
                      className="w-12 h-12 bg-sky-500/80 flex items-center justify-center text-white font-bold text-xs"
                      style={{ borderRadius }}
                    >
                      Cal
                    </div>
                    <span className="text-[10px] font-medium truncate max-w-[68px]">Calendar</span>
                  </div>

                  {/* Customer Manager Launcher Icon (Hero) */}
                  <div className="flex flex-col items-center gap-1.5">
                    <div
                      className="w-12 h-12 overflow-hidden shadow-lg ring-2 ring-[#2ED096]/60"
                      style={{ borderRadius }}
                    >
                      <img
                        src={launcherLogoImg}
                        alt="Customer Manager on home screen"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <span className="text-[10px] font-semibold truncate max-w-[78px]">
                      Customer Mgr
                    </span>
                  </div>

                  {/* Placeholder sibling app 2 */}
                  <div className="flex flex-col items-center gap-1.5 opacity-70">
                    <div
                      className="w-12 h-12 bg-emerald-500/80 flex items-center justify-center text-white font-bold text-xs"
                      style={{ borderRadius }}
                    >
                      Msg
                    </div>
                    <span className="text-[10px] font-medium truncate max-w-[68px]">Messages</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Export Actions */}
            <div className="space-y-2.5">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleDownloadAndroidZip}
                className="w-full py-2.5 px-4 rounded-xl bg-[#7042C1] hover:bg-[#5E35A8] text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
              >
                <FolderArchive className="w-4 h-4" />
                {busyAction === 'zip'
                  ? 'Building Android Pack…'
                  : 'Download Android Mipmap Pack (.ZIP)'}
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handleDownloadSingle(512)}
                  className="py-2 px-3 rounded-xl bg-[#FAF8FD] hover:bg-[#F0EAFB] border border-[#E3D9F4] text-[#211936] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60"
                >
                  <Download className="w-3.5 h-3.5 text-[#7042C1]" />
                  {busyAction === 'png512' ? 'Saving…' : '512×512 PNG'}
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handleDownloadSingle(192)}
                  className="py-2 px-3 rounded-xl bg-[#FAF8FD] hover:bg-[#F0EAFB] border border-[#E3D9F4] text-[#211936] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60"
                >
                  <Download className="w-3.5 h-3.5 text-[#7042C1]" />
                  {busyAction === 'png192' ? 'Saving…' : '192×192 PNG'}
                </button>
              </div>

              {doneMessage && (
                <p className="text-xs font-medium text-[#16845F] bg-[#ECFDF5] border border-[#A7F3D0] rounded-xl px-3 py-2 flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  {doneMessage}
                </p>
              )}
              {errorMessage && (
                <p className="text-xs font-medium text-[#B42318] bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-3 py-2">
                  {errorMessage}
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
