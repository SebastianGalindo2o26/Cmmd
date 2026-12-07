import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Server } from 'socket.io';
import { io as connectSocket } from 'socket.io-client';

if (process.env.ALLOW_INTEGRATION_DATA !== 'true') throw new Error('Requiere ALLOW_INTEGRATION_DATA=true y una base exclusiva pos_operations_test');
process.env.AUTH_REQUIRED = 'true';
process.env.AUTH_SECRET = randomUUID() + randomUUID();
const paper = [];
const printer = createTcpServer((socket) => {
  const chunks = [];
  socket.on('data', (chunk) => chunks.push(chunk));
  socket.on('end', () => paper.push(Buffer.concat(chunks).toString('ascii')));
});
printer.listen(0, '127.0.0.1');
await once(printer, 'listening');
const printerPort = printer.address().port;
process.env.KITCHEN_PRINTER_HOST = '127.0.0.1';
process.env.KITCHEN_PRINTER_PORT = String(printerPort);
const { pool } = await import('../src/db/connection.js');
const { app } = await import('../src/app.js');
const { hashPassword, createToken } = await import('../src/auth.js');
const { processKitchenPrintJobs } = await import('../src/services/kitchen-printer.js');
const { configureKitchenSockets } = await import('../src/sockets/cocina.js');
const server = createHttpServer(app);
const sockets = new Server(server);
app.set('io', sockets);
configureKitchenSockets(sockets);
const clients = [];
let checks = 0;
let base;
const tokens = {};
const users = {};

