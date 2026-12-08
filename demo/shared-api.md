# Contrato de la demo compartida

La rama `demo` agrega una función Node en `GET|POST /api/demo`. Conserva el motor
de pedidos ficticios; no utiliza las tablas ni las cuentas del POS del restaurante.
Todos los visitantes del mismo despliegue consultan la misma demostración.

- `GET`: devuelve `{ revision, generation }` para comprobar cambios. No modifica
  datos después de inicializar los ejemplos.
- `POST`: cuerpo `{ path, method, body?, idempotencyKey?, generation? }`. `path`
  es una ruta del motor demo, por ejemplo `/mesas` o `/ordenes/123/pagos`;
  `method` admite GET, POST, PUT, PATCH y DELETE. `body` es un objeto JSON.
  Devuelve `{ result, revision, generation, events }`.
- Para toda operación que cambia datos son obligatorios `generation` e
  `idempotencyKey`. Repetir una operación con la misma clave no duplica sus
  efectos, aunque se pierda la respuesta. La generación evita enviar una ronda
  vieja después de restaurar los ejemplos.
- `POST { reset: true, generation, idempotencyKey }` restaura el conjunto compartido,
  incrementa la revisión y cambia la generación. El reinicio afecta a todos los
  dispositivos; las otras pantallas recargan al detectarlo.

Las respuestas llevan `Cache-Control: no-store`. Los errores conservan el campo
`error`: 400 para cuerpos, rutas o métodos inválidos; 404 para registros ausentes;
409 para conflictos de negocio o una generación anterior; 413 para solicitudes
mayores de 32 KiB; 405 para otros métodos HTTP, con cabecera Allow; 503 cuando
falta la conexión de base de datos o no se puede acceder a ella. Los fallos de
base de datos no devuelven credenciales ni el texto del error de conexión.

La función usa exclusivamente `DEMO_DATABASE_URL`, una conexión PostgreSQL de
pruebas configurada en el servidor. Crea la tabla `ccmm_demo_sessions` al primer
acceso. La fila contiene el estado JSON de la demo, una revisión y una generación.
Cada operación se ejecuta bajo transacción y bloqueo de fila: peticiones de dos
dispositivos no sobrescriben mutuamente sus cambios. Los rechazos hacen rollback.

Las pantallas consultan la revisión aproximadamente cada dos segundos mientras
están visibles y al recuperar foco o conexión. No usan WebSocket. La sesión de
demostración y el carrito sin enviar permanecen en cada dispositivo; las cuentas,
el estado de cocina, pagos ficticios, catálogo, caja y reportes se comparten.

No hay autorización real: es una demo pública con datos ficticios. No introducir
ventas ni datos de clientes reales. No hay fallback a localStorage si falla la
conexión: la pantalla muestra el error para evitar pruebas con datos separados.
