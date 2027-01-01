'use strict';

const http = require('../http');
const util = require('../util');
const tmdb = require('../tmdb');
const streamProbe = require('../probe');

const BASE = 'https://toonix.bond';
const REFERER = BASE + '/';
const HEADERS = { 'User-Agent': http.DEFAULT_UA, Referer: REFERER };

module.exports = {
  id: 'toonix',
  name: 'Toonix',
  tags: ['1080p', 'Anime', 'Multi-Audio', 'Stream'],
  speed: 'fast',
  supports: { movie: true, tv: true },
  raceTimeoutMs: 9000,
  toggle: {
    key: 'sourceToonix',
    label: 'Toonix',
    description: 'Anime and cartoon catalogue with HLS streams.',
  },

  async resolve(ctx) {
    const net = ctx.http || http;
    const meta = await tmdb.awaitMeta(ctx, 2000);
    if (meta && meta.hasGenres && !meta.isAnime) {
      ctx.log('toonix: not animation, skipping');
      return [];
    }
    const titles = [meta && meta.title, meta && meta.originalTitle]
      .filter(Boolean).map(String)
      .filter(function (value, index, arr) { return arr.indexOf(value) === index; });
    if (!titles.length) {
      ctx.log('toonix: missing title, skipping');
      return [];
    }
    const title = titles[0];
    const movie = ctx.type === 'movie';
    const deadline = Number(ctx.deadline) || 0;
    const opts = { timeoutMs: Math.min(Number(ctx.timeoutMs) || 8000, 8000), deadline: deadline, headers: HEADERS };
    const alive = function () { return !deadline || Date.now() < deadline; };

    // The query search endpoint is challenge-gated; the full listings are not.
    let cards = [];
    const listingPaths = movie ? ['/movies', '/search'] : ['/search', '/movies'];
    for (let pi = 0; pi < listingPaths.length && !cards.length; pi += 1) {
      if (!alive()) break;
      let listingHtml = '';
      try {
        listingHtml = await net.getText(BASE + listingPaths[pi], opts);
      } catch (error) {
        listingHtml = '';
      }
      if (listingHtml) cards = parseSearch(listingHtml);
    }
    let hit = null;
    const queries = searchQueries(titles);
    for (let qi = 0; qi < queries.length && !hit; qi += 1) {
      if (!alive()) break;
      hit = pickCard(cards, queries[qi], movie);
    }
    if (!hit || !alive()) return [];

    const slug = hit.href.replace(BASE, '').replace(/\/+$/, '');
    const pageUrl = movie
      ? BASE + '/watch/' + slug.split('/').pop()
      : BASE + slug + '/' + (Number(ctx.season) || 1) + '/' + (Number(ctx.episode) || 1);
    const page = await net.getText(pageUrl, opts);
    if (!page || !alive()) return [];

    return extract(net, page, title, deadline);
  },

  _test: {
    parseSearch: parseSearch,
    pickCard: pickCard,
    searchQueries: searchQueries,
    extract: extract,
    extractServers: extractServers,
    labelOfKey: labelOfKey,
  },
};

function parseSearch(html) {
  const text = String(html || '');
  const out = [];
  const seen = {};
  const re = /<a\b[^>]*href="([^"]*(?:\/show\/|\/title\/)[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(text))) {
    const href = normalizeUrl(m[1]);
    if (!href || seen[href]) continue;
    const inner = m[2] || '';
    const h3 = inner.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i);
    const alt = inner.match(/alt="([^"]+)"/i);
    const title = util.stripTags(h3 ? h3[1] : (alt ? alt[1] : '')).trim();
    if (!title) continue;
    seen[href] = true;
    out.push({ href: href, title: title, movie: href.indexOf('/title/') >= 0 });
  }
  return out;
}

function normalizeUrl(href) {
  let value = String(href || '').trim();
  if (!value) return '';
  if (value.indexOf('http') !== 0) value = util.resolveUrl(BASE + '/', value);
  if (value.indexOf(BASE) !== 0) return '';
  if (value.indexOf('/show/') < 0 && value.indexOf('/title/') < 0) return '';
  return value;
}

