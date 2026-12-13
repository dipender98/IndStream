'use strict';

const http = require('../http');
const util = require('../util');
const tmdb = require('../tmdb');

const ORIGIN = 'https://play4u.org';
const SEAL_KEY = 'pa4u-stream-seal-v1';
const SEAL_PREFIX = 'pa!~';
const FLOOR = 720;
const STREAM_URL_RE = /"m3u8_url"\s*:\s*"([^"]+)"/g;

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

function streamUrls(html) {
  const out = [];
  const seen = {};
  const re = new RegExp(STREAM_URL_RE.source, 'g');
  let match;
  while ((match = re.exec(String(html || '')))) {
    const url = paDecode(match[1]);
    if (url && !seen[url]) {
      seen[url] = true;
      out.push(url);
    }
  }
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
    streamUrls: streamUrls,
    subtitleTracks: subtitleTracks,
  },
};
