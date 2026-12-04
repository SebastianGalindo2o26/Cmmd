# Operación y correcciones: contrato

Todas las mutaciones exigen `motivo` (3–500 caracteres) y se auditan. Los importes
se conservan en decimal; no se borran pagos ni líneas. Con autenticación activa,
las correcciones de pagos, anulaciones y auditoría son exclusivas de `admin`.

| Método y ruta | Entrada | Resultado |
| --- | --- | --- |
| GET /api/operacion/ordenes | — | Últimas 100 órdenes y saldo vigente |
| POST /api/operacion/ordenes/:id/items/:itemId/anular | motivo | Anula la línea completa y recalcula; 409 si pagos vigentes dejarían saldo cero o negativo |
| POST /api/operacion/ordenes/:id/cancelar | motivo | Cancela cuenta sin pagos vigentes, conserva historial y libera mesa |
| POST /api/operacion/ordenes/:id/pagos/:pagoId/anular | motivo | Anula pago; reabre cuenta pagada solo si mesa libre; 409 si turno de caja cerrado |
| POST /api/operacion/ordenes/:id/mover | motivo, mesa_id | Mueve a mesa libre; cajero/admin |
| POST /api/operacion/ordenes/:id/unir | motivo, destino_id | Une dos cuentas abiertas sin historial de pagos, conserva origen; cajero/admin |
| GET /api/operacion/impresiones | — | Últimos 100 tickets y configuración habilitada; cocina/cajero/admin |
| POST /api/operacion/impresiones/:id/reintentar | motivo | Reintenta ticket pendiente; cajero/admin |
| POST /api/operacion/impresiones/:id/reimprimir | motivo | Crea copia marcada COPIA de un envío finalizado; cajero/admin |
| GET /api/operacion/auditoria | — | Últimos 200 eventos; admin |
| GET /api/operacion/caja | — | Turno abierto con totales y últimos 30 cierres; cajero/admin |
| POST /api/operacion/caja/abrir | fondo_inicial, motivo | Abre único turno general; 201 o 409 si ya existe |
| POST /api/operacion/caja/:id/cerrar | efectivo_contado, motivo | Congela efectivo esperado, tarjeta y diferencia; 409 si ya cerrado |

Errores comunes: 400 datos inválidos, 401 sin sesión, 403 rol no permitido,
404 entidad ausente, 409 conflicto. Las acciones de anulación repetidas producen
409 y no duplican efectos. Los tickets de anulación/movimiento solo se crean con
impresión configurada. No se ejecutan devoluciones bancarias: anular pago corrige
el registro y requiere resolver el dinero/datáfono fuera del sistema.

El turno general es opcional para mantener el flujo previo. Los pagos hechos sin
turno quedan sin asignar; no se incluyen retroactivamente. Un pago de turno cerrado
no se puede anular. La unión se rechaza si cualquiera de las cuentas tiene historial de pagos.
Los eventos `operacion_actualizada` solicitan recargar tablet/KDS después de cada
corrección. Cocina debe leer los avisos impresos si opera con papel.
