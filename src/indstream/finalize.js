'use strict';

const util = require('./util');
const styles = require('./styles');
const settings = require('./settings');

const FLOOR = 720;

function streamHeight(stream) {
  if (!stream) return 0;
  return Number(stream.height) || util.parseHeight(stream.height) || util.parseHeight(stream.quality);
}

function qualityBucket(stream) {
  const height = streamHeight(stream);
  if (height <= 0) return 'unknown';
  if (height < FLOOR) return 'below';
  if (height >= 2160) return '2160';
  if (height === 1440) return '1440';
  if (height === 1080) return '1080';
  if (height === 720) return '720';
  return 'auto';
}

function resolveQualityOrder(options) {
  const opts = options || {};
  if (Array.isArray(opts.qualityOrder)) {
    const order = opts.qualityOrder.filter(function (key, index) {
      return settings.QUALITY_KEYS.indexOf(key) >= 0 && opts.qualityOrder.indexOf(key) === index;
    });
    if (order.length) return order;
  }
  if (String(opts.minQuality) === '1080') {
    return settings.DEFAULT_QUALITY_ORDER.filter(function (key) { return key !== '720' && key !== 'auto'; });
  }
  return settings.DEFAULT_QUALITY_ORDER.slice();
}

function requestHeaders(raw) {
  const headers = raw && raw.headers;
  const out = {};
  if (!headers || typeof headers !== 'object') return out;
  Object.keys(headers).forEach(function (key) {
    const name = String(key || '').trim();
    const value = headers[key] == null ? '' : String(headers[key]).trim();
    if (name && value) out[name] = value;
  });
  return out;
}

