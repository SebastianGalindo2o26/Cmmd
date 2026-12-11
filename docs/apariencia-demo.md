# Apariencia de la demo

La rama demo ofrece Gris claro y Oscuro desde Perfil → Apariencia en tablet,
Administración y KDS. La portada usa la apariencia elegida al volver a ella.
La preferencia se conserva al recargar, cambiar de área o reiniciar los ejemplos.
Se guarda en el dispositivo; cambiarla no cambia otras tablets ni modifica datos.
Las pestañas del mismo navegador y origen comparten la elección.

El modo claro usa fondos y paneles grises. El oscuro usa tonos carbón y conserva
campos claros con texto oscuro para distinguir dónde escribir. Los colores de
mesas libres/ocupadas, avisos y estados siguen diferenciados en ambos modos.
Cocina empieza en oscuro si todavía no se ha elegido apariencia; tablet,
Administración y portada empiezan en gris claro.

La paleta está en `shared/theme.css`, la persistencia en `shared/theme.js` y el
selector React en `shared/AppearancePicker.jsx`. KDS utiliza el mismo controlador
y estilos con su interfaz Alpine. No requiere cambios de servidor ni migraciones.

`npm run test:demo-ui` comprueba ambas apariencias en tres Chrome con perfiles
independientes, campos legibles, persistencia tras recargar/cambiar de área y
reiniciar datos, además del recorrido de mesas, menús, cocina, avisos y cobro.
Guarda capturas para revisión en `artifacts/appearance/`, fuera de Git. Usa HTTP
real y un repositorio de prueba en memoria. No acredita un despliegue Vercel.

Este cambio se aplica exclusivamente a demo; main conserva su apariencia anterior.
