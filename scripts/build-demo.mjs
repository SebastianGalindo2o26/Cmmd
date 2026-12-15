import { spawnSync } from 'node:child_process';
import { mkdir, rm, cp } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';
import { assertDemoRuntime } from './demo-runtime.mjs';

assertDemoRuntime();
const root = fileURLToPath(new URL('../', import.meta.url));
const output = resolve(root, 'demo-dist');
if (output !== join(root, 'demo-dist')) throw new Error('Directorio de salida inesperado');
// Borrar exclusivamente el directorio de salida conocido dentro del repositorio.
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
for (const [source, destination] of [['tablet-app', 'tablet'], ['kds-display', 'kds'], ['admin-panel', 'admin'], ['demo', '.']]) {
  const result = spawnSync(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', join(output, destination)], {
    cwd: join(root, source), env: { ...process.env, VITE_DEMO: 'true' }, stdio: 'inherit', windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
// El service worker de producción no debe controlar una presentación.
await rm(join(output, 'tablet/sw.js'), { force: true });
await cp(join(root, 'demo/README.md'), join(output, 'demo-info.txt'));
console.log('Pantallas listas en demo-dist/. La función api/demo.mjs requiere DEMO_DATABASE_URL en Vercel.');
