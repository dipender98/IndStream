'use strict';

const http = require('../http');
const html = require('../html');
const util = require('../util');
const tmdb = require('../tmdb');
const filehost = require('../filehost');

const SEEDS = [
  'https://vegamoviez.cv',
  'https://vegamovies.latino',
  'https://new1.vegamovies.lease',
];
const INTENT = 'bahubali';
const PROROBE = '/ts-search.php?q=' + encodeURIComponent(INTENT) + '&page=1';
const HEAL_TTL_MS = 60 * 60 * 1000;
const FLOOR = 720;
const OG_TITLE_RE = /<meta\s+property="og:title"\s+content="([^"]+)"/i;
const HTML_TITLE_RE = /<title>([^<]+)<\/title>/i;
const HEADING_RE = /<(h[1-6])[^>]*>([\s\S]*?)<\/\1>/gi;
const FASTDL_RE = /https?:\/\/fastdl\.[a-z]{2,10}\/embed(?:\.php)?\?download=[A-Za-z0-9_\-]+/gi;
const VCLOUD_RE = /https?:\/\/vcloud\.[a-z]{2,10}\/[A-Za-z0-9_\-]{6,}/gi;
// Non-global copy for one-off tests: a global regex keeps lastIndex between calls.
const GATEWAY_RE = /^https?:\/\/(?:nexdrive\.[a-z]{2,10}\/genxfm|gdflix\.[a-z]{2,10}\/|filepress\.[a-z]{2,10}\/|fastdl\.[a-z]{2,10}\/embed(?:\.php)?\?download=|vcloud\.[a-z]{2,10}\/[A-Za-z0-9_\-]{6,})/i;
const GATEWAY_LIMIT = 24;
const DIRECT_RE = /https?:\/\/video-downloads\.googleusercontent\.com\/[^"'\s<>]+/;
const REURL_RE = /dl\.php\?link=(https?:\/\/[^"'\s<>&]+)/;
const GDRIVE_RE = /https?:\/\/video-downloads\.googleusercontent\.com\/\S+/;
const PIXELDRAIN_RE = /(https?:\/\/pixeldrain\.[a-z]{2,10})\/(?:u\/)?([A-Za-z0-9]+)/i;
const WORKER_RE = /^https?:\/\/[^/]+\.workers\.dev\//i;
const PXL_VAR_RE = /var\s+pxl\s*=\s*['"]([^'"]+)['"]/i;
const DOWNLOAD_BTN_RE = /<a\b[\s\S]*?href="([^"]+)"[\s\S]*?<button\b[^>]*class="[^"]*\bdwd-button\b[^"]*"[\s\S]*?<\/button>[\s\S]*?<\/a>/gi;

function budgetMs(deadline, cap) {
  if (!deadline) return cap;
  const left = deadline - Date.now();
  return left <= 0 ? 0 : Math.min(cap, left);
}

let healedBase = 0;
let healedAt = 0;
let healedCheckedAt = 0;

module.exports = {
  id: 'vegamovies',
  name: 'Vegamovies',
  speed: 'slow',
  supports: { movie: true, tv: true },
  raceTimeoutMs: 10000,
  toggle: {
    key: 'sourceVegamovies',
    label: 'Vegamovies',
    description: 'Bollywood and Hollywood Hindi-English multi-audio releases, direct links from file gateways.',
  },

  async resolve(ctx) {
    const net = ctx.http || http;
    const meta = await tmdb.awaitMeta(ctx);
    const title = meta && meta.title ? meta.title : '';
    const type = ctx.type === 'tv' || ctx.type === 'series' ? 'tv' : 'movie';
    const season = Number(ctx.season) || 0;
    const episode = Number(ctx.episode) || 0;
    if (!title) {
      ctx.log('vegamovies: missing title, skipping');
      return [];
    }
    if (type === 'tv' && (season <= 0 || episode <= 0)) return [];
    const deadline = ctx.deadline || (Date.now() + ctx.timeoutMs);

    const base = await resolveBase(net, deadline);
    if (!base) {
      ctx.log('vegamovies: no live host in this run');
      return [];
    }

    const encTitle = encodeURIComponent(title);
    const searchUrl = base + '/ts-search.php?q=' + encTitle + '&page=1';
    const json = await net.getJson(searchUrl, {
      timeoutMs: 12000,
      headers: { Referer: base + '/', 'User-Agent': http.DEFAULT_UA, Accept: 'application/json' },
    });
    const hits = parseSearchHits(json, base);
    if (!hits.length) return [];

    let ranked = rankSearch(hits, title, meta && meta.year, type, season);
    if (!ranked.length && meta.originalTitle && meta.originalTitle !== title && Date.now() <= deadline) {
      const altJson = await net.getJson(base + '/ts-search.php?q=' + encodeURIComponent(meta.originalTitle) + '&page=1', {
        timeoutMs: 12000,
        headers: { Referer: base + '/', 'User-Agent': http.DEFAULT_UA, Accept: 'application/json' },
      });
      ranked = rankSearch(parseSearchHits(altJson, base), meta.originalTitle, meta.year, type, season);
    }
    if (!ranked.length && Date.now() <= deadline) {
      const page2 = await net.getJson(base + '/ts-search.php?q=' + encTitle + '&page=2', {
        timeoutMs: 12000,
        headers: { Referer: base + '/', 'User-Agent': http.DEFAULT_UA, Accept: 'application/json' },
      });
      ranked = rankSearch(parseSearchHits(page2, base), title, meta && meta.year, type, season);
    }
    if (!ranked.length) return [];

    const out = [];
    const seen = {};
    const posts = await http.parallelMap(ranked, 3, function (hit) {
      if (Date.now() > deadline) return '';
      return net.getText(hit.url, {
        timeoutMs: 15000,
        headers: { Referer: base + '/', 'User-Agent': http.DEFAULT_UA },
      });
    });
    for (let i = 0; i < ranked.length; i += 1) {
      if (Date.now() > deadline) break;
      const postUrl = ranked[i].url;
      const post = posts[i] || '';
      if (!post) continue;
      const postTitle = ((post.match(OG_TITLE_RE) || post.match(HTML_TITLE_RE) || [])[1] || ranked[i].title).trim();
      const groups = extractDownloadGroups(post)
        .filter(function (g) { return heightOf(g.heading) >= FLOOR; })
        .filter(function (g) { return type !== 'tv' || tvGroupFits(g.heading, season, episode); })
        .sort(function (a, b) { return heightOf(b.heading) - heightOf(a.heading); });
      if (!groups.length) continue;
      const audio = languageFrom(postTitle).concat(groupAudio(groups.map(function (g) { return g.heading; })));
      const audioOut = util.languageNames(audio).join(', ');
      const wanted = type === 'tv' ? { season: season, episode: episode } : null;
      // One heading lists one file; its gateways are mirrors of it. Resolve
      // groups in parallel but stop at the first working mirror per group
      // instead of resolving every mirror before picking.
      const groupResults = await http.parallelMap(groups, 6, async function (group) {
        if (Date.now() > deadline) return null;
        const gateways = group.embeds.filter(isGateway);
        // Vcloud mirrors first: their R2 finals are fast direct files and
        // carry the Vcloud server label; other mirrors stay as fallbacks.
        gateways.sort(function (a, b) {
          const av = /^https?:\/\/vcloud\./i.test(a) ? 0 : 1;
          const bv = /^https?:\/\/vcloud\./i.test(b) ? 0 : 1;
          return av - bv;
        });
        for (let gi = 0; gi < Math.min(gateways.length, 3); gi += 1) {
          if (Date.now() > deadline) break;
          const items = await resolveGateway(net, gateways[gi], postUrl, deadline, wanted);
          const usable = (items || []).filter(function (item) {
            return item && item.url && !filehost.isArchiveUrl(item.url);
          });
          usable.sort(function (a, b) { return finalRank(a) - finalRank(b); });
          if (usable.length) return { group: group, url: usable[0].url, server: usable[0].server || '' };
        }
        return null;
      });
      const candidates = groupResults.filter(Boolean);
      const picks = await dropBadPicks(net, groupPicks(candidates, seen), base + '/', deadline, wanted);
      picks.forEach(function (pick) {
        const group = pick.group;
        const h = heightOf(group.heading);
        out.push({
          provider: module.exports.name,
          url: pick.url,
          type: /\.m3u8(?:[?#]|$)/i.test(pick.url) ? 'hls' : /\.mpd(?:[?#]|$)/i.test(pick.url) ? 'dash' : 'mp4',
          quality: util.qualityLabel(h),
          height: h,
          language: groupAudioLabel(group.heading, audioOut),
          server: pick.server || '',
          size: util.normalizeSizeToken(group.heading),
          title: (module.exports.name + ' ' + util.qualityLabel(h)).trim(),
          releaseText: String(postTitle).slice(0, 160),
          headers: { Referer: base + '/', 'User-Agent': http.DEFAULT_UA },
        });
      });
      if (out.length) break;
    }
    return out;
  },
};

async function probeSeed(net, seed, timeoutMs) {
  try {
    const res = await net.request(seed + PROROBE, {
      timeoutMs: timeoutMs,
      headers: { Referer: seed + '/', 'User-Agent': http.DEFAULT_UA, Accept: 'application/json' },
    });
    if (!res || !res.ok) return null;
    let json = null;
    try { json = JSON.parse(res.text || ''); } catch (e) { return null; }
    if (!json || !(typeof json.found === 'number' || Array.isArray(json.hits))) return null;
    return { base: util.originOf(res.url) || seed };
  } catch (e) { return null; }
}

async function raceSeeds(net, candidates, timeoutMs) {
  const jobs = candidates.map(function (seed) { return probeSeed(net, seed, timeoutMs); });
  return http.firstSuccess(jobs, function (value) { return !!value; });
}

function domainPicksFrom(htmls) {
  const counts = {};
  const re = /https?:\/\/[a-z0-9.\-]*?(?:vegamovies|vegamoviez)\.[a-z]{2,10}/gi;
  (htmls || []).forEach(function (html) {
    let match;
    re.lastIndex = 0;
    while ((match = re.exec(String(html || '')))) {
      const origin = util.originOf(match[0]);
      if (origin) counts[origin] = (counts[origin] || 0) + 1;
    }
  });
  return Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; });
}

async function remoteSeed(net, deadline) {
  try {
    const budget = deadline - Date.now();
    const timeoutMs = Number.isFinite(budget) ? Math.max(600, Math.min(6000, budget)) : 6000;
    const json = await net.getJson('https://raw.githubusercontent.com/phisher98/TVVVV/refs/heads/main/domains.json', {
      timeoutMs: timeoutMs,
      headers: { 'User-Agent': http.DEFAULT_UA },
    });
    if (!json || typeof json !== 'object') return '';
    const keys = Object.keys(json);
    for (let i = 0; i < keys.length; i += 1) {
      if (String(keys[i]).toLowerCase() === 'vegamovies') {
        const value = String(json[keys[i]] || '').trim().replace(/\/+$/, '');
        return value.indexOf('http') === 0 ? value : '';
      }
    }
  } catch (e) { /* fall through */ }
  return '';
}

async function resolveBase(net, deadline) {
  if (Date.now() > deadline) return '';
  const budget = deadline - Date.now();
  const timeoutMs = Number.isFinite(budget) ? Math.max(600, Math.min(12000, budget)) : 12000;
  if (healedBase && Date.now() - healedAt < HEAL_TTL_MS) {
    if (Date.now() - healedCheckedAt < 60000) return healedBase;
    const probe = await probeSeed(net, healedBase, Math.min(3000, timeoutMs));
    healedCheckedAt = Date.now();
    if (probe) {
      healedBase = probe.base;
      healedAt = Date.now();
      return healedBase;
    }
    healedBase = 0;
    healedAt = 0;
  }
  let hit = await raceSeeds(net, SEEDS, timeoutMs);
  if (!hit && Date.now() <= deadline) {
    const extra = [];
    const remote = await remoteSeed(net, deadline);
    if (remote && SEEDS.indexOf(remote) < 0) extra.push(remote);
    const homepages = await http.parallelMap(SEEDS, 3, function (seed) {
      if (Date.now() > deadline) return '';
      return net.getText(seed + '/', {
        timeoutMs: timeoutMs,
        headers: { Referer: seed + '/', 'User-Agent': http.DEFAULT_UA },
      });
    });
    domainPicksFrom(homepages).forEach(function (origin) {
      if (extra.indexOf(origin) < 0 && SEEDS.indexOf(origin) < 0) extra.push(origin);
    });
    const fresh = extra.slice(0, 4);
    if (fresh.length) hit = await raceSeeds(net, fresh, timeoutMs);
  }
  if (!hit) return '';
  healedBase = hit.base;
  healedAt = Date.now();
  healedCheckedAt = Date.now();
  return healedBase;
}

function parseSearchHits(json, base) {
  if (!json || typeof json !== 'object') return [];
  const hits = Array.isArray(json.hits) ? json.hits : [];
  const out = [];
  for (let i = 0; i < hits.length; i += 1) {
    const doc = hits[i] && hits[i].document;
    if (!doc) continue;
    const title = String(doc.post_title || '').trim();
    const permalink = String(doc.permalink || '').trim();
    if (!title || !permalink) continue;
    const url = permalink.indexOf('http') === 0 ? permalink : base + '/' + permalink.replace(/^\/+/, '');
    const category = Array.isArray(doc.category) ? doc.category : [];
    out.push({ url: url, title: title, category: category, imdbId: String(doc.imdb_id || '') });
  }
  return out;
}

function declaredSeasons(text) {
  const out = [];
  const source = String(text || '');
  let match;
  const seasonRe = /\bseason\s*(\d{1,2})\s*(?:[-–]\s*(\d{1,2}))?/gi;
  while ((match = seasonRe.exec(source))) {
    const first = Number(match[1]);
    const last = match[2] ? Number(match[2]) : first;
    for (let s = first; s <= last; s += 1) {
      if (out.indexOf(s) < 0) out.push(s);
    }
  }
  const sxRe = /\bS(\d{1,2})E\d{1,3}\b/gi;
  while ((match = sxRe.exec(source))) {
    const s = Number(match[1]);
    if (out.indexOf(s) < 0) out.push(s);
  }
  return out;
}

function declaredEpisodes(text) {
  const out = [];
  const source = String(text || '');
  let match;
  const sxRe = /\bS\d{1,2}E(\d{1,3})\b/gi;
  while ((match = sxRe.exec(source))) {
    const n = Number(match[1]);
    if (out.indexOf(n) < 0) out.push(n);
  }
  const listRe = /\bepisodes?[\s:._-]*(\d{1,3})((?:\s*(?:\+|,|&)\s*\d{1,3})*)/gi;
  while ((match = listRe.exec(source))) {
    [match[1]].concat((match[2] || '').match(/\d{1,3}/g) || []).forEach(function (x) {
      const n = Number(x);
      if (out.indexOf(n) < 0) out.push(n);
    });
  }
  return out;
}

function tvGroupFits(heading, season, episode) {
  const h = String(heading || '');
  if (util.episodeMatches(h, season, episode)) return true;
  const eps = declaredEpisodes(h);
  const seasons = declaredSeasons(h);
  if (eps.length) {
    return eps.indexOf(episode) >= 0 && (!seasons.length || seasons.indexOf(season) >= 0);
  }
  if (seasons.length) {
    if (seasons.indexOf(season) < 0) return false;
    if (seasons.length > 1) return false;
    if (/\bcomplete\b/i.test(h)) return false;
    return true;
  }
  return true;
}

function rankSearch(hits, title, year, type, season) {
  const wanted = String(title || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').trim();
  const tokens = wanted.split(/\s+/).filter(Boolean);
  const firstToken = tokens.filter(function (tok) {
    return ['the', 'a', 'an'].indexOf(tok) < 0;
  })[0] || tokens[0] || '';
  return hits
    .map(function (hit) {
      const t = hit.title.toLowerCase();
      const haystack = (hit.title + ' ' + (Array.isArray(hit.category) ? hit.category.join(' ') : '')).toLowerCase();
      const yearHit = year ? new RegExp('\\b' + Number(year) + '\\b').exec(haystack) : null;
      const matchYear = !!yearHit;
      const cleanTitle = String(hit.title || '').replace(/^download\s+/i, '').trim();
      const fits = util.titleFits(title, cleanTitle, year);
      let seasonTier = 1;
      if (type === 'tv' && season) {
        const declared = declaredSeasons(haystack);
        if (declared.length) seasonTier = declared.indexOf(Number(season)) >= 0 ? 0 : 2;
      }
      const tokenHits = tokens.filter(function (tok) { return t.indexOf(tok) >= 0; }).length;
      const score = tokens.length ? tokenHits / tokens.length : 0;
      return { hit: hit, score: score, matchYear: matchYear, fits: fits, seasonTier: seasonTier };
    })
    .filter(function (r) {
      if (r.score < 0.6) return false;
      return !firstToken || r.hit.title.toLowerCase().indexOf(firstToken) >= 0;
    })
    .sort(function (a, b) {
      if (a.seasonTier !== b.seasonTier) return a.seasonTier - b.seasonTier;
      if (a.fits !== b.fits) return a.fits ? -1 : 1;
      if (a.matchYear !== b.matchYear) return a.matchYear ? -1 : 1;
      return b.score - a.score;
    })
    .slice(0, 3)
    .map(function (r) { return r.hit; });
}

function isGateway(url) {
  return GATEWAY_RE.test(String(url || ''));
}

function heightOf(text) {
  return util.parseHeight(String(text || ''));
}

function extractDownloadGroups(documentText) {
  const source = String(documentText || '');
  const tokens = [];
  const headingRe = new RegExp(HEADING_RE.source, 'gi');
  let match;
  while ((match = headingRe.exec(source))) {
    tokens.push({ kind: 'heading', text: match[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), pos: match.index });
  }
  const btnRe = new RegExp(DOWNLOAD_BTN_RE.source, 'gi');
  while ((match = btnRe.exec(source))) {
    tokens.push({ kind: 'btn', href: match[1], pos: match.index });
  }
  const seenToken = {};
  tokens.forEach(function (t) {
    if (t.kind === 'btn') seenToken[t.pos + '|' + t.href] = true;
  });
  const anchorRe = /<a\b[^>]*href="([^"]+)"[^>]*>/gi;
  while ((match = anchorRe.exec(source))) {
    if (!GATEWAY_RE.test(match[1])) continue;
    const key = match.index + '|' + match[1];
    if (seenToken[key]) continue;
    seenToken[key] = true;
    tokens.push({ kind: 'btn', href: match[1], pos: match.index });
  }
  tokens.sort(function (a, b) { return a.pos - b.pos; });
  const groups = [];
  let heading = '';
  let embeds = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (t.kind === 'heading') {
      if (heading && embeds.length) groups.push({ heading: heading, embeds: embeds });
      heading = t.text;
      embeds = [];
      continue;
    }
    embeds.push(t.href);
  }
  if (heading && embeds.length) groups.push({ heading: heading, embeds: embeds });
  return groups;
}

