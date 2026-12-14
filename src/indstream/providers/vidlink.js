'use strict';

const http = require('../http');
const util = require('../util');
const tmdb = require('../tmdb');
const streamProbe = require('../probe');

const ORIGIN = 'https://vidlink.pro';
const KEY_HEX = 'c75136c5668bbfe65a7ecad431a745db68b5f381555b38d8f6c699449cf11fcd';
const TOKEN_OFFSETS = [480, 0, 960];
const FLOOR = 720;

// --- token sealing (XSalsa20-Poly1305 secretbox, zero nonce) ---
const SIGMA = Buffer.from('expand 32-byte k', 'ascii');

function load32(b, off) { return b[off] | (b[off + 1] << 8) | (b[off + 2] << 16) | (b[off + 3] << 24); }
function store32(out, off, v) {
  out[off] = v & 0xff; out[off + 1] = (v >>> 8) & 0xff;
  out[off + 2] = (v >>> 16) & 0xff; out[off + 3] = (v >>> 24) & 0xff;
}
function rotl(v, n) { return (v << n) | (v >>> (32 - n)); }
function quarterRound(x, a, b, c, d) {
  x[b] ^= rotl((x[a] + x[d]) | 0, 7);
  x[c] ^= rotl((x[b] + x[a]) | 0, 9);
  x[d] ^= rotl((x[c] + x[b]) | 0, 13);
  x[a] ^= rotl((x[d] + x[c]) | 0, 18);
}
function salsaCore(input, addOriginal) {
  const x = Int32Array.from(input);
  for (let i = 20; i > 0; i -= 2) {
    quarterRound(x, 0, 4, 8, 12); quarterRound(x, 5, 9, 13, 1);
    quarterRound(x, 10, 14, 2, 6); quarterRound(x, 15, 3, 7, 11);
    quarterRound(x, 0, 1, 2, 3); quarterRound(x, 5, 6, 7, 4);
    quarterRound(x, 10, 11, 8, 9); quarterRound(x, 15, 12, 13, 14);
  }
  if (addOriginal) for (let j = 0; j < 16; j += 1) x[j] = (x[j] + input[j]) | 0;
  return x;
}
function hsalsa20(key, nonce16) {
  const st = new Int32Array(16);
  st[0] = load32(SIGMA, 0); st[5] = load32(SIGMA, 4); st[10] = load32(SIGMA, 8); st[15] = load32(SIGMA, 12);
  st[1] = load32(key, 0); st[2] = load32(key, 4); st[3] = load32(key, 8); st[4] = load32(key, 12);
  st[6] = load32(nonce16, 0); st[7] = load32(nonce16, 4); st[8] = load32(nonce16, 8); st[9] = load32(nonce16, 12);
  st[11] = load32(key, 16); st[12] = load32(key, 20); st[13] = load32(key, 24); st[14] = load32(key, 28);
  const out = salsaCore(st, false);
  const res = Buffer.alloc(32);
  [0, 5, 10, 15, 6, 7, 8, 9].forEach(function (w, i) { store32(res, i * 4, out[w]); });
  return res;
}
function salsa20Block(key32, nonce8, blockIndex) {
  const st = new Int32Array(16);
  st[0] = load32(SIGMA, 0); st[5] = load32(SIGMA, 4); st[10] = load32(SIGMA, 8); st[15] = load32(SIGMA, 12);
  st[1] = load32(key32, 0); st[2] = load32(key32, 4); st[3] = load32(key32, 8); st[4] = load32(key32, 12);
  st[6] = load32(nonce8, 0); st[7] = load32(nonce8, 4);
  st[8] = blockIndex | 0; st[9] = Math.floor(blockIndex / 4294967296) | 0;
  st[11] = load32(key32, 16); st[12] = load32(key32, 20); st[13] = load32(key32, 24); st[14] = load32(key32, 28);
  const out = salsaCore(st, true);
  const res = Buffer.alloc(64);
  for (let i = 0; i < 16; i += 1) store32(res, i * 4, out[i]);
  return res;
}
function xsalsa20Keystream(key, nonce24, length) {
  const subkey = hsalsa20(key, nonce24.subarray(0, 16));
  const nonce8 = nonce24.subarray(16, 24);
  const out = Buffer.alloc(length);
  let offset = 0;
  let block = 0;
  while (offset < length) {
    const bb = salsa20Block(subkey, nonce8, block);
    const n = Math.min(64, length - offset);
    bb.copy(out, offset, 0, n);
    offset += n;
    block += 1;
  }
  return out;
}
function leToBig(bytes) {
  let v = 0n;
  for (let i = bytes.length - 1; i >= 0; i -= 1) v = (v << 8n) | BigInt(bytes[i]);
  return v;
}
function bigToLe(v, size) {
  const out = Buffer.alloc(size);
  let x = v;
  for (let i = 0; i < size; i += 1) { out[i] = Number(x & 0xffn); x >>= 8n; }
  return out;
}
function poly1305(key, msg) {
  const p = (1n << 130n) - 5n;
  const rBytes = Buffer.from(key.subarray(0, 16));
  rBytes[3] &= 15; rBytes[4] &= 252; rBytes[7] &= 15; rBytes[8] &= 252;
  rBytes[11] &= 15; rBytes[12] &= 252; rBytes[15] &= 15;
  const r = leToBig(rBytes);
  const s = leToBig(key.subarray(16, 32));
  let h = 0n;
  for (let i = 0; i < msg.length; i += 16) {
    const end = Math.min(i + 16, msg.length);
    const block = Buffer.concat([msg.subarray(i, end), Buffer.from([1])]);
    h = ((h + leToBig(block)) * r) % p;
  }
  h = (h + s) % (1n << 128n);
  return bigToLe(h, 16);
}
function secretbox(message, nonce24, key) {
  const full = Buffer.alloc(32 + message.length);
  message.copy(full, 32);
  const ks = xsalsa20Keystream(key, nonce24, full.length);
  const c = Buffer.alloc(full.length);
  for (let i = 0; i < full.length; i += 1) c[i] = full[i] ^ ks[i];
  const mac = poly1305(c.subarray(0, 32), c.subarray(32));
  return Buffer.concat([mac, c.subarray(32)]);
}

