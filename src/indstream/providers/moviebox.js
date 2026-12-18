'use strict';

const crypto = require('crypto');
const http = require('../http');
const util = require('../util');
const tmdb = require('../tmdb');

const HOST = 'h5-api.aoneroom.com';
const BASE = 'https://' + HOST;
const H5 = 'https://h5.aoneroom.com';
const REFERER = 'https://movieboxonline.net/';
const TOKEN_TTL_MS = 30 * 60 * 1000;

const MOBILE_HOSTS = [
  'https://api6.aoneroom.com',
  'https://api5.aoneroom.com',
  'https://api4.aoneroom.com',
  'https://api4sg.aoneroom.com',
  'https://api3.aoneroom.com',
  'https://apig.inmoviebox.com',
  'https://apii.inmoviebox.com',
  'https://api7.aoneroom.com',
  'https://api.inmoviebox.com',
];
const MOBILE_UA =
  'com.community.oneroom/50020042 (Linux; U; Android 14; en_IN; 22101316G; ' +
  'Build/UD1A.230803.041; Cronet/145.0.7582.0)';
const MOBILE_REFERER = 'https://movie-box.co/';
const MOBILE_SIGN_KEY = 'NzZpUmwwN3MweFNOOWpxbUVXQXQ3OUVCSlp1bElRSXNWNjRGWnIyTw==';
const MOBILE_KEY = Buffer.from(Buffer.from(MOBILE_SIGN_KEY, 'base64').toString('utf8'), 'base64');
const MOBILE_CLIENT_INFO = JSON.stringify({
  package_name: 'com.community.oneroom',
  version_name: '3.0.03.0529.03',
  version_code: 50020042,
  os: 'android',
  os_version: '14',
  device_id: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
  install_store: 'official',
  gaid: '1b2212c1-dadf-43c3-a0c8-bd6ce48ae22d',
  brand: 'xiaomi',
  model: '22101316G',
  system_language: 'en',
  net: 'NETWORK_WIFI',
  region: 'IN',
  timezone: 'Asia/Calcutta',
  sp_code: '',
});
const MOBILE_TOKEN_TTL_MS = 6 * 60 * 60 * 1000;

let tokenCache = '';
let tokenAt = 0;
let bearerInFlight = null;
let lastPlayAt = 0;
let playChain = Promise.resolve();
const MIN_STREAM_BYTES = 10 * 1024 * 1024;
let mobileToken = '';
let mobileTokenAt = 0;
let mobileBearerInFlight = null;
let mobileHost = '';

const SEASON_RE = /\s+S(\d+)(?:\s*[-–—]\s*S?(\d+))?\s*$/i;
const SEASON_SUFFIX_RE = /\s+S\d+(?:\s*[-–—]\s*S?\d+)?\s*$/i;
const BRACKETS_RE = /[\[(]([^\])]+)[\])]/gi;
const BRACKET_REMOVE_RE = /\s*[\(\[][^)\]]*[\)\]]/g;
const DASH_LANGUAGE_RE = /\s*[-–—]\s*([A-Za-z][A-Za-z\s]{1,24})$/;
const FLOOR = 720;
const CAPTION_LIMIT = 24;
// Upstream rejects stream endpoints outside its allowed region; forward a
// region-accepted source IP (override with MOVIEBOX_XFF_IP).
const REGION_FORWARD_IP = process.env.MOVIEBOX_XFF_IP || '1.1.1.1';
const REGION_HEADERS = {
  'X-Forwarded-For': REGION_FORWARD_IP,
  'X-Real-IP': REGION_FORWARD_IP,
};

