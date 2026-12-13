'use strict';

const http = require('../http');
const util = require('../util');
const tmdb = require('../tmdb');

const ORIGIN = 'https://bikiniflix.xyz';
const MEDIA_BASE = 'https://media.bikiniflix.xyz';
const FLOOR = 720;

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

function bikiniCaptions(json, base) {
  const out = [];
  const seen = {};
  const arr = (json && (json.captions || json.subtitles)) || [];
  if (!Array.isArray(arr)) return out;
  arr.forEach(function (cap) {
    if (!cap || typeof cap !== 'object') return;
    const raw = String(cap.url || cap.file || cap.src || '').trim();
    if (!raw) return;
    const url = util.resolveUrl(base, raw);
    if (!/^https?:\/\//i.test(url) || seen[url]) return;
    seen[url] = true;
    const label = String(cap.label || '').trim();
    const lang = String(cap.language || cap.lang || label || '').trim() || 'Subtitle';
    out.push({ url: url, lang: lang, label: label || lang });
  });
  return out;
}

function bikiniAsset(jsonText, base) {
  if (!jsonText) return null;
  let json = null;
  try { json = JSON.parse(jsonText); } catch (error) { return null; }
  const rawUrl = String((json && json.url) || '').trim();
  if (!rawUrl) return null;
  return { url: util.resolveUrl(base, rawUrl), subtitles: bikiniCaptions(json, base) };
}

function budgetMs(deadline, cap) {
  if (!deadline) return cap;
  const left = deadline - Date.now();
  return left <= 0 ? 0 : Math.min(cap, left);
}

module.exports = {
  id: 'bikiniflix',
  name: 'BikiniFlix',
  speed: 'fast',
  supports: { movie: true, tv: true },
  raceTimeoutMs: 9000,
  toggle: {
    key: 'sourceBikiniflix',
    label: 'BikiniFlix',
    description: 'TMDB-keyed asset API with adaptive HLS renditions and captions.',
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
      ctx.log('bikiniflix: missing tmdb id, skipping');
      return [];
    }

    const apiUrl = type === 'tv'
      ? MEDIA_BASE + '/source1/tv/' + id + '/' + season + '/' + episode + '?format=png&title=' + id
      : MEDIA_BASE + '/source1/movie/' + id + '?format=png&title=' + id;
    const watchReferer = type === 'tv'
      ? ORIGIN + '/watch/tv/' + id + '/' + season + '/' + episode
      : ORIGIN + '/watch/movie/' + id;
    const apiMs = budgetMs(deadline, 6000);
    if (apiMs <= 0) return [];
    const jsonText = await net.getText(apiUrl, {
      timeoutMs: apiMs,
      deadline: deadline,
      headers: { Origin: ORIGIN, Referer: watchReferer, 'User-Agent': http.DEFAULT_UA },
    });
    const asset = bikiniAsset(jsonText, MEDIA_BASE);
    if (!asset) return [];

    const masterMs = budgetMs(deadline, 4000);
    if (masterMs <= 0) return [];
    let master = '';
    try {
      master = await net.getText(asset.url, {
        timeoutMs: masterMs,
        deadline: deadline,
        headers: { Referer: ORIGIN + '/', 'User-Agent': http.DEFAULT_UA },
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
      url: asset.url,
      type: 'hls',
      quality: util.qualityLabel(height),
      height: height,
      language: (parsed.languages || []).join(', '),
      size: '',
      title: (module.exports.name + ' ' + util.qualityLabel(height)).trim(),
      headers: { Referer: ORIGIN + '/', 'User-Agent': http.DEFAULT_UA },
    };
    const seen = {};
    const subtitles = [];
    asset.subtitles.concat(subtitleTracks(master, asset.url)).forEach(function (track) {
      if (!track || !track.url || seen[track.url]) return;
      seen[track.url] = true;
      subtitles.push(track);
    });
    if (subtitles.length) stream.subtitles = subtitles;
    return [stream];
  },

  _test: {
    bikiniAsset: bikiniAsset,
    bikiniCaptions: bikiniCaptions,
    subtitleTracks: subtitleTracks,
  },
};
