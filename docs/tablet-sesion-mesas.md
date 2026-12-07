# Mesas y acceso en tablet/celular

La tablet consulta `GET /api/auth/config` antes de mostrar el área de trabajo.
Respuesta pública 200: `{ "auth_required": true }` (o `false`, según el servidor).
Con autenticación obligatoria, una sesión ausente o vencida lleva a una pantalla
de acceso; los errores de credenciales aparecen dentro del formulario. En modo
sin autenticación se indica ese modo y el acceso con cuenta es opcional.

Seleccionar una mesa libre solo prepara una ronda local. La tablet abre la
orden al enviar los primeros productos. Cambiar de mesa o descartar una ronda
vacía no ocupa la mesa. Para enviar una primera ronda hace falta conexión;
si no se pudo abrir la orden, los productos permanecen en el carrito.

`POST /api/ordenes/:id/liberar-vacia` permite a mesero, cajero o admin recuperar
una mesa con una orden abierta vacía. No requiere cuerpo. Devuelve 200 con
`{ id, mesa_id, estado: "cancelada" }`. Conserva la orden y registra auditoría.
Repetir la petición sobre esa misma orden cancelada vacía devuelve 200 sin
modificar una nueva orden de la mesa. Emite `mesa_actualizada` para actualizar
las tablets. Devuelve 400 para IDs inválidos, 404 para órdenes inexistentes,
409 si hay cualquier producto, pago, total distinto de cero o la cuenta está
pagada o fusionada, y 401/403 según la autenticación y el rol. La comprobación y liberación
se ejecutan bajo bloqueo de la orden, para impedir liberar una cuenta mientras
otra tablet le agrega productos. Las cuentas con historial de anulaciones se
corrigen desde administración.

Verificación del frontend: `npm run build --workspace tablet-app` y
`npm run test:tablet-ui` (Chrome real, API simulada). Los casos de servidor con
PostgreSQL real se guardan en `backend/integration/operations-flow.js` y requieren
la base exclusiva `pos_operations_test`, según el README.

Comprobación local del 7 de diciembre de 2026: compilación de tablet correcta,
21 pruebas del repositorio aprobadas (incluye HTTP y middleware reales con
cliente de BD simulado) y regresión en Chrome con API simulada a 320, 390, 768
y 1024 px. Postman validó 15 solicitudes sin errores ni advertencias. No se
ejecutó la integración PostgreSQL: Docker no está iniciado y no se encontró
una instancia local de pruebas. Postman no tiene sesión de cuenta; no se
consultaron consumidores ni contratos fuera del repositorio. Esta comprobación
no incluye instalación ni pruebas en la PC del restaurante.

La tablet ofrece «Liberar mesa vacía» solamente para una orden guardada sin
productos, pagos ni carrito local. El servidor vuelve a comprobar esas condiciones.
