import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { createDemoHandler } from '../../server/demo-handler.mjs';
import { createMemoryDemoRepository, createPostgresDemoRepository } from '../../server/demo-repository.mjs';

async function serverFor(handler) {
  const server = createServer(handler); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  return { url: `http://127.0.0.1:${server.address().port}/api/demo`, close: () => new Promise((done) => server.close(done)) };
}

test('API compartida: peticiones de dispositivos independientes conservan los cambios', async (t) => {
  const repository = createMemoryDemoRepository();
  const first = await serverFor(createDemoHandler({ repository }));
  const second = await serverFor(createDemoHandler({ repository }));
  let meta;
  async function api(path, body, extra = {}, url = first.url) {
    const response = await fetch(url, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path, method: body === undefined ? 'GET' : 'POST', body, generation: meta?.generation, idempotencyKey: randomUUID(), ...extra }),
    });
    const data = await response.json();
    return { status: response.status, data };
  }
  try {
    await t.test('revisión sin caché y dos instancias de función', async () => {
      const response = await fetch(first.url); meta = await response.json();
      assert.equal(response.status, 200); assert.match(response.headers.get('cache-control'), /no-store/);
      assert.equal(meta.revision, 1); assert.equal(typeof meta.generation, 'string');
      assert.deepEqual(await (await fetch(second.url)).json(), meta);
    });
    let order;
    await t.test('dos aperturas simultáneas de la misma mesa crean una sola cuenta', async () => {
      const results = await Promise.all([api('/mesas/1/abrir', { usuario_id: 2 }), api('/mesas/1/abrir', { usuario_id: 2 }, {}, second.url)]);
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
      order = results.find((r) => r.status === 200).data.result;
      const fromOtherDevice = await api(`/ordenes/${order.id}`, undefined, {}, second.url);
      assert.equal(fromOtherDevice.data.result.id, order.id);
    });
    await t.test('rondas concurrentes se acumulan y la misma clave no duplica productos', async () => {
      const body = { items: [{ producto_id: 7, cantidad: 1 }] };
      const sharedKey = randomUUID();
      const results = await Promise.all([
        api(`/ordenes/${order.id}/items`, body, { idempotencyKey: sharedKey }),
        api(`/ordenes/${order.id}/items`, body, { idempotencyKey: sharedKey }, second.url),
        api(`/ordenes/${order.id}/items`, body, {}, second.url),
      ]);
      assert.ok(results.every((r) => r.status === 200));
      const detail = (await api(`/ordenes/${order.id}`)).data.result;
      assert.equal(detail.items.length, 2); assert.equal(detail.total, '36.00');
    });
    await t.test('cocina en otro dispositivo y pagos concurrentes sin duplicación', async () => {
      assert.equal((await api(`/ordenes/${order.id}/enviar-cocina`, { usuario_id: 2 }, { usuario_id: 5 })).status, 200);
      const kitchen = (await api('/ordenes/cocina/activas', undefined, {}, second.url)).data.result;
      assert.equal(kitchen.find((o) => o.id === order.id).items.length, 2);
      const item = kitchen.find((o) => o.id === order.id).items[0];
      assert.equal(item.enviado_por, 5);
      const ready = await api(`/ordenes/${order.id}/items/${item.id}/estado`, { estado: 'listo' }, { method: 'PATCH' }, second.url);
      assert.equal(ready.status, 200);
      assert.equal(ready.data.events.find(({ event }) => event === 'notificacion_cocina').payload.usuario_id, 5);
      const repeated = await api(`/ordenes/${order.id}/items/${item.id}/estado`, { estado: 'listo' }, { method: 'PATCH' }, second.url);
      assert.deepEqual(repeated.data.events, []);
      const notices = (await api('/notificaciones?usuario_id=2', undefined, { usuario_id: 5 })).data.result;
      assert.equal(notices.no_leidas, 1);
      assert.equal(notices.notificaciones[0].item_id, item.id);
      const id = notices.notificaciones[0].id;
      assert.equal((await api(`/notificaciones/${id}/leida`, {}, { method: 'PATCH', usuario_id: 2 })).status, 404);
      const read = await api(`/notificaciones/${id}/leida`, {}, { method: 'PATCH', usuario_id: 5 });
      assert.equal(read.status, 200);
      assert.equal((await api('/notificaciones', undefined, { usuario_id: 5 }, second.url)).data.result.no_leidas, 0);
      assert.equal((await api('/auth/me', undefined, { usuario_id: 5 }, second.url)).data.result.usuario.id, 5);
      const key = randomUUID();
      const payment = { metodo: 'efectivo', monto: '36.00' };
      const results = await Promise.all([api(`/ordenes/${order.id}/pagos`, payment, { idempotencyKey: key }), api(`/ordenes/${order.id}/pagos`, payment, { idempotencyKey: key }, second.url)]);
      assert.ok(results.every((r) => r.status === 200));
      assert.equal((await api(`/ordenes/${order.id}`)).data.result.pagos.length, 1);
      assert.equal((await api('/mesas', undefined, {}, second.url)).data.result[0].estado, 'libre');
    });
    await t.test('gestión de mesas y filtros de menú entre dispositivos', async () => {
      const before = (await api(`/ordenes/${order.id}`)).data.result;
      assert.equal((await api('/mesas/1', undefined, { method: 'DELETE' }, second.url)).status, 200);
      assert.equal((await api('/mesas')).data.result.some((table) => table.id === 1), false);
      assert.deepEqual((await api(`/ordenes/${order.id}`)).data.result, before);
      assert.equal((await api('/mesas', { numero: 1 })).data.result.id, 1);
      assert.equal((await api('/mesas/2', undefined, { method: 'DELETE' })).status, 409);
      const breakfast = (await api('/productos?menu=desayuno', undefined, {}, second.url)).data.result;
      assert.ok(breakfast.length > 0);
      assert.ok(breakfast.every((product) => product.menus.includes('desayuno')));
      assert.equal((await api('/productos?menu=otro')).status, 400);
      assert.equal((await api('/productos', { nombre: 'No válido', precio: 5, menus: [] })).status, 400);
    });
    await t.test('reintentos concurrentes con respuesta null no repiten auditoría, eventos ni revisión', async () => {
      const before = repository.snapshot();
      const idempotencyKey = randomUUID();
      const results = await Promise.all([
        api('/mesas/1', undefined, { method: 'DELETE', idempotencyKey }),
        api('/mesas/1', undefined, { method: 'DELETE', idempotencyKey }, second.url),
        api('/mesas/1', undefined, { method: 'DELETE', idempotencyKey }),
      ]);
      assert.ok(results.every((result) => result.status === 200 && result.data.result === null));
      assert.ok(results.every((result) => result.data.revision === before.revision + 1));
      assert.equal(results.flatMap((result) => result.data.events).filter((event) => event.event === 'mesa_actualizada').length, 1);
      const after = repository.snapshot();
      assert.equal(after.state.audit.length, before.state.audit.length + 1);
      assert.equal(after.revision, before.revision + 1);
    });
    await t.test('un rechazo conserva la revisión y no escribe cambios', async () => {
      const before = await (await fetch(first.url)).json();
      assert.equal((await api('/mesas/2/abrir', { usuario_id: 2 })).status, 409);
      assert.deepEqual(await (await fetch(first.url)).json(), before);
    });
    await t.test('reiniciar se propaga; una petición de la generación anterior se rechaza', async () => {
      const response = await fetch(first.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reset: true, generation: meta.generation, idempotencyKey: randomUUID() }) });
      assert.equal(response.status, 200);
      const restored = await response.json(); assert.notEqual(restored.generation, meta.generation);
      assert.equal((await api('/mesas/1/abrir', { usuario_id: 2 }, {}, second.url)).status, 409);
      meta = restored;
      assert.equal((await api('/operacion/ordenes', undefined, {}, second.url)).data.result.length, 3);
    });
    await t.test('validación y límites del transporte', async () => {
      assert.equal((await api('https://otro.example/', undefined)).status, 400);
      assert.equal((await api('/mesas', undefined, { method: 'CONNECT' })).status, 400);
      assert.equal((await api('/mesas/1/abrir', { usuario_id: 2 }, { generation: null })).status, 400);
      assert.equal((await api('/mesas', undefined, { reset: 'true' })).status, 400);
      assert.equal((await api('/notificaciones', undefined, { usuario_id: -1 })).status, 400);
      const big = await fetch(first.url, { method: 'POST', body: JSON.stringify({ filler: 'x'.repeat(33000) }) });
      assert.equal(big.status, 413);
      const invalid = await fetch(first.url, { method: 'POST', body: '{' }); assert.equal(invalid.status, 400);
      const wrongMethod = await fetch(first.url, { method: 'DELETE' }); assert.equal(wrongMethod.status, 405); assert.equal(wrongMethod.headers.get('allow'), 'GET, POST');
    });
  } finally { await first.close(); await second.close(); }
});

