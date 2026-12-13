'use strict';

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const settings = require('./src/indstream/settings');
const tmdb = require('./src/indstream/tmdb');
const util = require('./src/indstream/util');
const racer = require('./src/indstream/racer');
const finalize = require('./src/indstream/finalize');
const streamProbe = require('./src/indstream/probe');
const httpLib = require('./src/indstream/http');
const styles = require('./src/indstream/styles');

const hdhub = require('./src/indstream/providers/hdhub');
const vidrift = require('./src/indstream/providers/vidrift');
const moviebox = require('./src/indstream/providers/moviebox');
const hub4k = require('./src/indstream/providers/hub4k');
const netmirror = require('./src/indstream/providers/netmirror');
const vegamovies = require('./src/indstream/providers/vegamovies');
const vidy = require('./src/indstream/providers/vidy');
const vidlink = require('./src/indstream/providers/vidlink');
const gdmirror = require('./src/indstream/providers/gdmirror');
const moviesdrive = require('./src/indstream/providers/moviesdrive');
const allanime = require('./src/indstream/providers/allanime');
const hianime = require('./src/indstream/providers/hianime');
const animeworld = require('./src/indstream/providers/animeworld');
const vidrock = require('./src/indstream/providers/vidrock');
const toonix = require('./src/indstream/providers/toonix');
const play4u = require('./src/indstream/providers/play4u');
const streamCacheModule = require('./src/indstream/cache');
const userStoreModule = require('./src/indstream/userStore');

// Identical repeat requests (navigation back and forth) reuse the last
// resolution briefly; signed links stay valid far longer than this window.
const streamCache = streamCacheModule.createTtlCache({ ttlMs: 30000, maxEntries: 400 });

// Some CDNs only serve media to requests carrying their Referer; clients that
// drop stream headers then receive an HTML page instead of a manifest. Those
// providers' streams are served through this signed proxy, which injects the
// Referer server-side and rewrites playlist URIs back through itself.
const PROXY_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const PROXY_TTL_SEC = 3600;
const PROXY_PROVIDERS = { play4u: true, gdmirror: true };

function proxySign(target, referer, exp) {
  return crypto.createHmac('sha256', PROXY_SECRET).update(target + '|' + referer + '|' + exp).digest('hex').slice(0, 32);
}

function proxyUrlFor(base, target, referer) {
  const exp = Math.floor(Date.now() / 1000) + PROXY_TTL_SEC;
  const ref = String(referer || '');
  const params = new URLSearchParams({
    u: Buffer.from(String(target), 'utf8').toString('base64url'),
    r: Buffer.from(ref, 'utf8').toString('base64url'),
    e: String(exp),
    s: proxySign(String(target), ref, exp),
  });
  return base + '/proxy/hls?' + params.toString();
}

function wrapProxiedStreams(base, streams) {
  return (streams || []).map(function (stream) {
    if (!stream || !PROXY_PROVIDERS[stream.providerId] || !stream.url) return stream;
    const referer = (stream.headers && (stream.headers.Referer || stream.headers.referer)) || '';
    return Object.assign({}, stream, { url: proxyUrlFor(base, stream.url, referer) });
  });
}

function proxyTargetOk(target) {
  let parsed;
  try { parsed = new URL(String(target || '')); } catch (e) { return false; }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host === '::1' || host.endsWith('.local')) return false;
  return !/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.|0\.)/.test(host);
}

function rewriteManifest(text, sourceUrl, referer, base) {
  return String(text).split(/\r?\n/).map(function (line) {
    const trimmed = line.trim();
    if (!trimmed) return line;
    if (trimmed.charAt(0) === '#') {
      return line.replace(/URI="([^"]+)"/g, function (whole, uri) {
        let abs = uri;
        try { abs = new URL(uri, sourceUrl).href; } catch (e) { return whole; }
        return 'URI="' + proxyUrlFor(base, abs, referer) + '"';
      });
    }
    let abs = trimmed;
    try { abs = new URL(trimmed, sourceUrl).href; } catch (e) { return line; }
    return proxyUrlFor(base, abs, referer);
  }).join('\n');
}

function passthroughHeaders(headers) {
  const out = { 'Cache-Control': 'no-store' };
  ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified'].forEach(function (k) {
    if (headers && headers[k]) out[k] = headers[k];
  });
  return out;
}

