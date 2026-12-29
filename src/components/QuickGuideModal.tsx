import { MapPin, Route, Umbrella, Bookmark, X } from 'lucide-react';

interface QuickGuideModalProps {
  open: boolean;
  onClose: () => void;
}

const GUIDE_STEPS = [
  {
    icon: MapPin,
    title: 'Plot or reuse a list',
    body: 'Enter HDB blocks or 6-digit postal codes (e.g. Blk 287B Jurong East St 21 or 650309), paste a whole WhatsApp list, or pick a saved Predefined list to plot in one tap.',
  },
  {
    icon: Route,
    title: 'Tap pins to group a run',
    body: 'Simply tap any dark pin on the map to add it to your cluster—tap again to remove. Coral numbered pins calculate the shortest order across Drive, Moto, Cycle, or Walk.',
  },
  {
    icon: Umbrella,
    title: 'Check sheltered walkways & transit',
    body: 'Open Layers to view sheltered walkways during rain or nearby MRT & bus stops—tap any bus stop or station to add it straight into your run.',
  },
  {
    icon: Bookmark,
    title: 'Save predefined lists & routes',
    body: 'Keep simple reusable postal lists under Predefined (so you never re-type them) or save finished meal rounds under Routes in Saved.',
  },
];

export function QuickGuideModal({ open, onClose }: QuickGuideModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[1100] flex items-center justify-center bg-slate-950/35 backdrop-blur-sm p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-guide-title"
    >
      <div
        className="pr-pop-in w-full max-w-md max-h-[88dvh] overflow-y-auto rounded-2xl bg-white/96 backdrop-blur-xl ring-1 ring-slate-900/10 shadow-[0_24px_60px_-16px_rgba(15,23,42,0.34)] p-5"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header with App Icon + Name */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/pwa-192x192.png"
              alt="Postals Route SG icon"
              className="w-12 h-12 rounded-2xl ring-1 ring-slate-900/8 shadow-sm shrink-0 bg-[#fefcfa]"
            />
            <div className="min-w-0">
              <h2
                id="quick-guide-title"
                className="text-lg font-bold text-slate-900 tracking-tight leading-tight"
              >
                Postals Route SG
              </h2>
              <p className="text-sm text-[#c24c30] font-medium mt-0.5">
                Meals on Wheels Route Planner
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-900/[0.06] rounded-xl transition-colors cursor-pointer shrink-0"
            aria-label="Close quick guide"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="mt-3.5 text-sm text-slate-600 leading-relaxed">
          Quickly plot Singapore addresses, group stops into a delivery cluster, and check sheltered walkways before heading out on your meal round.
        </p>

        {/* Steps */}
        <ol className="mt-4 space-y-3">
          {GUIDE_STEPS.map((step, idx) => {
            const Icon = step.icon;
            return (
              <li
                key={step.title}
                className="flex items-start gap-3 p-3 rounded-xl bg-slate-50/90 ring-1 ring-slate-900/5"
              >
                <span className="flex items-center justify-center w-8 h-8 rounded-xl bg-[#e76f51]/14 text-[#c24c30] shrink-0 mt-0.5">
                  <Icon className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-slate-900">
                    {idx + 1}. {step.title}
                  </h3>
                  <p className="text-[13px] text-slate-600 leading-snug mt-0.5">
                    {step.body}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>

        <div className="mt-5 flex items-center justify-between gap-3">
          <span className="text-xs text-slate-500">
            Tip: Tap <strong>?</strong> anytime to reopen this guide.
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-gradient-to-b from-[#e76f51] to-[#cf5639] hover:from-[#ec7f63] hover:to-[#cf5639] text-white text-sm font-semibold shadow-sm transition-all cursor-pointer whitespace-nowrap shrink-0"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
