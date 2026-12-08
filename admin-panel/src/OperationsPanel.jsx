import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { isDemo } from '../../shared/demo/client.js';

export function OperationsPanel({ session, money }) {
  const [view, setView] = useState('cuentas');
  const [orders, setOrders] = useState([]);
  const [tables, setTables] = useState([]);
  const [detail, setDetail] = useState(null);
  const [prints, setPrints] = useState({ tickets: [], habilitada: false });
  const [cash, setCash] = useState({ abierto: null, cierres: [] });
  const [events, setEvents] = useState([]);
  const [action, setAction] = useState(null);
  const [reason, setReason] = useState('');
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const inFlight = useRef(false);
  const detailRequest = useRef(0);
  // En desarrollo sin sesión el backend mantiene el modo AUTH_REQUIRED=false.
  const isAdmin = !session || session.rol === 'admin';

  async function refresh() {
    setError('');
    try {
      if (view === 'cuentas') {
        const [list, tableList] = await Promise.all([api('/operacion/ordenes'), api('/mesas')]);
        setOrders(list); setTables(tableList);
      }
      if (view === 'impresion') setPrints(await api('/operacion/impresiones'));
      if (view === 'caja') setCash(await api('/operacion/caja'));
      if (view === 'auditoria') setEvents(await api('/operacion/auditoria'));
    } catch (err) { setError(err.message); }
  }
  useEffect(() => { refresh(); }, [view]);

  useEffect(() => {
    if (!isDemo) return;
    const update = () => { refresh(); if (detail?.id) selectOrder(detail); };
    window.addEventListener('ccmm-demo-updated', update);
    return () => window.removeEventListener('ccmm-demo-updated', update);
  }, [view, detail?.id]);

  async function selectOrder(order) {
    const request = ++detailRequest.current;
    setDetail(null); setError('');
    try {
      const result = await api(`/ordenes/${order.id}`);
      if (request === detailRequest.current) setDetail(result);
    } catch (err) { setError(err.message); }
  }

  function prepare(title, path, field = null, choices = null) {
    setAction({ title, path, field, choices });
    setReason(''); setValue(''); setError(''); setNotice('');
  }

  async function execute(event) {
    event.preventDefault();
    if (busy || inFlight.current || !action) return;
    inFlight.current = true; setBusy(true); setError('');
    try {
      const body = { motivo: reason.trim() };
      if (action.field) body[action.field] = action.choices ? Number(value) : value;
      await api(action.path, { method: 'POST', body: JSON.stringify(body) });
      setAction(null); setNotice('Operación guardada en el historial.');
      await refresh();
      if (detail) await selectOrder(detail);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); inFlight.current = false; }
  }

  const date = (value) => value ? new Date(value).toLocaleString('es-GT') : '—';
  return <section className="operations-panel">
    <nav className="admin-nav" aria-label="Operación diaria">
      {[['cuentas', 'Cuentas y correcciones'], ['impresion', 'Tickets de cocina'], ['caja', 'Caja por turno'], ...(isAdmin ? [['auditoria', 'Historial de acciones']] : [])].map(([key, label]) =>
        <button key={key} disabled={busy} className={view === key ? 'active' : ''} onClick={() => { setView(key); setNotice(''); }}>{label}</button>)}
      <button disabled={busy} onClick={refresh}>Actualizar</button>
    </nav>
    {error && <p className="notice error" role="alert">{error}</p>}
    {notice && <p className="notice success" role="status">{notice}</p>}
    {view === 'cuentas' && <div className="operations-columns">
      <section className="panel data-panel"><h2>Cuentas recientes</h2><p className="form-note">Abiertas primero. Selecciona una cuenta para ver sus líneas y pagos.</p>
        <div className="operations-list">{orders.map((order) => <button key={order.id} className="secondary-button operation-order" onClick={() => selectOrder(order)}>
          <strong>Mesa {order.mesa_numero} · #{order.id}</strong><span>{order.estado} · {money(order.total)} · pagado {money(order.total_pagado)}</span>
        </button>)}{!orders.length && <p>No hay cuentas.</p>}</div>
      </section>
      <section className="panel data-panel">{detail ? <>
        <h2>Mesa {detail.mesa_numero} · Orden #{detail.id}</h2>
        <p>{detail.estado} · Total {money(detail.total)} · Saldo {money(detail.saldo)}</p>
        {detail.fusionada_en && <p>Unida a la orden #{detail.fusionada_en}.</p>}
        <h3>Productos</h3>
        {detail.items.map((item) => <div className="operation-line" key={item.id}>
          <div><strong>{item.cantidad} × {item.producto_nombre}</strong><small>{money(item.subtotal)}{item.anulado_at ? ` · ANULADO: ${item.anulacion_motivo}` : ''}</small></div>
          {isAdmin && detail.estado === 'abierta' && !item.anulado_at && <button className="link-button" onClick={() => prepare(`Anular ${item.cantidad} × ${item.producto_nombre} de la mesa ${detail.mesa_numero}`, `/operacion/ordenes/${detail.id}/items/${item.id}/anular`)}>Anular línea</button>}
        </div>)}
        <h3>Pagos</h3><p className="form-note">Anular corrige el registro; cualquier devolución de dinero o tarjeta se realiza fuera del sistema. Una cuenta pagada solo se reabre si su mesa está libre.</p>
        {detail.pagos.map((payment) => <div className="operation-line" key={payment.id}>
          <div><strong>{money(payment.monto)} · {payment.metodo}</strong><small>{date(payment.creado_at)}{payment.anulado_at ? ` · ANULADO: ${payment.anulacion_motivo}` : ''}</small></div>
          {isAdmin && !payment.anulado_at && ['abierta', 'pagada'].includes(detail.estado) && <button className="link-button" onClick={() => prepare(`Anular pago de ${money(payment.monto)} (${payment.metodo}) en mesa ${detail.mesa_numero}`, `/operacion/ordenes/${detail.id}/pagos/${payment.id}/anular`)}>Corregir pago</button>}
        </div>)}
        {detail.estado === 'abierta' && <div className="operation-buttons">
          <button className="secondary-button" onClick={() => prepare(`Mover la orden #${detail.id} a otra mesa`, `/operacion/ordenes/${detail.id}/mover`, 'mesa_id', tables.filter((table) => table.estado === 'libre').map((table) => ({ id: table.id, label: `Mesa ${table.numero}` })))}>Mover mesa</button>
          <button className="secondary-button" onClick={() => prepare(`Unir la orden #${detail.id} a otra cuenta sin pagos`, `/operacion/ordenes/${detail.id}/unir`, 'destino_id', orders.filter((order) => order.estado === 'abierta' && order.id !== detail.id).map((order) => ({ id: order.id, label: `Mesa ${order.mesa_numero} · #${order.id}` })))}>Unir cuentas</button>
          {isAdmin && <button className="secondary-button" onClick={() => prepare(`Cancelar toda la orden #${detail.id} y liberar la mesa ${detail.mesa_numero}`, `/operacion/ordenes/${detail.id}/cancelar`)}>Cancelar cuenta</button>}
        </div>}
      </> : <p>Selecciona una cuenta.</p>}</section>
    </div>}
    {view === 'impresion' && <section className="panel data-panel"><h2>Tickets de cocina</h2>
      <p>{isDemo ? 'Tickets simulados. Puedes recorrer la reimpresión; no se envía nada a una impresora real.' : <>{prints.habilitada ? 'Impresora configurada.' : 'Configura la impresora para activar los envíos.'} “Enviado” indica entrega por red; comprueba el papel en la impresora.</>}</p>
      {prints.tickets.map((job) => <div className="operation-line" key={job.id}>
        <div><strong>Ticket #{job.id} · Mesa {job.ticket.mesa_numero} · Orden #{job.orden_id}</strong><small>{job.status === 'printed' ? 'Enviado' : 'Pendiente'} · {job.attempts} intentos · {date(job.created_at)}{job.copia_de ? ` · COPIA de #${job.copia_de}` : ''}</small>{job.last_error && <small>{job.last_error}</small>}</div>
        <button className="secondary-button" disabled={!prints.habilitada} onClick={() => prepare(job.status === 'printed' ? `Reimprimir COPIA del ticket #${job.id}` : `Reintentar ticket #${job.id}`, `/operacion/impresiones/${job.id}/${job.status === 'printed' ? 'reimprimir' : 'reintentar'}`)}>{job.status === 'printed' ? 'Reimprimir copia' : 'Reintentar'}</button>
      </div>)}{!prints.tickets.length && <p>No hay tickets guardados.</p>}
    </section>}
    {view === 'caja' && <section className="panel data-panel"><h2>Caja general por turno</h2><p className="form-note">Los pagos se asignan al turno que esté abierto al cobrarlos. Los pagos anteriores sin turno no entran en este cierre.</p>
      {cash.abierto ? <><h3>Turno #{cash.abierto.id} · Desde {date(cash.abierto.abierto_at)}</h3>
        <p>Fondo inicial: {money(cash.abierto.fondo_inicial)} · Efectivo esperado: {money(cash.abierto.esperado_actual)} · Tarjeta: {money(cash.abierto.tarjeta_actual)}</p>
        <button className="primary" onClick={() => prepare(`Cerrar turno #${cash.abierto.id}. El cierre quedará congelado y sus pagos no se podrán anular.`, `/operacion/caja/${cash.abierto.id}/cerrar`, 'efectivo_contado')}>Contar efectivo y cerrar</button>
      </> : <button className="primary" onClick={() => prepare('Abrir turno general de caja', '/operacion/caja/abrir', 'fondo_inicial')}>Abrir caja</button>}
      <h3>Cierres anteriores</h3>{cash.cierres.map((shift) => <div className="operation-line" key={shift.id}><div><strong>Turno #{shift.id} · {date(shift.cerrado_at)}</strong><small>Esperado {money(shift.efectivo_esperado)} · Contado {money(shift.efectivo_contado)} · Diferencia {money(shift.diferencia)} · Tarjeta {money(shift.tarjeta)}</small></div></div>)}
    </section>}
    {view === 'auditoria' && <section className="panel data-panel"><h2>Historial de acciones</h2>{events.map((event) => <div className="operation-line" key={event.id}><div><strong>{event.accion} · {event.entidad} #{event.entidad_id}</strong><small>{date(event.creado_at)} · {event.usuario_nombre}</small><p>{event.motivo}</p><pre>{JSON.stringify(event.detalle, null, 2)}</pre></div></div>)}</section>}
    {action && <div className="admin-login-backdrop"><form className="admin-login-dialog operation-dialog" role="dialog" aria-modal="true" aria-labelledby="operation-title" onSubmit={execute}>
      <h2 id="operation-title">Confirmar operación</h2><p>{action.title}</p>
      {action.field && <label>{action.choices ? 'Destino' : action.field === 'fondo_inicial' ? 'Fondo inicial (Q)' : 'Efectivo contado (Q)'}
        {action.choices ? <select required value={value} disabled={busy} onChange={(event) => setValue(event.target.value)}><option value="">Selecciona destino</option>{action.choices.map((choice) => <option key={choice.id} value={choice.id}>{choice.label}</option>)}</select>
          : <input required type="number" min="0" step="0.01" max="99999999.99" value={value} disabled={busy} onChange={(event) => setValue(event.target.value)} />}
      </label>}
      <label>Motivo<textarea required autoFocus minLength={3} maxLength={500} value={reason} disabled={busy} onChange={(event) => setReason(event.target.value)} /></label>
      {error && <p role="alert">{error}</p>}
      <div className="form-actions"><button type="button" className="secondary-button" disabled={busy} onClick={() => setAction(null)}>Volver</button><button className="primary" disabled={busy || reason.trim().length < 3}>{busy ? 'Guardando…' : 'Confirmar'}</button></div>
    </form></div>}
  </section>;
}