function handleProxyHls(req, res, query) {
  const target = Buffer.from(String((query && query.u) || ''), 'base64url').toString('utf8');
  const referer = Buffer.from(String((query && query.r) || ''), 'base64url').toString('utf8');
  const exp = String((query && query.e) || '');
  const sig = String((query && query.s) || '');
  const expected = proxySign(target, referer, exp);
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (!target || !proxyTargetOk(target) || !/^\d+$/.test(exp) || Number(exp) < Math.floor(Date.now() / 1000) ||
      sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('forbidden');
    return;
  }
  let current = target;
  const attempt = function (redirectsLeft) {
    const lib = current.indexOf('https:') === 0 ? https : http;
    const headers = {
      Referer: referer,
      'User-Agent': req.headers['user-agent'] || httpLib.DEFAULT_UA,
      Accept: '*/*',
      'Accept-Encoding': 'identity',
    };
    if (req.headers.range) headers.Range = req.headers.range;
    let up;
    try {
      up = lib.request(current, { headers: headers }, function (upRes) {
        const status = upRes.statusCode || 502;
        const location = upRes.headers.location;
        if (status >= 300 && status < 400 && location && redirectsLeft > 0) {
          upRes.resume();
          try { current = new URL(location, current).href; } catch (e) {
            res.writeHead(502, { 'Content-Type': 'text/plain' });
            res.end('proxy error');
            return;
          }
          attempt(redirectsLeft - 1);
          return;
        }
        const chunks = [];
        let total = 0;
        let decided = false;
        let rawMode = false;
        const flushRawHead = function () {
          if (!res.headersSent) res.writeHead(status, passthroughHeaders(upRes.headers));
          chunks.forEach(function (c) { res.write(c); });
          chunks.length = 0;
        };
        upRes.on('data', function (chunk) {
          if (rawMode) { res.write(chunk); return; }
          chunks.push(chunk);
          total += chunk.length;
          if (!decided && total >= 512) {
            decided = true;
            const isManifest = Buffer.concat(chunks).toString('utf8', 0, 512).trimStart().indexOf('#EXTM3U') === 0;
            if (!isManifest) { rawMode = true; flushRawHead(); }
          } else if (decided && total > 4194304) {
            rawMode = true;
            flushRawHead();
          }
        });
        upRes.on('end', function () {
          if (rawMode) { res.end(); return; }
          const body = Buffer.concat(chunks);
          const isManifest = body.toString('utf8', 0, Math.min(512, body.length)).trimStart().indexOf('#EXTM3U') === 0;
          if (isManifest) {
            const rewritten = rewriteManifest(body.toString('utf8'), current, referer, baseUrl(req));
            res.writeHead(200, {
              'Content-Type': 'application/vnd.apple.mpegurl',
              'Content-Length': Buffer.byteLength(rewritten),
              'Cache-Control': 'no-store',
            });
            res.end(rewritten);
          } else {
            if (!res.headersSent) res.writeHead(status, passthroughHeaders(upRes.headers));
            res.end(body);
          }
        });
        upRes.on('error', function () {
          if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' });
          res.end();
        });
      });
    } catch (error) {
      res.writeHead(502, { 'Content-Type': 'text/plain' });
      res.end('proxy error');
      return;
    }
    up.on('error', function () {
      if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' });
      res.end('proxy error');
    });
    req.on('close', function () { try { up.destroy(); } catch (e) { /* ignore */ } });
    up.end();
  };
  attempt(3);
}

const ALL_PROVIDERS = [hdhub, vidrift, moviebox, hub4k, netmirror, vegamovies, vidy, vidlink, gdmirror, moviesdrive, allanime, hianime, animeworld, vidrock, toonix, play4u];

// The default install selection; only sources with live-probe evidence belong here.
const RECOMMENDED_IDS = ['hdhub', 'vidrift', 'vegamovies', 'vidrock', 'hianime', 'animeworld', 'toonix'];

const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || '0.0.0.0';
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const userStore = userStoreModule.createUserStore({
  dir: process.env.DATA_DIR || path.join(ROOT, '.data'),
});

const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || '';
const SESSION_SECRET = process.env.SESSION_SECRET || '';
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');
const LOGIN_ENABLED = !!(GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET && SESSION_SECRET);

