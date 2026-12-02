'use strict';

const http = require('../http');
const util = require('../util');
const tmdb = require('../tmdb');

const BASE = 'https://7movies.ws';
const REFERER = 'https://7movies.ws/';

module.exports = {
  id: '7movies',
  name: '7Movies',
  speed: 'fast',
  supports: { movie: true, tv: true },
  raceTimeoutMs: 15000,
  toggle: {
    key: 'sourceSevenMovies',
    label: '7Movies',
    description: 'Multi-audio 4K/1080p download renditions.',
  },

  async resolve(ctx) {
    const net = ctx.http || http;
    const type = ctx.type === 'tv' ? 'tv' : 'movie';
    const season = Number(ctx.season) || 0;
    const episode = Number(ctx.episode) || 0;
    if (ctx.deadline && Date.now() >= ctx.deadline) return [];
    if (!ctx.tmdbId) await tmdb.awaitMeta(ctx);
    if (!ctx.tmdbId) {
      ctx.log('7movies: missing tmdb id, skipping');
      return [];
    }
    if (type === 'tv' && (season <= 0 || episode <= 0)) return [];

    const headers = { 'User-Agent': http.DEFAULT_UA, Referer: REFERER };
    const deadline = ctx.deadline || Date.now() + (ctx.timeoutMs || 10000);
    const listUrl = type === 'movie'
      ? BASE + '/api/downloads?type=movie&id=' + ctx.tmdbId
      : BASE + '/api/downloads?type=tv&id=' + ctx.tmdbId + '&season=' + season + '&episode=' + episode;

    const listJson = await net.getJson(listUrl, { timeoutMs: 6000, headers: headers }).catch(function () { return null; });
    const rows = apiDownloadRows(listJson);
    if (!rows.length) return [];

    const selected = rows;
    const resolved = await Promise.all(selected.map(async function (row) {
      if (Date.now() >= deadline - 300) return null;
      const fileUrl = BASE + '/api/downloads/file?t=' + encodeURIComponent(row.token);
      const reply = await net.getJson(fileUrl, { timeoutMs: 5000, headers: headers }).catch(function () { return null; });
      const url = reply && typeof reply.url === 'string' ? reply.url.trim() : '';
      if (!url || url.indexOf('http') !== 0) return null;
      return { row: row, url: url };
    }));

    const out = [];
    const seen = {};
    resolved.forEach(function (item) {
      if (!item || seen[item.url]) return;
      seen[item.url] = true;
      const row = item.row;
      const isDash = /\.mpd(?:[?#]|$)/i.test(item.url);
      const isHls = /\.m3u8(?:[?#]|$)/i.test(item.url);
      out.push({
        provider: module.exports.name,
        url: item.url,
        type: isDash ? 'dash' : (isHls ? 'hls' : 'mp4'),
        quality: util.qualityLabel(row.height),
        height: row.height,
        language: row.languages,
        size: row.size,
        title: row.file,
        headers: headers,
      });
    });

    if (!out.length) return [];
    if (out.length) await tmdb.awaitMeta(ctx, 400);
    return out;
  },
};

function apiDownloadRows(json) {
  const rows = json && Array.isArray(json.rows) ? json.rows : [];
  const out = [];
  rows.forEach(function (row) {
    if (!row || typeof row !== 'object') return;
    const token = String(row.token || '').trim();
    if (!token) return;
    const height = util.parseHeight(String(row.quality || ''));
    if (height > 0 && height < 720) return;
    const langs = Array.isArray(row.languages)
      ? row.languages.filter(function (l) { return typeof l === 'string' && l.trim(); })
      : [];
    out.push({
      file: String(row.file || '').trim(),
      height: height,
      size: String(row.size || '').trim(),
      languages: util.languageNames(langs.join(', ')).join(', '),
      token: token,
    });
  });
  out.sort(function (a, b) { return b.height - a.height; });
  return out;
}

module.exports._test = {
  apiDownloadRows: apiDownloadRows,
};
