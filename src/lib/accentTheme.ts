export type AccentThemeKey =
  | 'ocean'
  | 'indigo'
  | 'emerald'
  | 'berry'
  | 'purple'
  | 'coral';

export interface AccentPalette {
  key: AccentThemeKey;
  label: string;
  swatch: string;
  accent: string;
  dark: string;
  darker: string;
  light: string;
  night: string;
  soft: string;
  fillRgba: string;
  shadowRgba: string;
  glowRgba: string;
}

export const ACCENT_STORAGE_KEY = 'postalroute_sg_accent_v1';

export const ACCENT_PALETTES: readonly AccentPalette[] = [
  {
    key: 'ocean',
    label: 'Ocean',
    swatch: '#2a5674',
    accent: '#3f798e',
    dark: '#2a5674',
    darker: '#1e3f56',
    light: '#5a9baa',
    night: '#7bbac2',
    soft: '#eef8f6',
    fillRgba: 'rgba(63, 121, 142, 0.22)',
    shadowRgba: 'rgba(42, 86, 116, 0.36)',
    glowRgba: 'rgba(42, 86, 116, 0.38)',
  },
  {
    key: 'indigo',
    label: 'Indigo',
    swatch: '#3730a3',
    accent: '#4f46e5',
    dark: '#3730a3',
    darker: '#312e81',
    light: '#6366f1',
    night: '#a5b4fc',
    soft: '#eef2ff',
    fillRgba: 'rgba(79, 70, 229, 0.20)',
    shadowRgba: 'rgba(55, 48, 163, 0.36)',
    glowRgba: 'rgba(79, 70, 229, 0.38)',
  },
  {
    key: 'emerald',
    label: 'Emerald',
    swatch: '#047857',
    accent: '#059669',
    dark: '#047857',
    darker: '#065f46',
    light: '#10b981',
    night: '#6ee7b7',
    soft: '#ecfdf5',
    fillRgba: 'rgba(5, 150, 105, 0.20)',
    shadowRgba: 'rgba(4, 120, 87, 0.36)',
    glowRgba: 'rgba(5, 150, 105, 0.36)',
  },
  {
    key: 'purple',
    label: 'Purple',
    swatch: '#6d28d9',
    accent: '#7c3aed',
    dark: '#6d28d9',
    darker: '#5b21b6',
    light: '#8b5cf6',
    night: '#c4b5fd',
    soft: '#f5f3ff',
    fillRgba: 'rgba(124, 58, 237, 0.20)',
    shadowRgba: 'rgba(109, 40, 217, 0.36)',
    glowRgba: 'rgba(124, 58, 237, 0.38)',
  },
  {
    key: 'berry',
    label: 'Berry',
    swatch: '#9d174d',
    accent: '#be185d',
    dark: '#9d174d',
    darker: '#831843',
    light: '#db2777',
    night: '#f9a8d4',
    soft: '#fdf2f8',
    fillRgba: 'rgba(190, 24, 93, 0.20)',
    shadowRgba: 'rgba(157, 23, 77, 0.36)',
    glowRgba: 'rgba(190, 24, 93, 0.38)',
  },
  {
    key: 'coral',
    label: 'Coral',
    swatch: '#cf5639',
    accent: '#e76f51',
    dark: '#c24c30',
    darker: '#9f3b22',
    light: '#f1947b',
    night: '#f4977f',
    soft: '#fff5f2',
    fillRgba: 'rgba(231, 111, 81, 0.22)',
    shadowRgba: 'rgba(231, 111, 81, 0.36)',
    glowRgba: 'rgba(231, 111, 81, 0.42)',
  },
];

export function getAccentPalette(key: AccentThemeKey): AccentPalette {
  return ACCENT_PALETTES.find((p) => p.key === key) ?? ACCENT_PALETTES[0];
}

export function loadSavedAccentKey(): AccentThemeKey {
  try {
    const raw = localStorage.getItem(ACCENT_STORAGE_KEY);
    if (raw && ACCENT_PALETTES.some((p) => p.key === raw)) {
      return raw as AccentThemeKey;
    }
  } catch {
    // Ignore storage errors
  }
  return 'ocean';
}

export function saveAccentKey(key: AccentThemeKey): void {
  try {
    localStorage.setItem(ACCENT_STORAGE_KEY, key);
  } catch {
    // Ignore storage errors
  }
}

export function applyAccentTheme(key: AccentThemeKey): AccentPalette {
  const palette = getAccentPalette(key);
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.style.setProperty('--pr-accent', palette.accent);
    root.style.setProperty('--pr-accent-dark', palette.dark);
    root.style.setProperty('--pr-accent-darker', palette.darker);
    root.style.setProperty('--pr-accent-light', palette.light);
    root.style.setProperty('--pr-accent-night', palette.night);
    root.style.setProperty('--pr-accent-soft', palette.soft);
    root.style.setProperty('--pr-accent-fill', palette.fillRgba);
    root.style.setProperty('--pr-accent-shadow', palette.shadowRgba);
    root.style.setProperty('--pr-accent-glow', palette.glowRgba);
  }
  return palette;
}
