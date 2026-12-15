import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { once } from 'node:events';
import express from 'express';
import { Server } from 'socket.io';

// Regresión del frontend compilado en Chrome. API simulada; no usa una base de datos.
const web = express();
web.use(express.json());
web.use('/tablet', express.static(fileURLToPath(new URL('../../tablet-app/dist', import.meta.url))));
const user = { id: 1, nombre: 'Mesero de prueba', usuario: 'mesero', rol: 'mesero' };
let required = true;
let expired = false;
let networkFailure = false;
let openingRace = false;
let openCalls = 0;
let orderSequence = 10;
let protectedCalls = 0;
const orders = new Map();
const tables = [1, 2, 3].map((id) => ({ id, numero: id, estado: 'libre', orden_abierta_id: null }));
const server = createServer(web);
const sockets = new Server(server);
sockets.on('connection', (socket) => socket.emit('conexion_lista', {}));
web.get('/api/auth/config', (req, res) => res.json({ auth_required: required }));
web.post('/api/auth/login', (req, res) => {
  if (req.body.password !== 'correcta') return res.status(401).json({ error: 'Usuario o contraseña incorrectos' });
  expired = false;
  res.json({ token: 'valid-token', usuario: user });
});
web.get('/api/auth/me', (req, res) => expired
  ? res.status(401).json({ error: 'Sesión vencida' })
  : res.json({ autenticado: true, usuario: { ...user, sub: user.id } }));
web.use('/api', (req, res, next) => {
  protectedCalls += 1;
  if (required && (expired || req.get('Authorization') !== 'Bearer valid-token')) {
    return res.status(401).json({ error: 'Se requiere una sesión válida' });
  }
  if (networkFailure) return req.socket.destroy();
  next();
});
web.get('/api/mesas', (req, res) => res.json(tables));
web.get('/api/categorias', (req, res) => res.json([{ id: 1, nombre: 'Comida' }]));
web.get('/api/productos', (req, res) => res.json([{ id: 1, categoria_id: 1, nombre: 'Plato de prueba', precio: '10.00' }]));
web.get('/api/modificadores', (req, res) => res.json([]));
web.get('/api/notificaciones', (req, res) => res.json({ notificaciones: [], no_leidas: 0 }));
function openTable(id) {
  const table = tables.find((candidate) => candidate.id === id);
  const order = { id: ++orderSequence, mesa_id: id, mesa_numero: table.numero, estado: 'abierta', total: '0.00', saldo: '0.00', items: [], pagos: [] };
  orders.set(order.id, order);
  Object.assign(table, { estado: 'ocupada', orden_abierta_id: order.id });
  return order;
}
web.post('/api/mesas/:id/abrir', (req, res) => {
  openCalls += 1;
  const id = Number(req.params.id);
  if (openingRace) { openingRace = false; openTable(id); return res.status(409).json({ error: 'La mesa ya está ocupada' }); }
  res.status(201).json(openTable(id));
});
web.get('/api/ordenes/:id', (req, res) => res.json(orders.get(Number(req.params.id))));
web.post('/api/ordenes/:id/items', (req, res) => {
  const order = orders.get(Number(req.params.id));
  order.items.push(...req.body.items.map((item, index) => ({ ...item, id: index + 1, estado: 'pendiente', producto_nombre: 'Plato de prueba', modificadores: [] })));
  order.total = '10.00'; order.saldo = '10.00';
  res.status(201).json({ items: order.items, total: order.total });
});
web.post('/api/ordenes/:id/enviar-cocina', (req, res) => {
  const order = orders.get(Number(req.params.id));
  order.items.forEach((item) => { item.enviado_cocina_at = new Date().toISOString(); });
  res.json({ evento: 'nueva_orden' });
});
web.post('/api/ordenes/:id/liberar-vacia', (req, res) => {
  const order = orders.get(Number(req.params.id));
  order.estado = 'cancelada';
  Object.assign(tables.find((table) => table.id === order.mesa_id), { estado: 'libre', orden_abierta_id: null });
  res.json(order);
});