function normTitle(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function scoreTitle(wanted, candidate) {
  const a = normTitle(wanted);
  const b = normTitle(candidate);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length >= 4 && (b.indexOf(a) >= 0 || a.indexOf(b) >= 0)) return 0.9;
  const aa = a.split(' ').filter(function (t) { return t.length >= 2; });
  const shared = aa.filter(function (t) { return b.indexOf(t) >= 0; }).length;
  return shared / Math.max(1, aa.length);
}

function pickCard(cards, title, movie) {
  const all = Array.isArray(cards) ? cards.filter(Boolean) : [];
  const typed = all.filter(function (card) { return card.movie === !!movie; });
  let best = null;
  let bestScore = -1;
  for (let i = 0; i < typed.length; i += 1) {
    const score = scoreTitle(title, typed[i].title);
    if (score > bestScore) { bestScore = score; best = typed[i]; }
  }
  if (bestScore >= 0.55) return best;
  best = null;
  bestScore = -1;
  for (let i = 0; i < all.length; i += 1) {
    const score = scoreTitle(title, all[i].title);
    if (score > bestScore) { bestScore = score; best = all[i]; }
  }
  return bestScore >= 0.7 ? best : null;
}

function simpleTitle(value) {
  return String(value || '').split(/\s*[:–—-]\s*/)[0].trim();
}

function searchQueries(titles) {
  const out = [];
  (Array.isArray(titles) ? titles : [titles]).forEach(function (title) {
    [title, simpleTitle(title)].forEach(function (value) {
      if (value && value.length >= 2 && out.indexOf(value) < 0) out.push(value);
    });
  });
  return out;
}

function jsonArrayAfter(text, start) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
    } else {
      if (ch === '"') inString = true;
      else if (ch === '[') depth += 1;
      else if (ch === ']') {
        depth -= 1;
        if (depth === 0) return text.slice(start, i + 1);
      }
    }
  }
  return '';
}

function extractServers(flight) {
  const key = '"servers":';
  const at = flight.indexOf(key);
  if (at < 0) return [];
  const raw = jsonArrayAfter(flight, at + key.length);
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch (error) {
    return [];
  }
}

async function resolveHydrax(net, src, deadline) {
  const url = src.indexOf('http') === 0 ? src : util.resolveUrl(BASE + '/', src);
  const json = await net.getJson(url, { timeoutMs: 6000, deadline: deadline, headers: HEADERS });
  const qualities = json && Array.isArray(json.qualities) ? json.qualities : [];
  return qualities.map(function (item) {
    if (!item || !item.src) return null;
    const link = String(item.src).trim();
    if (link.indexOf('http') !== 0) return null;
    return { url: link, label: String(item.label || '') };
  }).filter(Boolean);
}

function qualityFromLabel(label, url) {
  return util.parseHeight(label) || util.parseHeight(url);
}

function labelOfKey(key) {
  if (key === 'ra') return 'Server 1';
  if (key === 'ad-hx') return 'Server 2';
  return '';
}

