# Demostración para Vercel

Esta rama ofrece una presentación estática del POS. Usa las pantallas reales de
tablet, cocina y administración con un motor de datos ficticios en el navegador.
No requiere PostgreSQL, Docker, variables secretas, impresora ni un backend.

## Publicar

1. Importa `SebastianGalindo2o26/Cmmd` en Vercel y selecciona la rama `demo`.
2. Usa la raíz del repositorio como Root Directory y el preset **Other**.
3. `vercel.json` configura `npm ci`, `npm run build:demo` y la salida `demo-dist`.
4. Si quieres que la URL principal muestre esta versión, selecciona `demo` como
   Production Branch en ese proyecto de Vercel. No cambies la rama del POS real.
5. No agregues `DATABASE_URL`, claves del restaurante ni URLs de APIs reales.

La salida contiene `/` (presentación), `/tablet/`, `/kds/` y `/admin/`.
Vercel sirve archivos estáticos; no hay funciones ni servidor WebSocket.
Configuración: https://vercel.com/docs/project-configuration/vercel-json

## Probar localmente

```sh
npm ci
npm run build:demo
npm run preview:demo
```

Abre `http://127.0.0.1:4173`. Acceso ya preparado como administrador demo.
Si pruebas el formulario, usa `admin_demo` / `demo1234` (también hay
`mesero_demo`, `cocina_demo` y `cajero_demo`, con la misma contraseña de prueba).
Los usuarios creados durante la demo usan esa misma clave ficticia. Las
contraseñas escritas en el formulario de usuarios no se conservan.

## Alcance

- Menú de 12 productos, extras, ocho mesas y comandas de ejemplo.
- Tomar rondas, enviar a cocina, avanzar estados y simular pagos parciales o completos.
- Catálogo, usuarios ficticios, cuentas, correcciones, caja, reportes y auditoría.
- Datos persistidos en `localStorage`, separados de la sesión y cola del POS real.
- Comunicación entre pestañas del mismo origen y perfil de navegador. Las
  pestañas usan BroadcastChannel, con actualización alternativa por storage;
  Web Locks serializa las operaciones cuando está disponible.
- Cada navegador/dispositivo tiene su propia demostración. Abrir tablet en un
  teléfono y cocina en otra computadora no sincroniza sus datos.
- «Reiniciar demo» restaura los ejemplos y avisa a las otras pestañas abiertas.
- Los cobros no procesan dinero; los tickets no imprimen ni envían nada por red.
- No se registran service workers en esta compilación. El modo normal conserva
  el servidor y comportamiento del POS, pero no se publica en Vercel.

No usar esta versión para atender pedidos o registrar ventas reales. Las
validaciones y sesiones simuladas permiten mostrar el flujo; no sustituyen las
garantías del backend transaccional de producción.

## Verificación

`npm run test:demo` comprueba el motor de ejemplos; `npm run test:demo-ui`
recorre las pantallas compiladas con Chrome (ajusta `CHROME_PATH` si hace falta).
Este último inicia únicamente un servidor de archivos estáticos y comprueba el
envío entre pestañas, cocina, cobro, reportes, persistencia y reinicio, sin
solicitudes a `/api` ni conexiones Socket.io. También comprueba anchos de 320,
390, 768 y 1280 px. `npm test` y `npm run test:tablet-ui` verifican el modo normal.
