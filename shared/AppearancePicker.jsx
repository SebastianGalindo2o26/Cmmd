import { useEffect, useState } from 'react';
import { getTheme, setTheme, THEME_EVENT } from './theme.js';

export function AppearancePicker() {
  const [theme, updateTheme] = useState(getTheme);
  useEffect(() => {
    const sync = () => updateTheme(getTheme());
    window.addEventListener(THEME_EVENT, sync);
    return () => window.removeEventListener(THEME_EVENT, sync);
  }, []);
  return <div className="theme-setting">
    <span>Apariencia</span>
    <div className="theme-options" role="group" aria-label="Apariencia">
      <button type="button" className="theme-option" aria-pressed={theme === 'light'} onClick={() => setTheme('light')}>Gris claro</button>
      <button type="button" className="theme-option" aria-pressed={theme === 'dark'} onClick={() => setTheme('dark')}>Oscuro</button>
    </div>
  </div>;
}