module.exports = {
  id: 'moviebox',
  name: 'MovieBox',
  speed: 'normal',
  supports: { movie: true, tv: true },
  raceTimeoutMs: 5000,
  toggle: {
    key: 'sourceMoviebox',
    label: 'MovieBox',
    description: 'Title-keyed catalogue with download and playback renditions.',
  },

  async resolve(ctx) {
    const bearerPromise = fetchBearer(false, ctx);
    const meta = await tmdb.awaitMeta(ctx);
    const title = meta && meta.title ? meta.title : '';
    const type = ctx.type === 'tv' || ctx.type === 'series' ? 'tv' : 'movie';
    if (!title) {
      ctx.log('moviebox: missing title, skipping');
      return [];
    }

    const deadline = ctx.deadline || (Date.now() + ctx.timeoutMs);

    const seasonKey = Number(ctx.season) > 0 ? Number(ctx.season) : 1;
    const episodeKey = Number(ctx.episode) > 0 ? Number(ctx.episode) : 1;
    const subjectType = type === 'movie' ? 1 : 2;
    const originalTitle = meta && meta.originalTitle ? String(meta.originalTitle).trim() : '';
    const titles = title.toLowerCase() === originalTitle.toLowerCase() ? [title] : [title, originalTitle].filter(Boolean);

    const webSearch = (async function () {
      const token = await bearerPromise;
      if (!token) return { headers: null, items: null };
      let headers = headersFor(token);
      let found = await searchItems(headers, title, subjectType, ctx);
      if ((!found || !found.length) && Date.now() < deadline - 2000) {
        const fresh = await fetchBearer(true, ctx);
        if (fresh) {
          headers = headersFor(fresh);
          found = await searchItems(headers, title, subjectType, ctx);
        }
      }
      return { headers: headers, items: found };
    })();
    let webResult;
    try {
      webResult = await webSearch;
    } catch (e) {
      webResult = { headers: null, items: null };
    }
    const baseHeaders = webResult.headers;
    let items = webResult.items;
    let mobileItems = [];
    let subjects = combinedSubjects(items, mobileItems, titles, type);
    // The mobile catalogue is a fallback only; it must not hold up web matches.
    if (!subjects.length && Date.now() < deadline - 1500) {
      try {
        mobileItems = await searchMobile(ctx, title);
      } catch (e) {
        mobileItems = [];
      }
      if (!Array.isArray(mobileItems)) mobileItems = [];
      if (mobileItems.length) subjects = combinedSubjects(items, mobileItems, titles, type);
    }
    if ((!items || !items.length) && !mobileItems.length) return [];
    if (!subjects.length && Date.now() < deadline - 2500) {
      const altTitles = [];
      if (originalTitle && titles.length > 1) altTitles.push(originalTitle);
      const simple = String(title || '').replace(/^(?:the|a|an)\s+/i, '').trim();
      if (simple && simple.toLowerCase() !== String(title || '').toLowerCase() &&
          altTitles.every(function (value) { return value.toLowerCase() !== simple.toLowerCase(); })) {
        altTitles.push(simple);
      }
      if (altTitles.length) {
        const altWeb = await Promise.allSettled(altTitles.map(function (altTitle) {
          return baseHeaders ? searchItems(baseHeaders, altTitle, subjectType, ctx) : Promise.resolve(null);
        }));
        altWeb.forEach(function (hit) {
          if (hit.status === 'fulfilled' && Array.isArray(hit.value) && hit.value.length) {
            items = (items || []).concat(hit.value);
          }
        });
        subjects = combinedSubjects(items, mobileItems, titles.concat(altTitles), type);
        if (!subjects.length && Date.now() < deadline - 1500) {
          const altMobile = await Promise.allSettled(altTitles.map(function (altTitle) {
            return searchMobile(ctx, altTitle);
          }));
          altMobile.forEach(function (hit) {
            if (hit.status === 'fulfilled' && Array.isArray(hit.value) && hit.value.length) {
              mobileItems = mobileItems.concat(hit.value);
            }
          });
          if (mobileItems.length) subjects = combinedSubjects(items, mobileItems, titles.concat(altTitles), type);
        }
      }
    }
    if (!subjects.length) {
      ctx.log('moviebox: no title match');
      return [];
    }

    const out = [];
    const seen = {};
    const eligible = subjects
      .map(function (ref) { return { ref: ref, rank: subjectRank(ref, type, seasonKey) }; })
      .filter(function (entry) { return entry.rank < 10000; })
      .sort(function (a, b) { return a.rank - b.rank; })
      .slice(0, 4)
      .map(function (entry) { return entry.ref; });
    const jobs = await Promise.allSettled(eligible.map(function (ref) {
      if (Date.now() > deadline) return Promise.resolve([]);
      return subjectStreams(ref, baseHeaders, type, seasonKey, episodeKey, ctx);
    }));
    const mergeStreams = function (streams) {
      (streams || []).forEach(function (s) {
        const key = streamKey(s);
        const prev = seen[key];
        if (prev) {
          if (!prev.language && s.language) prev.language = s.language;
          if (!prev.size && s.size) prev.size = s.size;
          if (!prev.subtitles && s.subtitles) prev.subtitles = s.subtitles;
          return;
        }
        seen[key] = s;
        out.push(s);
      });
    };
    for (let i = 0; i < jobs.length; i += 1) {
      if (Date.now() > deadline) break;
      const job = jobs[i];
      if (job.status !== 'fulfilled' || !job.value) continue;
      mergeStreams(job.value);
    }
    // The web ladder can top out below the floor while the mobile detail still has usable rungs.
    if (!out.length && type === 'movie' && Date.now() < deadline - 1500) {
      for (let i = 0; i < eligible.length && i < 2; i += 1) {
        if (Date.now() >= deadline - 800) break;
        let extra = [];
        try {
          extra = await mobileSubjectStreams(eligible[i], ctx);
        } catch (e) {
          extra = [];
        }
        mergeStreams(extra);
        if (out.length) break;
      }
    }
    return out;
  },
};

