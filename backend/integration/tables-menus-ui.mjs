import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server } from 'socket.io';
import { launchBrowser } from './browser-session.mjs';

process.env.DATABASE_URL ??= 'postgres://unused:unused@localhost:5432/unused';
process.env.AUTH_REQUIRED = 'true';
const { createToken } = await import('../src/auth.js');
const { configureKitchenSockets } = await import('../src/sockets/cocina.js');
// Frontends y Socket.io reales; API de prueba para verificar interacción y sincronización.
const user = { id: 1, nombre: 'Administrador', usuario: 'admin', rol: 'admin' };
const token = createToken(user);
const products = [
  { id: 1, nombre: 'Huevos', precio: '25.00', categoria_id: 1, activo: true, menus: ['desayuno'] },
  { id: 2, nombre: 'Pollo', precio: '50.00', categoria_id: 1, activo: true, menus: ['almuerzo_cena'] },
  { id: 3, nombre: 'Café', precio: '15.00', categoria_id: 2, activo: true, menus: ['desayuno', 'almuerzo_cena'] },
];
const tables = [{ id: 1, numero: 1, estado: 'libre', activo: true }, { id: 2, numero: 2, estado: 'ocupada', orden_abierta_id: 20, activo: true }];
const web = express(); web.use(express.json());
web.get('/session', (req, res) => res.send('<!doctype html><title>Prueba</title>'));
for (const [area, directory] of [['tablet', 'tablet-app'], ['admin', 'admin-panel']]) web.use(`/${area}`, express.static(fileURLToPath(new URL(`../../${directory}/dist`, import.meta.url))));
web.get('/api/auth/config', (req, res) => res.json({ auth_required: true }));
web.get('/api/auth/me', (req, res) => res.json({ usuario: { ...user, sub: 1 } }));
web.get('/api/categorias', (req, res) => res.json([{ id: 1, nombre: 'Platos' }, { id: 2, nombre: 'Bebidas' }]));
web.get('/api/productos', (req, res) => res.json(products));
web.get('/api/modificadores', (req, res) => res.json([]));
web.get('/api/notificaciones', (req, res) => res.json({ notificaciones: [], no_leidas: 0 }));
web.get('/api/mesas', (req, res) => res.json(tables.filter((table) => table.activo)));
const server = createServer(web); const io = new Server(server); configureKitchenSockets(io);
web.put('/api/productos/:id', (req, res) => {
  const product = products.find((product) => product.id === Number(req.params.id));
  Object.assign(product, req.body); io.to('tablet').emit('catalogo_actualizado', {}); res.json(product);
});
web.post('/api/mesas', (req, res) => {
  const existing = tables.find((table) => table.numero === req.body.numero);
  if (existing?.activo) return res.status(409).json({ error: 'Número repetido' });
  const table = existing ?? { id: tables.length + 1, numero: req.body.numero, estado: 'libre' };
  table.activo = true; if (!existing) tables.push(table);
  io.to('tablet').emit('mesa_actualizada', {}); res.status(201).json(table);
});
web.delete('/api/mesas/:id', (req, res) => {
  const table = tables.find((table) => table.id === Number(req.params.id));
  if (table.estado !== 'libre') return res.status(409).json({ error: 'Mesa ocupada' });
  table.activo = false; io.to('tablet').emit('mesa_actualizada', {}); res.status(204).end();
});
server.listen(0, '127.0.0.1'); await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;
const browsers = [];
async function open(browser, area) {
  await browser.navigate(`${origin}/session`); await browser.until(`location.pathname === '/session'`);
  await browser.evaluate(`localStorage.setItem('pos_auth_token', ${JSON.stringify(token)}); localStorage.setItem('pos_auth_user', ${JSON.stringify(JSON.stringify(user))});`);
  await browser.navigate(`${origin}/${area}/`);
}
try {
  const tablet = await launchBrowser(); browsers.push(tablet);
  const admin = await launchBrowser(); browsers.push(admin);
  await open(tablet, 'tablet'); await tablet.until(`document.querySelectorAll('.table-button').length === 2`);
  await open(admin, 'admin'); await admin.until(`document.querySelectorAll('.product-admin-card').length === 2`);
  await tablet.evaluate(`document.querySelector('.table-button').click()`);
  await tablet.until(`document.querySelector('.topbar h1').textContent === 'Mesa 1'`);
  await tablet.evaluate(`document.querySelector('.product-card').click()`);
  await tablet.until(`document.querySelector('.modifier-dialog')`); await tablet.evaluate(`document.querySelector('.modifier-dialog .primary').click()`);
  await tablet.until(`document.querySelector('.cart-item')?.textContent.includes('Pollo')`);
  await tablet.click('Desayuno'); await tablet.until(`document.querySelector('.product-card')?.textContent.includes('Huevos')`);
  assert.equal(await tablet.evaluate(`document.querySelector('.cart-item').textContent.includes('Pollo')`), true);
  await tablet.evaluate(`document.querySelector('.product-card').click()`); await tablet.until(`document.querySelector('.modifier-dialog')`);
  await tablet.evaluate(`document.querySelector('.modifier-dialog .primary').click()`); await tablet.until(`document.querySelectorAll('.cart-item').length === 2`);
  await tablet.click('Bebidas'); await tablet.until(`document.querySelector('.product-card')?.textContent.includes('Café')`);
  await tablet.click('Almuerzo / cena'); await tablet.click('Bebidas'); await tablet.until(`document.querySelector('.product-card')?.textContent.includes('Café')`);
  await admin.click('Desayuno'); await admin.until(`document.querySelector('.product-admin-card')?.textContent.includes('Huevos')`);
  await admin.evaluate(`document.querySelector('.product-admin-card .card-actions button').click()`);
  await admin.until(`document.querySelector('.product-form h2').textContent === 'Editar producto'`);
  await admin.evaluate(`document.querySelectorAll('.product-menus input')[1].click()`);
  await admin.click('Guardar producto');
  await tablet.click('Platos'); await tablet.until(`document.querySelectorAll('.product-card').length === 2`);
  assert.equal(products[0].menus.length, 2);
  assert.equal(await tablet.evaluate(`document.querySelectorAll('.cart-item').length`), 2);
  await admin.click('Mesas'); await admin.until(`document.querySelectorAll('.table-admin-card').length === 2`);
  assert.equal(await admin.evaluate(`document.querySelector('[aria-label="Quitar mesa 2"]').disabled`), true);
  await admin.evaluate(`(() => { const input = document.querySelector('.table-create-form input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '3'); input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await admin.click('Agregar mesa'); await tablet.until(`document.querySelectorAll('.table-button').length === 3`);
  await admin.until(`document.querySelector('[aria-label="Quitar mesa 3"]')`);
  await admin.evaluate(`window.confirm = () => true; document.querySelector('[aria-label="Quitar mesa 3"]').click()`);
  await tablet.until(`document.querySelectorAll('.table-button').length === 2`);
  assert.equal(await tablet.evaluate(`document.querySelectorAll('.cart-item').length`), 2);
  for (const width of [320, 390, 768, 1280]) {
    for (const browser of browsers) {
      await browser.call('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 650 });
      assert.equal(await browser.evaluate(`document.documentElement.scrollWidth <= innerWidth`), true, `Ancho ${width}`);
    }
  }
  for (const browser of browsers) assert.deepEqual(browser.exceptions, []);
  console.log('Mesas/menús: dos Chrome verificaron selector, productos compartidos, carrito conservado, asignación desde administración y mesas sincronizadas. Anchos 320/390/768/1280. API de prueba, Socket.io real.');
} finally { for (const browser of browsers) await browser.close(); await new Promise((done) => io.close(done)); if (server.listening) await new Promise((done) => server.close(done)); }
