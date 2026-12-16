import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';

process.env.DATABASE_URL ??= 'postgres://unused:unused@localhost:5432/unused';
process.env.AUTH_REQUIRED = 'true';
const { app } = await import('../src/app.js');
const { pool } = await import('../src/db/connection.js');
const { hashPassword, verifyPassword } = await import('../src/auth.js');
const { createAdministrator, resetAdministratorPassword } = await import('../src/services/admin-accounts.js');

test('administrador local: creación, login, recuperación y protección de cuentas existentes', async (t) => {
  let state = { users: [
    { id: 1, nombre: 'Mesero', usuario: 'mesero', rol: 'mesero', activo: true, password_hash: await hashPassword('clave-original-mesero') },
    { id: 2, nombre: 'Inactivo', usuario: 'inactivo', rol: 'admin', activo: false, password_hash: await hashPassword('clave-original-inactiva') },
  ], audits: [] };
  let before;
  let failAudit = false;
  let releases = 0;
  const statements = [];
  const rows = (value = []) => ({ rows: structuredClone(value), rowCount: value.length });
  async function query(sql, values = []) {
    statements.push(sql);
    if (sql === 'BEGIN') { before = structuredClone(state); return rows(); }
    if (sql === 'ROLLBACK') { state = before; return rows(); }
    if (sql === 'COMMIT') return rows();
    if (sql.includes('INSERT INTO usuarios')) {
      assert.match(sql, /ON CONFLICT \(usuario\) DO NOTHING/);
      if (state.users.some((user) => user.usuario === values[1])) return rows();
      const user = { id: state.users.length + 1, nombre: values[0], usuario: values[1], password_hash: values[2], rol: 'admin', activo: true };
      state.users.push(user);
      const { password_hash, ...safe } = user;
      return rows([safe]);
    }
    if (sql.includes('UPDATE usuarios SET password_hash')) {
      assert.match(sql, /rol = 'admin' AND activo = true/);
      const user = state.users.find((value) => value.usuario === values[1] && value.rol === 'admin' && value.activo);
      if (!user) return rows();
      user.password_hash = values[0];
      const { password_hash, ...safe } = user;
      return rows([safe]);
    }
    if (sql.includes('INSERT INTO auditoria')) {
      if (failAudit) throw new Error('Fallo de auditoría controlado');
      state.audits.push(structuredClone(values));
      return rows();
    }
    if (sql.includes('FROM usuarios WHERE usuario = $1')) return rows(state.users.filter((user) => user.usuario === values[0]));
    throw new Error(`SQL no previsto: ${sql}`);
  }
  t.mock.method(pool, 'connect', async () => ({ query, release() { releases += 1; } }));
  t.mock.method(pool, 'query', query);
  const server = createServer(app);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  async function login(password) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ usuario: 'sebastian', password }),
    });
    return { status: response.status, body: await response.json() };
  }
  const credentials = { nombre: 'Sebastián', usuario: 'sebastian', password: 'primera-clave-personal' };
  try {
    await t.test('rechaza credenciales inválidas antes de escribir en la base', async () => {
      for (const data of [{ ...credentials, password: 'corta' }, { ...credentials, usuario: 'no valido' }, { ...credentials, nombre: '' }]) {
        await assert.rejects(createAdministrator(data));
      }
      assert.equal(statements.length, 0);
    });
    await t.test('crea un admin personal y permite entrar con el login real', async () => {
      const user = await createAdministrator(credentials);
      assert.equal(user.rol, 'admin');
      assert.equal(user.activo, true);
      assert.equal('password_hash' in user, false);
      assert.equal(await verifyPassword(credentials.password, state.users.at(-1).password_hash), true);
      assert.equal((await login('incorrecta')).status, 401);
      const result = await login(credentials.password);
      assert.equal(result.status, 200);
      assert.equal(result.body.usuario.rol, 'admin');
      assert.equal('password_hash' in result.body.usuario, false);
      assert.equal(state.audits.length, 1);
      assert.equal(state.audits[0][2], 'admin.creado_local');
      assert.equal(JSON.stringify(state.audits).includes(credentials.password), false);
      assert.equal(JSON.stringify(state.audits).includes('scrypt$'), false);
    });
    await t.test('repetir la creación no sobrescribe credenciales ni duplica auditoría', async () => {
      const previous = structuredClone(state);
      await assert.rejects(createAdministrator({ ...credentials, password: 'otra-clave-personal' }), /ya existe/);
      assert.deepEqual(state, previous);
    });
    await t.test('recuperación cambia solo la contraseña del administrador indicado', async () => {
      const otherUsers = structuredClone(state.users.slice(0, 2));
      const result = await resetAdministratorPassword({ usuario: 'sebastian', password: 'nueva-clave-personal' });
      assert.equal(result.rol, 'admin');
      assert.equal((await login(credentials.password)).status, 401);
      assert.equal((await login('nueva-clave-personal')).status, 200);
      assert.deepEqual(state.users.slice(0, 2), otherUsers);
      assert.equal(state.audits.at(-1)[2], 'admin.password_restablecida_local');
    });
    await t.test('recuperación no convierte meseros en admins ni reactiva cuentas', async () => {
      const previous = structuredClone(state);
      for (const usuario of ['mesero', 'inactivo', 'no-existe']) {
        await assert.rejects(resetAdministratorPassword({ usuario, password: 'otra-clave-personal' }), /administrador activo/);
      }
      await assert.rejects(createAdministrator({ ...credentials, usuario: 'mesero' }), /ya existe/);
      assert.deepEqual(state, previous);
    });
    await t.test('un fallo de auditoría revierte tanto creación como cambio de contraseña', async () => {
      const previous = structuredClone(state);
      failAudit = true;
      await assert.rejects(createAdministrator({ ...credentials, usuario: 'soporte' }), /auditoría/);
      assert.deepEqual(state, previous);
      await assert.rejects(resetAdministratorPassword({ usuario: 'sebastian', password: 'clave-que-no-se-guarda' }), /auditoría/);
      assert.deepEqual(state, previous);
      failAudit = false;
      assert.equal(releases, statements.filter((sql) => sql === 'BEGIN').length);
    });
  } finally {
    server.close();
    server.closeAllConnections();
    await once(server, 'close');
  }
});
