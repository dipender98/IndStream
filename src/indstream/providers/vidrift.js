'use strict';

const http = require('../http');
const util = require('../util');
const tmdb = require('../tmdb');

const BASE = 'https://embed.vidrift.net';
const SOURCE_PROVIDERS = ['titan', 'atlas', 'lyra', 'orion'];

module.exports = {
  id: 'vidrift',
  name: 'Vidrift',
  speed: 'fast',
  supports: { movie: true, tv: true },
  raceTimeoutMs: 5000,
  toggle: {
    key: 'sourceVidrift',
    label: 'Vidrift',
    description: 'Boot-token HLS player with per-audio-language renditions.',
  },

  async resolve(ctx) {
    const net = ctx.http || http;
    const type = ctx.type;
    const season = Number(ctx.season) || 0;
    const episode = Number(ctx.episode) || 0;
    if (ctx.deadline && Date.now() >= ctx.deadline) return [];
    if (!ctx.tmdbId) await tmdb.awaitMeta(ctx);
    if (!ctx.tmdbId) {
      ctx.log('vidrift: missing tmdb id, skipping');
      return [];
    }
    if (type === 'tv' && (season <= 0 || episode <= 0)) return [];

    const fetchText = typeof net.get2Text === 'function'
      ? function (url, options) { return net.get2Text(url, options); }
      : function (url, options) { return net.getText(url, options); };
    const fetchJson = typeof net.get2Json === 'function'
      ? function (url, options) { return net.get2Json(url, options); }
      : function (url, options) { return net.getJson(url, options); };

    const pagePath = type === 'movie'
      ? '/embed/movie/' + ctx.tmdbId
      : '/embed/tv/' + ctx.tmdbId + '/' + season + '/' + episode;
    const deadline = ctx.deadline || Date.now() + (Number(ctx.timeoutMs) || 5000);
    const budget = Math.min(ctx.timeoutMs || 4000, 8000);
    const bounded = function () { return Math.max(600, Math.min(budget, deadline - Date.now())); };
    const html = await fetchText(BASE + pagePath, {
      timeoutMs: bounded(),
      deadline: deadline,
      headers: {
        Accept: '*/*',
        Referer: BASE + '/',
        'Sec-Fetch-Dest': 'iframe',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Site': 'cross-site',
      },
    }).catch(function () { return ''; });
    const meta = metaFromHtml(html);
    if (!meta) {
      ctx.log('vidrift: embed page missing metadata');
      return [];
    }

    const out = [];
    const seen = {};
    const token = String(meta.playbackToken || '');
    const parent = String(meta.parent || '');

    // The embed now leads with a direct master; prefer it over the source ladder.
    const bigbang = bigbangUrls(meta);
    for (let bi = 0; bi < bigbang.length && !out.length; bi += 1) {
      const masterMs = Math.max(600, Math.min(bounded(), 4000));
      let master = '';
      try {
        master = await fetchText(bigbang[bi], {
          timeoutMs: masterMs,
          deadline: deadline,
          headers: { Accept: '*/*', Referer: BASE + '/' },
        });
      } catch (error) {
        master = '';
      }
      if (!master || String(master).trimStart().indexOf('#EXTM3U') !== 0) continue;
      const parsed = util.parseHlsMaster(master);
      const height = Number(parsed.height) || 0;
      if (util.isKnownBelowFloor(height, 720)) continue;
      const stream = {
        provider: module.exports.name,
        url: bigbang[bi],
        type: 'hls',
        quality: util.qualityLabel(height),
        height: height,
        language: (parsed.languages || []).join(', '),
        server: 'BigBang',
        size: '',
        title: '',
      };
      const subs = subtitleTracks(master, bigbang[bi]);
      if (subs.length) stream.subtitles = subs;
      seen[stream.url] = true;
      out.push(stream);
    }
    if (token && !out.length) {
      const sourcePath = type === 'movie'
        ? 'movie/' + ctx.tmdbId
        : 'tv/' + ctx.tmdbId + '/' + season + '/' + episode;
      const jsonHeaders = { Accept: 'application/json', Referer: BASE + '/' };
      const jobs = SOURCE_PROVIDERS.map(function (provider) {
        const url = BASE + '/api/source/' + sourcePath +
          '?token=' + encodeURIComponent(token) +
          '&provider=' + provider +
          '&parent=' + encodeURIComponent(parent);
        return fetchJson(url, { timeoutMs: bounded(), deadline: deadline, headers: jsonHeaders })
          .then(function (json) { return { json: json, provider: provider }; }, function () { return null; });
      });
      const first = await http.firstSuccess(jobs, function (value) {
        return value && sourceStreams(value.json).some(function (s) { return !s.height || s.height >= 720; });
      });
      if (first) sourceStreams(first.json, serverLabelOf(first.provider)).forEach(function (stream) {
        if (seen[stream.url]) return;
        seen[stream.url] = true;
        out.push(stream);
      });
    }

    if (!out.length) {
      vidriftStreams(meta).forEach(function (stream) {
        if (seen[stream.url]) return;
        seen[stream.url] = true;
        out.push(stream);
      });
    }

    out.forEach(function (stream) {
      stream.provider = module.exports.name;
      stream.headers = { 'User-Agent': http.DEFAULT_UA, Referer: BASE + '/' };
    });

    if (out.length && ctx.deadline && Date.now() < ctx.deadline) {
      await http.parallelMap(out, 4, function (stream) {
        const subUrl = stream._subtitleListUrl;
        delete stream._subtitleListUrl;
        if (!subUrl) return Promise.resolve();
        const subFull = subUrl.indexOf('http') === 0
          ? subUrl
          : BASE + (subUrl.charAt(0) === '/' ? subUrl : '/' + subUrl);
        return net.getJson(subFull, { timeoutMs: Math.min(3000, bounded()), deadline: deadline }).then(function (json) {
          const tracks = json && Array.isArray(json.tracks) ? json.tracks : [];
          const subtitles = [];
          tracks.slice(0, 30).forEach(function (track) {
            if (!track || typeof track !== 'object') return;
            const rel = track.url ? String(track.url) : '';
            if (!rel) return;
            subtitles.push({
              id: 'vidrift-' + (track.code || subtitles.length),
              url: rel.indexOf('http') === 0 ? rel : BASE + (rel.charAt(0) === '/' ? rel : '/' + rel),
              lang: track.lang || '',
              label: track.label || track.lang || '',
            });
          });
          if (subtitles.length) stream.subtitles = subtitles;
        }, function () {
          /* subtitle tracks are best effort */
        });
      });
    } else {
      out.forEach(function (stream) {
        delete stream._subtitleListUrl;
      });
    }
    return out;
  },
};

