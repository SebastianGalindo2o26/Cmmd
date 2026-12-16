import { z } from 'zod';
import { hashPassword } from '../auth.js';
import { withTransaction } from '../db/connection.js';

const username = z.string().trim().min(1, 'Indica un usuario.').max(80)
  .regex(/^[a-zA-Z0-9._-]+$/, 'Usa letras, números, punto, guion o guion bajo en el usuario.');
const password = z.string().min(12, 'La contraseña debe tener al menos 12 caracteres.').max(128);
const createSchema = z.object({
  nombre: z.string().trim().min(1, 'Indica tu nombre.').max(160),
  usuario: username,
  password,
}).strict();
const resetSchema = z.object({ usuario: username, password }).strict();

function validate(schema, values) {
  const result = schema.safeParse(values);
  if (!result.success) throw new Error(result.error.issues[0].message);
  return result.data;
}

async function recordChange(client, user, action) {
  await client.query(
    `INSERT INTO auditoria (usuario_id, usuario_nombre, accion, entidad, entidad_id, motivo, detalle)
     VALUES ($1, $2, $3, 'usuario', $4, 'Gestión desde la consola local del servidor', $5::jsonb)`,
    [user.id, user.usuario, action, String(user.id), JSON.stringify({ origen: 'consola_local' })],
  );
}

// Solo se invoca desde la consola del servidor; no se expone una ruta HTTP.
export async function createAdministrator(values) {
  const data = validate(createSchema, values);
  const passwordHash = await hashPassword(data.password);
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO usuarios (nombre, usuario, password_hash, rol, activo)
       VALUES ($1, $2, $3, 'admin', true)
       ON CONFLICT (usuario) DO NOTHING
       RETURNING id, nombre, usuario, rol, activo`,
      [data.nombre, data.usuario, passwordHash],
    );
    if (!rows[0]) throw new Error('Ese usuario ya existe. No se modificó su cuenta.');
    await recordChange(client, rows[0], 'admin.creado_local');
    return rows[0];
  });
}

export async function resetAdministratorPassword(values) {
  const data = validate(resetSchema, values);
  const passwordHash = await hashPassword(data.password);
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `UPDATE usuarios SET password_hash = $1
       WHERE usuario = $2 AND rol = 'admin' AND activo = true
       RETURNING id, nombre, usuario, rol, activo`,
      [passwordHash, data.usuario],
    );
    if (!rows[0]) throw new Error('No existe un administrador activo con ese usuario. No se cambió ninguna cuenta.');
    await recordChange(client, rows[0], 'admin.password_restablecida_local');
    return rows[0];
  });
}
