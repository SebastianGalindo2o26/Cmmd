import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { seedDemo } from '../shared/demo/store.js';

export const initialDemo = () => ({ revision: 1, generation: randomUUID(), state: seedDemo() });

export function createPostgresDemoRepository({ connectionString, pool: suppliedPool, sessionId = 'restaurant-demo-v1' } = {}) {
  if (!suppliedPool && !connectionString) {
    throw Object.assign(new Error('Falta conectar la base de datos de prueba. Configura DEMO_DATABASE_URL en Vercel y vuelve a desplegar.'), { status: 503, code: 'demo_database_missing' });
  }
  const pool = suppliedPool ?? new Pool({ connectionString, max: 2, connectionTimeoutMillis: 10000, idleTimeoutMillis: 10000, allowExitOnIdle: true });
  let ready;
  async function initialize() {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Serializa el DDL entre dos arranques simultáneos de Vercel.
      await client.query('SELECT pg_advisory_xact_lock(81730241)');
      await client.query('CREATE TABLE IF NOT EXISTS ccmm_demo_sessions (id TEXT PRIMARY KEY, payload JSONB NOT NULL)');
      await client.query('INSERT INTO ccmm_demo_sessions (id,payload) VALUES ($1,$2::jsonb) ON CONFLICT (id) DO NOTHING', [sessionId, JSON.stringify(initialDemo())]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally { client.release(); }
  }
  async function ensureReady() {
    ready ??= initialize().catch((error) => { ready = null; throw error; });
    await ready;
  }
  return {
    async readMetadata() {
      await ensureReady();
      const { rows } = await pool.query(
        "SELECT payload->>'revision' AS revision, payload->>'generation' AS generation FROM ccmm_demo_sessions WHERE id=$1", [sessionId],
      );
      if (!rows[0]) { ready = null; throw new Error('La sesión demo no está inicializada'); }
      return { revision: Number(rows[0].revision), generation: rows[0].generation };
    },
    async transaction(callback) {
      await ensureReady();
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const { rows } = await client.query('SELECT payload FROM ccmm_demo_sessions WHERE id=$1 FOR UPDATE', [sessionId]);
        const envelope = rows[0].payload;
        const { result, changed } = await callback(envelope);
        if (changed) await client.query('UPDATE ccmm_demo_sessions SET payload=$2::jsonb WHERE id=$1', [sessionId, JSON.stringify(envelope)]);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally { client.release(); }
    },
    close: () => pool.end(),
  };
}

// Exclusivamente para preview local y pruebas. Vercel nunca usa este repositorio.
export function createMemoryDemoRepository() {
  let envelope = initialDemo();
  let tail = Promise.resolve();
  return {
    async readMetadata() { await tail; return { revision: envelope.revision, generation: envelope.generation }; },
    transaction(callback) {
      const execute = tail.then(async () => {
        const copy = structuredClone(envelope);
        const { result, changed } = await callback(copy);
        if (changed) envelope = copy;
        return structuredClone(result);
      });
      tail = execute.catch(() => {});
      return execute;
    },
    snapshot: () => structuredClone(envelope),
  };
}