async function request(path, body, status = 200, role = 'admin', headers = {}) {
  const response = await fetch(`${base}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json', ...(tokens[role] ? { Authorization: `Bearer ${tokens[role]}` } : {}), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const result = await response.json();
  assert.equal(response.status, status, `${path}: ${JSON.stringify(result)}`);
  checks += 1;
  return result;
}
const motivo = 'Correccion de prueba';
const op = (path, body = {}, status = 200, role) => request(`/operacion${path}`, { motivo, ...body }, status, role);
let product;
async function orderFor(table, quantities = [1]) {
  const order = await request('/ordenes', { mesa_id: table.id, usuario_id: users.mesero.id }, 201);
  if (quantities.length) {
    await request(`/ordenes/${order.id}/items`, { items: quantities.map((cantidad) => ({ producto_id: product.id, cantidad })) }, 201);
  }
  return order;
}
async function drain() {
  for (let n = 0; n < 30; n += 1) {
    const pending = await pool.query("SELECT 1 FROM kitchen_print_jobs WHERE status='pending' AND next_attempt_at<=now() LIMIT 1");
    if (!pending.rowCount) break;
    await processKitchenPrintJobs();
  }
}

try {
  assert.equal((await pool.query('SELECT current_database() AS name')).rows[0].name, 'pos_operations_test', 'No ejecutar en base operativa');
  const suffix = randomUUID().slice(0, 8);
  const hash = await hashPassword(`test-${randomUUID()}`);
  for (const rol of ['admin', 'mesero', 'cajero', 'cocina']) {
    const { rows } = await pool.query(
      'INSERT INTO usuarios(nombre,usuario,password_hash,rol) VALUES ($1,$2,$3,$4) RETURNING *',
      [`Prueba ${rol}`, `${rol}-${suffix}`, hash, rol],
    );
    users[rol] = rows[0]; tokens[rol] = createToken(rows[0]);
  }
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}/api`;
  assert.equal((await request('/auth/config', undefined, 200, 'anonymous')).auth_required, true);
  for (const [tipo, rol] of [['kds', 'cocina'], ['tablet', 'mesero']]) {
    const socket = connectSocket(base.replace('/api', ''), { query: { tipo }, auth: { token: tokens[rol] } });
    clients.push(socket); await once(socket, 'connect');
  }
  await request('/operacion/ordenes', undefined, 401, 'anonymous');
  await request('/operacion/auditoria', undefined, 403, 'mesero');
  await op('/caja/abrir', { fondo_inicial: '-1' }, 400);
  const shift = await op('/caja/abrir', { fondo_inicial: '100.00' }, 201);
  await op('/caja/abrir', { fondo_inicial: '100.00' }, 409);
  product = await request('/productos', { nombre: `Plato ${suffix}`, precio: 10 }, 201);
  const water = await request('/productos', { nombre: `Agua ${suffix}`, precio: 5 }, 201);
  const modifier = await request('/modificadores', { producto_id: product.id, nombre: 'Extra queso', precio_extra: 2 }, 201);
  const tables = [];
  for (let n = 0; n < 6; n += 1) tables.push(await request('/mesas', { numero: 500000 + Math.floor(Math.random() * 100000) }, 201));
  const a = await orderFor(tables[0], [2, 1]);
  await request(`/ordenes/${a.id}/items`, { items: [{ producto_id: water.id, cantidad: 1, modificadores: [modifier.id] }] }, 409);
  await request(`/ordenes/${a.id}/pagos`, { metodo: 'efectivo', monto: '30.00' }, 409);
  const firstRound = once(clients[0], 'nueva_orden');
  const key = randomUUID();
  await request(`/ordenes/${a.id}/enviar-cocina`, {}, 200, 'admin', { 'Idempotency-Key': key });
  assert.equal((await firstRound)[0].items.length, 2);
  await request(`/ordenes/${a.id}/enviar-cocina`, {}, 200, 'admin', { 'Idempotency-Key': key });
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM kitchen_print_jobs WHERE orden_id=$1', [a.id])).rows[0].n, 1);
  const detail = await request(`/ordenes/${a.id}`);
  await op(`/ordenes/${a.id}/items/${detail.items[1].id}/anular`, {}, 403, 'mesero');
  const changed = once(clients[1], 'operacion_actualizada');
  await op(`/ordenes/${a.id}/items/${detail.items[1].id}/anular`);
  assert.deepEqual((await changed)[0].orden_ids, [a.id]);
  assert.equal((await request(`/ordenes/${a.id}`)).total, '20.00');
  await op(`/ordenes/${a.id}/items/${detail.items[1].id}/anular`, {}, 409);
  const kitchen = await request('/ordenes/cocina/activas', undefined, 200, 'cocina');
  assert.equal(kitchen.find((order) => order.id === a.id).items.length, 1);
  const pay = await request(`/ordenes/${a.id}/pagos`, { metodo: 'efectivo', monto: '15.00' }, 201);
  await op(`/ordenes/${a.id}/items/${detail.items[0].id}/anular`, {}, 409);
  await op(`/ordenes/${a.id}/cancelar`, {}, 409);
  await op(`/ordenes/${a.id}/pagos/${pay.pago.id}/anular`, {}, 403, 'cajero');
  await op(`/ordenes/${a.id}/pagos/${pay.pago.id}/anular`);
  const full = await request(`/ordenes/${a.id}/pagos`, { metodo: 'tarjeta', monto: '20.00' }, 201);
  const folio = full.orden_cerrada.correlativo;
  const occupied = await orderFor(tables[0], []);
  await op(`/ordenes/${a.id}/pagos/${full.pago.id}/anular`, {}, 409);
  await op(`/ordenes/${occupied.id}/cancelar`);
  await op(`/ordenes/${a.id}/pagos/${full.pago.id}/anular`);
  assert.equal((await request(`/ordenes/${a.id}`)).estado, 'abierta');
  await op(`/ordenes/${a.id}/pagos/${full.pago.id}/anular`, {}, 409);
  const again = await request(`/ordenes/${a.id}/pagos`, { metodo: 'efectivo', monto: '20.00' }, 201);
  assert.equal(again.orden_cerrada.correlativo, folio);
  const b = await orderFor(tables[1]);
  await request(`/ordenes/${b.id}/enviar-cocina`, {});
  await op(`/ordenes/${b.id}/mover`, { mesa_id: tables[2].id }, 200, 'cajero');
  assert.equal((await request(`/ordenes/${b.id}`)).mesa_id, tables[2].id);
  const c = await orderFor(tables[3]);
  await request(`/ordenes/${c.id}/enviar-cocina`, {});
  await op(`/ordenes/${c.id}/mover`, { mesa_id: tables[2].id }, 409);
  await op(`/ordenes/${c.id}/unir`, { destino_id: b.id }, 200, 'cajero');
  assert.equal((await request(`/ordenes/${b.id}`)).total, '20.00');
  assert.equal((await request(`/ordenes/${c.id}`)).fusionada_en, b.id);
  await op(`/ordenes/${b.id}/cancelar`);
  const empty = await orderFor(tables[4], []);
  await request(`/ordenes/${empty.id}/liberar-vacia`, {}, 403, 'cocina');
  await request(`/ordenes/${empty.id}/liberar-vacia`, {}, 401, 'anonymous');
  const tableUpdate = once(clients[1], 'mesa_actualizada');
  assert.equal((await request(`/ordenes/${empty.id}/liberar-vacia`, {}, 200, 'mesero')).estado, 'cancelada');
  assert.equal((await tableUpdate)[0].mesa_id, tables[4].id);
  assert.equal((await request('/mesas')).find((table) => table.id === tables[4].id).estado, 'libre');
  const replacement = await orderFor(tables[4], []);
  await request(`/ordenes/${empty.id}/liberar-vacia`, {}, 200, 'mesero');
  assert.equal((await request('/mesas')).find((table) => table.id === tables[4].id).orden_abierta_id, replacement.id);
  await request(`/ordenes/${replacement.id}/liberar-vacia`, {}, 200, 'cajero');
  await request(`/ordenes/${a.id}/liberar-vacia`, {}, 409, 'mesero');
  await request(`/ordenes/${c.id}/liberar-vacia`, {}, 409, 'mesero');
  const paidShift = await request('/operacion/caja');
  assert.equal(paidShift.abierto.esperado_actual, '120.00');
  assert.equal(paidShift.abierto.tarjeta_actual, '0.00');
  const closed = await op(`/caja/${shift.id}/cerrar`, { efectivo_contado: '119.00' });
  assert.equal(closed.diferencia, '-1.00');
  await op(`/ordenes/${a.id}/pagos/${again.pago.id}/anular`, {}, 409);
  await op(`/caja/${shift.id}/cerrar`, { efectivo_contado: '120.00' }, 409);
  const list = await request('/operacion/impresiones');
  await op(`/impresiones/${list.tickets[0].id}/reimprimir`, {}, 409);
  await drain();
  const printed = await request('/operacion/impresiones');
  assert.ok(printed.tickets.every((job) => job.status === 'printed'));
  const copy = await op(`/impresiones/${printed.tickets[0].id}/reimprimir`, {}, 201);
  await drain();
  assert.ok(copy.ticket_id);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.ok(paper.some((text) => text.includes('COPIA')));
  assert.ok(paper.some((text) => text.includes('ANULACION - NO PREPARAR')));
  assert.ok(paper.some((text) => text.includes('CAMBIO DE MESA')));
  await new Promise((resolve) => printer.close(resolve));
  const failOrder = await orderFor(tables[5]);
  await request(`/ordenes/${failOrder.id}/enviar-cocina`, {});
  await processKitchenPrintJobs();
  const failed = (await request('/operacion/impresiones')).tickets.find((job) => job.orden_id === failOrder.id);
  assert.equal(failed.status, 'pending'); assert.ok(failed.last_error);
  printer.listen(printerPort, '127.0.0.1'); await once(printer, 'listening');
  await op(`/impresiones/${failed.id}/reintentar`);
  await drain();
  assert.equal((await request('/operacion/impresiones')).tickets.find((job) => job.id === failed.id).status, 'printed');
  const log = await request('/operacion/auditoria');
  assert.ok(log.some((entry) => entry.accion === 'anular_pago' && entry.usuario_id === users.admin.id));
  assert.ok(log.some((entry) => entry.accion === 'cerrar_caja'));
  assert.ok(!JSON.stringify(log).includes(hash));
  // Evitar que una anulacion deje una cuenta abierta con saldo cero y pagos vigentes.
  const edge = await orderFor(tables[4], [1, 1]);
  await request(`/ordenes/${edge.id}/enviar-cocina`, {});
  const partial = await request(`/ordenes/${edge.id}/pagos`, { metodo: 'efectivo', monto: '10.00' }, 201);
  await request(`/ordenes/${edge.id}/liberar-vacia`, {}, 409, 'mesero');
  const edgeDetail = await request(`/ordenes/${edge.id}`);
  await op(`/ordenes/${edge.id}/items/${edgeDetail.items[0].id}/anular`, {}, 409);
  await op(`/ordenes/${edge.id}/pagos/${partial.pago.id}/anular`);
  await op(`/ordenes/${edge.id}/cancelar`);
  if (process.env.RUN_BROWSER_CHECKS === 'true') {
    const { runUiSmoke } = await import('./ui-smoke.js');
    await runUiSmoke({ app, token: tokens.admin, user: {
      id: users.admin.id, usuario: users.admin.usuario, nombre: users.admin.nombre, rol: 'admin',
    } });
  }
  if (process.env.RUN_POSTMAN_CHECKS === 'true') {
    const cli = `${process.env.LOCALAPPDATA}/Microsoft/WindowsApps/postman.exe`;
    try {
      const { stdout } = await promisify(execFile)(cli, ['collection', 'run', 'postman/collections/operacion',
        '--env-var', `base_url=${base}`, '--env-var', `token=${tokens.admin}`], { cwd: process.cwd(), timeout: 60000 });
      console.log(stdout.replaceAll(tokens.admin, '[redacted]'));
    } catch (error) {
      console.error(String(error.stdout ?? '').replaceAll(tokens.admin, '[redacted]'));
      throw new Error('Fallo la coleccion Postman');
    }
  }
  console.log(`Operacion: ${checks} respuestas HTTP verificadas; anulaciones, permisos, caja, mesas, auditoria, sockets y ${paper.length} tickets TCP comprobados.`);
} finally {
  for (const client of clients) client.close();
  await new Promise((resolve) => sockets.close(resolve));
  if (server.listening) await new Promise((resolve) => server.close(resolve));
  if (printer.listening) await new Promise((resolve) => printer.close(resolve));
  await pool.end();
}