function normalizeStream(raw, provider, ctx) {
  if (!raw || !raw.url) return null;
  const url = String(raw.url);
  const type = /\.m3u8(?:[?#]|$)/i.test(url) ? 'hls' : /\.mpd(?:[?#]|$)/i.test(url) ? 'dash' : (raw.type || 'mp4');
  const declaredHeight = Number(raw.height) || util.parseHeight(raw.height) || 0;
  const quality = raw.quality || util.qualityLabel(declaredHeight);
  const height = declaredHeight || util.parseHeight(quality);
  const providerName = String((raw && raw.provider) || (provider && (provider.name || provider.id)) || '');
  const style = (ctx && ctx.settings && ctx.settings.streamStyle) || styles.DEFAULT_STYLE;
  const rendered = styles.renderNameTitle({ name: providerName, id: provider && provider.id }, raw, ctx, style);
  const stream = {
    title: rendered.title,
    name: rendered.name,
    url: url,
    type: type,
    quality: quality,
    height: height,
    size: raw.size || '',
    language: raw.language || '',
    seekable: raw.seekable !== false && raw.isLive !== true && !(raw.behaviorHints && raw.behaviorHints.isLive),
    provider: providerName,
    providerId: provider.id || '',
    headers: raw.headers || {},
  };
  const proxyHeaders = requestHeaders(raw);
  const rawHints = raw.behaviorHints && typeof raw.behaviorHints === 'object' ? raw.behaviorHints : null;
  if (rawHints || Object.keys(proxyHeaders).length) {
    stream.behaviorHints = Object.assign({}, rawHints);
    if (Object.keys(proxyHeaders).length) {
      stream.behaviorHints.proxyHeaders = Object.assign({}, rawHints && rawHints.proxyHeaders, { request: proxyHeaders });
    }
  }
  if (Array.isArray(raw.subtitles) && raw.subtitles.length) {
    stream.subtitles = raw.subtitles;
  }
  return stream;
}

function rankMaps(providers) {
  const byId = {};
  const byName = {};
  (providers || []).forEach(function (provider, index) {
    if (provider.id) byId[provider.id] = index;
    if (provider.name) byName[provider.name] = index;
  });
  return { byId: byId, byName: byName };
}

function rankOf(stream, ranks) {
  if (stream.providerId != null && ranks.byId[stream.providerId] != null) {
    return ranks.byId[stream.providerId];
  }
  if (stream.provider && ranks.byName[stream.provider] != null) {
    return ranks.byName[stream.provider];
  }
  return 1000;
}

function qualityRankMap(order) {
  const ranks = {};
  (order || []).forEach(function (key, index) { ranks[key] = index; });
  return ranks;
}

function languageRankOf(stream, langs) {
  const text = String((stream && stream.language) || '').trim().toLowerCase();
  if (!text) return -1;
  for (let i = 0; i < langs.length; i++) {
    if (text.indexOf(String(langs[i]).toLowerCase()) >= 0) return i;
  }
  return -1;
}

// Quality preference first, then language preference, then stable tie-breakers.
function compareStreams(a, b, ranks, qualityRanks, langs) {
  const qa = qualityRanks[qualityBucket(a)];
  const qb = qualityRanks[qualityBucket(b)];
  const qra = qa == null ? 999 : qa;
  const qrb = qb == null ? 999 : qb;
  if (qra !== qrb) return qra - qrb;

  if (Array.isArray(langs) && langs.length) {
    const la = languageRankOf(a, langs);
    const lb = languageRankOf(b, langs);
    if (la !== lb) return (la < 0 ? 999 : la) - (lb < 0 ? 999 : lb);
  } else {
    const la = util.languagePriority(a.language);
    const lb = util.languagePriority(b.language);
    if (lb !== la) return lb - la;
  }

  const ha = streamHeight(a);
  const hb = streamHeight(b);
  if (hb !== ha) return hb - ha;

  const pa = rankOf(a, ranks);
  const pb = rankOf(b, ranks);
  if (pa !== pb) return pa - pb;

  const ua = String(a.url || '');
  const ub = String(b.url || '');
  if (ua < ub) return -1;
  if (ua > ub) return 1;
  return 0;
}

function finalizeStreams(streams, options) {
  const opts = options || {};
  const ranks = rankMaps(opts.providers || []);
  const includeDash = opts.includeDash !== false;
  const qualityOrder = resolveQualityOrder(opts);
  const qualityRanks = qualityRankMap(qualityOrder);
  const langs = Array.isArray(opts.languageOrder)
    ? opts.languageOrder.filter(function (lang) { return typeof lang === 'string' && lang.trim(); })
    : [];
  const strictLanguages = opts.langStrict === true && langs.length > 0;
  const gb = function (value) {
    const amount = Number(value);
    return Number.isFinite(amount) && amount > 0 ? Math.round(amount * 1024 * 1024 * 1024) : 0;
  };
  const minBytes = gb(opts.minSize);
  const maxBytes = gb(opts.maxSize);

  const filtered = (streams || []).filter(function (stream) {
    if (!stream || !stream.url) return false;
    if (!/^https?:\/\//i.test(stream.url)) return false;
    if (util.isJunkStreamUrl(stream.url)) return false;
    if (!includeDash && stream.type === 'dash') return false;
    if (opts.hideNonSeekable && stream.seekable === false) return false;
    if (minBytes || maxBytes) {
      const bytes = util.parseSizeBytes(stream.size);
      if (bytes > 0) {
        if (minBytes && bytes < minBytes) return false;
        if (maxBytes && bytes > maxBytes) return false;
      }
    }
    if (util.isKnownBelowFloor(streamHeight(stream), FLOOR)) return false;
    if (strictLanguages) {
      const label = String(stream.language || '').trim();
      if (label && languageRankOf(stream, langs) < 0) return false;
    }
    return qualityRanks[qualityBucket(stream)] != null;
  });

  const compare = function (a, b) {
    return compareStreams(a, b, ranks, qualityRanks, langs);
  };

  const deduped = util.dedupeStreams(filtered, compare);
  deduped.sort(compare);

  const limit = Number(opts.resultLimit) || 0;
  return limit > 0 && deduped.length > limit ? deduped.slice(0, limit) : deduped;
}

module.exports = {
  normalizeStream: normalizeStream,
  finalizeStreams: finalizeStreams,
  streamHeight: streamHeight,
  qualityBucket: qualityBucket,
  _test: {
    compareStreams: compareStreams,
    rankMaps: rankMaps,
    qualityRankMap: qualityRankMap,
  },
};
