'use strict';

const crypto = require('crypto');
const http = require('../http');
const util = require('../util');
const tmdb = require('../tmdb');

const ORIGIN = 'https://play4u.org';
const SEAL_KEY = 'pa4u-stream-seal-v1';
const SEAL_PREFIX = 'pa!~';
const K_SEAL = 'f7329be5140bfa12d1865b74cb5b39a310bf83344e86a977dce89065d549f926';
const FLOOR = 720;
const STREAM_URL_RE = /"m3u8_url"\s*:\s*"([^"]+)"/g;

const SHA256_K = new Int32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const SHA256_H0 = new Int32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

function sha256Compress(words, state) {
  for (let i = 16; i < 64; i += 1) {
    const w15 = words[i - 15];
    const w2 = words[i - 2];
    const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
    const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
    words[i] = (words[i - 16] + s0 + words[i - 7] + s1) | 0;
  }
  let a = state[0];
  let b = state[1];
  let c = state[2];
  let d = state[3];
  let e = state[4];
  let f = state[5];
  let g = state[6];
  let h = state[7];
  for (let i = 0; i < 64; i += 1) {
    const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
    const ch = (e & f) ^ (~e & g);
    const t1 = (h + s1 + ch + SHA256_K[i] + words[i]) | 0;
    const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
    const maj = (a & b) ^ (a & c) ^ (b & c);
    const t2 = (s0 + maj) | 0;
    h = g;
    g = f;
    f = e;
    e = (d + t1) | 0;
    d = c;
    c = b;
    b = a;
    a = (t1 + t2) | 0;
  }
  state[0] = (state[0] + a) | 0;
  state[1] = (state[1] + b) | 0;
  state[2] = (state[2] + c) | 0;
  state[3] = (state[3] + d) | 0;
  state[4] = (state[4] + e) | 0;
  state[5] = (state[5] + f) | 0;
  state[6] = (state[6] + g) | 0;
  state[7] = (state[7] + h) | 0;
}

