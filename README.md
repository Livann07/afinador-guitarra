# Mi Guitarra

App web instalable (PWA) para afinar la guitarra y sacar los acordes de tus canciones.

**Abrir la app:** https://livann07.github.io/afinador-guitarra/

- **Afinador**: detecta la cuerda que suena y dice si hay que apretarla o aflojarla.
- **Acordes**: los busca en internet, o los deduce escuchando la canción o abriendo un archivo de audio. El análisis se hace en el dispositivo; el audio no se envía a ningún sitio.
- Reconoce acordes mayores, menores y de séptima.

## Instalar

- **Android (Chrome)**: abre la app y toca «Instalar en este dispositivo».
- **iPhone (Safari)**: Compartir → Añadir a pantalla de inicio.

## Desarrollo

Son archivos estáticos, sin compilación ni dependencias.

- Probar: `python3 -m http.server` y abrir `http://localhost:8000`.
- Pruebas: `node --test`
- Al cambiar cualquier archivo, sube `VERSION` en `sw.js`; si no, quien ya tenga la app instalada seguirá con la versión anterior.
