require('dotenv').config();

const num = (v, d) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : d;
};
const list = (v, d) =>
  v ? v.split(',').map(s => s.trim()).filter(Boolean) : d;

module.exports = {
  PORT: num(process.env.PORT, 3000),
  NODE_ENV: process.env.NODE_ENV || 'development',

  TIMEOUT_MS: num(process.env.TIMEOUT_MS, 15000),
  MAX_RETRIES: num(process.env.MAX_RETRIES, 3),
  RETRY_BASE_DELAY_MS: num(process.env.RETRY_BASE_DELAY_MS, 400),
  MAX_REDIRECTS: num(process.env.MAX_REDIRECTS, 5),
  CACHE_TTL_MS: num(process.env.CACHE_TTL_MS, 5 * 60 * 1000),
  CACHE_MAX_ITEMS: num(process.env.CACHE_MAX_ITEMS, 800),
  DOMAIN_COOLDOWN_MS: num(process.env.DOMAIN_COOLDOWN_MS, 60 * 1000),

  RATE_LIMIT_WINDOW_MS: num(process.env.RATE_LIMIT_WINDOW_MS, 60 * 1000),
  RATE_LIMIT_MAX: num(process.env.RATE_LIMIT_MAX, 60),

  API_KEY: process.env.API_KEY || null,
  ALLOWED_ORIGINS: list(process.env.ALLOWED_ORIGINS, ['*']),

  DOMAINS: list(process.env.DOMAINS, [
    'https://otakudesu.blog',
    'https://otakudesu.cloud',
    'https://otakudesu.love',
  ]),

  PROXY_TEMPLATE: process.env.PROXY_TEMPLATE || null,
  NONCE_ACTION: process.env.NONCE_ACTION || 'aa1208d27f29ca340c92c66d1926f13f',
  SERVER_ACTION: process.env.SERVER_ACTION || '2a3505c93b0035d3f455df82bf976b84',

  USER_AGENTS: [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3 Safari/605.1.15',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:123.0) Gecko/20100101 Firefox/123.0',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3 Mobile/15E148 Safari/604.1',
  ],

  HEADERS: {
    Accept:
      'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
    'Accept-Encoding': 'gzip, deflate, br',
    Connection: 'keep-alive',
    'Upgrade-Insecure-Requests': '1',
    'Cache-Control': 'no-cache',
    Pragma: 'no-cache',
  },

  SELECTORS: {
    cardList: '.venz ul li .detpost',
    cardLink: '.thumb a',
    cardTitle: '.thumb img',
    cardEpisode: '.epz',
    cardDay: '.epztipe',
    cardDate: '.newnime',
    searchItem: '.chivsrc li',
    searchLink: 'h2 a',
    searchThumb: 'img',
    searchGenre: '.set',
    animeInfo: '.infozingle p',
    animeSinopsis: '.sinopc',
    animeThumb: '.fotoanime img',
    animeEpisodes: '.episodelist ul li a',
    animeBatch: '.batchlink ul li a',
    episodeTitle: 'h1.posttl',
    episodeIframe: '.responsive-embed-stream iframe',
    episodeServers: '.mirrorstream ul li a',
    episodeDownloads: '.download ul li',
    scheduleGroup: '.kglist321',
  },
}; 