const KEY = Buffer.from(KEY_HEX, 'hex');

function vidlinkToken(mediaId, timestampSeconds) {
  const idBytes = Buffer.from(String(mediaId), 'utf8');
  const message = Buffer.alloc(idBytes.length + 8);
  idBytes.copy(message, 0);
  let ts = BigInt(timestampSeconds);
  for (let i = 0; i < 8; i += 1) {
    message[idBytes.length + 7 - i] = Number(ts & 0xffn);
    ts >>= 8n;
  }
  const nonce = Buffer.alloc(24);
  const box = secretbox(message, nonce, KEY);
  return Buffer.concat([nonce, box]).toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function playbackHeaders(quality) {
  const h = (quality && quality.headers) || {};
  const referer = String(h.referer || h.Referer || '').trim();
  const origin = String(h.origin || h.Origin || '').trim();
  if (!referer && !origin) return { 'User-Agent': 'ExoPlayer' };
  const out = { 'User-Agent': http.DEFAULT_UA };
  if (referer) out.Referer = referer;
  if (origin) out.Origin = origin;
  return out;
}

function declaredLanguage(quality, stream) {
  const fields = ['languages', 'language', 'lang', 'audio', 'label', 'title'];
  let text = fields.map(function (k) { return quality && quality[k] ? String(quality[k]) : ''; })
    .filter(Boolean).join(', ');
  if (!text && stream && stream.languages) text = String(stream.languages);
  return util.languageLabel(text);
}

function captionTracks(root, baseUrl) {
  const out = [];
  const seen = {};
  const addTrack = function (raw, langRaw, labelRaw) {
    const rawUrl = String(raw || '').trim().replace(/\\\//g, '/');
    if (!rawUrl) return;
    const url = util.resolveUrl(baseUrl, rawUrl);
    if (url.indexOf('http') !== 0 || seen[url]) return;
    seen[url] = true;
    const label = String(labelRaw || '').trim();
    const lang = util.languageNames(label)[0] || String(langRaw || '').trim() || label || 'Subtitle';
    out.push({ url: url, lang: lang, label: label || lang });
  };
  const walk = function (value, depth) {
    if (!value || depth > 6) return;
    if (Array.isArray(value)) {
      value.forEach(function (v) { walk(v, depth + 1); });
      return;
    }
    if (typeof value !== 'object') return;
    Object.keys(value).forEach(function (key) {
      const v = value[key];
      if (/caption|subtitle|track/i.test(key)) {
        (Array.isArray(v) ? v : [v]).forEach(function (entry) {
          if (typeof entry === 'string') addTrack(entry, '', '');
          else if (entry && typeof entry === 'object') {
            addTrack(entry.url || entry.file || entry.src || '', entry.language || entry.lang || '', entry.label || entry.name || '');
          }
        });
      }
      walk(v, depth + 1);
    });
  };
  walk(root, 0);
  return out;
}

function toStreams(json, mediaPage) {
  const stream = json && json.stream;
  if (!stream || typeof stream !== 'object') return [];
  const subtitles = captionTracks(json, mediaPage);
  const qualities = stream.qualities && typeof stream.qualities === 'object' ? stream.qualities : {};
  const out = [];
  Object.keys(qualities).forEach(function (key) {
    const q = qualities[key];
    if (!q || typeof q !== 'object') return;
    const url = String(q.url || '').trim();
    if (url.indexOf('http') !== 0) return;
    const height = Number(key) || util.parseHeight(key);
    if (!height || height < FLOOR) return;
    const declared = String(q.type || '').toLowerCase();
    const type = declared === 'hls' || declared === 'm3u8' || /\.m3u8(?:[?#]|$)/i.test(url)
      ? 'hls'
      : declared === 'dash' || declared === 'mpd' || /\.mpd(?:[?#]|$)/i.test(url) ? 'dash' : 'mp4';
    const s = {
      provider: module.exports.name,
      url: url,
      type: type,
      quality: util.qualityLabel(height),
      height: height,
      language: declaredLanguage(q, stream),
      size: '',
      title: '',
      headers: playbackHeaders(q),
    };
    if (subtitles.length) s.subtitles = subtitles;
    out.push(s);
  });
  out.sort(function (a, b) { return b.height - a.height; });
  return out;
}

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
    const type = ctx.type === 'tv' || ctx.type === 'series' ? 'tv' : 'movie';
    const season = Number(ctx.season) || 0;
    const episode = Number(ctx.episode) || 0;
    if (type === 'tv' && (season <= 0 || episode <= 0)) return [];
    const deadline = ctx.deadline || (Date.now() + (Number(ctx.timeoutMs) || 9000));
    const mediaPage = type === 'movie'
      ? ORIGIN + '/movie/' + id
      : ORIGIN + '/tv/' + id + '/' + season + '/' + episode;
    const headers = {
      'User-Agent': http.DEFAULT_UA,
      Accept: '*/*',
      'Accept-Language': 'en-US,en;q=0.9',
      Origin: ORIGIN,
      Referer: mediaPage,
    };

    let json = null;
    for (let i = 0; i < TOKEN_OFFSETS.length; i += 1) {
      if (Date.now() > deadline) break;
      const token = vidlinkToken(id, Math.floor(Date.now() / 1000) + TOKEN_OFFSETS[i]);
      const apiUrl = type === 'movie'
        ? ORIGIN + '/api/b/movie/' + token + '?multiLang=1'
        : ORIGIN + '/api/b/tv/' + token + '/' + season + '/' + episode + '?multiLang=1';
      const text = await net.getText(apiUrl, { timeoutMs: 6000, deadline: deadline, headers: headers });
      if (!text || text.trim() === 'null') continue;
      let parsed = null;
      try { parsed = JSON.parse(text); } catch (error) { continue; }
      if (!parsed || typeof parsed !== 'object') continue;
      if (!parsed.error && !parsed.code) { json = parsed; break; }
      const err = (parsed.error && typeof parsed.error === 'object') ? parsed.error : parsed;
      if (Number(err.code) === 2004) continue;
      return [];
    }
    if (!json) return [];

    let out = toStreams(json, mediaPage);
    if (!out.length) {
      const stream = json.stream || {};
      const masterUrl = String(stream.playlist || json.url || '').trim();
      if (masterUrl.indexOf('http') === 0 && Date.now() <= deadline) {
        const masterText = await net.getText(masterUrl, { timeoutMs: 6000, deadline: deadline, headers: headers });
        if (masterText && masterText.trimStart().indexOf('#EXTM3U') === 0) {
          const parsed = util.parseHlsMaster(masterText);
          const height = Number(parsed.height) || 0;
          if (!util.isKnownBelowFloor(height, FLOOR)) {
            const s = {
              provider: module.exports.name,
              url: masterUrl,
              type: 'hls',
              quality: util.qualityLabel(height),
              height: height,
              language: (parsed.languages || []).join(', '),
              size: '',
              title: '',
              headers: { 'User-Agent': 'ExoPlayer' },
            };
            const subtitles = captionTracks(json, mediaPage);
            if (subtitles.length) s.subtitles = subtitles;
            out = [s];
          }
        }
      }
    }
    if (!out.length) return [];

    // Movie qualities can be landing pages that only fail inconclusively
    // (slow host, no media response); keep only proven playable responses.
    const canVerify = net && typeof net.request === 'function';
    const checked = await http.parallelMap(out, 4, function (stream) {
      if (!canVerify) return stream;
      return streamProbe.verifyLink(net, stream.url, stream.headers, {
        timeoutMs: 2500,
        deadline: deadline,
      }).then(function (state) {
        return state === true ? stream : null;
      }, function () {
        return null;
      });
    });
    return checked.filter(Boolean);
  },

  _test: {
    vidlinkToken: vidlinkToken,
    toStreams: toStreams,
    captionTracks: captionTracks,
    playbackHeaders: playbackHeaders,
  },
};
