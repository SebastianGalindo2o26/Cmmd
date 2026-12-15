import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoStore, DEMO_STATE_KEY, demoDate } from '../../shared/demo/store.js';

function setup() {
  const data = new Map([['pos_auth_token', 'production-session']]);
  const events = [];
  const storage = { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
  const store = createDemoStore({ storage, now: () => Date.parse('2026-12-08T18:00:00Z'), emit: (event, payload) => events.push({ event, payload }) });
  const call = (path, body, headers = {}) => store.request(path, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body), headers });
  const open = (mesa = 1) => call(`/mesas/${mesa}/abrir`, { usuario_id: 2 });
  const add = (id, cantidad = 1) => call(`/ordenes/${id}/items`, { items: [{ producto_id: 4, cantidad, modificadores: [1] }] });
  return { store, data, events, call, open, add };
}

test('los ejemplos están completos y aislados de la sesión real', () => {
  const { call, data, store } = setup();
  assert.equal(call('/productos').length, 14);
  assert.equal(call('/mesas').filter((table) => table.estado === 'libre').length, 6);
  assert.equal(call('/ordenes/cocina/activas').length, 2);
  assert.equal(call('/auth/config').auth_required, false);
  assert.equal(data.get('pos_auth_token'), 'production-session');
  assert.ok(data.has(DEMO_STATE_KEY));
  assert.equal(JSON.stringify(store.snapshot()).includes('password'), false);
});

test('pedido, extras, cocina, pagos parciales, correlativo y reporte', () => {
  const { call, open, add, store, events } = setup();
  const order = open();
  assert.equal(add(order.id, 2).total, '106.00');
  assert.throws(() => call(`/ordenes/${order.id}/pagos`, { metodo: 'efectivo', monto: '10.00' }), /cocina/);
  const sent = call(`/ordenes/${order.id}/enviar-cocina`, {});
  assert.equal(sent.evento, 'nueva_orden');
  for (const estado of ['preparando', 'listo', 'entregado']) {
    const result = store.request(`/ordenes/${order.id}/items/${sent.items[0].id}/estado`, { method: 'PATCH', body: JSON.stringify({ estado }) });
    assert.equal(result.nuevo_estado, estado);
  }
  assert.equal(call(`/ordenes/${order.id}/pagos`, { metodo: 'efectivo', monto: '40.00' }).saldo, '66.00');
  const before = store.snapshot();
  assert.throws(() => call(`/ordenes/${order.id}/pagos`, { metodo: 'tarjeta', monto: '66.01' }), /inválidos/);
  assert.deepEqual(store.snapshot(), before, 'Un rechazo no escribe un estado parcial');
  const paid = call(`/ordenes/${order.id}/pagos`, { metodo: 'tarjeta', monto: '66.00' });
  assert.equal(paid.orden_cerrada.correlativo, 42);
  assert.equal(call('/mesas')[0].estado, 'libre');
  assert.equal(call('/reportes/ventas-dia').resumen.ventas, '180.00');
  assert.equal(call('/operacion/caja').abierto.esperado_actual, '214.00');
  assert.equal(call('/ordenes/dia/2026-12-08').length, 2);
  assert.ok(events.some(({ event }) => event === 'orden_cerrada'));
});

test('reintentar la misma ronda no duplica productos ni tickets', () => {
  const { call, open, store } = setup();
  const order = open();
  const path = `/ordenes/${order.id}/items`;
  const body = { items: [{ producto_id: 7, cantidad: 1 }] };
  const key = { 'Idempotency-Key': 'same-items' };
  assert.deepEqual(call(path, body, key), call(path, body, key));
  const sendKey = { 'Idempotency-Key': 'same-send' };
  assert.deepEqual(call(`/ordenes/${order.id}/enviar-cocina`, {}, sendKey), call(`/ordenes/${order.id}/enviar-cocina`, {}, sendKey));
  assert.equal(call(`/ordenes/${order.id}`).items.length, 1);
  assert.equal(store.snapshot().tickets.filter((job) => job.orden_id === order.id).length, 1);
});

test('reintentar eliminaciones que devuelven null conserva auditoría y estado', () => {
  const { store, call } = setup();
  const product = call('/productos', { nombre: 'Prueba de reintento', precio: 5, categoria_id: 1 });
  for (const path of ['/mesas/1', `/productos/${product.id}`]) {
    const request = () => store.request(path, { method: 'DELETE', headers: { 'Idempotency-Key': `delete-${path}` } });
    assert.equal(request(), null);
    const saved = store.snapshot();
    assert.equal(request(), null);
    assert.deepEqual(store.snapshot(), saved, 'El reintento no repite auditoría ni modifica datos');
  }
});

