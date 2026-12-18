'use strict';
// Local live probe harness: resolves one provider through the production racer.
const path = require('path');
const racer = require(path.join(__dirname, '..', 'src', 'indstream', 'racer'));
const finalize = require(path.join(__dirname, '..', 'src', 'indstream', 'finalize'));
const settings = require(path.join(__dirname, '..', 'src', 'indstream', 'settings'));
const tmdb = require(path.join(__dirname, '..', 'src', 'indstream', 'tmdb'));
const http = require(path.join(__dirname, '..', 'src', 'indstream', 'http'));

const TITLES = [
  { label: 'Avatar', type: 'movie', id: 'tt0499549' },
  { label: 'Dune 2', type: 'movie', id: 'tt15239678' },
  { label: 'GOT S1E1', type: 'series', id: 'tt0944947', season: 1, episode: 1 },
  { label: 'Breaking Bad S1E1', type: 'series', id: 'tt0903747', season: 1, episode: 1 },
];

async function probe(provider, titles, timeoutSec) {
  const s = settings.getSettings();
  const out = [];
  for (const t of titles) {
    const kind = t.type === 'series' ? 'tv' : 'movie';
    const context = {
      inputId: t.id,
      imdbId: tmdb.normalizeImdbId(t.id) || '',
      tmdbId: 0,
      type: t.type === 'series' ? 'tv' : 'movie',
      season: t.season || 0,
      episode: t.episode || 0,
      settings: Object.assign({}, s, { requestTimeout: String(timeoutSec), debug: false }),
      timeoutMs: timeoutSec * 1000,
      log: function () {},
    };
    context.metaPromise = tmdb.resolveMeta(t.id, kind, { deadline: Date.now() + 3000 })
      .catch(function () { return null; })
      .then(function (meta) {
        if (meta) {
          context.meta = meta;
          if (!context.tmdbId && Number(meta.id)) context.tmdbId = Number(meta.id);
        }
        return meta;
      });
    context.meta = null;
    const started = Date.now();
    const raw = await racer.race([provider], context, finalize.normalizeStream);
    const usable = finalize.finalizeStreams(raw, { includeDash: true, minSize: '0', maxSize: '0' });
    out.push({ title: t.label, streams: usable.length, ms: Date.now() - started, sample: usable.slice(0, 3).map(function (x) { return { quality: x.quality, height: x.height, language: x.language, url: x.url.slice(0, 100) }; }) });
  }
  return out;
}

module.exports = { probe: probe, TITLES: TITLES };

if (require.main === module) {
  const providerPath = process.argv[2];
  const timeoutSec = Number(process.argv[3]) || 10;
  const provider = require(path.resolve(providerPath));
  probe(provider, TITLES, timeoutSec).then(function (rows) {
    rows.forEach(function (r) { console.log(JSON.stringify(r)); });
  }).catch(function (e) { console.error(e); process.exit(1); });
}
