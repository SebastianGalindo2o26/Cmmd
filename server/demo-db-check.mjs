import { Pool } from 'pg';

// Comprueba conectividad sin crear tablas, escribir datos ni reiniciar la demo.
export async function checkDemoDatabase({ connectionString, pool: suppliedPool } = {}) {
  if (!suppliedPool && !connectionString) throw new Error('Falta DEMO_DATABASE_URL. Configúrala en Vercel o en .env.demo.local para comprobar la conexión.');
  const pool = suppliedPool ?? new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10000, query_timeout: 10000, allowExitOnIdle: true });
  try {
    const { rows } = await pool.query("SELECT to_regclass('public.ccmm_demo_sessions') IS NOT NULL AS demo_table");
    return { connected: true, tableExists: rows[0].demo_table };
  } catch {
    throw new Error('No se pudo verificar PostgreSQL. Revisa DEMO_DATABASE_URL, acceso de red y SSL; no se modificaron datos.');
  } finally { if (!suppliedPool) await pool.end().catch(() => {}); }
}
