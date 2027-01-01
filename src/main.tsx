import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import 'leaflet/dist/leaflet.css';
import { applyAccentTheme, loadSavedAccentKey } from './lib/accentTheme';
import App from './App.tsx';
import './index.css';

applyAccentTheme(loadSavedAccentKey());
registerSW({ immediate: true });

createRoot(document.getElementById('root')!).render(<App />);
