import { useEffect, useRef, useState } from 'react';
import './account-menu.css';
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
    <button ref={trigger} className="account-trigger" type="button" aria-label="Menú de usuario" aria-expanded={open} title={user?.nombre ?? 'Mi cuenta'} onClick={() => setOpen(!open)}>
      <svg aria-hidden="true" width="25" height="25" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="12" cy="8" r="4" /><path d="M4 21v-2a8 8 0 0 1 16 0v2" /></svg>
    </button>
    {open && <section className="account-popover" aria-label="Mi cuenta">
      <div className="account-summary"><strong>{user?.nombre ?? user?.usuario ?? 'Sin sesión'}</strong>{user ? <small>@{user.usuario} · {roleNames[user.rol] ?? user.rol}</small> : <small className="account-mode">Modo sin sesión</small>}</div>
      {children}
      <AppearancePicker />
      <button className="account-action" type="button" disabled={disabled} onClick={() => { setOpen(false); if (user) onLogout(); else onLogin(); }}>{user ? 'Cerrar sesión' : 'Iniciar sesión'}</button>
    </section>}
  </div>;
}