async function extract(net, html, title, deadline) {
  const out = [];
  const seen = {};
  const flight = String(html || '').replace(/\\"/g, '"');

  function add(url, audio, qualityHint, serverLabel) {
    const clean = String(url || '').trim();
    if (clean.indexOf('http') !== 0 || seen[clean]) return;
    const height = Number(qualityHint) || qualityFromLabel('', clean);
    if (util.isKnownBelowFloor(height, 720)) return;
    seen[clean] = true;
    const hls = /\.m3u8(?:[?#]|$)/i.test(clean) || clean.indexOf('/api/stream/') >= 0;
    const dash = /\.mpd(?:[?#]|$)/i.test(clean);
    out.push({
      provider: module.exports.name,
      url: clean,
      type: dash ? 'dash' : hls ? 'hls' : 'mp4',
      quality: util.qualityLabel(height),
      height: height,
      language: audio ? util.languageLabel(audio) : '',
      server: serverLabel || '',
      size: '',
      title: '',
      headers: { 'User-Agent': http.DEFAULT_UA, Referer: REFERER, Origin: BASE },
    });
  }

  const legacy = flight.match(/"legacySrc":"([^"]+)"/);
  if (legacy && legacy[1] && legacy[1].indexOf('http') === 0) add(legacy[1], '', 0);

  const servers = extractServers(flight);
  const hydraxOrdinal = [];
  let hydraxCount = 0;
  servers.forEach(function (server, index) {
    if (String((server && server.src) || '').indexOf('/api/hydrax/') >= 0) {
      hydraxOrdinal[index] = hydraxCount;
      hydraxCount += 1;
    }
  });
  const hydraxLinks = await http.parallelMap(servers, 3, function (server, index) {
    const src = String((server && server.src) || '').trim();
    if (src.indexOf('/api/hydrax/') < 0) return null;
    if (hydraxOrdinal[index] > 2) return null;
    if (deadline && Date.now() > deadline) return null;
    return resolveHydrax(net, src, deadline);
  });
  for (let i = 0; i < servers.length; i += 1) {
    const server = servers[i] || {};
    const key = String(server.key || '');
    const src = String(server.src || '').trim();
    if (src.indexOf('/api/hydrax/') >= 0) {
      const links = hydraxLinks[i] || [];
      for (let j = 0; j < links.length; j += 1) {
        const link = links[j];
        const playable = /[?&]filename=/.test(link.url)
          ? link.url
          : link.url + (link.url.indexOf('?') >= 0 ? '&' : '?') + 'filename=video.mp4';
        add(playable, key === 'ad-hx' ? 'Server 2' : key, qualityFromLabel(link.label, playable), labelOfKey(key));
      }
      continue;
    }
    const versions = Array.isArray(server.versions) ? server.versions : [];
    if (versions.length) {
      // The server src duplicates the first version when versions exist.
      for (let v = 0; v < versions.length; v += 1) {
        const ver = versions[v] || {};
        const vsrc = String(ver.src || '').trim();
        if (!vsrc) continue;
        const url = vsrc.indexOf('http') === 0 ? vsrc : util.resolveUrl(BASE + '/', vsrc);
        const label = String(ver.label || '');
        add(url, label, qualityFromLabel(label, url), labelOfKey(key));
      }
    } else if (src) {
      const url = src.indexOf('http') === 0 ? src : util.resolveUrl(BASE + '/', src);
      add(url, '', 0, labelOfKey(key));
    }
  }

  if (!out.length) {
    const re = /https?:\/\/[^"\\\s]+\.(?:m3u8|mp4)[^"\\\s]*/g;
    let m;
    while ((m = re.exec(flight)) && out.length < 6) add(m[0], '', 0);
  }

  const hlsText = new Map();
  const verified = await http.parallelMap(out, 6, async function (stream) {
    if (stream.height) return stream;
    if (stream.type !== 'hls') return null;
    if (deadline && Date.now() >= deadline) return null;
    let text = '';
    try {
      text = await net.getText(stream.url, { timeoutMs: 2000, deadline: deadline, maxBytes: 2097152, headers: HEADERS });
    } catch (error) {
      return null;
    }
    if (!text || text.trimStart().indexOf('#EXTM3U') !== 0) return null;
    const parsed = util.parseHlsMaster(text);
    const height = Number(parsed.height) || 0;
    if (!height || util.isKnownBelowFloor(height, 720)) return null;
    stream.height = height;
    stream.quality = util.qualityLabel(height);
    if (!stream.language && parsed.languages.length) stream.language = parsed.languages.join(', ');
    hlsText.set(stream, text);
    return stream;
  });
  const checked = await http.parallelMap(verified, 4, function (stream) {
    if (!stream) return null;
    if (stream.type === 'hls' && stream.url.indexOf('/api/stream/') >= 0) {
      // The proxied fragment host can hang while playlists still load; require a real fragment.
      return streamProbe.verifyPlayable(net, stream.url, stream.headers, {
        text: hlsText.get(stream) || '',
        timeoutMs: 2000,
        segmentTimeoutMs: 1500,
        deadline: deadline,
      }).then(function (state) {
        return state === true ? stream : null;
      }, function () {
        return null;
      });
    }
    if (!/workers\.dev/i.test(stream.url)) return stream;
    return streamProbe.verifyLink(net, stream.url, stream.headers, {
      timeoutMs: 2500,
      deadline: deadline,
    }).then(function (state) {
      return state === false ? null : stream;
    }, function () {
      return stream;
    });
  });
  const seenDisplay = {};
  return checked.filter(function (stream) {
    if (!stream) return false;
    const key = stream.height + '|' + (stream.language || '');
    if (seenDisplay[key]) return false;
    seenDisplay[key] = true;
    return true;
  });
}
