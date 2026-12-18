'use strict';

const LANGUAGE_NAMES = [
  'Hindi', 'Urdu', 'Bengali', 'Bangla', 'Arabic', 'Russian', 'Chinese', 'Mandarin',
  'Japanese', 'Korean', 'French', 'Spanish', 'Portuguese', 'Filipino', 'Tagalog',
  'Indonesian', 'Malaysian', 'Vietnamese', 'English', 'Tamil', 'Telugu', 'Malayalam',
  'Kannada', 'Marathi', 'Punjabi', 'Gujarati', 'Nepali', 'Sinhala', 'Thai', 'Turkish',
  'German', 'Italian', 'Dutch', 'Polish',
];

const LANGUAGE_CODES = {
  hi: 'Hindi', hin: 'Hindi', en: 'English', eng: 'English', ta: 'Tamil', tam: 'Tamil',
  te: 'Telugu', tel: 'Telugu', ml: 'Malayalam', mal: 'Malayalam', kn: 'Kannada', kan: 'Kannada',
  bn: 'Bengali', ben: 'Bengali', bangla: 'Bengali', ur: 'Urdu', urd: 'Urdu',
  ar: 'Arabic', ara: 'Arabic', ru: 'Russian', rus: 'Russian', zh: 'Chinese', chi: 'Chinese',
  zho: 'Chinese', cmn: 'Mandarin', ja: 'Japanese', jpn: 'Japanese', ko: 'Korean', kor: 'Korean',
  fr: 'French', fre: 'French', fra: 'French', es: 'Spanish', spa: 'Spanish',
  pt: 'Portuguese', por: 'Portuguese', fil: 'Filipino', tl: 'Filipino', tgl: 'Filipino',
  id: 'Indonesian', ind: 'Indonesian', ms: 'Malaysian', may: 'Malaysian', msa: 'Malaysian',
  vi: 'Vietnamese', vie: 'Vietnamese', th: 'Thai', tha: 'Thai', tr: 'Turkish', tur: 'Turkish',
  de: 'German', ger: 'German', deu: 'German', it: 'Italian', ita: 'Italian',
  nl: 'Dutch', dut: 'Dutch', nld: 'Dutch', pl: 'Polish', pol: 'Polish',
  ne: 'Nepali', nep: 'Nepali', si: 'Sinhala', sin: 'Sinhala', gu: 'Gujarati', guj: 'Gujarati',
  pa: 'Punjabi', pan: 'Punjabi', mr: 'Marathi', mar: 'Marathi',
};

const LANGUAGE_ALIASES = {
  bangla: 'Bengali', mandarin: 'Chinese', tagalog: 'Filipino', 'brazilian portuguese': 'Portuguese',
  'latino spanish': 'Spanish', 'castilian spanish': 'Spanish', 'traditional chinese': 'Chinese',
  'simplified chinese': 'Chinese', 'cantonese chinese': 'Chinese',
};

const APOSTROPHES = /[\u2018\u2019\u02bc`]/g;

function normalizeTitle(value) {
  return String(value == null ? '' : value)
    .toLowerCase()
    .replace(APOSTROPHES, "'")
    .replace(/[''`]/g, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function compactTitle(value) {
  return normalizeTitle(value).replace(/\s+/g, '');
}

function titleYearOf(meta) {
  const raw = String((meta && (meta.year || meta.release_date || meta.first_air_date)) || '');
  const match = raw.match(/\b(19\d{2}|20\d{2})\b/);
  return match ? Number(match[1]) : 0;
}

function yearFromText(value) {
  const match = String(value == null ? '' : value).match(/\b(19\d{2}|20\d{2})\b/);
  return match ? Number(match[1]) : 0;
}