const DEFAULT_CFG = {
  p: RECOMMENDED_IDS.slice(),
  langs: [],
  langStrict: false,
  streamStyle: styles.DEFAULT_STYLE,
  minQuality: '720',
  resultLimit: '0',
  requestTimeout: '5',
  minSize: '0',
  maxSize: '0',
  includeDash: true,
  probeQuality: false,
  hideNonSeekable: false,
  debug: false,
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

function normalizeCfg(raw) {
  const merged = Object.assign({}, DEFAULT_CFG, raw || {});
  if (!Array.isArray(merged.p)) merged.p = DEFAULT_CFG.p.slice();
  if (!Array.isArray(merged.langs)) merged.langs = [];
  try {
    globalThis.SCRAPER_SETTINGS = JSON.stringify(merged);
    return settings.getSettings();
  } finally {
    globalThis.SCRAPER_SETTINGS = undefined;
  }
}

function encodeCfg(cfg) {
  return Buffer.from(JSON.stringify(cfg)).toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeCfg(seg) {
  try {
    if (typeof seg !== 'string' || seg.length > 8192) return null;
    const padded = seg.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((seg.length + 3) % 4);
    const obj = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    const cleaned = {};
    for (const key of Object.keys(obj)) {
      if (key !== '__proto__' && key !== 'constructor' && key !== 'prototype') cleaned[key] = obj[key];
    }
    if (Array.isArray(cleaned.p)) {
      const known = new Set(ALL_PROVIDERS.map(function (p) { return p.id; }));
      const seen = new Set();
      cleaned.p = cleaned.p.filter(function (id) {
        if (typeof id !== 'string' || !known.has(id)) return false;
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      });
    }
    return cleaned;
  } catch (e) {
    return null;
  }
}

function shortHash(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = ((h << 5) - h + str.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16);
}

const QUALITY_LABELS = {
  '2160': '4K',
  '1440': '2K',
  '1080': '1080p',
  '720': '720p',
  auto: 'Auto',
  unknown: 'Unknown',
};

function manifestName(cfg) {
  const name = typeof cfg.profileName === 'string' ? cfg.profileName.trim().slice(0, 40) : '';
  if (name) return 'IndStream · ' + name;
  const count = selectedProviders(cfg).length;
  const top = QUALITY_LABELS[normalizeCfg(cfg).qualityOrder[0]] || 'Auto';
  return 'IndStream · ' + count + ' src · ' + top;
}

function makeManifest(cfg, base, options) {
  const seed = options && options.idSeed ? options.idSeed : encodeCfg(cfg);
  return {
    id: 'com.indstream.addon.' + shortHash(seed),
    version: (function () { try { return require('./package.json').version; } catch (e) { return '0.0.0'; } })(),
    name: manifestName(cfg),
    description: 'IndStream streams for movies and series.',
    resources: ['stream'],
    types: ['movie', 'series'],
    idPrefixes: ['tt', 'tmdb:'],
    catalogs: [],
    logo: base + '/logo.png',
    behaviorHints: { configurable: true, p2p: false },
  };
}

function selectedProviders(cfg) {
  const ids = Array.isArray(cfg.p) && cfg.p.length ? cfg.p : DEFAULT_CFG.p;
  return ids.map(function (id) {
    return ALL_PROVIDERS.find(function (p) { return p.id === id; });
  }).filter(Boolean);
}

function toBool(value) {
  return value === true || value === 1 || value === '1' || value === 'true' || value === 'yes';
}

function languagePrefs(raw) {
  const langs = Array.isArray(raw && raw.langs)
    ? raw.langs.filter(function (lang) { return typeof lang === 'string' && lang.trim(); }).map(function (lang) { return lang.trim(); })
    : [];
  return { langs: langs, langStrict: toBool(raw && raw.langStrict) };
}

function configKey(cfg) {
  try {
    return crypto.createHash('sha256').update(encodeCfg(cfg || {})).digest('hex').slice(0, 16);
  } catch (error) {
    return String(JSON.stringify(cfg || {})).slice(0, 120);
  }
}

async function getStreams(mediaId, mediaType, season, episode, cfg) {
  const type = mediaType === 'series' ? 'tv' : 'movie';
  const inputId = String(mediaId == null ? '' : mediaId).trim();
  const sNum = Math.max(0, Math.trunc(Number(season) || 0));
  const eNum = Math.max(0, Math.trunc(Number(episode) || 0));
  const cacheKey = JSON.stringify([type, inputId, sNum, eNum, configKey(cfg)]);
  const dbg = cfg && cfg.debug;
  const entry = await streamCache.get(cacheKey, function () {
    return resolveStreams(mediaId, mediaType, season, episode, cfg);
  });
  if (dbg) console.log('[IndStream] cache ' + (entry.cached === true ? 'hit' : entry.cached === 'inflight' ? 'joined' : 'miss') + ' for ' + cacheKey);
  return entry.value;
}

async function resolveStreams(mediaId, mediaType, season, episode, cfg, onProviderResult) {
  const s = normalizeCfg(cfg);
  const type = mediaType === 'series' ? 'tv' : 'movie';
  const inputId = String(mediaId == null ? '' : mediaId).trim();
  const inputImdbId = tmdb.normalizeImdbId(inputId);
  const tmdbMatch = inputId.match(/^(?:tmdb:)?(\d+)$/);
  const inputTmdbId = inputImdbId ? 0 : (tmdbMatch ? Number(tmdbMatch[1]) : 0);

  const context = {
    inputId: inputId,
    tmdbId: inputTmdbId,
    imdbId: inputImdbId,
    type: type,
    season: Math.max(0, Math.trunc(Number(season) || 0)),
    episode: Math.max(0, Math.trunc(Number(episode) || 0)),
    settings: s,
    timeoutMs: s.requestTimeout * 1000,
    log: s.debug ? function (m) { console.log('[IndStream] ' + m); } : function () {},
    onProviderResult: typeof onProviderResult === 'function' ? onProviderResult : null,
  };

  if (!context.tmdbId && !context.imdbId) return [];

  const metaController = httpLib.createAbortController();
  const metadataBudgetMs = 4000;
  const metaPromise = httpLib.withTimeout(
    tmdb.resolveMeta(inputId, type, {
      deadline: Date.now() + metadataBudgetMs,
      signal: metaController ? metaController.signal : undefined,
    }),
    metadataBudgetMs,
    null,
    function () { httpLib.abort(metaController); }
  ).catch(function () { return null; }).then(function (meta) {
    if (meta) {
      context.meta = meta;
      if (!context.tmdbId && Number(meta.id)) context.tmdbId = Number(meta.id);
      if (!context.imdbId && meta.imdbId) context.imdbId = meta.imdbId;
    }
    return meta;
  });
  context.metaPromise = metaPromise;
  context.meta = null;

  const wanted = selectedProviders(cfg).filter(function (p) {
    return !p.supports || p.supports[type] !== false;
  });
  if (!wanted.length) return [];

  // Count only streams the player can actually use, so health probes do not
  // report a provider as live on sub-720p or junk links that get filtered out.
  const normalize = function (rawStream, provider, scope) {
    const stream = finalize.normalizeStream(rawStream, provider, scope);
    if (!stream) return null;
    return finalize.finalizeStreams([stream], {
      includeDash: s.includeDash,
      hideNonSeekable: s.hideNonSeekable,
      minSize: s.minSize,
      maxSize: s.maxSize,
    }).length ? stream : null;
  };
  let raw = await racer.race(wanted, context, normalize);
  if (s.probeQuality || s.hideNonSeekable) {
    raw = await httpLib.parallelMap(raw, 4, function (stream) {
      return streamProbe.probeStream(stream, { settings: s });
    });
  }
  const resultLimit = Number(s.resultLimit) || 0;
  const prefs = languagePrefs(cfg);
  const finalized = finalize.finalizeStreams(raw, {
    qualityOrder: s.qualityOrder,
    languageOrder: prefs.langs,
    langStrict: prefs.langStrict,
    includeDash: s.includeDash,
    hideNonSeekable: s.hideNonSeekable,
    minSize: s.minSize,
    maxSize: s.maxSize,
    resultLimit: 0,
    providers: wanted,
  });
  return resultLimit > 0 ? finalized.slice(0, resultLimit) : finalized;
}

const STATUS_INTERVAL_MS = 12 * 60 * 60 * 1000;
let statusSnapshot = null;
let statusInFlight = null;
let statusTimer = null;

async function checkProviderStatus() {
  const normalProbes = [
    { label: 'Inception', type: 'movie', id: '27205', season: 0, episode: 0 },
    { label: 'John Wick', type: 'movie', id: '245891', season: 0, episode: 0 },
    { label: 'Stranger Things', type: 'series', id: '66732', season: 1, episode: 1 },
  ];
  const animeProbes = [
    { label: 'Your Name', type: 'movie', id: '372058', season: 0, episode: 0 },
    { label: 'Spirited Away', type: 'movie', id: '129', season: 0, episode: 0 },
    { label: 'Attack on Titan', type: 'series', id: '1429', season: 1, episode: 1 },
  ];
  const isAnime = function (provider) {
    return Array.isArray(provider.tags) && provider.tags.some(function (tag) { return /anime/i.test(String(tag)); });
  };
  const normal = ALL_PROVIDERS.filter(function (p) { return !isAnime(p); });
  const anime = ALL_PROVIDERS.filter(isAnime);
  const providers = ALL_PROVIDERS.map(function (p) {
    return { id: p.id, name: p.name, state: 'testing', streams: 0, ms: 0 };
  });
  const byId = new Map(providers.map(function (p) { return [p.id, p]; }));
  const seen = new Map();
  const record = function (result) {
    if (!byId.has(result.id)) return;
    const s = seen.get(result.id) || { streams: 0, ms: 0, attempts: 0, errors: 0 };
    s.streams += result.streams || 0;
    s.ms += result.ms || 0;
    s.attempts += 1;
    if (result.state === 'error') s.errors += 1;
    seen.set(result.id, s);
  };
  const runGroup = function (probes, group) {
    if (!group.length) return Promise.resolve();
    const ids = group.map(function (p) { return p.id; });
    const cfg = Object.assign({}, DEFAULT_CFG, { p: ids, sourceOrder: ids, requestTimeout: '5', debug: false, resultLimit: 0 });
    return (async function () {
      for (const probe of probes) {
        try { await resolveStreams(probe.id, probe.type, probe.season, probe.episode, cfg, record); } catch (e) {}
      }
    })();
  };
  // Run groups one at a time; splitting the burst keeps both groups off each other's way.
  await runGroup(normalProbes, normal);
  await runGroup(animeProbes, anime);
  providers.forEach(function (p) {
    const s = seen.get(p.id);
    if (!s) { p.state = 'down'; return; }
    p.streams = s.streams;
    p.ms = s.attempts ? Math.round(s.ms / s.attempts) : 0;
    if (s.streams > 0) { p.state = 'live'; }
    else if (s.attempts > 0 && s.errors === s.attempts) { p.state = 'error'; }
    else { p.state = 'down'; }
  });
  const checkedAt = Date.now();
  return {
    checkedAt: checkedAt,
    nextCheckAt: checkedAt + STATUS_INTERVAL_MS,
    probes: {
      normal: normalProbes.map(function (p) { return p.label; }),
      anime: animeProbes.map(function (p) { return p.label; }),
    },
    providers: providers,
    live: providers.filter(function (p) { return p.state === 'live'; }).length,
    total: providers.length,
  };
}

function refreshProviderStatus() {
  if (statusInFlight) return statusInFlight;
  statusInFlight = checkProviderStatus().then(function (snapshot) {
    statusSnapshot = snapshot;
    return snapshot;
  }).catch(function (err) {
    console.error('provider status check failed:', err && err.message ? err.message : err);
    throw err;
  }).finally(function () {
    statusInFlight = null;
  });
  return statusInFlight;
}

function scheduleProviderStatus() {
  if (statusTimer) clearTimeout(statusTimer);
  statusTimer = setTimeout(function () {
    refreshProviderStatus().catch(function () {}).then(scheduleProviderStatus);
  }, STATUS_INTERVAL_MS);
  if (statusTimer && typeof statusTimer.unref === 'function') statusTimer.unref();
}

function sendJson(res, status, body, corsEnabled) {
  if (corsEnabled == null) corsEnabled = true;
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  if (corsEnabled) {
    headers['Access-Control-Allow-Origin'] = '*';
    headers['Access-Control-Allow-Headers'] = '*';
  }
  res.writeHead(status, headers);
  res.end(JSON.stringify(body));
}

function safeDecode(value) {
  try { return decodeURIComponent(value); } catch (e) { return ''; }
}

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  raw.split(';').forEach(function (part) {
    const idx = part.indexOf('=');
    if (idx < 0) return;
    out[part.slice(0, idx).trim()] = safeDecode(part.slice(idx + 1).trim());
  });
  return out;
}

function signValue(value) {
  return crypto.createHmac('sha256', SESSION_SECRET).update(value).digest('base64url');
}

function readSession(req) {
  if (!LOGIN_ENABLED) return null;
  const cookies = parseCookies(req);
  const raw = cookies.indstream_sess;
  if (!raw) return null;
  const idx = raw.lastIndexOf('.');
  if (idx < 0) return null;
  const payload = raw.slice(0, idx);
  const sig = raw.slice(idx + 1);
  const expected = signValue(payload);
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data || !data.exp || data.exp < Date.now()) return null;
    return data;
  } catch (e) {
    return null;
  }
}

