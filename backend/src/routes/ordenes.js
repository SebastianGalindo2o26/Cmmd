import { Router } from 'express';
import { z } from 'zod';
import { requireRoleIfEnabled } from '../auth.js';
import { config } from '../config.js';
import { pool, withTransaction } from '../db/connection.js';
import { findIdempotentResponse, readIdempotencyKey, saveIdempotentResponse } from '../idempotency.js';
import { HttpError, notFound, parseId, validate } from '../http.js';
import { createOrder, fetchOrder } from '../services/orders.js';
import { audit, lockOperations } from '../services/operations.js';
import { operatorId } from '../services/operator.js';

export const ordenesRouter = Router();

const createOrderSchema = z.object({
  mesa_id: z.number().int().positive(),
  usuario_id: z.number().int().positive(),
}).strict();

const orderItemSchema = z.object({
  producto_id: z.number().int().positive(),
  cantidad: z.number().int().min(1).max(99),
  notas: z.string().trim().max(500).nullable().optional(),
  modificadores: z.array(z.number().int().positive()).max(20).optional().default([]),
}).strict();

const addItemsSchema = z.object({
  items: z.array(orderItemSchema).min(1).max(100),
}).strict();

const moneyNumberSchema = z.number()
  .positive()
  .max(99_999_999.99)
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-8, {
    message: 'El monto admite como máximo dos decimales',
  });

const moneyStringSchema = z.string()
  .trim()
  .regex(/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/, 'Monto inválido')
  .refine((value) => Number(value) > 0, 'El monto debe ser mayor que cero');

const paymentSchema = z.object({
  metodo: z.enum(['efectivo', 'tarjeta']),
  monto: z.union([moneyNumberSchema, moneyStringSchema])
    .transform((value) => Number(value).toFixed(2)),
}).strict();

const itemStateSchema = z.object({
  estado: z.enum(['preparando', 'listo', 'entregado']),
}).strict();

const sendRoundSchema = z.object({ usuario_id: z.number().int().positive().optional() }).strict();

const dateSchema = z.string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'La fecha debe tener formato YYYY-MM-DD')
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.valueOf()) && date.toISOString().startsWith(value);
  }, 'La fecha no existe');

function ensureOpen(order) {
  if (order.estado !== 'abierta') {
    throw new HttpError(409, `La orden está ${order.estado} y ya no puede modificarse`);
  }
}

function emitTo(io, room, event, payload) {
  io?.to(room).emit(event, payload);
}

ordenesRouter.post('/', requireRoleIfEnabled('mesero', 'cajero', 'admin'), async (req, res) => {
  const data = validate(createOrderSchema, req.body);
  const usuarioId = req.user?.rol === 'mesero' ? Number(req.user.sub) : data.usuario_id;
  const order = await createOrder({ mesaId: data.mesa_id, usuarioId });
  emitTo(req.app.get('io'), 'tablet', 'mesa_actualizada', {
    mesa_id: data.mesa_id,
    estado: 'ocupada',
    orden_abierta_id: order.id,
  });
  res.status(201).json(order);
});

