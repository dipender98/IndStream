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
const INTENT_KEY = 'res_index_probe';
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
const R2_RE = /https?:\/\/[^"'\s<>]*r2\.cloudflarestorage\.com\/[^"'\s<>]*/gi;
const REURL_RE = /dl\.php\?link=(https?:\/\/[^"'\s<>&]+)/;
const GDRIVE_RE = /https?:\/\/video-downloads\.googleusercontent\.com\/\S+/;
const PIXELDRAIN_RE = /(https?:\/\/pixeldrain\.[a-z]{2,10})\/(?:u\/)?([A-Za-z0-9]+)/i;
const WORKER_RE = /^https?:\/\/[^/]+\.workers\.dev\//i;
const PXL_VAR_RE = /var\s+pxl\s*=\s*['"]([^'"]+)['"]/i;
const DOWNLOAD_BTN_RE = /<a\b[\s\S]*?href="([^"]+)"[\s\S]*?<button\b[^>]*class="[^"]*\bdwd-button\b[^"]*"[\s\S]*?<\/button>[\s\S]*?<\/a>/gi;

let healedBase = 0;
let healedAt = 0;
let healedByWalk = null;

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

    let ranked = rankSearch(hits, title, meta && meta.year, type);
    if (!ranked.length && Date.now() <= deadline) {
      const page2 = await net.getJson(base + '/ts-search.php?q=' + encTitle + '&page=2', {
        timeoutMs: 12000,
        headers: { Referer: base + '/', 'User-Agent': http.DEFAULT_UA, Accept: 'application/json' },
      });
      ranked = rankSearch(parseSearchHits(page2, base), title, meta && meta.year, type);
    }
    if (!ranked.length) return [];

    const out = [];
    const seen = {};
    const linksPageCache = {};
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
        .sort(function (a, b) { return heightOf(b.heading) - heightOf(a.heading); });
      if (!groups.length) continue;
      const audio = languageFrom(postTitle).concat(groupAudio(groups.map(function (g) { return g.heading; })));
      const audioOut = util.languageNames(audio).join(', ');
      const jobs = [];
      groups.forEach(function (group) {
        const gateways = group.embeds.filter(isGateway);
        gateways.forEach(function (gateway) {
          jobs.push({ group: group, gateway: gateway });
        });
      });
      const results = await http.parallelMap(jobs, GATEWAY_LIMIT, function (job) {
        return resolveGateway(net, job.gateway, postUrl, deadline);
      });
      for (let j = 0; j < jobs.length; j += 1) {
        const group = jobs[j].group;
        const directs = results[j] || [];
        const h = heightOf(group.heading);
        const size = util.normalizeSizeToken(group.heading);
        const langLabel = groupAudioLabel(group.heading, audioOut);
        for (let d = 0; d < directs.length; d += 1) {
          const direct = directs[d];
          if (filehost.isArchiveUrl(direct)) continue;
          const key = direct.split('?')[0].split('/').slice(-1)[0];
          if (seen[key]) continue;
          seen[key] = true;
          const qText = group.heading.match(/(2160p|1440p|1080p|720p|480p|4k|2k)/i);
          const q = qText ? (qText[1].toLowerCase() === '4k' ? '4K' : qText[1].toLowerCase()) : '';
          out.push({
            provider: module.exports.name,
            url: direct,
            type: 'mp4',
            quality: util.qualityLabel(h),
            height: h,
            language: langLabel,
            size: size,
            title: (module.exports.name + ' ' + (q || util.qualityLabel(h))).trim(),
            releaseText: String(postTitle).slice(0, 160),
            headers: { Referer: base + '/', 'User-Agent': http.DEFAULT_UA },
          });
        }
      }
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
  if (healedBase && Date.now() - healedAt < HEAL_TTL_MS) return healedBase;
  if (Date.now() > deadline) return '';
  const budget = deadline - Date.now();
  const timeoutMs = Number.isFinite(budget) ? Math.max(600, Math.min(12000, budget)) : 12000;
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

function rankSearch(hits, title, year, type) {
  const wanted = String(title || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').trim();
  const tokens = wanted.split(/\s+/).filter(Boolean);
  const firstToken = tokens.filter(function (tok) {
    return ['the', 'a', 'an'].indexOf(tok) < 0;
  })[0] || tokens[0] || '';
  return hits
    .map(function (hit) {
      const t = hit.title.toLowerCase();
      const matchYear = year && /\((\d{4})\)/.exec(t) ? Number(/\((\d{4})\)/.exec(t)[1]) === Number(year) : false;
      const tokenHits = tokens.filter(function (tok) { return t.indexOf(tok) >= 0; }).length;
      const score = tokens.length ? tokenHits / tokens.length : 0;
      return { hit: hit, score: score, matchYear: matchYear };
    })
    .filter(function (r) {
      if (r.score < 0.6) return false;
      return !firstToken || r.hit.title.toLowerCase().indexOf(firstToken) >= 0;
    })
    .sort(function (a, b) {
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

async function resolveGateway(net, gatewayUrl, referer, deadline) {
  if (/^https?:\/\/vcloud\./i.test(String(gatewayUrl || ''))) {
    return resolveVcloud(net, gatewayUrl, referer, deadline);
  }
  let body = '';
  try {
    body = await net.getText(gatewayUrl, {
      timeoutMs: 15000,
      headers: { Referer: referer, 'User-Agent': http.DEFAULT_UA, Accept: 'text/html' },
    });
  } catch (e) { return []; }
  if (!body) return [];
  const jobs = [];
  (body.match(FASTDL_RE) || []).forEach(function (url) {
    jobs.push(function () {
      return resolveFastdl(net, url, gatewayUrl).then(function (direct) { return direct ? [direct] : []; });
    });
  });
  (body.match(VCLOUD_RE) || []).forEach(function (url) {
    jobs.push(function () { return resolveVcloud(net, url, gatewayUrl, deadline); });
  });
  const lists = await http.parallelMap(jobs, GATEWAY_LIMIT, function (job) {
    return Date.now() > deadline ? [] : job();
  });
  const out = [];
  lists.forEach(function (list) {
    (list || []).forEach(function (direct) { if (out.indexOf(direct) < 0) out.push(direct); });
  });
  return out;
}

async function resolveFastdl(net, embedUrl, referer) {
  let body = '';
  try {
    body = await net.getText(embedUrl, {
      timeoutMs: 15000,
      headers: { Referer: referer, 'User-Agent': http.DEFAULT_UA, Accept: 'text/html' },
    });
  } catch (e) { return ''; }
  if (!body) return '';
  const m = body.match(REURL_RE);
  if (m) return m[1].trim();
  const direct = body.match(DIRECT_RE);
  return direct ? direct[0] : '';
}

async function resolveVcloud(net, vcloudUrl, referer, deadline) {
  let page = '';
  try {
    page = await net.getText(vcloudUrl, {
      timeoutMs: 15000,
      headers: { Referer: referer, 'User-Agent': http.DEFAULT_UA },
    });
  } catch (e) { return []; }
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
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (deadline && Date.now() > deadline - 300) return [];
    let token = '';
    try {
      token = await net.get2Text(inner, { timeoutMs: 15000, headers: { Referer: vcloudUrl, 'User-Agent': http.DEFAULT_UA } });
    } catch (e) { token = ''; }
    if (!token) continue;
    const found = vcloudLinks(token);
    if (found.r2.length) return found.r2;
    if (found.fallback.length) return [found.fallback[0]];
  }
  return [];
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
  pixelApi: pixelApi,
};
