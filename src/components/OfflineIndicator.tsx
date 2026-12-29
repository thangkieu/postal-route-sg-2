import { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';

export function OfflineIndicator() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  if (isOnline) return null;

  return (
    <div className="pr-pop-in inline-flex items-center gap-2 px-3.5 py-2 rounded-2xl bg-slate-900/92 backdrop-blur-md text-white text-sm font-medium shadow-lg whitespace-nowrap">
      <WifiOff className="w-4 h-4 text-amber-400 shrink-0" />
      <span>Offline — using cached data</span>
    </div>
  );
}
