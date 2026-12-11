import './theme.css';

const storageKey = 'ccmm_appearance';
export const THEME_EVENT = 'ccmm-theme-change';
const valid = (value) => value === 'light' || value === 'dark';
let defaultTheme = 'light';
let listening = false;

function savedTheme() {
  try { const value = localStorage.getItem(storageKey); if (valid(value)) return value; } catch { /* La apariencia también funciona sin almacenamiento. */ }
  return defaultTheme;
}
export function getTheme() {
  return document.documentElement.dataset.theme || savedTheme();
}
function applyTheme(value) {
  document.documentElement.dataset.theme = value;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', value === 'dark' ? '#171d27' : '#dce1e7');
  window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: value }));
  return value;
}
export function setTheme(value) {
  if (!valid(value)) return getTheme();
  try { localStorage.setItem(storageKey, value); } catch { /* Conserva el cambio durante esta visita. */ }
  return applyTheme(value);
}
export function initTheme(fallback = 'light') {
  defaultTheme = valid(fallback) ? fallback : 'light';
  applyTheme(savedTheme());
  if (!listening) {
    listening = true;
    window.addEventListener('storage', (event) => {
      if (event.key === storageKey || event.key === null) applyTheme(savedTheme());
    });
  }
}
