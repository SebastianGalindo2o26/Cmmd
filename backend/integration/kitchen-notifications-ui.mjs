import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import express from 'express';
import { Server } from 'socket.io';
import { launchBrowser } from './browser-session.mjs';

process.env.DATABASE_URL ??= 'postgres://unused:unused@localhost:5432/unused';
process.env.AUTH_REQUIRED = 'true';
const { createToken, verifyToken } = await import('../src/auth.js');
const { configureKitchenSockets } = await import('../src/sockets/cocina.js');
// Frontends compilados y Socket.io/autenticación reales; API y persistencia de prueba.
const users = [
  { id: 1, usuario: 'propietario', nombre: 'Mesero original', rol: 'mesero' },
  { id: 2, usuario: 'remitente', nombre: 'Mesero que envió', rol: 'mesero' },
  { id: 4, usuario: 'cocina', nombre: 'Cocina', rol: 'cocina' },
  { id: 5, usuario: 'administrador', nombre: 'Administrador', rol: 'admin' },
];
const tokens = Object.fromEntries(users.map((user) => [user.id, createToken(user)]));
const order = { id: 10, mesa_id: 1, mesa_numero: 1, usuario_id: 1, usuario_nombre: users[0].nombre, estado: 'abierta', total: '20.00', total_pagado: '0.00', saldo: '20.00', fecha_apertura: new Date().toISOString(), pagos: [], items: [{ id: 11, producto_id: 1, producto_nombre: 'Pollo a la plancha', cantidad: 2, precio_unitario: '10.00', subtotal: '20.00', estado: 'pendiente', enviado_cocina_at: new Date().toISOString(), enviado_por: 2, modificadores: [], anulado_at: null }] };
const notifications = [];
const transitions = [];
const web = express(); web.use(express.json());
web.get('/session', (req, res) => res.send('<!doctype html><html><body>Sesión de prueba</body></html>'));
web.use('/tablet', express.static(fileURLToPath(new URL('../../tablet-app/dist', import.meta.url))));
web.use('/kds', express.static(fileURLToPath(new URL('../../kds-display/dist', import.meta.url))));
web.use('/admin', express.static(fileURLToPath(new URL('../../admin-panel/dist', import.meta.url))));
web.get('/api/auth/config', (req, res) => res.json({ auth_required: true }));
web.use('/api', (req, res, next) => {
  req.user = verifyToken(req.get('Authorization')?.slice(7));
  if (!req.user) return res.status(401).json({ error: 'Sesión requerida' });
  next();
});
web.get('/api/auth/me', (req, res) => res.json({ usuario: req.user }));
web.get('/api/mesas', (req, res) => res.json([{ id: 1, numero: 1, estado: 'ocupada', orden_abierta_id: 10 }, { id: 2, numero: 2, estado: 'libre', orden_abierta_id: null }]));
web.get('/api/categorias', (req, res) => res.json([{ id: 1, nombre: 'Platos' }]));
web.get('/api/productos', (req, res) => res.json([{ id: 1, nombre: 'Pollo a la plancha', precio: '10.00', categoria_id: 1 }]));
web.get('/api/modificadores', (req, res) => res.json([]));
web.get('/api/ordenes/cocina/activas', (req, res) => res.json([order]));
web.get('/api/ordenes/10', (req, res) => res.json(order));
web.get('/api/notificaciones', (req, res) => {
  const list = notifications.filter((notification) => notification.usuario_id === req.user.sub);
  res.json({ notificaciones: list, no_leidas: list.filter((notification) => !notification.leida_at).length });
});
const server = createServer(web); const io = new Server(server); configureKitchenSockets(io);
web.patch('/api/ordenes/10/items/11/estado', (req, res) => {
  transitions.push(req.body.estado);
  const item = order.items[0]; const changed = item.estado !== req.body.estado;
  item.estado = req.body.estado;
  if (changed) {
    const notification = { id: '1', usuario_id: item.enviado_por, orden_id: order.id, item_id: item.id, mesa_id: 1, mesa_numero: 1, producto_nombre: item.producto_nombre, cantidad: item.cantidad, creado_at: new Date().toISOString(), leida_at: null };
    notifications.push(notification);
    io.to(`usuario:${item.enviado_por}`).emit('notificacion_cocina', notification);
  }
  const payload = { orden_id: 10, item_id: 11, nuevo_estado: item.estado, cambio: changed };
  io.to('tablet').to('kds').emit('item_estado_cambiado', payload);
  res.json(payload);
});
web.patch('/api/notificaciones/:id/leida', (req, res) => {
  const notification = notifications.find((n) => n.id === req.params.id && n.usuario_id === req.user.sub);
  if (!notification) return res.status(404).json({ error: 'No encontrado' });
  notification.leida_at ??= new Date().toISOString();
  io.to(`usuario:${notification.usuario_id}`).emit('notificacion_leida', notification);
  res.json(notification);
});
server.listen(0, '127.0.0.1'); await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;
const browsers = [];
async function openSession(browser, userId, path) {
  await browser.navigate(`${origin}/session`); await browser.until(`location.pathname === '/session'`);
  await browser.evaluate(`localStorage.setItem('pos_auth_token', ${JSON.stringify(tokens[userId])}); localStorage.setItem('pos_auth_user', ${JSON.stringify(JSON.stringify(users.find((user) => user.id === userId)))});`);
  await browser.navigate(`${origin}${path}`);
}
try {
  const original = await launchBrowser(); browsers.push(original);
  const sender = await launchBrowser(); browsers.push(sender);
  const kitchen = await launchBrowser(); browsers.push(kitchen);
  await openSession(original, 1, '/tablet/');
  await original.until(`document.querySelectorAll('.table-button').length === 2`);
  await openSession(sender, 2, '/tablet/');
  await sender.until(`document.querySelectorAll('.table-button').length === 2`);
  await sender.evaluate(`document.querySelector('[aria-label="Menú de usuario"]').click()`);
  await sender.until(`document.querySelector('.account-summary strong')?.textContent === 'Mesero que envió'`);
  await sender.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
  await sender.until(`!document.querySelector('.account-popover')`);
  await sender.evaluate(`document.querySelectorAll('.table-button')[1].click()`);
  await sender.until(`document.querySelector('.topbar h1')?.textContent === 'Mesa 2'`);
  await sender.until(`document.querySelector('.product-card:not(:disabled)')`);
  await sender.evaluate(`document.querySelector('.product-card').click()`);
  await sender.until(`document.querySelector('.modifier-dialog')`);
  await sender.evaluate(`document.querySelector('.modifier-dialog .primary').click()`);
  await sender.until(`document.querySelector('.cart-item')`);
  await openSession(kitchen, 4, '/kds/');
  await kitchen.until(`document.querySelector('.item-action button')?.textContent === 'Listo'`);
  await kitchen.evaluate(`document.querySelector('[aria-label="Menú de usuario"]').click()`);
  await kitchen.until(`document.querySelector('.account-trigger').getAttribute('aria-expanded') === 'true'`);
  assert.equal(await kitchen.evaluate(`document.querySelector('.account-summary strong').textContent`), 'Cocina');
  await kitchen.evaluate(`document.querySelector('[aria-label="Menú de usuario"]').click()`);
  assert.equal(await kitchen.evaluate(`document.querySelectorAll('.item-action button').length`), 1);
  assert.equal(await kitchen.evaluate(`/Empezar|Marcar listo|Entregar/.test(document.querySelector('.orders-grid').textContent)`), false);
  await kitchen.evaluate(`document.querySelector('.item-action button').click()`);
  await sender.until(`document.querySelector('.notification-count')?.textContent === '1'`);
  assert.equal(await sender.evaluate(`document.querySelector('.notice.success')?.textContent.includes('Recoge en cocina.')`), true);
  assert.equal(await sender.evaluate(`document.querySelector('.topbar h1').textContent`), 'Mesa 2', 'Llega el aviso sin cambiar la mesa actual');
  assert.equal(await sender.evaluate(`document.querySelectorAll('.cart-item').length`), 1, 'La notificación conserva el carrito de otra mesa');
  assert.equal(await original.evaluate(`document.querySelector('.notification-count') === null`), true, 'No avisa al propietario si otro mesero envió esa ronda');
  await kitchen.until(`document.querySelector('.item-action button').disabled`);
  await kitchen.evaluate(`document.querySelector('.item-action button').click()`);
  assert.deepEqual(transitions, ['listo']); assert.equal(notifications.length, 1);
  await sender.evaluate(`document.querySelector('[aria-label="Notificaciones de cocina"]').click(); window.confirm = () => false`);
  await sender.until(`document.querySelector('.notification-panel')`);
  await sender.click('Ver mesa');
  await sender.until(`!document.querySelector('.notification-actions button').disabled`);
  assert.equal(await sender.evaluate(`document.querySelector('.topbar h1').textContent`), 'Mesa 2');
  assert.equal(await sender.evaluate(`document.querySelectorAll('.cart-item').length`), 1);
  assert.equal(notifications[0].leida_at, null, 'Cancelar el cambio de mesa no marca el aviso leído');
  await sender.evaluate(`document.querySelector('[aria-label="Cerrar notificaciones"]').click(); document.querySelector('.quantity button').click()`);
  await sender.until(`!document.querySelector('.cart-item')`);
  await sender.call('Page.reload');
  await sender.until(`document.querySelector('.notification-count')?.textContent === '1'`);
  await sender.evaluate(`document.querySelector('[aria-label="Notificaciones de cocina"]').click()`);
  await sender.until(`document.querySelector('.kitchen-notification')?.textContent.includes('Listo para recoger en cocina')`);
  assert.equal(await sender.evaluate(`document.querySelector('.kitchen-notification').textContent.includes('2 × Pollo a la plancha')`), true);
  for (const width of [320, 390, 768, 1024]) {
    await sender.call('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: width < 650 });
    assert.equal(await sender.evaluate(`document.documentElement.scrollWidth <= innerWidth`), true, `Ancho ${width}`);
    assert.equal(await sender.evaluate(`(() => { const rect = document.querySelector('.notification-panel').getBoundingClientRect(); return rect.left >= 0 && rect.right <= innerWidth; })()`), true, `Campanita dentro de pantalla a ${width}`);
    assert.equal(await sender.evaluate(`(() => { const rect = document.querySelector('.account-trigger').getBoundingClientRect(); const header = document.querySelector('.topbar').getBoundingClientRect(); return header.right - rect.right <= 32 && rect.top - header.top <= 24; })()`), true, 'Perfil arriba a la derecha');
    assert.equal(await sender.evaluate(`(() => { const profile = document.querySelector('.account-trigger').getBoundingClientRect(); const bell = document.querySelector('.notification-bell').getBoundingClientRect(); const gap = profile.left - bell.right; return gap >= 0 && gap <= 16 && Math.abs(profile.top - bell.top) <= 1; })()`), true, `Campana junto al perfil a su izquierda a ${width}`);
  }
  await sender.click('Ver mesa');
  await sender.until(`document.querySelector('.topbar h1')?.textContent === 'Mesa 1' && !document.querySelector('.notification-count')`);
  assert.ok(notifications[0].leida_at);
  await sender.call('Page.reload'); await sender.until(`document.querySelector('.notification-bell')`);
  assert.equal(await sender.evaluate(`document.querySelector('.notification-count') === null`), true, 'La lectura se conserva al recargar');
  assert.equal(await original.evaluate(`document.querySelector('.notification-count') === null`), true);
  await openSession(original, 5, '/admin/');
  await original.until(`document.querySelector('.admin-header .account-trigger')`);
  // La apariencia se configura por navegador y debe sobrevivir a la recarga.
  for (const browser of browsers) {
    await browser.evaluate(`document.querySelector('[aria-label="Menú de usuario"]').click()`);
    await browser.until(`document.querySelector('.theme-options')?.offsetParent !== null`);
    await browser.click('Oscuro');
    await browser.until(`document.documentElement.dataset.theme === 'dark'`);
    const darkBackground = await browser.evaluate(`getComputedStyle(document.body).backgroundColor`);
    await browser.call('Page.reload');
    await browser.until(`document.querySelector('.account-trigger') && document.documentElement.dataset.theme === 'dark'`);
    assert.equal(await browser.evaluate(`localStorage.getItem('ccmm_appearance')`), 'dark');
    await browser.evaluate(`document.querySelector('[aria-label="Menú de usuario"]').click()`);
    await browser.click('Gris claro');
    await browser.until(`document.documentElement.dataset.theme === 'light'`);
    assert.notEqual(await browser.evaluate(`getComputedStyle(document.body).backgroundColor`), darkBackground);
    await browser.evaluate(`document.querySelector('[aria-label="Menú de usuario"]').click()`);
  }
  await original.evaluate(`document.querySelector('[aria-label="Menú de usuario"]').click()`);
  await original.until(`document.querySelector('.account-summary strong')?.textContent === 'Administrador'`);
  await original.click('Cerrar sesión');
  await original.evaluate(`document.querySelector('[aria-label="Menú de usuario"]').click()`);
  await original.until(`document.querySelector('.account-mode')?.textContent === 'Modo sin sesión'`);
  await original.click('Iniciar sesión'); await original.until(`document.querySelector('.admin-login-dialog')`);
  await kitchen.evaluate(`document.querySelector('[aria-label="Menú de usuario"]').click()`);
  await kitchen.click('Cerrar sesión');
  await kitchen.evaluate(`document.querySelector('[aria-label="Menú de usuario"]').click()`);
  await kitchen.until(`document.querySelector('.account-summary strong').textContent === 'Sin sesión'`);
  await kitchen.click('Iniciar sesión'); await kitchen.until(`document.querySelector('.login-dialog').offsetParent !== null`);
  for (const browser of browsers) assert.deepEqual(browser.exceptions, []);
  console.log('Cocina/meseros: tres Chrome verificaron un único Listo, aviso privado al remitente, carrito conservado, campanita persistente y Ver mesa. Perfil arriba a la derecha con usuario, acceso y salida en tablet, cocina y administración. Anchos 320/390/768/1024 px. API de prueba; JWT y Socket.io reales.');
} finally {
  for (const browser of browsers) await browser.close();
  await new Promise((done) => io.close(done));
  if (server.listening) await new Promise((done) => server.close(done));
}
