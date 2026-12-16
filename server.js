'use strict';

// Nabz Bazar API + static server. Requires Node.js 18+.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '0.0.0.0';
const UPSTREAM_TIMEOUT_MS = 10000;
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT = 90;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon'
};

const cache = new Map();
const requestCounts = new Map();
const HISTORY_SYMBOLS = new Set(['USD_IRR_FREE', 'GOLD_18K_IRR']);
const MAX_CACHE_ENTRIES = 100;

function sendJson(res, status, data, headers = {}) {
  res.writeHead(status, { 'Content-Type': MIME['.json'], ...headers });
  res.end(JSON.stringify(data));
}

async function cachedJson(key, url, ttl) {
  const now = Date.now();
  const previous = cache.get(key);
  if (previous && now - previous.savedAt < ttl) {
    return { data: previous.data, stale: false };
  }

  try {
    const response = await fetch(url, {
      headers: { accept: 'application/json', 'user-agent': 'NabzBazar/2.0' },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)
    });
    if (!response.ok) throw new Error('upstream_status_' + response.status);
    const data = await response.json();

    if (cache.size >= MAX_CACHE_ENTRIES && !cache.has(key)) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey) cache.delete(oldestKey);
    }
    cache.set(key, { data, savedAt: now });
    return { data, stale: false };
  } catch (error) {
    // Serve the last known good snapshot during a provider outage.
    if (previous) return { data: previous.data, stale: true };
    throw error;
  }
}

function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data:; connect-src 'self' https://api.coingecko.com https://raw.githubusercontent.com; " +
    "font-src 'self' data:; manifest-src 'self'; worker-src 'self'; base-uri 'self'; object-src 'none'");
  res.setHeader('Cache-Control', 'no-store');
}

function isRateLimited(req) {
  const now = Date.now();
  if (requestCounts.size > 5000) {
    for (const [address, entry] of requestCounts) {
      if (now - entry.startedAt >= RATE_WINDOW_MS) requestCounts.delete(address);
    }
  }
  const ip = req.socket.remoteAddress || 'unknown';
  const entry = requestCounts.get(ip);
  if (!entry || now - entry.startedAt >= RATE_WINDOW_MS) {
    requestCounts.set(ip, { startedAt: now, count: 1 });
    return false;
  }
  entry.count += 1;
  return entry.count > RATE_LIMIT;
}

const server = http.createServer(async (req, res) => {
  applySecurityHeaders(res);

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return sendJson(res, 405, { error: 'روش درخواست پشتیبانی نمی‌شود.' });
  }

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    return sendJson(res, 400, { error: 'مسیر درخواست نامعتبر است.' });
  }

  if (pathname.startsWith('/api/') && isRateLimited(req)) {
    return sendJson(res, 429, { error: 'تعداد درخواست‌ها بیش از حد مجاز است؛ کمی بعد دوباره تلاش کنید.' }, {
      'Retry-After': '60'
    });
  }

  try {
    if (pathname === '/api/health') {
      return sendJson(res, 200, {
        app: 'Nabz Bazar',
        status: 'ok',
        version: '2.0.0',
        providers: ['CoinGecko', 'Iran Market Data'],
        stockIndex: 'not-configured',
        timestamp: new Date().toISOString()
      });
    }

    let result;
    if (pathname === '/api/markets') {
      result = await cachedJson('markets',
        'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,tether,solana&vs_currencies=usd&include_24hr_change=true&include_last_updated_at=true',
        45_000);
    } else if (pathname === '/api/iran-markets') {
      result = await cachedJson('iran-markets',
        'https://raw.githubusercontent.com/iran-market/iran-market.github.io/main/data/popular.json',
        300_000);
    } else {
      const history = pathname.match(/^\/api\/history\/([A-Z0-9_]+)$/);
      const chart = pathname.match(/^\/api\/chart\/(bitcoin|ethereum|tether|solana)$/);

      if (history && HISTORY_SYMBOLS.has(history[1])) {
        result = await cachedJson('history-' + history[1],
          'https://raw.githubusercontent.com/iran-market/iran-market.github.io/main/data/history/' + history[1] + '.json',
          3_600_000);
      } else if (chart) {
        result = await cachedJson('chart-' + chart[1],
          'https://api.coingecko.com/api/v3/coins/' + chart[1] + '/market_chart?vs_currency=usd&days=7',
          90_000);
      }
    }

    if (result) {
      return sendJson(res, 200, result.data, {
        'X-Data-Stale': result.stale ? 'true' : 'false'
      });
    }

    if (pathname.startsWith('/api/')) {
      return sendJson(res, 404, { error: 'مسیر API پیدا نشد.' });
    }

    let filePath = pathname === '/' ? '/index.html' : pathname;
    if (filePath.includes('\0')) return sendJson(res, 400, { error: 'مسیر نامعتبر است.' });

    const absolutePath = path.resolve(ROOT, '.' + filePath);
    if (absolutePath !== ROOT && !absolutePath.startsWith(ROOT + path.sep)) {
      return sendJson(res, 403, { error: 'دسترسی غیرمجاز است.' });
    }

    fs.readFile(absolutePath, (error, content) => {
      if (error) {
        return sendJson(res, error.code === 'ENOENT' ? 404 : 500,
          { error: error.code === 'ENOENT' ? 'صفحه یا فایل پیدا نشد.' : 'خواندن فایل ممکن نشد.' });
      }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(absolutePath).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': path.basename(absolutePath) === 'index.html' ? 'no-cache' : 'public, max-age=3600'
      });
      if (req.method === 'HEAD') return res.end();
      res.end(content);
    });
  } catch (error) {
    const isTimeout = error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    sendJson(res, 502, {
      error: isTimeout
        ? 'منبع داده در زمان مقرر پاسخ نداد.'
        : 'دریافت اطلاعات از منبع بازار ناموفق بود.'
    });
  }
});

server.headersTimeout = 15_000;
server.requestTimeout = 20_000;
server.keepAliveTimeout = 5_000;

server.listen(PORT, HOST, () => {
  console.log('Nabz Bazar listening on http://' + HOST + ':' + PORT);
});

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
