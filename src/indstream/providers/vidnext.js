'use strict';

const crypto = require('crypto');
const http = require('../http');
const util = require('../util');
const tmdb = require('../tmdb');

const ORIGIN = 'https://vidnext.pro';
const CATALOG_REFERER = 'https://pressplayz.top/';
const FLOOR = 720;
const PLAYER_KEY = '3a67e8866ae1d2bb9e81fe7f73315a56eb3bdf5e3e755c7554c8be6910aa6b13';
const GCM_KEY_HEX = '79f8dd4e6917a0b9de2574f99db9d06ccbc18d2b7dc1bf1f3ca91c056987b4cf';

// The two constants are bundled by the upstream player and can rotate on deploy.
let keyCache = { player: PLAYER_KEY, gcm: GCM_KEY_HEX };
let keyRefreshInFlight = null;

function budgetMs(deadline, cap) {
  if (!deadline) return cap;
  const left = deadline - Date.now();
  return left <= 0 ? 0 : Math.min(cap, left);
}

function pagePath(type, id, season, episode) {
  return type === 'tv'
    ? '/tv/' + id + '/' + season + '/' + episode
    : '/movie/' + id;
}

function decryptLink(encoded, gcmKeyHex) {
  const raw = Buffer.from(String(encoded || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  if (raw.length <= 28) return '';
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    Buffer.from(gcmKeyHex || GCM_KEY_HEX, 'hex'),
    raw.subarray(0, 12)
  );
  decipher.setAuthTag(raw.subarray(raw.length - 16));
  return Buffer.concat([
    decipher.update(raw.subarray(12, raw.length - 16)),
    decipher.final(),
  ]).toString('utf8');
}

function extractPass(html) {
  const match = String(html || '').match(/<meta[^>]+name=["']vp["'][^>]+content=["']([^"']+)["']/i);
  return match ? match[1].trim() : '';
}

function extractBundleSrc(html) {
  const match = String(html || '').match(/<script[^>]+type=["']module["'][^>]+src=["']([^"']+\.js)["']/i) ||
    String(html || '').match(/<script[^>]+src=["']([^"']+\/assets\/index-[^"']+\.js)["']/i);
  if (!match) return '';
  try { return new URL(match[1], ORIGIN + '/').toString(); } catch (error) { return ''; }
}

// The player bundle embeds exactly two 64-hex constants: request key then GCM key.
async function refreshKeys(net, bundleUrl, deadline) {
  if (keyRefreshInFlight) return keyRefreshInFlight;
  keyRefreshInFlight = (async function () {
    if (!bundleUrl) return keyCache;
    const js = await net.getText(bundleUrl, {
      timeoutMs: budgetMs(deadline, 4000) || 1,
      deadline: deadline,
      headers: { 'User-Agent': http.DEFAULT_UA, Referer: ORIGIN + '/' },
    });
    if (!js) return keyCache;
    const hexes = [];
    const re = /[0-9a-f]{64}/gi;
    let match;
    while ((match = re.exec(js))) {
      if (hexes.indexOf(match[0]) < 0) hexes.push(match[0]);
    }
    if (hexes.length >= 2) keyCache = { player: hexes[0], gcm: hexes[1] };
    return keyCache;
  })().then(function (value) {
    keyRefreshInFlight = null;
    return value;
  }, function () {
    keyRefreshInFlight = null;
    return keyCache;
  });
  return keyRefreshInFlight;
}

async function fetchPage(net, path, deadline) {
  const res = await net.request(ORIGIN + path, {
    timeoutMs: budgetMs(deadline, 5000) || 1,
    deadline: deadline,
    headers: {
      'User-Agent': http.DEFAULT_UA,
      Accept: 'text/html,application/xhtml+xml,*/*',
      'Accept-Language': 'en-US,en;q=0.9',
      Referer: CATALOG_REFERER,
    },
  });
  if (!res || !res.ok || !res.text) return null;
  return { text: res.text, bundleSrc: extractBundleSrc(res.text) };
}

async function callStreamApi(net, path, pass, keys, deadline) {
  const res = await net.request(ORIGIN + '/api/stream/v1' + path, {
    timeoutMs: budgetMs(deadline, 5000) || 1,
    deadline: deadline,
    headers: {
      'User-Agent': http.DEFAULT_UA,
      Accept: 'application/json, text/plain, */*',
      'Accept-Language': 'en-US,en;q=0.9',
      Origin: ORIGIN,
      Referer: ORIGIN + path,
      'x-player-key': keys.player,
      'x-play-pass': pass,
    },
  });
  if (!res) return { ok: false, status: 0, passError: false };
  let json = null;
  try { json = res.text ? JSON.parse(res.text) : null; } catch (error) { json = null; }
  if (res.status === 401 || res.status === 403) {
    return { ok: false, status: res.status, passError: !!(json && /pass/i.test(String(json.error || ''))) };
  }
  if (!res.ok || !json) return { ok: false, status: res.status, passError: false };
  return { ok: true, json: json };
}

async function buildStream(net, json, keys, deadline) {
  const source = json && Array.isArray(json.sources) ? json.sources[0] : null;
  if (!source) return null;
  let masterUrl = String(source.url || '').trim();
  if (!masterUrl && source.link) {
    try { masterUrl = decryptLink(source.link, keys.gcm); } catch (error) { masterUrl = ''; }
  }
  if (!/^https?:\/\//i.test(masterUrl)) return { error: 'decrypt' };

  const master = await net.getText(masterUrl, {
    timeoutMs: budgetMs(deadline, 4000) || 1,
    deadline: deadline,
    headers: { Referer: ORIGIN + '/', 'User-Agent': http.DEFAULT_UA },
  });
  if (!master || String(master).trimStart().indexOf('#EXTM3U') !== 0) return { error: 'master' };

  const parsed = util.parseHlsMaster(master);
  const height = Number(parsed.height) || 0;
  if (util.isKnownBelowFloor(height, FLOOR)) return { error: 'floor', height: height };

  return {
    stream: {
      provider: module.exports.name,
      url: masterUrl,
      type: 'hls',
      quality: util.qualityLabel(height),
      height: height,
      // The master carries one muxed track with no language declaration.
      language: '',
      size: '',
      title: (module.exports.name + ' ' + util.qualityLabel(height)).trim(),
      headers: { Referer: ORIGIN + '/', 'User-Agent': http.DEFAULT_UA },
    },
  };
}

module.exports = {
  id: 'vidnext',
  name: 'VidNext',
  speed: 'very-fast',
  supports: { movie: true, tv: true },
  raceTimeoutMs: 9000,
  toggle: {
    key: 'sourceVidnext',
    label: 'VidNext',
    description: 'TMDB-keyed HLS with signed CDN links and multi-quality renditions.',
  },

  async resolve(ctx) {
    const net = ctx.http || http;
    const type = ctx.type === 'tv' || ctx.type === 'series' ? 'tv' : 'movie';
    const season = Number(ctx.season) || 0;
    const episode = Number(ctx.episode) || 0;
    if (type === 'tv' && (season <= 0 || episode <= 0)) return [];
    if (!ctx.tmdbId) await tmdb.awaitMeta(ctx);
    const id = String(ctx.tmdbId || '');
    if (!id) {
      ctx.log('vidnext: missing tmdb id, skipping');
      return [];
    }
    const deadline = ctx.deadline || (Date.now() + (Number(ctx.timeoutMs) || 9000));
    const path = pagePath(type, id, season, episode);

    let page = await fetchPage(net, path, deadline);
    if (!page) return [];
    let pass = extractPass(page.text);
    if (!pass) return [];

    let keys = keyCache;
    let api = await callStreamApi(net, path, pass, keys, deadline);

    // A clean miss or upstream 5xx is final; only an auth failure warrants one
    // recovery round (the pass can rotate and the bundled keys can change).
    if (!api.ok && (api.status === 401 || api.status === 403) && Date.now() < deadline - 2200) {
      await refreshKeys(net, page.bundleSrc, deadline).catch(function () {});
      const freshPage = await fetchPage(net, path, deadline);
      if (freshPage) {
        page = freshPage;
        const freshPass = extractPass(page.text);
        if (freshPass) pass = freshPass;
      }
      api = await callStreamApi(net, path, pass, keyCache, deadline);
      keys = keyCache;
    }
    if (!api.ok) return [];

    let built = await buildStream(net, api.json, keys, deadline);
    if ((!built || built.error === 'decrypt') && Date.now() < deadline - 2200) {
      await refreshKeys(net, page.bundleSrc, deadline).catch(function () {});
      built = await buildStream(net, api.json, keyCache, deadline);
    }
    if (!built || !built.stream) return [];
    return [built.stream];
  },

  _test: {
    pagePath: pagePath,
    decryptLink: decryptLink,
    extractPass: extractPass,
    extractBundleSrc: extractBundleSrc,
  },
};
