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
      if (validate && !validate(res.data)) throw new Error('halaman tidak sesuai: ' + target);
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
// Halaman dianggap benar kalau canonical/og:url-nya menyebut slug yang diminta
const samePage = (h, s) => {
  const m = String(h).match(/(?:canonical|og:url)[^>]*/gi);
  return !m || m.some(x => x.includes(s));
};

function parseCards($, root) {
  const out = [];
  const list = root ? root.find('ul li .detpost') : $(cfg.SELECTORS.cardList);
  list.each((_, el) => {
    const a = $(el).find(cfg.SELECTORS.cardLink);
    const href = a.attr('href');
    if (!href) return;
    out.push({
      title:
        $(el).find(cfg.SELECTORS.cardTitle).attr('alt') ||
        $(el).find('h2.jdlflm').text().trim(),
      slug: slugOf(href),
      url: href,
      thumb: $(el).find(cfg.SELECTORS.cardTitle).attr('src') || null,
      episode: $(el).find(cfg.SELECTORS.cardEpisode).text().trim(),
      day: $(el).find(cfg.SELECTORS.cardDay).text().trim(),
      date: $(el).find(cfg.SELECTORS.cardDate).text().trim(),
    });
  });
  return out;
}

// ==== API FUNCTIONS ====
async function home() {
  const $ = cheerio.load(await fetchHTML('/'));
  const g = $('.venz');
  return { ongoing: parseCards($, g.eq(0)), complete: parseCards($, g.eq(1)) };
}

async function ongoing(page = 1) {
  const path = page > 1 ? `/ongoing-anime/page/${page}/` : '/ongoing-anime/';
  const $ = cheerio.load(await fetchHTML(path));
  return parseCards($);
}

async function complete(page = 1) {
  const path = page > 1 ? `/complete-anime/page/${page}/` : '/complete-anime/';
  const $ = cheerio.load(await fetchHTML(path));
  return parseCards($);
}

async function search(q) {
  const $ = cheerio.load(
    await fetchHTML(`/?s=${encodeURIComponent(q)}&post_type=anime`)
  );
  const results = [];
  $(cfg.SELECTORS.searchItem).each((_, el) => {
    const a = $(el).find(cfg.SELECTORS.searchLink);
    const href = a.attr('href');
    if (!href) return;
    results.push({
      title: a.text().trim(),
      slug: slugOf(href),
      url: href,
      thumb: $(el).find(cfg.SELECTORS.searchThumb).attr('src') || null,
      genres: $(el).find(cfg.SELECTORS.searchGenre).text().trim(),
    });
  });
  return results;
}

async function anime(slug) {
  const $ = cheerio.load(await fetchHTML(`/anime/${slug}/`, h => samePage(h, slug)));
  const info = {};
  $(cfg.SELECTORS.animeInfo).each((_, el) => {
    const text = $(el).text();
    const idx = text.indexOf(':');
    if (idx === -1) return;
    info[text.slice(0, idx).trim()] = text.slice(idx + 1).trim();
  });
  const episodes = [];
  const batch = [];
  $('.episodelist').each((_, box) => {
    const head = $(box).find('.monktit').text().toLowerCase();
    $(box).find('ul li a').each((_, el) => {
      const href = $(el).attr('href');
      if (!href) return;
      const item = { title: $(el).text().trim(), slug: slugOf(href), url: href };
      if (head.includes('batch') || href.includes('/batch/') || href.includes('/lengkap/'))
        batch.push({ resolusi: item.title, url: href });
      else if (!episodes.some(e => e.slug === item.slug)) episodes.push(item);
    });
  });
  const genres = $('.infozingle a[href*="/genres/"]').map((_, el) => $(el).text().trim()).get();
  if (!episodes.length) {
    $('a[href*="/episode/"]').each((_, el) => {
      const href = $(el).attr('href');
      const sl = slugOf(href);
      if (sl && !episodes.some(e => e.slug === sl))
        episodes.push({ title: $(el).text().trim() || sl, slug: sl, url: href });
    });
  }
  const clean = x => (x || '').replace(/\s*Subtitle Indonesia.*/i, '').trim();
  return {
    title: info.Judul || clean($('.jdlrx h1').text()) || clean($('h1').first().text()),
    info,
    genres,
    sinopsis: $(cfg.SELECTORS.animeSinopsis).text().trim() || $('meta[property="og:description"]').attr('content') || '',
    thumb: $(cfg.SELECTORS.animeThumb).attr('src') || $('meta[property="og:image"]').attr('content') || null,
    episodes,
    batch,
  };
}

