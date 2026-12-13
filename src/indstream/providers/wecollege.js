'use strict';

const http = require('../http');
const util = require('../util');
const tmdb = require('../tmdb');
const streamProbe = require('../probe');

const BASE = 'https://api.wecollege.net';
const GOLDEN = 0x9e3779b9 | 0;
const MAGIC = [109, 118, 109, 49];
const LANGS = [
  'hindi', 'tamil', 'telugu', 'english', 'spanish', 'french', 'german',
  'italian', 'portuguese', 'korean', 'japanese', 'malayalam', 'kannada',
];

// Lanes that have returned live sources; queried first to keep the request count low.
const PRIMARY_LANES = ['miami', 'phoenix', 'portland', 'seattle', 'berlin'];
const PRIMARY_BATCH = 6;
const MIN_PRIMARY_SOURCES = 4;
const SEED_TTL_MS = 20000;
const SOURCE_TTL_MS = 60000;
const BLOCK_COOLDOWN_MS = 60000;
const FORBIDDEN_LIMIT = 3;
// Fallback mirrors return their playlist inline; dead nodes answer 5xx.
const AUTO_VERIFY_RE = /warmsquare\.top/i;

const seedCache = new Map();
const seedInFlight = new Map();
const sourceCache = new Map();
const sourceInFlight = new Map();

// One provider's rejected request must not silence the others.
function createThrottle() {
  return { until: 0, forbidden: 0 };
}

function blocked(throttle) {
  return !!throttle && Date.now() < throttle.until;
}

function noteStatus(throttle, status, critical) {
  if (!throttle) return;
  if (status === 429) {
    throttle.until = Date.now() + BLOCK_COOLDOWN_MS;
    throttle.forbidden = 0;
    return;
  }
  if (status === 403) {
    throttle.forbidden += 1;
    if (critical || throttle.forbidden >= FORBIDDEN_LIMIT) {
      throttle.until = Date.now() + BLOCK_COOLDOWN_MS;
      throttle.forbidden = 0;
    }
    return;
  }
  if (status >= 200 && status < 400) throttle.forbidden = 0;
}

function u32(value) {
  return value >>> 0;
}

function fmix(input) {
  let h = input | 0;
  h = h ^ (h >>> 16);
  h = Math.imul(h, 0x85ebca6b);
  h = h ^ (h >>> 13);
  h = Math.imul(h, 0xc2b2ae35);
  h = h ^ (h >>> 16);
  return h | 0;
}

function rotl(value, amount) {
  const n = amount & 31;
  return n === 0 ? value | 0 : ((value << n) | (value >>> (32 - n))) | 0;
}

function keyedFnV(value) {
  let hash = 0x811c9dc5 | 0;
  const text = String(value || '');
  for (let i = 0; i < text.length; i += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 0x1000193);
  }
  return fmix(hash);
}

function initKeystream(seed, mediaId) {
  const table = new Map();
  let n = fmix(keyedFnV(seed) ^ fmix((mediaId ^ GOLDEN) | 0));
  for (let i = 0; i < 8; i += 1) {
    const slot = u32(n) % 61;
    n = rotl((n + GOLDEN) | 0, 7 + (7 & i));
    table.set(slot, n ^ fmix(n));
    n = fmix((n + slot) | 0);
  }
  return { table: table, acc: fmix((0xa5a5a5a5 ^ n) | 0) };
}

function nextWord(ks, counter) {
  const slot = u32(ks.acc) % 61;
  const present = ks.table.has(slot);
  const r = present ? ks.table.get(slot) : 0;
  const mixed = (r ^ Math.imul(GOLDEN, counter + 1)) | 0;
  const b = ((ks.acc ^ mixed) | (ks.acc & mixed & (present ? -1 : 0))) | 0;
  const next = fmix(((rotl((b + ks.acc) | 0, 31 & slot) ^ rotl(ks.acc, 31 & (slot * 7))) + GOLDEN) | 0);
  ks.table.set(slot, next);
  ks.acc = next;
  return next;
}

