import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { once } from 'node:events';
import express from 'express';

// Solo archivos estáticos, igual que el despliegue de Vercel. Ninguna API simulada por HTTP.
const web = express();
web.use(express.static(fileURLToPath(new URL('../../demo-dist', import.meta.url))));
const apiCalls = [];
web.use((req, res) => { apiCalls.push(req.url); res.sendStatus(404); });
const server = createServer(web);
server.listen(0, '127.0.0.1'); await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;
const profile = await mkdtemp(join(tmpdir(), 'ccmm-vercel-demo-'));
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
    pending.set(id, { done, fail, timer }); socket.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result?.value;
}
async function until(expression) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await evaluate(`Boolean(${expression})`)) return;
    await delay(100);
  }
  throw new Error(`No apareció: ${expression}`);
}
const click = (label, doc = 'document') => evaluate(`Array.from(${doc}.querySelectorAll('button')).find(button => button.textContent.trim() === ${JSON.stringify(label)})?.click()`);
const state = () => evaluate(`JSON.parse(localStorage.getItem('ccmm_demo_state_v1'))`);
async function width(size) {
  await call('Emulation.setDeviceMetricsOverride', { width: size, height: 900, deviceScaleFactor: 1, mobile: size < 650 });
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true, `Desbordamiento horizontal a ${size}px`);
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
    const handler = pending.get(message.id); if (!handler) return;
    clearTimeout(handler.timer); pending.delete(message.id);
    if (message.error) handler.fail(new Error(message.error.message)); else handler.done(message.result);
  });
  await call('Runtime.enable'); await call('Page.enable');
  await call('Page.navigate', { url: origin });
  await until(`document.querySelectorAll('.area-card').length === 3 && document.querySelector('.demo-nav')`);
  for (const size of [320, 390, 768, 1280]) await width(size);
  if (process.env.DEMO_SCREENSHOT) {
    const screenshot = await call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    await writeFile(process.env.DEMO_SCREENSHOT, Buffer.from(screenshot.data, 'base64'));
  }
  await evaluate(`localStorage.setItem('pos_auth_token', 'real-session-untouched'); localStorage.setItem('pos_auth_user', '{"id":999}');`);
  await call('Page.navigate', { url: `${origin}/tablet/` });
  await until(`document.querySelectorAll('.table-button').length === 8`);
  assert.equal(await evaluate(`document.querySelector('.session-pill').textContent`), 'Administrador Demo');
  await evaluate(`window.kitchen = window.open('/kds/', 'ccmm-demo-kitchen'); undefined`);
  await until(`window.kitchen?.document.querySelectorAll('.order-card').length === 2`);
  await evaluate(`Array.from(document.querySelectorAll('.table-button')).find(button => button.querySelector('strong').textContent === 'Mesa 1').click()`);
  await until(`document.querySelector('.topbar h1').textContent === 'Mesa 1'`);
  assert.equal((await state()).orders.length, 3, 'Seleccionar mesa no crea una cuenta');
  await evaluate(`document.querySelectorAll('.categories button')[1].click()`);
  await until(`document.querySelector('.product-card strong')?.textContent === 'Hamburguesa clásica'`);
  await evaluate(`document.querySelector('.product-card').click()`);
  await until(`document.querySelector('.modifier-dialog')`);
  await evaluate(`document.querySelector('.paid-modifier-options button').click()`);
  await until(`document.querySelector('.paid-modifier-options button.selected')`);
  await evaluate(`document.querySelector('.modifier-dialog .primary').click()`);
  await until(`document.querySelector('.cart-item')`);
  await click('Enviar a cocina');
  await until(`document.querySelector('.saved-item') && !document.querySelector('.cart-item')`);
  await until(`window.kitchen.document.querySelectorAll('.order-card').length === 3`);
  const order = (await state()).orders.find((candidate) => candidate.mesa_id === 1 && candidate.estado === 'abierta');
  assert.equal(order.items[0].precio_unitario, '53.00');
  for (const [label, expected] of [['Empezar', 'preparando'], ['Marcar listo', 'listo'], ['Entregar', 'entregado']]) {
    await evaluate(`Array.from(window.kitchen.document.querySelectorAll('.order-card')).find(card => card.querySelector('h2').textContent === 'Mesa 1').querySelector('.kitchen-item button').click()`);
    await until(`JSON.parse(localStorage.getItem('ccmm_demo_state_v1')).orders.find(order => order.id === ${order.id}).items[0].estado === '${expected}'`);
    await until(`document.querySelector('.saved-item .status').textContent === '${expected}'`);
  }
  await evaluate(`document.querySelector('.charge-button').click()`);
  await until(`document.querySelector('.payment-form')`);
  await click('Revisar pago');
  await until(`document.querySelector('.payment-confirmation')`);
  await evaluate(`document.querySelector('.payment-confirmation button.primary').click()`);
  await until(`document.querySelector('.receipt-dialog')`);
  await until(`window.kitchen.document.querySelectorAll('.order-card').length === 2`);
  assert.equal((await state()).orders.find((candidate) => candidate.id === order.id).estado, 'pagada');
  await click('Continuar');
  await call('Page.reload'); await until(`document.querySelectorAll('.table-button').length === 8`);
  assert.equal((await state()).orders.find((candidate) => candidate.id === order.id).estado, 'pagada', 'El cobro simulado persiste al recargar');
  for (const size of [320, 390, 768, 1280]) await width(size);
  await call('Page.navigate', { url: `${origin}/admin/` });
  await until(`document.querySelector('.admin-nav')`);
  await click('Reportes'); await until(`document.body.textContent.includes('127.00')`);
  await click('Operación diaria'); await until(`document.querySelector('.operation-order')`);
  await click('Tickets de cocina'); await until(`document.body.textContent.includes('Tickets simulados')`);
  await click('Caja por turno'); await until(`document.body.textContent.includes('Efectivo esperado')`);
  await click('Historial de acciones'); await until(`document.body.textContent.includes('pago_simulado')`);
  await click('Usuarios'); await until(`document.querySelector('.user-form')`);
  for (const size of [320, 390, 768, 1280]) await width(size);
  assert.equal(await evaluate(`localStorage.getItem('pos_auth_token')`), 'real-session-untouched');
  assert.equal(await evaluate(`(async () => (await navigator.serviceWorker.getRegistrations()).length)()`), 0);
  // Reiniciar desde la barra también actualiza las otras pestañas.
  await evaluate(`window.confirm = () => true; document.querySelector('.demo-reset').click()`);
  await until(`location.pathname === '/' && document.querySelector('.area-card')`);
  assert.equal((await state()).orders.length, 3);
  await evaluate(`window.kitchen = window.open('', 'ccmm-demo-kitchen'); undefined`);
  await until(`window.kitchen.document.querySelectorAll('.order-card').length === 2`);
  assert.equal(await evaluate(`localStorage.getItem('pos_auth_token')`), 'real-session-untouched');
  assert.deepEqual(apiCalls.filter((url) => url.startsWith('/api') || url.startsWith('/socket.io')), [], 'No intenta llamar al backend ni a WebSocket');
  assert.deepEqual(exceptions, []);
  console.log('Demo: Chrome verificó portada, tablet → cocina en otra pestaña → estados → cobro → reportes, persistencia, caja, usuarios, reinicio y aislamiento. Sin API ni sockets de red. Anchos 320/390/768/1280 px.');
} finally {
  if (socket?.readyState === WebSocket.OPEN) { await call('Browser.close').catch(() => {}); socket.close(); }
  browser.kill(); await new Promise((done) => server.close(done));
  // El perfil temporal verificado por mkdtemp pertenece exclusivamente a esta prueba.
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