test('los snapshots entre instancias se actualizan y reiniciar restaura la demo', () => {
  const { store, call, open, data } = setup();
  const other = createDemoStore({ storage: { getItem: (key) => data.get(key), setItem: (key, value) => data.set(key, value) } });
  const order = open();
  assert.equal(other.request('/mesas')[0].orden_abierta_id, order.id);
  assert.equal(call(`/ordenes/${order.id}/liberar-vacia`, {}).estado, 'cancelada');
  const replacement = open();
  call(`/ordenes/${order.id}/liberar-vacia`, {});
  assert.equal(call('/mesas')[0].orden_abierta_id, replacement.id);
  store.reset();
  assert.equal(call('/mesas')[0].estado, 'libre');
  assert.equal(data.get('pos_auth_token'), 'production-session');
});

test('corregir, mover, unir y cancelar cuentas modifica únicamente datos locales', () => {
  const { call, open, add } = setup();
  const source = open(); add(source.id);
  const destination = open(3); add(destination.id);
  call(`/operacion/ordenes/${source.id}/mover`, { motivo: 'Mover demo', mesa_id: 4 });
  assert.equal(call('/mesas')[0].estado, 'libre');
  call(`/operacion/ordenes/${source.id}/unir`, { motivo: 'Unir demo', destino_id: destination.id });
  assert.equal(call(`/ordenes/${destination.id}`).total, '106.00');
  const item = call(`/ordenes/${destination.id}`).items[0];
  call(`/operacion/ordenes/${destination.id}/items/${item.id}/anular`, { motivo: 'Error demo' });
  assert.equal(call(`/ordenes/${destination.id}`).total, '53.00');
  call(`/operacion/ordenes/${destination.id}/cancelar`, { motivo: 'Cancelar demo' });
  assert.equal(call('/mesas')[2].estado, 'libre');
  assert.ok(call('/operacion/auditoria').some((entry) => entry.accion === 'demo_cancelar'));
});

test('caja cerrada impide corregir sus pagos y permite un turno nuevo', () => {
  const { call } = setup();
  const closed = call('/operacion/caja/1/cerrar', { motivo: 'Cierre demo', efectivo_contado: '174.00' });
  assert.equal(closed.diferencia, '0.00');
  assert.throws(() => call('/operacion/ordenes/3/pagos/1/anular', { motivo: 'Error demo' }), /cerrado/);
  call('/operacion/caja/abrir', { motivo: 'Abrir demo', fondo_inicial: '50.00' });
  assert.equal(call('/operacion/caja').abierto.esperado_actual, '50.00');
  assert.throws(() => call('/operacion/caja/abrir', { motivo: 'Abrir demo', fondo_inicial: '50.00' }), /abierto/);
});

test('Listo directo notifica al remitente de la ronda y conserva lectura, mesa y cuenta actuales', () => {
  const { call, open, add, store, events } = setup();
  const order = open(); add(order.id);
  const sent = store.request(`/ordenes/${order.id}/enviar-cocina`, { method: 'POST', actorId: 5, body: JSON.stringify({ usuario_id: 2 }) });
  const item = sent.items[0];
  assert.equal(item.enviado_por, 5);
  const readyPath = `/ordenes/${order.id}/items/${item.id}/estado`;
  const ready = () => store.request(readyPath, { method: 'PATCH', body: JSON.stringify({ estado: 'listo' }) });
  ready(); ready();
  assert.equal(events.filter(({ event }) => event === 'notificacion_cocina').length, 1);
  assert.equal(events.find(({ event }) => event === 'notificacion_cocina').payload.usuario_id, 5);
  const own = () => store.request('/notificaciones?usuario_id=2', { actorId: 5 });
  const notice = own().notificaciones[0];
  assert.equal(own().no_leidas, 1);
  assert.equal(call('/notificaciones?usuario_id=2').notificaciones.some((n) => n.item_id === item.id), false);
  assert.throws(() => store.request(`/notificaciones/${notice.id}/leida?usuario_id=5`, { method: 'PATCH', actorId: 2 }), (error) => error.status === 404);
  const read = () => store.request(`/notificaciones/${notice.id}/leida?usuario_id=2`, { method: 'PATCH', actorId: 5 });
  assert.deepEqual(read(), read());
  assert.equal(own().no_leidas, 0);
  call(`/operacion/ordenes/${order.id}/mover`, { motivo: 'Mover mesa', mesa_id: 4 });
  assert.equal(own().notificaciones[0].mesa_numero, 4);
  const destination = open(3);
  call(`/operacion/ordenes/${order.id}/unir`, { motivo: 'Unir cuentas', destino_id: destination.id });
  assert.equal(own().notificaciones[0].orden_id, destination.id);
  assert.equal(own().notificaciones[0].mesa_numero, 3);
  call(`/operacion/ordenes/${destination.id}/items/${item.id}/anular`, { motivo: 'Producto anulado' });
  assert.equal(own().notificaciones.length, 0);
  assert.equal(store.request('/auth/me', { actorId: 5 }).usuario.id, 5);
});

