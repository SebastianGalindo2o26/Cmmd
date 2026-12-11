import { MENUS } from './menus.js';
import './menu-selector.css';

export function MenuSelector({ value, onChange }) {
  return <nav className="menu-selector" aria-label="Menú del restaurante">
    {MENUS.map((menu) => <button type="button" key={menu.id} aria-pressed={value === menu.id} onClick={() => onChange(menu.id)}>{menu.nombre}</button>)}
  </nav>;
}
