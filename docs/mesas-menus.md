# Mesas y menús

Administración incluye una sección Mesas para agregar o quitar mesas libres.
Quitar una mesa la retira de la operación; conserva las cuentas y reportes. Al
agregar de nuevo su número se reactiva esa misma mesa. Las mesas ocupadas no se
pueden retirar. El cambio se comunica a las tablets sin borrar su ronda actual.

Cada producto puede pertenecer a Desayuno, Almuerzo/cena o ambos. Administración
permite asignarlo al crear o editar el producto. Un selector sobre las categorías
filtra el catálogo en Administración y tablet. Cambiar menú conserva la mesa y
el carrito: una cuenta puede incluir productos de ambos menús.

Contrato compatible con clientes anteriores:

- `GET /api/mesas` devuelve solo mesas activas.
- `POST /api/mesas { numero }` crea o reactiva una mesa libre y devuelve 201.
  Un número activo repetido devuelve 409. Solo administrador.
- `DELETE /api/mesas/:id` retira una mesa libre, devuelve 204 y conserva su
  historial. Si está ocupada o tiene cuenta abierta devuelve 409; inexistente
  devuelve 404. Repetir sobre una mesa retirada devuelve 204. Solo administrador.
- Las mesas retiradas no admiten nuevas órdenes ni movimientos hacia ellas.
  Para reabrir una cuenta pagada en una mesa retirada, hay que reactivarla antes.
- `GET /api/productos` y las respuestas individuales incluyen `menus`, un array
  no vacío de `desayuno` y/o `almuerzo_cena`. `?menu=` filtra por pertenencia;
  valores desconocidos devuelven 400.
- POST/PUT de productos admiten ese array, sin valores repetidos. Sin `menus`,
  POST asigna Almuerzo/cena y PUT conserva la asignación anterior. Vacío o valores
  desconocidos devuelven 400. Solo administrador puede escribir.
- Los cambios de mesas emiten `mesa_actualizada`; productos y categorías emiten
  `catalogo_actualizado`, después del commit. Las tablets recuperan el catálogo
  al volver a la pantalla o reconectarse.

La migración `007_mesas_menus.sql` agrega las columnas y asigna los productos
existentes a Almuerzo/cena. Ejecutar `npm run migrate` al actualizar el servidor.
No altera precios, cuentas, pagos ni productos ya pedidos.

Verificación local del 11 de diciembre de 2026: compilación de las tres pantallas,
33 pruebas automáticas, regresión de cocina y avisos, y recorrido de dos Chrome
para menús/mesas a 320, 390, 768 y 1280 px. Se comprobó carrito mixto conservado,
producto en ambos menús, cambios de Administración reflejados en tablet y bloqueo
de quitar mesas ocupadas. Pruebas HTTP con SQL simulado e interfaz con API de
prueba y Socket.io real. La colección `postman/collections/mesas-menus` pasó lint.
Docker no estaba iniciado: la migración queda pendiente de ejecutar en PostgreSQL
real; estas comprobaciones no verifican un despliegue del restaurante.
