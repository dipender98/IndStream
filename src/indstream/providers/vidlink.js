'use strict';

const http = require('../http');
const util = require('../util');
const tmdb = require('../tmdb');
const streamProbe = require('../probe');

const ENCRYPT = 'https://enc-dec.app/api/enc-vidlink';
const ORIGIN = 'https://vidlink.pro';
const REFERER = ORIGIN + '/';
const PROXY_BASE = 'https://surge.flooderrr.store';
const UA = 'Mozilla/5.0 (Linux; Android 11; Mi 9T Pro) AppleWebKit/537.36 (KHTML, like Gecko) ' +
  'Chrome/95.0.4638.69 Mobile Safari/537.36 EdgA/95.0.1020.48';
const SIGNED_PARAMS = new Set(['auth', 'expires', 'hash', 'key', 'sign', 't', 'token']);
const RESERVED_PARAMS = new Set(['headers', 'host']);
const MEDIA_PATH_RE = /\.(?:mp4|m3u8|mpd|mkv|webm|ts)(?:[?#]|$)/i;
const DIRECT_CDN_RE = /(?:^|\.)hakunaymatata\.com$/i;

module.exports = {
  id: 'vidlink',
  name: 'VidLink',
  speed: 'very-fast',
  supports: { movie: true, tv: true },
  raceTimeoutMs: 9000,
  toggle: {
    key: 'sourceVidlink',
    label: 'VidLink',
    description: 'Fast multi-quality source with subtitle tracks.',
  },

  async resolve(ctx) {
    const net = ctx.http || http;
    if (!ctx.tmdbId) await tmdb.awaitMeta(ctx);
    const id = String(ctx.tmdbId || '');
    if (!id) {
      ctx.log('vidlink: missing id, skipping');
      return [];
    }
    const deadline = ctx.deadline || (Date.now() + (Number(ctx.timeoutMs) || 15000));
    const encText = await net.getText(ENCRYPT + '?text=' + encodeURIComponent(id), {
      timeoutMs: 5000,
      deadline: deadline,
      headers: { 'User-Agent': UA },
    });
    const encoded = parseEncodedId(encText);
    if (!encoded) {
      ctx.log('vidlink: no encoded id from upstream');
      return [];
    }
    const type = ctx.type === 'tv' || ctx.type === 'series' ? 'tv' : 'movie';
    const path = type === 'tv'
      ? '/api/b/tv/' + encoded + '/' + (Number(ctx.season) || 1) + '/' + (Number(ctx.episode) || 1)
      : '/api/b/movie/' + encoded;
    const json = await net.getJson(ORIGIN + path, {
      timeoutMs: 7000,
      deadline: deadline,
      headers: { 'User-Agent': UA, Referer: REFERER, Origin: ORIGIN },
    });
    const out = toStreams(json);
    if (!out.length) return [];
    const checked = await http.parallelMap(out, 4, function (stream) {
      return streamProbe.verifyLink(net, stream.url, stream.headers, {
        timeoutMs: 2500,
        deadline: deadline,
      }).then(function (state) {
        return state === false ? null : stream;
      }, function () {
        return stream;
      });
    });
    const live = checked.filter(Boolean);
    if (live.length) await tmdb.awaitMeta(ctx, 400);
    return live;
  },
};

function parseEncodedId(text) {
  let json = null;
  try {
    json = JSON.parse(text);
  } catch (error) {
    return '';
  }
  const value = json && json.result;
  return typeof value === 'string' && value.length > 8 && value.length < 256 ? value : '';
}

function subtitlesOf(list) {
  const out = [];
  const seen = {};
  (Array.isArray(list) ? list : []).forEach(function (item) {
    if (!item || typeof item.url !== 'string' || item.url.indexOf('http') !== 0) return;
    const label = String(item.language || item.lang || item.name || '').trim();
    const lang = util.languageNames(label)[0] || label || item.url;
    if (seen[lang]) return;
    seen[lang] = true;
    out.push({ url: item.url, lang: lang, label: label || lang });
  });
  return out;
}

function paramName(pair) {
  const eq = pair.indexOf('=');
  const raw = eq < 0 ? pair : pair.slice(0, eq);
  try {
    return decodeURIComponent(raw.replace(/\+/g, ' ')).toLowerCase();
  } catch (error) {
    return raw.toLowerCase();
  }
}

function headerJson(headers) {
  if (headers == null) return '{}';
  if (typeof headers !== 'object' || Array.isArray(headers)) return null;
  const out = {};
  const keys = Object.keys(headers);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    const value = headers[key];
    if (typeof value !== 'string' || /[\0\r\n]/.test(key + value)) return null;
    out[key] = value;
  }
  const sorted = {};
  Object.keys(out).sort(function (a, b) { return a.localeCompare(b); }).forEach(function (key) {
    sorted[key] = out[key];
  });
  return JSON.stringify(sorted);
}

function ensureReferer(headers) {
  const out = Object.assign({}, headers || {});
  const has = Object.keys(out).some(function (key) { return key.toLowerCase() === 'referer'; });
  if (!has) out.Referer = REFERER;
  return out;
}

function proxyUrl(rawUrl, headers, playlist) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch (error) {
    return '';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
  if (!parsed.hostname || parsed.username || parsed.password || parsed.hash) return '';
  const pairs = parsed.search.slice(1).split('&').filter(Boolean);
  for (let i = 0; i < pairs.length; i += 1) {
    if (RESERVED_PARAMS.has(paramName(pairs[i]))) return '';
  }
  const json = headerJson(headers);
  if (json == null) return '';
  const kept = pairs.filter(function (pair) {
    const name = paramName(pair);
    return playlist ? !RESERVED_PARAMS.has(name) : SIGNED_PARAMS.has(name);
  });
  const parts = kept.concat([
    'headers=' + encodeURIComponent(json),
    'host=' + encodeURIComponent(parsed.origin),
  ]);
  return PROXY_BASE + '/' + (playlist ? 'proxy' : 'mp') + parsed.pathname + '?' + parts.join('&');
}

function isDirectMedia(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch (error) {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  return MEDIA_PATH_RE.test(parsed.pathname) || DIRECT_CDN_RE.test(parsed.hostname);
}

function toStreams(json) {
  const stream = json && json.stream;
  const qualities = stream && stream.qualities && typeof stream.qualities === 'object'
    ? stream.qualities
    : {};
  const subtitles = subtitlesOf(stream && stream.captions);
  const out = [];
  Object.keys(qualities).forEach(function (key) {
    const item = qualities[key];
    if (!item || typeof item !== 'object') return;
    const rawUrl = typeof item.url === 'string'
      ? item.url
      : typeof item.playlist === 'string' ? item.playlist : '';
    if (rawUrl.indexOf('http') !== 0) return;
    const declared = String(item.type || '').toLowerCase();
    const type = declared === 'm3u8' || declared === 'hls' || /\.m3u8(?:[?#]|$)/i.test(rawUrl)
      ? 'hls'
      : declared === 'dash' || declared === 'mpd' || /\.mpd(?:[?#]|$)/i.test(rawUrl) ? 'dash' : 'mp4';
    let url = rawUrl;
    let headers = Object.assign({}, item.headers || {});
    if (item.requiresProxy) {
      if (type === 'dash') return;
      url = proxyUrl(rawUrl, ensureReferer(headers), type === 'hls');
      if (!url) return;
      headers = { 'User-Agent': UA, Referer: REFERER, Origin: ORIGIN };
    } else if (!isDirectMedia(rawUrl)) {
      return;
    }
    headers['User-Agent'] = headers['User-Agent'] || UA;
    const height = util.parseHeight(key) || util.parseHeight(rawUrl);
    out.push({
      provider: module.exports.name,
      url: url,
      type: type,
      quality: util.qualityLabel(height),
      height: height,
      // Captions are subtitle evidence, not an audio track; never label them as audio.
      language: '',
      size: '',
      title: '',
      headers: headers,
      subtitles: subtitles,
    });
  });
  out.sort(function (a, b) { return b.height - a.height; });
  return out;
}

module.exports._test = {
  parseEncodedId: parseEncodedId,
  subtitlesOf: subtitlesOf,
  toStreams: toStreams,
};
