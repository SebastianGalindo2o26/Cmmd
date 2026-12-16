# Demostración compartida para Vercel

## Empaquetar desde Windows con Node antiguo

Desde una descarga nueva de la rama demo, ejecuta `npm ci` y después
`npm run package:demo`. Si tu Node es 22.5.1, el segundo comando obtiene un Node
22 compatible mediante `npm exec` y lo utiliza para compilar y empaquetar.
Requiere Internet la primera vez, utiliza la caché de npm y no cambia la
instalación global. Los avisos EBADENGINE durante `npm ci` pueden seguir
apareciendo mientras el Node global sea antiguo; el empaquetado usa el compatible.
Si no se puede descargar, el comando explica que hay que actualizar Node.

`npm audit fix` actualiza dependencias, no Node. Usa el lockfile de esta rama,
ya corregido, en lugar de repetir `npm audit fix --force`. Se verificó el
empaquetado iniciándolo con Node 22.5.1 y npm 10.8.2, 64 pruebas automáticas y
el procesamiento de imagen de sharp actualizado. La auditoría npm reportó 0
vulnerabilidades al realizar esta actualización. El ZIP se genera en
`artifacts/ccmm-demo-vercel.zip`.

## Correcciones de reintentos y consumo

Vercel usa Node **22.x** mediante `engines.node`; para compilar localmente con
Node 22 se exige **22.12.0 o superior**. `.nvmrc` selecciona la rama 22; los comandos
de build/empaquetado preparan un runtime compatible si el local es antiguo,
antes de borrar la salida. Configuración del
repositorio: Other, `npm ci`, `npm run build:demo`, salida `demo-dist` y variable
de servidor `DEMO_DATABASE_URL`. El paquete portable conserva salida `public`.

Los reintentos con la misma clave, incluso si devuelven `null`, ya no repiten
auditoría, eventos ni revisión. La consulta de revisión lee únicamente metadatos
sin bloquear la fila. Las pantallas operativas consultan cada 3 s con actividad
reciente y cada 12 s en reposo; se pausan ocultas/sin Internet y esperan entre
6 y 60 s ante fallos. La portada hace una comprobación inicial y al volver a ella,
sin consultas periódicas. Estas frecuencias reducen consultas; no eliminan las
invocaciones de Vercel ni garantizan un importe de consumo.

Para comprobar la conexión real, configura `DEMO_DATABASE_URL` en el entorno o
en `.env.demo.local` y ejecuta `npm run check:demo-db`. Solo hace SELECT: no crea
tablas, modifica ventas ni reinicia la demo. No imprime la cadena de conexión.
La comprobación local encontró la variable ausente; no acredita la configuración
remota de Vercel ni una conexión real con Neon.

La API y los datos ficticios siguen públicos y compartidos; reiniciar afecta a
todos y conserva su confirmación. No se incorporó autenticación ni se separaron
sesiones. En main se revisaron `backend/src/idempotency.js`, las rutas de órdenes
y retiro de mesas: no usa la caché `responses` de demo. Las operaciones de órdenes
con reintento guardan objetos; retirar mesas no inserta auditoría. No se encontró
el fallo concreto de resultados `null` allí. Esto no implica idempotencia general
para todas las escrituras de catálogo. No se modificó main.