function titleScore(query, candidate, year, candidateYear) {
  const a = compactTitle(query);
  const b = compactTitle(candidate);
  if (!a || !b) return 0;
  let score = 0;
  if (a === b) score = 1;
  else if (b.indexOf(a) === 0 || a.indexOf(b) === 0) score = 0.86;
  else if (b.indexOf(a) >= 0 || a.indexOf(b) >= 0) score = 0.68;
  else {
    const at = normalizeTitle(query).split(' ').filter(Boolean);
    const bt = normalizeTitle(candidate).split(' ').filter(Boolean);
    if (at.length && bt.length) {
      const common = at.filter((token) => bt.indexOf(token) >= 0).length;
      score = common / Math.max(at.length, bt.length) * 0.6;
    }
  }
  if (year && candidateYear && Number(year) === Number(candidateYear)) score += 0.08;
  return Math.min(1, score);
}

// Extra words after the query title are only accepted when they are release
// metadata; a different subtitle or sequel means the hit is another title.
const TITLE_META_RE = /^(?:(?:19|20)\d{2}|season\s*\d+(?:\s*[-–]\s*\d+)?|s\d{1,2}(?:e\d{1,3})?|e\d{1,3}|4k|2160p|1440p|1080p|720p|480p|dual|multi|hindi|english|tamil|telugu|malayalam|kannada|bangla|bengali|urdu|web(?:-?dl|-?rip)?|bluray|blu-ray|bdrip|brrip|hdrip|dvdrip|hdtv|cam|esub(?:s)?|hevc|x264|x265|h264|h265|aac|ddp?|51|71|10bit|nf|amzn|dsnp|hmax|full|movie|series|complete|\[|\()/i;

function titleFits(query, candidate, year) {
  const q = compactTitle(query);
  const c = compactTitle(candidate);
  if (!q || !c) return false;
  const candidateYear = yearFromText(candidate);
  const rest = c.indexOf(q) === 0 ? c.slice(q.length) : '';
  if (year && candidateYear && Number(year) !== candidateYear) {
    if (!/^(?:season|s\d{1,2})/i.test(rest)) return false;
  }
  if (c === q) return true;
  if (c.indexOf(q) !== 0) return false;
  if (!rest) return true;
  if (/^(?:chapter|part|vol(?:ume)?)\s*\d/i.test(rest)) return false;
  return TITLE_META_RE.test(rest);
}

// A letterboxed rendition belongs to its width's quality tier (1920x800 is 1080-class).
function resolutionHeight(width, height) {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  if (w <= 0) return h > 0 ? h : 0;
  return Math.max(h, Math.round((w * 9) / 16));
}

function parseHeight(text) {
  const value = String(text == null ? '' : text);
  if (!value) return 0;
  const fourK = /(?:^|[^a-z0-9])(?:4k|uhd)(?:[^a-z0-9]|$)/i.test(value);
  const pMatch = value.match(/(?:^|[^0-9])(\d{3,4})\s*p(?:\s*\d{2,3})?(?:[^0-9]|$)/i);
  const byP = pMatch ? Number(pMatch[1]) : 0;
  const bySet = value.match(/\b(240|360|480|540|576|720|1080|1440|2160)\b/);
  const bySetNum = bySet ? Number(bySet[1]) : 0;
  const dimsMatch = value.match(/(\d{3,4})\s*[x\u00d7]\s*(\d{3,4})/i);
  const byDims = dimsMatch ? resolutionHeight(dimsMatch[1], dimsMatch[2]) : 0;
  let height = Math.max(byP, bySetNum, byDims, fourK ? 2160 : 0);
  if (height > 4320) height = 0;
  return height;
}

function qualityLabel(height) {
  const value = Number(height) || 0;
  if (value >= 2160) return '4K';
  if (value >= 1440) return '1440p';
  if (value >= 1080) return '1080p';
  if (value >= 720) return '720p';
  if (value >= 480) return '480p';
  return value ? value + 'p' : '';
}

function isKnownBelowFloor(height, floor) {
  const value = Number(height) || 0;
  const raw = floor == null || floor === '' ? 720 : Number(floor);
  const minimum = Number.isFinite(raw) ? raw : 720;
  return value > 0 && minimum > 0 && value < minimum;
}

// Known sample/test streams that should never reach the player.
const JUNK_URL_RE = new RegExp(
  '(commondatastorage\\.googleapis\\.com\\/gtv-videos-bucket|' +
  'storage\\.googleapis\\.com\\/gtv-videos-bucket|' +
  'test-videos\\.co\\.uk|' +
  'sample\\.mp4($|[?#])|' +
  '\\/(bigbuckbunny|elephantsdream|forbiggerblazes|forbiggermthan|sintel|subaruoutback|tears-of-steel)\\b)',
  'i'
);

function isJunkStreamUrl(url) {
  return JUNK_URL_RE.test(String(url == null ? '' : url));
}

function languageNames(raw) {
  const text = String(raw == null ? '' : raw).trim();
  if (!text) return [];
  const out = [];
  const tokens = text.split(/[\s+,&/|.:;_()\[\]{}-]+|\band\b/gi);
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i].trim();
    if (token.length < 2) continue;
    const lower = token.toLowerCase();
    let canonical = '';
    for (let j = 0; j < LANGUAGE_NAMES.length; j += 1) {
      if (LANGUAGE_NAMES[j].toLowerCase() === lower) {
        canonical = LANGUAGE_NAMES[j];
        break;
      }
    }
    if (!canonical && LANGUAGE_CODES[lower]) canonical = LANGUAGE_CODES[lower];
    if (!canonical && LANGUAGE_ALIASES[lower]) canonical = LANGUAGE_ALIASES[lower];
    if (canonical && out.indexOf(canonical) < 0) out.push(canonical);
  }
  return out;
}

