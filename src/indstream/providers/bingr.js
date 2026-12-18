'use strict';

const http = require('../http');
const util = require('../util');
const tmdb = require('../tmdb');

const ORIGIN = 'https://bingr.st';
const FLOOR = 720;
const M3U8_RE = /https?:\/\/[^\s"'<>\\]+\.m3u8[^\s"'<>\\]*/gi;

function watchUrl(type, id, season, episode) {
  return type === 'tv'
    ? ORIGIN + '/watch/tv/' + id + '/' + season + '/' + episode
    : ORIGIN + '/watch/movie/' + id;
}

function masterUrls(html) {
  if (!html) return [];
  const text = String(html)
    .replace(/\\\//g, '/')
    .replace(/\\u0026/gi, '&')
    .replace(/\\u003d/gi, '=')
    .replace(/\\u003f/gi, '?');
  const found = [];
  const seen = {};
  const re = new RegExp(M3U8_RE.source, 'gi');
  let match;
  while ((match = re.exec(text))) {
    const url = String(match[0] || '').trim();
    if (!/^https?:\/\//i.test(url) || seen[url]) continue;
    seen[url] = true;
    found.push(url);
  }
  found.sort(function (a, b) {
    const score = function (u) {
      if (/rousav\.tech/i.test(u)) return 2;
      if (/\/(?:media|tvshows)\//i.test(u)) return 1;
      return 0;
    };
    return score(b) - score(a);
  });
  return found;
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

function budgetMs(deadline, cap) {
  if (!deadline) return cap;
  const left = deadline - Date.now();
  return left <= 0 ? 0 : Math.min(cap, left);
}

module.exports = {
  id: 'bingr',
  name: 'Bingr',
  speed: 'fast',
  supports: { movie: true, tv: true },
  raceTimeoutMs: 9000,
  toggle: {
    key: 'sourceBingr',
    label: 'Bingr',
    description: 'TMDB-keyed watch pages with multi-audio HLS and subtitle tracks.',
  },

  async resolve(ctx) {
    const net = ctx.http || http;
    const type = ctx.type === 'tv' || ctx.type === 'series' ? 'tv' : 'movie';
    const season = Number(ctx.season) || 0;
    const episode = Number(ctx.episode) || 0;
    if (type === 'tv' && (season <= 0 || episode <= 0)) return [];
    const deadline = ctx.deadline || (Date.now() + (Number(ctx.timeoutMs) || 8000));
    if (!ctx.tmdbId) await tmdb.awaitMeta(ctx);
    const id = String(ctx.tmdbId || '');
    if (!id) {
      ctx.log('bingr: missing tmdb id, skipping');
      return [];
    }

    const page = watchUrl(type, id, season, episode);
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
    const candidates = masterUrls(html);
    for (let i = 0; i < candidates.length; i += 1) {
      const masterMs = budgetMs(deadline, 4000);
      if (masterMs <= 0) break;
      const masterUrl = candidates[i];
      let master = '';
      try {
        master = await net.getText(masterUrl, {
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
        url: masterUrl,
        type: 'hls',
        quality: util.qualityLabel(height),
        height: height,
        language: (parsed.languages || []).join(', '),
        size: '',
        title: (module.exports.name + ' ' + util.qualityLabel(height)).trim(),
        headers: { Referer: page, 'User-Agent': http.DEFAULT_UA },
      };
      const subtitles = subtitleTracks(master, masterUrl);
      if (subtitles.length) stream.subtitles = subtitles;
      return [stream];
    }
    return [];
  },

  _test: {
    watchUrl: watchUrl,
    masterUrls: masterUrls,
    subtitleTracks: subtitleTracks,
  },
};
