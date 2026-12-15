import { access, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, join, dirname, posix } from 'node:path';
import { zipDemo } from './demo-zip.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const artifacts = resolve(root, 'artifacts');
const output = join(artifacts, 'ccmm-demo-vercel');
if (dirname(output) !== artifacts || artifacts !== join(root, 'artifacts')) throw new Error('Directorio de paquete inesperado');
await access(join(root, 'demo-dist/index.html'));
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await cp(join(root, 'demo-dist'), join(output, 'public'), { recursive: true });
await rm(join(output, 'public/demo-info.txt'), { force: true });
for (const file of ['api/demo.mjs', 'server/demo-handler.mjs', 'server/demo-repository.mjs', 'server/demo-db-check.mjs', 'shared/demo/store.js', 'scripts/demo-runtime.mjs', 'scripts/check-demo-db.mjs']) {
  await mkdir(dirname(join(output, file)), { recursive: true });
  await cp(join(root, file), join(output, file));
}
await mkdir(join(output, 'scripts'), { recursive: true });
await cp(join(root, 'scripts/verify-vercel-upload.mjs'), join(output, 'scripts/verify-vercel-upload.mjs'));

// Conserva exactamente las versiones e integridades ya fijadas para pg; no
// añade las dependencias de compilación ni los workspaces del restaurante.
const sourceLock = JSON.parse(await readFile(join(root, 'package-lock.json'), 'utf8'));
const manifest = {
  name: 'ccmm-demo-vercel', version: '1.0.0', private: true, type: 'module',
  scripts: { build: 'node scripts/verify-vercel-upload.mjs', 'build:demo': 'node scripts/verify-vercel-upload.mjs', 'check:demo-db': 'node --env-file-if-exists=.env.demo.local scripts/check-demo-db.mjs' },
  engines: { node: '22.x' }, dependencies: { pg: sourceLock.packages['node_modules/pg'].version },
};
const packages = { '': { name: manifest.name, version: manifest.version, dependencies: manifest.dependencies, engines: manifest.engines } };
function resolveDependency(name, parent = '') {
  let base = parent;
  while (true) {
    const key = posix.join(base, 'node_modules', name);
    if (sourceLock.packages[key]) return key;
    if (!base || base === '.') return null;
    base = posix.dirname(base);
    if (base === '.') base = '';
  }
}
function collect(key) {
  if (packages[key]) return;
  const entry = structuredClone(sourceLock.packages[key]);
  delete entry.dev; delete entry.devOptional;
  packages[key] = entry;
  for (const name of Object.keys(entry.dependencies ?? {})) {
    const child = resolveDependency(name, key);
    if (!child) throw new Error(`Dependencia ausente en el lock: ${name}`);
    collect(child);
  }
  for (const name of Object.keys({ ...entry.optionalDependencies, ...entry.peerDependencies })) {
    const child = resolveDependency(name, key);
    if (child) collect(child);
  }
}
collect('node_modules/pg');
const lock = { name: manifest.name, version: manifest.version, lockfileVersion: 3, requires: true, packages };
const config = JSON.parse(await readFile(join(root, 'vercel.json'), 'utf8'));
config.outputDirectory = 'public';
await writeFile(join(output, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
await writeFile(join(output, 'package-lock.json'), JSON.stringify(lock, null, 2) + '\n');
await writeFile(join(output, 'vercel.json'), JSON.stringify(config, null, 2) + '\n');
await writeFile(join(output, 'README.txt'), `DEMO COMPARTIDA PARA VERCEL\n\nSube ESTA carpeta completa o su ZIP. package.json, vercel.json y api deben quedar en la raiz.\n\nPreset: Other\nBuild: npm run build:demo\nOutput: public\nInstall: npm ci\n\nConfigura DEMO_DATABASE_URL con una base PostgreSQL de prueba, sin prefijo VITE_.\nLas pantallas ya estan compiladas. No requiere Vite, esbuild ni Docker en Vercel.\nNo subas solamente public: faltaria la API para compartir datos entre dispositivos.\nNo incluye claves ni configuracion de tu cuenta de Vercel.\n`);
console.log(`Paquete listo: ${output}`);
const archive = join(artifacts, 'ccmm-demo-vercel.zip');
await zipDemo(output, archive);
console.log(`ZIP portable listo: ${archive}`);
console.log('Sube este ZIP o la carpeta completa: package.json y vercel.json deben quedar juntos en la raíz.');
