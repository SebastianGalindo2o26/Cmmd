import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve, join } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import express from 'express';
import { launchBrowser as demoBrowser } from './browser-session.mjs';
const source = process.env.DEMO_PACKAGE_DIR
  ? pathToFileURL(resolve(process.env.DEMO_PACKAGE_DIR) + '/') : new URL('../../', import.meta.url);
const { createDemoHandler } = await import(new URL('server/demo-handler.mjs', source));
const { createMemoryDemoRepository } = await import(new URL('server/demo-repository.mjs', source));

// Tres procesos Chrome y perfiles separados: sin localStorage, cookies o canales
// compartidos. HTTP y el motor son reales; el repositorio de prueba está en memoria.
const repository = createMemoryDemoRepository();
const handler = createDemoHandler({ repository });
const web = express();
let unavailable = false;
let requests = 0;
web.all('/api/demo', (req, res) => {
  requests += 1;
  if (unavailable) return res.status(503).json({ error: 'Configura DEMO_DATABASE_URL para conectar los dispositivos.', code: 'demo_database_missing' });
  return handler(req, res);
});
web.use(express.static(process.env.DEMO_PACKAGE_DIR
  ? join(resolve(process.env.DEMO_PACKAGE_DIR), 'public') : fileURLToPath(new URL('../../demo-dist', import.meta.url))));