function sanitizeConfigFromApi(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  Object.keys(raw).forEach(function (key) {
    const v = raw[key];
    if (key === 'p') {
      if (Array.isArray(v)) {
        const known = new Set(ALL_PROVIDERS.map(function (p) { return p.id; }));
        const seen = new Set();
        const picked = [];
        v.forEach(function (id) {
          if (typeof id !== 'string' || !known.has(id)) return;
          if (seen.has(id)) return;
          seen.add(id);
          picked.push(id);
        });
        out.p = picked.slice(0, 32);
      }
      return;
    }
    if (key === 'sourceOrder') {
      if (Array.isArray(v)) {
        const known = ALL_PROVIDERS.map(function (p) { return p.id; });
        const seen = new Set();
        const picked = [];
        v.forEach(function (id) {
          if (typeof id !== 'string' || !known.includes(id) || seen.has(id)) return;
          seen.add(id);
          picked.push(id);
        });
        known.forEach(function (id) { if (!seen.has(id)) picked.push(id); });
        out.sourceOrder = picked;
      }
      return;
    }
    if (key === 'langs') {
      if (Array.isArray(v)) {
        const seen = new Set();
        const picked = [];
        v.forEach(function (l) {
          if (typeof l !== 'string' || !l.trim()) return;
          const t = l.trim().slice(0, 40);
          if (seen.has(t)) return;
          seen.add(t);
          picked.push(t);
        });
        out.langs = picked.slice(0, 40);
      }
      return;
    }
    if (key === 'langStrict' || key === 'includeDash' || key === 'probeQuality' || key === 'hideNonSeekable' || key === 'debug') {
      out[key] = !!v;
      return;
    }
    if (key === 'streamStyle') {
      if (typeof v === 'string' && styles.STYLE_IDS.indexOf(v) >= 0) out.streamStyle = v;
      return;
    }
    if (key === 'qualityOrder' || key === 'qualityOff') {
      if (!Array.isArray(v)) return;
      const seen = new Set();
      const picked = [];
      v.forEach(function (item) {
        if (typeof item !== 'string' || settings.QUALITY_KEYS.indexOf(item) < 0 || seen.has(item)) return;
        seen.add(item);
        picked.push(item);
      });
      out[key] = picked;
      return;
    }
    if (key === 'minQuality') {
      const t = String(v);
      if (['0', '720', '1080'].indexOf(t) >= 0) out.minQuality = t;
      return;
    }
    if (key === 'resultLimit') {
      const t = String(v);
      if (['0', '20', '40', '80'].indexOf(t) >= 0) out.resultLimit = t;
      return;
    }
    if (key === 'requestTimeout') {
      const t = String(v);
      if (['5', '7', '10'].indexOf(t) >= 0) out.requestTimeout = t;
      return;
    }
    if (key === 'minSize' || key === 'maxSize') {
      const t = String(v);
      if (settings.SIZE_OPTIONS.indexOf(t) >= 0) out[key] = t;
      return;
    }
  });
  return out;
}

