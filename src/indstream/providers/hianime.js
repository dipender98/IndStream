'use strict';

const http = require('../http');
const util = require('../util');
const tmdb = require('../tmdb');

const BASE = 'https://hianime.at';
const HEADERS = { 'User-Agent': http.DEFAULT_UA, 'X-Requested-With': 'XMLHttpRequest' };
// The embed player ships its config as base64 text XORed with this repeating key.
const EMBED_KEY = 'otaku-embed-v1';

module.exports = {
  id: 'hianime',
  name: 'Hianime',
  mark: 'HI',
  tags: ['1080p', 'Anime', 'Stream', 'Fast'],
  speed: 'normal',
  supports: { movie: true, tv: true },
  raceTimeoutMs: 9000,
  toggle: {
    key: 'sourceHianime',
    label: 'Hianime',
    description: 'Anime episode source with sub and dub server lanes.',
  },

  async resolve(ctx) {
    const net = ctx.http || http;
    const meta = await tmdb.awaitMeta(ctx, 2000);
    if (meta && meta.hasGenres && !meta.isAnime) {
      ctx.log('hianime: not animation, skipping');
      return [];
    }
    const titles = [meta && meta.title, meta && meta.originalTitle].filter(Boolean);
    if (!titles.length) {
      ctx.log('hianime: missing title, skipping');
      return [];
    }
    const seasonNum = ctx.type === 'movie' ? 0 : (Number(ctx.season) || 1);

    const deadline = Number(ctx.deadline) || 0;
    const opts = function (ms) {
      return { timeoutMs: Math.min(ms, Number(ctx.timeoutMs) || ms), deadline: deadline, headers: HEADERS };
    };
    const alive = function (reserve) {
      return !deadline || Date.now() < deadline - (reserve || 500);
    };

    const searchHtml = await net.getText(BASE + '/search?keyword=' + encodeURIComponent(String(titles[0])) + '&page=1', opts(5000));
    const rows = parseSearch(searchHtml);
    let anime = null;
    let absolute = false;
    if (ctx.type !== 'movie' && seasonNum > 1) {
      anime = pickAnimeSeasonEntry(rows, titles, seasonNum);
      if (!anime) {
        // Combined long-running entries number episodes absolutely.
        anime = pickAnime(rows, titles);
        absolute = !!anime;
      }
    } else {
      anime = pickAnime(rows, titles);
    }
    if (!anime || !alive()) return [];

    const listJson = await net.getJson(BASE + '/api/theme/episode/list/' + encodeURIComponent(anime.id.split('-').pop()), opts(4000));
    const episodes = parseEpisodeList(listJson && listJson.html);
    if (!episodes.length || !alive()) return [];

    let epNumber = Math.max(1, Number(ctx.episode) || 1);
    if (absolute) {
      const tmdbId = ctx.tmdbId || (meta && meta.id);
      let prior = 0;
      for (let s = 1; s < seasonNum; s += 1) {
        if (deadline && Date.now() >= deadline - 500) return [];
        const count = await tmdb.seasonEpisodeCount(tmdbId, s, { deadline: deadline });
        if (count == null) return [];
        prior += count;
      }
      epNumber = prior + epNumber;
    }
    const wanted = ctx.type === 'movie' ? episodes[0] : episodes.filter(function (ep) {
      return Number(ep.number) === epNumber;
    })[0];
    if (!wanted || !alive()) return [];

    const serversJson = await net.getJson(BASE + '/api/theme/episode/servers?episodeId=' + encodeURIComponent(wanted.episodeId), opts(4000));
    const servers = pickServers(parseServerItems(serversJson && serversJson.html));
    if (!servers.length || !alive()) return [];

    const out = [];
    const lists = await http.parallelMap(servers.slice(0, 2), 2, function (server) {
      if (!alive(300)) return [];
      return resolveEmbed(net, server, opts(3500));
    });
    lists.forEach(function (list) {
      (list || []).forEach(function (stream) { out.push(stream); });
    });

    const seen = {};
    const seenDisplay = {};
    const unique = out.filter(function (stream) {
      if (seen[stream.url]) return false;
      seen[stream.url] = true;
      const displayKey = (stream.height || 0) + '|' + (stream.language || '') + '|' +
        (stream.subtitles || []).map(function (s) { return s.label || ''; }).sort().join(',');
      if (seenDisplay[displayKey]) return false;
      seenDisplay[displayKey] = true;
      return true;
    });
    unique.sort(function (a, b) { return (b.height || 0) - (a.height || 0); });
    ctx.log('hianime: ' + unique.length + ' streams');
    return unique;
  },
};

