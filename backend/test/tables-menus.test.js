import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';

process.env.DATABASE_URL ??= 'postgres://unused:unused@localhost:5432/unused';
process.env.AUTH_REQUIRED = 'true';
const { app } = await import('../src/app.js');
const { pool } = await import('../src/db/connection.js');
const { createToken } = await import('../src/auth.js');

test('mesas retiradas conservan historial y productos separan menús con compatibilidad', async (t) => {
  let state = {
    tables: [{ id: 1, numero: 1, activo: true, estado: 'libre' }, { id: 2, numero: 2, activo: true, estado: 'ocupada' }],
    orders: [{ id: 20, mesa_id: 1, estado: 'pagada' }, { id: 21, mesa_id: 2, estado: 'abierta' }],
    products: [{ id: 10, nombre: 'Café', precio: 15, activo: true, menus: ['desayuno', 'almuerzo_cena'] }],
  };
  let before;
  const statements = [];
  const events = [];
  const rows = (list = []) => ({ rows: structuredClone(list), rowCount: list.length });
  async function query(sql, values = []) {
    statements.push(sql);
    if (sql === 'BEGIN') { before = structuredClone(state); return rows(); }
    if (sql === 'ROLLBACK') { state = before; return rows(); }
    if (sql === 'COMMIT' || sql.includes('pg_advisory') || sql.includes('INSERT INTO auditoria')) return rows();
    if (sql.includes('FROM mesas m')) return rows(state.tables.filter((table) => table.activo));
    if (sql.includes('INSERT INTO mesas')) {
      let table = state.tables.find((table) => table.numero === values[0]);
      if (table?.activo) return rows();
      if (table) table.activo = true;
      else { table = { id: 30, numero: values[0], activo: true, estado: 'libre' }; state.tables.push(table); }
      return rows([table]);
    }
    if (sql.startsWith('SELECT estado, activo FROM mesas')) return rows(state.tables.filter((table) => table.id === values[0]));
    if (sql.startsWith('SELECT id FROM ordenes WHERE mesa_id')) return rows(state.orders.filter((order) => order.mesa_id === values[0] && order.estado === 'abierta'));
    if (sql.startsWith('UPDATE mesas SET activo')) { state.tables.find((table) => table.id === values[0]).activo = false; return rows(); }
    if (sql.startsWith('SELECT id, numero, estado FROM mesas')) return rows(state.tables.filter((table) => table.id === values[0] && table.activo));
    if (sql.includes('FROM productos p')) return rows(state.products.filter((product) => !sql.includes('ANY(p.menus)') || product.menus.includes(values.at(-1))));
    if (sql.includes('UPDATE productos') && sql.includes('menus = COALESCE')) {
      const product = state.products.find((product) => product.id === values[6]);
      if (!product) return rows();
      product.nombre = values[0]; product.menus = values[7] ?? product.menus; return rows([product]);
    }
    if (sql.includes('INSERT INTO productos')) {
      const product = { id: 40, nombre: values[0], menus: values[6] }; state.products.push(product); return rows([product]);
    }
    throw new Error(`SQL inesperado: ${sql}`);
  }
  t.mock.method(pool, 'query', query);
  t.mock.method(pool, 'connect', async () => ({ query, release() {} }));
  const previousIo = app.get('io');
  app.set('io', { to: () => ({ emit: (event) => events.push(event) }) });
  const server = createServer(app); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const tokens = Object.fromEntries(['admin', 'mesero'].map((rol, index) => [rol, createToken({ id: index + 1, rol, usuario: rol })]));
  async function request(path, method = 'GET', body, role = 'admin') {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { method, headers: { Authorization: `Bearer ${tokens[role]}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: response.status === 204 ? null : await response.json() };
  }
  try {
    await t.test('solo administrador gestiona mesas; ocupada o con cuenta abierta se rechaza', async () => {
      assert.equal((await request('/mesas', 'POST', { numero: 0 })).status, 400);
      assert.equal((await request('/mesas', 'POST', { numero: 2_147_483_648 })).status, 400);
      assert.equal((await request('/mesas', 'POST', { numero: 3 }, 'mesero')).status, 403);
      assert.equal((await request('/mesas/1', 'DELETE', undefined, 'mesero')).status, 403);
      assert.equal((await request('/mesas/2', 'DELETE')).status, 409);
      state.tables[1].estado = 'libre';
      assert.equal((await request('/mesas/2', 'DELETE')).status, 409);
    });
    await t.test('retirar mesa con ventas conserva historial; reactivar recupera su identidad', async () => {
      const history = structuredClone(state.orders);
      assert.equal((await request('/mesas/1', 'DELETE')).status, 204);
      assert.deepEqual(state.orders, history);
      assert.equal((await request('/mesas')).body.some((table) => table.id === 1), false);
      assert.equal((await request('/mesas/1/abrir', 'POST', { usuario_id: 1 })).status, 404);
      assert.equal((await request('/mesas/1', 'DELETE')).status, 204);
      assert.equal((await request('/mesas/999', 'DELETE')).status, 404);
      assert.equal((await request('/mesas', 'POST', { numero: 1 })).body.id, 1);
      assert.equal((await request('/mesas', 'POST', { numero: 1 })).status, 409);
      assert.equal(statements.some((sql) => sql.startsWith('DELETE FROM mesas')), false);
      assert.ok(events.includes('mesa_actualizada'));
    });
    await t.test('menús inválidos se rechazan; omitir en PUT conserva ambos y POST usa almuerzo', async () => {
      const product = { nombre: 'Café', precio: 15 };
      for (const menus of [[], ['otro'], ['desayuno', 'desayuno']]) {
        assert.equal((await request('/productos/10', 'PUT', { ...product, menus })).status, 400);
      }
      assert.equal((await request('/productos/10', 'PUT', product, 'mesero')).status, 403);
      assert.deepEqual((await request('/productos/10', 'PUT', product)).body.menus, ['desayuno', 'almuerzo_cena']);
      assert.deepEqual((await request('/productos', 'POST', product)).body.menus, ['almuerzo_cena']);
      assert.equal((await request('/productos?menu=invalido')).status, 400);
      assert.equal((await request('/productos?menu=desayuno')).body.length, 1);
      assert.deepEqual((await request('/productos/10', 'PUT', { ...product, menus: ['desayuno'] })).body.menus, ['desayuno']);
      assert.equal((await request('/productos?menu=almuerzo_cena')).body.some((p) => p.id === 10), false);
      assert.ok(events.includes('catalogo_actualizado'));
    });
  } finally { app.set('io', previousIo); await new Promise((done) => server.close(done)); }
});