function targetWords(hex) {
  const clean = String(hex || '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(clean)) return null;
  const out = new Int32Array(8);
  for (let i = 0; i < 8; i += 1) out[i] = parseInt(clean.slice(i * 8, i * 8 + 8), 16) | 0;
  return out;
}

function findNonce(salt, target, max) {
  const wanted = targetWords(target);
  if (!wanted) return -1;
  const prefix = Buffer.from(String(salt == null ? '' : salt), 'utf8');
  const limit = Math.max(0, Math.min(Number(max) || 0, 10000000));
  const maxDigits = String(limit).length;
  if (prefix.length + (maxDigits > 1 ? maxDigits : 1) <= 55) {
    const block = new Uint8Array(64);
    const words = new Int32Array(64);
    const state = new Int32Array(8);
    for (let n = 0; n <= limit; n += 1) {
      block.fill(0);
      block.set(prefix, 0);
      let pos = prefix.length;
      let x = n;
      if (x === 0) {
        block[pos++] = 48;
      } else {
        const start = pos;
        while (x > 0) {
          block[pos++] = 48 + (x % 10);
          x = Math.floor(x / 10);
        }
        for (let l = start, r = pos - 1; l < r; l += 1, r -= 1) {
          const swap = block[l];
          block[l] = block[r];
          block[r] = swap;
        }
      }
      const bits = pos * 8;
      block[pos] = 0x80;
      block[60] = (bits >>> 24) & 255;
      block[61] = (bits >>> 16) & 255;
      block[62] = (bits >>> 8) & 255;
      block[63] = bits & 255;
      for (let j = 0; j < 16; j += 1) {
        words[j] = (block[j * 4] << 24) | (block[j * 4 + 1] << 16) | (block[j * 4 + 2] << 8) | block[j * 4 + 3];
      }
      state.set(SHA256_H0);
      sha256Compress(words, state);
      let match = true;
      for (let j = 0; j < 8; j += 1) {
        if (state[j] !== wanted[j]) {
          match = false;
          break;
        }
      }
      if (match) return n;
    }
    return -1;
  }
  for (let n = 0; n <= limit; n += 1) {
    const digest = crypto.createHash('sha256').update(prefix).update(String(n)).digest();
    let match = true;
    for (let j = 0; j < 8; j += 1) {
      if (digest.readInt32BE(j * 4) !== wanted[j]) {
        match = false;
        break;
      }
    }
    if (match) return n;
  }
  return -1;
}

function base64UrlDecode(text) {
  const clean = String(text || '').trim().replace(/=+$/, '');
  if (!clean || clean.length % 4 === 1 || /[^A-Za-z0-9_-]/.test(clean)) return null;
  try {
    return Buffer.from(clean.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  } catch (error) {
    return null;
  }
}

function paDecode(value) {
  const s = String(value == null ? '' : value).trim();
  if (!s) return '';
  if (s.indexOf(SEAL_PREFIX) !== 0) return s.indexOf('http') === 0 ? s : '';
  const raw = base64UrlDecode(s.slice(SEAL_PREFIX.length));
  if (!raw) return '';
  const key = Buffer.from(SEAL_KEY, 'utf8');
  const plain = Buffer.alloc(raw.length);
  for (let i = 0; i < raw.length; i += 1) plain[i] = raw[i] ^ key[i % key.length];
  const out = plain.toString('utf8');
  return out.indexOf('http') === 0 ? out : '';
}

function unsealK(k) {
  if (!k || typeof k !== 'object' || !k.s || !k.c || !k.b) return null;
  const max = Number(k.m) > 0 ? Number(k.m) : 150000;
  const nonce = findNonce(k.s, k.c, max);
  if (nonce < 0) return null;
  const key = crypto.createHash('sha256')
    .update(String(k.s) + ':' + nonce + ':' + K_SEAL, 'utf8')
    .digest();
  let raw;
  try {
    raw = Buffer.from(String(k.b), 'base64');
  } catch (error) {
    return null;
  }
  if (!raw.length) return null;
  const plain = Buffer.alloc(raw.length);
  for (let block = 0, offset = 0; offset < raw.length; block += 1, offset += 32) {
    const counter = Buffer.allocUnsafe(4);
    counter.writeUInt32BE(block, 0);
    const stream = crypto.createHash('sha256').update(key).update(counter).digest();
    const end = Math.min(offset + 32, raw.length);
    for (let i = offset; i < end; i += 1) plain[i] = raw[i] ^ stream[i - offset];
  }
  try {
    const parsed = JSON.parse(plain.toString('utf8').replace(/\0+$/, ''));
    return Array.isArray(parsed) ? parsed : null;
  } catch (error) {
    return null;
  }
}

function applyPatches(root, patches) {
  if (!root || !Array.isArray(patches)) return root;
  for (let i = 0; i < patches.length; i += 1) {
    const entry = patches[i];
    if (!Array.isArray(entry) || entry.length < 2) continue;
    const path = entry[0];
    if (!Array.isArray(path) || path.length < 2 || path[0] !== 'p') continue;
    let target = root;
    for (let j = 1; j < path.length - 1; j += 1) {
      const key = path[j];
      if (target == null) break;
      if (target[key] == null || typeof target[key] !== 'object') {
        target[key] = typeof path[j + 1] === 'number' ? [] : {};
      }
      target = target[key];
    }
    if (target != null && typeof target === 'object') target[path[path.length - 1]] = entry[1];
  }
  return root;
}

function playFromHtml(html) {
  const text = String(html || '');
  let from = 0;
  for (;;) {
    const marker = text.indexOf('__PA_PLAY__', from);
    if (marker < 0) return null;
    from = marker + 11;
    const eq = text.indexOf('=', from);
    if (eq < 0 || eq - from > 40) continue;
    let start = eq + 1;
    while (start < text.length && /\s/.test(text[start])) start += 1;
    if (text[start] !== '{') continue;
    const raw = util.extractBalancedJson(text, start);
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch (error) {
      /* try next occurrence */
    }
  }
}

function unlockPlay(play) {
  if (!play || typeof play !== 'object') return play;
  if (play.k && typeof play.k === 'object') {
    const patches = unsealK(play.k);
    if (patches) applyPatches(play, patches);
  }
  return play;
}

function streamUrls(html) {
  const out = [];
  const seen = {};
  function add(value) {
    const url = paDecode(value);
    if (url && !seen[url]) {
      seen[url] = true;
      out.push(url);
    }
  }
  const play = unlockPlay(playFromHtml(html));
  if (play && Array.isArray(play.streams)) {
    for (let i = 0; i < play.streams.length; i += 1) {
      const stream = play.streams[i];
      if (stream && typeof stream === 'object') add(stream.m3u8_url || stream.m3u8Url || '');
    }
  }
  const text = String(html || '');
  const re = new RegExp(STREAM_URL_RE.source, 'g');
  let match;
  while ((match = re.exec(text))) add(match[1]);
  return out;
}

function subtitleTracks(text, masterUrl) {
  const out = [];
  const seen = {};
  const re = /#EXT-X-MEDIA:([^\n\r]+)/gi;
  let match;
  while ((match = re.exec(String(text || '')))) {
    const attrs = match[1];
    const type = (attrs.match(/TYPE=([^,]+)/i) || [])[1] || '';
    if (!/SUBTITLES/i.test(type)) continue;
    const name = (attrs.match(/NAME="?([^",]+)"?/i) || [])[1] || '';
    const lang = (attrs.match(/LANGUAGE="?([^",]+)"?/i) || [])[1] || '';
    const uri = (attrs.match(/URI="?([^",]+)"?/i) || [])[1] || '';
    if (!uri) continue;
    const url = util.resolveUrl(masterUrl, uri.replace(/&amp;/gi, '&'));
    if (!/^https?:\/\//i.test(url) || seen[url]) continue;
    seen[url] = true;
    out.push({ url: url, lang: lang, label: name || lang });
  }
  return out;
}

function pad2(value) {
  const s = String(value || 0);
  return s.length < 2 ? '0' + s : s;
}

function budgetMs(deadline, cap) {
  if (!deadline) return cap;
  const left = deadline - Date.now();
  return left <= 0 ? 0 : Math.min(cap, left);
}

module.exports = {
  id: 'play4u',
  name: 'Play4u',
  speed: 'fast',
  supports: { movie: true, tv: true },
  raceTimeoutMs: 9000,
  toggle: {
    key: 'sourcePlay4u',
    label: 'Play4u',
    description: 'IMDb-keyed HLS catalogue with multi-audio streams and subtitles.',
  },

  async resolve(ctx) {
    const net = ctx.http || http;
    const type = ctx.type === 'tv' || ctx.type === 'series' ? 'tv' : 'movie';
    const season = Number(ctx.season) || 0;
    const episode = Number(ctx.episode) || 0;
    if (type === 'tv' && (season <= 0 || episode <= 0)) return [];
    const deadline = ctx.deadline || (Date.now() + (Number(ctx.timeoutMs) || 8000));

    let imdbId = tmdb.normalizeImdbId(ctx.imdbId) || tmdb.normalizeImdbId(ctx.inputId);
    if (!imdbId && Date.now() <= deadline) {
      const meta = await tmdb.awaitMeta(ctx);
      imdbId = tmdb.normalizeImdbId(ctx.imdbId) || (meta && tmdb.normalizeImdbId(meta.imdbId)) || '';
    }
    if (!imdbId) {
      ctx.log('play4u: missing imdb id, skipping');
      return [];
    }

    const page = type === 'tv'
      ? ORIGIN + '/series/' + imdbId + '/s-' + pad2(season) + '/ep-' + pad2(episode)
      : ORIGIN + '/watch/' + imdbId;

    const pageMs = budgetMs(deadline, 6000);
    if (pageMs <= 0) return [];
    let html = '';
    try {
      html = await net.getText(page, {
        timeoutMs: pageMs,
        deadline: deadline,
        headers: { Referer: ORIGIN + '/', 'User-Agent': http.DEFAULT_UA },
      });
    } catch (error) {
      return [];
    }
    const urls = streamUrls(html);
    for (let i = 0; i < urls.length; i += 1) {
      const masterMs = budgetMs(deadline, 4000);
      if (masterMs <= 0) break;
      let master = '';
      try {
        master = await net.getText(urls[i], {
          timeoutMs: masterMs,
          deadline: deadline,
          headers: { Referer: page, 'User-Agent': http.DEFAULT_UA },
        });
      } catch (error) {
        continue;
      }
      if (!master || String(master).trimStart().indexOf('#EXTM3U') !== 0) continue;
      const parsed = util.parseHlsMaster(master);
      const height = Number(parsed.height) || 0;
      if (util.isKnownBelowFloor(height, FLOOR)) continue;
      const stream = {
        provider: module.exports.name,
        url: urls[i],
        type: 'hls',
        quality: util.qualityLabel(height),
        height: height,
        language: (parsed.languages || []).join(', '),
        size: '',
        title: (module.exports.name + ' ' + util.qualityLabel(height)).trim(),
        headers: { Referer: page, 'User-Agent': http.DEFAULT_UA },
      };
      const subtitles = subtitleTracks(master, urls[i]);
      if (subtitles.length) stream.subtitles = subtitles;
      return [stream];
    }
    return [];
  },

  _test: {
    paDecode: paDecode,
    findNonce: findNonce,
    unsealK: unsealK,
    applyPatches: applyPatches,
    playFromHtml: playFromHtml,
    unlockPlay: unlockPlay,
    streamUrls: streamUrls,
    subtitleTracks: subtitleTracks,
  },
};
