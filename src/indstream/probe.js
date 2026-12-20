'use strict';

const nodeHttp = require('http');
const nodeHttps = require('https');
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

// Cache probe results briefly within a resolve.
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

// Drop only streams a byte-range probe proves dead.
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

function firstSegmentUrl(text, base) {
  const lines = String(text || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (line && line.charAt(0) !== '#') return util.resolveUrl(base, line);
  }
  return '';
}

function asciiAt(bytes, offset, text) {
  if (!bytes || bytes.length < offset + text.length) return false;
  for (let i = 0; i < text.length; i += 1) {
    if (bytes[offset + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

const WRAPPED_KINDS = new Set(['png', 'jpeg', 'gif', 'webp', 'html', 'json']);

// Leading-byte container check; '' means unknown.
function mediaKind(bytes) {
  if (!bytes || !bytes.length) return '';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (asciiAt(bytes, 0, 'GIF8')) return 'gif';
  if (asciiAt(bytes, 0, 'RIFF') && asciiAt(bytes, 8, 'WEBP')) return 'webp';
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'mkv';
  if (bytes[0] === 0x47 && (bytes.length < 189 || bytes[188] === 0x47)) return 'ts';
  if (asciiAt(bytes, 0, 'ID3')) return 'ts';
  if (bytes[0] === 0xff && (bytes[1] === 0xf1 || bytes[1] === 0xf9)) return 'ts';
  if (asciiAt(bytes, 4, 'ftyp') || asciiAt(bytes, 4, 'styp') || asciiAt(bytes, 4, 'moof') ||
      asciiAt(bytes, 4, 'sidx') || asciiAt(bytes, 4, 'moov') || asciiAt(bytes, 4, 'mdat')) return 'mp4';
  const head = new TextDecoder().decode(bytes.subarray(0, 64)).trimStart().toLowerCase();
  if (head.indexOf('<') === 0) return 'html';
  if (head.indexOf('{') === 0 || head.indexOf('[') === 0) return 'json';
  return '';
}

// Some servers send bare-LF headers the strict fetch parser rejects; this follows
// redirects with a lenient parser so the payload can still be classified.
function lenientFetch(url, headers, deadlineMs, timeoutMs, hops) {
  return new Promise(function (resolve) {
    const remaining = deadlineMs ? deadlineMs - Date.now() : timeoutMs;
    if (hops < 0 || remaining <= 0 || !/^https?:\/\//i.test(url) || http.blockedUrl(url)) {
      resolve(null);
      return;
    }
    const lib = url.indexOf('https:') === 0 ? nodeHttps : nodeHttp;
    let settled = false;
    const finish = function (value) {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const req = lib.request(url, {
      method: 'GET',
      insecureHTTPParser: true,
      timeout: Math.min(timeoutMs, remaining),
      headers: Object.assign({}, headers || {}, { Range: 'bytes=0-1023' }),
    }, function (res) {
      const location = res.headers && res.headers.location;
      if (res.statusCode >= 300 && res.statusCode < 400 && location && hops > 0) {
        res.resume();
        let next = '';
        try { next = new URL(location, url).toString(); } catch (error) { next = ''; }
        if (!next) { finish(null); return; }
        lenientFetch(next, headers, deadlineMs, timeoutMs, hops - 1).then(finish);
        return;
      }
      const chunks = [];
      let total = 0;
      const done = function () {
        finish({
          status: res.statusCode,
          url: url,
          headers: res.headers || {},
          bytes: Buffer.concat(chunks).subarray(0, 1024),
        });
      };
      res.on('data', function (chunk) {
        chunks.push(chunk);
        total += chunk.length;
        if (total >= 1024) { res.destroy(); done(); }
      });
      res.on('end', done);
      res.on('close', done);
      res.on('error', function () { finish(null); });
    });
    req.on('timeout', function () { req.destroy(new Error('timeout')); });
    req.on('error', function () { finish(null); });
    req.end();
  });
}

// Byte-range probe of a media URL: true = playable container, false = wrapper/page, null = unknown.
async function probeMedia(client, url, headers, options) {
  const opts = options || {};
  const net = client || http;
  const timeoutMs = opts.timeoutMs || 3000;
  const res = await net.request(url, {
    timeoutMs: timeoutMs,
    deadline: opts.deadline,
    maxBytes: 2048,
    truncate: true,
    binary: true,
    headers: Object.assign({}, headers || {}, { Range: 'bytes=0-1023' }),
  });
  let status = (res && res.status) || 0;
  let bytes = (res && res.bytes) || null;
  let finalUrl = (res && res.url) || url;
  const reason = String((res && res.error) || '');
  const canRetry = !status && !/timeout|deadline|abort|blocked/i.test(reason) &&
    !(opts.deadline && Date.now() >= opts.deadline);
  if (canRetry) {
    const fallback = await lenientFetch(url, headers, opts.deadline || (Date.now() + timeoutMs), timeoutMs, 4);
    if (fallback && fallback.status && fallback.status < 400 && fallback.bytes && fallback.bytes.length) {
      status = fallback.status;
      bytes = fallback.bytes;
      finalUrl = fallback.url;
    }
  }
  if (!status || status >= 400 || !bytes || !bytes.length) {
    return { state: null, kind: '', status: status, url: finalUrl };
  }
  const kind = mediaKind(bytes);
  let state = null;
  if (WRAPPED_KINDS.has(kind)) state = false;
  else if (kind) state = true;
  return { state: state, kind: kind, status: status, url: finalUrl };
}

// Follows an HLS playlist chain to its first fragment and checks the bytes.
async function verifyPlayable(client, url, headers, options) {
  const opts = options || {};
  const net = client || http;
  const reqOpts = {
    timeoutMs: opts.timeoutMs || 2500,
    deadline: opts.deadline,
    maxBytes: 2097152,
    headers: headers || {},
  };
  let text = String(opts.text || '');
  if (!text) {
    try { text = await net.getText(url, reqOpts); } catch (error) { return null; }
  }
  if (!text || text.trimStart().indexOf('#EXTM3U') !== 0) return null;
  let mediaText = text;
  let mediaUrl = url;
  const variant = firstVariant(text, url);
  if (variant) {
    mediaUrl = variant;
    try {
      // Only the leading fragment is needed; long media playlists are cut short.
      mediaText = await net.getText(variant, Object.assign({}, reqOpts, { maxBytes: 16384, truncate: true }));
    } catch (error) { return null; }
    if (!mediaText || mediaText.trimStart().indexOf('#EXTM3U') !== 0) return null;
  }
  if (mediaText.indexOf('#EXT-X-STREAM-INF') >= 0) return null;
  const mapMatch = mediaText.match(/#EXT-X-MAP:URI="([^"]+)"/i);
  const mapUrl = mapMatch ? util.resolveUrl(mediaUrl, mapMatch[1]) : '';
  const target = firstSegmentUrl(mediaText, mediaUrl) || mapUrl;
  if (!target) return null;
  const probe = await probeMedia(net, target, headers, {
    timeoutMs: opts.segmentTimeoutMs || opts.timeoutMs || 2500,
    deadline: opts.deadline,
  });
  return probe.state;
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
  mediaKind: mediaKind,
  probeMedia: probeMedia,
  verifyPlayable: verifyPlayable,
};