async function episode(slug) {
  const $ = cheerio.load(await fetchHTML(`/episode/${slug}/`, h => samePage(h, slug)));
  const servers = [];
  $(cfg.SELECTORS.episodeServers).each((_, el) => {
    const token = $(el).attr('data-content');
    if (!token) return;
    servers.push({
      kualitas: ($(el).closest('ul').attr('class') || '').replace(/^m/, ''),
      server: $(el).text().trim(),
      token,
    });
  });
  const downloads = [];
  $(cfg.SELECTORS.episodeDownloads).each((_, el) => {
    const resolusi = $(el).find('strong').text().trim();
    const links = [];
    $(el)
      .find('a')
      .each((_, a) => {
        const href = $(a).attr('href');
        if (href) links.push({ host: $(a).text().trim(), url: href });
      });
    downloads.push({ resolusi, links });
  });
  return {
    title: $(cfg.SELECTORS.episodeTitle).text().trim(),
    iframe: $(cfg.SELECTORS.episodeIframe).attr('src') || null,
    prev: $('.flir a').filter((_, a) => /prev/i.test($(a).text())).attr('href') || null,
    next: $('.flir a').filter((_, a) => /next/i.test($(a).text())).attr('href') || null,
    animeUrl: $('.flir a').filter((_, a) => /see all|semua/i.test($(a).text())).attr('href') || null,
    servers,
    downloads,
  };
}

async function schedule() {
  const $ = cheerio.load(await fetchHTML('/jadwal-rilis/'));
  const data = {};
  $(cfg.SELECTORS.scheduleGroup).each((_, el) => {
    const hari = $(el).find('h2').text().trim();
    if (!hari) return;
    data[hari] = [];
    $(el)
      .find('ul li a')
      .each((_, a) => {
        const href = $(a).attr('href');
        if (href) data[hari].push({ title: $(a).text().trim(), url: href });
      });
  });
  return data;
}

async function genre(slug, page = 1) {
  const path =
    page > 1 ? `/genres/${slug}/page/${page}/` : `/genres/${slug}/`;
  const $ = cheerio.load(await fetchHTML(path));
  return parseCards($);
}

async function resolveServer(token) {
  let p;
  try { p = JSON.parse(Buffer.from(token, 'base64').toString()); } catch { throw new Error('token tidak valid'); }
  const key = 'srv:' + token;
  if (cache.has(key)) return cache.get(key);
  const domain = healthyDomains()[0];
  const headers = { ...buildHeaders(domain), 'Content-Type': 'application/x-www-form-urlencoded', 'X-Requested-With': 'XMLHttpRequest' };
  const viaProxy = !!cfg.PROXY_TEMPLATE;
  const post = async body => {
    const target = domain + '/wp-admin/admin-ajax.php';
    const url = viaProxy ? cfg.PROXY_TEMPLATE.replace('/fetch?', '/post?').replace('{url}', encodeURIComponent(target)) : target;
    const h = viaProxy ? { 'Content-Type': 'application/x-www-form-urlencoded' } : headers;
    return (await axios.post(url, new URLSearchParams(body).toString(), { headers: h, timeout: cfg.TIMEOUT_MS })).data;
  };
  const n = await post({ action: cfg.NONCE_ACTION });
  const r = await post({ ...p, nonce: n.data, action: cfg.SERVER_ACTION });
  const src = cheerio.load(Buffer.from(r.data, 'base64').toString())('iframe').attr('src');
  if (!src) throw new Error('iframe server tidak ditemukan');
  const out = { url: src };
  cache.set(key, out);
  return out;
}

module.exports = { raw: fetchHTML, resolveServer, home, ongoing, complete, search, anime, episode, schedule, genre }; 
