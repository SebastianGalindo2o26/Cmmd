import { config } from '../config.js';
import { withTransaction } from '../db/connection.js';
import { HttpError, notFound } from '../http.js';

// Serializa las operaciones que involucran varias órdenes/mesas y la caja.
export async function lockOperations(client) {
  await client.query('SELECT pg_advisory_xact_lock(9032027)');
}

export async function audit(client, req, accion, entidad, id, motivo, detalle = {}) {
  await client.query(
    `INSERT INTO auditoria (usuario_id, usuario_nombre, accion, entidad, entidad_id, motivo, detalle)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)`,
    [req.user?.sub ?? null, req.user?.usuario ?? 'desarrollo sin autenticacion', accion,
      entidad, String(id), motivo, JSON.stringify(detalle)],
  );
}

export function auditedTransaction(req, callback) {
  return withTransaction(async (client) => {
    const result = await callback(client);
    await audit(client, req, `${req.method} ${req.baseUrl}`, 'catalogo_usuario', result?.id ?? req.params.id ?? 'nuevo',
      'Administración de catálogo o usuarios', { nombre: result?.nombre, activo: result?.activo, precio: result?.precio });
    return result;
  });
}

export async function lockOrder(client, id) {
  const { rows } = await client.query('SELECT * FROM ordenes WHERE id = $1 FOR UPDATE', [id]);
  if (!rows[0]) throw notFound('Orden');
  return rows[0];
}

export function assertOpen(order) {
  if (order.estado !== 'abierta') throw new HttpError(409, 'La cuenta debe estar abierta');
}

export async function recalculateOrder(client, id) {
  const { rows } = await client.query(
    `UPDATE ordenes SET total = (SELECT COALESCE(SUM(cantidad * precio_unitario),0)
     FROM items_orden WHERE orden_id = $1 AND anulado_at IS NULL) WHERE id = $1 RETURNING total`, [id],
  );
  return rows[0].total;
}

export async function kitchenNotice(client, order, titulo, motivo, items = []) {
  if (!config.kitchenPrinterHost) return;
  const mesa = await client.query('SELECT numero FROM mesas WHERE id=$1', [order.mesa_id]);
  await client.query(
    'INSERT INTO kitchen_print_jobs (orden_id,ticket) VALUES ($1,$2::jsonb)',
    [order.id, JSON.stringify({ orden_id: order.id, mesa_numero: mesa.rows[0].numero,
      titulo, motivo, enviado_at: new Date().toISOString(), items })],
  );
}

export function notifyOperation(req, ordenIds) {
  for (const room of ['tablet', 'kds', 'admin']) {
    req.app.get('io')?.to(room).emit('operacion_actualizada', { orden_ids: ordenIds });
  }
}
