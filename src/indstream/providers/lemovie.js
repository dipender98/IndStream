'use strict';

const http = require('../http');
const util = require('../util');
const tmdb = require('../tmdb');

const ORIGIN = 'https://lemovie.site';
const EMBED_BASE = 'https://embed.lemovie.site';
const FLOOR = 720;
const STREAM_URL_VAR_RE = /\bstreamUrl\s*=\s*"([^"]+)"/;
const PLAYLIST_PATH_RE = /"(\/playlist-linode\/[^"]+)"/;

function playlistUrl(type, id, season, episode) {
  const root = EMBED_BASE + '/playlist-linode/';
  if (type === 'tv') return root + 'tv/' + id + '/' + season + '/' + episode + '/master.m3u8';
  return root + 'movie/' + id + '/master.m3u8';
}

function streamUrlFromHtml(html) {
  const text = String(html || '');
  const match = text.match(STREAM_URL_VAR_RE) || text.match(PLAYLIST_PATH_RE);
  const raw = match ? String(match[1] || '').trim() : '';
  return raw.indexOf('http') === 0 || raw.charAt(0) === '/' ? raw : '';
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
  id: 'lemovie',
  name: 'LEMovie',
  speed: 'fast',
  supports: { movie: true, tv: true },
  raceTimeoutMs: 9000,
  toggle: {
    key: 'sourceLemovie',
    label: 'LEMovie',
    description: 'TMDB-keyed embed player with multi-audio HLS and subtitle groups.',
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
      ctx.log('lemovie: missing tmdb id, skipping');
      return [];
    }

    const page = type === 'tv'
      ? EMBED_BASE + '/embed/tv/' + id + '/' + season + '/' + episode
      : EMBED_BASE + '/embed/movie/' + id;
    let masterUrl = playlistUrl(type, id, season, episode);
    let master = '';
    const directMs = budgetMs(deadline, 2500);
    if (directMs > 0) {
      try {
        master = await net.getText(masterUrl, {
          timeoutMs: directMs,
          deadline: deadline,
          headers: { Referer: page, 'User-Agent': http.DEFAULT_UA },
        });
      } catch (error) {
        master = '';
      }
    }
    if (!master || String(master).trimStart().indexOf('#EXTM3U') !== 0) {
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
      const rawUrl = streamUrlFromHtml(html);
      if (!rawUrl) return [];
      masterUrl = util.resolveUrl(page, rawUrl);
      const masterMs = budgetMs(deadline, 4000);
      if (masterMs <= 0) return [];
      try {
        master = await net.getText(masterUrl, {
          timeoutMs: masterMs,
          deadline: deadline,
          headers: { Referer: page, 'User-Agent': http.DEFAULT_UA },
        });
      } catch (error) {
        return [];
      }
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
      language: (parsed.languages || []).join(', '),
      size: '',
      title: (module.exports.name + ' ' + util.qualityLabel(height)).trim(),
      headers: { Referer: page, 'User-Agent': http.DEFAULT_UA },
    };
    const subtitles = subtitleTracks(master, masterUrl);
    if (subtitles.length) stream.subtitles = subtitles;
    return [stream];
  },

  _test: {
    streamUrlFromHtml: streamUrlFromHtml,
    playlistUrl: playlistUrl,
    subtitleTracks: subtitleTracks,
  },
};