// Language labels resolve from the source's own declaration only.
function languageLabel(raw) {
  const text = String(raw == null ? '' : raw).trim();
  if (!text) return '';
  const lower = text.toLowerCase();
  if (lower === 'original' || lower === 'orig' || lower === 'org' || lower === 'default') {
    return 'Original';
  }
  const names = languageNames(text);
  if (names.length === 1) return names[0];
  if (names.length > 1) return names.join(', ');
  if (/\b(?:multi|dual|both)(?:\s*-?\s*audio)?\b/i.test(text)) return 'Multi';
  return '';
}

function languagePriority(label) {
  const value = String(label || '');
  if (value.indexOf('Hindi') >= 0) return 4;
  if (value.indexOf(',') >= 0 || value === 'Multi') return 2;
  if (value.indexOf('English') >= 0) return 3;
  return value ? 1 : 0;
}

function decodeEntities(value) {
  return String(value == null ? '' : value)
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&ndash;/gi, '–')
    .replace(/&mdash;/gi, '—')
    .replace(/&hellip;/gi, '…')
    .replace(/&lsquo;|&rsquo;/gi, "'")
    .replace(/&ldquo;/gi, '“')
    .replace(/&rdquo;/gi, '”')
    .replace(/&middot;/gi, '·')
    .replace(/&bull;/gi, '•')
    .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(Number(n)); })
    .replace(/&#x([0-9a-f]+);/gi, function (_, n) { return String.fromCharCode(parseInt(n, 16)); });
}

