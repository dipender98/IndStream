'use strict';

const http = require('../http');
const util = require('../util');
const tmdb = require('../tmdb');
const filehost = require('../filehost');
const streamProbe = require('../probe');

const SEEDS = [
  'https://new5.moviesdrive.cyou',
  'https://new4.moviesdrive.cyou',
  'https://new3.moviesdrive.cyou',
  'https://new2.moviesdrive.cyou',
];
const HEAL_TTL_MS = 60 * 60 * 1000;
const FLOOR = 720;
const ARCHIVE_RE = /\/archive\/\d+/i;
const RECOVER_RE = /\/drive\/search-recover\.php\?/i;
const DIRECT_DRIVE_RE = /^https?:\/\/[^/]*hubcloud\.[a-z.]+\/drive\/(?!search-recover\.php)[A-Za-z0-9_-]+\/?$/i;
const GRAPH_RE = /workers\.dev/i;
const HUB_RE = /hubcloud\.[a-z]/i;
const SEASON_RE = /\bseason\s*0*(\d{1,2})(?:\s*[-–]\s*0*(\d{1,2}))?/i;
const ZIP_RE = /\b(?:zip|batch|complete|season\s*pack)\b/i;
const ARCHIVE_FILE_RE = /\.(?:zip|rar|7z|tar|gz)(?:[?#]|$)/i;

let healedBase = '';
let healedAt = 0;

module.exports = {
  id: 'moviesdrive',
  name: 'MoviesDrive',
  speed: 'slow',
  supports: { movie: true, tv: true },
  raceTimeoutMs: 12000,
  toggle: {
    key: 'sourceMoviesdrive',
    label: 'MoviesDrive',
    description: 'Hindi-English releases with direct file links.',
  },

  async resolve(ctx) {
    const net = ctx.http || http;
    const meta = await tmdb.awaitMeta(ctx);
    const title = meta && meta.title ? meta.title : '';
    const year = meta && meta.year ? meta.year : '';
    const type = ctx.type === 'tv' || ctx.type === 'series' ? 'tv' : 'movie';
    const season = Number(ctx.season) || 0;
    const episode = Number(ctx.episode) || 0;
    if (!title) {
      ctx.log('moviesdrive: missing title, skipping');
      return [];
    }
    if (type === 'tv' && (season <= 0 || episode <= 0)) return [];
    const deadline = ctx.deadline || (Date.now() + (Number(ctx.timeoutMs) || 10000));

    let search = await searchSite(net, title, deadline);
    if (!search || !search.cards.length) {
      ctx.log('moviesdrive: no search results');
      return [];
    }
    let ranked = rankCards(search.cards, title, year, type, season).slice(0, 3);
    const originalTitle = meta && meta.originalTitle ? String(meta.originalTitle) : '';
    if (!ranked.length && originalTitle && originalTitle !== title && Date.now() <= deadline) {
      const alt = await searchSite(net, originalTitle, deadline);
      if (alt && alt.cards.length) {
        const altRanked = rankCards(alt.cards, originalTitle, year, type, season).slice(0, 3);
        if (altRanked.length) {
          search = alt;
          ranked = altRanked;
        }
      }
    }
    if (!ranked.length) return [];

    const out = [];
    const seen = {};
    const posts = await http.parallelMap(ranked, 3, function (card) {
      if (Date.now() > deadline) return '';
      return net.getText(card.url, {
        timeoutMs: 8000,
        deadline: deadline,
        headers: { Referer: search.base + '/', 'User-Agent': http.DEFAULT_UA },
      });
    });
    for (let i = 0; i < ranked.length; i += 1) {
      if (Date.now() > deadline) break;
      const card = ranked[i];
      const post = posts[i] || '';
      if (!post) continue;
      const postTitle = pageTitle(post) || card.title;
      const groups = postGroups(post)
        .filter(function (group) { return !ZIP_RE.test(group.label); })
        .map(function (group) {
          const height = util.parseHeight(group.label) || util.parseHeight(group.heading);
          return {
            heading: group.heading,
            label: group.label,
            archive: group.archive,
            graph: !!group.graph,
            recover: !!group.recover,
            direct: !!group.direct,
            height: height,
            season: seasonInHeading(group.heading, season),
          };
        })
        .filter(function (group) { return group.height >= FLOOR; })
        .filter(function (group) { return type !== 'tv' || group.season !== false; })
        .sort(function (a, b) { return b.height - a.height; })
        .slice(0, 8);
      if (!groups.length) continue;

      const pages = await Promise.all(groups.map(async function (group) {
        if (group.recover) {
          const items = await recoverItems(net, group, card.url, type, season, episode, deadline);
          return { group: group, items: items };
        }
        if (group.direct) {
          return { group: group, items: directItems(group, type, season, episode) };
        }
        const text = await net.getText(group.archive, {
          timeoutMs: 8000,
          deadline: deadline,
          headers: { Referer: card.url, 'User-Agent': http.DEFAULT_UA },
        });
        return { group: group, text: text };
      }));

      const flat = [];
      pages.forEach(function (page) {
        let items = page.items;
        if (!items) {
          if (!page.text) return;
          items = archiveItems(page.text, type, season, episode);
          if (!items.length && page.group.graph) items = graphItems(page.text, page.group, type, season, episode);
        }
        items.forEach(function (item) {
          flat.push({ item: item, group: page.group });
        });
      });
      const fileLists = await http.parallelMap(flat, 6, function (entry) {
        if (Date.now() > deadline) return [];
        return resolveLinks(net, entry.item.links, entry.group.archive, deadline);
      });
      flat.forEach(function (entry, index) {
        const before = out.length;
        (fileLists[index] || []).forEach(function (file) {
          if (out.length > before) return;
          emit(out, seen, file, entry.item, entry.group, postTitle, card.url);
        });
      });
      if (out.length >= 10) break;
    }
    return streamProbe.filterStreams(net, out, {
      hosts: /googleusercontent|r2\.cloudflarestorage|storage\.googleapis|workers\.dev/i,
      timeoutMs: 2500,
      deadline: deadline,
    });
  },
};

async function searchSite(net, title, deadline) {
  const enc = encodeURIComponent(title);
  const probe = async function (base) {
    if (Date.now() > deadline) return null;
    const res = await net.request(base + '/search/' + enc + '/', {
      timeoutMs: 7000,
      deadline: deadline,
      headers: { Referer: base + '/', 'User-Agent': http.DEFAULT_UA },
    });
    if (!res || !res.ok || !/poster-card/i.test(res.text)) return null;
    const cards = searchCards(res.text);
    if (!cards.length) return null;
    return { base: util.originOf(res.url) || base, cards: cards };
  };

  const candidates = [];
  if (healedBase && Date.now() - healedAt < HEAL_TTL_MS) candidates.push(healedBase);
  SEEDS.forEach(function (seed) {
    if (candidates.indexOf(seed) < 0) candidates.push(seed);
  });
  const jobs = candidates.map(function (base) { return probe(base); });
  const hit = await http.firstSuccess(jobs, function (value) { return !!value; });
  if (!hit) return null;
  healedBase = hit.base;
  healedAt = Date.now();
  return hit;
}

function searchCards(text) {
  const out = [];
  const seen = {};
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = re.exec(String(text || '')))) {
    const inner = match[2];
    if (inner.indexOf('poster-card') < 0) continue;
    const href = (match[1].match(/href\s*=\s*"([^"]+)"/i) || [])[1];
    const titleMatch = inner.match(/class="[^"]*poster-title[^"]*"[^>]*>([\s\S]*?)<\/p>/i);
    const label = util.stripTags(titleMatch ? titleMatch[1] : '')
      .replace(/^\s*download\s+/i, '')
      .replace(/^\s*\[(?:\+?18\+?|18)\]\s*/i, '')
      .trim();
    if (!href || !label || seen[href]) continue;
    seen[href] = true;
    out.push({ url: util.decodeEntities(href), title: label, year: String(util.yearFromText(label) || '') });
  }
  return out;
}