async function searchItems(baseHeaders, title, subjectType, ctx) {
  const net = ctx.http || http;
  const json = await net.postJson(BASE + '/wefeed-h5api-bff/subject/search', {
    keyword: title,
    page: 1,
    perPage: 24,
    subjectType: subjectType,
  }, {
    timeoutMs: Math.min(ctx.timeoutMs, 15000),
    deadline: ctx.deadline,
    signal: ctx.signal,
    headers: baseHeaders,
  });
  if (!json) return null;
  const data = unwrapData(json);
  return Array.isArray(data.items) ? data.items : null;
}

function headersFor(token) {
  return Object.assign({
    'X-Client-Info': '{"timezone":"Africa/Nairobi"}',
    'Accept-Language': 'en-US,en;q=0.5',
    Accept: 'application/json',
    Referer: BASE,
    Host: HOST,
    Connection: 'keep-alive',
    Authorization: 'Bearer ' + token,
    'User-Agent': http.DEFAULT_UA,
  }, REGION_HEADERS);
}

async function fetchBearer(forceRefresh, ctx) {
  if (!forceRefresh && tokenCache && Date.now() - tokenAt < TOKEN_TTL_MS) return tokenCache;
  if (!forceRefresh && bearerInFlight) return bearerInFlight;
  const net = (ctx && ctx.http) || http;
  let pending = null;
  pending = (async function () {
    const res = await net.request(BASE + '/wefeed-h5api-bff/app/get-latest-app-pkgs?app_name=moviebox', {
      timeoutMs: 8000,
      deadline: ctx && ctx.deadline,
      signal: ctx && ctx.signal,
      headers: Object.assign({}, REGION_HEADERS),
    });
    const xUser = res.headers && res.headers.get ? res.headers.get('x-user') : '';
    if (!xUser) return null;
    let token = '';
    try {
      token = JSON.parse(xUser).token || '';
    } catch (error) {
      token = '';
    }
    if (!token) return null;
    tokenCache = token;
    tokenAt = Date.now();
    return token;
  })().then(function (value) {
    if (bearerInFlight === pending) bearerInFlight = null;
    return value;
  }, function () {
    if (bearerInFlight === pending) bearerInFlight = null;
    return null;
  });
  bearerInFlight = pending;
  return bearerInFlight;
}

function unwrapData(json) {
  if (!json || typeof json !== 'object') return {};
  const d = json.data && typeof json.data === 'object' ? json.data : json;
  return d.data && typeof d.data === 'object' ? d.data : d;
}

function headerValue(headers, name) {
  if (!headers) return '';
  if (typeof headers.get === 'function') return headers.get(name) || '';
  return headers[name] || headers[String(name).toLowerCase()] || '';
}

function mobileCanonicalUrl(url) {
  const parsed = new URL(url);
  const path = parsed.pathname || '/';
  const query = parsed.search ? parsed.search.slice(1) : '';
  if (!query) return path;
  const pairs = query.split('&').filter(Boolean).map(function (part) {
    const at = part.indexOf('=');
    return at < 0 ? [part, ''] : [part.slice(0, at), part.slice(at + 1)];
  });
  pairs.sort(function (a, b) {
    if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
    if (a[1] === b[1]) return 0;
    return a[1] < b[1] ? -1 : 1;
  });
  return path + '?' + pairs.map(function (pair) { return pair[0] + '=' + pair[1]; }).join('&');
}

// The mobile signature covers the body length and hash as well as the path.
function mobileSignature(method, url, ts, body) {
  const bytes = body ? Buffer.from(String(body), 'utf8') : null;
  const canonical = [
    method,
    'application/json',
    'application/json; charset=utf-8',
    bytes ? String(bytes.length) : '',
    String(ts),
    bytes ? crypto.createHash('md5').update(bytes.slice(0, 102400)).digest('hex') : '',
    mobileCanonicalUrl(url),
  ].join('\n');
  const mac = crypto.createHmac('md5', MOBILE_KEY).update(canonical, 'utf8').digest('base64');
  return ts + '|2|' + mac;
}

function mobileHeaders(url, method, ts, token, body) {
  const headers = Object.assign({
    'User-Agent': MOBILE_UA,
    Accept: 'application/json',
    'Content-Type': 'application/json; charset=utf-8',
    'x-client-token': ts + ',' + crypto.createHash('md5').update(String(ts).split('').reverse().join('')).digest('hex'),
    'x-tr-signature': mobileSignature(method, url, ts, body),
    'x-client-info': MOBILE_CLIENT_INFO,
    'x-client-status': '0',
  }, REGION_HEADERS);
  if (token) headers.Authorization = 'Bearer ' + token;
  return headers;
}

