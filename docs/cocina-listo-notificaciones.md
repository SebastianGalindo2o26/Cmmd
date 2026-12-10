# Cocina: Listo y avisos por mesero

La pantalla de cocina muestra un solo botón **Listo** por producto. Una pulsación
permite pasar directamente de `pendiente` a `listo`; también admite productos
que ya estaban `preparando`. Los estados anteriores siguen siendo compatibles
con clientes antiguos, pero ya no se recorren en la interfaz de cocina.

`POST /api/ordenes/:id/enviar-cocina` guarda el usuario que envió **esa ronda** en
`items_orden.enviado_por`. Con autenticación, prevalece el usuario del token sobre
cualquier ID del cuerpo. Sin autenticación, acepta `{ usuario_id }` opcional y,
para clientes anteriores que no lo mandan, usa el mesero de la orden. El usuario
debe estar activo y ser mesero, cajero o admin. La migración asigna los productos
ya enviados al propietario de su orden como compatibilidad histórica.
También crea los avisos de productos que ya estaban listos en cuentas abiertas.

`PATCH /api/ordenes/:id/items/:itemId/estado { estado: "listo" }` cambia el estado
y crea el aviso en una misma transacción. Solo después del commit emite
`notificacion_cocina` a `usuario:<enviado_por>`. El aviso contiene id, usuario_id,
orden_id, item_id, mesa_id, mesa_numero, producto_nombre, cantidad, creado_at y
leida_at. La notificación no se transmite a todas las tablets. Repetir Listo es
idempotente: no crea ni emite otra notificación para ese producto. Los productos
sin enviar, anulados o de cuentas cerradas conservan sus rechazos.

La campanita está arriba a la derecha en la cabecera de la tablet, inmediatamente
a la izquierda del perfil. Muestra contador y lista de avisos,
independientemente de la mesa que esté viendo el mesero. Indica recoger el producto
en cocina. Permite marcarlo como leído o abrir la mesa; si hay un
carrito sin enviar, conserva la confirmación antes de cambiar de mesa.

- `GET /api/notificaciones`: devuelve `{ notificaciones, no_leidas }`, hasta 100
  avisos activos del propio usuario, primero los no leídos. Incluye productos
  listos no anulados en cuentas abiertas. No cambia datos.
- `PATCH /api/notificaciones/:id/leida`: marca solo un aviso del propio usuario;
  repetir la operación no cambia su primera fecha de lectura. Emite
  `notificacion_leida` a sus otras tablets para actualizar el contador.
- Con autenticación, se usa exclusivamente el token. Intentar consultar otro
  `usuario_id` no cambia el destinatario; marcar un aviso ajeno devuelve 404.
- En modo de desarrollo sin autenticación se puede enviar `usuario_id` en el
  query y en el handshake Socket.io. Esta selección no sustituye una sesión en
  producción. La tablet vuelve a cargar los avisos al reconectar, recuperar foco
  y periódicamente para recuperar eventos perdidos.

Los avisos se guardan en PostgreSQL y sobreviven al cierre de la tablet. Son
notificaciones dentro de la aplicación: no requieren permiso de notificaciones
del sistema y no son push cuando la aplicación está cerrada.

El nombre, usuario, rol y cierre de sesión están dentro de la burbuja de perfil,
arriba a la derecha en tablet, cocina y administración. En modo sin sesión ofrece
el acceso y, en la tablet, la selección del operador de desarrollo. La campanita
queda disponible en la cabecera y no obliga a cambiar la mesa o perder el carrito.
Si una cuenta se mueve o se une, el listado resuelve la mesa y cuenta actuales
del producto para que el aviso lleve al mesero al lugar correcto.

## Verificación y actualización

La migración `006_notificaciones_cocina.sql` se ejecuta con `npm run migrate` o
automáticamente al reconstruir y arrancar el contenedor backend. Actualiza juntos
backend, tablet y cocina; publicar solo las pantallas no crea la tabla de avisos.

Comprobación local del 10 de diciembre de 2026: las tres vistas compilaron;
`npm test` pasó 29 pruebas. `npm run test:kitchen-notifications-ui` probó tres
Chrome con perfiles independientes: un solo Listo, aviso privado al remitente de
la ronda, carrito de otra mesa conservado, aviso tras recargar, lectura, Ver mesa
y perfil/acceso/salida en las tres vistas. Revisó anchos de 320, 390, 768 y 1024 px.
`npm run test:tablet-ui` pasó la regresión de acceso, mesas y cobro.

Las pruebas de servidor usaron HTTP, JWT y Socket.io reales con respuestas SQL
simuladas; la prueba de interfaz usó una API de prueba. No se ejecutó la migración
en una base PostgreSQL real: Docker no estaba iniciado. El flujo con base real
queda guardado en `backend/integration/order-flow.js`. La colección
`postman/collections/cocina-lista` pasó lint sin errores; el CLI está sin sesión
y no se consultaron consumidores o contratos externos.