function rankCards(cards, title, year, type, season) {
  return cards
    .map(function (card) {
      return {
        card: card,
        fits: util.titleFits(title, card.title, year),
        season: type === 'tv' ? seasonInHeading(card.title, season) : true,
        yearMatch: !!(year && card.year && Number(year) === Number(card.year)),
      };
    })
    .filter(function (entry) { return entry.fits && (type !== 'tv' || entry.season !== false); })
    .sort(function (a, b) {
      if (a.season !== b.season) return a.season ? -1 : 1;
      if (a.yearMatch !== b.yearMatch) return a.yearMatch ? -1 : 1;
      return util.titleScore(title, b.card.title, year, b.card.year) -
        util.titleScore(title, a.card.title, year, a.card.year);
    })
    .map(function (entry) { return entry.card; });
}

function seasonInHeading(text, season) {
  const match = String(text || '').match(SEASON_RE);
  if (!match) return null;
  const first = Number(match[1]);
  const last = match[2] ? Number(match[2]) : first;
  return Number(season) >= first && Number(season) <= last;
}

function postGroups(text) {
  return groupTokens(text)
    .map(function (group) {
      const recover = group.anchors.find(function (item) { return RECOVER_RE.test(item.href); });
      if (recover) return { heading: group.heading, label: recover.text, archive: recover.href, graph: false, recover: true };
      const direct = group.anchors.find(function (item) { return DIRECT_DRIVE_RE.test(item.href); });
      if (direct) return { heading: group.heading, label: direct.text, archive: direct.href, graph: false, direct: true };
      const anchor = group.anchors.find(function (item) { return ARCHIVE_RE.test(item.href); });
      if (anchor) return { heading: group.heading, label: anchor.text, archive: anchor.href, graph: false };
      const graph = group.anchors.find(function (item) { return GRAPH_RE.test(item.href); });
      if (graph) return { heading: group.heading, label: graph.text, archive: graph.href, graph: true };
      return null;
    })
    .filter(Boolean);
}