function readCfgCookie(req) {
  if (!LOGIN_ENABLED) return null;
  const raw = parseCookies(req).indstream_cfg;
  if (!raw) return null;
  const idx = raw.lastIndexOf('.');
  if (idx < 0) return null;
  const payload = raw.slice(0, idx);
  const sig = raw.slice(idx + 1);
  const expected = signValue(payload);
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    return sanitizeConfigFromApi(data);
  } catch (e) {
    return null;
  }
}

function cfgCookie(cfg, secure) {
  const sanitized = sanitizeConfigFromApi(cfg);
  const payload = Buffer.from(JSON.stringify(sanitized)).toString('base64url');
  return 'indstream_cfg=' + payload + '.' + signValue(payload) + '; Path=/; HttpOnly; SameSite=Lax' + (secure ? '; Secure' : '') + '; Max-Age=2592000';
}

function clearCfgCookie(secure) {
  return 'indstream_cfg=; Path=/; HttpOnly; SameSite=Lax' + (secure ? '; Secure' : '') + '; Max-Age=0';
}

function readBody(req, limit) {
  return new Promise(function (resolve, reject) {
    let size = 0;
    const chunks = [];
    req.on('data', function (chunk) {
      size += chunk.length;
      if (size > limit) { req.destroy(); reject(new Error('payload too large')); return; }
      chunks.push(chunk);
    });
    req.on('end', function () { resolve(Buffer.concat(chunks).toString('utf8')); });
    req.on('error', reject);
  });
}