function rememberMobileToken(headers) {
  const rawUser = headerValue(headers, 'x-user');
  if (!rawUser) return;
  try {
    const parsed = JSON.parse(rawUser);
    if (parsed && parsed.token) {
      mobileToken = parsed.token;
      mobileTokenAt = Date.now();
    }
  } catch (error) {
    /* ignore malformed header */
  }
}

async function mobileRequest(ctx, path, options) {
  const opts = options || {};
  const method = opts.method === 'POST' ? 'POST' : 'GET';
  const body = opts.body ? JSON.stringify(opts.body) : '';
  const net = ctx.http || http;
  const canH2 = method === 'POST' && typeof net.requestH2 === 'function';
  let token = '';
  if (!opts.bootstrap) {
    token = await fetchMobileBearer(ctx);
    if (!token) return null;
  }
  const hosts = mobileHost ? [mobileHost] : [];
  MOBILE_HOSTS.forEach(function (host) {
    if (host !== mobileHost) hosts.push(host);
  });
  let retried = false;
  for (let i = 0; i < hosts.length; i += 1) {
    if (ctx.deadline && Date.now() >= ctx.deadline) return null;
    const url = hosts[i] + path;
    const requestOpts = {
      method: method,
      body: body || undefined,
      timeoutMs: Math.min(Number(ctx.timeoutMs) || 8000, 8000),
      deadline: ctx.deadline,
      signal: ctx.signal,
      headers: mobileHeaders(url, method, Date.now(), token, body),
    };
    let res = await net.request(url, requestOpts);
    // The signed mobile POST is rejected over HTTP/2 (407 signature invalid);
    // HTTP/1.1 works, so use it first and only fall back to HTTP/2 on failure.
    if (canH2 && (!res || !res.ok)) {
      const alt = await net.requestH2(url, requestOpts);
      if (alt && alt.ok) res = alt;
    }
    if (!res || !res.status) continue;
    const tokenBefore = mobileTokenAt;
    rememberMobileToken(res.headers);
    if (opts.bootstrap && mobileTokenAt === tokenBefore) continue;
    if ((res.status === 401 || res.status === 403 || res.status === 407 || res.status === 441) && !opts.bootstrap && !retried) {
      retried = true;
      mobileToken = '';
      mobileTokenAt = 0;
      token = await fetchMobileBearer(ctx);
      if (!token) return null;
      i -= 1;
      continue;
    }
    if (!res.ok || !res.text) {
      // A missing title is authoritative for this host; other hosts share the catalogue.
      if (res.status === 406) return null;
      if (res.status >= 500 || res.status === 429 || res.status === 403 || res.status === 441) continue;
      return null;
    }
    let json = null;
    try {
      json = JSON.parse(res.text);
    } catch (error) {
      return null;
    }
    mobileHost = hosts[i];
    return json;
  }
  return null;
}

async function fetchMobileBearer(ctx) {
  if (mobileToken && Date.now() - mobileTokenAt < MOBILE_TOKEN_TTL_MS) return mobileToken;
  if (mobileBearerInFlight) return mobileBearerInFlight;
  let pending = null;
  pending = (async function () {
    await mobileRequest(ctx, '/wefeed-mobile-bff/tab-operating?page=1&tabId=0&version=', { bootstrap: true });
    return mobileToken || null;
  })().then(function (value) {
    if (mobileBearerInFlight === pending) mobileBearerInFlight = null;
    return value;
  }, function () {
    if (mobileBearerInFlight === pending) mobileBearerInFlight = null;
    return null;
  });
  mobileBearerInFlight = pending;
  return mobileBearerInFlight;
}

async function searchMobile(ctx, keyword) {
  const json = await mobileRequest(ctx, '/wefeed-mobile-bff/subject-api/search/v2', {
    method: 'POST',
    body: { page: 1, perPage: 20, keyword: keyword },
  });
  const data = unwrapData(json);
  const out = [];
  if (Array.isArray(data.items)) {
    data.items.forEach(function (item) { out.push(item); });
  }
  if (Array.isArray(data.results)) {
    data.results.forEach(function (result) {
      if (result && Array.isArray(result.subjects)) {
        result.subjects.forEach(function (item) { out.push(item); });
      }
    });
  }
  return out;
}

async function mobileDetail(ctx, subjectId) {
  const json = await mobileRequest(ctx, '/wefeed-mobile-bff/subject-api/get?subjectId=' + encodeURIComponent(subjectId), { method: 'GET' });
  return unwrapData(json);
}

