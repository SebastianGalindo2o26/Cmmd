# Contrato de la demo compartida

La rama `demo` agrega una función Node en `GET|POST /api/demo`. Conserva el motor
de pedidos ficticios; no utiliza las tablas ni las cuentas del POS del restaurante.
Todos los visitantes del mismo despliegue consultan la misma demostración.

Actualización de idempotencia y consultas: repetir una escritura con la misma
clave conserva también resultados `null`, no repite auditoría/eventos ni aumenta
la revisión. `GET /api/demo` consulta únicamente revisión y generación, sin cargar
el estado completo ni bloquear la fila. El cliente operativo consulta cada 3 s
durante actividad reciente, cada 12 s en reposo y aplica esperas crecientes de
6–60 s ante errores. Se pausa al ocultar la pestaña o perder Internet y consulta
al recuperar foco/conexión. La portada no consulta periódicamente.

La sesión y API continúan públicas y compartidas, según el alcance de la demo.
Se conserva la confirmación de que reiniciar afecta a todos los dispositivos.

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
Las operaciones sobre el estado se ejecutan bajo transacción y bloqueo de fila: peticiones de dos
dispositivos no sobrescriben mutuamente sus cambios. Los rechazos hacen rollback.

Las pantallas operativas consultan la revisión cada 3 segundos con actividad
reciente y cada 12 en reposo, mientras están visibles y al recuperar foco o
conexión. No usan WebSocket. La sesión de
demostración y el carrito sin enviar permanecen en cada dispositivo; las cuentas,
el estado de cocina, pagos ficticios, catálogo, caja y reportes se comparten.

No hay autorización real: es una demo pública con datos ficticios. No introducir
ventas ni datos de clientes reales. No hay fallback a localStorage si falla la
conexión: la pantalla muestra el error para evitar pruebas con datos separados.

## Cocina, avisos y perfiles

El cuerpo de transporte admite `usuario_id` opcional, entero positivo: representa
el perfil ficticio elegido en ese dispositivo. `/auth/me` conserva ese usuario;
no es una credencial ni una barrera de seguridad de una demo pública.

- `POST /ordenes/:id/enviar-cocina` guarda `enviado_por` en los productos de esa
  ronda. Prevalece el usuario del transporte; sin él acepta `body.usuario_id` o
  el propietario de la orden para clientes anteriores. Debe estar activo y ser
  mesero, cajero o administrador.
- `PATCH /ordenes/:id/items/:itemId/estado { estado: "listo" }` permite pasar
  directamente de pendiente a listo y crea un aviso persistente para ese remitente.
  Repetir Listo no duplica el aviso ni los eventos. Los estados anteriores siguen
  siendo compatibles; los productos anulados, sin enviar o cerrados se rechazan.
- `GET /notificaciones?usuario_id=:id` devuelve `{ notificaciones, no_leidas }`,
  hasta 100 avisos propios de productos listos en cuentas abiertas. El perfil del
  transporte prevalece sobre el query. Resuelve la mesa actual tras mover o unir.
- `PATCH /notificaciones/:id/leida?usuario_id=:id` permite leer solo avisos del
  perfil seleccionado; conserva la primera fecha y devuelve 404 para avisos ajenos.
- Los eventos `notificacion_cocina` y `notificacion_leida` incluyen `usuario_id`.
  El cliente filtra por perfil. En otros dispositivos la consulta de revisión
  actualiza la campana cada 3–12 segundos según actividad, sin WebSocket.

Los datos guardados antes de esta actualización incorporan los remitentes y avisos
de productos listos sin reiniciar cuentas. Tablet, Administración y KDS usan la
misma burbuja de perfil que main; en tablet la campana está a su izquierda.

## Mesas y menús

El transporte mantiene sus reglas; agrega las operaciones del contrato
[Mesas y menús](../docs/mesas-menus.md), con rutas internas sin prefijo `/api`.
Las respuestas HTTP del transporte siguen siendo 200 con `result` para el éxito,
incluido `result: null` al retirar una mesa. Conserva errores 400/404/409.
La demo es pública; no simula una autorización de administrador segura.

Retirar una mesa oculta su registro activo y conserva las ventas. Agregar su
número de nuevo reactiva el mismo id; mesas con cuentas abiertas se rechazan.
Abrir, mover o reabrir una cuenta sobre una mesa retirada se rechaza.
Los productos admiten `menus: ["desayuno", "almuerzo_cena"]` con uno o ambos
valores, sin repeticiones; el query `menu` filtra la pertenencia. PUT sin el campo
conserva la asignación y POST sin él utiliza Almuerzo/cena. Los datos anteriores
se actualizan sin borrar cuentas: sus mesas quedan activas y sus productos en
Almuerzo/cena. Las nuevas demos incluyen desayunos y bebidas en ambos menús.