function metaFromHtml(html) {
  const text = String(html || '');
  const marker = text.indexOf('var embedMeta');
  if (marker < 0) return null;
  const brace = text.indexOf('{', marker);
  if (brace < 0) return null;
  const json = balancedObject(text, brace);
  if (!json) return null;
  try {
    return JSON.parse(json);
  } catch (error) {
    return null;
  }
}

function balancedObject(text, start) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text.charAt(i);
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return '';
}

function bigbangUrls(meta) {
  const out = [];
  const seen = {};
  ['bigbangUrl', 'bigbangFallback', 'bigbangLast'].forEach(function (key) {
    const url = String((meta && meta[key]) || '').trim();
    if (!url || url.indexOf('http') !== 0 || !/\.m3u8(?:[?#]|$)/i.test(url) || seen[url]) return;
    seen[url] = true;
    out.push(url);
  });
  return out;
}

function subtitleTracks(text, masterUrl) {
  const out = [];
  const seen = {};
  const re = /#EXT-X-MEDIA:([^\n\r]+)/gi;
  let match;
  while ((match = re.exec(String(text || '')))) {
    const attrs = match[1];
    if (!/TYPE=SUBTITLES/i.test(attrs)) continue;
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

function serverLabelOf(name) {
  const text = String(name || '').trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

function sourceStreams(json, serverLabel) {
  const out = [];
  const arr = Array.isArray(json && json.streams) ? json.streams : [];
  const declared = Number(json && json.maxRes) || util.parseHeight(json && json.maxRes);
  arr.forEach(function (s) {
    if (!s || typeof s !== 'object') return;
    const rel = String(s.url || s.proxyUrl || '').trim();
    if (!rel) return;
    const abs = /^https?:\/\//i.test(rel) ? rel : BASE + (rel.charAt(0) === '/' ? rel : '/' + rel);
    let height = 0;
    const rungs = Array.isArray(s.rungs) ? s.rungs : [];
    rungs.forEach(function (rung) {
      const h = util.resolutionHeight(rung && rung.width, rung && rung.height) ||
        util.parseHeight(rung && rung.height) || 0;
      if (h > height) height = h;
    });
    if (!height) {
      const seg = abs.match(/\/(2160|1440|1080|720|480|360)(?:p)?(?:[/?#]|$)/i);
      height = seg ? Number(seg[1]) : 0;
    }
    if (!height) height = declared;
    if (height && height < 720) return;
    const isDash = /\.mpd(?:$|[?#])/i.test(abs);
    out.push({
      provider: 'Vidrift',
      url: abs,
      type: isDash ? 'dash' : 'hls',
      quality: util.qualityLabel(height),
      height: height,
      language: vidriftLabel(s.name) || '',
      server: serverLabel || '',
      size: '',
      title: '',
      _subtitleListUrl:
        typeof s.subtitleListUrl === 'string' && s.subtitleListUrl.trim() ? s.subtitleListUrl.trim() : '',
    });
  });
  return out;
}

function vidriftStreams(meta) {
  const out = [];
  const arr = Array.isArray(meta && meta.orionStreams) ? meta.orionStreams : [];
  arr.forEach(function (s) {
    if (!s || typeof s !== 'object') return;
    const rel = String(s.url || '').trim();
    if (!rel) return;
    const abs = rel.indexOf('http') === 0 ? rel : BASE + (rel.charAt(0) === '/' ? rel : '/' + rel);
    let height = 0;
    const rungs = Array.isArray(s.rungs) ? s.rungs : [];
    rungs.forEach(function (rung) {
      const h = util.resolutionHeight(rung && rung.width, rung && rung.height) ||
        util.parseHeight(rung && rung.height) || 0;
      if (h > height) height = h;
    });
    if (!height) height = util.parseHeight(abs);
    if (!height || height < 720) return;
    const stream = {
      provider: 'Vidrift',
      url: abs,
      type: /\.mpd(?:$|[?#])/i.test(abs) ? 'dash' : /\.m3u8(?:$|[?#])/i.test(abs) ? 'hls' : 'mp4',
      quality: util.qualityLabel(height),
      height: height,
      language: vidriftLabel(s.name),
      server: 'Orion',
      size: '',
      title: '',
      _subtitleListUrl:
        typeof s.subtitleListUrl === 'string' && s.subtitleListUrl.trim() ? s.subtitleListUrl.trim() : '',
    };
    out.push(stream);
  });
  const evion = meta && meta.evionUrl ? String(meta.evionUrl) : '';
  if (!out.length && /\.m3u8(?:[?#]|$)/i.test(evion)) {
    out.push({
      provider: 'Vidrift',
      url: evion,
      type: 'hls',
      quality: '',
      height: 0,
      language: '',
      server: 'Evion',
      size: '',
      title: '',
    });
  }
  return out;
}

function vidriftLabel(name) {
  const text = String(name || '');
  const declared = util.languageLabel(text);
  if (declared) return declared;
  const tokens = text.split(/[^A-Za-z]+/).filter(Boolean);
  const last = tokens[tokens.length - 1] || '';
  const lower = last.toLowerCase();
  const known = ['hindi', 'tamil', 'telugu', 'english', 'kannada', 'malayalam', 'bengali', 'marathi', 'punjabi', 'original'];
  if (known.indexOf(lower) < 0) return '';
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

module.exports._test = {
  metaFromHtml: metaFromHtml,
  sourceStreams: sourceStreams,
  vidriftStreams: vidriftStreams,
  vidriftLabel: vidriftLabel,
  bigbangUrls: bigbangUrls,
  subtitleTracks: subtitleTracks,
};
