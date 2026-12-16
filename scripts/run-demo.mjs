import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertDemoRuntime } from './demo-runtime.mjs';

const action = process.argv[2];
if (!['build', 'package'].includes(action)) {
  console.error('Usa npm run build:demo o npm run package:demo.');
  process.exit(1);
}
const root = fileURLToPath(new URL('../', import.meta.url));
let runtime = process.execPath;
try { assertDemoRuntime(); }
catch {
  const npmCli = process.env.npm_execpath;
  if (!npmCli || !existsSync(npmCli)) {
    console.error('Ejecuta npm run package:demo o actualiza Node a 22.12.0 o superior.');
    process.exit(1);
  }
  console.log(`Node ${process.versions.node} es anterior al requerido. Preparando Node 22 compatible en la caché de npm; requiere Internet la primera vez y no cambia tu Node global.`);
  const prepared = spawnSync(process.execPath, [npmCli, 'exec', '--yes', '--package=node@22', '--', 'node', '-p', 'process.execPath'], {
    cwd: root, windowsHide: true, encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'],
  });
  if (prepared.error || prepared.status !== 0) {
    console.error('No se pudo preparar Node 22. Revisa Internet o instala Node 22 actualizado y vuelve a ejecutar el comando.');
    process.exit(1);
  }
  runtime = prepared.stdout.trim().split(/\r?\n/).at(-1);
  if (!isAbsolute(runtime) || !existsSync(runtime)) {
    console.error('No se encontró el ejecutable de Node compatible. Actualiza Node y vuelve a intentar.');
    process.exit(1);
  }
}
for (const script of action === 'package' ? ['build-demo.mjs', 'package-demo.mjs'] : ['build-demo.mjs']) {
  const result = spawnSync(runtime, [resolve(root, 'scripts', script)], { cwd: root, stdio: 'inherit', windowsHide: true });
  if (result.error) { console.error(`No se pudo ejecutar ${script}: ${result.error.message}`); process.exit(1); }
  if (result.status !== 0) process.exit(result.status ?? 1);
}
