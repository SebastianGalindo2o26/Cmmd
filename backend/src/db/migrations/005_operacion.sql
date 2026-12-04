ALTER TABLE items_orden ADD COLUMN anulado_at TIMESTAMPTZ;
ALTER TABLE items_orden ADD COLUMN anulacion_motivo TEXT;
ALTER TABLE items_orden ADD COLUMN anulado_por INTEGER REFERENCES usuarios(id);
ALTER TABLE ordenes ADD COLUMN fusionada_en INTEGER REFERENCES ordenes(id);

CREATE TABLE caja_turnos (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  abierto_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  cerrado_at TIMESTAMPTZ,
  abierto_por INTEGER REFERENCES usuarios(id),
  cerrado_por INTEGER REFERENCES usuarios(id),
  fondo_inicial NUMERIC(12,2) NOT NULL CHECK (fondo_inicial >= 0),
  efectivo_esperado NUMERIC(12,2),
  tarjeta NUMERIC(12,2),
  efectivo_contado NUMERIC(12,2) CHECK (efectivo_contado >= 0),
  diferencia NUMERIC(12,2),
  motivo_cierre TEXT
);
CREATE UNIQUE INDEX unico_turno_abierto ON caja_turnos ((true)) WHERE cerrado_at IS NULL;
ALTER TABLE pagos ADD COLUMN turno_id INTEGER REFERENCES caja_turnos(id);
ALTER TABLE pagos ADD COLUMN anulado_at TIMESTAMPTZ;
ALTER TABLE pagos ADD COLUMN anulacion_motivo TEXT;
ALTER TABLE pagos ADD COLUMN anulado_por INTEGER REFERENCES usuarios(id);
CREATE INDEX pagos_turno_idx ON pagos(turno_id);

CREATE TABLE auditoria (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  creado_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  usuario_nombre TEXT NOT NULL,
  accion TEXT NOT NULL,
  entidad TEXT NOT NULL,
  entidad_id TEXT NOT NULL,
  motivo TEXT NOT NULL,
  detalle JSONB NOT NULL DEFAULT '{}'::jsonb
);
ALTER TABLE kitchen_print_jobs ADD COLUMN copia_de BIGINT REFERENCES kitchen_print_jobs(id);
ALTER TABLE kitchen_print_jobs ADD COLUMN next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now();