server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;
const profile = await mkdtemp(join(tmpdir(), 'ccmm-tablet-regression-'));
const browser = spawn(process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ['--headless=new', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'],
  { windowsHide: true, stdio: 'ignore' });
const pending = new Map();
const exceptions = [];
let socket;
let sequence = 0;
const delay = (ms) => new Promise((done) => setTimeout(done, ms));
function call(method, params = {}) {
  return new Promise((done, fail) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); fail(new Error(`Tiempo agotado: ${method}`)); }, 10000);
    pending.set(id, { done, fail, timer });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result?.value;
}
async function until(expression) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (await evaluate(`Boolean(${expression})`)) return;
    await delay(100);
  }
  throw new Error(`No apareció: ${expression}`);
}
const click = (label) => evaluate(`Array.from(document.querySelectorAll('button')).find(button => button.textContent.trim() === ${JSON.stringify(label)})?.click()`);
async function fill(selector, value) {
  await evaluate(`(() => { const input = document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)}); input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
}
async function signIn(password = 'correcta') {
  await fill('#login-user', 'mesero'); await fill('#login-password', password); await click('Entrar');
}
async function addProduct() {
  await evaluate(`document.querySelector('.product-card').click()`);
  await until(`document.querySelector('.modifier-dialog')`);
  await evaluate(`document.querySelector('.modifier-dialog .primary').click()`);
  await until(`document.querySelector('.cart-item')`);
}
async function selectTable(id) {
  await evaluate(`Array.from(document.querySelectorAll('.table-button')).find(button => button.querySelector('strong').textContent === 'Mesa ${id}').click()`);
  await until(`document.querySelector('.topbar h1')?.textContent === 'Mesa ${id}' && !document.querySelector('.send-button')?.textContent.includes('Procesando')`);
}
async function checkWidth(width) {
  await call('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: true });
  assert.equal(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true, `Desbordamiento a ${width}px`);
}
try {
  let port;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try { port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; break; }
    catch { await delay(100); }
  }
  if (!port) throw new Error('Chrome no inició');
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(pages.find((page) => page.type === 'page').webSocketDebuggerUrl);
  await once(socket, 'open');
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails.text);
    const handler = pending.get(message.id);
    if (!handler) return;
    clearTimeout(handler.timer); pending.delete(message.id);
    if (message.error) handler.fail(new Error(message.error.message)); else handler.done(message.result);
  });
  await call('Runtime.enable'); await call('Page.enable');
  await call('Page.navigate', { url: `${origin}/tablet/` });
  await until(`document.querySelector('#login-user')`);
  assert.equal(protectedCalls, 0, 'No consulta mesas antes del acceso obligatorio');
  assert.equal(await evaluate(`document.querySelector('.dialog-backdrop') === null && document.querySelector('.tables-strip') === null`), true);
  for (const width of [320, 390, 768, 1024]) await checkWidth(width);
  await signIn('incorrecta');
  await until(`document.querySelector('[role=alert]')?.textContent.includes('incorrectos')`);
  await signIn(); await until(`document.querySelectorAll('.table-button').length === 3`);
  await selectTable(1);
  await evaluate(`document.querySelector('[aria-label="Salir de mesa 1"]').click()`);
  await until(`document.querySelector('.topbar h1')?.textContent === 'Selecciona una mesa'`);
  await selectTable(2);
  assert.equal(openCalls, 0, 'Tocar y cambiar de mesa no crea órdenes');
  await addProduct();
  await evaluate(`window.confirm = () => false; document.querySelector('[aria-label="Salir de mesa 2"]').click()`);
  assert.equal(await evaluate(`document.querySelector('.topbar h1').textContent`), 'Mesa 2');
  assert.equal(await evaluate(`document.querySelectorAll('.cart-item').length`), 1, 'Cancelar la salida conserva la ronda');
  await evaluate(`window.confirm = () => true`);
  await evaluate(`document.querySelector('.quantity button').click()`);
  await until(`document.querySelector('.cart-item') === null`);
  assert.equal(openCalls, 0, 'Quitar todos los productos mantiene la mesa libre');
  await addProduct();
  networkFailure = true;
  await click('Enviar a cocina');
  await until(`document.querySelector('.notice')?.textContent.includes('siguen en tu carrito')`);
  assert.equal(await evaluate(`document.querySelectorAll('.cart-item').length`), 1);
  assert.equal(openCalls, 0);
  networkFailure = false;
  expired = true;
  await click('Enviar a cocina');
  await until(`document.querySelector('#login-user')`);
  await signIn();
  await until(`document.querySelector('.cart-item')`);
  openingRace = true;
  await click('Enviar a cocina');
  await until(`document.querySelector('.saved-item') && !document.querySelector('.cart-item')`);
  assert.equal(openCalls, 1, 'Reutiliza la orden abierta por otra tablet durante el envío');
  assert.equal(orders.size, 1);
  for (const width of [320, 390, 768, 1024]) await checkWidth(width);
  await evaluate(`document.querySelector('[aria-label="Salir de mesa 2"]').click()`);
  await until(`document.querySelector('.topbar h1')?.textContent === 'Selecciona una mesa'`);
  openTable(3);
  await evaluate(`window.dispatchEvent(new Event('focus'))`);
  await until(`document.querySelectorAll('.table-button.ocupada').length === 2`);
  await selectTable(3);
  await click('Liberar mesa vacía');
  await until(`document.querySelector('.topbar h1')?.textContent === 'Selecciona una mesa'`);
  assert.equal(tables[2].estado, 'libre');
  await evaluate(`document.querySelector('[aria-label="Menú de usuario"]').click()`);
  await until(`document.querySelector('.account-popover')`);
  await click('Cerrar sesión');
  await until(`document.querySelector('#login-user')`);
  assert.equal(await evaluate(`document.querySelector('.tables-strip') === null`), true);
  required = false;
  await call('Page.reload');
  await until(`document.querySelector('.account-trigger')`);
  await evaluate(`document.querySelector('[aria-label="Menú de usuario"]').click()`);
  await until(`document.querySelector('.account-mode')?.textContent === 'Modo sin sesión'`);
  assert.equal(await evaluate(`document.querySelector('#login-user') === null`), true);
  await click('Iniciar sesión'); await until(`document.querySelector('#login-user')`);
  await click('Volver a las mesas'); await until(`document.querySelector('.tables-strip')`);
  await selectTable(2);
  const active = orders.get(tables[1].orden_abierta_id);
  active.estado = 'pagada';
  Object.assign(tables[1], { estado: 'libre', orden_abierta_id: null });
  await evaluate(`document.dispatchEvent(new Event('visibilitychange'))`);
  await until(`document.querySelector('.topbar h1')?.textContent === 'Selecciona una mesa'`);
  await evaluate(`localStorage.setItem('pos_auth_token','expired-token'); localStorage.setItem('pos_auth_user', ${JSON.stringify(JSON.stringify(user))})`);
  expired = true; required = true;
  await call('Page.reload');
  await until(`document.querySelector('#login-user') && document.querySelector('[role=alert]')?.textContent.includes('venció')`);
  assert.deepEqual(exceptions, []);
  console.log('Tablet UI (API simulada): acceso obligatorio/opcional, error de credenciales, sesión vencida, carrito conservado, mesas sin órdenes fantasma, envío concurrente, liberación y retorno desde segundo plano. Anchos 320/390/768/1024 px sin desbordamiento ni excepciones JS.');
} finally {
  if (socket?.readyState === WebSocket.OPEN) { await call('Browser.close').catch(() => {}); socket.close(); }
  browser.kill();
  await new Promise((done) => sockets.close(done));
  if (server.listening) await new Promise((done) => server.close(done));
  // Ruta temporal creada por esta prueba, dentro de tmpdir().
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
