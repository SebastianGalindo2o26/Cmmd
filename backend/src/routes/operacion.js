import { Router } from 'express';
import { z } from 'zod';
import { requireRoleIfEnabled } from '../auth.js';
import { config } from '../config.js';
import { pool, withTransaction } from '../db/connection.js';
import { HttpError, notFound, parseId, validate } from '../http.js';
import { assertOpen, audit, kitchenNotice, lockOperations, lockOrder, notifyOperation, recalculateOrder } from '../services/operations.js';

export const operacionRouter = Router();
const admin = requireRoleIfEnabled('admin');
const caja = requireRoleIfEnabled('cajero', 'admin');
const reason = z.string().trim().min(3).max(500);
const reasonSchema = z.object({ motivo: reason }).strict();
const money = z.union([z.string(), z.number()]).transform(String)
  .refine((value) => /^(0|[1-9]\d{0,7})(\.\d{1,2})?$/.test(value), 'Importe invalido');

async function mutate(req, res, action) {
  const data = validate(reasonSchema, req.body);
  const id = parseId(req.params.id);
  const result = await withTransaction(async (client) => {
    await lockOperations(client);
    return action(client, id, data.motivo);
  });
  notifyOperation(req, [id]);
  res.json(result);
}

operacionRouter.get('/ordenes', caja, async (req, res) => {
  const { rows } = await pool.query(
    `SELECT o.*, m.numero AS mesa_numero, u.nombre AS usuario_nombre,
     COALESCE((SELECT SUM(monto) FROM pagos WHERE orden_id=o.id AND anulado_at IS NULL),0) AS total_pagado
     FROM ordenes o JOIN mesas m ON m.id=o.mesa_id JOIN usuarios u ON u.id=o.usuario_id
     ORDER BY (o.estado='abierta') DESC, o.id DESC LIMIT 100`,
  );
  res.json(rows);
});

operacionRouter.post('/ordenes/:id/items/:itemId/anular', admin, async (req, res) => {
  await mutate(req, res, async (client, id, motivo) => {
    const order = await lockOrder(client, id);
    assertOpen(order);
    const itemId = parseId(req.params.itemId);
    const result = await client.query(
      `UPDATE items_orden SET anulado_at=now(),anulacion_motivo=$3,anulado_por=$4
       WHERE id=$1 AND orden_id=$2 AND anulado_at IS NULL RETURNING *`,
      [itemId, id, motivo, req.user?.sub ?? null],
    );
    if (!result.rows[0]) throw new HttpError(409, 'La linea no existe en esta cuenta o ya fue anulada');
    const total = await recalculateOrder(client, id);
    const paid = await client.query(
      `SELECT COALESCE(SUM(monto),0) > 0 AND COALESCE(SUM(monto),0) >= $2::numeric AS excede
       FROM pagos WHERE orden_id=$1 AND anulado_at IS NULL`, [id, total],
    );
    if (paid.rows[0].excede) throw new HttpError(409, 'Primero corrige los pagos: la anulacion dejaria saldo cero o negativo');
    const item = result.rows[0];
    if (item.enviado_cocina_at) {
      const product = await client.query('SELECT nombre FROM productos WHERE id=$1', [item.producto_id]);
      await kitchenNotice(client, order, 'ANULACION - NO PREPARAR', motivo,
        [{ cantidad: item.cantidad, producto_nombre: product.rows[0].nombre }]);
    }
    await audit(client, req, 'anular_item', 'orden', id, motivo, { item_id: itemId, total });
    return { orden_id: id, total, item_id: itemId };
  });
});