function sessionCookie(data, secure) {
  const payload = Buffer.from(JSON.stringify(data)).toString('base64url');
  return 'indstream_sess=' + payload + '.' + signValue(payload) + '; Path=/; HttpOnly; SameSite=Lax' + (secure ? '; Secure' : '') + '; Max-Age=2592000';
}

function clearCookie(secure) {
  return 'indstream_sess=; Path=/; HttpOnly; SameSite=Lax' + (secure ? '; Secure' : '') + '; Max-Age=0';
}

function isHttpsRequest(req) {
  const h = req && req.headers['x-forwarded-proto'];
  if (typeof h === 'string' && h.trim()) return h.split(',')[0].trim().toLowerCase() === 'https';
  return String(PUBLIC_URL || '').startsWith('https://');
}
function baseUrl(req) {
  if (PUBLIC_URL) return PUBLIC_URL;
  const proto = isHttpsRequest(req) ? 'https' : 'http';
  return proto + '://' + req.headers.host;
}

function redirect(res, location, extraCookie) {
  const headers = { Location: location };
  if (extraCookie) headers['Set-Cookie'] = extraCookie;
  res.writeHead(302, headers);
  res.end();
}

function clearOauthCookie(secure) {
  return 'indstream_oauth=; Path=/; HttpOnly; SameSite=Lax' + (secure ? '; Secure' : '') + '; Max-Age=0';
}

async function handleGoogleCallback(req, res, query) {
  if (!LOGIN_ENABLED) {
    redirect(res, '/?error=disabled', clearOauthCookie(isHttpsRequest(req)));
    return;
  }
  const cookies = parseCookies(req);
  const stateCookie = cookies.indstream_oauth;
  const state = query.state || '';
  const code = query.code || '';

  if (!code || !stateCookie || stateCookie !== state) {
    redirect(res, '/?error=auth', clearOauthCookie(isHttpsRequest(req)));
    return;
  }
  try {
    const redirectUri = baseUrl(req) + '/auth/google/callback';
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(8000),
      body: new URLSearchParams({
        code: code,
        client_id: GOOGLE_CLIENT_ID,
        client_secret: GOOGLE_CLIENT_SECRET,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }).toString(),
    });
    const tokenJson = await tokenRes.json();
    if (!tokenJson || !tokenJson.access_token) {
      redirect(res, '/?error=token', clearOauthCookie(isHttpsRequest(req)));
      return;
    }
    const infoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: 'Bearer ' + tokenJson.access_token },
      signal: AbortSignal.timeout(8000),
    });
    const info = await infoRes.json();
    if (!info || !info.sub) {
      redirect(res, '/?error=profile', clearOauthCookie(isHttpsRequest(req)));
      return;
    }
    const session = {
      sub: info.sub,
      name: info.name || info.email || 'User',
      email: info.email || '',
      picture: info.picture || '',
      exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
    };
    redirect(res, '/', [clearOauthCookie(isHttpsRequest(req)), sessionCookie(session, isHttpsRequest(req))]);
  } catch (e) {
    console.error('oauth error:', e && e.message ? e.message : e);
    redirect(res, '/?error=oauth', clearOauthCookie(isHttpsRequest(req)));
  }
}

