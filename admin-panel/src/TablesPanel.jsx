import { useEffect, useState } from 'react';
import { api } from './api.js';

export function TablesPanel({ refreshKey, onError, onMessage }) {
  const [tables, setTables] = useState([]);
  const [number, setNumber] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  async function reload() {
    try { setTables(await api('/mesas')); }
    catch (error) { onError(error); }
    finally { setLoading(false); }
  }
  useEffect(() => {
    reload();
    const focus = () => { if (document.visibilityState === 'visible') reload(); };
    window.addEventListener('focus', focus);
    return () => window.removeEventListener('focus', focus);
  }, [refreshKey]);
  async function add(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await api('/mesas', { method: 'POST', body: JSON.stringify({ numero: Number(number) }) });
      setNumber(''); await reload(); onMessage('Mesa agregada. Ya está disponible en las tablets.');
    } catch (error) { onError(error); }
    finally { setBusy(false); }
  }
  async function remove(table) {
    if (busy || !window.confirm(`¿Quitar la mesa ${table.numero}? Se conservará su historial.`)) return;
    setBusy(true);
    try {
      await api(`/mesas/${table.id}`, { method: 'DELETE' });
      await reload(); onMessage('Mesa retirada. Su historial se conserva.');
    } catch (error) { onError(error); await reload(); }
    finally { setBusy(false); }
  }
  return <section className="panel tables-admin" aria-label="Administrar mesas">
    <div className="panel-heading"><div><p className="eyebrow">DISTRIBUCIÓN</p><h2>Mesas</h2></div><span>{tables.length} activas</span></div>
    <p>Agrega mesas o retira las que ya no se usan. Las ocupadas se pueden quitar cuando se cierre su cuenta.</p>
    <form className="table-create-form" onSubmit={add}>
      <label>Número de mesa<input required type="number" min="1" step="1" max="2147483647" value={number} onChange={(event) => setNumber(event.target.value)} /></label>
      <button className="primary" disabled={busy || loading}>Agregar mesa</button>
    </form>
    {loading && <p role="status">Cargando mesas…</p>}
    <div className="tables-admin-grid">{tables.map((table) => <article className="table-admin-card" key={table.id}>
      <div><h3>Mesa {table.numero}</h3><span>{table.estado === 'libre' ? 'Libre' : 'Ocupada'}</span></div>
      <button className="secondary-button" type="button" disabled={busy || table.estado !== 'libre' || Boolean(table.orden_abierta_id)} aria-label={`Quitar mesa ${table.numero}`} onClick={() => remove(table)}>Quitar</button>
    </article>)}</div>
    {!loading && !tables.length && <p>No hay mesas. Agrega la primera para empezar.</p>}
  </section>;
}