test('una base ausente o caída produce error visible sin mostrar secretos', async () => {
  for (const getRepository of [
    () => createPostgresDemoRepository(),
    () => ({ transaction: () => { throw new Error('postgres://private-user:secret-password@private-host'); } }),
  ]) {
    const server = await serverFor(createDemoHandler({ getRepository }));
    try {
      const response = await fetch(server.url); assert.equal(response.status, 503);
      const data = await response.json(); assert.match(data.error, /base de datos/); assert.equal(JSON.stringify(data).includes('secret-password'), false);
    } finally { await server.close(); }
  }
});

test('repositorio PostgreSQL usa bloqueo de fila, commit y rollback', async () => {
  const sql = [];
  let released = 0;
  const payload = { revision: 1, generation: 'test', state: {} };
  const pool = { async connect() { return { release() { released += 1; }, async query(query) { sql.push(query); return { rows: query.startsWith('SELECT payload') ? [{ payload: structuredClone(payload) }] : [] }; } }; }, async query(query) { sql.push(query); return { rows: [{ revision: '1', generation: 'test' }] }; }, async end() {} };
  const repository = createPostgresDemoRepository({ pool });
  assert.equal(await repository.transaction((data) => { data.revision += 1; return { changed: true, result: data.revision }; }), 2);
  assert.ok(sql.includes('SELECT payload FROM ccmm_demo_sessions WHERE id=$1 FOR UPDATE'));
  assert.ok(sql.some((query) => query.startsWith('UPDATE ccmm_demo_sessions')));
  assert.equal(sql.at(-1), 'COMMIT');
  const updates = sql.filter((query) => query.startsWith('UPDATE')).length;
  await assert.rejects(repository.transaction(() => { throw new Error('reject'); }), /reject/);
  assert.equal(sql.at(-1), 'ROLLBACK');
  assert.equal(sql.filter((query) => query.startsWith('UPDATE')).length, updates);
  assert.equal(released, 3);
  const beforeMetadata = sql.length;
  assert.deepEqual(await repository.readMetadata(), { revision: 1, generation: 'test' });
  const reads = sql.slice(beforeMetadata);
  assert.equal(reads.length, 1, 'Una sola consulta después de inicializar');
  assert.equal(reads[0].includes('FOR UPDATE'), false);
  assert.equal(reads[0].includes("payload->>'revision'"), true);
});

test('consultar revisión por HTTP evita abrir una transacción de estado', async () => {
  const repository = createMemoryDemoRepository();
  let transactions = 0;
  const transaction = repository.transaction;
  repository.transaction = (...args) => { transactions += 1; return transaction(...args); };
  const server = await serverFor(createDemoHandler({ repository }));
  try {
    for (let i = 0; i < 3; i += 1) assert.equal((await fetch(server.url)).status, 200);
    assert.equal(transactions, 0);
  } finally { await server.close(); }
});
