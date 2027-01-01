'use strict';

const http = require('../http');
const util = require('../util');
const tmdb = require('../tmdb');
const streamProbe = require('../probe');

const BASES = ['https://new.bollyflix.ng'];
const FLOOR = 720;
const GATEWAY_RE = /(fastdlserver|gdflix|hubcloud|hubdrive|hubcdn|gdshine|pixeldrain|workers\.dev|fxlinks)/i;
const DIRECT_RE = /(busycdn\.instadl|instadl\.|drivebot\.sbs|\.(mkv|mp4|m3u8)([?#]|$))/i;
const MIRROR_RE = /(instadl|busycdn|pixeldrain|workers\.dev)/i;
const VIDEO_EXT_RE = /\.(mkv|mp4|m3u8)([?#]|$)/i;
const ARCHIVE_RE = /\.(zip|rar|7z|tar|gz)([?#]|$)/i;
const GOOGLE_VIDEO_RE = /(https?:\/\/video-downloads\.googleusercontent\.com\/[^"'\s<>]+)/i;
const REDIRECTOR_RE = /(instadl|busycdn|drivebot\.sbs)/i;
const PIXELDRAIN_RE = /(https?:\/\/pixeldrain\.[a-z.]+)\/(?:api\/file|u)\/([A-Za-z0-9_\-]+)/i;

function budgetMs(deadline, cap) {
  if (!deadline) return cap;
  const left = deadline - Date.now();
  return left <= 0 ? 0 : Math.min(cap, left);
}

function anchors(html, base) {
  const out = [];
  const re = /<a\s[^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    let href = m[1].replace(/&amp;/g, '&');
    try { href = new URL(href, base).toString(); } catch (e) { continue; }
    out.push({ href: href, text: m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() });
  }
  return out;
}

function titleHits(html, base, needle) {
  const out = [];
  const seen = {};
  const headingRes = [
    /<h2[^>]*class="[^"]*entry-title[^"]*"[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>(.*?)<\/a>/gi,
    /<h3[^>]*class="[^"]*(?:entry-title|post-title)[^"]*"[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>(.*?)<\/a>/gi,
  ];
  for (const re of headingRes) {
    let m;
    while ((m = re.exec(String(html || '')))) {
      let href = m[1].replace(/&amp;/g, '&');
      try { href = new URL(href, base).toString(); } catch (e) { continue; }
      if (seen[href]) continue;
      seen[href] = true;
      out.push({ url: href, title: m[2].replace(/<[^>]+>/g, ' ').trim() });
    }
  }
  const token = String(needle || '').toLowerCase();
  if (token) {
    for (const a of anchors(html, base)) {
      if (seen[a.href]) continue;
      let path = '';
      try { path = new URL(a.href).pathname.toLowerCase(); } catch (e) { continue; }
      if (path.indexOf(token) < 0) continue;
      if (/\/(category|tag|page|search|author)\//i.test(path)) continue;
      seen[a.href] = true;
      out.push({ url: a.href, title: a.text || path });
    }
  }
  return out;
}

function slugToken(title) {
  const clean = String(title || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').trim();
  return clean.split(/\s+/).filter(Boolean)[0] || '';
}

function rankHits(hits, title, year) {
  const tokens = String(title || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').trim().split(/\s+/).filter(Boolean);
  return (hits || []).map(function (hit) {
    const haystack = (hit.title + ' ' + hit.url).toLowerCase();
    // A post slug with a different release year is a different title.
    const declaredYear = (haystack.match(/\b(?:19|20)\d{2}\b/) || [])[0] || '';
    if (year && declaredYear && declaredYear !== String(year)) return { hit: hit, score: -1 };
    const tokenHits = tokens.filter(function (tok) { return tok.length > 2 && haystack.indexOf(tok) >= 0; }).length;
    const score = (tokens.length ? tokenHits / tokens.length : 0) + (year && haystack.indexOf(String(year)) >= 0 ? 0.25 : 0);
    return { hit: hit, score: score };
  }).filter(function (r) { return r.score >= 0.6; })
    .sort(function (a, b) { return b.score - a.score; })
    .slice(0, 2)
    .map(function (r) { return r.hit; });
}

function qualityBlocks(html, base) {
  const blocks = [];
  let label = '';
  let current = [];
  const re = /<(h[1-6])[^>]*>(.*?)<\/h[1-6]>|<a\s[^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    if (m[1]) {
      if (current.length) blocks.push({ label: label, urls: current });
      label = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      current = [];
      continue;
    }
    let href = (m[3] || '').replace(/&amp;/g, '&');
    try { href = new URL(href, base).toString(); } catch (e) { continue; }
    if (!href.startsWith('http') || ARCHIVE_RE.test(href)) continue;
    if (!GATEWAY_RE.test(href) && !DIRECT_RE.test(href)) continue;
    current.push({ url: href, text: m[4].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() });
  }
  if (current.length) blocks.push({ label: label, urls: current });
  return blocks;
}

function aboveFloor(label) {
  const h = util.parseHeight(label);
  return h === 0 || h >= FLOOR;
}

function declaredSeasons(text) {
  const out = [];
  const re = /\bs(\d{1,2})(?!\d)|\bseason\s*(\d{1,2})/gi;
  let m;
  while ((m = re.exec(String(text || '')))) {
    const n = Number(m[1] || m[2]);
    if (n > 0 && out.indexOf(n) < 0) out.push(n);
  }
  return out;
}

function declaredEpisodes(text) {
  const out = [];
  const patterns = [
    /\bs\d{1,2}[\s._-]*e(\d{1,3})/gi,
    /\bep(?:isode)?[\s._-]*(\d{1,3})/gi,
    /\be(\d{1,3})\b/gi,
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(String(text || '')))) {
      const n = Number(m[1]);
      if (n > 0 && out.indexOf(n) < 0) out.push(n);
    }
  }
  return out;
}

function tvBlockFits(label, season, episode) {
  const text = String(label || '');
  if (util.episodeMatches(text, season, episode)) return true;
  const eps = declaredEpisodes(text);
  const seasons = declaredSeasons(text);
  if (eps.length) return eps.indexOf(episode) >= 0 && (!seasons.length || seasons.indexOf(season) >= 0);
  if (seasons.length) {
    if (seasons.indexOf(season) < 0) return false;
    if (seasons.length > 1) return false;
    if (/\bcomplete\b/i.test(text)) return false;
    return true;
  }
  return true;
}

function isNoiseGdflix(url) {
  try {
    const p = new URL(url).pathname;
    return p === '/' || /\/(login|about-us|page|copyright|contact|tg)(\/|$)/i.test(p);
  } catch (e) { return true; }
}

function isFileEntry(url) {
  if (pixeldrainDirect(url)) return true;
  if (/gdflix/i.test(url)) return !isNoiseGdflix(url);
  return DIRECT_RE.test(url);
}

const NOISE_HOST_RE = /^https?:\/\/(filesgram\.xyz|t\.me)(\/|$)/i;
const NOISE_SEGMENT_RE = /\/(copyright-policy|contact-us|contact|about-us|about|tutorials?|privacy-policy|terms-of-service|terms|dmca|disclaimer|login|sign-up|signup|register)(\/|$)/i;
const LANG_NAV_RE = /^\/(en|fr|de|es|it|pt|hi|ar)\/(mirror|tutorials?|contact|about|login|signup|register|home)(\/|$)/i;

function isNoisePath(url) {
  let path = '';
  try { path = new URL(url).pathname.toLowerCase(); } catch (e) { return true; }
  return NOISE_SEGMENT_RE.test(path) || LANG_NAV_RE.test(path);
}

function harvest(html, base) {
  const out = new Map();
  const accept = function (href, tag) {
    if (!href.startsWith('http') || NOISE_HOST_RE.test(href) || isNoisePath(href)) return;
    if (/gdflix/i.test(href) && isNoiseGdflix(href)) return;
    if (!DIRECT_RE.test(href) && !GATEWAY_RE.test(href)) return;
    if (!out.has(href) || (!out.get(href) && tag)) out.set(href, tag || '');
  };
  for (const a of anchors(html, base)) accept(a.href, a.text);
  const raw = String(html || '').match(/https?:\/\/[^\s"'<>\\]+/g) || [];
  for (const u0 of raw) accept(u0.replace(/&amp;/g, '&').replace(/["',;]+$/, ''), '');
  return [...out.entries()].map(function (e) { return { url: e[0], tag: e[1] }; });
}

const EPISODE_TAG_RE = /(?:\b(?:episode|ep|e)\s*0?\d{1,3}\b|s\d{1,2}e\d{1,3})/i;

function episodeTaggedFiles(files, type, season, episode) {
  if (type !== 'tv' || !(season > 0) || !(episode > 0)) return files;
  const tagged = (files || []).filter(function (f) { return EPISODE_TAG_RE.test(f.tag || ''); });
  if (!tagged.length) return files;
  return tagged.filter(function (f) {
    return util.episodeMatches(f.tag, season, episode) || declaredEpisodes(f.tag).indexOf(episode) >= 0;
  });
}

function decodeRedirect(raw) {
  try {
    const d = decodeURIComponent(String(raw).replace(/&amp;/g, '&'));
    return d.indexOf('http') === 0 ? d : null;
  } catch (e) { return null; }
}

function redirectTargetOf(url) {
  const s = String(url || '');
  const marker = s.indexOf('?url=') >= 0 ? '?url=' : (s.indexOf('&url=') >= 0 ? '&url=' : null);
  if (!marker) return null;
  let raw = s.slice(s.indexOf(marker) + marker.length).split('#')[0].trim();
  if (/%3a|%2f/i.test(raw)) raw = decodeRedirect(raw) || '';
  return raw.indexOf('http') === 0 ? raw : null;
}

function googleVideoLink(html, finalUrl) {
  const m = String(html || '').match(GOOGLE_VIDEO_RE);
  if (m) return decodeRedirect(m[1]);
  const idx = String(finalUrl || '').indexOf('dl.php?link=');
  if (idx >= 0) {
    const d = decodeRedirect(String(finalUrl).slice(idx + 'dl.php?link='.length));
    if (d) return d;
  }
  return redirectTargetOf(String(finalUrl || ''));
}

function pixeldrainDirect(url) {
  const m = String(url || '').match(PIXELDRAIN_RE);
  return m ? m[1] + '/api/file/' + m[2] : null;
}

async function unwrapFileRedirect(net, url, referer, deadline) {
  if (!REDIRECTOR_RE.test(url)) return url;
  try {
    const res = await net.request(url, {
      timeoutMs: budgetMs(deadline, 6000) || 1,
      deadline: deadline,
      headers: { Range: 'bytes=0-0', Referer: referer || '', 'User-Agent': http.DEFAULT_UA },
    });
    if (!res) return /drivebot/i.test(url) ? null : url;
    const gv = googleVideoLink('', res.url);
    if (gv) return gv;
    if (/googleusercontent/i.test(res.url || '')) return res.url;
    const ctype = (res.headers && res.headers.get && res.headers.get('content-type')) || '';
    if (/html/i.test(ctype)) {
      const gv2 = googleVideoLink(res.text, res.url);
      if (gv2) return gv2;
    }
    // Unproven redirector links are HTML interstitials, never playable media.
    return null;
  } catch (e) {
    return null;
  }
}

async function gdflixFiles(net, url, referer, deadline) {
  const ms = budgetMs(deadline, 6000);
  if (ms <= 0) return [];
  let res;
  try {
    res = await net.request(url, {
      timeoutMs: ms,
      deadline: deadline,
      headers: { Referer: referer || '', 'User-Agent': http.DEFAULT_UA },
    });
  } catch (e) { return []; }
  if (!res || !res.ok || !res.text) return [];
  const gv = googleVideoLink(res.text, res.url);
  let mirrors;
  if (gv) mirrors = [gv];
  else if (/googleusercontent/i.test(res.url || '')) mirrors = [res.url];
  else {
    mirrors = [];
    for (const a of anchors(res.text, res.url)) {
      let href = a.href;
      if (!href.startsWith('http') || ARCHIVE_RE.test(href) || isNoisePath(href)) continue;
      if (/t\.me|\/tg\//i.test(href)) continue;
      if (!MIRROR_RE.test(href) && !VIDEO_EXT_RE.test(href)) continue;
      const pd = pixeldrainDirect(href);
      if (pd) href = pd;
      if (mirrors.indexOf(href) < 0) mirrors.push(href);
    }
  }
  const out = [];
  for (const u of mirrors.slice(0, 15)) {
    if (Date.now() > deadline) break;
    const unwrapped = (await unwrapFileRedirect(net, u, referer, deadline)) || u;
    if (out.indexOf(unwrapped) < 0) out.push(unwrapped);
  }
  return out;
}

async function expandEntries(net, entries, postUrl, deadline, keepItem) {
  const files = new Map();
  const seenFrontier = new Set();
  let frontier = (entries || []).slice(0, 15).map(function (e) {
    return typeof e === 'string' ? { url: e, tag: '' } : { url: e.url, tag: e.text || '' };
  });
  for (let hop = 0; hop < 3; hop++) {
    const gateways = [];
    for (const item of frontier) {
      if (seenFrontier.has(item.url) || isNoisePath(item.url)) continue;
      seenFrontier.add(item.url);
      if (isFileEntry(item.url)) {
        if (!files.has(item.url) || (!files.get(item.url) && item.tag)) files.set(item.url, item.tag || '');
      } else gateways.push(item);
    }
    if (!gateways.length || Date.now() > deadline) break;
    const pages = await http.parallelMap(gateways, 4, async function (g) {
      const ms = budgetMs(deadline, 8000);
      if (ms <= 0) return '';
      try {
        return await net.getText(g.url, { timeoutMs: ms, deadline: deadline, headers: { Referer: postUrl, 'User-Agent': http.DEFAULT_UA } });
      } catch (e) { return ''; }
    });
    const next = [];
    gateways.forEach(function (g, i) {
      if (!pages[i]) return;
      for (const f of harvest(pages[i], g.url)) {
        const item = { url: f.url, tag: g.tag || f.tag || '' };
        if (keepItem && !keepItem(item)) continue;
        next.push(item);
      }
    });
    frontier = next;
    if (!frontier.length) break;
  }
  return [...files.entries()].map(function (e) { return { url: e[0], tag: e[1] }; });
}

function pickFinal(finals) {
  const usable = (finals || []).filter(function (u) { return u && !REDIRECTOR_RE.test(u); });
  if (!usable.length) return '';
  const google = usable.find(function (u) { return /googleusercontent/i.test(u); });
  if (google) return google;
  const pixeldrain = usable.find(function (u) { return /pixeldrain/i.test(u) && /\/api\/file\//i.test(u); });
  if (pixeldrain) return pixeldrain;
  return usable[0];
}

async function finalsFor(net, fileUrl, postUrl, deadline) {
  const pd = pixeldrainDirect(fileUrl);
  if (pd) return [pd];
  if (/gdflix/i.test(fileUrl)) {
    if (isNoiseGdflix(fileUrl)) return [];
    return gdflixFiles(net, fileUrl, postUrl, deadline);
  }
  if (VIDEO_EXT_RE.test(fileUrl) || DIRECT_RE.test(fileUrl) || /googleusercontent/i.test(fileUrl)) {
    const u = await unwrapFileRedirect(net, fileUrl, postUrl, deadline);
    return u ? [u] : [];
  }
  return [fileUrl];
}

// First playable final wins; redirector unwraps are slow, so stop early.
const PROBE_RESERVE_MS = 1800;
async function firstFinal(net, files, postUrl, deadline, referer) {
  const ordered = files.slice().sort(function (a, b) {
    const rank = function (u) {
      if (pixeldrainDirect(u)) return 0;
      if (/googleusercontent/i.test(u)) return 1;
      if (/workers\.dev/i.test(u) && VIDEO_EXT_RE.test(u)) return 2;
      if (/gdflix/i.test(u)) return 3;
      if (REDIRECTOR_RE.test(u)) return 4;
      return 5;
    };
    return rank(a) - rank(b);
  });
  for (const f of ordered.slice(0, 6)) {
    // Keep enough budget for the media probe; an unprobed pick may be a landing page.
    if (deadline - Date.now() <= PROBE_RESERVE_MS) break;
    const finals = await finalsFor(net, f, postUrl, deadline - PROBE_RESERVE_MS);
    const picked = pickFinal(finals);
    if (!picked) continue;
    // Some download workers redirect to HTML landing pages; keep looking for real media.
    const probe = await streamProbe.probeMedia(
      net,
      picked,
      { Referer: referer || postUrl, 'User-Agent': http.DEFAULT_UA },
      { timeoutMs: 2500, deadline: deadline }
    );
    if (probe.state === false || probe.status >= 400) continue;
    return picked;
  }
  return '';
}

module.exports = {
  id: 'bollyflix',
  name: 'BollyFlix',
  speed: 'slow',
  supports: { movie: true, tv: true },
  raceTimeoutMs: 10000,
  toggle: {
    key: 'sourceBollyflix',
    label: 'BollyFlix',
    description: 'Bollywood and dubbed releases via GDFlix mirrors, direct files.',
  },

  async resolve(ctx) {
    const net = ctx.http || http;
    const meta = await tmdb.awaitMeta(ctx);
    const title = meta && meta.title ? meta.title : '';
    const year = meta && meta.year ? String(meta.year) : '';
    const type = ctx.type === 'tv' || ctx.type === 'series' ? 'tv' : 'movie';
    const season = Number(ctx.season) || 0;
    const episode = Number(ctx.episode) || 0;
    if (!title) {
      ctx.log('bollyflix: missing title, skipping');
      return [];
    }
    if (type === 'tv' && (season <= 0 || episode <= 0)) return [];
    const deadline = ctx.deadline || (Date.now() + (Number(ctx.timeoutMs) || 10000));

    let base = '';
    let hits = [];
    for (const cand of BASES) {
      const ms = budgetMs(deadline, 6000);
      if (ms <= 0) break;
      let html = '';
      try {
        html = await net.getText(cand + '/search/' + encodeURIComponent(title) + '/page/1/', {
          timeoutMs: ms,
          deadline: deadline,
          headers: { Referer: cand + '/', 'User-Agent': http.DEFAULT_UA },
        });
      } catch (e) { html = ''; }
      hits = titleHits(html, cand + '/', slugToken(title));
      if (hits.length) { base = cand; break; }
    }
    if (!base || !hits.length) return [];
    const ranked = rankHits(hits, title, year);
    if (!ranked.length) return [];

    const out = [];
    for (const post of ranked) {
      if (Date.now() > deadline) break;
      const postMs = budgetMs(deadline, 8000);
      if (postMs <= 0) break;
      let postHtml = '';
      try {
        postHtml = await net.getText(post.url, {
          timeoutMs: postMs,
          deadline: deadline,
          headers: { Referer: base + '/', 'User-Agent': http.DEFAULT_UA },
        });
      } catch (e) { postHtml = ''; }
      if (!postHtml) continue;
      const blocks = qualityBlocks(postHtml, post.url)
        .filter(function (b) { return b.urls.length && aboveFloor(b.label); })
        .filter(function (b) { return type !== 'tv' || tvBlockFits(b.label, season, episode); })
        .sort(function (a, b) { return util.parseHeight(b.label) - util.parseHeight(a.label); })
        .slice(0, 3);
      if (!blocks.length) continue;
      const keepEpisode = type === 'tv' ? function (item) {
        if (!EPISODE_TAG_RE.test(item.tag || '')) return true;
        return util.episodeMatches(item.tag, season, episode) || declaredEpisodes(item.tag).indexOf(episode) >= 0;
      } : null;
      const results = await http.parallelMap(blocks, 3, async function (block) {
        if (Date.now() > deadline) return null;
        // Leave room for final unwrapping and the media probe.
        const expandDeadline = Math.max(Date.now(), deadline - 3500);
        const expanded = await expandEntries(net, block.urls, post.url, expandDeadline, keepEpisode);
        const files = episodeTaggedFiles(expanded, type, season, episode);
        const picked = await firstFinal(net, files.map(function (f) { return f.url; }), post.url, deadline, base + '/');
        return picked ? { block: block, url: picked } : null;
      });
      for (const r of results) {
        if (!r || !r.url) continue;
        const h = util.parseHeight(r.block.label);
        out.push({
          provider: module.exports.name,
          url: r.url,
          type: /\.m3u8(?:[?#]|$)/i.test(r.url) ? 'hls' : (/\.mpd(?:[?#]|$)/i.test(r.url) ? 'dash' : 'mp4'),
          quality: util.qualityLabel(h),
          height: h,
          language: util.languageNames(r.block.label).join(', '),
          size: util.normalizeSizeToken(r.block.label),
          title: (module.exports.name + ' ' + util.qualityLabel(h)).trim(),
          headers: { Referer: base + '/', 'User-Agent': http.DEFAULT_UA },
        });
      }
      if (out.length) break;
    }
    return out;
  },

  _test: {
    titleHits: titleHits,
    rankHits: rankHits,
    slugToken: slugToken,
    episodeTaggedFiles: episodeTaggedFiles,
    harvest: harvest,
    qualityBlocks: qualityBlocks,
    aboveFloor: aboveFloor,
    tvBlockFits: tvBlockFits,
    googleVideoLink: googleVideoLink,
    redirectTargetOf: redirectTargetOf,
    pixeldrainDirect: pixeldrainDirect,
    isNoiseGdflix: isNoiseGdflix,
    isFileEntry: isFileEntry,
    pickFinal: pickFinal,
    firstFinal: firstFinal,
  },
};
