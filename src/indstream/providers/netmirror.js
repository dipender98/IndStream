'use strict';

const http = require('../http');
const util = require('../util');
const tmdb = require('../tmdb');

const BASE = 'https://net78.cc';
const PLAY_REFERER = 'https://videodownloader.site/';
const INDIAN_DUBS = ['Hindi', 'Tamil', 'Telugu', 'Malayalam', 'Kannada', 'Bengali', 'Punjabi', 'Gujarati', 'Marathi', 'Urdu'];
const MIN_HEIGHT = 720;
const MIN_STREAM_BYTES = 10 * 1024 * 1024;
const TOKEN_TTL_MS = 10 * 60 * 1000;
const tokenCache = {};

module.exports = {
  id: 'netmirror',
  name: 'NetMirror',
  speed: 'fast',
  supports: { movie: true, tv: true },
  raceTimeoutMs: 5000,
  toggle: {
    key: 'sourceNetmirror',
    label: 'NetMirror',
    description: 'Mirror catalogue with native dub variants per title.',
  },

  async resolve(ctx) {
    const net = ctx.http || http;
    const type = ctx.type;
    const season = Number(ctx.season) || 0;
    const episode = Number(ctx.episode) || 0;
    if (type === 'tv' && (season <= 0 || episode <= 0)) return [];
    if (!ctx.tmdbId) await tmdb.awaitMeta(ctx);
    const id = String(ctx.tmdbId || '');
    if (!id) {
      ctx.log('netmirror: missing tmdb id, skipping');
      return [];
    }

    const embedPath = type === 'tv'
      ? '/api/embed-tmdb/' + id + '?type=tv&se=' + season + '&ep=' + episode
      : '/api/embed-tmdb/' + id + '?type=movie&se=1&ep=1';
    const watchPath = type === 'tv'
      ? '/watch-tmdb/' + id + '?type=tv&se=' + season + '&ep=' + episode
      : '/watch-tmdb/' + id + '?type=movie';
    const variantsPath = type === 'tv'
      ? '/api/variants-tmdb/tv/' + id + '?se=' + season + '&ep=' + episode
      : '/api/variants-tmdb/movie/' + id;
    const reqHeaders = { Referer: BASE + '/', 'User-Agent': http.DEFAULT_UA };

    const deadline = ctx.deadline || Date.now() + (ctx.timeoutMs || 10000);
    // The upstream edge sometimes serves an intercept page to unlucky callers;
    // retry each endpoint independently on fresh requests within the deadline.
    // A failed variants lookup must not silently drop dub languages.
    const variantsPromise = fetchJsonRetry(net, BASE + variantsPath, reqHeaders, deadline, 2500, 4,
      function (root) { return Array.isArray(root.variants); });

    let token = cachedToken(id);
    if (!token) token = await fetchEmbedToken(net, id, watchPath, reqHeaders, deadline, false);

    async function loadEmbeds(et) {
      const etQuery = et ? '&et=' + encodeURIComponent(et) : '';
      const defaultPromise = fetchEmbedJson(net, BASE + embedPath + etQuery, reqHeaders, deadline);
      const dubs = dubSpecs(await variantsPromise);
      const dubRoots = dubs.length
        ? await http.parallelMap(dubs, Math.min(12, Math.max(4, dubs.length)), function (d) {
            const dubUrl = BASE + embedPath + '&dub=' + encodeURIComponent(d.sid) + '&dubdp=' + encodeURIComponent(d.dp) + etQuery;
            return fetchEmbedJson(net, dubUrl, reqHeaders, deadline).catch(function () { return null; });
          })
        : [];
      const defaultRoot = await defaultPromise;
      return {
        defaultRoot: defaultRoot,
        dubResults: dubRoots.map(function (root, i) { return streamsOf(root, dubs[i].label); }),
        needToken: isNeedToken(defaultRoot) || dubRoots.some(isNeedToken),
      };
    }

    let loaded = await loadEmbeds(token);
    if (loaded.needToken && Date.now() < deadline - 800) {
      const fresh = await fetchEmbedToken(net, id, watchPath, reqHeaders, deadline, true);
      if (fresh && fresh !== token) loaded = await loadEmbeds(fresh);
    }

    const out = [];
    const seen = {};
    const defaultRoot = loaded.defaultRoot;
    const captions = captionsOf(defaultRoot);
    const dubResults = loaded.dubResults;

    const groups = [streamsOf(defaultRoot, '')].concat(dubResults);
    groups.forEach(function (items) {
      items.forEach(function (s) {
        const key = s.url.split('?')[0];
        const prev = seen[key];
        if (!prev) {
          seen[key] = s;
          return;
        }
        if (!prev.language && s.language) seen[key] = s;
      });
    });
    Object.keys(seen).forEach(function (key) {
      const s = seen[key];
      if (captions.length) s.subtitles = captions;
      s.provider = module.exports.name;
      s.headers = { Referer: PLAY_REFERER, 'User-Agent': http.DEFAULT_UA };
      out.push(s);
    });
    return out;
  },
};