function serveStatic(req, res, filePath) {
  fs.readFile(filePath, function (err, data) {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const etag = '"' + crypto.createHash('sha1').update(data).digest('hex').slice(0, 16) + '"';
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, { ETag: etag, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
      res.end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      ETag: etag,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(data);
  });
}

async function handleRequest(req, res) {
  const u = new URL(req.url || '/', 'http://localhost');
  const pathname = u.pathname || '/';
  const query = Object.fromEntries(u.searchParams.entries());

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': '*',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end();
    return;
  }

  if (req.method !== 'GET' && req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'text/plain', 'Allow': 'GET, POST, OPTIONS', 'X-Content-Type-Options': 'nosniff' });
    res.end('Method not allowed');
    return;
  }

  if (req.method === 'POST' && pathname !== '/api/cfg') {
    res.writeHead(405, { 'Content-Type': 'text/plain', 'Allow': 'GET, POST, OPTIONS', 'X-Content-Type-Options': 'nosniff' });
    res.end('Method not allowed');
    return;
  }
  if (pathname === '/api/styles') {
    sendJson(res, 200, { default: styles.DEFAULT_STYLE, options: styles.STYLE_OPTIONS });
    return;
  }

  if (typeof pathname === 'string' && pathname.indexOf('/api/addon/') === 0) {
    const token = pathname.slice('/api/addon/'.length);
    const hit = token ? userStore.findByToken(token) : null;
    if (!hit) {
      sendJson(res, 404, { ok: false, error: 'not found' }, false);
      return;
    }
    sendJson(res, 200, {
      ok: true,
      profile: { id: hit.profile.id, name: hit.profile.name },
      cfg: sanitizeConfigFromApi(hit.profile.cfg),
    }, false);
    return;
  }

  if (pathname === '/api/status') {
    if (!statusSnapshot) {
      sendJson(res, 503, { checking: true }, false);
      return;
    }
    sendJson(res, 200, statusSnapshot, false);
    return;
  }

  if (pathname === '/api/version') {
    let pkgVersion = '1.0.0';
    try { pkgVersion = require('./package.json').version || pkgVersion; } catch (e) {}
    sendJson(res, 200, { version: pkgVersion, runtime: 'Node ' + process.version }, false);
    return;
  }

  if (pathname === '/api/style-preview') {
    const style = (query.style || styles.DEFAULT_STYLE);
    sendJson(res, 200, { samples: styles.previewSamples(style) }, false);
    return;
  }

  if (pathname === '/api/me') {
    const session = readSession(req);
    const account = session ? userStore.getAccount(session.sub) : null;
    const active = account
      ? account.profiles.find(function (profile) { return profile.id === account.activeId; }) || account.profiles[0]
      : null;
    const savedCfg = active ? sanitizeConfigFromApi(active.cfg) : (session ? readCfgCookie(req) : null);
    sendJson(res, 200, {
      signedIn: !!session,
      loginEnabled: LOGIN_ENABLED,
      user: session ? { name: session.name, email: session.email, picture: session.picture } : null,
      cfg: savedCfg,
      profiles: account ? account.profiles.map(function (profile) {
        return { id: profile.id, name: profile.name, token: profile.token, cfg: sanitizeConfigFromApi(profile.cfg) };
      }) : [],
      activeId: account ? account.activeId : null,
    }, false);
    return;
  }

  if (pathname === '/api/cfg') {
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'text/plain', 'Allow': 'POST', 'X-Content-Type-Options': 'nosniff' });
      res.end('Method not allowed');
      return;
    }
    const session = readSession(req);
    if (!session) {
      sendJson(res, 401, { ok: false, error: 'not signed in' }, false);
      return;
    }
    const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (ct !== 'application/json') {
      sendJson(res, 415, { ok: false, error: 'expected application/json' }, false);
      return;
    }
    const origin = req.headers.origin || '';
    if (origin && origin !== baseUrl(req)) {
      sendJson(res, 403, { ok: false, error: 'origin mismatch' }, false);
      return;
    }
    let body;
    try {
      body = await readBody(req, 65536);
    } catch (e) {
      sendJson(res, 413, { ok: false, error: 'payload too large' }, false);
      return;
    }
    let posted;
    try {
      posted = JSON.parse(body);
    } catch (e) {
      sendJson(res, 400, { ok: false, error: 'invalid JSON' }, false);
      return;
    }
    const cfg = sanitizeConfigFromApi(posted && posted.cfg ? posted.cfg : posted);
    let account = null;
    const postedProfiles = Array.isArray(posted && posted.profiles) ? posted.profiles.slice(0, 20) : null;
    if (postedProfiles) {
      const profiles = postedProfiles.map(function (item) {
        if (!item || typeof item !== 'object') return null;
        if (!item.cfg || typeof item.cfg !== 'object' || Array.isArray(item.cfg)) return null;
        return {
          id: typeof item.id === 'string' ? item.id.slice(0, 64) : '',
          name: typeof item.name === 'string' ? item.name.slice(0, 40) : '',
          cfg: sanitizeConfigFromApi(item.cfg),
        };
      });
      account = userStore.setAccount(session.sub, {
        profiles: profiles.filter(Boolean),
        activeId: typeof posted.activeId === 'string' ? posted.activeId : '',
      });
    }
    if (!account) {
      await userStore.set(session.sub, cfg);
      account = userStore.getAccount(session.sub);
    }
    const activeProfile = account
      ? account.profiles.find(function (profile) { return profile.id === account.activeId; }) || account.profiles[0]
      : null;
    const activeCfg = activeProfile ? sanitizeConfigFromApi(activeProfile.cfg) : cfg;
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Set-Cookie': cfgCookie(activeCfg, isHttpsRequest(req)),
    });
    res.end(JSON.stringify({
      ok: true,
      cfg: activeCfg,
      profiles: account ? account.profiles.map(function (profile) {
        return { id: profile.id, name: profile.name, token: profile.token };
      }) : [],
      activeId: account ? account.activeId : null,
    }));
    return;
  }

  if (pathname === '/auth/google') {
    if (!LOGIN_ENABLED) {
      redirect(res, '/?error=disabled');
      return;
    }
    const state = crypto.randomBytes(16).toString('hex');
    const authUrl = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
      client_id: GOOGLE_CLIENT_ID,
      redirect_uri: baseUrl(req) + '/auth/google/callback',
      response_type: 'code',
      scope: 'openid email profile',
      state: state,
      access_type: 'online',
      prompt: 'select_account',
    }).toString();
    res.writeHead(302, {
      Location: authUrl,
      'Set-Cookie': 'indstream_oauth=' + state + '; Path=/; HttpOnly; SameSite=Lax' + (isHttpsRequest(req) ? '; Secure' : '') + '; Max-Age=600',
    });
    res.end();
    return;
  }

  if (pathname === '/auth/google/callback') {
    await handleGoogleCallback(req, res, query);
    return;
  }

  if (pathname === '/auth/logout') {
    redirect(res, '/', [clearCookie(isHttpsRequest(req)), clearCfgCookie(isHttpsRequest(req))]);
    return;
  }

  if (pathname === '/logo.png') {
    serveStatic(req, res, path.join(ROOT, 'assets', 'indstream.png'));
    return;
  }

  if (pathname === '/' || pathname === '/index.html') {
    serveStatic(req, res, path.join(PUBLIC_DIR, 'index.html'));
    return;
  }

  if (pathname === '/app.js' || pathname === '/style.css') {
    serveStatic(req, res, path.join(PUBLIC_DIR, pathname.slice(1)));
    return;
  }

  if (pathname === '/proxy/hls') {
    handleProxyHls(req, res, query);
    return;
  }

  const { cfg, rest, token } = splitConfig(pathname);

  if (!cfg) {
    sendJson(res, 404, { error: 'not found' }, false);
    return;
  }

  if (rest === '/manifest.json' || rest === '/') {
    sendJson(res, 200, makeManifest(cfg, baseUrl(req), token ? { idSeed: 'u:' + token } : undefined));
    return;
  }

  if (rest === '/configure' || rest === '/configure/') {
    serveStatic(req, res, path.join(PUBLIC_DIR, 'index.html'));
    return;
  }

  const m = rest.match(/^\/stream\/(movie|series)\/(.+)\.json$/);
  if (m) {
    const parsed = util.parseStreamId(m[2]);
    if (!parsed) {
      sendJson(res, 200, { streams: [] });
      return;
    }
    try {
      const streams = await getStreams(parsed.id, m[1], parsed.season, parsed.episode, cfg);
      sendJson(res, 200, { streams: wrapProxiedStreams(baseUrl(req), streams) });
    } catch (err) {
      console.error('stream error:', err && err.message ? err.message : err);
      sendJson(res, 200, { streams: [] });
    }
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain', 'X-Content-Type-Options': 'nosniff' });
  res.end('Not found');
}