test('datos anteriores incorporan avisos sin borrar órdenes ni duplicarlos al recargar', () => {
  const { store, data, call } = setup();
  const old = store.snapshot();
  delete old.notifications;
  old.orders.forEach((order) => order.items.forEach((item) => { delete item.enviado_por; }));
  data.set(DEMO_STATE_KEY, JSON.stringify(old));
  const notifications = call('/notificaciones?usuario_id=2');
  assert.equal(notifications.no_leidas, 1);
  assert.equal(notifications.notificaciones[0].item_id, 2);
  assert.deepEqual(call('/notificaciones?usuario_id=2'), notifications);
  assert.equal(store.snapshot().orders.length, old.orders.length);
});

test('retirar mesas conserva ventas y reactivar permite volver a usarlas', () => {
  const { call, store, open } = setup();
  const history = structuredClone(store.snapshot().orders);
  store.request('/mesas/1', { method: 'DELETE' });
  assert.equal(call('/mesas').some((table) => table.id === 1), false);
  assert.equal(call('/ordenes/3').mesa_numero, 1);
  assert.deepEqual(store.snapshot().orders, history);
  assert.throws(() => open(1), (error) => error.status === 404);
  assert.throws(() => call('/operacion/ordenes/3/pagos/1/anular', { motivo: 'Reabrir venta' }), /Reactiva/);
  assert.throws(() => store.request('/mesas/2', { method: 'DELETE' }), /cuenta abierta/);
  store.request('/mesas/1', { method: 'DELETE' });
  assert.equal(call('/mesas', { numero: 1 }).id, 1);
  assert.throws(() => call('/mesas', { numero: 1 }), /existe/);
  const added = call('/mesas', { numero: 9 });
  assert.equal(call('/mesas').find((table) => table.id === added.id).numero, 9);
  assert.throws(() => call('/mesas', { numero: 2147483648 }), (error) => error.status === 400);
});

test('productos por menú y cambios compatibles con datos anteriores', () => {
  const { call, store, data } = setup();
  assert.ok(call('/productos?menu=desayuno').some((product) => product.nombre === 'Desayuno chapín'));
  assert.equal(call('/productos?menu=desayuno').some((product) => product.id === 4), false);
  for (const menu of ['desayuno', 'almuerzo_cena']) assert.ok(call(`/productos?menu=${menu}`).some((product) => product.id === 8));
  const product = { nombre: 'Huevos nuevos', precio: 20, categoria_id: 2, menus: ['desayuno'] };
  const saved = call('/productos', product);
  store.request(`/productos/${saved.id}`, { method: 'PUT', body: JSON.stringify({ nombre: product.nombre, precio: 22 }) });
  assert.deepEqual(call(`/productos/${saved.id}`).menus, ['desayuno']);
  for (const menus of [[], ['otro'], ['desayuno', 'desayuno']]) {
    assert.throws(() => call('/productos', { ...product, menus }), (error) => error.status === 400);
  }
  assert.throws(() => call('/productos?menu=otro'), (error) => error.status === 400);
  const old = store.snapshot();
  old.products.forEach((product) => { delete product.menus; });
  old.tables.forEach((table) => { delete table.activo; });
  data.set(DEMO_STATE_KEY, JSON.stringify(old));
  assert.equal(call('/mesas').length, old.tables.length);
  assert.ok(call('/productos').every((product) => product.menus[0] === 'almuerzo_cena'));
  assert.deepEqual(store.snapshot().orders, old.orders);
});

test('catálogo editable y usuarios de prueba sin contraseñas almacenadas', () => {
  const { call, store } = setup();
  const product = call('/productos', { nombre: 'Plato demo nuevo', precio: '12.50', categoria_id: 2, activo: true });
  assert.equal(call('/productos?activo=true').at(-1).id, product.id);
  store.request(`/productos/${product.id}`, { method: 'DELETE' });
  assert.equal(call('/productos?activo=true').some((p) => p.id === product.id), false);
  const user = call('/usuarios', { nombre: 'Visitante', usuario: 'visitante', rol: 'mesero', password: 'do-not-store-this' });
  assert.equal(JSON.stringify(store.snapshot()).includes('do-not-store-this'), false);
  assert.equal(call('/auth/login', { usuario: user.usuario, password: 'demo1234' }).usuario.id, user.id);
  assert.throws(() => call('/auth/login', { usuario: 'admin_demo', password: 'incorrecta' }), /demo1234/);
  assert.equal(demoDate(Date.parse('2026-12-09T02:00:00Z')), '2026-12-08');
});