ordenesRouter.get('/cocina/activas', requireRoleIfEnabled('cocina', 'admin'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT o.id, o.mesa_id, m.numero AS mesa_numero, o.total,
            o.fecha_apertura,
            i.id AS item_id, i.producto_id, p.nombre AS producto_nombre,
            i.cantidad, i.notas, i.precio_unitario, i.estado,
            i.enviado_cocina_at,
            COALESCE((SELECT jsonb_agg(jsonb_build_object(
              'id', im.modificador_id, 'nombre', im.nombre,
              'precio_extra', im.precio_extra
            ) ORDER BY im.id) FROM item_modificadores im WHERE im.item_id = i.id), '[]'::jsonb) AS modificadores
     FROM ordenes o
     JOIN mesas m ON m.id = o.mesa_id
     JOIN items_orden i ON i.orden_id = o.id AND i.enviado_cocina_at IS NOT NULL AND i.anulado_at IS NULL
     JOIN productos p ON p.id = i.producto_id
     WHERE o.estado = 'abierta'
     ORDER BY o.fecha_apertura, i.id`,
  );

  const orders = new Map();
  for (const row of rows) {
    if (!orders.has(row.id)) {
      orders.set(row.id, {
        id: row.id,
        mesa_id: row.mesa_id,
        mesa_numero: row.mesa_numero,
        total: row.total,
        fecha_apertura: row.fecha_apertura,
        items: [],
      });
    }
    orders.get(row.id).items.push({
      id: row.item_id,
      producto_id: row.producto_id,
      producto_nombre: row.producto_nombre,
      cantidad: row.cantidad,
      notas: row.notas,
      precio_unitario: row.precio_unitario,
      estado: row.estado,
      enviado_cocina_at: row.enviado_cocina_at,
      modificadores: row.modificadores,
    });
  }

  res.json([...orders.values()]);
});

ordenesRouter.get('/dia/:fecha', requireRoleIfEnabled('cajero', 'admin'), async (req, res) => {
  const fecha = validate(dateSchema, req.params.fecha);
  const { rows } = await pool.query(
    `SELECT o.id, o.correlativo, o.fecha_correlativo, o.estado,
            o.fecha_apertura, o.fecha_cierre, o.total,
            o.mesa_id, m.numero AS mesa_numero,
            o.usuario_id, u.nombre AS usuario_nombre,
            COUNT(DISTINCT i.id)::integer AS cantidad_items,
            COALESCE((SELECT SUM(p.monto) FROM pagos p WHERE p.orden_id = o.id AND p.anulado_at IS NULL), 0) AS total_pagado
     FROM ordenes o
     JOIN mesas m ON m.id = o.mesa_id
     JOIN usuarios u ON u.id = o.usuario_id
     LEFT JOIN items_orden i ON i.orden_id = o.id AND i.anulado_at IS NULL
     WHERE o.fecha_correlativo = $1
     GROUP BY o.id, m.numero, u.nombre
     ORDER BY o.correlativo`,
    [fecha],
  );
  res.json(rows);
});

ordenesRouter.get('/:id', requireRoleIfEnabled('mesero', 'cajero', 'cocina', 'admin'), async (req, res) => {
  const orderId = parseId(req.params.id, 'orden_id');
  const order = await withTransaction(async (client) => {
    await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    return fetchOrder(client, orderId);
  });
  res.json(order);
});

ordenesRouter.post('/:id/liberar-vacia', requireRoleIfEnabled('mesero', 'cajero', 'admin'), async (req, res) => {
  const orderId = parseId(req.params.id, 'orden_id');
  const order = await withTransaction(async (client) => {
    await lockOperations(client);
    const { rows } = await client.query('SELECT id, mesa_id, estado, total, fusionada_en FROM ordenes WHERE id = $1 FOR UPDATE', [orderId]);
    const current = rows[0];
    if (!current) throw notFound('Orden');
    const activity = await client.query(
      `SELECT EXISTS (SELECT 1 FROM items_orden WHERE orden_id = $1)
           OR EXISTS (SELECT 1 FROM pagos WHERE orden_id = $1) AS tiene_movimientos`, [orderId],
    );
    if (activity.rows[0].tiene_movimientos || Number(current.total) !== 0 || current.estado === 'pagada' || current.fusionada_en) {
      throw new HttpError(409, 'Solo se puede liberar una orden vacía, sin productos ni pagos');
    }
    if (current.estado === 'cancelada') return current;
    ensureOpen(current);
    await client.query("UPDATE ordenes SET estado = 'cancelada', fecha_cierre = now() WHERE id = $1", [orderId]);
    await client.query("UPDATE mesas SET estado = 'libre' WHERE id = $1", [current.mesa_id]);
    await audit(client, req, 'liberar_mesa_vacia', 'orden', orderId, 'Orden sin productos ni pagos');
    return { id: current.id, mesa_id: current.mesa_id, estado: 'cancelada' };
  });
  emitTo(req.app.get('io'), 'tablet', 'mesa_actualizada', { mesa_id: order.mesa_id });
  res.json({ id: order.id, mesa_id: order.mesa_id, estado: order.estado });
});

ordenesRouter.post('/:id/items', requireRoleIfEnabled('mesero', 'cajero', 'admin'), async (req, res) => {
  const orderId = parseId(req.params.id, 'orden_id');
  const data = validate(addItemsSchema, req.body);
  const idempotencyKey = readIdempotencyKey(req);
  const endpoint = `POST /api/ordenes/${orderId}/items`;

  const result = await withTransaction(async (client) => {
    const cached = await findIdempotentResponse(client, idempotencyKey, endpoint);
    if (cached) return { body: cached, replayed: true };

    const orderResult = await client.query(
      'SELECT id, estado FROM ordenes WHERE id = $1 FOR UPDATE',
      [orderId],
    );
    const order = orderResult.rows[0];
    if (!order) throw notFound('Orden');
    ensureOpen(order);

    const productIds = [...new Set(data.items.map((item) => item.producto_id))];
    const productsResult = await client.query(
      `SELECT id, nombre, precio
       FROM productos
       WHERE id = ANY($1::integer[]) AND activo = true`,
      [productIds],
    );
    if (productsResult.rowCount !== productIds.length) {
      throw new HttpError(409, 'Uno o más productos no existen o están inactivos');
    }
    const products = new Map(productsResult.rows.map((product) => [product.id, product]));

    const modifierIds = [...new Set(data.items.flatMap((item) => item.modificadores))];
    const modifiersResult = modifierIds.length === 0
      ? { rows: [], rowCount: 0 }
      : await client.query(
        `SELECT id, producto_id, nombre, precio_extra
         FROM modificadores
         WHERE id = ANY($1::integer[]) AND activo = true`,
        [modifierIds],
      );
    if (modifiersResult.rowCount !== modifierIds.length) {
      throw new HttpError(409, 'Uno o más modificadores no existen o están inactivos');
    }
    const modifiers = new Map(modifiersResult.rows.map((modifier) => [modifier.id, modifier]));

    const inserted = [];
    for (const item of data.items) {
      const product = products.get(item.producto_id);
      const selectedModifiers = [...new Set(item.modificadores)].map((modifierId) => {
        const modifier = modifiers.get(modifierId);
        if (modifier.producto_id !== item.producto_id) {
          throw new HttpError(409, 'Un modificador no pertenece al producto seleccionado');
        }
        return modifier;
      });
      const unitPrice = Number(product.precio)
        + selectedModifiers.reduce((sum, modifier) => sum + Number(modifier.precio_extra), 0);
      if (!Number.isFinite(unitPrice) || unitPrice > 99_999_999.99) {
        throw new HttpError(409, 'El precio final del producto excede el límite permitido');
      }
      const insertResult = await client.query(
        `INSERT INTO items_orden
          (orden_id, producto_id, cantidad, notas, precio_unitario)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, producto_id, cantidad, notas, precio_unitario,
                   (cantidad * precio_unitario)::numeric(10,2) AS subtotal,
                   estado, enviado_cocina_at`,
        [orderId, item.producto_id, item.cantidad, item.notas ?? null, unitPrice.toFixed(2)],
      );
      for (const modifier of selectedModifiers) {
        await client.query(
          `INSERT INTO item_modificadores (item_id, modificador_id, nombre, precio_extra)
           VALUES ($1, $2, $3, $4)`,
          [insertResult.rows[0].id, modifier.id, modifier.nombre, modifier.precio_extra],
        );
      }
      inserted.push({
        ...insertResult.rows[0],
        producto_nombre: product.nombre,
        modificadores: selectedModifiers.map(({ id, nombre, precio_extra }) => ({ id, nombre, precio_extra })),
      });
    }

    const totalResult = await client.query(
      `UPDATE ordenes
       SET total = (
         SELECT COALESCE(SUM(cantidad * precio_unitario), 0)
         FROM items_orden
         WHERE orden_id = $1 AND anulado_at IS NULL
       )
       WHERE id = $1
       RETURNING total`,
      [orderId],
    );

    const body = { orden_id: orderId, total: totalResult.rows[0].total, items: inserted };
    await saveIdempotentResponse(client, idempotencyKey, endpoint, body);
    return { body, replayed: false };
  });

  res.status(result.replayed ? 200 : 201).json(result.body);
});

ordenesRouter.post('/:id/enviar-cocina', requireRoleIfEnabled('mesero', 'cajero', 'admin'), async (req, res) => {
  const orderId = parseId(req.params.id, 'orden_id');
  const data = validate(sendRoundSchema, req.body ?? {});
  const idempotencyKey = readIdempotencyKey(req);
  const endpoint = `POST /api/ordenes/${orderId}/enviar-cocina`;

  const round = await withTransaction(async (client) => {
    const cached = await findIdempotentResponse(client, idempotencyKey, endpoint);
    if (cached) return { body: cached, replayed: true };

    const orderResult = await client.query(
      `SELECT o.id, o.mesa_id, o.usuario_id, m.numero AS mesa_numero, o.estado, o.total,
              o.fecha_apertura
       FROM ordenes o
       JOIN mesas m ON m.id = o.mesa_id
       WHERE o.id = $1
       FOR UPDATE OF o`,
      [orderId],
    );
    const order = orderResult.rows[0];
    if (!order) throw notFound('Orden');
    ensureOpen(order);

    const senderId = operatorId(req, data.usuario_id ?? order.usuario_id);
    const sender = await client.query("SELECT id FROM usuarios WHERE id = $1 AND activo = true AND rol IN ('mesero', 'cajero', 'admin')", [senderId]);
    if (!sender.rows[0]) throw notFound('Usuario activo para enviar a cocina');

    const previousResult = await client.query(
      `SELECT EXISTS (
         SELECT 1 FROM items_orden
         WHERE orden_id = $1 AND enviado_cocina_at IS NOT NULL
       ) AS tenia_rondas`,
      [orderId],
    );

    const updatedResult = await client.query(
      `UPDATE items_orden
       SET enviado_cocina_at = now(), enviado_por = $2
       WHERE orden_id = $1 AND enviado_cocina_at IS NULL AND anulado_at IS NULL
       RETURNING id`,
      [orderId, senderId],
    );
    if (updatedResult.rowCount === 0) {
      throw new HttpError(409, 'La orden no tiene ítems nuevos para enviar a cocina');
    }

    const itemIds = updatedResult.rows.map((item) => item.id);
    const itemsResult = await client.query(
      `SELECT i.id, i.producto_id, p.nombre AS producto_nombre,
              i.cantidad, i.notas, i.precio_unitario, i.estado,
              i.enviado_cocina_at,
              COALESCE((SELECT jsonb_agg(jsonb_build_object(
                'id', im.modificador_id, 'nombre', im.nombre,
                'precio_extra', im.precio_extra
              ) ORDER BY im.id) FROM item_modificadores im WHERE im.item_id = i.id), '[]'::jsonb) AS modificadores
       FROM items_orden i
       JOIN productos p ON p.id = i.producto_id
       WHERE i.id = ANY($1::integer[])
       ORDER BY i.id`,
      [itemIds],
    );

    const body = {
      event: previousResult.rows[0].tenia_rondas ? 'orden_actualizada' : 'nueva_orden',
      payload: { ...order, items: itemsResult.rows },
    };
    if (config.kitchenPrinterHost) {
      await client.query(
        `INSERT INTO kitchen_print_jobs (orden_id, ticket) VALUES ($1, $2::jsonb)`,
        [orderId, JSON.stringify({
          orden_id: orderId,
          mesa_numero: order.mesa_numero,
          nueva_ronda: previousResult.rows[0].tenia_rondas,
          enviado_at: new Date().toISOString(),
          items: itemsResult.rows.map(({ cantidad, producto_nombre, notas, modificadores }) => ({
            cantidad, producto_nombre, notas, modificadores,
          })),
        })],
      );
    }
    const responseBody = { evento: body.event, ...body.payload };
    await saveIdempotentResponse(client, idempotencyKey, endpoint, responseBody);
    return { body, responseBody, replayed: false };
  });

  if (round.replayed) return res.json(round.body);

  const io = req.app.get('io');
  emitTo(io, 'kds', round.body.event, round.body.payload);
  if (round.body.event === 'orden_actualizada') {
    emitTo(io, 'tablet', round.body.event, round.body.payload);
  }
  res.json(round.responseBody);
});

ordenesRouter.patch('/:id/items/:itemId/estado', requireRoleIfEnabled('cocina', 'admin'), async (req, res) => {
  const orderId = parseId(req.params.id, 'orden_id');
  const itemId = parseId(req.params.itemId, 'item_id');
  const data = validate(itemStateSchema, req.body);

  const item = await withTransaction(async (client) => {
    const orderResult = await client.query(
      `SELECT o.id, o.estado, o.mesa_id, o.usuario_id, m.numero AS mesa_numero
       FROM ordenes o JOIN mesas m ON m.id = o.mesa_id WHERE o.id = $1 FOR UPDATE OF o`,
      [orderId],
    );
    if (!orderResult.rows[0]) throw notFound('Orden');
    ensureOpen(orderResult.rows[0]);

    const result = await client.query(
      `SELECT i.id, i.orden_id, i.estado, i.enviado_cocina_at, i.enviado_por, i.cantidad,
              p.nombre AS producto_nombre
       FROM items_orden i
       JOIN productos p ON p.id = i.producto_id
       WHERE i.id = $1 AND i.orden_id = $2 AND i.anulado_at IS NULL
       FOR UPDATE OF i`,
      [itemId, orderId],
    );
    const current = result.rows[0];
    if (!current) throw notFound('Ítem de orden');
    if (!current.enviado_cocina_at) {
      throw new HttpError(409, 'El ítem todavía no fue enviado a cocina');
    }

    if (current.estado === data.estado) return { item: current, changed: false };

    const nextState = {
      pendiente: 'preparando',
      preparando: 'listo',
      listo: 'entregado',
    }[current.estado];
    if (data.estado !== nextState && !(current.estado === 'pendiente' && data.estado === 'listo')) {
      throw new HttpError(409, `El ítem debe pasar de ${current.estado} a ${nextState ?? 'ningún otro estado'}`);
    }

    const updateResult = await client.query(
      `UPDATE items_orden SET estado = $1 WHERE id = $2
       RETURNING id, orden_id, estado, enviado_cocina_at`,
      [data.estado, itemId],
    );
    let notification;
    if (data.estado === 'listo') {
      const order = orderResult.rows[0];
      const { rows } = await client.query(
        `INSERT INTO notificaciones_cocina (usuario_id, orden_id, item_id)
         VALUES ($1, $2, $3) ON CONFLICT (item_id) DO NOTHING
         RETURNING id, usuario_id, orden_id, item_id, creado_at, leida_at`,
        [current.enviado_por ?? order.usuario_id, orderId, itemId],
      );
      if (rows[0]) notification = { ...rows[0], mesa_id: order.mesa_id, mesa_numero: order.mesa_numero, producto_nombre: current.producto_nombre, cantidad: current.cantidad };
    }
    return { item: updateResult.rows[0], changed: true, notification };
  });

  const payload = {
    orden_id: orderId,
    item_id: itemId,
    nuevo_estado: item.item.estado,
    cambio: item.changed,
  };
  if (item.changed) {
    emitTo(req.app.get('io'), 'tablet', 'item_estado_cambiado', payload);
    emitTo(req.app.get('io'), 'kds', 'item_estado_cambiado', payload);
    if (item.notification) emitTo(req.app.get('io'), `usuario:${item.notification.usuario_id}`, 'notificacion_cocina', item.notification);
  }
  res.json(payload);
});

ordenesRouter.post('/:id/pagos', requireRoleIfEnabled('cajero', 'admin', 'mesero'), async (req, res) => {
  const orderId = parseId(req.params.id, 'orden_id');
  const data = validate(paymentSchema, req.body);

  const result = await withTransaction(async (client) => {
    await lockOperations(client);
    const orderResult = await client.query(
      `SELECT id, mesa_id, estado, total, correlativo, fecha_correlativo
       FROM ordenes
       WHERE id = $1
       FOR UPDATE`,
      [orderId],
    );
    const order = orderResult.rows[0];
    if (!order) throw notFound('Orden');
    ensureOpen(order);
    if (order.total === '0.00') {
      throw new HttpError(409, 'No se puede pagar una orden sin productos');
    }
    const unsent = await client.query(
      'SELECT 1 FROM items_orden WHERE orden_id=$1 AND anulado_at IS NULL AND enviado_cocina_at IS NULL LIMIT 1', [orderId],
    );
    if (unsent.rowCount) throw new HttpError(409, 'Envia a cocina los productos antes de cobrar');

    const paidResult = await client.query(
      'SELECT COALESCE(SUM(monto), 0) AS total_pagado FROM pagos WHERE orden_id = $1 AND anulado_at IS NULL',
      [orderId],
    );
    const comparisonResult = await client.query(
      `SELECT ($1::numeric + $2::numeric)::numeric(10,2) AS nuevo_total_pagado,
              ($1::numeric + $2::numeric) > $3::numeric AS excede,
              ($1::numeric + $2::numeric) = $3::numeric AS completa,
              ($3::numeric - ($1::numeric + $2::numeric))::numeric(10,2) AS saldo`,
      [paidResult.rows[0].total_pagado, data.monto, order.total],
    );
    const comparison = comparisonResult.rows[0];
    if (comparison.excede) {
      throw new HttpError(409, 'El pago excede el saldo pendiente');
    }

    const activeShift = await client.query('SELECT id FROM caja_turnos WHERE cerrado_at IS NULL FOR SHARE');
    const paymentResult = await client.query(
      `INSERT INTO pagos (orden_id, metodo, monto, turno_id)
       VALUES ($1, $2, $3, $4)
       RETURNING id, orden_id, metodo, monto, creado_at`,
      [orderId, data.metodo, data.monto, activeShift.rows[0]?.id ?? null],
    );

    let closure = null;
    if (comparison.completa) {
      const dateResult = await client.query(
        'SELECT (CURRENT_TIMESTAMP AT TIME ZONE $1)::date AS fecha',
        [config.restaurantTimezone],
      );
      const fecha = order.fecha_correlativo ?? dateResult.rows[0].fecha;

      await client.query(
        `INSERT INTO correlativos_dia (fecha, ultimo_numero)
         VALUES ($1, 0)
         ON CONFLICT (fecha) DO NOTHING`,
        [fecha],
      );
      await client.query(
        'SELECT ultimo_numero FROM correlativos_dia WHERE fecha = $1 FOR UPDATE',
        [fecha],
      );
      const sequenceResult = order.correlativo ? null : await client.query(
        `UPDATE correlativos_dia
         SET ultimo_numero = ultimo_numero + 1
         WHERE fecha = $1
         RETURNING ultimo_numero`,
        [fecha],
      );
      const correlativo = order.correlativo ?? sequenceResult.rows[0].ultimo_numero;

      const closeResult = await client.query(
        `UPDATE ordenes
         SET estado = 'pagada', correlativo = $1, fecha_correlativo = $2,
             fecha_cierre = now()
         WHERE id = $3
         RETURNING id, mesa_id, estado, correlativo, fecha_correlativo,
                   fecha_cierre, total`,
        [correlativo, fecha, orderId],
      );
      await client.query(
        "UPDATE mesas SET estado = 'libre' WHERE id = $1",
        [order.mesa_id],
      );
      closure = closeResult.rows[0];
    }

    await audit(client, req, 'registrar_pago', 'orden', orderId, 'Pago confirmado', { pago_id: paymentResult.rows[0].id, metodo: data.metodo, monto: data.monto });
    return {
      pago: paymentResult.rows[0],
      total: order.total,
      total_pagado: comparison.nuevo_total_pagado,
      saldo: comparison.saldo,
      orden_cerrada: closure,
    };
  });

  const io = req.app.get('io');
  if (result.orden_cerrada) {
    emitTo(io, 'tablet', 'orden_cerrada', result.orden_cerrada);
    emitTo(io, 'kds', 'orden_cerrada', result.orden_cerrada);
  } else {
    emitTo(io, 'tablet', 'pago_registrado', {
      orden_id: orderId,
      pago: result.pago,
      total: result.total,
      total_pagado: result.total_pagado,
      saldo: result.saldo,
    });
  }
  res.status(201).json(result);
});
