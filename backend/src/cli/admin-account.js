import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

const mode = process.argv[2];
const help = `Crear administrador: npm run admin:create
Recuperar contraseña: npm run admin:reset
Con Docker: docker compose --env-file .env -f infra/docker-compose.yml exec backend npm run admin:create
Ejecuta el comando en una terminal interactiva. No pases contraseñas como argumentos.`;

async function readCredentials() {
  let hidden = false;
  const output = new Writable({
    write(chunk, encoding, done) {
      if (!hidden) process.stdout.write(chunk, encoding);
      done();
    },
  });
  output.isTTY = true;
  Object.defineProperty(output, 'columns', { get: () => process.stdout.columns ?? 80 });
  const terminal = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  const controller = new AbortController();
  const cancel = () => controller.abort();
  terminal.on('SIGINT', cancel);
  terminal.on('close', cancel);
  async function ask(label, secret = false) {
    hidden = secret;
    if (secret) process.stdout.write(label);
    try {
      return await terminal.question(secret ? '' : label, { signal: controller.signal });
    } finally {
      hidden = false;
      if (secret) process.stdout.write('\n');
    }
  }
  try {
    console.log(mode === 'create' ? 'Crear una cuenta personal de administrador.' : 'Recuperar la contraseña de un administrador activo.');
    const nombre = mode === 'create' ? await ask('Nombre: ') : undefined;
    const usuario = await ask('Usuario: ');
    const password = await ask('Contraseña nueva (mínimo 12 caracteres; no se muestra): ', true);
    const confirmation = await ask('Repite la contraseña: ', true);
    if (password !== confirmation) throw new Error('Las contraseñas no coinciden. No se cambió ninguna cuenta.');
    return { ...(mode === 'create' ? { nombre } : {}), usuario, password };
  } finally {
    terminal.close();
    output.destroy();
  }
}

async function main() {
  if (process.argv.includes('--help')) {
    console.log(help);
    return;
  }
  if (!['create', 'reset'].includes(mode) || process.argv.length !== 3) throw new Error(help);
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error(help);
  const credentials = await readCredentials();
  const { pool } = await import('../db/connection.js');
  try {
    const { createAdministrator, resetAdministratorPassword } = await import('../services/admin-accounts.js');
    const user = await (mode === 'create' ? createAdministrator(credentials) : resetAdministratorPassword(credentials));
    console.log(mode === 'create'
      ? `Administrador @${user.usuario} creado. Ya puedes entrar en /admin/ con tu contraseña.`
      : `Contraseña de @${user.usuario} actualizada. Ya puedes volver a iniciar sesión.`);
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error.name === 'AbortError' ? 'Operación cancelada. No se cambió ninguna cuenta.' : error.code
    ? 'No se pudo guardar la cuenta. Comprueba la conexión y ejecuta primero las migraciones.'
    : error.message);
  process.exitCode = 1;
});
