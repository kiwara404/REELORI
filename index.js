// Untuk jalan lokal / VPS. Di Vercel dipakai api/index.js
const app = require('./app');
const cfg = require('./config');
const server = app.listen(cfg.PORT, () => console.log(`Animora jalan di http://localhost:${cfg.PORT}`));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('SIGINT', () => server.close(() => process.exit(0)));
process.on('unhandledRejection', e => console.error('[unhandled]', e));
