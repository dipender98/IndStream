'use strict';

const http = require('../http');
const util = require('../util');
const tmdb = require('../tmdb');

const ORIGIN = 'https://punkflix.net';
const PLAYER_ORIGIN = 'https://player.cinezo.live';
const FLOOR = 720;

function apiUrl(type, id, season, episode) {
  return type === 'tv'
    ? ORIGIN + '/tv/' + id + '/' + season + '/' + episode + '.json'
    : ORIGIN + '/movie/' + id + '.json';
}

function playerReferer(type, id, season, episode) {
  return type === 'tv'
    ? PLAYER_ORIGIN + '/embed/tv/' + id + '/' + season + '/' + episode
    : PLAYER_ORIGIN + '/embed/movie/' + id;
}

function hlsFromJson(json) {
  const stream = (json && json.stream) || {};
  const url = String(stream.hls || stream.original || '').trim();
  return url.indexOf('http') === 0 ? url : '';
}

function declaredLanguages(json, parsed) {
  const fromMaster = (parsed && parsed.languages) || [];
  if (fromMaster.length) return fromMaster;
  const codes = ((json && json.audio) || []).map(function (track) {
    return track && track.language ? String(track.language) : '';
  }).filter(Boolean);
  return util.languageNames(codes.join(' '));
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
  id: 'punkflix',
  name: 'Punkflix',
  speed: 'very-fast',
  supports: { movie: true, tv: true },
  raceTimeoutMs: 9000,
  toggle: {
    key: 'sourcePunkflix',
    label: 'Punkflix',
    description: 'TMDB-keyed JSON API with multi-audio HLS and signed CDN links.',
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
      ctx.log('punkflix: missing tmdb id, skipping');
      return [];
    }

    const referer = playerReferer(type, id, season, episode);
    const apiMs = budgetMs(deadline, 6000);
    if (apiMs <= 0) return [];
    let json = null;
    try {
      json = await net.getJson(apiUrl(type, id, season, episode), {
        timeoutMs: apiMs,
        deadline: deadline,
        headers: { Origin: PLAYER_ORIGIN, Referer: referer, 'User-Agent': http.DEFAULT_UA },
      });
    } catch (error) {
      return [];
    }
    const masterUrl = hlsFromJson(json);
    if (!masterUrl) return [];

    const masterMs = budgetMs(deadline, 4000);
    if (masterMs <= 0) return [];
    let master = '';
    try {
      master = await net.getText(masterUrl, {
        timeoutMs: masterMs,
        deadline: deadline,
        headers: { Referer: referer, 'User-Agent': http.DEFAULT_UA },
      });
    } catch (error) {
      return [];
    }
    if (!master || String(master).trimStart().indexOf('#EXTM3U') !== 0) return [];
    const parsed = util.parseHlsMaster(master);
    const height = Number(parsed.height) || 0;
    if (util.isKnownBelowFloor(height, FLOOR)) return [];
    const stream = {
      provider: module.exports.name,
      url: masterUrl,
      type: 'hls',
      quality: util.qualityLabel(height),
      height: height,
      language: declaredLanguages(json, parsed).join(', '),
      size: '',
      title: (module.exports.name + ' ' + util.qualityLabel(height)).trim(),
      headers: { Referer: referer, 'User-Agent': http.DEFAULT_UA },
    };
    const subtitles = subtitleTracks(master, masterUrl);
    if (subtitles.length) stream.subtitles = subtitles;
    return [stream];
  },

  _test: {
    apiUrl: apiUrl,
    playerReferer: playerReferer,
    hlsFromJson: hlsFromJson,
    declaredLanguages: declaredLanguages,
    subtitleTracks: subtitleTracks,
  },
};