operacionRouter.post('/ordenes/:id/cancelar', admin, async (req, res) => {
  await mutate(req, res, async (client, id, motivo) => {
    const order = await lockOrder(client, id);
    assertOpen(order);
    const paid = await client.query('SELECT 1 FROM pagos WHERE orden_id=$1 AND anulado_at IS NULL LIMIT 1', [id]);
    if (paid.rowCount) throw new HttpError(409, 'Anula primero los pagos vigentes');
    const items = await client.query(
      `SELECT i.cantidad,p.nombre AS producto_nombre FROM items_orden i JOIN productos p ON p.id=i.producto_id
       WHERE i.orden_id=$1 AND i.anulado_at IS NULL AND i.enviado_cocina_at IS NOT NULL`, [id],
    );
    await client.query(
      `UPDATE items_orden SET anulado_at=now(),anulacion_motivo=$2,anulado_por=$3
       WHERE orden_id=$1 AND anulado_at IS NULL`, [id, motivo, req.user?.sub ?? null],
    );
    await client.query("UPDATE ordenes SET estado='cancelada',total=0,fecha_cierre=now() WHERE id=$1", [id]);
    await client.query("UPDATE mesas SET estado='libre' WHERE id=$1", [order.mesa_id]);
    if (items.rowCount) await kitchenNotice(client, order, 'CUENTA CANCELADA - NO PREPARAR', motivo, items.rows);
    await audit(client, req, 'cancelar_orden', 'orden', id, motivo, { total_anterior: order.total });
    return { orden_id: id, estado: 'cancelada' };
  });
});

operacionRouter.post('/ordenes/:id/pagos/:pagoId/anular', admin, async (req, res) => {
  await mutate(req, res, async (client, id, motivo) => {
    const order = await lockOrder(client, id);
    if (!['abierta', 'pagada'].includes(order.estado)) throw new HttpError(409, 'No se puede corregir esta cuenta');
    const paymentId = parseId(req.params.pagoId);
    const payment = await client.query('SELECT * FROM pagos WHERE id=$1 AND orden_id=$2 FOR UPDATE', [paymentId, id]);
    const row = payment.rows[0];
    if (!row) throw notFound('Pago');
    if (row.anulado_at) throw new HttpError(409, 'El pago ya fue anulado');
    if (row.turno_id) {
      const shift = await client.query('SELECT cerrado_at FROM caja_turnos WHERE id=$1 FOR UPDATE', [row.turno_id]);
      if (shift.rows[0].cerrado_at) throw new HttpError(409, 'El pago pertenece a un turno cerrado');
    }
    if (order.estado === 'pagada') {
      const table = await client.query('SELECT estado, activo FROM mesas WHERE id=$1 FOR UPDATE', [order.mesa_id]);
      if (table.rows[0].activo === false) throw new HttpError(409, 'Reactiva la mesa antes de reabrir esta cuenta');
      if (table.rows[0].estado !== 'libre') throw new HttpError(409, 'La mesa esta ocupada por otra cuenta; no se puede reabrir');
      await client.query("UPDATE mesas SET estado='ocupada' WHERE id=$1", [order.mesa_id]);
      await client.query("UPDATE ordenes SET estado='abierta',fecha_cierre=NULL WHERE id=$1", [id]);
    }
    await client.query('UPDATE pagos SET anulado_at=now(),anulacion_motivo=$2,anulado_por=$3 WHERE id=$1',
      [paymentId, motivo, req.user?.sub ?? null]);
    await audit(client, req, 'anular_pago', 'orden', id, motivo, { pago_id: paymentId, monto: row.monto, metodo: row.metodo, reabierta: order.estado === 'pagada' });
    return { orden_id: id, pago_id: paymentId, estado: 'abierta' };
  });
});