function parseSearch(html) {
  const source = String(html == null ? '' : html);
  const out = [];
  const re = /<a\b([^>]*\bclass\s*=\s*["'][^"']*\bdynamic-name\b[^"']*["'][^>]*)>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = re.exec(source))) {
    const href = attr(match[1], 'href');
    const id = href.split(/[?#]/)[0].split('/').filter(Boolean).pop() || '';
    const name = util.stripTags(match[2]) || util.decodeEntities(attr(match[1], 'title'));
    if (!id || !name) continue;
    out.push({ id: id, name: name, jname: util.decodeEntities(attr(match[1], 'data-jname')) });
  }
  return out;
}

function pickAnime(items, titles) {
  const list = Array.isArray(items) ? items : [];
  const wanted = (titles || []).filter(Boolean).map(String);
  let best = null;
  let bestScore = 0;
  list.forEach(function (item) {
    let score = 0;
    [item.name, item.jname].filter(Boolean).forEach(function (name) {
      wanted.forEach(function (title) { score = Math.max(score, util.titleScore(title, name)); });
    });
    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  });
  return bestScore >= 0.6 ? best : null;
}

// Seasons often live under their own titled entry with relative numbering.
function pickAnimeSeasonEntry(items, titles, season) {
  const list = Array.isArray(items) ? items : [];
  const wanted = (titles || []).filter(Boolean).map(String);
  const marker = new RegExp('(?:season|series)\\s*0*' + Number(season) + '\\b', 'i');
  let best = null;
  let bestScore = 0;
  list.forEach(function (item) {
    const names = [item.name, item.jname].filter(Boolean);
    let score = 0;
    names.forEach(function (name) {
      const text = String(name);
      if (!marker.test(text)) return;
      const stripped = text.replace(marker, ' ').replace(/[-–—:]/g, ' ').replace(/\s+/g, ' ').trim();
      wanted.forEach(function (title) {
        score = Math.max(score, util.titleScore(title, stripped));
      });
    });
    if (score > bestScore || (score === bestScore && score >= 0.6 && best && String(item.name || '').length < String(best.name || '').length)) {
      bestScore = score;
      best = item;
    }
  });
  return bestScore >= 0.6 ? best : null;
}

function parseEpisodeList(html) {
  const source = String(html == null ? '' : html);
  const out = [];
  const re = /<a\b([^>]*\bdata-id\s*=[^>]*)>/gi;
  let match;
  while ((match = re.exec(source))) {
    const number = Number(attr(match[1], 'data-number'));
    const episodeId = attr(match[1], 'data-id');
    if (!number || !episodeId) continue;
    out.push({ number: number, episodeId: episodeId, href: attr(match[1], 'href') });
  }
  out.sort(function (a, b) { return a.number - b.number; });
  return out;
}

function parseServerItems(html) {
  const source = String(html == null ? '' : html);
  const out = [];
  const re = /<[a-z][^>]*\bdata-hash\s*=[^>]*>/gi;
  let match;
  while ((match = re.exec(source))) {
    const hash = attr(match[0], 'data-hash');
    if (!hash) continue;
    out.push({
      type: attr(match[0], 'data-type'),
      name: attr(match[0], 'data-server-name'),
      hash: hash,
    });
  }
  return out;
}

function pickServers(items) {
  const list = (items || []).filter(function (item) { return item && item.hash; });
  const laneRank = function (item) {
    const type = String(item.type || '').toLowerCase();
    if (type.indexOf('sub') >= 0) return 0;
    if (type.indexOf('dub') >= 0) return 1;
    return 2;
  };
  list.sort(function (a, b) { return laneRank(a) - laneRank(b); });
  return list;
}

function laneLabel(server) {
  const name = String((server && server.name) || '').trim();
  if (name) return name;
  return String((server && server.type) || '').toLowerCase().indexOf('dub') >= 0 ? 'Dub' : 'Sub';
}

function attr(tag, name) {
  const quoted = tag.match(new RegExp('\\b' + name + '\\s*=\\s*(["\'])([^"\']*)\\1', 'i'));
  if (quoted) return quoted[2].trim();
  const bare = tag.match(new RegExp('\\b' + name + '\\s*=\\s*([^\\s>]+)', 'i'));
  return bare ? bare[1].replace(/^["']|["']$/g, '') : '';
}

function deobfuscateBlob(blob) {
  let decoded = '';
  try {
    decoded = util.b64decode(blob);
  } catch (error) {
    return '';
  }
  if (!decoded) return '';
  let out = '';
  for (let i = 0; i < decoded.length; i += 1) {
    out += String.fromCharCode(decoded.charCodeAt(i) ^ EMBED_KEY.charCodeAt(i % EMBED_KEY.length));
  }
  return out;
}

function embedInfo(text) {
  const blob = String(text || '').match(/window\.__P\s*=\s*["']([^"']+)["']/i);
  if (!blob) return null;
  const plain = deobfuscateBlob(blob[1]);
  let json = null;
  try {
    json = JSON.parse(plain);
  } catch (error) {
    return null;
  }
  const src = String((json && (json.src || (json.sources && json.sources.file))) || '');
  if (!/^https?:\/\//i.test(src)) return null;
  const subtitles = [];
  (json.subtitles || []).forEach(function (sub) {
    if (!sub || typeof sub.src !== 'string' || !/^https?:\/\//i.test(sub.src)) return;
    const label = String(sub.label || sub.lang || '');
    subtitles.push({
      url: sub.src,
      lang: util.languageNames(label)[0] || String(sub.lang || ''),
      label: label,
    });
  });
  return { src: src, subtitles: subtitles };
}

function extractMediaUrls(text, base) {
  const source = String(text == null ? '' : text)
    .replace(/\\u002F/gi, '/')
    .replace(/\\\//g, '/')
    .replace(/\\u0026/gi, '&')
    .replace(/\\u003D/gi, '=');
  const found = [];
  const re = /https?:\/\/[^\s"'<>\\]+?\.(?:m3u8|mp4)(?:[?#][^\s"'<>\\]*)?/gi;
  let match;
  while ((match = re.exec(source))) {
    if (found.indexOf(match[0]) < 0) found.push(match[0]);
  }
  const relativeRe = /["']([^"']+\.(?:m3u8|mp4)(?:[?#][^"']*)?)["']/gi;
  while ((match = relativeRe.exec(source))) {
    const url = util.resolveUrl(base, match[1]);
    if (/^https?:\/\//i.test(url) && found.indexOf(url) < 0) found.push(url);
  }
  return found;
}

function parseMaster(text, masterUrl) {
  const source = String(text == null ? '' : text);
  const parsed = util.parseHlsMaster(source);
  const language = (parsed.languages || []).join(', ');
  const lines = source.split(/\r?\n/);
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!/^#EXT-X-STREAM-INF/i.test(line)) continue;
    const uri = (lines[i + 1] || '').trim();
    if (!uri || uri.charAt(0) === '#') continue;
    const res = line.match(/RESOLUTION\s*=\s*(\d+)x(\d+)/i);
    const height = res ? util.resolutionHeight(res[1], res[2]) : 0;
    if (!height || height < 720) continue;
    const url = util.resolveUrl(masterUrl, uri);
    if (!/^https?:\/\//i.test(url)) continue;
    out.push({ url: url, height: height, language: language });
  }
  return out;
}

async function masterStreams(net, url, headers, options, subtitles, lane, serverName) {
  const text = await net.getText(url, Object.assign({}, options, { headers: headers }));
  return parseMaster(text, url).map(function (variant) {
    return {
      provider: module.exports.name,
      url: variant.url,
      type: 'hls',
      quality: util.qualityLabel(variant.height),
      height: variant.height,
      language: variant.language || '',
      server: serverName || '',
      size: '',
      title: '',
      releaseText: lane || '',
      headers: headers,
      subtitles: subtitles || [],
    };
  });
}

async function resolveEmbed(net, server, options) {
  let embed = '';
  try {
    embed = util.b64decode(server.hash);
  } catch (error) {
    embed = '';
  }
  if (!/^https?:\/\//i.test(embed)) return [];
  const origin = util.originOf(embed);
  const headers = { Referer: origin + '/', 'User-Agent': http.DEFAULT_UA };
  const lane = laneLabel(server);
  const serverName = String((server && server.name) || '').trim();
  const page = await net.getText(embed, Object.assign({}, options, { headers: headers }));
  const info = embedInfo(page);
  if (info) return masterStreams(net, info.src, headers, options, info.subtitles, lane, serverName);

  const urls = extractMediaUrls(page, embed);
  const lists = await http.parallelMap(urls, 3, async function (url) {
    if (/\.m3u8(?:[?#]|$)/i.test(url)) {
      if (options.deadline && Date.now() >= options.deadline) return [];
      return masterStreams(net, url, headers, options, [], lane, serverName);
    }
    const height = util.parseHeight(url);
    if (!height || util.isKnownBelowFloor(height, 720)) return [];
    return [{
      provider: module.exports.name,
      url: url,
      type: /\.mpd(?:[?#]|$)/i.test(url) ? 'dash' : 'mp4',
      quality: util.qualityLabel(height),
      height: height,
      language: '',
      server: serverName,
      size: '',
      title: '',
      releaseText: lane,
      headers: headers,
    }];
  });
  const out = [];
  lists.forEach(function (list) {
    (list || []).forEach(function (stream) { out.push(stream); });
  });
  return out;
}

module.exports._test = {
  parseSearch: parseSearch,
  pickAnime: pickAnime,
  pickAnimeSeasonEntry: pickAnimeSeasonEntry,
  parseEpisodeList: parseEpisodeList,
  parseServerItems: parseServerItems,
  pickServers: pickServers,
  deobfuscateBlob: deobfuscateBlob,
  embedInfo: embedInfo,
  extractMediaUrls: extractMediaUrls,
  parseMaster: parseMaster,
};
