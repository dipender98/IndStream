'use strict';

const http = require('../http');
const util = require('../util');
const tmdb = require('../tmdb');

const API = 'https://streams.theneozen.com';
const PLAYER = 'https://pro.theneozen.com';
const EMBED_HOSTS = [API, 'https://streams.iqsmartgames.com'];
const KEY = 'e11a7debaaa4f5d25b671706ffe4d2acb56efbd4';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36';
const REFERER = PLAYER + '/';
const FLOOR = 720;

module.exports = {
  id: 'gdmirror',
  name: 'GD Mirror',
  speed: 'fast',
  supports: { movie: true, tv: true },
  raceTimeoutMs: 12000,
  toggle: {
    key: 'sourceGdmirror',
    label: 'GD Mirror',
    description: 'Hindi-English and multi-audio HLS files from a mirror catalogue.',
  },

  async resolve(ctx) {
    const net = ctx.http || http;
    const type = ctx.type === 'tv' || ctx.type === 'series' ? 'tv' : 'movie';
    const season = Math.max(1, Number(ctx.season) || 1);
    const episode = Math.max(1, Number(ctx.episode) || 1);
    if (type === 'tv' && (!Number(ctx.season) || !Number(ctx.episode))) return [];
    if (!ctx.tmdbId) await tmdb.awaitMeta(ctx);
    const id = String(ctx.tmdbId || '').trim();
    if (!/^\d{2,10}$/.test(id)) {
      ctx.log('gdmirror: missing id, skipping');
      return [];
    }
    const deadline = ctx.deadline || Date.now() + (Number(ctx.timeoutMs) || 12000);
    const pageHeaders = { Referer: REFERER, 'User-Agent': UA, Accept: 'text/html,*/*;q=0.8' };
    const apiHeaders = { Referer: REFERER, 'User-Agent': UA, Accept: 'application/json, text/plain, */*' };
    const movieId = type === 'movie' && ctx.imdbId ? String(ctx.imdbId) : id;
    const embedFor = function (host) {
      return type === 'movie'
        ? host + '/embed/movie/' + movieId + '?key=' + KEY + '#'
        : host + '/embed/tv/' + id + '/' + season + '/' + episode + '?key=' + KEY + '#';
    };
    let page = '';
    for (let hi = 0; hi < EMBED_HOSTS.length && !page && Date.now() <= deadline; hi += 1) {
      page = await net.getText(embedFor(EMBED_HOSTS[hi]), {
        timeoutMs: 5000,
        deadline: deadline,
        maxBytes: 262144,
        headers: pageHeaders,
      });
    }
    const vars = varsOf(page, id, type, season, episode);
    const root = await net.getJson(apiUrlOf(vars), {
      timeoutMs: 6000,
      deadline: deadline,
      maxBytes: 65536,
      headers: apiHeaders,
    });
    const files = filesOf(root).slice(0, 2);
    if (!files.length) {
      ctx.log('gdmirror: no file for this title');
      return [];
    }
    const groups = await http.parallelMap(files, 2, function (file) {
      return resolveFile(net, file, vars, deadline, pageHeaders, type === 'tv' ? { season: season, episode: episode } : null);
    });
    const out = [];
    const seen = {};
    groups.forEach(function (list) {
      (list || []).forEach(function (stream) {
        if (seen[stream.url]) return;
        seen[stream.url] = true;
        out.push(stream);
      });
    });
    return out;
  },
};

function varsOf(page, id, type, season, episode) {
  const realId = jsVar(page, 'FinalID') || id;
  return {
    api: jsVar(page, 'api_url') || API,
    player: jsVar(page, 'player_base') || PLAYER,
    idType: jsVar(page, 'idType') || (/^tt\d+$/i.test(realId) ? 'imdbid' : 'tmdbid'),
    id: realId,
    key: jsVar(page, 'myKey') || KEY,
    season: type === 'tv' ? (jsVar(page, 'season') || String(season)) : '',
    episode: type === 'tv' ? (jsVar(page, 'epname') || String(episode)) : '',
  };
}

function apiUrlOf(v) {
  const enc = function (value) { return encodeURIComponent(String(value)); };
  const key = enc(v.key);
  if (v.season || v.episode) {
    return v.api + '/myseriesapi?' + v.idType + '=' + enc(v.id) + '&season=' + enc(v.season) +
      '&epname=' + enc(v.episode) + '&key=' + key;
  }
  return v.api + '/mymovieapi?' + v.idType + '=' + enc(v.id) + '&key=' + key;
}

