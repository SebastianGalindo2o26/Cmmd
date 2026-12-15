import { useEffect, useRef, useState } from 'react';
import './account-menu.css';
import './header-icon.css';
import { AppearancePicker } from './AppearancePicker.jsx';

const roleNames = { mesero: 'Mesero', cajero: 'Cajero', cocina: 'Cocina', admin: 'Administrador' };

export function AccountMenu({ user, onLogin, onLogout, disabled = false, children }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const trigger = useRef(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event) => { if (!root.current?.contains(event.target)) setOpen(false); };
    const escape = (event) => { if (event.key === 'Escape') { setOpen(false); trigger.current?.focus(); } };
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [open]);
  return <div className="operator-account" ref={root}>
    <button ref={trigger} className="account-trigger header-icon-button" type="button" aria-label="Menú de usuario" aria-expanded={open} title={user?.nombre ?? 'Mi cuenta'} onClick={() => setOpen(!open)}>
      <svg aria-hidden="true" focusable="false" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="7" r="3.5" /><path d="M5 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1" /></svg>
    </button>
    {open && <section className="account-popover" aria-label="Mi cuenta">
      <div className="account-summary"><strong>{user?.nombre ?? user?.usuario ?? 'Sin sesión'}</strong>{user ? <small>@{user.usuario} · {roleNames[user.rol] ?? user.rol}</small> : <small className="account-mode">Modo sin sesión</small>}</div>
      {children}
      <AppearancePicker />
      <button className="account-action" type="button" disabled={disabled} onClick={() => { setOpen(false); if (user) onLogout(); else onLogin(); }}>{user ? 'Cerrar sesión' : 'Iniciar sesión'}</button>
    </section>}
  </div>;
}
