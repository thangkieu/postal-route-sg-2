import { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="pr-pop-in inline-flex items-center gap-1.5 h-10 px-3.5 rounded-2xl bg-white/90 backdrop-blur-xl ring-1 ring-slate-900/10 shadow-[0_12px_28px_-8px_rgba(15,23,42,0.22)] text-sm font-semibold text-accent-dark hover:bg-white hover:text-accent-darker transition-all cursor-pointer whitespace-nowrap"
        aria-label="Install Postals Route SG"
      >
        <Download className="w-4 h-4 shrink-0" />
        <span>Install</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="pr-pop-in inline-flex items-center gap-1.5 h-10 px-3.5 rounded-2xl bg-white/90 backdrop-blur-xl ring-1 ring-slate-900/10 shadow-[0_12px_28px_-8px_rgba(15,23,42,0.22)] text-sm font-semibold text-accent-dark hover:bg-white hover:text-accent-darker transition-all cursor-pointer whitespace-nowrap"
          aria-label="Install Postals Route SG on iPhone or iPad"
        >
          <Download className="w-4 h-4 shrink-0" />
          <span>Install</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-slate-950/35 backdrop-blur-sm p-4">
            <div className="pr-pop-in w-full max-w-sm rounded-2xl bg-white/95 backdrop-blur-xl ring-1 ring-slate-900/10 shadow-2xl p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <img
                    src="/apple-touch-icon.png"
                    alt="Postals Route SG icon"
                    className="w-11 h-11 rounded-xl ring-1 ring-slate-900/10 shrink-0"
                  />
                  <div>
                    <h3 className="text-base font-semibold text-slate-900">
                      Install Postals Route SG
                    </h3>
                    <p className="text-xs text-slate-500">
                      Add to your Home Screen
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-900/[0.05] rounded-lg cursor-pointer"
                  aria-label="Close install instructions"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <ol className="mt-4 space-y-2.5 text-sm text-slate-700">
                <li className="flex items-center gap-2.5">
                  <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-accent/15 text-accent-dark text-xs font-bold shrink-0">
                    1
                  </span>
                  <span className="inline-flex items-center gap-1.5 flex-wrap">
                    Tap the <strong>Share</strong>
                    <Share className="w-4 h-4 text-slate-500 inline" />
                    button in Safari.
                  </span>
                </li>
                <li className="flex items-center gap-2.5">
                  <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-accent/15 text-accent-dark text-xs font-bold shrink-0">
                    2
                  </span>
                  <span>
                    Scroll down and tap <strong>Add to Home Screen</strong>.
                  </span>
                </li>
              </ol>

              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full py-2.5 rounded-xl bg-gradient-to-b from-accent to-accent-dark text-white text-sm font-semibold shadow-sm cursor-pointer"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
