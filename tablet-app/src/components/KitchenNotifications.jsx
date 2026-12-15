import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import '../../../shared/header-icon.css';

export function KitchenNotifications({ userId, token, refreshKey, onError, onOpenTable }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState({ notificaciones: [], no_leidas: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);
  const root = useRef(null);
  const button = useRef(null);
  const errorHandler = useRef(onError);
  errorHandler.current = onError;
  const userQuery = `usuario_id=${userId}`;

  useEffect(() => {
    let active = true;
    async function refresh() {
      if (!Number.isInteger(userId) || userId <= 0) { setLoading(false); return; }
      try {
        const result = await api(`/notificaciones?${userQuery}`);
        if (active) { setData(result); setError(''); }
      } catch (err) {
        if (active) {
          setError('No se pudieron cargar los avisos de cocina.');
          if (err.status === 401) errorHandler.current(err);
        }
      } finally { if (active) setLoading(false); }
    }
    refresh();
    const onFocus = () => { if (document.visibilityState === 'visible' && navigator.onLine) refresh(); };
    const timer = setInterval(onFocus, 30000);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      active = false; clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [userId, token, refreshKey]);

  useEffect(() => {
    if (!open) return;
    const outside = (event) => { if (!root.current?.contains(event.target)) setOpen(false); };
    const escape = (event) => { if (event.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [open]);

  async function read(notification, goToTable = false) {
    if (busyId) return;
    setBusyId(notification.id); setError('');
    try {
      if (goToTable && !(await onOpenTable(notification))) return;
      const result = await api(`/notificaciones/${notification.id}/leida?${userQuery}`, { method: 'PATCH' });
      setData((current) => ({
        no_leidas: Math.max(0, current.no_leidas - (current.notificaciones.some((item) => item.id === notification.id && !item.leida_at) ? 1 : 0)),
        notificaciones: current.notificaciones.map((item) => item.id === notification.id ? { ...item, leida_at: result.leida_at } : item),
      }));
      if (goToTable) setOpen(false);
    } catch (err) {
      setError('No se pudo marcar el aviso. Intenta de nuevo.');
      if (err.status === 401) errorHandler.current(err);
    } finally { setBusyId(null); }
  }

  return <div ref={root} className="kitchen-notifications">
    <button ref={button} type="button" className={`notification-bell header-icon-button ${data.no_leidas ? 'has-unread' : ''}`} aria-label="Notificaciones de cocina" aria-expanded={open} aria-controls="kitchen-notifications-panel" onClick={() => setOpen(!open)}>
      <svg aria-hidden="true" focusable="false" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" /><path d="M10 20a2 2 0 0 0 4 0" /></svg>
      {data.no_leidas > 0 && <span className="notification-count">{data.no_leidas > 99 ? '99+' : data.no_leidas}</span>}
      <span className="sr-only" role="status">{data.no_leidas} avisos de cocina sin leer</span>
    </button>
    {open && <section id="kitchen-notifications-panel" className="notification-panel" aria-label="Pedidos listos para recoger">
      <header><div><h2>Pedidos listos</h2><p>Tus rondas · cocina</p></div><button type="button" aria-label="Cerrar notificaciones" onClick={() => { setOpen(false); button.current?.focus(); }}>×</button></header>
      {error && <p className="notification-error" role="alert">{error}</p>}
      {loading && <p className="notification-empty">Cargando avisos…</p>}
      {!loading && !data.notificaciones.length && <p className="notification-empty">Los avisos de tus rondas aparecerán aquí cuando cocina pulse Listo.</p>}
      <div className="notification-list">{data.notificaciones.map((notification) => <article key={notification.id} className={`kitchen-notification ${notification.leida_at ? 'read' : 'unread'}`}>
        <div className="notification-title"><strong>Mesa {notification.mesa_numero}</strong><time dateTime={notification.creado_at}>{new Date(notification.creado_at).toLocaleTimeString('es-GT', { hour: '2-digit', minute: '2-digit' })}</time></div>
        <p>{notification.cantidad} × {notification.producto_nombre}</p><small>Listo para recoger en cocina</small>
        <div className="notification-actions"><button type="button" disabled={Boolean(busyId)} onClick={() => read(notification, true)}>Ver mesa</button>{!notification.leida_at && <button type="button" disabled={Boolean(busyId)} onClick={() => read(notification)}>Marcar leído</button>}</div>
      </article>)}</div>
    </section>}
  </div>;
}
