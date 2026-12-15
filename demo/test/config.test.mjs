import test from 'node:test';
import assert from 'node:assert/strict';
import { assertDemoRuntime } from '../../scripts/demo-runtime.mjs';
import { checkDemoDatabase } from '../../server/demo-db-check.mjs';

test('Node 22.5.1 falla con mensaje claro; 22.12 y versiones más nuevas compilan', () => {
  assert.throws(() => assertDemoRuntime('22.5.1'), /22.12.0/);
  assert.throws(() => assertDemoRuntime('20.19.0'), /22.12.0/);
  assert.doesNotThrow(() => assertDemoRuntime('22.12.0'));
  assert.doesNotThrow(() => assertDemoRuntime('24.14.0'));
});

test('comprobar Neon requiere configuración y solo consulta, sin filtrar secretos', async () => {
  await assert.rejects(checkDemoDatabase(), /DEMO_DATABASE_URL/);
  const queries = [];
  const pool = { async query(sql) { queries.push(sql); return { rows: [{ demo_table: true }] }; } };
  assert.deepEqual(await checkDemoDatabase({ pool }), { connected: true, tableExists: true });
  assert.ok(queries.every((sql) => sql.startsWith('SELECT')));
  const failing = { async query() { throw new Error('postgres://private-user:secret-password@host'); } };
  await assert.rejects(checkDemoDatabase({ pool: failing }), (error) => !error.message.includes('secret-password') && error.message.includes('No se pudo verificar'));
});
