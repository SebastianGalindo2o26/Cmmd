# POS del restaurante

La rama `main` se instala en la PC del restaurante con Docker y PostgreSQL.
La rama `demo` contiene la adaptación para Vercel y datos de demostración.

## Instalación inicial de main

Necesitas Docker con contenedores Linux y Docker Compose. En la carpeta del
proyecto, copia `.env.production.example` a `.env`. En PowerShell:

```powershell
Copy-Item .env.production.example .env
notepad .env
```

Cambia `POSTGRES_PASSWORD` y `AUTH_SECRET` por valores propios. Usa al menos
32 caracteres aleatorios para `AUTH_SECRET` y conserva `AUTH_REQUIRED=true`.
Para `POSTGRES_PASSWORD`, una cadena larga de letras y números evita caracteres
que deban escaparse en la URL de conexión. Configura `BACKUP_DIR` con una ruta
válida en la PC; por ejemplo, `C:/POS/backups` en Windows.

```powershell
docker compose --env-file .env -f infra/docker-compose.yml up -d --build
docker compose --env-file .env -f infra/docker-compose.yml ps
docker compose --env-file .env -f infra/docker-compose.yml exec backend npm run admin:create
```

El último comando pregunta tu nombre, usuario y contraseña dos veces. La contraseña
no se muestra, no se recibe como argumento y se guarda mediante scrypt en la base
del restaurante. No hay usuario ni contraseña predeterminados. Si ya existe ese
usuario, el comando lo rechaza sin sobrescribirlo. Se pueden crear varios
administradores personales, por ejemplo el dueño y la persona que da soporte.
Las cuentas aparecen en **Administración → Usuarios** y estas acciones quedan
registradas en el historial. No se cargan mesas, productos ni ventas de prueba.

Abre estas direcciones:

| Pantalla | En la PC | Desde otro dispositivo en la misma red |
| --- | --- | --- |
| Meseros | `http://localhost/tablet/` | `http://IP_DE_LA_PC/tablet/` |
| Cocina | `http://localhost/kds/` | `http://IP_DE_LA_PC/kds/` |
| Administración | `http://localhost/admin/` | `http://IP_DE_LA_PC/admin/` |

Entra con el administrador creado para cargar mesas, categorías, productos y
usuarios del restaurante. En el menú del perfil puedes elegir **Gris claro** u
**Oscuro**; la preferencia se conserva en ese navegador.

## Recuperar tu acceso

Con acceso autorizado a la consola de la PC del restaurante:

```powershell
docker compose --env-file .env -f infra/docker-compose.yml exec backend npm run admin:reset
```

Indica el usuario del administrador y una contraseña nueva. Solo cambia la
contraseña de un administrador activo; no eleva roles ni reactiva cuentas.
Si la cuenta está inactiva, otro administrador puede activarla desde **Usuarios**.
También puedes crear una cuenta personal nueva mediante `admin:create`.
No hace falta desactivar la autenticación ni ejecutar el seed de desarrollo.
Restablecer la contraseña no invalida los tokens de sesión ya emitidos, que
actualmente caducan a las ocho horas.

## Reinicios y respaldos

Los contenedores tienen `restart: unless-stopped`: Docker debe iniciarse con la PC.
En Linux hay una unidad de arranque y un temporizador de respaldos. Los pasos,
la prueba de restauración y la configuración para volver a encender la PC tras
un corte están en el [manual de instalación](docs/manual-despliegue-pruebas.md).

## Desarrollo y comprobaciones

Para ejecutar herramientas directamente fuera de Docker, usa Node **22.12 o
superior**; `.nvmrc` selecciona la rama 22. Después:

```powershell
npm ci
npm test
npm run build:frontends
```

No uses `seed:dev` en una instalación real. Antes de operar, comprueba en el
equipo destino el flujo de pedidos, cobros, impresora, reinicio y restauración
de respaldos descrito en el manual.