function groupPicks(candidates, seen) {
  const registry = seen || {};
  const done = [];
  const picks = [];
  (candidates || []).forEach(function (candidate) {
    if (!candidate || !candidate.url || done.indexOf(candidate.group) >= 0) return;
    if (filehost.isArchiveUrl(candidate.url)) return;
    const key = String(candidate.url).split('?')[0].split('/').slice(-1)[0];
    if (registry[key]) return;
    registry[key] = true;
    done.push(candidate.group);
    picks.push(candidate);
  });
  return picks;
}

function hasMediaExtension(url) {
  return /\.(?:mkv|mp4|m3u8|mpd|avi|mov|webm)(?:[?#]|$)/i.test(String(url || ''));
}

function episodeSection(body, wanted) {
  const source = String(body || '');
  const re = /<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/gi;
  const sections = [];
  let match;
  while ((match = re.exec(source))) {
    const text = match[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const eps = declaredEpisodes(text);
    if (eps.length) sections.push({ pos: match.index, eps: eps });
  }
  if (!sections.length) return null;
  for (let i = 0; i < sections.length; i += 1) {
    if (sections[i].eps.indexOf(wanted.episode) >= 0) {
      const end = i + 1 < sections.length ? sections[i + 1].pos : source.length;
      return source.slice(sections[i].pos, end);
    }
  }
  return '';
}

function episodeTagMismatch(text, wanted) {
  if (!wanted) return false;
  const m = String(text || '').match(/\bS(\d{1,2})E(\d{1,3})\b/i);
  if (!m) return false;
  return Number(m[1]) !== wanted.season || Number(m[2]) !== wanted.episode;
}

function pageTitleOf(html) {
  const source = String(html || '');
  return ((source.match(/<meta\s+property="og:title"\s+content="([^"]+)"/i) || [])[1] ||
    (source.match(/<title>([^<]+)<\/title>/i) || [])[1] || '');
}

async function dropBadPicks(net, picks, referer, deadline, wanted) {
  const named = (picks || []).filter(function (pick) {
    let decoded = String(pick.url || '');
    try { decoded = decodeURIComponent(decoded); } catch (error) { /* keep raw */ }
    return !episodeTagMismatch(decoded.split('?')[0], wanted);
  });
  const list = named;
  const dropped = [];
  await http.parallelMap(list, 6, async function (pick) {
    if (hasMediaExtension(pick.url) || Date.now() > deadline) return;
    if (!wanted && /googleusercontent\.com/i.test(pick.url)) return;
    try {
      const res = await net.request(pick.url, {
        timeoutMs: 4000,
        deadline: deadline,
        maxBytes: 4096,
        truncate: true,
        headers: { Referer: referer, 'User-Agent': http.DEFAULT_UA, Range: 'bytes=0-1023' },
      });
      const body = String((res && res.text) || '');
      const type = res && res.headers && res.headers.get ? String(res.headers.get('content-type') || '') : '';
      if (/(?:zip|rar|7z|tar|gzip)/i.test(type) || /^(?:PK\u0003\u0004|Rar!|7z\u00bc\u00af)/.test(body)) {
        dropped.push(pick);
      }
    } catch (error) { /* keep on uncertainty */ }
  });
  return list.filter(function (pick) { return dropped.indexOf(pick) < 0; });
}

async function resolveGateway(net, gatewayUrl, referer, deadline, wanted) {
  if (/^https?:\/\/vcloud\./i.test(String(gatewayUrl || ''))) {
    return resolveVcloud(net, gatewayUrl, referer, deadline, wanted);
  }
  let body = '';
  try {
    body = await net.getText(gatewayUrl, {
      timeoutMs: budgetMs(deadline, 8000) || 1,
      deadline: deadline,
      headers: { Referer: referer, 'User-Agent': http.DEFAULT_UA, Accept: 'text/html' },
    });
  } catch (e) { return []; }
  if (!body) return [];
  if (episodeTagMismatch(pageTitleOf(body), wanted)) return [];
  if (wanted) {
    const section = episodeSection(body, wanted);
    if (section === '') return [];
    if (section) body = section;
  }
  const jobs = [];
  const seenEmbed = {};
  (body.match(FASTDL_RE) || []).forEach(function (url) {
    if (seenEmbed[url]) return;
    seenEmbed[url] = true;
    jobs.push(function () {
      return resolveFastdl(net, url, gatewayUrl, deadline).then(function (direct) {
        return direct ? [{ url: direct, server: 'FastDL' }] : [];
      });
    });
  });
  (body.match(VCLOUD_RE) || []).forEach(function (url) {
    if (seenEmbed[url]) return;
    seenEmbed[url] = true;
    jobs.push(function () { return resolveVcloud(net, url, gatewayUrl, deadline, wanted); });
  });
  const lists = await http.parallelMap(jobs, GATEWAY_LIMIT, function (job) {
    return Date.now() > deadline ? [] : job();
  });
  const out = [];
  const seenUrl = {};
  lists.forEach(function (list) {
    (list || []).forEach(function (item) {
      if (!item || !item.url || seenUrl[item.url]) return;
      seenUrl[item.url] = true;
      out.push(item);
    });
  });
  out.sort(function (a, b) { return finalRank(a) - finalRank(b); });
  return out;
}

// Vcloud R2 finals first: fast direct files carrying the Vcloud label.
function finalRank(item) {
  const url = String((item && item.url) || '');
  if (/r2\.cloudflarestorage\.com|\.r2\.dev\//i.test(url)) return 0;
  if (/^Vcloud/i.test(String((item && item.server) || ''))) return 1;
  if (/workers\.dev/i.test(url)) return 2;
  return 3;
}

async function resolveFastdl(net, embedUrl, referer, deadline) {
  let body = '';
  try {
    body = await net.getText(embedUrl, {
      timeoutMs: budgetMs(deadline, 8000) || 1,
      deadline: deadline,
      headers: { Referer: referer, 'User-Agent': http.DEFAULT_UA, Accept: 'text/html' },
    });
  } catch (e) { return ''; }
  if (!body) return '';
  const m = body.match(REURL_RE);
  if (m) return m[1].trim();
  const direct = body.match(DIRECT_RE);
  return direct ? direct[0] : '';
}

async function resolveVcloud(net, vcloudUrl, referer, deadline, wanted) {
  let page = '';
  try {
    page = await net.getText(vcloudUrl, {
      timeoutMs: budgetMs(deadline, 8000) || 1,
      deadline: deadline,
      headers: { Referer: referer, 'User-Agent': http.DEFAULT_UA },
    });
  } catch (e) { return []; }
  if (episodeTagMismatch(pageTitleOf(page), wanted)) return [];
  const m = page.match(/var\s+url\s*=\s*atob\s*\(\s*atob\s*\(\s*['"]([A-Za-z0-9+/=]{16,})/);
  if (!m) return [];
  const decode = function (blob) {
    try {
      const inner = Buffer.from(blob.trim(), 'base64').toString('utf8');
      return Buffer.from(inner.trim(), 'base64').toString('utf8');
    } catch (e) { return ''; }
  };
  const inner = decode(m[1]);
  if (!inner || inner.indexOf('http') !== 0) return [];
  // The token page signs a fresh set per request, so a blank page is worth one retry.
  // HTTP/1.1 first reuses the pooled tunnel from the page fetch; HTTP/2 is the fallback.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (deadline && Date.now() > deadline - 300) return [];
    let token = '';
    try {
      token = attempt === 0
        ? await net.getText(inner, { timeoutMs: budgetMs(deadline, 8000) || 1, deadline: deadline, headers: { Referer: vcloudUrl, 'User-Agent': http.DEFAULT_UA } })
        : await net.get2Text(inner, { timeoutMs: budgetMs(deadline, 8000) || 1, deadline: deadline, headers: { Referer: vcloudUrl, 'User-Agent': http.DEFAULT_UA } });
    } catch (e) { token = ''; }
    if (!token) continue;
    const found = vcloudLinks(token);
    const labelled = function (urls) {
      return urls.map(function (url) { return { url: url, server: vcloudServerLabel(token, url) }; });
    };
    if (found.r2.length) return labelled(found.r2);
    if (found.fallback.length) return labelled([found.fallback[0]]);
  }
  return [];
}

// Gateway label for a resolved file: the bracket tag on its download
// button when the page declares one, otherwise the plain gateway name.
function vcloudServerLabel(token, url) {
  const re = /<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = re.exec(String(token || '')))) {
    if (match[1] !== url) continue;
    const text = match[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const bracket = text.match(/\[([^\]]+)]/);
    let tag = bracket ? bracket[1].trim() : '';
    tag = tag.replace(/\s*\bserver\s*$/i, '').trim().slice(0, 20);
    if (!tag) return 'Vcloud';
    if (/^(?:download|file|watch|play|get|stream|online)\b/i.test(tag)) return 'Vcloud';
    if (/\b(?:2160p|1440p|1080p|720p|480p|4k|uhd)\b/i.test(tag)) return 'Vcloud';
    if (util.languageNames(tag).length) return 'Vcloud';
    return 'Vcloud(' + tag + ')';
  }
  return 'Vcloud';
}

function vcloudLinks(token) {
  const r2 = [];
  const workers = [];
  const seen = {};
  const re = /<a\b[^>]*href="([^"]+)"[^>]*>[\s\S]*?<\/a>/gi;
  let match;
  while ((match = re.exec(String(token || '')))) {
    const href = match[1];
    if (!href || href === '#') continue;
    if (filehost.isArchiveUrl(href)) continue;
    if (r2.indexOf(href) < 0 && (/r2\.cloudflarestorage\.com/i.test(href) || /\.r2\.dev\//i.test(href))) {
      r2.push(href);
      continue;
    }
    if (!seen[href] && /\bclass="[^"]*\bbtn\b/i.test(match[0]) && WORKER_RE.test(href)) {
      seen[href] = true;
      workers.push(href);
    }
  }
  const pxl = (String(token || '').match(PXL_VAR_RE) || [])[1] || '';
  const fallback = [];
  const pixel = pixelApi(pxl);
  if (pixel) fallback.push(pixel);
  workers.forEach(function (url) {
    if (fallback.indexOf(url) < 0) fallback.push(url);
  });
  return { r2: r2, fallback: fallback };
}

function pixelApi(href) {
  const text = String(href || '');
  if (/pixeldrain\.[a-z]{2,10}\/api\/file\/[A-Za-z0-9]+/i.test(text)) return text;
  const match = text.match(PIXELDRAIN_RE);
  return match ? match[1] + '/api/file/' + match[2] + '?download' : '';
}

function languageFrom(text) {
  return util.languageNames(String(text || ''));
}

function groupAudioLabel(heading, fallback) {
  const h = String(heading || '');
  const names = util.languageNames(h);
  if (names.length) return names.join(', ');
  return fallback || '';
}

function groupAudio(headings) {
  const names = [];
  (headings || []).forEach(function (h) {
    util.languageNames(h).forEach(function (n) { if (names.indexOf(n) < 0) names.push(n); });
  });
  return names.join(', ');
}

module.exports._test = {
  parseSearchHits: parseSearchHits,
  rankSearch: rankSearch,
  extractDownloadGroups: extractDownloadGroups,
  isGateway: isGateway,
  heightOf: heightOf,
  vcloudLinks: vcloudLinks,
  vcloudServerLabel: vcloudServerLabel,
  pixelApi: pixelApi,
  groupPicks: groupPicks,
  tvGroupFits: tvGroupFits,
  declaredSeasons: declaredSeasons,
  declaredEpisodes: declaredEpisodes,
};