function directItems(group, type, season, episode) {
  const height = util.parseHeight(group.heading) || util.parseHeight(group.label);
  if (type === 'tv') {
    if (!util.episodeMatches(group.heading + ' ' + group.label, season, episode)) return [];
    if (util.isKnownBelowFloor(height, FLOOR)) return [];
  } else if (util.isKnownBelowFloor(height, FLOOR)) {
    return [];
  }
  return [{
    heading: group.heading,
    height: height,
    size: util.normalizeSizeToken(group.label) || util.normalizeSizeToken(group.heading),
    links: [{ href: group.archive, text: group.label || '' }],
  }];
}

function recoverApiUrl(href) {
  let parsed;
  try {
    parsed = new URL(String(href || ''));
  } catch (error) {
    return '';
  }
  const fromAc = parsed.searchParams.get('from_ac') || '';
  const encodedQ = parsed.searchParams.get('q') || '';
  if (!fromAc || !encodedQ) return '';
  let query = encodedQ;
  if (/^[A-Za-z0-9+/_=-]+$/.test(encodedQ)) {
    try {
      const decoded = Buffer.from(encodedQ.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
      if (decoded) query = decoded;
    } catch (error) { /* keep raw */ }
  }
  return parsed.origin + parsed.pathname + '?api=search&q=' + encodeURIComponent(query) +
    '&page=1&from_ac=' + encodeURIComponent(fromAc);
}

async function recoverItems(net, group, referer, type, season, episode, deadline) {
  const height = util.parseHeight(group.label) || util.parseHeight(group.heading);
  if (util.isKnownBelowFloor(height, FLOOR)) return [];
  if (type === 'tv' && /\b(?:S\d{1,2}[\s._-]*E|Ep?|Episode)\d/i.test(group.heading + ' ' + group.label) &&
      !util.episodeMatches(group.heading + ' ' + group.label, season, episode)) return [];
  const apiUrl = recoverApiUrl(group.archive);
  if (!apiUrl) return [];
  const json = await net.getJson(apiUrl, {
    timeoutMs: Math.min(4000, Math.max(500, deadline - Date.now())),
    deadline: deadline,
    headers: { Accept: 'application/json', Referer: referer, 'User-Agent': http.DEFAULT_UA },
  });
  const hits = json && Array.isArray(json.hits) ? json.hits : [];
  const wantedSize = util.normalizeSizeToken(group.label);
  const wantedBytes = util.parseSizeBytes(wantedSize);
  let links = [];
  const seen = {};
  hits.forEach(function (hit) {
    const url = String((hit && hit.url) || '');
    const name = String((hit && hit.file_name) || '');
    if (!/^https?:\/\//i.test(url) || seen[url]) return;
    if (ARCHIVE_FILE_RE.test(url) || ARCHIVE_FILE_RE.test(name)) return;
    if (type === 'tv' && /\b(?:S\d{1,2}[\s._-]*E|Ep?|Episode)\d/i.test(name) &&
        !util.episodeMatches(name, season, episode)) return;
    seen[url] = true;
    const hitHeight = util.parseHeight(name);
    links.push({
      href: url,
      text: name,
      height: hitHeight,
      size: util.normalizeSizeToken(hit.size),
      bytes: util.parseSizeBytes(hit.size),
    });
  });
  if (!links.length) return [];
  if (height > 0) {
    const sameHeight = links.filter(function (item) { return item.height === height; });
    if (sameHeight.length) links = sameHeight;
  }
  links.sort(function (a, b) {
    if (wantedBytes > 0) {
      const da = a.bytes > 0 ? Math.abs(a.bytes - wantedBytes) : Number.MAX_SAFE_INTEGER;
      const db = b.bytes > 0 ? Math.abs(b.bytes - wantedBytes) : Number.MAX_SAFE_INTEGER;
      if (da !== db) return da - db;
    }
    if (a.size === wantedSize && b.size !== wantedSize) return -1;
    if (b.size === wantedSize && a.size !== wantedSize) return 1;
    return 0;
  });
  const best = links[0];
  return [{
    heading: group.heading,
    height: height || best.height || 0,
    size: best.size || wantedSize || util.normalizeSizeToken(group.heading),
    links: links.map(function (item) { return { href: item.href, text: item.text }; }),
  }];
}

function graphItems(text, group, type, season, episode) {
  const items = archiveItems(text, type, season, episode);
  if (items.length) return items;
  if (type === 'tv' && !util.episodeMatches(group.heading, season, episode) &&
      /\bS\d{1,2}E\d{1,3}\b/i.test(group.heading)) return [];
  const links = [];
  const seen = {};
  const re = /https?:\/\/[^\s"'<>]*hubcloud\.[a-z][^\s"'<>]*/gi;
  let match;
  while ((match = re.exec(String(text || '')))) {
    const href = util.decodeEntities(match[0].replace(/&amp;/gi, '&'));
    if (seen[href]) continue;
    seen[href] = true;
    links.push({ href: href, text: '' });
  }
  if (!links.length) return [];
  return [{
    heading: group.heading,
    height: group.height || 0,
    size: util.normalizeSizeToken(group.label) || util.normalizeSizeToken(group.heading),
    links: links,
  }];
}

function archiveItems(text, type, season, episode) {
  const out = [];
  groupTokens(text).forEach(function (group) {
    const heading = group.heading;
    const height = util.parseHeight(heading);
    if (type === 'tv') {
      if (!util.episodeMatches(heading, season, episode)) return;
      if (util.isKnownBelowFloor(height, FLOOR)) return;
    } else if (util.isKnownBelowFloor(height, FLOOR)) {
      return;
    }
    const links = group.anchors.filter(function (anchor) { return HUB_RE.test(anchor.href); });
    if (!links.length) return;
    out.push({
      heading: heading,
      height: height,
      size: util.normalizeSizeToken(heading),
      links: links,
    });
  });
  return out;
}

async function resolveLinks(net, links, referer, deadline) {
  const ordered = links.slice().sort(function (a, b) {
    const ad = /\/drive\//i.test(a.href) ? 1 : 0;
    const bd = /\/drive\//i.test(b.href) ? 1 : 0;
    return bd - ad;
  });
  for (let i = 0; i < ordered.length; i += 1) {
    if (Date.now() > deadline) break;
    const files = await filehost.hubDriveFiles(ordered[i].href, referer, net, 0, null, { deadline: deadline });
    const usable = (files || []).filter(usableFile);
    if (usable.length) return usable;
  }
  return [];
}

function usableFile(file) {
  const url = String((file && file.url) || '');
  if (!/^https?:\/\//i.test(url)) return false;
  let host = '';
  try { host = new URL(url).hostname; } catch (error) { return false; }
  if (/(?:^|\.)transfer\.it$/i.test(host)) return false;
  if (/\bgpdl\d*\./i.test(url)) return false;
  if (/hubcloud|hubdrive/i.test(url)) return false;
  if (/testzip\.php/i.test(url)) return false;
  if (ARCHIVE_FILE_RE.test(url)) return false;
  if (/workers\.dev/i.test(url) && !/\.(?:mp4|mkv|m3u8|mpd)(?:[?#]|$)/i.test(url)) return false;
  return true;
}

function emit(out, seen, file, item, group, postTitle, pageUrl) {
  const url = String(file.url);
  const height = util.parseHeight(file.quality) || item.height || group.height || util.parseHeight(url);
  if (util.isKnownBelowFloor(height, FLOOR)) return;
  if (seen[url]) return;
  seen[url] = true;
  const language = util.languageLabel(file.language) ||
    util.languageLabel(item.heading) ||
    util.languageLabel(group.heading) ||
    '';
  out.push({
    provider: module.exports.name,
    url: url,
    type: /\.m3u8(?:[?#]|$)/i.test(url) ? 'hls' : /\.mpd(?:[?#]|$)/i.test(url) ? 'dash' : 'mp4',
    quality: util.qualityLabel(height),
    height: height,
    language: language,
    server: file.server || '',
    size: item.size || '',
    title: (module.exports.name + ' ' + util.qualityLabel(height)).trim(),
    releaseText: String(item.heading || '').trim().slice(0, 300),
    headers: { Referer: pageUrl, 'User-Agent': http.DEFAULT_UA },
  });
}

function groupTokens(text) {
  const source = String(text || '');
  const tokens = [];
  let match;
  const headingRe = /<(h[1-6])[^>]*>([\s\S]*?)<\/\1>/gi;
  while ((match = headingRe.exec(source))) {
    const label = util.decodeEntities(util.stripTags(match[2]));
    if (label) tokens.push({ kind: 'heading', text: label, pos: match.index, link: /<a\b/i.test(match[2]) });
  }
  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  while ((match = anchorRe.exec(source))) {
    const href = (match[1].match(/href\s*=\s*"([^"]+)"/i) || [])[1];
    if (!href) continue;
    tokens.push({
      kind: 'anchor',
      href: util.decodeEntities(href),
      text: util.decodeEntities(util.stripTags(match[2])),
      pos: match.index,
    });
  }
  tokens.sort(function (a, b) { return a.pos - b.pos; });
  const groups = [];
  let heading = '';
  let anchors = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token.kind === 'heading') {
      if (token.link && heading) continue;
      if (heading && anchors.length) groups.push({ heading: heading, anchors: anchors });
      heading = token.text;
      anchors = [];
    } else if (heading) {
      anchors.push(token);
    }
  }
  if (heading && anchors.length) groups.push({ heading: heading, anchors: anchors });
  return groups;
}

function pageTitle(text) {
  const og = String(text || '').match(/<meta\s+property="og:title"\s+content="([^"]+)"/i);
  if (og) return util.decodeEntities(og[1]);
  const title = String(text || '').match(/<title>([^<]+)<\/title>/i);
  return title ? util.decodeEntities(title[1]) : '';
}

module.exports._test = {
  searchCards: searchCards,
  rankCards: rankCards,
  postGroups: postGroups,
  archiveItems: archiveItems,
  groupTokens: groupTokens,
  graphItems: graphItems,
  directItems: directItems,
  recoverApiUrl: recoverApiUrl,
  recoverItems: recoverItems,
  usableFile: usableFile,
};