function parseJson(text) {
  if (!text) return null;
  const t = String(text);
  if (t.indexOf('<') === 0 || t.indexOf('<meta') === 0) return null;
  try {
    return JSON.parse(t);
  } catch (error) {
    return null;
  }
}

// GET JSON with fresh retries within the deadline; null when nothing valid arrived.
async function fetchJsonRetry(net, url, reqHeaders, deadline, timeoutMs, attempts, isValid) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (Date.now() >= deadline) break;
    let json = null;
    try {
      json = parseJson(await net.getText(url, { timeoutMs: timeoutMs, headers: reqHeaders, deadline: deadline }));
    } catch (error) {
      json = null;
    }
    if (json && isValid(json)) return json;
    if (Date.now() >= deadline - 300) break;
    if (attempt < attempts - 1) await util.sleep(120 + Math.floor(Math.random() * 260));
  }
  return null;
}

// The watch page carries a short-lived embed token the embed endpoint requires.
function embedToken(html) {
  const match = String(html || '').match(/data-et=["']([^"']+)["']/);
  if (!match) return '';
  return match[1].replace(/&amp;/g, '&').trim();
}

function cachedToken(id) {
  const hit = tokenCache[id];
  if (!hit) return '';
  if (Date.now() - hit.at >= TOKEN_TTL_MS) {
    delete tokenCache[id];
    return '';
  }
  return hit.et;
}

function clearTokenCache() {
  Object.keys(tokenCache).forEach(function (key) { delete tokenCache[key]; });
}

async function fetchEmbedToken(net, id, watchPath, reqHeaders, deadline, force) {
  if (!force) {
    const hit = cachedToken(id);
    if (hit) return hit;
  }
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (Date.now() >= deadline) break;
    let et = '';
    try {
      const tokenTimeout = Math.min(4000, Math.max(700, deadline - Date.now()));
      et = embedToken(await net.getText(BASE + watchPath, { timeoutMs: tokenTimeout, headers: reqHeaders, deadline: deadline }));
    } catch (error) {
      et = '';
    }
    if (et) {
      tokenCache[id] = { et: et, at: Date.now() };
      return et;
    }
    if (Date.now() >= deadline - 300) break;
    if (attempt < 1) await util.sleep(120 + Math.floor(Math.random() * 260));
  }
  return '';
}

function isNeedToken(root) {
  return !!(root && root.needToken === true);
}

// One retry on flaky replies; a needToken reply returns at once so the caller can refresh the token.
async function fetchEmbedJson(net, url, reqHeaders, deadline) {
  let last = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (Date.now() >= deadline) break;
    let json = null;
    try {
      json = parseJson(await net.getText(url, { timeoutMs: 9000, headers: reqHeaders, deadline: deadline }));
    } catch (error) {
      json = null;
    }
    if (json) {
      last = json;
      if (json.ok === true || json.needToken === true) return json;
      if (json.noSource === true || json.mode === 'none') return json;
    }
    if (Date.now() >= deadline - 300) break;
    if (attempt < 1) await util.sleep(120 + Math.floor(Math.random() * 260));
  }
  return last;
}

function sizeLabel(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n >= 1024 * 1024 * 1024) return (n / (1024 * 1024 * 1024)).toFixed(2).replace(/\.?0+$/, '') + ' GB';
  return Math.round(n / (1024 * 1024)) + ' MB';
}