function decodeBytes(payload) {
  let text = String(payload || '').trim().replace(/-/g, '+').replace(/_/g, '/');
  text = util.b64decode(text);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i) & 255;
  return bytes;
}

function utf8(bytes) {
  if (typeof TextDecoder !== 'undefined') return new TextDecoder().decode(bytes);
  let text = '';
  for (let i = 0; i < bytes.length; i += 1) text += String.fromCharCode(bytes[i]);
  return text;
}

function decrypt(payload, seed, mediaId) {
  try {
    const cipher = decodeBytes(payload);
    const ks = initKeystream(seed, mediaId | 0);
    const key = new Uint8Array(cipher.length);
    let counter = 0;
    let i = 0;
    while (i < cipher.length) {
      const word = nextWord(ks, counter++);
      if (i < cipher.length) key[i++] = word & 255;
      if (i < cipher.length) key[i++] = (word >>> 8) & 255;
      if (i < cipher.length) key[i++] = (word >>> 16) & 255;
      if (i < cipher.length) key[i++] = (word >>> 24) & 255;
    }
    for (let j = 0; j < MAGIC.length; j += 1) {
      if (j >= cipher.length || (cipher[j] ^ key[j]) !== MAGIC[j]) return '';
    }
    const plain = new Uint8Array(cipher.length - MAGIC.length);
    for (let j = MAGIC.length; j < cipher.length; j += 1) plain[j - MAGIC.length] = cipher[j] ^ key[j];
    return utf8(plain);
  } catch (error) {
    return '';
  }
}