function stripTags(value) {
  return decodeEntities(String(value == null ? '' : value).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function resolveUrl(base, relative) {
  const ref = String(relative == null ? '' : relative).trim();
  if (!ref) return '';
  if (/^https?:\/\//i.test(ref)) return ref;
  if (ref.indexOf('//') === 0) return 'https:' + ref;
  const originMatch = String(base).match(/^https?:\/\/[^/]+/i);
  const origin = originMatch ? originMatch[0] : '';
  if (!origin) return ref;
  if (ref.charAt(0) === '/') return origin + ref;
  const path = String(base).split('?')[0].split('#')[0];
  const dir = path.slice(0, path.lastIndexOf('/') + 1);
  return dir + ref;
}

function originOf(url) {
  const match = String(url || '').match(/^https?:\/\/[^/]+/i);
  return match ? match[0] : '';
}

function extractBalancedJson(text, startIndex) {
  const source = String(text || '');
  let start = startIndex;
  if (start < 0) start = source.indexOf('{');
  if (start < 0) return '';
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i];
    if (escaped) { escaped = false; continue; }
    if (ch === '\\' && inString) { escaped = true; continue; }
    if (ch === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  return '';
}

function parseHlsMaster(text) {
  const source = String(text || '');
  const result = { height: 0, languages: [], variants: 0, audioNames: [] };
  if (source.indexOf('#EXTM3U') < 0 && source.indexOf('#EXT-X-STREAM-INF') < 0) return result;

  const audioByGroup = {};
  const mediaRe = /#EXT-X-MEDIA:([^\n\r]+)/gi;
  let media;
  while ((media = mediaRe.exec(source))) {
    const attrs = media[1];
    const type = (attrs.match(/TYPE=([^,]+)/i) || [])[1] || '';
    if (!/AUDIO/i.test(type)) continue;
    const group = (attrs.match(/GROUP-ID="?([^",]+)"?/i) || [])[1] || '';
    const name = (attrs.match(/NAME="?([^",]+)"?/i) || [])[1] || '';
    const lang = (attrs.match(/LANGUAGE="?([^",]+)"?/i) || [])[1] || '';
    if (!group) continue;
    audioByGroup[group] = audioByGroup[group] || [];
    if (name) audioByGroup[group].push(name);
    if (lang) audioByGroup[group].push(lang);
  }

  const lines = source.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (line.indexOf('#EXT-X-STREAM-INF') !== 0) continue;
    result.variants += 1;
    const resolution = line.match(/RESOLUTION=(\d+)x(\d+)/i);
    if (resolution) {
      const height = resolutionHeight(resolution[1], resolution[2]);
      if (height > result.height) result.height = height;
    }
    const frameRate = line.match(/FRAME-RATE=([\d.]+)/i);
    if (!resolution && frameRate) {
      const guess = parseHeight(line);
      if (guess > result.height) result.height = guess;
    }
    const audioGroup = (line.match(/AUDIO="([^"]+)"/i) || [])[1];
    if (audioGroup && audioByGroup[audioGroup]) {
      audioByGroup[audioGroup].forEach(function (name) {
        if (result.audioNames.indexOf(name) < 0) result.audioNames.push(name);
      });
    }
  }
  result.languages = languageNames(result.audioNames.join(' '));
  if (!result.height) {
    result.height = parseHeight(source.slice(0, 4000));
  }
  return result;
}

function parseDashHeights(text) {
  const source = String(text || '');
  const result = { height: 0, languages: [] };
  const repRe = /<Representation\b[^>]*>/gi;
  let match;
  while ((match = repRe.exec(source))) {
    const tag = match[0];
    const h = tag.match(/\bheight=["']?(\d{3,4})["']?/i);
    if (!h) continue;
    const w = tag.match(/\bwidth=["']?(\d{3,4})["']?/i);
    const height = resolutionHeight(w ? w[1] : 0, h[1]);
    if (height >= 240 && height <= 4320 && height > result.height) result.height = height;
  }
  if (!result.height) {
    const re = /(?:height|resolutions?)=["']?(\d{3,4})["']?/gi;
    while ((match = re.exec(source))) {
      const height = Number(match[1]);
      if (height >= 240 && height <= 4320 && height > result.height) result.height = height;
    }
  }
  const langRe = /(?:lang|language)=["']([a-zA-Z-]+)["']/gi;
  const langs = [];
  while ((match = langRe.exec(source))) langs.push(match[1]);
  result.languages = languageNames(langs.join(' '));
  return result;
}

// Deduplicates by URL with the query stripped. When a comparator is supplied,
// the best duplicate wins instead of the first one to arrive.
function dedupeStreams(streams, compare) {
  const byKey = {};
  (streams || []).forEach(function (stream) {
    if (!stream || !stream.url) return;
    const key = String(stream.url).split('#')[0].split('?')[0];
    const existing = byKey[key];
    if (!existing) {
      byKey[key] = stream;
      return;
    }
    if (compare && compare(stream, existing) < 0) byKey[key] = stream;
  });
  const out = [];
  Object.keys(byKey).forEach(function (key) {
    out.push(byKey[key]);
  });
  return out;
}

// Stream ids arrive as "tt1234567", "tmdb:123", optionally with ":season:episode".
// Some clients percent-encode the separators inside the path segment.
function parseStreamId(raw) {
  const text = String(raw == null ? '' : raw).trim();
  if (!text || text.length > 256) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(text);
  } catch (error) {
    return null;
  }
  const match = decoded.match(/^(tt\d{7,10}|tmdb:\d+|\d{1,10})(?::(\d+):(\d+))?$/i);
  if (!match) return null;
  const id = match[1].toLowerCase();
  return {
    id: /^\d+$/.test(id) ? 'tmdb:' + id : id,
    season: match[2] ? Number(match[2]) : 0,
    episode: match[3] ? Number(match[3]) : 0,
  };
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function b64decode(input) {
  const clean = String(input == null ? '' : input).replace(/[^A-Za-z0-9+/=]/g, '');
  if (!clean || clean.length % 4 === 1) return '';
  const pad = (4 - (clean.length % 4)) % 4;
  const padded = clean + '===='.slice(0, pad);
  if (typeof atob === 'function') {
    try {
      return atob(padded);
    } catch (error) {
      /* fall through to the manual decoder */
    }
  }
  const bytes = [];
  for (let i = 0; i < padded.length; i += 4) {
    const c0 = BASE64_ALPHABET.indexOf(padded.charAt(i));
    const c1 = BASE64_ALPHABET.indexOf(padded.charAt(i + 1));
    const c2 = BASE64_ALPHABET.indexOf(padded.charAt(i + 2));
    const c3 = BASE64_ALPHABET.indexOf(padded.charAt(i + 3));
    if (c0 < 0 || c1 < 0) break;
    bytes.push((c0 << 2) | (c1 >> 4));
    if (c2 >= 0) bytes.push(((c1 & 15) << 4) | (c2 >> 2));
    if (c3 >= 0) bytes.push(((c2 & 3) << 6) | c3);
  }
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) out += String.fromCharCode(bytes[i]);
  return out;
}

function rot13(value) {
  return String(value == null ? '' : value).replace(/[a-zA-Z]/g, function (ch) {
    const code = ch.charCodeAt(0);
    const base = code >= 97 ? 97 : 65;
    return String.fromCharCode(base + ((code - base + 13) % 26));
  });
}

const QUALITY_RE = /\b(2160p|1440p|1080p|720p|480p|4k)\b/i;
const SIZE_RE = /\d+(?:\.\d+)?\s?(?:GB|MB)\b/i;

function qualityText(value) {
  const match = String(value == null ? '' : value).match(QUALITY_RE);
  if (!match) return '';
  return match[1].toLowerCase() === '4k' ? '4K' : match[1].toLowerCase();
}

function normalizeSizeToken(value) {
  const match = String(value == null ? '' : value).match(SIZE_RE);
  return match ? match[0].replace(/\s+/g, '').toUpperCase() : '';
}

function parseSizeBytes(value) {
  const text = String(value == null ? '' : value).trim();
  if (!text) return 0;
  if (/^\d+(?:\.\d+)?$/.test(text)) {
    const plain = Number(text);
    return plain >= 1024 ? Math.round(plain) : 0;
  }
  const match = text.match(/(\d+(?:\.\d+)?)\s*(GB|MB|KB|B)\b/i);
  if (!match) return 0;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  const unit = match[2].toUpperCase();
  const factor = unit === 'GB' ? 1024 * 1024 * 1024 : unit === 'MB' ? 1024 * 1024 : unit === 'KB' ? 1024 : 1;
  return Math.round(amount * factor);
}

function episodeMatches(text, season, episode) {
  const source = String(text == null ? '' : text);
  const ep = '0?' + episode;
  const exact = new RegExp('\\bS0?' + season + '[\\s._-]*(?:E|EP|EPISODE)[\\s._-]*' + ep + '\\b', 'i');
  if (exact.test(source)) return true;
  const cross = new RegExp('\\b' + season + '\\s*x\\s*' + ep + '\\b', 'i');
  if (cross.test(source)) return true;
  const seasonMatch = source.match(/\b(?:S0?(\d{1,2})|Season\s*0?(\d{1,2}))\b/i);
  const episodeMatch = source.match(new RegExp('\\b(?:Episode|EP|E)[\\s._-]*(' + ep + ')\\b', 'i'));
  if (seasonMatch) {
    const declared = Number(seasonMatch[1] || seasonMatch[2]);
    if (declared !== Number(season)) return false;
    return !!episodeMatch && Number(episodeMatch[1] || 0) === Number(episode);
  }
  return !!episodeMatch;
}

function seasonPackMatches(text, season) {
  const source = String(text == null ? '' : text);
  return (
    new RegExp('\\bS0?' + season + '(?!\\s*[._-]?E\\d)', 'i').test(source) ||
    new RegExp('\\bSeason\\s*0?' + season + '\\b', 'i').test(source)
  );
}

function episodeOrSeason(list, textOf, type, season, episode) {
  const items = list || [];
  if (type === 'movie' || !season) return items;
  const exact = items.filter(function (item) {
    return episodeMatches(textOf(item), season, episode);
  });
  if (exact.length) return exact;
  return items.filter(function (item) {
    return seasonPackMatches(textOf(item), season);
  });
}

const FLAG_MAP = {
  Hindi: '🇮🇳', English: '🇬🇧', Tamil: '🇮🇳', Telugu: '🇮🇳', Malayalam: '🇮🇳',
  Urdu: '🇵🇰', Bengali: '🇧🇩', Arabic: '🇸🇦', Russian: '🇷🇺', Chinese: '🇨🇳',
  Mandarin: '🇨🇳', Japanese: '🇯🇵', Korean: '🇰🇷', French: '🇫🇷', Spanish: '🇪🇸',
  Portuguese: '🇵🇹', Filipino: '🇵🇭', Indonesian: '🇮🇩', Malaysian: '🇲🇾',
  Vietnamese: '🇻🇳', Nepali: '🇳🇵', Sinhala: '🇱🇰', Thai: '🇹🇭', Turkish: '🇹🇷',
  German: '🇩🇪', Italian: '🇮🇹', Dutch: '🇳🇱', Polish: '🇵🇱',
};

function flagOf(tag) {
  return FLAG_MAP[tag] || '';
}

const RESOLUTION_TOKEN_RE = /\s*(?:\d{3,4}\s*p(?:\d{2,3})?|[24]\s*k)\b/gi;
const QUALITY_ALIAS_RE = /(?:\s*\b(?:FHD|UHD|QHD)\b)|(?:\s+\bHD\b(?=\s*$))/gi;
const TRAILING_LANGUAGE_RE = /(?:[\s,+/&()\[\]{}-]*\b(?:hindi|english|tamil|telugu|malayalam|kannada|bengali|bangla|marathi|punjabi|gujarati|urdu|nepali|sinhala|arabic|russian|chinese|mandarin|japanese|korean|french|spanish|portuguese|filipino|tagalog|indonesian|malaysian|vietnamese|thai|turkish|german|italian|dutch|polish|multi|dual)\b(?:\s*[(\[]?\s*(?:audio|dub|dubbed)\s*[)\]]?)?[^\n]*)+$/i;

function stripQualityText(value) {
  return String(value == null ? '' : value)
    .replace(RESOLUTION_TOKEN_RE, ' ')
    .replace(QUALITY_ALIAS_RE, ' ')
    .replace(/\\s+/g, ' ')
    .trim();
}

// Original first, then Hindi, then English, then anything else, stable for ties.
const DISPLAY_LANGUAGE_HINDI = 1;
const DISPLAY_LANGUAGE_ENGLISH = 2;
const DISPLAY_LANGUAGE_OTHER = 3;

function sortDisplayLanguages(names, originalLanguage) {
  const original = String(originalLanguage || '').trim();
  const indexed = [];
  (names || []).forEach(function (name, index) {
    let rank = DISPLAY_LANGUAGE_OTHER;
    if (original && name === original) rank = 0;
    else if (name === 'Hindi') rank = DISPLAY_LANGUAGE_HINDI;
    else if (name === 'English') rank = DISPLAY_LANGUAGE_ENGLISH;
    indexed.push({ name: name, index: index, rank: rank });
  });
  indexed.sort(function (a, b) {
    return a.rank - b.rank || a.index - b.index;
  });
  const out = [];
  indexed.forEach(function (entry) {
    if (out.indexOf(entry.name) < 0) out.push(entry.name);
  });
  return out;
}

// At most three audio languages on a display line; more render as Multi.
function capDisplayLanguages(names, originalLanguage) {
  const ordered = sortDisplayLanguages(names, originalLanguage);
  return ordered.length > 3 ? ['Multi'] : ordered;
}

function displayLanguageNamesFixed(audioLabel, mediaLabel, originalLanguage) {
  const audio = languageNames(audioLabel);
  const media = languageNames(mediaLabel);
  let names = [];
  if (audio.length >= 2 && audio.length >= media.length) names = audio;
  else if (media.length > audio.length) names = media;
  else if (audio.length) names = audio;
  else if (media.length) names = media;
  return capDisplayLanguages(names, originalLanguage);
}

function languageTagPart(label, names) {
  const parts = names && names.length ? names : String(label || '').split(',').map(function (p) { return p.trim(); }).filter(Boolean);
  if (parts.length >= 2 && !parts.some(function (p) { return p === 'Multi' || p === 'Unknown' || p === 'Original'; })) {
    return '(' + parts.map(function (p) {
      const f = flagOf(p);
      return f ? f + ' ' + p : p;
    }).join(', ') + ')';
  }
  const single = parts.length === 1 ? parts[0] : null;
  const f = single ? flagOf(single) : '';
  return f ? '(' + f + ' ' + single + ')' : '(' + label + ')';
}

function displayName(serverName, audioLabel, subIndicator, sizeLabel, mediaLabel, originalLanguage) {
  const rawName = String(serverName == null ? '' : serverName).trim() || 'Server';
  let cleanName = stripQualityText(rawName) || 'Server';
  const composed = subIndicator ? (cleanName + ' ' + String(subIndicator).trim()).trim() : cleanName;
  let named = stripQualityText(String(composed).replace(TRAILING_LANGUAGE_RE, '')).trim() || 'Server';
  named = stripQualityText(named).trim() || 'Server';
  const names = displayLanguageNamesFixed(audioLabel, mediaLabel, originalLanguage);
  const tag = names.length === 1 ? names[0]
    : (names.length > 1 ? names.join(', ')
      : (languageLabel(audioLabel) || languageLabel(mediaLabel) || 'Unknown'));
  const tagPart = languageTagPart(tag, names);
  const sizePart = String(sizeLabel == null ? '' : sizeLabel).trim();
  return [named, tagPart, sizePart].filter(Boolean).join(' ');
}

function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, Math.max(0, ms)); });
}

module.exports = {
  titleYearOf: titleYearOf,
  yearFromText: yearFromText,
  titleScore: titleScore,
  titleFits: titleFits,
  parseHeight: parseHeight,
  resolutionHeight: resolutionHeight,
  qualityLabel: qualityLabel,
  isKnownBelowFloor: isKnownBelowFloor,
  languageNames: languageNames,
  languageLabel: languageLabel,
  isJunkStreamUrl: isJunkStreamUrl,
  languagePriority: languagePriority,
  decodeEntities: decodeEntities,
  stripTags: stripTags,
  resolveUrl: resolveUrl,
  originOf: originOf,
  extractBalancedJson: extractBalancedJson,
  parseHlsMaster: parseHlsMaster,
  parseDashHeights: parseDashHeights,
  dedupeStreams: dedupeStreams,
  parseStreamId: parseStreamId,
  b64decode: b64decode,
  rot13: rot13,
  qualityText: qualityText,
  normalizeSizeToken: normalizeSizeToken,
  parseSizeBytes: parseSizeBytes,
  episodeMatches: episodeMatches,
  seasonPackMatches: seasonPackMatches,
  episodeOrSeason: episodeOrSeason,
  sortDisplayLanguages: sortDisplayLanguages,
  capDisplayLanguages: capDisplayLanguages,
  sleep: sleep,
  displayName: displayName,
  flagOf: flagOf,
};
