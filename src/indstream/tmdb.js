'use strict';

const http = require('./http');

const PUBLIC_KEYS = ['e6333b32409e02a4a6eba6fb7ff866bb', 'a721dd910292becd0d78ed436463db21'];
const API_HOSTS = ['https://api.themoviedb.org/3', 'https://api.tmdb.org/3'];

const metaCache = {};
const imdbCache = {};
const findCache = {};
const CACHE_MAX = 2000;

function capCache(obj) {
  const keys = Object.keys(obj);
  if (keys.length <= CACHE_MAX) return;
  const drop = keys.length - CACHE_MAX;
  for (let i = 0; i < drop; i++) delete obj[keys[i]];
}

const IMDB_ID_RE = /\btt(\d{7,10})\b/i;

function runtimeKey() {
  const scope = typeof globalThis !== 'undefined' ? globalThis : {};
  const key = scope.TMDB_API_KEY;
  return typeof key === 'string' && key.length > 8 ? key : '';
}

function keys() {
  const out = [];
  const key = runtimeKey();
  if (key) out.push(key);
  PUBLIC_KEYS.forEach(function (item) {
    if (out.indexOf(item) < 0) out.push(item);
  });
  return out;
}

function query(params) {
  const pairs = [];
  Object.keys(params || {}).forEach(function (name) {
    const value = params[name];
    if (value == null || value === '') return;
    pairs.push(encodeURIComponent(name) + '=' + encodeURIComponent(String(value)));
  });
  return pairs.join('&');
}

async function apiGet(path, params, opts) {
  const allKeys = keys();
  const suffix = query(Object.assign({}, params || {}));
  const options = opts || {};
  for (let i = 0; i < allKeys.length; i += 1) {
    if (options.deadline && Date.now() >= options.deadline) return null;
    if (options.signal && options.signal.aborted) return null;
    const attempts = API_HOSTS.map(function (host) {
      const url =
        host +
        path +
        '?api_key=' +
        encodeURIComponent(allKeys[i]) +
        (suffix ? '&' + suffix : '');
      return http.getJson(url, {
        timeoutMs: 3000,
        deadline: options.deadline,
        signal: options.signal,
      });
    });
    const json = await http.firstSuccess(attempts, function (item) {
      return !!(item && !item.status_code);
    });
    if (json) return json;
  }
  return null;
}

// Accepts a bare IMDb id or any text containing one (for example an IMDb URL).
function normalizeImdbId(value) {
  const match = String(value == null ? '' : value).match(IMDB_ID_RE);
  return match ? 'tt' + match[1].toLowerCase() : '';
}

function isImdbId(value) {
  return !!normalizeImdbId(value);
}

function yearOf(meta) {
  const raw = String(
    (meta && (meta.release_date || meta.first_air_date || meta.year)) || ''
  );
  const match = raw.match(/^(19|20)\d{2}/);
  return match ? raw.slice(0, 4) : '';
}

function normalizeMeta(raw, type) {
  if (!raw) return null;
  const title = raw.title || raw.name || raw.original_title || raw.original_name || '';
  const genreIds = (Array.isArray(raw.genres) ? raw.genres : [])
    .map(function (genre) { return genre && genre.id; })
    .concat(Array.isArray(raw.genre_ids) ? raw.genre_ids : [])
    .filter(function (id) { return typeof id === 'number'; });
  return {
    id: raw.id,
    type: type,
    title: title,
    originalTitle: raw.original_title || raw.original_name || title,
    year: yearOf(raw),
    releaseDate: raw.release_date || raw.first_air_date || '',
    originalLanguage: raw.original_language || '',
    overview: raw.overview || '',
    runtime: raw.runtime || (raw.episode_run_time && raw.episode_run_time[0]) || 0,
    genres: (raw.genres || []).map(function (item) {
      return item && item.name ? item.name : '';
    }),
    genreIds: genreIds,
    hasGenres: genreIds.length > 0,
    imdbId: (raw.external_ids && raw.external_ids.imdb_id) || raw.imdb_id || '',
    seasons: raw.number_of_seasons || 0,
    episodes: raw.number_of_episodes || 0,
    poster: raw.poster_path ? 'https://image.tmdb.org/t/p/w500' + raw.poster_path : '',
    backdrop: raw.backdrop_path ? 'https://image.tmdb.org/t/p/w780' + raw.backdrop_path : '',
    popularity: raw.popularity || 0,
    isAnime: genreIds.indexOf(16) >= 0,
  };
}

async function fetchMeta(tmdbId, type, opts) {
  const id = String(tmdbId || '').trim();
  if (!id) return null;
  const kind = type === 'tv' || type === 'series' ? 'tv' : 'movie';
  const cacheKey = kind + ':' + id;
  if (metaCache[cacheKey]) return metaCache[cacheKey];
  const raw = await apiGet('/' + kind + '/' + id, { append_to_response: 'external_ids' }, opts);
  if (!raw) return null;
  const meta = normalizeMeta(raw, kind);
  if (meta) {
    metaCache[cacheKey] = meta;
    capCache(metaCache);
  }
  return meta;
}

