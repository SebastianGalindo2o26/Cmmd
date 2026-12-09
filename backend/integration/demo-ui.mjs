import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve, join } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import express from 'express';
import { demoBrowser } from './demo-browser.mjs';
const source = process.env.DEMO_PACKAGE_DIR
  ? pathToFileURL(resolve(process.env.DEMO_PACKAGE_DIR) + '/') : new URL('../../', import.meta.url);
const { createDemoHandler } = await import(new URL('server/demo-handler.mjs', source));
const { createMemoryDemoRepository } = await import(new URL('server/demo-repository.mjs', source));

// Dos procesos Chrome y perfiles separados: sin localStorage, cookies o canales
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
  await tablet.click('Enviar a cocina');
  await tablet.until(`document.querySelector('.saved-item') && !document.querySelector('.cart-item')`);
}
async function pay(tablet) {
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
  await tablet.navigate(origin);
  await tablet.until(`document.querySelectorAll('.area-card').length === 3 && document.querySelector('.demo-caption')?.textContent.includes('compartida')`);
  for (const size of [320, 390, 768, 1280]) await width(tablet, size);
  await tablet.evaluate(`localStorage.setItem('device-probe', 'ipad'); localStorage.setItem('pos_auth_token','production-session')`);
  await tablet.navigate(`${origin}/tablet/`);
  await tablet.until(`document.querySelectorAll('.table-button').length === 8`);
  await kitchen.navigate(`${origin}/kds/`);
  await kitchen.until(`document.querySelectorAll('.order-card').length === 2`);
  assert.equal(await kitchen.evaluate(`localStorage.getItem('device-probe')`), null, 'Los perfiles no comparten almacenamiento');
  await kitchen.evaluate(`localStorage.setItem('pos_auth_token','other-production-session')`);
  await width(tablet, 768);
  await width(kitchen, 1280);
  await addRound(tablet, 1);
  await kitchen.until(`document.querySelectorAll('.order-card').length === 3`);
  const order = state().orders.find((candidate) => candidate.mesa_id === 1 && candidate.estado === 'abierta');
  assert.equal(order.items[0].precio_unitario, '53.00');
  for (const expected of ['preparando', 'listo', 'entregado']) {
    await kitchen.until(`!Array.from(document.querySelectorAll('.order-card')).find(card => card.querySelector('h2').textContent === 'Mesa 1').querySelector('.kitchen-item button').disabled`);
    await kitchen.evaluate(`Array.from(document.querySelectorAll('.order-card')).find(card => card.querySelector('h2').textContent === 'Mesa 1').querySelector('.kitchen-item button').click()`);
    await tablet.until(`document.querySelector('.saved-item .status')?.textContent === '${expected}'`);
  }
  await pay(tablet);
  await kitchen.until(`document.querySelectorAll('.order-card').length === 2`);
  assert.equal(state().orders.find((candidate) => candidate.id === order.id).estado, 'pagada');
  await tablet.call('Page.reload');
  await tablet.until(`document.querySelectorAll('.table-button').length === 8`);
  assert.equal(state().orders.length, 4, 'La cuenta compartida persiste al recargar');
  assert.equal(await tablet.evaluate(`localStorage.getItem('ccmm_demo_state_v1')`), null, 'El estado no se guarda en el dispositivo');
  await kitchen.navigate(`${origin}/admin/`);
  await kitchen.until(`document.querySelector('.admin-nav')`);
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
  assert.deepEqual(tablet.exceptions, []); assert.deepEqual(kitchen.exceptions, []);
  assert.ok(requests > 20);
  console.log('Demo compartida: dos Chrome con perfiles independientes verificaron tablet → cocina → estados → cobro → reportes en vivo, persistencia, reinicio remoto y recuperación. HTTP real; repositorio de prueba en memoria. Anchos 320/390/768/1280 px.');
} finally {
  for (const browser of browsers) await browser.close();
  await new Promise((done) => server.close(done));
}
