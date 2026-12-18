const axios = require('axios');
const cheerio = require('cheerio');
const { LRUCache } = require('lru-cache');
const cfg = require('./config');

const cache = new LRUCache({ max: cfg.CACHE_MAX_ITEMS, ttl: cfg.CACHE_TTL_MS });
const inflight = new Map();
const deadUntil = new Map();

const sleep = ms => new Promise(r => setTimeout(r, ms));
const rand = a => a[Math.floor(Math.random() * a.length)];
const slugOf = url => (url ? url.split('/').filter(Boolean).pop() || null : null);

function healthyDomains() {
  const now = Date.now();
  const alive = cfg.DOMAINS.filter(d => (deadUntil.get(d) || 0) <= now);
  return alive.length ? alive : cfg.DOMAINS;
}

function buildHeaders(domain) {
  return {
    'User-Agent': rand(cfg.USER_AGENTS),
    Referer: domain + '/',
    ...cfg.HEADERS,
  };
}

function isDomainError(e) {
  if (!e) return false;
  const s = e.response?.status;
  return (
    !s ||
    s >= 500 ||
    s === 403 ||
    s === 429 ||
    e.code === 'ECONNABORTED' ||
    e.code === 'ENOTFOUND' ||
    e.code === 'ECONNRESET'
  );
}

async function doFetch(path, validate) {
  let lastErr;
  for (let attempt = 0; attempt < cfg.MAX_RETRIES; attempt++) {
    const domains = healthyDomains();
    const domain = domains[attempt % domains.length];
    try {
      const target = domain + path;
      const res = await axios.get(
        cfg.PROXY_TEMPLATE ? cfg.PROXY_TEMPLATE.replace('{url}', encodeURIComponent(target)) : target,
        {
        headers: cfg.PROXY_TEMPLATE ? {} : buildHeaders(domain),
        timeout: cfg.TIMEOUT_MS,
        maxRedirects: cfg.MAX_REDIRECTS,
        decompress: true,
        validateStatus: s => s >= 200 && s < 400,
      });
      if (validate && !validate(res.data)) throw new Error('halaman tidak sesuai dari ' + domain);
      deadUntil.delete(domain);
      cache.set(path, res.data);
      return res.data;
    } catch (e) {
      if (isDomainError(e)) deadUntil.set(domain, Date.now() + cfg.DOMAIN_COOLDOWN_MS);
      lastErr = e;
      if (attempt < cfg.MAX_RETRIES - 1) {
        await sleep(cfg.RETRY_BASE_DELAY_MS * (attempt + 1));
      }
    }
  }
  throw new Error(
    `Fetch gagal setelah ${cfg.MAX_RETRIES} percobaan: ${lastErr?.message || 'unknown'}`
  );
}

async function fetchHTML(path, validate) {
  if (cache.has(path)) return cache.get(path);
  if (inflight.has(path)) return inflight.get(path);

  const p = doFetch(path, validate);
  inflight.set(path, p);
  try {
    return await p;
  } finally {
    inflight.delete(path);
  }
}

// ==== PARSER ====
// ===== Parser untuk situs bertema Animestream (otakudesu.la) =====
const txt = el => (el.text() || '').replace(/\s+/g, ' ').trim();
const abs = u => { try { return new URL(u, cfg.DOMAINS[0]).href; } catch { return null; } };
const EP_RE = /-episode-(\d+)/;
const serieSlug = s => (s || '').replace(/-episode-.*$/, '');
const cleanTitle = t => (t || '').replace(/\s*Episode\s*\d+.*$/i, '').replace(/\s*Subtitle Indonesia.*/i, '').trim();
const SIDE = 'header,nav,aside,footer,#sidebar,.sidebar';

function imgOf(el) {
  const i = el.find('img').first();
  const u = i.attr('data-lazy-src') || i.attr('data-src') || i.attr('src') || '';
  return !u || u.startsWith('data:') ? null : u.replace(/\?resize=.*$/, '');
}

function _cards($) {
  const out = [], seen = new Set();
  $('a[href]').each((_, el) => {
    const a = $(el), href = a.attr('href') || '', title = a.attr('title') || '';
    if (!/subtitle indonesia/i.test(title) || !EP_RE.test(href) || a.closest(SIDE).length) return;
    const eslug = slugOf(href), slug = serieSlug(eslug);
    if (seen.has(slug)) return;
    seen.add(slug);
    const t = txt(a);
    out.push({
      title: cleanTitle(title), slug, episodeSlug: eslug, thumb: imgOf(a),
      episode: (t.match(/Ep\s*\d+/i) || [''])[0],
      day: (t.match(/(\d+\s+\w+\s+ago)\s*$/) || ['', ''])[1],
      date: '', completed: /^Completed/i.test(t), url: abs(href),
    });
  });
  return out;
}

