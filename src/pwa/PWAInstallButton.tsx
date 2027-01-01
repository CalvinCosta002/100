import React, { useState } from 'react';
import { Download, X } from 'lucide-react';
import { usePWAInstall } from './usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, isEmbedded, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  };

  // Show direct install on Chromium/Android/Desktop, iOS guide on Safari, or preview instructions if embedded
  if (!isInstallable && !isIOS && !isEmbedded) {
    return null;
  }

  return (
    <>
      <button
        onClick={handleClick}
        className="flex items-center gap-1.5 min-h-[40px] px-3 py-2 text-xs font-semibold text-amber-300 bg-amber-500/15 border border-amber-500/45 rounded-lg hover:bg-amber-500/25 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="w-4 h-4 shrink-0" />
        <span>Install App</span>
      </button>

      {showGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4">
          <div className="w-full max-w-sm rounded-xl bg-[#151a23] border border-slate-700 p-5 sm:p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-xl font-bold text-white">
                {isIOS ? 'Install on iPhone / iPad' : 'Install Earth2: Gary & Bat'}
              </h3>
              <button
                onClick={() => setShowGuide(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
                aria-label="Close install instructions"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="text-sm text-slate-300 space-y-2 list-decimal list-inside leading-relaxed">
                <li>
                  Open the app in Safari directly (outside the embedded preview if needed).
                </li>
                <li>
                  Tap the <strong className="text-white">Share</strong> button in Safari&apos;s
                  toolbar.
                </li>
                <li>
                  Scroll down and tap <strong className="text-white">Add to Home Screen</strong>.
                </li>
              </ol>
            ) : (
              <ol className="text-sm text-slate-300 space-y-2 list-decimal list-inside leading-relaxed">
                <li>
                  Open the app URL directly in its own Chrome or Edge tab (outside the embedded
                  preview frame).
                </li>
                <li>
                  Click <strong className="text-white">Install App</strong> in the top bar or use
                  the browser menu (<strong className="text-white">Install app</strong> /{' '}
                  <strong className="text-white">Add to Home screen</strong>).
                </li>
                <li>
                  Launch from your desktop or home screen for full-bleed wide-screen play and
                  offline support.
                </li>
              </ol>
            )}

            <button
              onClick={() => setShowGuide(false)}
              className="w-full min-h-[42px] rounded-lg bg-amber-500 text-slate-950 font-bold text-sm hover:bg-amber-400 transition-colors cursor-pointer"
            >
              Got It
            </button>
          </div>
        </div>
      )}
    </>
  );
};
