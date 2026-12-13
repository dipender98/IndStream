'use strict';

const http = require('./http');
const finalize = require('./finalize');
const util = require('./util');

// Live manifests cannot be scrubbed; VOD playlists are finite.
function isLiveManifest(text, type) {
  const source = String(text || '');
  if (type === 'dash') {
    return /<MPD\b[^>]*\btype\s*=\s*["']dynamic["']/i.test(source);
  }
  if (source.indexOf('#EXTM3U') < 0) return false;
  if (/#EXT-X-PLAYLIST-TYPE\s*:\s*LIVE/i.test(source)) return true;
  if (/#EXT-X-PLAYLIST-TYPE\s*:\s*VOD/i.test(source)) return false;
  // A master playlist has no ENDLIST; its variant playlists carry the answer.
  if (source.indexOf('#EXT-X-STREAM-INF') >= 0) return false;
  return source.indexOf('#EXT-X-ENDLIST') < 0;
}

// A definitive answer from a byte-range probe; null means the host did not
// answer clearly and the stream should be left alone.
function rangeSeekable(response) {
  if (!response) return null;
  const range = (response.headers && response.headers.get && response.headers.get('content-range')) || '';
  if (response.status === 206 && range) return true;
  if (response.status === 200 && !range) return false;
  return null;
}

const ARCHIVE_TYPE_RE = /application\/(?:zip|x-rar-compressed|vnd\.rar|x-7z-compressed|x-tar|gzip)/i;
const ARCHIVE_BODY_RE = /^(?:PK\u0003\u0004|Rar!|7z\u00bc\u00af)/;
const ERROR_BODY_RE = /not found|quota|access denied|forbidden|expired/i;

// true = playable response, false = dead link, null = unclear (keep the link).
function linkState(response) {
  if (!response || !response.status) return null;
  const status = Number(response.status);
  if (status === 400 || status === 401 || status === 403 || status === 404 ||
      status === 405 || status === 410 || status === 428 || status === 429 ||
      status === 451) return false;
  if (status === 500 || status === 502 || status === 503 || status === 504) return false;
  if (status < 200 || status >= 400) return null;
  const type = response.headers && typeof response.headers.get === 'function'
    ? String(response.headers.get('content-type') || '')
    : '';
  if (ARCHIVE_TYPE_RE.test(type)) return false;
  if (/text\/html/i.test(type)) return false;
  if (ARCHIVE_BODY_RE.test(String(response.text || ''))) return false;
  if (/json/i.test(type) && ERROR_BODY_RE.test(String(response.text || ''))) return false;
  return true;
}

async function verifyLink(client, url, headers, options) {
  const opts = options || {};
  const net = client || http;
  const res = await net.request(url, {
    timeoutMs: opts.timeoutMs || 2500,
    deadline: opts.deadline,
    maxBytes: 4096,
    truncate: true,
    headers: Object.assign({}, headers || {}, { Range: 'bytes=0-1023' }),
  });
  return linkState(res);
}

// Repeat checks within one resolve are wasted work: providers often expose the
// same media under more than one label. Kept short so recovery is immediate.
const VERIFY_TTL_MS = 5000;
const verifyCache = new Map();
const verifyInFlight = new Map();

function cachedVerify(net, stream, options) {
  const url = String(stream.url || '');
  if (!url) return Promise.resolve(null);
  const cached = verifyCache.get(url);
  if (cached && cached.expiresAt > Date.now()) return Promise.resolve(cached.state);
  if (verifyInFlight.has(url)) return verifyInFlight.get(url);
  const pending = verifyLink(net, url, stream.headers, options)
    .then(function (state) {
      verifyCache.set(url, { state: state, expiresAt: Date.now() + VERIFY_TTL_MS });
      while (verifyCache.size > 400) {
        verifyCache.delete(verifyCache.keys().next().value);
      }
      return state;
    }, function () {
      return null;
    })
    .then(function (state) {
      verifyInFlight.delete(url);
      return state;
    });
  verifyInFlight.set(url, pending);
  return pending;
}

// Drops only streams a byte-range probe proves dead. Hosts are matched with a
// caller-supplied regex so stable CDNs are never probed.
async function filterStreams(client, streams, options) {
  const list = Array.isArray(streams) ? streams : [];
  const opts = options || {};
  const hosts = opts.hosts;
  if (!hosts || !list.length) return list;
  const net = client || http;
  const checks = list.filter(function (stream) {
    return stream && hosts.test(String(stream.url || ''));
  });
  if (!checks.length) return list;
  const dead = new Set();
  await http.parallelMap(checks, opts.concurrency || 6, function (stream) {
    return cachedVerify(net, stream, {
      timeoutMs: opts.timeoutMs || 2500,
      deadline: opts.deadline,
    }).then(function (state) {
      if (state === false || (opts.dropUnclear === true && state !== true)) dead.add(stream);
    });
  });
  return list.filter(function (stream) { return !dead.has(stream); });
}

function firstVariant(text, base) {
  const lines = String(text || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    if (!/^#EXT-X-STREAM-INF:/i.test(lines[i].trim())) continue;
    for (let j = i + 1; j < lines.length; j += 1) {
      const candidate = lines[j].trim();
      if (candidate && candidate.charAt(0) !== '#') return util.resolveUrl(base, candidate);
    }
  }
  return '';
}

async function probeStream(stream, ctx) {
  const s = (ctx && ctx.settings) || {};
  const wantQuality = s.probeQuality === true &&
    (!finalize.streamHeight(stream) || !String(stream.language || '').trim());
  const url = String((stream && stream.url) || '');
  const isDash = stream.type === 'dash' || /\.mpd(?:[?#]|$)/i.test(url);
  const isHls = stream.type === 'hls' || /\.m3u8(?:[?#]|$)/i.test(url);
  const isMp4 = !isDash && !isHls && (stream.type === 'mp4' || /\.(mp4|mkv|mov|webm)(?:[?#]|$)/i.test(url));
  const wantSeek = s.hideNonSeekable === true && stream.seekable !== false && (isDash || isHls || isMp4);
  if (!wantQuality && !wantSeek) return stream;

  if (wantSeek && isMp4) {
    const res = await http.request(url, {
      timeoutMs: 3000,
      maxBytes: 2048,
      headers: Object.assign({}, stream.headers || {}, { Range: 'bytes=0-0' }),
    });
    const ok = rangeSeekable(res);
    if (ok !== null) stream.seekable = ok;
    return stream;
  }
  if (!isDash && !isHls && !/\.m3u8(?:[?#]|$)/i.test(url) && !/\.mpd(?:[?#]|$)/i.test(url)) return stream;

  let text = await http.getText(url, {
    timeoutMs: 3000,
    headers: stream.headers || {},
  });
  if (!text) return stream;

  const manifestText = text;
  const dash = isDash || (!isHls && text.indexOf('<MPD') >= 0);
  let seekText = text;
  if (wantSeek && !dash && text.indexOf('#EXT-X-STREAM-INF') >= 0 &&
      !/#EXT-X-PLAYLIST-TYPE\s*:\s*(LIVE|VOD)/i.test(text)) {
    const variantUrl = firstVariant(text, url);
    if (variantUrl) {
      const variantText = await http.getText(variantUrl, {
        timeoutMs: 3000,
        headers: stream.headers || {},
      });
      if (variantText && variantText.indexOf('#EXT-X-STREAM-INF') < 0) seekText = variantText;
    }
  }
  if (wantQuality) {
    const result = dash ? util.parseDashHeights(manifestText) : util.parseHlsMaster(manifestText);
    if (!finalize.streamHeight(stream) && result.height > 0) {
      stream.height = result.height;
      stream.quality = util.qualityLabel(result.height);
    }
    if (!String(stream.language || '').trim() && result.languages && result.languages.length) {
      stream.language = result.languages.join(', ');
    }
  }
  if (wantSeek) {
    stream.seekable = !isLiveManifest(seekText, dash ? 'dash' : 'hls');
  }
  return stream;
}

module.exports = {
  isLiveManifest: isLiveManifest,
  rangeSeekable: rangeSeekable,
  linkState: linkState,
  verifyLink: verifyLink,
  filterStreams: filterStreams,
  firstVariant: firstVariant,
  probeStream: probeStream,
};
