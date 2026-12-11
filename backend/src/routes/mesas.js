import { Router } from 'express';
import { z } from 'zod';
import { requireRoleIfEnabled } from '../auth.js';
import { pool, withTransaction } from '../db/connection.js';
import { HttpError, notFound, parseId, validate } from '../http.js';
import { createOrder } from '../services/orders.js';
import { lockOperations } from '../services/operations.js';

export const mesasRouter = Router();

const mesaSchema = z.object({
  numero: z.number().int().positive().max(2_147_483_647),
}).strict();

mesasRouter.get('/', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT m.id, m.numero, m.estado, o.id AS orden_abierta_id
     FROM mesas m
     LEFT JOIN ordenes o ON o.mesa_id = m.id AND o.estado = 'abierta'
     WHERE m.activo = true
     ORDER BY m.numero`,
  );
  res.json(rows);
});

mesasRouter.post('/', requireRoleIfEnabled('admin'), async (req, res) => {
  const data = validate(mesaSchema, req.body);
  const row = await withTransaction(async (client) => {
    await lockOperations(client);
    const result = await client.query(
      `INSERT INTO mesas (numero) VALUES ($1)
       ON CONFLICT (numero) DO UPDATE SET activo = true
       WHERE mesas.activo = false
       RETURNING id, numero, estado`,
      [data.numero],
    );
    if (!result.rows[0]) throw new HttpError(409, 'Ya existe una mesa con ese número');
    return result.rows[0];
  });
  req.app.get('io')?.to('tablet').emit('mesa_actualizada', { mesa_id: row.id });
  res.status(201).json(row);
});

const abrirMesaSchema = z.object({
  usuario_id: z.number().int().positive(),
}).strict();

mesasRouter.post('/:id/abrir', async (req, res) => {
  const mesaId = parseId(req.params.id, 'mesa_id');
  const data = validate(abrirMesaSchema, req.body);
  const usuarioId = req.user?.rol === 'mesero' ? Number(req.user.sub) : data.usuario_id;
  const order = await createOrder({ mesaId, usuarioId });
  req.app.get('io')?.to('tablet').emit('mesa_actualizada', {
    mesa_id: mesaId,
    estado: 'ocupada',
    orden_abierta_id: order.id,
  });
  res.status(201).json(order);
});

mesasRouter.put('/:id', requireRoleIfEnabled('admin'), async (req, res) => {
  const id = parseId(req.params.id);
  const data = validate(mesaSchema, req.body);
  const row = await withTransaction(async (client) => {
    const result = await client.query(
      `UPDATE mesas SET numero = $1 WHERE id = $2 AND activo = true
       RETURNING id, numero, estado`,
      [data.numero, id],
    );
    if (result.rowCount === 0) throw notFound('Mesa');
    return result.rows[0];
  });
  req.app.get('io')?.to('tablet').emit('mesa_actualizada', { mesa_id: row.id });
  res.json(row);
});

mesasRouter.delete('/:id', requireRoleIfEnabled('admin'), async (req, res) => {
  const id = parseId(req.params.id);
  await withTransaction(async (client) => {
    await lockOperations(client);
    const mesa = await client.query('SELECT estado, activo FROM mesas WHERE id = $1 FOR UPDATE', [id]);
    if (!mesa.rows[0]) throw notFound('Mesa');
    if (mesa.rows[0].estado === 'ocupada') {
      throw new HttpError(409, 'No se puede eliminar una mesa ocupada');
    }
    const open = await client.query("SELECT id FROM ordenes WHERE mesa_id = $1 AND estado = 'abierta' LIMIT 1", [id]);
    if (open.rowCount) throw new HttpError(409, 'No se puede eliminar una mesa con cuenta abierta');
    await client.query('UPDATE mesas SET activo = false WHERE id = $1', [id]);
  });
  req.app.get('io')?.to('tablet').emit('mesa_actualizada', { mesa_id: id });
  res.status(204).end();
});