async function resolveFile(net, file, vars, deadline, pageHeaders, wanted) {
  const host = String(vars.player).replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const body = 'sid=' + encodeURIComponent(file.slug) + '&UserFavSite=&currentDomain=' + encodeURIComponent(host);
  const root = await net.getJson(vars.player + '/embedhelper2.php', {
    method: 'POST',
    body: body,
    timeoutMs: 7000,
    deadline: deadline,
    maxBytes: 65536,
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: vars.player + '/',
      'User-Agent': UA,
      Accept: 'application/json, text/html, */*',
    },
  });
  const mirrors = mirrorsOf(root).slice(0, 3);
  if (!mirrors.length) return [];
  const pages = await http.parallelMap(mirrors, 3, function (mirror) {
    return net.getText(mirror.url, {
      timeoutMs: 6000,
      deadline: deadline,
      maxBytes: 262144,
      headers: pageHeaders,
    }).then(function (text) { return { mirror: mirror, text: text }; });
  });
  const candidates = [];
  pages.forEach(function (item) {
    if (!item || !item.text) return;
    hlsUrls(item.text, item.mirror.url).slice(0, 2).forEach(function (url) {
      candidates.push({ url: url, site: item.mirror.site });
    });
  });
  if (!candidates.length) return [];
  const playback = {
    Referer: vars.player + '/',
    Origin: String(vars.player).replace(/\/$/, ''),
    'User-Agent': UA,
  };
  const probes = await http.parallelMap(candidates.slice(0, 6), 6, function (candidate) {
    return probe(net, candidate, playback, deadline, file.name, wanted);
  });
  return probes.filter(Boolean).sort(function (a, b) { return a.ms - b.ms; })
    .slice(0, 2).map(function (p) {
      p.stream.provider = module.exports.name + ' (' + (p.site || 'mirror') + ')';
      return p.stream;
    });
}

async function probe(net, candidate, playback, deadline, fileName, wanted) {
  if (wanted && /\bS\d{1,2}E\d{1,3}\b/i.test(String(fileName || '')) &&
      !util.episodeMatches(fileName, wanted.season, wanted.episode)) return null;
  const started = Date.now();
  const master = await net.getText(candidate.url, {
    timeoutMs: 5000,
    deadline: deadline,
    maxBytes: 262144,
    headers: playback,
  });
  if (!/#EXTM3U/i.test(master)) return null;
  const parsed = util.parseHlsMaster(master);
  const height = Number(parsed.height) || 0;
  if (!height || util.isKnownBelowFloor(height, FLOOR)) return null;
  const first = firstMediaLine(master);
  if (!first) return null;
  let segment = absolute(candidate.url, first);
  if (looksManifest(segment)) {
    const child = await net.getText(segment, {
      timeoutMs: 5000,
      deadline: deadline,
      maxBytes: 262144,
      headers: playback,
    });
    if (!child) return null;
    const segLine = firstVideoLine(child);
    if (!segLine) return null;
    segment = absolute(segment, segLine);
  }
  if (!segment || isAdOrImage(segment)) return null;
  const res = await net.request(segment, {
    timeoutMs: 4000,
    deadline: deadline,
    maxBytes: 4096,
    truncate: true,
    headers: Object.assign({}, playback, { Range: 'bytes=0-1023' }),
  });
  const type = String((res.headers && typeof res.headers.get === 'function' && res.headers.get('content-type')) || '');
  if (!res.ok || /^(?:image\/|text\/html|application\/json)/i.test(type)) return null;
  return {
    ms: Date.now() - started,
    site: candidate.site || '',
    stream: {
      provider: module.exports.name,
      url: candidate.url,
      type: 'hls',
      quality: util.qualityLabel(height),
      height: height,
      language: languageOf(parsed, fileName),
      size: '',
      title: '',
      headers: playback,
    },
  };
}

function jsVar(text, name) {
  const re = new RegExp('(?:let|var|const)\\s+' + name + '\\s*=\\s*["\']([^"\']*)["\']');
  const match = String(text == null ? '' : text).match(re);
  return match ? match[1].trim() : '';
}

function unescapeJs(value) {
  const source = String(value == null ? '' : value);
  let out = '';
  for (let i = 0; i < source.length;) {
    const ch = source[i];
    if (ch !== '\\' || i + 1 >= source.length) { out += ch; i += 1; continue; }
    const next = source[i + 1];
    if (next === '\\') out += '\\';
    else if (next === "'") out += "'";
    else if (next === '"') out += '"';
    else if (next === '/') out += '/';
    else if (next === 'n') out += '\n';
    else if (next === 'r') out += '\r';
    else if (next === 't') out += '\t';
    else if (next === 'x') { out += String.fromCharCode(parseInt(source.substr(i + 2, 2), 16) || 0); i += 2; }
    else if (next === 'u') { out += String.fromCharCode(parseInt(source.substr(i + 2, 4), 16) || 0); i += 4; }
    else out += next;
    i += 2;
  }
  return out;
}

function packedKey(number, base) {
  let value = number;
  let out = '';
  do {
    const digit = value % base;
    out = (digit > 35 ? String.fromCharCode(digit + 29) : digit.toString(base)) + out;
    value = Math.floor(value / base);
  } while (value > 0);
  return out;
}

function unpack(text) {
  const match = String(text == null ? '' : text).match(/\}\('([\s\S]*?)',(\d+),(\d+),'([\s\S]*?)'\.split\('\|'\)/);
  if (!match) return '';
  const base = Number(match[2]);
  const count = Number(match[3]);
  const words = match[4].split('|');
  let out = unescapeJs(match[1]);
  for (let i = count - 1; i >= 0; i -= 1) {
    if (!words[i]) continue;
    const key = packedKey(i, base).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp('\\b' + key + '\\b', 'g'), function () { return words[i]; });
  }
  return out;
}