const seasonCountCache = {};

// Episode count for one TV season; null when the lookup fails.
async function seasonEpisodeCount(tmdbId, season, opts) {
  const id = String(tmdbId || '').trim();
  const num = Number(season) || 0;
  if (!id || num <= 0) return null;
  const cacheKey = id + ':' + num;
  if (typeof seasonCountCache[cacheKey] === 'number') return seasonCountCache[cacheKey];
  const raw = await apiGet('/tv/' + encodeURIComponent(id) + '/season/' + num, null, opts);
  const episodes = raw && Array.isArray(raw.episodes) ? raw.episodes : null;
  if (!episodes) return null;
  const count = episodes.filter(function (ep) {
    return ep && Number(ep.episode_number) > 0;
  }).length;
  seasonCountCache[cacheKey] = count;
  capCache(seasonCountCache);
  return count;
}

function firstFindResult(raw, type) {
  if (!raw) return null;
  const kind = type === 'tv' || type === 'series' ? 'tv' : 'movie';
  const wanted = kind === 'tv' ? raw.tv_results : raw.movie_results;
  if (Array.isArray(wanted) && wanted.length) return wanted[0];
  const other = kind === 'tv' ? raw.movie_results : raw.tv_results;
  return Array.isArray(other) && other.length ? other[0] : null;
}

async function findMetaByImdb(imdbId, type, opts) {
  const id = normalizeImdbId(imdbId);
  if (!id) return null;
  const kind = type === 'tv' || type === 'series' ? 'tv' : 'movie';
  const cacheKey = kind + ':' + id;
  if (findCache[cacheKey]) return findCache[cacheKey];
  const raw = await apiGet('/find/' + id, { external_source: 'imdb_id' }, opts);
  const item = firstFindResult(raw, kind);
  if (!item) {
    const episode = raw && Array.isArray(raw.tv_episode_results) ? raw.tv_episode_results[0] : null;
    const showId = episode && (episode.show_id || episode.showId);
    if (showId) return fetchMeta(showId, 'tv', opts);
    return null;
  }
  const meta = normalizeMeta(item, kind);
  if (!meta) return null;
  meta.imdbId = id;
  findCache[cacheKey] = meta;
  capCache(findCache);
  if (meta.id) {
    metaCache[kind + ':' + meta.id] = meta;
    capCache(metaCache);
  }
  return meta;
}

// Resolves either a numeric TMDB id, a "tmdb:" id, or an IMDb id (including IMDb URLs).
async function resolveMeta(value, type, opts) {
  const raw = String(value == null ? '' : value).trim();
  const imdbId = normalizeImdbId(raw);
  if (imdbId) return findMetaByImdb(imdbId, type, opts);
  const match = raw.match(/^(?:tmdb:)?(\d+)$/i);
  if (!match) return null;
  return fetchMeta(match[1], type, opts);
}

function applyMeta(scope, meta) {
  if (!meta) return meta;
  scope.meta = meta;
  if (!scope.tmdbId && Number(meta.id)) scope.tmdbId = Number(meta.id);
  if (!scope.imdbId && meta.imdbId) scope.imdbId = meta.imdbId;
  return meta;
}

// Waits for the shared metadata lookup without outliving the provider budget.
function awaitMeta(ctx, capMs) {
  const scope = ctx || {};
  if (scope.meta) return Promise.resolve(applyMeta(scope, scope.meta));
  if (!scope.metaPromise) return Promise.resolve(null);
  let wait = Number(capMs) > 0 ? Number(capMs) : 4000;
  if (scope.deadline) {
    const remaining = scope.deadline - Date.now();
    if (remaining <= 0) return Promise.resolve(null);
    wait = Math.min(wait, Math.max(500, Math.floor(remaining * 0.5)));
  }
  return http.withTimeout(scope.metaPromise, wait, null).then(function (meta) {
    return applyMeta(scope, meta);
  });
}

async function resolveImdbId(tmdbId, type, meta, opts) {
  const id = String(tmdbId || '').trim();
  if (!id) return '';
  const kind = type === 'tv' || type === 'series' ? 'tv' : 'movie';
  const cacheKey = kind + ':' + id;
  if (imdbCache[cacheKey]) return imdbCache[cacheKey];
  if (meta && meta.imdbId) {
    imdbCache[cacheKey] = meta.imdbId;
    return meta.imdbId;
  }
  const raw = await apiGet('/' + kind + '/' + id + '/external_ids', null, opts);
  const imdb = raw && raw.imdb_id ? String(raw.imdb_id) : '';
  if (imdb) {
    imdbCache[cacheKey] = imdb;
    capCache(imdbCache);
  }
  return imdb;
}

module.exports = {
  normalizeImdbId: normalizeImdbId,
  isImdbId: isImdbId,
  fetchMeta: fetchMeta,
  seasonEpisodeCount: seasonEpisodeCount,
  findMetaByImdb: findMetaByImdb,
  resolveMeta: resolveMeta,
  awaitMeta: awaitMeta,
  resolveImdbId: resolveImdbId,
  _test: {
    firstFindResult: firstFindResult,
  },
};
