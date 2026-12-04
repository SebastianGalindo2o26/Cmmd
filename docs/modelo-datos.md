# Modelo de datos

```mermaid
erDiagram
  CATEGORIAS ||--o{ PRODUCTOS : contiene
  PRODUCTOS ||--o{ MODIFICADORES : ofrece
  MESAS ||--o{ ORDENES : recibe
  USUARIOS ||--o{ ORDENES : registra
  ORDENES ||--|{ ITEMS_ORDEN : contiene
  PRODUCTOS ||--o{ ITEMS_ORDEN : referencia
  MODIFICADORES ||--o{ ITEM_MODIFICADORES : selecciona
  ITEMS_ORDEN ||--o{ ITEM_MODIFICADORES : contiene
  ORDENES ||--o{ PAGOS : recibe
  CAJA_TURNOS ||--o{ PAGOS : agrupa
  USUARIOS ||--o{ AUDITORIA : realiza
  ORDENES ||--o{ KITCHEN_PRINT_JOBS : imprime
  CORRELATIVOS_DIA ||--o{ ORDENES : numera

  CATEGORIAS {
    int id PK
    varchar nombre
    varchar imagen_url
    int orden
  }
  PRODUCTOS {
    int id PK
    varchar nombre
    numeric precio
    int categoria_id FK
    boolean activo
  }
  MESAS {
    int id PK
    int numero UK
    varchar estado
  }
  USUARIOS {
    int id PK
    varchar usuario UK
    varchar rol
  }
  ORDENES {
    int id PK
    int mesa_id FK
    int usuario_id FK
    int correlativo
    date fecha_correlativo
    varchar estado
    numeric total
  }
  ITEMS_ORDEN {
    int id PK
    int orden_id FK
    int producto_id FK
    int cantidad
    numeric precio_unitario
    timestamp enviado_cocina_at
  }
  MODIFICADORES {
    int id PK
    int producto_id FK
    varchar nombre
    numeric precio_extra
    boolean activo
  }
  ITEM_MODIFICADORES {
    int id PK
    int item_id FK
    int modificador_id FK
    varchar nombre
    numeric precio_extra
  }
  PAGOS {
    int id PK
    int orden_id FK
    varchar metodo
    numeric monto
  }
  CORRELATIVOS_DIA {
    date fecha PK
    int ultimo_numero
  }
  CAJA_TURNOS {
    int id PK
    timestamp abierto_at
    timestamp cerrado_at
    numeric fondo_inicial
    numeric efectivo_esperado
    numeric efectivo_contado
    numeric tarjeta
    numeric diferencia
  }
  AUDITORIA {
    bigint id PK
    int usuario_id FK
    text usuario_nombre
    text accion
    text motivo
    jsonb detalle
  }
  KITCHEN_PRINT_JOBS {
    bigint id PK
    int orden_id FK
    bigint copia_de FK
    jsonb ticket
    varchar status
    int attempts
    timestamp next_attempt_at
  }
```

La combinación `(fecha_correlativo, correlativo)` es única. Además, un índice
parcial impide que una mesa tenga más de una orden abierta simultáneamente.

La migración 005 añade `anulado_at`, `anulacion_motivo` y `anulado_por` a
líneas y pagos. Sus filas se conservan; los cálculos vigentes excluyen las
anuladas. `ordenes.fusionada_en` conserva el destino de una unión de cuentas.
Solo puede existir un turno de caja abierto. El cierre congela sus importes y
bloquea la anulación posterior de los pagos de ese turno a través de la API.