function _series($) {
  const map = new Map();
  $('a[href*="/series/"]').each((_, el) => {
    const a = $(el), m = (a.attr('href') || '').match(/\/series\/([^/?#]+)\/?$/);
    if (!m || a.closest(SIDE).length) return;
    const cur = map.get(m[1]) || { title: '', slug: m[1], thumb: null, episode: '', day: '', url: abs(a.attr('href')) };
    cur.title = cur.title || cleanTitle(a.attr('title') || txt(a));
    cur.thumb = cur.thumb || imgOf(a);
    map.set(m[1], cur);
  });
  return [...map.values()].filter(x => x.title);
}

const pageUrl = (base, p, qs) => (p > 1 ? `${base}page/${p}/` : base) + qs;
const list = async (path) => _series(cheerio.load(await fetchHTML(path)));

async function home() {
  const all = _cards(cheerio.load(await fetchHTML('/')));
  return { ongoing: all.filter(c => !c.completed), complete: all.filter(c => c.completed) };
}
const ongoing = (p = 1) => list(pageUrl('/series/', p, '?status=ongoing&type=&order=update'));
const complete = (p = 1) => list(pageUrl('/series/', p, '?status=completed&type=&order=update'));
const genre = (g, p = 1) => list(pageUrl(`/genres/${g}/`, p, ''));

async function search(q) {
  const $ = cheerio.load(await fetchHTML('/?s=' + encodeURIComponent(q)));
  const r = _series($);
  return r.length ? r : _cards($);
}

async function anime(slug) {
  const $ = cheerio.load(await fetchHTML(`/series/${slug}/`, h => h.includes('/series/' + slug)));
  const title = cleanTitle(txt($('h1').first())) || cleanTitle($('meta[property="og:title"]').attr('content'));
  const poster = $('img').filter((_, e) => {
    const u = $(e).attr('data-lazy-src') || $(e).attr('data-src') || $(e).attr('src') || '';
    return /uploads\/\d{4}\//.test(u) && !/logo|icon/i.test(u);
  }).first();
  const thumb = $('meta[property="og:image"]').attr('content') || (poster.length ? (poster.attr('data-lazy-src') || poster.attr('data-src') || poster.attr('src')).replace(/\?resize=.*$/, '') : null);
  const sinopsis = $('.entry-content[itemprop="description"], [itemprop="description"]').text().trim() ||
    $('.entry-content p').map((_, p) => txt($(p))).get().join('\n\n') ||
    $('meta[name="description"]').attr('content') || '';

  const info = {};
  $('.spe span, .infox span').each((_, el) => {
    const m = txt($(el)).match(/^([A-Za-z ]{2,20}):\s*(.+)$/);
    if (m && !info[m[1].trim()]) info[m[1].trim()] = m[2].trim();
  });
  const body = txt($('body'));
  for (const k of ['Status', 'Studio', 'Released', 'Season', 'Type']) {
    if (info[k]) continue;
    const m = body.match(new RegExp(k + ':\\s*([^:]{1,60}?)(?=\\s+(?:Status|Studio|Released|Season|Type|Casts|Duration)\\s*:|$)'));
    if (m) info[k] = m[1].trim();
  }
  info['Tanggal Rilis'] = info.Released;
  info.Judul = title;

  const genres = $('a[href*="/genres/"]').filter((_, a) => !/^View all series/i.test($(a).attr('title') || '') && !$(a).closest(SIDE).length)
    .map((_, a) => txt($(a))).get();

  const episodes = [], seen = new Set();
  const collect = strict => $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') || '').replace(/[?#].*$/, '');
    const s = slugOf(href);
    if (!s || !EP_RE.test(s) || seen.has(s)) return;
    if (strict ? !s.startsWith(slug + '-episode-') : $(el).closest(SIDE).length) return;
    seen.add(s);
    const n = +(s.match(EP_RE)[1]);
    episodes.push({ title: 'Episode ' + n, slug: s, url: href, n });
  });
  collect(true);
  if (!episodes.length) collect(false);
  episodes.sort((a, b) => b.n - a.n);
  return { title, info, genres: [...new Set(genres)], sinopsis, thumb, episodes, batch: [] };
}

function _srcFrom(v) {
  if (!v) return null;
  if (/^(https?:)?\/\//.test(v)) return abs(v);
  try {
    const h = Buffer.from(v, 'base64').toString('utf8');
    const m = h.match(/src=["']([^"']+)/i);
    if (m) return abs(m[1]);
    if (/^(https?:)?\/\//.test(h.trim())) return abs(h.trim());
  } catch {}
  return null;
}

async function episode(slug) {
  const $ = cheerio.load(await fetchHTML(`/${slug}/`, h => h.includes(slug)));
  const iframe = $('iframe').map((_, f) => $(f).attr('src') || $(f).attr('data-lazy-src') || $(f).attr('data-src')).get()
    .find(u => u && /^(https?:)?\/\//.test(u) && !/facebook|disqus|histats|google/i.test(u)) || null;
  const servers = [];
  $('select.mirror option, .mirror option').each((_, el) => {
    const url = _srcFrom($(el).attr('value'));
    if (url) servers.push({ kualitas: '', server: txt($(el)), url });
  });
  const links = [];
  $('a[href]').each((_, a) => {
    const href = $(a).attr('href') || '';
    if (/^download/i.test(txt($(a))) && /^https?:/.test(href) && !/facebook|twitter/.test(href))
      try { links.push({ host: new URL(href).hostname.replace(/^www\./, ''), url: href }); } catch {}
  });
  const nav = t => $('a').filter((_, a) => new RegExp('^' + t + '$', 'i').test(txt($(a)))).first().attr('href') || null;
  return {
    title: txt($('h1').first()), iframe: iframe ? abs(iframe) : null, servers,
    prev: nav('prev'), next: nav('next'), animeUrl: nav('all episodes'),
    downloads: links.length ? [{ resolusi: 'Download', links }] : [],
  };
}

async function schedule() { return {}; }
async function resolveServer(token) {
  const url = _srcFrom(token);
  if (!url) throw new Error('token tidak valid');
  return { url };
}

module.exports = { raw: fetchHTML, resolveServer, home, ongoing, complete, search, anime, episode, schedule, genre };
