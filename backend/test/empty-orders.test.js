import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';

process.env.DATABASE_URL ??= 'postgres://unused:unused@localhost:5432/unused';
process.env.AUTH_REQUIRED = 'true';
const { app } = await import('../src/app.js');
const { pool } = await import('../src/db/connection.js');
const { createToken } = await import('../src/auth.js');

// HTTP y middleware reales; cliente de BD simulado. La integración con PostgreSQL
// (incluyendo el efecto sobre la mesa reemplazada) vive en operations-flow.js.
test('liberar mesa vacía protege cuentas con movimientos y conserva el historial', async (t) => {
  const server = createServer(app);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const mesero = createToken({ id: 1, usuario: 'mesero', rol: 'mesero' });
  const cocina = createToken({ id: 2, usuario: 'cocina', rol: 'cocina' });
  try {
    await t.test('configuración pública y sin caché', async () => {
      const response = await fetch(`${base}/auth/config`);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await response.json(), { auth_required: true });
    });
    for (const [name, token, status, id] of [
      ['sin sesión', null, 401, 1], ['cocina', cocina, 403, 1], ['ID inválido', mesero, 400, 0],
    ]) {
      await t.test(name, async () => {
        const response = await fetch(`${base}/ordenes/${id}/liberar-vacia`, {
          method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        assert.equal(response.status, status);
      });
    }
    for (const scenario of [
      { name: 'vacía abierta', status: 200, changes: true },
      { name: 'vacía cancelada: repetir no libera otra cuenta', status: 200, estado: 'cancelada' },
      { name: 'productos', status: 409, activity: true },
      { name: 'historial de pagos o anulaciones', status: 409, activity: true, estado: 'cancelada' },
      { name: 'total distinto de cero', status: 409, total: '10.00' },
      { name: 'pagada con total cero', status: 409, estado: 'pagada' },
      { name: 'fusionada sin productos propios', status: 409, estado: 'cancelada', fusionada_en: 2 },
      { name: 'inexistente', status: 404, missing: true },
    ]) {
      await t.test(scenario.name, async (subtest) => {
        const writes = [];
        const statements = [];
        subtest.mock.method(pool, 'connect', async () => ({
          release() {},
          async query(sql) {
            statements.push(sql);
            if (sql.includes('FROM ordenes WHERE')) return { rows: scenario.missing ? [] : [{ id: 1, mesa_id: 5, estado: scenario.estado ?? 'abierta', total: scenario.total ?? '0.00', fusionada_en: scenario.fusionada_en ?? null }] };
            if (sql.includes('AS tiene_movimientos')) return { rows: [{ tiene_movimientos: scenario.activity ?? false }] };
            if (/^(UPDATE|INSERT|DELETE)/.test(sql)) writes.push(sql);
            return { rows: [] };
          },
        }));
        const response = await fetch(`${base}/ordenes/1/liberar-vacia`, { method: 'POST', headers: { Authorization: `Bearer ${mesero}` } });
        assert.equal(response.status, scenario.status, JSON.stringify(await response.clone().json()));
        if (scenario.changes) {
          assert.equal(writes.length, 3, 'Conserva la orden, libera la mesa y registra auditoría');
          assert.ok(writes.some((sql) => sql.includes('UPDATE mesas')));
          assert.deepEqual(await response.json(), { id: 1, mesa_id: 5, estado: 'cancelada' });
        } else assert.deepEqual(writes, [], 'Los rechazos y reintentos no modifican datos');
        assert.equal(statements.at(-1), scenario.status < 400 ? 'COMMIT' : 'ROLLBACK');
      });
    }
  } finally {
    await new Promise((done) => server.close(done));
  }
});
