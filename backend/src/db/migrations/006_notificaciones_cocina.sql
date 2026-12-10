ALTER TABLE items_orden ADD COLUMN enviado_por INTEGER REFERENCES usuarios(id);

UPDATE items_orden i SET enviado_por = o.usuario_id
FROM ordenes o
WHERE i.orden_id = o.id AND i.enviado_cocina_at IS NOT NULL;

CREATE TABLE notificaciones_cocina (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  orden_id INTEGER NOT NULL REFERENCES ordenes(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL UNIQUE REFERENCES items_orden(id) ON DELETE CASCADE,
  creado_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  leida_at TIMESTAMPTZ
);

CREATE INDEX notificaciones_cocina_usuario_idx
ON notificaciones_cocina (usuario_id, creado_at DESC);

INSERT INTO notificaciones_cocina (usuario_id, orden_id, item_id)
SELECT i.enviado_por, o.id, i.id
FROM items_orden i JOIN ordenes o ON o.id = i.orden_id
WHERE o.estado = 'abierta' AND i.estado = 'listo'
  AND i.anulado_at IS NULL AND i.enviado_por IS NOT NULL;
