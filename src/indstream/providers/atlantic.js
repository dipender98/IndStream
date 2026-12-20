'use strict';

const http = require('../http');
const util = require('../util');
const tmdb = require('../tmdb');

const API_HOST = 'https://stream.hls.lol';
const REFERER = 'https://atlantic.bz/';
const FLOOR = 720;
// This API rejects the shared default User-Agent.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36';

function trackUrl(type, tmdbId, season, episode) {
  let base = API_HOST + '/mbox?tmdbId=' + encodeURIComponent(String(tmdbId || '')) + '&type=' + type;
  if (type === 'tv' || type === 'series') {
    base += '&seasonId=' + encodeURIComponent(String(season || 0)) + '&episodeId=' + encodeURIComponent(String(episode || 0));
  }
  return base;
}

function heightOf(quality) {
  return util.parseHeight(String(quality || ''));
}

function budgetMs(deadline, cap) {
  if (!deadline) return cap;
  const left = deadline - Date.now();
  return left <= 0 ? 0 : Math.min(cap, left);
}

module.exports = {
  id: 'atlantic',
  name: 'Atlantic',
  speed: 'fast',
  supports: { movie: true, tv: true },
  raceTimeoutMs: 8000,
  toggle: {
    key: 'sourceAtlantic',
    label: 'Atlantic',
    description: 'TMDB-keyed JSON API with direct MP4 tracks up to 1080p and multi-language audio.',
  },

  async resolve(ctx) {
    const net = ctx.http || http;
    const type = ctx.type === 'tv' || ctx.type === 'series' ? 'tv' : 'movie';
    const season = Number(ctx.season) || 0;
    const episode = Number(ctx.episode) || 0;
    if (type === 'tv' && (season <= 0 || episode <= 0)) return [];
    if (!ctx.tmdbId) await tmdb.awaitMeta(ctx, 1500);
    const tmdbId = String(ctx.tmdbId || '');
    if (!tmdbId) {
      ctx.log('atlantic: missing tmdb id, skipping');
      return [];
    }
    const deadline = ctx.deadline || (Date.now() + (Number(ctx.timeoutMs) || 8000));
    const pageMs = budgetMs(deadline, 6000);
    if (pageMs <= 0) return [];
    let json = null;
    try {
      json = await net.getJson(trackUrl(type, tmdbId, season, episode), {
        timeoutMs: pageMs,
        deadline: deadline,
        headers: {
          'User-Agent': UA,
          Accept: 'application/json, text/plain, */*',
          'Accept-Language': 'en-US,en;q=0.9',
          Referer: REFERER,
          Origin: 'https://atlantic.bz',
        },
      });
    } catch (error) {
      return [];
    }
    const tracks = json && Array.isArray(json.tracks) ? json.tracks : [];
    if (!tracks.length) return [];

    const out = [];
    const seen = {};
    tracks.forEach(function (track) {
      if (!track || typeof track !== 'object') return;
      const url = String(track.url || '').trim();
      if (!url || /^https?:/i.test(url) === false || seen[url]) return;
      seen[url] = true;
      const height = heightOf(track.quality);
      if (util.isKnownBelowFloor(height, FLOOR)) return;
      const lang = util.languageLabel(track.lang) || (String(track.lang || '').trim() ? 'Unknown' : '');
      const isMp4 = /\.mp4(\?|$)/i.test(url);
      out.push({
        provider: module.exports.name,
        url: url,
        type: isMp4 ? 'mp4' : 'hls',
        quality: util.qualityLabel(height),
        height: height,
        language: lang,
        size: '',
        title: (module.exports.name + ' ' + util.qualityLabel(height)).trim(),
        headers: {
          'User-Agent': UA,
          Referer: REFERER,
          Origin: 'https://atlantic.bz',
        },
      });
    });

    out.sort(function (a, b) { return b.height - a.height; });
    return out;
  },

  _test: {
    trackUrl: trackUrl,
    heightOf: heightOf,
  },
};
