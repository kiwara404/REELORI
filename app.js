const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const path = require('path');
const cfg = require('./config');
// SITE=la -> parser otakudesu.la (butuh DOMAINS=https://otakudesu.la); default = otakudesu.show
const sc = require(process.env.SITE === 'la' ? './scraper-la' : './scraper');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(cors({ origin: cfg.ALLOWED_ORIGINS.includes('*') ? true : cfg.ALLOWED_ORIGINS, methods: ['GET'] }));

const api = express.Router();
api.use(rateLimit({ windowMs: cfg.RATE_LIMIT_WINDOW_MS, max: cfg.RATE_LIMIT_MAX, standardHeaders: true, legacyHeaders: false }));
api.use((req, res, next) => {
  if (!cfg.API_KEY || req.path === '/' || req.path === '/health') return next();
  if ((req.query.key || req.header('x-api-key')) === cfg.API_KEY) return next();
  res.status(401).json({ ok: false, error: 'API key salah/kosong' });
});
api.use((req, res, next) => {
  res.set('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
  next();
});

const wrap = fn => (req, res, next) => fn(req, res).catch(next);
const slug = s => typeof s === 'string' && /^[a-z0-9-]+$/i.test(s) && s.length < 200;
const pg = v => (parseInt(v, 10) > 0 ? parseInt(v, 10) : 1);
const bad = (res, m) => res.status(400).json({ ok: false, error: m });

api.get('/', (req, res) => res.json({ ok: true, endpoints: ['/home', '/ongoing?page=', '/complete?page=', '/search?q=', '/anime/:slug', '/episode/:slug', '/server?token=', '/schedule', '/genre/:genre?page='] }));
api.get('/health', (req, res) => res.json({ ok: true, uptime: process.uptime() }));
api.get('/home', wrap(async (req, res) => res.json({ ok: true, data: await sc.home() })));
api.get('/ongoing', wrap(async (req, res) => res.json({ ok: true, page: pg(req.query.page), data: await sc.ongoing(pg(req.query.page)) })));
api.get('/complete', wrap(async (req, res) => res.json({ ok: true, page: pg(req.query.page), data: await sc.complete(pg(req.query.page)) })));
api.get('/search', wrap(async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 100);
  if (!q) return bad(res, 'q wajib diisi');
  res.json({ ok: true, query: q, results: await sc.search(q) });
}));
api.get('/anime/:slug', wrap(async (req, res) => {
  if (!slug(req.params.slug)) return bad(res, 'slug tidak valid');
  res.json({ ok: true, ...(await sc.anime(req.params.slug)) });
}));
api.get('/episode/:slug', wrap(async (req, res) => {
  if (!slug(req.params.slug)) return bad(res, 'slug tidak valid');
  res.json({ ok: true, ...(await sc.episode(req.params.slug)) });
}));
api.get('/server', wrap(async (req, res) => {
  const t = String(req.query.token || '');
  if (!/^[A-Za-z0-9+/=_-]{8,2000}$/.test(t)) return bad(res, 'token tidak valid');
  res.json({ ok: true, ...(await sc.resolveServer(t)) });
}));
api.get('/schedule', wrap(async (req, res) => res.json({ ok: true, data: await sc.schedule() })));
api.get('/genre/:genre', wrap(async (req, res) => {
  if (!slug(req.params.genre)) return bad(res, 'genre tidak valid');
  res.json({ ok: true, data: await sc.genre(req.params.genre, pg(req.query.page)) });
}));
api.get('/debug', wrap(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const p = String(req.query.path || '/');
  if (!/^\/[A-Za-z0-9\/_?=&.%-]{0,200}$/.test(p)) return bad(res, 'path tidak valid');
  const html = String(await sc.raw(p));
  const i = Math.max(html.indexOf('<body'), 0);
  res.json({
    ok: true, length: html.length,
    title: (html.match(/<title>([^<]*)/i) || [])[1],
    canonical: (html.match(/rel=["']canonical["'][^>]*/i) || [])[0],
    has: { infozingle: /infozingle/.test(html), sinopc: /sinopc/.test(html), episodelist: /episodelist/.test(html), episodeLinks: (html.match(/\/episode\//g) || []).length },
    actions: [...new Set(html.match(/[a-f0-9]{32}/g) || [])].slice(0, 10),
    mirror: (html.match(/data-content="[^"]{0,80}/) || [])[0],
    sample: html.slice(i, i + 1200),
  });
}));
api.use((req, res) => res.set('Cache-Control', 'no-store').status(404).json({ ok: false, error: 'Endpoint tidak ditemukan' }));

app.use('/api', api);
app.use(express.static(path.join(__dirname, 'public')));
app.use((err, req, res, next) => {
  console.error('[ERR]', req.method, req.path, '-', err?.message);
  if (res.headersSent) return next(err);
  res.status(502).set('Cache-Control', 'no-store').json({ ok: false, error: err?.message || 'Terjadi kesalahan' });
});

module.exports = app;