function streamsOf(root, label) {
  if (!root || root.ok !== true) return [];
  const out = [];
  const arr = Array.isArray(root.streams) ? root.streams : [];
  arr.forEach(function (o) {
    if (!o || typeof o !== 'object') return;
    const url = String(o.url || '');
    if (url.indexOf('http') !== 0) return;
    const height = Number(o.resolution) || util.parseHeight(o.resolution);
    if (!height || height < MIN_HEIGHT) return;
    // Declared sizes far below this are preview clips, not the title.
    const bytes = util.parseSizeBytes(o.size);
    if (bytes > 0 && bytes < MIN_STREAM_BYTES) return;
    out.push({
      provider: 'NetMirror',
      url: url,
      type: /\.m3u8(?:[?#]|$)/i.test(url) ? 'hls' : 'mp4',
      quality: util.qualityLabel(height),
      height: height,
      language: label || '',
      size: sizeLabel(bytes),
      title: '',
    });
  });
  if (!out.length) {
    const mp4 = String(root.mp4 || '');
    const mp4Height = Number(root.resolution) || util.parseHeight(root.resolution);
    const alreadyListed = arr.some(function (o) {
      return o && String(o.url || '').split('?')[0] === mp4.split('?')[0];
    });
    const mp4Bytes = util.parseSizeBytes(root.size);
    if (!alreadyListed && mp4.indexOf('http') === 0 && mp4Height >= MIN_HEIGHT &&
        !(mp4Bytes > 0 && mp4Bytes < MIN_STREAM_BYTES)) {
      const height = mp4Height;
      out.push({
        provider: 'NetMirror',
        url: mp4,
        type: /\.m3u8(?:[?#]|$)/i.test(mp4) ? 'hls' : 'mp4',
        quality: util.qualityLabel(height),
        height: height,
        language: label || '',
        size: sizeLabel(mp4Bytes),
        title: '',
      });
    }
  }
  return out;
}

function captionsOf(root) {
  if (!root || !Array.isArray(root.captions)) return [];
  const out = [];
  const seen = {};
  root.captions.forEach(function (c, index) {
    if (!c || typeof c !== 'object') return;
    const rel = String(c.url || '');
    if (!rel) return;
    const url = rel.indexOf('http') === 0 ? rel : BASE + (rel.charAt(0) === '/' ? rel : '/' + rel);
    const dedupeKey = String(c.lang || '') + '|' + url;
    if (seen[dedupeKey]) return;
    seen[dedupeKey] = true;
    out.push({
      id: 'netmirror-' + (c.lang || index),
      url: url,
      lang: String(c.lang || ''),
      label: String(c.name || c.lang || ''),
    });
  });
  return out;
}

function dubLabel(language, isOriginal) {
  if (isOriginal) return 'Original';
  const match = String(language || '').trim().match(/^(.*)\s+dub$/i);
  if (!match) return null;
  const langs = util.languageNames(match[1]);
  if (!langs.length) return null;
  return langs.join(', ');
}

function dubSpecs(variantsText) {
  const root = typeof variantsText === 'string' ? parseJson(variantsText) : variantsText;
  const arr = root && Array.isArray(root.variants) ? root.variants : [];
  const picked = [];
  arr.forEach(function (v) {
    if (!v || typeof v !== 'object') return;
    const sid = String(v.dubSubjectId || '');
    const dp = String(v.detailPath || '');
    if (!sid || !dp) return;
    const label = dubLabel(v.language, v.isOriginal === true);
    if (!label || label === 'Default' || label === 'Original') return;
    picked.push({ sid: sid, dp: dp, label: label });
  });
  picked.sort(function (a, b) {
    const ai = INDIAN_DUBS.indexOf(a.label);
    const bi = INDIAN_DUBS.indexOf(b.label);
    const ar = ai < 0 ? INDIAN_DUBS.length : ai;
    const br = bi < 0 ? INDIAN_DUBS.length : bi;
    return ar - br;
  });
  const seen = {};
  const out = [];
  picked.forEach(function (p) {
    const dedupeKey = p.sid + '|' + p.label;
    if (seen[dedupeKey]) return;
    seen[dedupeKey] = true;
    out.push(p);
  });
  return out;
}

module.exports._test = {
  parseJson: parseJson,
  streamsOf: streamsOf,
  captionsOf: captionsOf,
  dubLabel: dubLabel,
  dubSpecs: dubSpecs,
  sizeLabel: sizeLabel,
  embedToken: embedToken,
  clearTokenCache: clearTokenCache,
};