const server = createServer(web);
server.listen(0, '127.0.0.1'); await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;
const browsers = [];
const state = () => repository.snapshot().state;
async function capture(browser, name) {
  const directory = fileURLToPath(new URL('../../artifacts/appearance/', import.meta.url));
  await mkdir(directory, { recursive: true });
  const { data } = await browser.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  await writeFile(join(directory, `${name}.png`), Buffer.from(data, 'base64'));
}
async function width(browser, size) {
  await browser.call('Emulation.setDeviceMetricsOverride', { width: size, height: 900, deviceScaleFactor: 1, mobile: size < 650 });
  assert.equal(await browser.evaluate('document.documentElement.scrollWidth <= innerWidth'), true, `Desbordamiento a ${size}px`);
}
async function addRound(tablet, mesa, extra = true) {
  await tablet.evaluate(`Array.from(document.querySelectorAll('.table-button')).find(button => button.querySelector('strong').textContent === 'Mesa ${mesa}').click()`);
  await tablet.until(`document.querySelector('.topbar h1')?.textContent === 'Mesa ${mesa}'`);
  await tablet.evaluate(`document.querySelectorAll('.categories button')[1].click()`);
  await tablet.until(`document.querySelector('.product-card strong')?.textContent === 'Hamburguesa clásica'`);
  await tablet.evaluate(`document.querySelector('.product-card').click()`);
  await tablet.until(`document.querySelector('.modifier-dialog')`);
  if (extra) {
    await tablet.evaluate(`document.querySelector('.paid-modifier-options button').click()`);
    await tablet.until(`document.querySelector('.paid-modifier-options button.selected')`);
  }
  await tablet.evaluate(`document.querySelector('.modifier-dialog .primary').click()`);
  await tablet.until(`document.querySelector('.cart-item')`);
  await tablet.evaluate(`window.confirm = () => false; document.querySelector('.table-deselect').click()`);
  assert.equal(await tablet.evaluate(`document.querySelectorAll('.cart-item').length`), 1, 'Cancelar la × conserva el carrito');
  await tablet.evaluate(`window.confirm = () => true`);
  await tablet.click('Desayuno');
  await tablet.until(`document.querySelector('.product-card')?.textContent.includes('Desayuno chapín')`);
  assert.equal(await tablet.evaluate(`document.querySelector('.cart-item').textContent.includes('Hamburguesa clásica')`), true, 'Cambiar menú conserva la ronda');
  await tablet.click('Almuerzo / cena');
  await tablet.click('Enviar a cocina');
  await tablet.until(`document.querySelector('.saved-item') && !document.querySelector('.cart-item')`);
}
async function pay(tablet) {
  await tablet.until(`document.querySelector('.charge-button') && !document.querySelector('.charge-button').disabled`);
  await tablet.evaluate(`document.querySelector('.charge-button').click()`);
  await tablet.until(`document.querySelector('.payment-form')`);
  await tablet.click('Revisar pago');
  await tablet.until(`document.querySelector('.payment-confirmation')`);
  await tablet.evaluate(`document.querySelector('.payment-confirmation button.primary').click()`);
  await tablet.until(`document.querySelector('.receipt-dialog')`);
  await tablet.click('Continuar');
}
try {
  const tablet = await demoBrowser(); browsers.push(tablet);
  const kitchen = await demoBrowser(); browsers.push(kitchen);
  const owner = await demoBrowser(); browsers.push(owner);
  await tablet.navigate(origin);
  await tablet.until(`document.querySelectorAll('.area-card').length === 3 && document.querySelector('.demo-caption')?.textContent.includes('compartida')`);
  for (const size of [320, 390, 768, 1280]) await width(tablet, size);
  await tablet.evaluate(`localStorage.setItem('device-probe', 'ipad'); localStorage.setItem('pos_auth_token','production-session')`);
  await tablet.evaluate(`localStorage.setItem('ccmm_demo_pos_auth_user', JSON.stringify({ id: 5, nombre: 'Segundo Mesero Demo', usuario: 'mesero2_demo', rol: 'mesero', activo: true }))`);
  await tablet.navigate(`${origin}/tablet/`);
  await tablet.until(`document.querySelectorAll('.table-button').length === 8`);
  assert.equal(await tablet.evaluate(`document.documentElement.dataset.theme`), 'light');
  assert.equal(await tablet.evaluate(`getComputedStyle(document.body).backgroundColor`), 'rgb(220, 225, 231)');
  await capture(tablet, 'tablet-gris');
  await tablet.evaluate(`document.querySelector('.account-trigger').click()`);
  await tablet.until(`document.querySelector('.account-summary strong')?.textContent === 'Segundo Mesero Demo'`);
  await tablet.click('Oscuro');
  await tablet.until(`document.documentElement.dataset.theme === 'dark' && document.querySelector('.theme-option[aria-pressed="true"]').textContent === 'Oscuro'`);
  assert.equal(await tablet.evaluate(`getComputedStyle(document.querySelector('.search-field input')).backgroundColor`), 'rgb(227, 231, 236)', 'Los campos siguen claros en modo oscuro');
  assert.equal(await tablet.evaluate(`getComputedStyle(document.querySelector('.search-field input')).color`), 'rgb(32, 42, 53)');
  await tablet.evaluate(`document.querySelector('.account-trigger').click()`);
  await capture(tablet, 'tablet-oscuro');
  await owner.navigate(`${origin}/tablet/`);
  await owner.until(`document.querySelectorAll('.table-button').length === 8`);
  await kitchen.navigate(`${origin}/kds/`);
  await kitchen.until(`document.querySelectorAll('.order-card').length === 2`);
  assert.equal(await kitchen.evaluate(`document.documentElement.dataset.theme`), 'dark', 'Cocina comienza en oscuro si no se eligió apariencia');
  await width(kitchen, 1280);
  await capture(kitchen, 'cocina-oscuro');
  await kitchen.evaluate(`document.querySelector('.account-trigger').click()`);
  await kitchen.click('Gris claro');
  await kitchen.until(`document.documentElement.dataset.theme === 'light'`);
  await kitchen.evaluate(`document.querySelector('.account-trigger').click()`);
  await capture(kitchen, 'cocina-gris');
  await kitchen.call('Page.reload');
  await kitchen.until(`document.querySelectorAll('.order-card').length === 2 && document.documentElement.dataset.theme === 'light'`);
  assert.equal(await owner.evaluate(`document.documentElement.dataset.theme`), 'light', 'La apariencia es propia de cada dispositivo');
  assert.equal(await kitchen.evaluate(`localStorage.getItem('device-probe')`), null, 'Los perfiles no comparten almacenamiento');
  await kitchen.evaluate(`localStorage.setItem('pos_auth_token','other-production-session')`);
  await width(tablet, 768);
  await width(kitchen, 1280);
  await tablet.evaluate(`Array.from(document.querySelectorAll('.table-button')).find(button => button.querySelector('strong').textContent === 'Mesa 3').click()`);
  await tablet.until(`document.querySelector('[aria-label="Salir de mesa 3"]') && !document.querySelector('[aria-label="Salir de mesa 3"]').disabled`);
  await tablet.evaluate(`document.querySelector('[aria-label="Salir de mesa 3"]').click()`);
  await tablet.until(`document.querySelector('.topbar h1')?.textContent === 'Selecciona una mesa' && !document.querySelector('.table-deselect')`);
  assert.equal(state().orders.length, 3, 'Seleccionar y salir con × no crea cuentas');
  await owner.navigate(`${origin}/admin/`);
  await owner.until(`document.querySelector('.admin-nav')`);
  await owner.click('Mesas');
  await owner.until(`document.querySelectorAll('.table-admin-card').length === 8`);
  assert.equal(await owner.evaluate(`document.querySelector('[aria-label="Quitar mesa 2"]').disabled`), true);
  await owner.evaluate(`(() => { const input = document.querySelector('.table-create-form input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '9'); input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await owner.click('Agregar mesa');
  await tablet.until(`document.querySelectorAll('.table-button').length === 9`);
  await owner.until(`document.querySelector('[aria-label="Quitar mesa 9"]')`);
  await owner.evaluate(`window.confirm = () => true; document.querySelector('[aria-label="Quitar mesa 9"]').click()`);
  await tablet.until(`document.querySelectorAll('.table-button').length === 8`);
  assert.equal(state().tables.find((table) => table.numero === 9).activo, false);
  await owner.navigate(`${origin}/tablet/`);
  await owner.until(`document.querySelectorAll('.table-button').length === 8`);
  // La cuenta la abre otro operador; el aviso debe seguir al remitente de la ronda.
  const metadata = await (await fetch(`${origin}/api/demo`)).json();
  const opened = await fetch(`${origin}/api/demo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: '/mesas/1/abrir', method: 'POST', body: { usuario_id: 1 }, usuario_id: 1, generation: metadata.generation, idempotencyKey: 'owner-opens-table' }) });
  assert.equal(opened.status, 200);
  await addRound(tablet, 1);
  await capture(tablet, 'tablet-oscuro');
  await kitchen.until(`document.querySelectorAll('.order-card').length === 3`);
  const order = state().orders.find((candidate) => candidate.mesa_id === 1 && candidate.estado === 'abierta');
  assert.equal(order.items[0].precio_unitario, '53.00');
  assert.equal(order.usuario_id, 1);
  assert.equal(order.items[0].enviado_por, 5);
  assert.equal(await kitchen.evaluate(`Array.from(document.querySelectorAll('.order-card')).find(card => card.querySelector('h2').textContent === 'Mesa 1').querySelector('.kitchen-item button').textContent.trim()`), 'Listo');
  await kitchen.evaluate(`Array.from(document.querySelectorAll('.order-card')).find(card => card.querySelector('h2').textContent === 'Mesa 1').querySelector('.kitchen-item button').click()`);
  await tablet.until(`document.querySelector('.saved-item .status')?.textContent === 'listo' && document.querySelector('.notification-count')?.textContent === '1'`);
  assert.equal(await owner.evaluate(`document.querySelector('.notification-count') === null`), true, 'El propietario no recibe la ronda enviada por otro mesero');
  await tablet.call('Page.reload');
  await tablet.until(`document.querySelector('.notification-count')?.textContent === '1'`);
  assert.equal(await tablet.evaluate(`document.documentElement.dataset.theme`), 'dark', 'Conserva el tema al recargar');
  await tablet.evaluate(`document.querySelector('.notification-bell').click()`);
  await tablet.until(`document.querySelector('.kitchen-notification')?.textContent.includes('Listo para recoger en cocina')`);
  for (const size of [320, 390, 768, 1280]) {
    await width(tablet, size);
    assert.equal(await tablet.evaluate(`(() => { const panel = document.querySelector('.notification-panel').getBoundingClientRect(); const profile = document.querySelector('.account-trigger').getBoundingClientRect(); const bell = document.querySelector('.notification-bell').getBoundingClientRect(); const header = document.querySelector('.topbar').getBoundingClientRect(); return panel.left >= 0 && panel.right <= innerWidth && header.right - profile.right <= 32 && profile.top - header.top <= 24 && profile.left - bell.right >= 0 && profile.left - bell.right <= 16 && Math.abs(profile.top - bell.top) <= 1; })()`), true, `Perfil y campana juntos a ${size}`);
  }
  await tablet.click('Ver mesa');
  await tablet.until(`document.querySelector('.topbar h1')?.textContent === 'Mesa 1' && !document.querySelector('.notification-count')`);
  await tablet.call('Page.reload');
  await tablet.until(`document.querySelectorAll('.table-button').length === 8`);
  assert.equal(await tablet.evaluate(`document.querySelector('.notification-count') === null`), true);
  await tablet.evaluate(`Array.from(document.querySelectorAll('.table-button')).find(button => button.querySelector('strong').textContent === 'Mesa 1').click()`);
  await tablet.until(`document.querySelector('.saved-item')`);
  await pay(tablet);
  await kitchen.until(`document.querySelectorAll('.order-card').length === 2`);
  assert.equal(state().orders.find((candidate) => candidate.id === order.id).estado, 'pagada');
  await tablet.call('Page.reload');
  await tablet.until(`document.querySelectorAll('.table-button').length === 8`);
  assert.equal(state().orders.length, 4, 'La cuenta compartida persiste al recargar');
  assert.equal(await tablet.evaluate(`localStorage.getItem('ccmm_demo_state_v1')`), null, 'El estado no se guarda en el dispositivo');
  await kitchen.navigate(`${origin}/admin/`);
  await kitchen.until(`document.querySelector('.admin-nav')`);
  await kitchen.evaluate(`document.querySelector('.account-trigger').click()`);
  await kitchen.until(`document.querySelector('.account-summary strong')?.textContent === 'Administrador Demo'`);
  assert.equal(await kitchen.evaluate(`document.documentElement.dataset.theme`), 'light', 'Conserva la apariencia al pasar de cocina a administración');
  await kitchen.click('Oscuro');
  await kitchen.until(`document.documentElement.dataset.theme === 'dark'`);
  await kitchen.evaluate(`document.querySelector('.account-trigger').click()`);
  await capture(kitchen, 'administracion-oscuro');
  await kitchen.click('Reportes');
  await kitchen.until(`document.body.textContent.includes('127.00')`);
  // Otra venta desde el iPad actualiza el reporte de la PC sin recargar.
  await addRound(tablet, 3, false); await pay(tablet);
  await kitchen.until(`document.body.textContent.includes('175.00')`);
  await kitchen.click('Operación diaria'); await kitchen.until(`document.querySelector('.operation-order')`);
  await kitchen.click('Tickets de cocina'); await kitchen.until(`document.body.textContent.includes('Tickets simulados')`);
  await kitchen.click('Caja por turno'); await kitchen.until(`document.body.textContent.includes('Efectivo esperado')`);
  await kitchen.click('Historial de acciones'); await kitchen.until(`document.body.textContent.includes('pago_simulado')`);
  await kitchen.click('Usuarios'); await kitchen.until(`document.querySelector('.user-form')`);
  for (const size of [320, 390, 768, 1280]) await width(kitchen, size);
  await tablet.evaluate(`window.confirm = () => true; document.querySelector('.demo-reset').click()`);
  await tablet.until(`location.pathname === '/' && document.querySelector('.area-card')`);
  await kitchen.until(`document.querySelector('.product-admin-list') || document.querySelector('.product-form')`);
  assert.equal(await kitchen.evaluate(`document.documentElement.dataset.theme`), 'dark', 'Reiniciar datos no cambia la apariencia');
  assert.equal(state().orders.length, 3);
  assert.equal(await tablet.evaluate(`localStorage.getItem('pos_auth_token')`), 'production-session');
  assert.equal(await kitchen.evaluate(`localStorage.getItem('pos_auth_token')`), 'other-production-session');
  assert.equal(await tablet.evaluate(`(async () => (await navigator.serviceWorker.getRegistrations()).length)()`), 0);
  unavailable = true;
  await tablet.navigate(`${origin}/tablet/`);
  await tablet.until(`document.querySelector('.access-card')?.textContent.includes('DEMO_DATABASE_URL')`);
  assert.equal(await tablet.evaluate(`document.querySelector('.table-button') === null`), true, 'Un fallo no abre una demo local separada');
  unavailable = false;
  await tablet.click('Volver a intentar'); await tablet.until(`document.querySelectorAll('.table-button').length === 8`);
  for (const browser of browsers) assert.deepEqual(browser.exceptions, []);
  assert.ok(requests > 20);
  console.log('Demo compartida: tres Chrome verificaron apariencia gris/oscura, campos claros, preferencia por dispositivo tras recargar/cambiar de área/reiniciar; mesas, menús, carrito, cocina, avisos y cobro. HTTP real; repositorio en memoria. Capturas en artifacts/appearance/. Anchos 320/390/768/1280 px.');
} finally {
  for (const browser of browsers) await browser.close();
  await new Promise((done) => server.close(done));
}
