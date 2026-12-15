import { assertDemoRuntime } from './demo-runtime.mjs';
import { checkDemoDatabase } from '../server/demo-db-check.mjs';

try {
  assertDemoRuntime();
  const result = await checkDemoDatabase({ connectionString: process.env.DEMO_DATABASE_URL });
  console.log('Conexión PostgreSQL de la demo verificada.');
  console.log(result.tableExists ? 'La tabla demo está disponible.' : 'La tabla demo se creará en el primer acceso a la API.');
} catch (error) { console.error(error.message); process.exitCode = 1; }