function hlsUrls(text, base) {
  let source = String(text == null ? '' : text);
  const start = source.indexOf('eval(function');
  if (start >= 0) {
    const end = source.indexOf(".split('|')", start);
    if (end > start) source = unpack(source.slice(start, end + 11)) || source;
  }
  const out = [];
  ['hls4', 'hls3', 'hls2'].forEach(function (tag) {
    const re = new RegExp('["\']' + tag + '["\']\\s*:\\s*["\']([^"\']+)["\']');
    const match = source.match(re);
    if (!match || !match[1]) return;
    const url = absolute(base, match[1].replace(/\\\//g, '/').replace(/&amp;/gi, '&'));
    if (url && out.indexOf(url) < 0) out.push(url);
  });
  return out;
}

function mirrorsOf(root) {
  if (!root || !root.sources || !root.mresult) return [];
  let decoded = null;
  try {
    decoded = JSON.parse(Buffer.from(String(root.mresult), 'base64').toString('utf8'));
  } catch (error) {
    return [];
  }
  const out = [];
  Object.keys(root.sources).forEach(function (key) {
    const source = root.sources[key];
    const code = decoded[key];
    if (!source || !code || !/^https?:\/\//i.test(String(source.siteUrl || ''))) return;
    out.push({ site: String(source.friendlyName || key), url: String(source.siteUrl) + String(code) });
  });
  const rank = function (site) {
    const lower = String(site).toLowerCase();
    if (lower === 'streamhg') return 0;
    if (lower === 'earnvids') return 1;
    return 2;
  };
  return out.sort(function (a, b) { return rank(a.site) - rank(b.site) || a.site.localeCompare(b.site); });
}

function filesOf(root) {
  const list = root && Array.isArray(root.data) ? root.data : [];
  return list.map(function (item) {
    return { slug: String((item && item.fileslug) || '').trim(), name: String((item && item.filename) || '').trim() };
  }).filter(function (file) { return file.slug; })
    .sort(function (a, b) { return Number(/hindi/i.test(b.name)) - Number(/hindi/i.test(a.name)); });
}

function firstMediaLine(text) {
  const lines = String(text == null ? '' : text).split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (line && line.charAt(0) !== '#') return line;
  }
  return '';
}

function absolute(base, reference) {
  if (/^https?:\/\//i.test(reference)) return reference;
  if (reference.indexOf('//') === 0) return 'https:' + reference;
  try { return new URL(reference, base).toString(); } catch (error) { return ''; }
}

function isImageUrl(url) {
  return /\.(?:jpe?g|png|gif|webp|svg)(?:[?#]|$)/i.test(String(url || ''));
}

const AD_MARKER_RE = /(tiktokcdn\.com|ad-site|tplv-|\.woff2(?:[?#]|$)|dailytechdiscovery\.cyou)/i;

function isAdOrImage(url) {
  return isImageUrl(url) || AD_MARKER_RE.test(String(url || ''));
}

function looksManifest(url) {
  const clean = String(url || '').split('?')[0].split('#')[0].toLowerCase();
  if (/\.(?:m3u8|mpd|txt)$/.test(clean)) return true;
  return clean.indexOf('/m/') >= 0 && clean.split('/').pop().indexOf('.') < 0;
}

function firstVideoLine(text) {
  const lines = String(text == null ? '' : text).split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (line && line.charAt(0) !== '#' && !isAdOrImage(line)) return line;
  }
  return '';
}

function languageOf(parsed, fileName) {
  if (parsed && Array.isArray(parsed.languages) && parsed.languages.length) return parsed.languages.join(', ');
  return util.languageLabel(fileName) || '';
}

module.exports._test = {
  jsVar: jsVar,
  varsOf: varsOf,
  apiUrlOf: apiUrlOf,
  unpack: unpack,
  hlsUrls: hlsUrls,
  mirrorsOf: mirrorsOf,
  filesOf: filesOf,
  firstMediaLine: firstMediaLine,
  firstVideoLine: firstVideoLine,
  looksManifest: looksManifest,
  absolute: absolute,
  languageOf: languageOf,
};