const server = http.createServer(function (req, res) {
  handleRequest(req, res).catch(function (err) {
    console.error('request error:', err && err.message ? err.message : err);
    if (!res.headersSent) {
      sendJson(res, 500, { streams: [] });
      return;
    }
    try { res.end(); } catch (e) {}
  });
});
server.headersTimeout = 30000;
// Must exceed the largest selectable provider budget (10s) plus the racer's hard-stop margin.
server.requestTimeout = 40000;
server.keepAliveTimeout = 5000;

function splitConfig(pathname) {
  if (typeof pathname !== 'string' || pathname.length > 8192) return { cfg: DEFAULT_CFG, rest: '/' };
  const parts = pathname.split('/').filter(Boolean);
  if (!parts.length) return { cfg: DEFAULT_CFG, rest: '/' };
  if (parts[0] === 'u') {
    const token = parts[1] || '';
    const hit = token ? userStore.findByToken(token) : null;
    if (!hit) return { cfg: null, rest: '/', token: token };
    const rest = '/' + parts.slice(2).join('/');
    const cfg = Object.assign({}, DEFAULT_CFG, hit.profile.cfg, { profileName: hit.profile.name });
    return { cfg: cfg, rest: rest === '/' ? '/' : rest, token: token };
  }
  const first = decodeCfg(parts[0]);
  if (first) {
    const rest = '/' + parts.slice(1).join('/');
    return { cfg: Object.assign({}, DEFAULT_CFG, first), rest: rest === '/' ? '/' : rest };
  }
  return { cfg: DEFAULT_CFG, rest: pathname };
}

server.listen(PORT, HOST, function () {
  console.log('IndStream addon listening on http://' + HOST + ':' + PORT);
  console.log('Google login: ' + (LOGIN_ENABLED ? 'enabled' : 'disabled (guest only)'));
  refreshProviderStatus().catch(function () {}).then(scheduleProviderStatus);
});