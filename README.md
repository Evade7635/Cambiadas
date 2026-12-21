# Cambiadas

App web instalable (iPhone y Android) para llevar entre dos personas cuándo se cambiaron las toallas y las sábanas, con recordatorios diarios hasta que alguien pulse **Cambiadas**.

- `index.html`, `app.js`, `styles.css`, `sw.js`: la app (se publica con GitHub Pages).
- `config.js`: configuración pública de Firebase (pegar en el paso 5 de la guía).
- `firestore.rules`: reglas de seguridad para pegar en Firestore.
- `enviar.mjs`, `logica.mjs`, `package.json`: script que envía los avisos; lo ejecuta GitHub Actions cada 30 minutos (`.github/workflows/recordatorios.yml`).

Todo funciona en planes gratuitos (Firebase Spark + GitHub), sin tarjeta.
