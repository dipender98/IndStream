'use strict';

const http = require('../http');
const util = require('../util');
const tmdb = require('../tmdb');

const ORIGIN = 'https://api.insertunit.ws';
const FLOOR = 720;
const MAX_MASTERS = 6;
const M3U8_RE = /https?:\/\/[^\s"'<>\\]+\.m3u8[^\s"'<>\\]*/gi;

function embedUrl(type, imdbId, season, episode) {
  const base = ORIGIN + '/embed/imdb/' + encodeURIComponent(String(imdbId || ''));
  return type === 'tv' ? base + '?season=' + season + '&episode=' + episode : base;
}

function masterUrls(html) {
  if (!html) return [];
  const text = String(html).replace(/&amp;/gi, '&').replace(/\\\//g, '/');
  const out = [];
  const seen = {};
  let match;
  M3U8_RE.lastIndex = 0;
  while ((match = M3U8_RE.exec(text))) {
    const url = String(match[0] || '').trim();
    if (!/^https?:\/\//i.test(url) || seen[url]) continue;
    seen[url] = true;
    out.push(url);
  }
  return out;
}

function budgetMs(deadline, cap) {
  if (!deadline) return cap;
  const left = deadline - Date.now();
  return left <= 0 ? 0 : Math.min(cap, left);
}

module.exports = {
  id: 'insertunit',
  name: 'InsertUnit',
  speed: 'fast',
  supports: { movie: true, tv: true },
  raceTimeoutMs: 8000,
  toggle: {
    key: 'sourceInsertunit',
    label: 'InsertUnit',
    description: 'IMDb-keyed embed with direct multi-language HLS masters.',
  },

  async resolve(ctx) {
    const net = ctx.http || http;
    const type = ctx.type === 'tv' || ctx.type === 'series' ? 'tv' : 'movie';
    const season = Number(ctx.season) || 0;
    const episode = Number(ctx.episode) || 0;
    if (type === 'tv' && (season <= 0 || episode <= 0)) return [];
    if (!ctx.imdbId) await tmdb.awaitMeta(ctx, 1500);
    const imdbId = String(ctx.imdbId || '').trim();
    if (!/^tt\d+$/i.test(imdbId)) {
      ctx.log('insertunit: missing imdb id, skipping');
      return [];
    }
    const deadline = ctx.deadline || (Date.now() + (Number(ctx.timeoutMs) || 8000));
    const page = embedUrl(type, imdbId, season, episode);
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
    const candidates = masterUrls(html).slice(0, MAX_MASTERS);
    if (!candidates.length) return [];

    const probed = await http.parallelMap(candidates, 4, async function (masterUrl) {
      const masterMs = budgetMs(deadline, 4000);
      if (masterMs <= 0) return null;
      try {
        const master = await net.getText(masterUrl, {
          timeoutMs: masterMs,
          deadline: deadline,
          headers: { Referer: page, 'User-Agent': http.DEFAULT_UA },
        });
        if (!master || String(master).trimStart().indexOf('#EXTM3U') !== 0) return null;
        const parsed = util.parseHlsMaster(master);
        const height = Number(parsed.height) || 0;
        if (util.isKnownBelowFloor(height, FLOOR)) return null;
        return { url: masterUrl, height: height, languages: parsed.languages || [] };
      } catch (error) {
        return null;
      }
    });
    const best = probed
      .filter(Boolean)
      .sort(function (a, b) { return b.height - a.height; })[0];
    if (!best) return [];
    const language = util.languageLabel(best.languages.join(' ')) || best.languages.slice(0, 3).join(', ');
    return [{
      provider: module.exports.name,
      url: best.url,
      type: 'hls',
      quality: util.qualityLabel(best.height),
      height: best.height,
      language: language,
      size: '',
      title: (module.exports.name + ' ' + util.qualityLabel(best.height)).trim(),
      headers: { Referer: page, 'User-Agent': http.DEFAULT_UA },
    }];
  },

  _test: {
    embedUrl: embedUrl,
    masterUrls: masterUrls,
  },
};
