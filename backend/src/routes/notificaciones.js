import { Router } from 'express';
import { pool, withTransaction } from '../db/connection.js';
import { notFound, parseId } from '../http.js';
import { operatorId } from '../services/operator.js';

export const notificacionesRouter = Router();

notificacionesRouter.get('/', async (req, res) => {
  const userId = operatorId(req, req.query.usuario_id);
  const { rows } = await pool.query(
    `SELECT n.id, n.usuario_id, o.id AS orden_id, n.item_id, n.creado_at, n.leida_at,
            o.mesa_id, m.numero AS mesa_numero, p.nombre AS producto_nombre, i.cantidad,
            (COUNT(*) FILTER (WHERE n.leida_at IS NULL) OVER ())::integer AS no_leidas
     FROM notificaciones_cocina n
     JOIN items_orden i ON i.id = n.item_id
     JOIN ordenes o ON o.id = i.orden_id
     JOIN mesas m ON m.id = o.mesa_id
     JOIN productos p ON p.id = i.producto_id
     WHERE n.usuario_id = $1 AND o.estado = 'abierta'
       AND i.estado = 'listo' AND i.anulado_at IS NULL
     ORDER BY (n.leida_at IS NULL) DESC, n.creado_at DESC, n.id DESC
     LIMIT 100`, [userId],
  );
  res.set('Cache-Control', 'no-store');
  res.json({ no_leidas: rows[0]?.no_leidas ?? 0, notificaciones: rows.map(({ no_leidas, ...notification }) => notification) });
});

notificacionesRouter.patch('/:id/leida', async (req, res) => {
  const id = parseId(req.params.id);
  const userId = operatorId(req, req.query.usuario_id);
  const notification = await withTransaction(async (client) => {
    const { rows } = await client.query(
      `UPDATE notificaciones_cocina SET leida_at = COALESCE(leida_at, now())
       WHERE id = $1 AND usuario_id = $2 RETURNING id, usuario_id, leida_at`, [id, userId],
    );
    if (!rows[0]) throw notFound('Notificación');
    return rows[0];
  });
  req.app.get('io')?.to(`usuario:${userId}`).emit('notificacion_leida', notification);
  res.json(notification);
});