function sources(plainText) {
  let root = null;
  try {
    root = JSON.parse(plainText);
  } catch (error) {
    return [];
  }
  const arr = root && Array.isArray(root.sources) ? root.sources : [];
  const out = [];
  arr.forEach(function (item) {
    if (!item || typeof item.url !== 'string' || item.url.indexOf('http') !== 0) return;
    out.push({
      url: item.url.replace(/\/vdb\//gi, '/vd/'),
      quality: String(item.quality || ''),
      language: String(item.language || item.audio || item.lang || item.audioLanguage || ''),
    });
  });
  return out;
}

function doubleEncode(value) {
  const once = encodeURIComponent(String(value == null ? '' : value)).replace(/\+/g, '%20');
  return encodeURIComponent(once).replace(/\+/g, '%20');
}

function buildQuery(params, seed) {
  const parts = params.map(function (pair) {
    return pair[0] + '=' + pair[1];
  });
  parts.push('enc=2');
  parts.push('seed=' + encodeURIComponent(seed));
  return parts.join('&');
}

function usableSource(source) {
  const height = util.parseHeight(source.quality);
  return height <= 0 || height >= 720;
}

function orderedLanes(lanes) {
  const list = Array.isArray(lanes) ? lanes : [];
  const seen = new Set();
  const out = [];
  PRIMARY_LANES.forEach(function (lane) {
    if (list.indexOf(lane) >= 0 && !seen.has(lane)) {
      seen.add(lane);
      out.push(lane);
    }
  });
  list.forEach(function (lane) {
    if (!seen.has(lane)) {
      seen.add(lane);
      out.push(lane);
    }
  });
  return out;
}

function pruneCache(map, ttlKey, maxSize) {
  if (map.size <= maxSize) return;
  const now = Date.now();
  map.forEach(function (value, key) {
    const at = typeof value === 'object' && value ? (value.at || value.expiresAt || 0) : 0;
    if (now - at > 1000) map.delete(key);
  });
  while (map.size > maxSize) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

async function apiRequest(net, url, headers, timeoutMs, deadline, throttle, critical, options) {
  if (blocked(throttle)) return null;
  let res = null;
  try {
    res = await net.request(url, Object.assign({ timeoutMs: timeoutMs, deadline: deadline, headers: headers }, options || {}));
  } catch (error) {
    res = null;
  }
  if (res) noteStatus(throttle, res.status, critical === true);
  return res;
}

async function getSeed(net, mediaId, headers, deadline, throttle) {
  const key = String(mediaId);
  const cached = seedCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.seed;
  if (seedInFlight.has(key)) return seedInFlight.get(key);
  const promise = (async function () {
    const res = await apiRequest(
      net,
      BASE + '/seed?mediaId=' + encodeURIComponent(mediaId),
      headers,
      5000,
      deadline,
      throttle,
      true
    );
    let seed = '';
    if (res && res.ok) {
      try { seed = (JSON.parse(res.text || '{}').seed || '').trim(); } catch (error) { seed = ''; }
    }
    if (seed) seedCache.set(key, { seed: seed, expiresAt: Date.now() + SEED_TTL_MS });
    return seed;
  })().then(function (seed) { return seed; }, function () { return ''; })
    .then(function (seed) { seedInFlight.delete(key); return seed; });
  seedInFlight.set(key, promise);
  return promise;
}

function createProvider(options) {
  const config = options || {};
  const id = config.id;
  const lanes = Array.isArray(config.lanes) ? config.lanes : [];
  const referer = config.referer || '';
  const origin = referer.replace(/\/+$/, '');
  const providerHeaders = {
    Referer: referer,
    Origin: origin,
  };
  const throttle = createThrottle();

  return {
    id: id,
    name: config.name,
    speed: config.speed || 'fast',
    supports: { movie: true, tv: true },
    raceTimeoutMs: Number(config.raceTimeoutMs) || 15000,
    toggle: config.toggle,

    async resolve(ctx) {
      const net = ctx.http || http;
      await tmdb.awaitMeta(ctx);
      const numericId = Number(ctx.tmdbId) || 0;
      const mediaId = String(ctx.tmdbId || '');
      const type = ctx.type === 'tv' || ctx.type === 'series' ? 'tv' : 'movie';
      const season = Number(ctx.season) || 1;
      const episode = Number(ctx.episode) || 1;
      if (!mediaId || (type === 'tv' && (!ctx.season || !ctx.episode))) {
        ctx.log(id + ': missing id or episode, skipping');
        return [];
      }
      const deadline = ctx.deadline || (Date.now() + (Number(ctx.timeoutMs) || 15000));
      const headers = Object.assign({ 'User-Agent': http.DEFAULT_UA }, providerHeaders);

      const meta = ctx.meta || null;
      const queryParams = [
        ['title', doubleEncode(meta && meta.title ? meta.title : '')],
        ['mediaType', type],
        ['year', meta && meta.year ? meta.year : ''],
        ['totalSeasons', String((meta && meta.seasons) || 1)],
        ['seasonId', String(type === 'tv' ? season : 1)],
        ['episodeId', String(type === 'tv' ? episode : 1)],
        ['tmdbId', mediaId],
        ['imdbId', meta && meta.imdbId ? meta.imdbId : ''],
      ];
      const cacheKey = mediaId + '|' + type + '|' + season + '|' + episode + '|' +
        (meta && meta.title ? meta.title : '') + '|' + (meta && meta.year ? meta.year : '');

      const cachedSource = sourceCache.get(cacheKey);
      if (cachedSource && Date.now() - cachedSource.at < SOURCE_TTL_MS) {
        return filterAutos(net, buildStreams(config, providerHeaders, cachedSource.sources), deadline);
      }

      let pending = sourceInFlight.get(cacheKey);
      if (!pending) {
        pending = (async function () {
          const seed = await getSeed(net, mediaId, headers, deadline, throttle);
          if (!seed) return [];
          const query = buildQuery(queryParams, seed);

          const runLanes = function (batch) {
            return http.parallelMap(batch, 6, async function (lane) {
              if (Date.now() >= deadline || blocked(throttle)) return [];
              const cipherRes = await apiRequest(
                net,
                BASE + '/' + lane + '/sources?' + query,
                headers,
                4500,
                deadline,
                throttle,
                false
              );
              if (!cipherRes || !cipherRes.ok || !cipherRes.text) return [];
              return sources(decrypt(cipherRes.text, seed, numericId));
            }).then(function (lists) {
              const flat = [];
              (lists || []).forEach(function (list) { (list || []).forEach(function (s) { flat.push(s); }); });
              return flat;
            });
          };

          const ordered = orderedLanes(lanes);
          const primary = ordered.slice(0, PRIMARY_BATCH);
          const rest = ordered.slice(PRIMARY_BATCH);
          let collected = await runLanes(primary);
          let usable = collected.filter(usableSource).length;
          if (usable < MIN_PRIMARY_SOURCES && rest.length && Date.now() < deadline && !blocked(throttle)) {
            const extra = await runLanes(rest);
            collected = collected.concat(extra);
          }
          return dedupeSources(collected);
        })().then(function (list) {
          if (list.length) sourceCache.set(cacheKey, { at: Date.now(), sources: list });
          pruneCache(sourceCache, 'at', 200);
          return list;
        }, function () { return []; }).then(function (list) {
          sourceInFlight.delete(cacheKey);
          return list;
        });
        sourceInFlight.set(cacheKey, pending);
      }

      const all = await pending;
      const out = await filterAutos(net, buildStreams(config, providerHeaders, all), deadline);
      return out;
    },

    _test: {
      decrypt: decrypt,
      sources: sources,
      doubleEncode: doubleEncode,
      buildQuery: buildQuery,
      lanes: lanes,
      referer: referer,
    },
  };
}

// The API exposes the same media under /vd/ and /vdb/; keep one copy,
// preferring the canonical /vd/ path.
function sourceKey(url) {
  return String(url || '').replace(/\/vdb\//gi, '/vd/');
}

function dedupeSources(list) {
  const seen = new Map();
  (list || []).forEach(function (item) {
    if (!item || !item.url) return;
    const key = sourceKey(item.url);
    const existing = seen.get(key);
    if (!existing) {
      seen.set(key, item);
      return;
    }
    if (/\/vdb\//i.test(existing.url) && !/\/vdb\//i.test(item.url)) seen.set(key, item);
  });
  const out = [];
  seen.forEach(function (item) { out.push(item); });
  return out;
}

async function filterAutos(net, streams, deadline) {
  return streamProbe.filterStreams(net, streams, {
    hosts: AUTO_VERIFY_RE,
    timeoutMs: 1500,
    deadline: deadline,
    concurrency: 2,
  });
}

function buildStreams(config, providerHeaders, list) {
  const out = [];
  const seenDisplay = {};
  (list || []).forEach(function (source) {
    const isDash = /\.mpd(?:[?#]|$)/i.test(source.url);
    const isHls = /\.m3u8(?:[?#]|$)/i.test(source.url);
    const height = util.parseHeight(source.quality);
    if (util.isKnownBelowFloor(height, 720)) return;
    const language = util.languageNames(source.language).join(', ') ||
      (LANGS.indexOf(source.quality.trim().toLowerCase()) >= 0
        ? util.languageLabel(source.quality)
        : '');
    const displayKey = height + '|' + language;
    if (seenDisplay[displayKey]) return;
    seenDisplay[displayKey] = true;
    out.push({
      provider: config.name,
      url: source.url,
      type: isDash ? 'dash' : isHls ? 'hls' : 'mp4',
      quality: util.qualityLabel(height),
      height: height,
      language: language,
      size: '',
      title: '',
      headers: Object.assign({ 'User-Agent': http.DEFAULT_UA }, providerHeaders),
    });
  });
  return out;
}

module.exports = {
  createProvider: createProvider,
  decrypt: decrypt,
  sources: sources,
  doubleEncode: doubleEncode,
  buildQuery: buildQuery,
  dedupeSources: dedupeSources,
  createThrottle: createThrottle,
  noteStatus: noteStatus,
  blocked: blocked,
};