function mobileLanguage(detail, subjectId) {
  const dubs = detail && Array.isArray(detail.dubs) ? detail.dubs : [];
  for (let i = 0; i < dubs.length; i += 1) {
    const dub = dubs[i];
    if (!dub || String(dub.subjectId || '') !== String(subjectId)) continue;
    if (dub.original) return util.languageNames(detail.language).join(', ');
    const named = util.languageNames(dub.lanName);
    if (named.length) return named.join(', ');
    const coded = util.languageNames(dub.lanCode);
    if (coded.length) return coded.join(', ');
    return '';
  }
  return '';
}

function mobileStreamsFromDetail(detail, ref) {
  const out = [];
  const seen = {};
  const language = mobileLanguage(detail, ref.id) || ref.language || '';
  const subtitles = subtitlesOf(detail && detail.subtitles);
  const detectors = detail && Array.isArray(detail.resourceDetectors) ? detail.resourceDetectors : [];
  detectors.forEach(function (detector) {
    const rungs = detector && Array.isArray(detector.resolutionList) ? detector.resolutionList : [];
    rungs.forEach(function (rung) {
      if (!rung || Number(rung.requireMemberType)) return;
      const url = String(rung.resourceLink || '');
      if (!url || isNoticeUrl(url)) return;
      const height = streamHeight(rung);
      if (!height || util.isKnownBelowFloor(height, FLOOR)) return;
      const declaredBytes = util.parseSizeBytes(rung.size);
      if (declaredBytes > 0 && declaredBytes < MIN_STREAM_BYTES) return;
      const key = height + '|' + url.split('?')[0];
      if (seen[key]) return;
      seen[key] = true;
      const stream = {
        provider: module.exports.name,
        url: url,
        type: /\.m3u8(?:$|[?#])/i.test(url) ? 'hls' : /\.mpd(?:$|[?#])/i.test(url) ? 'dash' : 'mp4',
        quality: util.qualityLabel(height),
        height: height,
        language: language,
        size: sizeLabel(rung.size),
        title: '',
        headers: { Referer: MOBILE_REFERER, 'User-Agent': MOBILE_UA },
      };
      if (subtitles.length) stream.subtitles = subtitles;
      out.push(stream);
    });
  });
  return out;
}

function seasonRangeOf(rawTitle) {
  const match = String(rawTitle).match(SEASON_RE);
  if (!match) return { start: 0, end: 0 };
  const start = Number(match[1]) || 0;
  const end = Number(match[2] || match[1]) || start;
  return { start: start, end: Math.max(start, end) };
}

function seasonEndOf(rawTitle) {
  return seasonRangeOf(rawTitle).end;
}

function normTitle(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function normTitleLoose(value) {
  return normTitle(String(value || '').replace(/^(?:the|a|an)\s+/i, ''));
}

function declaredAudio(item, rawTitle) {
  const names = [];
  const push = function (value) {
    util.languageNames(value).forEach(function (name) {
      if (names.indexOf(name) < 0) names.push(name);
    });
  };
  push(item && item.corner);

  const text = String(rawTitle || '');
  BRACKETS_RE.lastIndex = 0;
  let match;
  while ((match = BRACKETS_RE.exec(text))) push(match[1]);

  const dash = text.replace(BRACKET_REMOVE_RE, ' ').match(DASH_LANGUAGE_RE);
  if (dash) {
    const tail = dash[1].replace(/\b(?:dubbed|dub|audio)\b/gi, ' ').trim();
    if (tail && util.languageNames(tail).length === 1) push(tail);
  }

  const dubs = item && item.dubs;
  if (Array.isArray(dubs)) {
    dubs.forEach(function (dub) {
      if (!dub) return;
      if (typeof dub === 'string') push(dub);
      else push([dub.lanName, dub.language, dub.name, dub.lan].filter(Boolean).join(' '));
    });
  }
  return names.join(', ');
}

function subjectRank(ref, type, seasonKey) {
  if (type !== 'tv') return 0;
  if (!ref.seasonStart) return 500;
  if (ref.seasonStart === seasonKey && ref.seasonEnd === seasonKey) return 0;
  if (seasonKey >= ref.seasonStart && seasonKey <= ref.seasonEnd) {
    return 100 + (ref.seasonEnd - ref.seasonStart);
  }
  return 10000;
}

function cleanTitle(rawTitle) {
  const text = String(rawTitle || '').replace(/[\[(]([^\])]+)[\])]/g, function (full, inner) {
    const value = String(inner).trim();
    if (/^(?:19|20)\d{2}$/.test(value)) return ' ';
    if (/^(?:4k|uhd|1080p?|720p?|2160p?)$/i.test(value)) return ' ';
    if (/\bfull\s*movie\b/i.test(value)) return ' ';
    if (/\b(?:cam|hdrip|web[- ]?dl|webrip|bluray|blu[- ]?ray|dvdrip|hdcam)\b/i.test(value)) return ' ';
    if (/\bdual\s*(?:audio|dubbed?)\b/i.test(value)) return ' ';
    if (util.languageNames(value).length) return ' ';
    return full;
  });
  return text.replace(SEASON_SUFFIX_RE, '').replace(/\s+/g, ' ').trim();
}

function matchSubjects(items, titles, type) {
  const wanted = (Array.isArray(titles) ? titles : [titles])
    .map(normTitle)
    .filter(Boolean);
  const wantedLoose = (Array.isArray(titles) ? titles : [titles])
    .map(normTitleLoose)
    .filter(Boolean);
  if (!wanted.length) return [];
  const wantedType = type === 'tv' || type === 'series' ? 2 : type === 'movie' ? 1 : 0;
  const out = [];
  (Array.isArray(items) ? items : []).forEach(function (item) {
    if (!item || typeof item !== 'object') return;
    const itemType = Number(item.subjectType) || 0;
    if (wantedType && itemType && itemType !== wantedType) return;
    const id = String(item.subjectId || '');
    if (!id) return;
    const rawTitle = String(item.title || '');
    const norm = normTitle(cleanTitle(rawTitle));
    const loose = normTitleLoose(cleanTitle(rawTitle));
    if (wanted.indexOf(norm) < 0 && wantedLoose.indexOf(loose) < 0) return;
    const season = seasonRangeOf(rawTitle);
    out.push({
      id: id,
      seasonStart: season.start,
      seasonEnd: season.end,
      language: declaredAudio(item, rawTitle),
      detailPath: String(item.detailPath || ''),
    });
  });
  return out;
}

function combinedSubjects(webItems, mobileItems, titles, type) {
  const merged = [];
  const byId = {};
  function add(ref, web) {
    const prev = byId[ref.id];
    if (!prev) {
      byId[ref.id] = { ref: ref, web: web, mobile: !web };
      merged.push(byId[ref.id]);
      return;
    }
    prev.web = prev.web || web;
    prev.mobile = prev.mobile || !web;
    if (!prev.ref.detailPath && ref.detailPath) prev.ref.detailPath = ref.detailPath;
    if (!prev.ref.language && ref.language) prev.ref.language = ref.language;
    if (!prev.ref.seasonStart && ref.seasonStart) {
      prev.ref.seasonStart = ref.seasonStart;
      prev.ref.seasonEnd = ref.seasonEnd;
    } else if (ref.seasonStart) {
      prev.ref.seasonStart = Math.min(prev.ref.seasonStart, ref.seasonStart);
      prev.ref.seasonEnd = Math.max(prev.ref.seasonEnd || prev.ref.seasonStart, ref.seasonEnd || ref.seasonStart);
    }
  }
  matchSubjects(webItems, titles, type).forEach(function (ref) { add(ref, true); });
  matchSubjects(mobileItems, titles, type).forEach(function (ref) { add(ref, false); });
  return merged.map(function (entry) {
    return Object.assign({}, entry.ref, { web: entry.web, mobile: entry.mobile });
  });
}

function streamHeight(entry) {
  const raw = entry && (entry.resolutions != null ? entry.resolutions : entry.resolution);
  const text = String(raw == null ? '' : raw).trim();
  if (!text) return 0;
  const dims = text.match(/(\d{3,4})\s*[x*\u00d7]\s*(\d{3,4})/i);
  if (dims) return util.resolutionHeight(dims[1], dims[2]);
  return parseInt(text, 10) || util.parseHeight(text);
}

function sizeLabel(value) {
  if (value == null || value === '') return '';
  const text = String(value).trim();
  if (!/^\d+(?:\.\d+)?$/.test(text)) return util.normalizeSizeToken(text);
  const bytes = Number(text);
  if (!bytes || bytes < 1024) return '';
  if (bytes >= 1024 * 1024 * 1024) {
    return (bytes / (1024 * 1024 * 1024)).toFixed(2).replace(/\.?0+$/, '') + ' GB';
  }
  return Math.round(bytes / (1024 * 1024)) + ' MB';
}

function subtitlesOf(list) {
  const out = [];
  const seen = {};
  (Array.isArray(list) ? list : []).forEach(function (item) {
    if (!item || typeof item.url !== 'string' || item.url.indexOf('http') !== 0) return;
    const label = String((item.lanName || item.language || item.lan || '')).trim();
    const lang = util.languageNames(label)[0] || label;
    if (!lang || seen[lang]) return;
    seen[lang] = true;
    out.push({ url: item.url, lang: lang, label: label || lang });
  });
  return out.slice(0, CAPTION_LIMIT);
}

function streamKey(stream) {
  return String((stream && stream.url) || '').split('#')[0].split('?')[0];
}

async function webSubjectStreams(ref, baseHeaders, type, seasonKey, episodeKey, ctx) {
  const net = ctx.http || http;
  let detailPath = ref.detailPath;
  if (!detailPath) {
    const json = await net.getJson(H5 + '/wefeed-h5-bff/web/post/list/subject?id=' + encodeURIComponent(ref.id), {
      timeoutMs: 8000,
      deadline: ctx.deadline,
      signal: ctx.signal,
      headers: baseHeaders,
    });
    const data = unwrapData(json);
    const items = Array.isArray(data.items) ? data.items : [];
    detailPath = items.length && items[0].subject ? String(items[0].subject.detailPath || '') : '';
  }
  if (!detailPath) return [];

  const reqHeaders = Object.assign({}, baseHeaders, {
    Referer: 'https://fmoviesunblocked.net/spa/videoPlayPage/movies/' + detailPath + '?id=' + ref.id + '&type=/movie/detail',
    Origin: 'https://fmoviesunblocked.net',
  });
  const params = 'subjectId=' + encodeURIComponent(ref.id) +
    (type === 'tv' ? '&se=' + seasonKey + '&ep=' + episodeKey : '') +
    '&detailPath=' + encodeURIComponent(detailPath);

  const out = [];
  const seen = {};
  let subtitles = [];
  const add = function (arr, dash) {
    if (!Array.isArray(arr)) return;
    arr.forEach(function (s) {
      if (!s || typeof s !== 'object') return;
      if (s.vipLocked) return;
      const rawUrl = String(s.url || '');
      if (!rawUrl) return;
      const sign = String(s.signCookie || '');
      const cookie = cloudFrontCookie(sign);
      let finalUrl = rawUrl;
      if (dash) {
        const manifest = dashManifestFromPolicy(sign);
        if (manifest) finalUrl = manifest;
        else if (!/\.mpd(?:[?#]|$)/i.test(rawUrl) || isNoticeUrl(rawUrl)) return;
      } else if (isNoticeUrl(rawUrl)) {
        return;
      }

      const height = streamHeight(s);
      if (!height || util.isKnownBelowFloor(height, FLOOR)) return;
      const declaredBytes = util.parseSizeBytes(s.size);
      if (declaredBytes > 0 && declaredBytes < MIN_STREAM_BYTES) return;

      const isMpd = dash || /\.mpd(?:[?#]|$)/i.test(finalUrl) || /\.mpd(?:[?#]|$)/i.test(rawUrl);
      const headers = { Referer: REFERER, 'User-Agent': http.DEFAULT_UA };
      if (cookie) headers.Cookie = cookie;
      const stream = {
        provider: module.exports.name,
        url: finalUrl,
        type: isMpd ? 'dash' : /\.m3u8(?:[?#]|$)/i.test(finalUrl) ? 'hls' : 'mp4',
        quality: util.qualityLabel(height),
        height: height,
        language: ref.language || '',
        size: sizeLabel(s.size),
        title: '',
        headers: headers,
      };
      if (subtitles.length) stream.subtitles = subtitles;

      const key = streamKey(stream);
      const prev = seen[key];
      if (prev) {
        if (!prev.language && stream.language) prev.language = stream.language;
        if (!prev.size && stream.size) prev.size = stream.size;
        if (!prev.subtitles && stream.subtitles) prev.subtitles = stream.subtitles;
        return;
      }
      seen[key] = stream;
      out.push(stream);
    });
  };

  const settled = await Promise.allSettled([
    net.getJson(BASE + '/wefeed-h5api-bff/subject/download?' + params, {
      timeoutMs: 8000,
      deadline: ctx.deadline,
      signal: ctx.signal,
      headers: reqHeaders,
    }),
    (async function () {
      if (ctx.deadline && Date.now() >= ctx.deadline) return null;
      const turn = playChain.then(async function () {
        await util.sleep(Math.max(0, 200 - (Date.now() - lastPlayAt)));
        lastPlayAt = Date.now();
      });
      playChain = turn.catch(function () {});
      await turn;
      if (ctx.deadline && Date.now() >= ctx.deadline) return null;
      return net.getJson(BASE + '/wefeed-h5api-bff/subject/play?' + params, {
        timeoutMs: 8000,
        deadline: ctx.deadline,
        signal: ctx.signal,
        headers: reqHeaders,
      });
    })(),
  ]);
  const download = unwrapData(settled[0].status === 'fulfilled' ? settled[0].value : null);
  const play = unwrapData(settled[1].status === 'fulfilled' ? settled[1].value : null);
  subtitles = subtitlesOf(download.captions);
  if (!subtitles.length) subtitles = subtitlesOf(play.captions);
  add(download.downloads, false);
  add(play.streams, false);
  const hls = (Array.isArray(play.hls) ? play.hls : []).map(function (entry) {
    return typeof entry === 'string' ? { url: entry } : entry;
  });
  add(hls, false);
  add(play.dash, true);

  return out;
}

async function mobileSubjectStreams(ref, ctx) {
  if (!ref || !ref.id) return [];
  const detail = await mobileDetail(ctx, ref.id);
  if (!detail || !detail.resourceDetectors) return [];
  return mobileStreamsFromDetail(detail, ref);
}

async function subjectStreams(ref, baseHeaders, type, seasonKey, episodeKey, ctx) {
  const jobs = [];
  if ((ref.web || ref.mobile) && baseHeaders) {
    jobs.push(webSubjectStreams(ref, baseHeaders, type, seasonKey, episodeKey, ctx));
  }
  if (ref.mobile && type === 'movie') {
    jobs.push(mobileSubjectStreams(ref, ctx));
  }
  if (!jobs.length) return [];
  const settled = await Promise.allSettled(jobs);
  const out = [];
  const seen = {};
  settled.forEach(function (job) {
    if (job.status !== 'fulfilled' || !Array.isArray(job.value)) return;
    job.value.forEach(function (stream) {
      if (!stream || !stream.url) return;
      const key = streamKey(stream);
      const prev = seen[key];
      if (prev) {
        if (!prev.language && stream.language) prev.language = stream.language;
        if (!prev.size && stream.size) prev.size = stream.size;
        if (!prev.subtitles && stream.subtitles) prev.subtitles = stream.subtitles;
        return;
      }
      seen[key] = stream;
      out.push(stream);
    });
  });
  return out;
}

function cloudFrontCookie(signCookie) {
  if (!signCookie) return '';
  const parts = String(signCookie)
    .split(';')
    .map(function (item) { return item.trim(); })
    .filter(function (item) {
      const eq = item.indexOf('=');
      return eq > 0 && item.slice(eq + 1).replace(/"/g, '').trim();
    });
  return parts.join('; ');
}

function isNoticeUrl(url) {
  return String(url || '').indexOf('macdn.aoneroom.com/other/') >= 0;
}

function dashManifestFromPolicy(signCookie) {
  if (!signCookie) return '';
  const raw = String(signCookie)
    .split(';')
    .map(function (item) { return item.trim(); })
    .filter(function (item) { return item.indexOf('CloudFront-Policy=') === 0; })[0] || '';
  if (!raw) return '';
  let std = raw.slice('CloudFront-Policy='.length).trim().replace(/^"|"$/g, '');
  if (!std) return '';
  std = std.replace(/-/g, '+').replace(/~/g, '/').replace(/_/g, '=').replace(/\s+/g, '');
  let stripped = std.replace(/=+$/, '');
  if (!stripped || stripped.indexOf('=') >= 0 || stripped.length % 4 === 1) return '';
  const pad = (4 - (stripped.length % 4)) % 4;
  std = stripped + '===='.slice(0, pad);
  const json = util.b64decode(std);
  if (!json) return '';
  let resource = '';
  try {
    const parsed = JSON.parse(json);
    resource = (parsed.Statement && parsed.Statement[0] && parsed.Statement[0].Resource) || '';
  } catch (error) {
    return '';
  }
  if (!resource || resource.indexOf('http') !== 0) return '';
  let base = resource.trim().replace(/\*+$/, '').replace(/\/+$/, '');
  return /\.mpd$/i.test(base) ? base : base + '/index.mpd';
}

module.exports._test = {
  cloudFrontCookie: cloudFrontCookie,
  isNoticeUrl: isNoticeUrl,
  dashManifestFromPolicy: dashManifestFromPolicy,
  matchSubjects: matchSubjects,
  combinedSubjects: combinedSubjects,
  mobileCanonicalUrl: mobileCanonicalUrl,
  mobileSignature: mobileSignature,
  mobileLanguage: mobileLanguage,
  mobileStreamsFromDetail: mobileStreamsFromDetail,
  searchMobile: searchMobile,
  mobileDetail: mobileDetail,
  fetchMobileBearer: fetchMobileBearer,
  seasonEndOf: seasonEndOf,
  seasonRangeOf: seasonRangeOf,
  declaredAudio: declaredAudio,
  streamHeight: streamHeight,
  sizeLabel: sizeLabel,
  subtitlesOf: subtitlesOf,
  streamKey: streamKey,
  unwrapData: unwrapData,
};