operacionRouter.post('/ordenes/:id/mover', caja, async (req, res) => {
  const { mesa_id: mesaId, motivo } = validate(z.object({ mesa_id: z.number().int().positive(), motivo: reason }).strict(), req.body);
  const id = parseId(req.params.id);
  await withTransaction(async (client) => {
    await lockOperations(client);
    const order = await lockOrder(client, id);
    assertOpen(order);
    if (order.mesa_id === mesaId) throw new HttpError(409, 'La cuenta ya esta en esa mesa');
    const table = await client.query('SELECT * FROM mesas WHERE id=$1 AND activo = true FOR UPDATE', [mesaId]);
    if (!table.rows[0]) throw notFound('Mesa');
    if (table.rows[0].estado !== 'libre') throw new HttpError(409, 'La mesa destino esta ocupada');
    await kitchenNotice(client, order, 'CAMBIO DE MESA', `${motivo}. Nueva mesa: ${table.rows[0].numero}`);
    await client.query('UPDATE ordenes SET mesa_id=$2 WHERE id=$1', [id, mesaId]);
    await client.query("UPDATE mesas SET estado='libre' WHERE id=$1", [order.mesa_id]);
    await client.query("UPDATE mesas SET estado='ocupada' WHERE id=$1", [mesaId]);
    await audit(client, req, 'mover_mesa', 'orden', id, motivo, { origen: order.mesa_id, destino: mesaId });
  });
  notifyOperation(req, [id]);
  res.json({ orden_id: id, mesa_id: mesaId });
});

operacionRouter.post('/ordenes/:id/unir', caja, async (req, res) => {
  const { destino_id: destinationId, motivo } = validate(z.object({ destino_id: z.number().int().positive(), motivo: reason }).strict(), req.body);
  const id = parseId(req.params.id);
  if (id === destinationId) throw new HttpError(409, 'Selecciona otra cuenta');
  await withTransaction(async (client) => {
    await lockOperations(client);
    const source = await lockOrder(client, id);
    const destination = await lockOrder(client, destinationId);
    assertOpen(source); assertOpen(destination);
    const payments = await client.query('SELECT 1 FROM pagos WHERE orden_id=ANY($1::int[]) LIMIT 1', [[id, destinationId]]);
    if (payments.rowCount) throw new HttpError(409, 'Solo se unen cuentas sin historial de pagos');
    await client.query('UPDATE items_orden SET orden_id=$2 WHERE orden_id=$1', [id, destinationId]);
    await client.query("UPDATE ordenes SET estado='cancelada',total=0,fusionada_en=$2,fecha_cierre=now() WHERE id=$1", [id, destinationId]);
    const total = await recalculateOrder(client, destinationId);
    await client.query("UPDATE mesas SET estado='libre' WHERE id=$1", [source.mesa_id]);
    const table = await client.query('SELECT numero FROM mesas WHERE id=$1', [destination.mesa_id]);
    await kitchenNotice(client, source, 'CUENTAS UNIDAS', `${motivo}. Continuar en mesa ${table.rows[0].numero}, orden #${destinationId}`);
    await audit(client, req, 'unir_cuentas', 'orden', id, motivo, { destino_id: destinationId, total });
  });
  notifyOperation(req, [id, destinationId]);
  res.json({ orden_id: id, destino_id: destinationId });
});

operacionRouter.get('/impresiones', requireRoleIfEnabled('cocina', 'cajero', 'admin'), async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM kitchen_print_jobs ORDER BY id DESC LIMIT 100');
  res.json({ habilitada: Boolean(config.kitchenPrinterHost), tickets: rows });
});

for (const action of ['reintentar', 'reimprimir']) {
  operacionRouter.post(`/impresiones/:id/${action}`, caja, async (req, res) => {
    const { motivo } = validate(reasonSchema, req.body);
    const id = parseId(req.params.id);
    if (!config.kitchenPrinterHost) throw new HttpError(409, 'La impresora no esta configurada');
    const jobId = await withTransaction(async (client) => {
      const { rows } = await client.query('SELECT * FROM kitchen_print_jobs WHERE id=$1 FOR UPDATE', [id]);
      const job = rows[0];
      if (!job) throw notFound('Ticket');
      let resultId = job.id;
      if (action === 'reintentar') {
        if (job.status !== 'pending') throw new HttpError(409, 'El ticket ya se envio; usa reimprimir');
        await client.query('UPDATE kitchen_print_jobs SET next_attempt_at=now(),last_error=NULL WHERE id=$1', [id]);
      } else {
        if (job.status !== 'printed') throw new HttpError(409, 'El ticket sigue pendiente; usa reintentar');
        const copy = await client.query(
          'INSERT INTO kitchen_print_jobs (orden_id,ticket,copia_de) VALUES ($1,$2::jsonb,$3) RETURNING id',
          [job.orden_id, JSON.stringify({ ...job.ticket, copia: true, original_id: job.id }), id],
        );
        resultId = copy.rows[0].id;
      }
      await audit(client, req, action, 'ticket', resultId, motivo, { original_id: id });
      return resultId;
    });
    res.status(action === 'reimprimir' ? 201 : 200).json({ ticket_id: jobId });
  });
}