Referencias: [requisitos de Vite](https://vite.dev/guide/) y
[versiones Node en Vercel](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions).

Verificación: 31 pruebas de motor, HTTP, reintentos concurrentes, temporizadores
simulados y configuración; 19 aserciones Postman contra preview local y recorrido
con tres Chrome sobre el paquete portable. Compilación ejecutada con Node 24.14.0
en este equipo; los límites 22.5.1/22.12.0 se comprobaron mediante el validador.
SQL de producción revisado con cliente simulado, sin conexión real a Neon. Postman
está sin sesión, por lo que no se consultaron contratos o consumidores externos.

La demo permite elegir **Gris claro / Oscuro** desde **Perfil → Apariencia**.
La elección se guarda en cada dispositivo y los campos para escribir permanecen
claros. Tablet, Administración y KDS comparten la preferencia de ese navegador.
Detalles y comprobaciones: [apariencia-demo.md](../docs/apariencia-demo.md).

La rama `demo` permite probar el flujo desde **iPad, PC y otros dispositivos**.
Tablet, cocina y administración usan la misma base de datos ficticios y se
actualizan cada 3 segundos con actividad reciente y cada 12 en reposo. Todos
deben abrir el mismo despliegue; no necesitan compartir navegador ni red Wi-Fi.

Esta versión está preparada en el repositorio. No se ha desplegado ni creado
una base de datos en la cuenta del usuario.

## Subir una carpeta o ZIP a Vercel

Para descargar el código completo, selecciona la rama `demo` en GitHub y usa
**Code → Download ZIP**. Extrae el ZIP y sube el contenido de `Cmmd-demo`, donde
están juntos `package.json`, `vercel.json`, `api/` y `scripts/`. Para esta forma
de desplegar, la salida es **demo-dist**, como define el `vercel.json` de la raíz.

Si subes archivos manualmente, genera el paquete autónomo desde la raíz de esta
rama. Incluye las pantallas ya compiladas, una sola definición de dependencias
y la función API con todos sus archivos:

```sh
npm run package:demo
```

El comando genera **la carpeta completa** `artifacts/ccmm-demo-vercel` y el ZIP
`artifacts/ccmm-demo-vercel.zip`, listo para subir. El ZIP usa rutas con `/` para
ser compatible con la extracción en Linux/Vercel.

En el ZIP, `package.json`, `vercel.json`, `api/`, `server/`, `shared/`, `scripts/`
y `public/` quedan directamente en la raíz. No subir solo `demo/`, `demo-dist/`
o `public/`, porque no incluyen el conjunto necesario para la API compartida.

Configuración **del paquete autónomo**: preset **Other**, Root Directory vacío
o raíz, Install Command `npm ci`, Build Command `npm run build:demo`, Output
Directory **`public`**. Su `vercel.json` ya contiene esos valores. Solo instala
el cliente PostgreSQL; no necesita Vite, esbuild ni sus scripts de instalación.
El paso de build valida los archivos y la importación de la función de API.

La variable `DEMO_DATABASE_URL` sigue siendo necesaria en Vercel. No se incluye
su valor en el ZIP ni se valida una base real durante la generación del paquete.

Si aparece `Missing script: build:demo`, el `package.json` que está usando Vercel
no es el esperado. Comprueba el directorio raíz y que no se haya subido otra
versión. En el paquete autónomo el nombre esperado es `ccmm-demo-vercel`.
[Directorio raíz y compilación en Vercel](https://vercel.com/docs/builds/configure-a-build).

Comprobación del 9 de diciembre de 2026: ZIP extraído fuera del repositorio;
`npm ci --offline` instaló 14 paquetes, `npm run build:demo` validó frontend y API,
y Chrome con dos perfiles independientes recorrió el flujo compartido usando
los archivos extraídos. No se ejecutó un despliegue ni una conexión Neon real.
El código del generador está en la rama; los archivos generados en `artifacts/`
no se guardan en Git.

## Preparación de Vercel (cuando se autorice desplegar)

Los siguientes valores corresponden a la **importación del repositorio completo**;
esa compilación produce `demo-dist`. El paquete autónomo de arriba usa `public`.

1. Importa `SebastianGalindo2o26/Cmmd`, rama `demo`, raíz del repositorio,
   preset **Other**. Para el dominio principal de ese proyecto, selecciona
   `demo` como Production Branch.
2. En **Storage**, conecta una base PostgreSQL **de prueba**, por ejemplo Neon.
   Puedes usar también una instancia PostgreSQL de pruebas que ya tengas.
3. En **Settings → Environment Variables**, agrega `DEMO_DATABASE_URL` con la
   cadena de conexión PostgreSQL de esa base. Con Neon utiliza la conexión
   agrupada (pooled) y conserva `sslmode=require`. Habilita la variable para
   el entorno de Vercel que vayas a probar (Production o Preview).
   Esta variable es exclusivamente del servidor: no lleva prefijo `VITE_`.
4. `vercel.json` define `npm ci`, `npm run build:demo`, `demo-dist` y la
   función `api/demo.mjs`. Al desplegar, esa función crea su tabla de ejemplo
   en la primera petición. No se requieren migraciones del POS real.
5. Abre la misma URL desde todos los dispositivos:
   - iPad/mesero: `https://TU-DEMO.vercel.app/tablet/`
   - PC/cocina: `https://TU-DEMO.vercel.app/kds/`
   - Administración: `https://TU-DEMO.vercel.app/admin/`

Si falta la variable o la base no responde, la pantalla muestra el error y no
continúa con una copia local desconectada. Los permisos de acceso al despliegue
de Vercel deben permitir entrar a quienes harán la prueba.

Referencias oficiales:
[funciones Node](https://vercel.com/docs/functions/runtimes/node-js),
[Storage](https://vercel.com/docs/marketplace-storage),
[conexiones agrupadas de Neon](https://neon.com/docs/connect/connection-pooling).
Contrato, transacciones, errores e idempotencia: [shared-api.md](shared-api.md).

## Probar localmente

```sh
npm ci
npm run build:demo
npm run preview:demo
```

Abre `http://127.0.0.1:4173` desde dos navegadores diferentes. El preview sin
variables comparte un repositorio en memoria dentro del proceso Node; se borra
al detenerlo. **Ese modo no se utiliza en Vercel**.

Para comprobar PostgreSQL localmente, copia `.env.demo.example` a
`.env.demo.local`, configura una base de pruebas y ejecuta:

```sh
node --env-file=.env.demo.local scripts/serve-demo.mjs
```

El acceso está preparado como administrador demo. Para probar el formulario:
`admin_demo` / `demo1234`. También existen `mesero_demo`, `mesero2_demo`,
`cocina_demo` y `cajero_demo`, con la misma clave ficticia. La demo no guarda las contraseñas
que los visitantes escriban al crear o editar usuarios.

Para probar los avisos por mesero, abre dos tablets en navegadores o perfiles
distintos. En la burbuja superior derecha cierra sesión e inicia con un mesero
diferente en cada uno. Envía una ronda y pulsa **Listo** en cocina: solo aparece
en la campana del remitente, a la izquierda del perfil. El aviso y su lectura
persisten al recargar. Administración y KDS también tienen burbuja de sesión.
Si la demo conserva datos anteriores, los avisos se incorporan sin borrar cuentas;
el segundo mesero se puede crear desde Usuarios o aparece al reiniciar los ejemplos.

## Alcance

- Ocho mesas iniciales configurables, catorce productos, menús de desayuno y
  almuerzo/cena, extras y comandas de ejemplo.
- Rondas, botón Listo en cocina, avisos por remitente, pagos simulados, catálogo, correcciones, caja,
  reportes y auditoría compartidos entre dispositivos.
- Cambios serializados en una transacción con bloqueo de fila en PostgreSQL.
  Los reintentos con la misma clave no duplican productos ni pagos.
- Sin Socket.io: consulta HTTP de revisión, recuperación al volver a la pantalla
  y reconexión al recuperar Internet.
- «Reiniciar demo» restaura los ejemplos **para todos los dispositivos**. Cambia
  la generación para rechazar peticiones viejas; las pantallas conectadas recargan.
- La sesión ficticia y el carrito que aún no se ha enviado son propios de cada
  dispositivo. Para operar y compartir datos se necesita conexión.
- Los cobros y tickets son simulados. No se procesa dinero ni se imprime.
- El endpoint es público y permite recorrer las operaciones de demostración:
  no introducir datos ni ventas reales. No utilizar la base del restaurante.
- No se registra service worker en la compilación de demo.

## Comprobaciones reproducibles

- `npm run test:demo`: motor, HTTP real, dos instancias de función sobre un
  repositorio de prueba compartido, peticiones concurrentes, reintentos, pagos,
  reinicio, generación anterior, límites y errores. Verifica también el uso
  de commit/rollback y bloqueo de fila con un cliente PostgreSQL simulado.
- `npm run test:demo-ui`: tres procesos Chrome con perfiles independientes,
  sin cookies ni almacenamiento común. Prueba Listo directo, aviso solo al remitente,
  lectura persistente, Ver mesa, campana junto al perfil, tablet → cocina →
  cobro → reporte actualizado en otra PC, persistencia, reinicio remoto,
  errores de conexión y anchos de 320, 390, 768 y 1280 px. Usa HTTP y el motor
  reales, con repositorio en memoria para no necesitar credenciales externas.
- `postman collection run postman/collections/demo-compartida --env-var base_url=http://127.0.0.1:4173`:
  lecturas y rechazos reutilizables contra el preview.
- `npm test` y `npm run test:tablet-ui`: regresión del modo normal.

Estas comprobaciones locales no prueban una instancia Neon ni un despliegue
real de Vercel. Esa validación requiere conectar la base de pruebas y autorizar
el despliegue. Postman no tiene sesión de cuenta; no se consultaron consumidores
ni contratos externos al repositorio.

Verificación del 8 de diciembre de 2026: 38 pruebas del repositorio y la demo
aprobadas; compilaciones normal y demo correctas; 11 aserciones de Postman contra
la API local y recorrido Chrome con dos perfiles independientes aprobados.
Las pruebas HTTP y de navegador usaron el repositorio de prueba en memoria;
el contrato de transacciones PostgreSQL se comprobó con cliente simulado.

Actualización del 10 de diciembre de 2026: se aplicaron por separado los cambios
de cocina, campana, perfil y limpieza de main, sin fusionar las ramas. Pasaron
29 pruebas del modo normal, 19 del motor/API demo y 15 aserciones de Postman
contra el preview local. Las compilaciones normal y demo, la validación del
paquete portable y ambos recorridos de navegador fueron correctos. El recorrido
demo usó tres perfiles independientes y se repitió contra el paquete portable;
el modo normal comprobó JWT y Socket.io con una API de prueba. No se desplegó en
Vercel ni se comprobó Neon real; la demo siguió usando el repositorio en memoria.

Actualización del 11 de diciembre de 2026: Administración permite agregar y
quitar mesas libres conservando las ventas. Al repetir un número retirado se
reactiva su mesa. El selector Desayuno / Almuerzo-cena aparece sobre categorías
en tablet y catálogo; cada producto puede asignarse a uno o ambos menús desde
su formulario. Cambiar menú conserva el carrito. Los datos anteriores se adaptan
sin reiniciar cuentas; sus productos permanecen en Almuerzo/cena. Los ejemplos
nuevos incluyen dos desayunos y bebidas en ambos menús.

Pasaron 33 pruebas del modo normal, 22 de la demo, 18 aserciones Postman del
preview local, la compilación de ambos modos y la validación del paquete Vercel.
Dos Chrome verificaron gestión de mesas, asignación de productos y carrito mixto
con Socket.io real y API de prueba; tres Chrome probaron la demo con su API real
y repositorio en memoria. No se ejecutó la migración en PostgreSQL real ni se
desplegó Vercel. El modo normal requiere la migración 007; la API Vercel actualiza
su estado ficticio automáticamente. Detalles: [mesas-menus.md](../docs/mesas-menus.md).
