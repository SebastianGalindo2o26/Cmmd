# Paquete para subir a Vercel

Descarga [ccmm-demo-vercel.zip](ccmm-demo-vercel.zip) y sube ese archivo completo.
Contiene la demo compilada y la API compartida; es el paquete probado de la rama
`demo`, no el ZIP general del repositorio.

Configuración: preset **Other**, raíz del paquete, instalación `npm ci`,
compilación `npm run build:demo` y salida **public**. Configura en Vercel
`DEMO_DATABASE_URL` con la conexión PostgreSQL de prueba. El ZIP no contiene claves.

Para generar una versión nueva: ejecuta `npm run package:demo`, verifica el
paquete y copia `artifacts/ccmm-demo-vercel.zip` a esta carpeta antes de subirlo.