operacionRouter.get('/auditoria', admin, async (req, res) => {
  res.json((await pool.query('SELECT * FROM auditoria ORDER BY id DESC LIMIT 200')).rows);
});

async function shiftTotals(client, id) {
  return (await client.query(
    `SELECT t.*,
      (t.fondo_inicial + COALESCE(SUM(p.monto) FILTER (WHERE p.metodo='efectivo' AND p.anulado_at IS NULL),0))::numeric(12,2) AS esperado_actual,
      COALESCE(SUM(p.monto) FILTER (WHERE p.metodo='tarjeta' AND p.anulado_at IS NULL),0)::numeric(12,2) AS tarjeta_actual
     FROM caja_turnos t LEFT JOIN pagos p ON p.turno_id=t.id WHERE t.id=$1 GROUP BY t.id`, [id],
  )).rows[0];
}

operacionRouter.get('/caja', caja, async (req, res) => {
  const current = await pool.query('SELECT id FROM caja_turnos WHERE cerrado_at IS NULL');
  const active = current.rowCount ? await shiftTotals(pool, current.rows[0].id) : null;
  const history = await pool.query('SELECT * FROM caja_turnos WHERE cerrado_at IS NOT NULL ORDER BY id DESC LIMIT 30');
  res.json({ abierto: active, cierres: history.rows });
});

operacionRouter.post('/caja/abrir', caja, async (req, res) => {
  const data = validate(z.object({ fondo_inicial: money, motivo: reason }).strict(), req.body);
  const shift = await withTransaction(async (client) => {
    await lockOperations(client);
    const result = await client.query('INSERT INTO caja_turnos (fondo_inicial,abierto_por) VALUES ($1,$2) RETURNING *',
      [data.fondo_inicial, req.user?.sub ?? null]);
    await audit(client, req, 'abrir_caja', 'turno', result.rows[0].id, data.motivo, { fondo_inicial: data.fondo_inicial });
    return result.rows[0];
  });
  res.status(201).json(shift);
});

operacionRouter.post('/caja/:id/cerrar', caja, async (req, res) => {
  const data = validate(z.object({ efectivo_contado: money, motivo: reason }).strict(), req.body);
  const id = parseId(req.params.id);
  const result = await withTransaction(async (client) => {
    await lockOperations(client);
    const locked = await client.query('SELECT * FROM caja_turnos WHERE id=$1 FOR UPDATE', [id]);
    if (!locked.rows[0]) throw notFound('Turno');
    if (locked.rows[0].cerrado_at) throw new HttpError(409, 'El turno ya esta cerrado');
    const totals = await shiftTotals(client, id);
    const closed = await client.query(
      `UPDATE caja_turnos SET cerrado_at=now(),cerrado_por=$2,efectivo_esperado=$3,tarjeta=$4,
       efectivo_contado=$5,diferencia=$5::numeric-$3::numeric,motivo_cierre=$6 WHERE id=$1 RETURNING *`,
      [id, req.user?.sub ?? null, totals.esperado_actual, totals.tarjeta_actual, data.efectivo_contado, data.motivo],
    );
    await audit(client, req, 'cerrar_caja', 'turno', id, data.motivo, closed.rows[0]);
    return closed.rows[0];
  });
  res.json(result);
});
