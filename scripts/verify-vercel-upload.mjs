import { readFile, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, relative, isAbsolute } from 'node:path';
import { assertDemoRuntime } from './demo-runtime.mjs';

assertDemoRuntime();
const root = fileURLToPath(new URL('../', import.meta.url));
const manifest = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
const config = JSON.parse(await readFile(resolve(root, 'vercel.json'), 'utf8'));
if (!manifest.scripts?.['build:demo'] || manifest.workspaces) throw new Error('Usa la raíz del paquete de subida, donde están package.json y vercel.json.');
if (config.outputDirectory !== 'public') throw new Error('La salida de este paquete debe ser public.');
for (const path of ['package-lock.json', 'api/demo.mjs', 'server/demo-handler.mjs', 'server/demo-repository.mjs', 'shared/demo/store.js']) await access(resolve(root, path));
const publicRoot = resolve(root, 'public');
for (const page of ['index.html', 'tablet/index.html', 'kds/index.html', 'admin/index.html']) {
  const html = await readFile(resolve(publicRoot, page), 'utf8');
  for (const match of html.matchAll(/(?:src|href)="(\/(?:assets|tablet\/assets|kds\/assets|admin\/assets)\/[^"?#]+)"/g)) {
    const target = resolve(publicRoot, `.${match[1]}`);
    const child = relative(publicRoot, target);
    if (child.startsWith('..') || isAbsolute(child)) throw new Error('Ruta de recurso fuera de public.');
    await access(target);
  }
}
const { default: handler } = await import(new URL('../api/demo.mjs', import.meta.url));
if (typeof handler !== 'function') throw new Error('No se encontró la función API de demo.');
console.log('Paquete verificado: frontend compilado, recursos y API completos.');
console.log('Vercel: preset Other, raíz de esta carpeta, salida public. Configura DEMO_DATABASE_URL en el servidor.');
