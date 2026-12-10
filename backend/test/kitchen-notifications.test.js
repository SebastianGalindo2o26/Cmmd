import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { Server } from 'socket.io';
import { io as connect } from 'socket.io-client';

process.env.DATABASE_URL ??= 'postgres://unused:unused@localhost:5432/unused';
process.env.AUTH_REQUIRED = 'true';
const { app } = await import('../src/app.js');
const { pool } = await import('../src/db/connection.js');
const { createToken } = await import('../src/auth.js');
const { configureKitchenSockets } = await import('../src/sockets/cocina.js');

test('Listo avisa solo al mesero que envió la ronda y guarda la campanita', async (t) => {
  // HTTP, autorización y Socket.io reales; respuestas SQL simuladas.
  const users = [1, 2, 3, 4].map((id) => ({ id, usuario: `user-${id}`, rol: id === 4 ? 'cocina' : 'mesero' }));
  const tokens = Object.fromEntries(users.map((user) => [user.id, createToken(user)]));
  let state = {
    order: { id: 10, estado: 'abierta', usuario_id: 1, mesa_id: 7, mesa_numero: 7, total: '20.00' },
    items: [{ id: 11, orden_id: 10, producto_id: 1, producto_nombre: 'Pollo', cantidad: 1, estado: 'pendiente', enviado_cocina_at: null, enviado_por: null, anulado_at: null }],
    notifications: [],
  };
  let before;
  let failInsert = false;
  const sql = [];
  function rows(value = []) { return { rows: structuredClone(value), rowCount: value.length }; }
  async function query(text, values = []) {
    sql.push(text);
    if (text === 'BEGIN') { before = structuredClone(state); return rows(); }
    if (text === 'ROLLBACK') { state = before; return rows(); }
    if (text === 'COMMIT') return rows();
    if (text.includes('SELECT o.id') && text.includes('FROM ordenes')) return rows([state.order]);
    if (text.startsWith('SELECT id FROM usuarios')) return rows(users.filter((user) => user.id === values[0] && user.rol !== 'cocina'));
    if (text.includes('AS tenia_rondas')) return rows([{ tenia_rondas: state.items.some((item) => item.enviado_cocina_at) }]);
    if (text.includes('SET enviado_cocina_at')) {
      const items = state.items.filter((item) => !item.enviado_cocina_at && !item.anulado_at);
      items.forEach((item) => { item.enviado_cocina_at = new Date().toISOString(); item.enviado_por = values[1]; });
      return rows(items);
    }
    if (text.includes('WHERE i.id = ANY')) return rows(state.items);
    if (text.includes('FOR UPDATE OF i')) return rows(state.items.filter((item) => item.id === values[0] && !item.anulado_at));
    if (text.startsWith('UPDATE items_orden SET estado')) { const item = state.items.find((item) => item.id === values[1]); item.estado = values[0]; return rows([item]); }
    if (text.includes('INSERT INTO notificaciones_cocina')) {
      if (failInsert) throw new Error('Fallo de base de datos controlado');
      if (state.notifications.some((notification) => notification.item_id === values[2])) return rows();
      const notification = { id: String(state.notifications.length + 1), usuario_id: values[0], orden_id: values[1], item_id: values[2], creado_at: new Date().toISOString(), leida_at: null };
      state.notifications.push(notification); return rows([notification]);
    }
    if (text.includes('FROM notificaciones_cocina n')) {
      const list = state.notifications.filter((notification) => notification.usuario_id === values[0]);
      return rows(list.map((notification) => ({ ...notification, no_leidas: list.filter((n) => !n.leida_at).length, mesa_id: 7, mesa_numero: 7, producto_nombre: 'Pollo', cantidad: 1 })));
    }
    if (text.includes('UPDATE notificaciones_cocina')) {
      const notification = state.notifications.find((n) => Number(n.id) === values[0] && n.usuario_id === values[1]);
      if (!notification) return rows(); notification.leida_at ??= new Date().toISOString(); return rows([notification]);
    }
    throw new Error(`SQL no previsto por el fixture: ${text}`);
  }
  t.mock.method(pool, 'connect', async () => ({ query, release() {} }));
  t.mock.method(pool, 'query', query);
  const server = createServer(app);
  const io = new Server(server); app.set('io', io); configureKitchenSockets(io);
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const clients = [];
  const received = { 1: [], 2: [], 3: [] };
  async function api(path, user = 2, method = 'GET', body) {
    const response = await fetch(`${origin}/api${path}`, { method,
      headers: { ...(user ? { Authorization: `Bearer ${tokens[user]}` } : {}), 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  }
  const ready = () => api('/ordenes/10/items/11/estado', 4, 'PATCH', { estado: 'listo' });
  try {
    for (const id of [1, 2, 3]) {
      const client = connect(origin, { query: { tipo: 'tablet' }, auth: { token: tokens[id], usuario_id: 3 } });
      client.on('notificacion_cocina', (notification) => received[id].push(notification));
      clients.push(client); await once(client, 'connect');
    }
    await t.test('el remitente autenticado prevalece sobre el dueño de mesa y el cuerpo', async () => {
      const result = await api('/ordenes/10/enviar-cocina', 2, 'POST', { usuario_id: 3 });
      assert.equal(result.status, 200); assert.equal(state.items[0].enviado_por, 2);
    });
    await t.test('un toque pasa de pendiente a listo y notifica solo al remitente', async () => {
      const event = once(clients[1], 'notificacion_cocina');
      assert.equal((await ready()).status, 200);
      const [notification] = await event;
      assert.equal(notification.usuario_id, 2); assert.equal(notification.mesa_numero, 7); assert.equal(notification.producto_nombre, 'Pollo');
      assert.equal(state.items[0].estado, 'listo'); assert.equal(state.notifications.length, 1);
      assert.equal(sql.at(-1), 'COMMIT');
      assert.equal(received[1].length, 0, 'El propietario original no recibe la ronda de otro mesero');
      assert.equal(received[3].length, 0, 'Otros meseros no reciben el aviso');
    });
    await t.test('Listo repetido no duplica aviso ni evento', async () => {
      const result = await ready(); assert.equal(result.status, 200); assert.equal(result.body.cambio, false);
      assert.equal(state.notifications.length, 1); assert.equal(received[2].length, 1);
    });
    await t.test('la campanita recupera avisos propios e ignora IDs ajenos del query', async () => {
      const own = await api('/notificaciones?usuario_id=1');
      assert.equal(own.status, 200); assert.equal(own.body.no_leidas, 1); assert.equal(own.body.notificaciones[0].usuario_id, 2);
      const other = await api('/notificaciones?usuario_id=2', 1);
      assert.equal(other.body.notificaciones.length, 0);
      assert.equal((await api('/notificaciones', 4)).status, 403);
      assert.equal((await api('/notificaciones', null)).status, 401);
    });
    await t.test('solo el destinatario puede leer, y la lectura es idempotente', async () => {
      assert.equal((await api('/notificaciones/1/leida?usuario_id=2', 1, 'PATCH')).status, 404);
      const readEvent = once(clients[1], 'notificacion_leida');
      const first = await api('/notificaciones/1/leida', 2, 'PATCH'); await readEvent;
      assert.equal(first.status, 200);
      const second = await api('/notificaciones/1/leida', 2, 'PATCH');
      assert.equal(second.body.leida_at, first.body.leida_at);
      assert.equal((await api('/notificaciones')).body.no_leidas, 0);
    });
    await t.test('rechaza retrocesos, productos sin enviar, anulados y cuentas cerradas', async () => {
      assert.equal((await api('/ordenes/10/items/11/estado', 4, 'PATCH', { estado: 'preparando' })).status, 409);
      state.items[0].estado = 'pendiente'; state.items[0].enviado_cocina_at = null;
      assert.equal((await ready()).status, 409);
      state.items[0].anulado_at = new Date().toISOString(); assert.equal((await ready()).status, 404);
      state.items[0].anulado_at = null; state.order.estado = 'pagada'; assert.equal((await ready()).status, 409);
      state.order.estado = 'abierta';
      assert.equal((await api('/ordenes/10/items/11/estado', 2, 'PATCH', { estado: 'listo' })).status, 403);
    });
    await t.test('si falla guardar el aviso, también revierte Listo y no emite', async (subtest) => {
      state.items[0].enviado_cocina_at = new Date().toISOString(); failInsert = true;
      subtest.mock.method(console, 'error', () => {});
      assert.equal((await ready()).status, 500);
      assert.equal(state.items[0].estado, 'pendiente'); assert.equal(received[2].length, 1); assert.equal(sql.at(-1), 'ROLLBACK');
      failInsert = false;
    });
  } finally {
    for (const client of clients) client.close();
    await new Promise((done) => io.close(done));
    if (server.listening) await new Promise((done) => server.close(done));
    app.set('io', null);
  }
});
