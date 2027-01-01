'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const util = require('../src/indstream/util');
const html = require('../src/indstream/html');
const factory = require('../src/indstream/factory');
const http = require('../src/indstream/http');
const finalize = require('../src/indstream/finalize');
const streamProbe = require('../src/indstream/probe');
const settings = require('../src/indstream/settings');
const tmdb = require('../src/indstream/tmdb');
const providers = require('../src/indstream/providers');
const racer = require('../src/indstream/racer');
const cacheLib = require('../src/indstream/cache');
const hdhub = require('../src/indstream/providers/hdhub');
const vidrift = require('../src/indstream/providers/vidrift');
const moviebox = require('../src/indstream/providers/moviebox');
const hub4k = require('../src/indstream/providers/hub4k');
const netmirror = require('../src/indstream/providers/netmirror');
const vegamovies = require('../src/indstream/providers/vegamovies');
const vidlink = require('../src/indstream/providers/vidlink');
const moviesdrive = require('../src/indstream/providers/moviesdrive');
const allanime = require('../src/indstream/providers/allanime');
const hianime = require('../src/indstream/providers/hianime');
const animeworld = require('../src/indstream/providers/animeworld');
const play4u = require('../src/indstream/providers/play4u');
const bingr = require('../src/indstream/providers/bingr');
const bikiniflix = require('../src/indstream/providers/bikiniflix');
const punkflix = require('../src/indstream/providers/punkflix');
const vidnext = require('../src/indstream/providers/vidnext');
const bollyflix = require('../src/indstream/providers/bollyflix');
const insertunit = require('../src/indstream/providers/insertunit');
const vidrock = require('../src/indstream/providers/vidrock');
const toonix = require('../src/indstream/providers/toonix');
const filehost = require('../src/indstream/filehost');
const userStore = require('../src/indstream/userStore');

const queue = [];
let passed = 0;
let failed = 0;

function section(name) {
  queue.push({ section: name });
}

function test(name, fn) {
  queue.push({ name: name, fn: fn });
}

async function main() {
  for (let i = 0; i < queue.length; i += 1) {
    const item = queue[i];
    if (item.section) {
      console.log(item.section);
      continue;
    }
    try {
      await item.fn();
      passed += 1;
      console.log('  ok ' + item.name);
    } catch (error) {
      failed += 1;
      console.log('  FAIL ' + item.name + ': ' + error.message);
    }
  }
  console.log('');
  console.log(passed + ' passed, ' + failed + ' failed');
  process.exitCode = failed > 0 ? 1 : 0;
}

section('util');
test('stripQualityText removes quality tokens and collapses whitespace', function () {
  assert.strictEqual(util.stripQualityText('Movie  1080p  Dual  Audio'), 'Movie Dual Audio');
  assert.strictEqual(util.stripQualityText('Foo 720p Bar'), 'Foo Bar');
  assert.strictEqual(util.stripQualityText('Name FHD'), 'Name');
});
test('parseHeight basics', function () {
  assert.strictEqual(util.parseHeight('1080p'), 1080);
  assert.strictEqual(util.parseHeight('4K'), 2160);
  assert.strictEqual(util.parseHeight('UHD'), 2160);
  assert.strictEqual(util.parseHeight('2160p UHD BluRay'), 2160);
  assert.strictEqual(util.parseHeight('720p HEVC'), 720);
  assert.strictEqual(util.parseHeight('480p'), 480);
  assert.strictEqual(util.parseHeight('600p'), 600);
  assert.strictEqual(util.parseHeight('1920x1080'), 1080);
  assert.strictEqual(util.parseHeight('1920x800'), 1080);
  assert.strictEqual(util.parseHeight('1280x720'), 720);
  assert.strictEqual(util.resolutionHeight(1920, 800), 1080);
  assert.strictEqual(util.resolutionHeight(1280, 720), 720);
  assert.strictEqual(util.resolutionHeight(0, 720), 720);
});
test('qualityLabel', function () {
  assert.strictEqual(util.qualityLabel(2160), '4K');
  assert.strictEqual(util.qualityLabel(1080), '1080p');
  assert.strictEqual(util.qualityLabel(720), '720p');
  assert.strictEqual(util.qualityLabel(0), '');
});
test('isKnownBelowFloor', function () {
  assert.strictEqual(util.isKnownBelowFloor(480, 720), true);
  assert.strictEqual(util.isKnownBelowFloor(720, 720), false);
  assert.strictEqual(util.isKnownBelowFloor(1080, 720), false);
  assert.strictEqual(util.isKnownBelowFloor(0, 720), false);
  assert.strictEqual(util.isKnownBelowFloor(480, 0), false);
});
test('isJunkStreamUrl', function () {
  assert.strictEqual(util.isJunkStreamUrl('https://a.com/inception_1080p.mp4'), false);
  assert.strictEqual(util.isJunkStreamUrl('https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4'), true);
  assert.strictEqual(util.isJunkStreamUrl('https://test-videos.co.uk/vids/bigbuckbunny/mp4/hvc1/720/Big_Buck_Bunny_720_10s_1MB.mp4'), true);
  assert.strictEqual(util.isJunkStreamUrl('https://a.com/sample.mp4'), true);
  assert.strictEqual(util.isJunkStreamUrl(''), false);
});
test('languageNames/languageLabel - source-declared only', function () {
  assert.deepStrictEqual(util.languageNames('Hindi, English'), ['Hindi', 'English']);
  assert.deepStrictEqual(util.languageNames('Hindi DDP 5.1 + English DTS-HD MA 5.1'), ['Hindi', 'English']);
  assert.strictEqual(util.languageLabel('Hindi DDP 5.1'), 'Hindi');
  assert.strictEqual(util.languageLabel('Dual Audio'), 'Multi');
  assert.strictEqual(util.languageLabel(''), '');
  assert.strictEqual(util.languageLabel('BluRay 2160p'), '');
});
test('titleScore', function () {
  assert.ok(util.titleScore('Inception', 'Inception (2010)', '2010', '2010') >= 0.9);
  assert.ok(util.titleScore('Inception', 'Inception 2010 Hindi Dual Audio', '2010', '2010') >= 0.8);
  assert.ok(util.titleScore('Inception', 'Titanic', '2010', '1997') < 0.4);
});
test('titleFits accepts release metadata and rejects other titles', function () {
  assert.strictEqual(util.titleFits('Inception', 'Inception', '2010'), true);
  assert.strictEqual(util.titleFits('Inception', 'Inception (2010) BluRay 1080p', '2010'), true);
  assert.strictEqual(util.titleFits('Inception', 'Inception 2010 Hindi Dual Audio', '2010'), true);
  assert.strictEqual(util.titleFits('Inception', 'Titanic (1997)', '2010'), false);
  assert.strictEqual(util.titleFits('Inception', 'Inception 2015', '2010'), false);
  assert.strictEqual(util.titleFits('John Wick', 'John Wick: Chapter 4', '2014'), false);
  assert.strictEqual(util.titleFits('Stranger Things', "Stranger Things: Tales from '85 (2026) Season 1 – 2", '2016'), false);
  assert.strictEqual(util.titleFits('Stranger Things', 'Stranger Things (Season 1) 2016', '2016'), true);
  assert.strictEqual(util.titleFits('Stranger Things', 'Stranger Things Season 1-5', '2016'), true);
});
test('decodeEntities handles named punctuation', function () {
  assert.strictEqual(util.decodeEntities('Hindi &ndash; English &amp; Tamil'), 'Hindi – English & Tamil');
  assert.strictEqual(util.decodeEntities('Tales from &lsquo;85&rsquo;'), "Tales from '85'");
});
test('dedupeStreams strips query and keeps the best duplicate', function () {
  const streams = [
    { url: 'https://a.com/1?x=1', height: 720 },
    { url: 'https://a.com/1', height: 1080 },
    { url: 'https://a.com/2', height: 720 },
  ];
  assert.strictEqual(util.dedupeStreams(streams).length, 2);
  const best = util.dedupeStreams(streams, function (a, b) {
    return (b.height || 0) - (a.height || 0);
  });
  assert.strictEqual(best.length, 2);
  assert.strictEqual(best[0].height, 1080);
});
test('parseStreamId accepts raw, encoded and tmdb ids', function () {
  assert.deepStrictEqual(util.parseStreamId('tt0944947:1:1'), { id: 'tt0944947', season: 1, episode: 1 });
  assert.deepStrictEqual(util.parseStreamId('tt4574334%3A1%3A1'), { id: 'tt4574334', season: 1, episode: 1 });
  assert.deepStrictEqual(util.parseStreamId('tmdb:937020'), { id: 'tmdb:937020', season: 0, episode: 0 });
  assert.deepStrictEqual(util.parseStreamId('tmdb%3A66732%3A2%3A5'), { id: 'tmdb:66732', season: 2, episode: 5 });
  assert.deepStrictEqual(util.parseStreamId('TT0944947'), { id: 'tt0944947', season: 0, episode: 0 });
  assert.deepStrictEqual(util.parseStreamId('27205'), { id: 'tmdb:27205', season: 0, episode: 0 });
  assert.deepStrictEqual(util.parseStreamId('1399%3A2%3A5'), { id: 'tmdb:1399', season: 2, episode: 5 });
});
test('parseStreamId rejects unknown or malformed ids', function () {
  assert.strictEqual(util.parseStreamId(''), null);
  assert.strictEqual(util.parseStreamId('nonsense'), null);
  assert.strictEqual(util.parseStreamId('tt123'), null);
  assert.strictEqual(util.parseStreamId('tmdb:abc'), null);
  assert.strictEqual(util.parseStreamId('tt0944947:1'), null);
  assert.strictEqual(util.parseStreamId('tt0944947:1:1:2'), null);
  assert.strictEqual(util.parseStreamId('%E0%A4%A'), null);
});
test('b64decode + rot13', function () {
  assert.strictEqual(util.b64decode('aGVsbG8='), 'hello');
  assert.strictEqual(util.rot13('nop'), 'abc');
  assert.strictEqual(util.rot13('ABC'), 'NOP');
});
test('qualityText/normalizeSizeToken', function () {
  assert.strictEqual(util.qualityText('4K UHD'), '4K');
  assert.strictEqual(util.qualityText('1080p WEB'), '1080p');
  assert.strictEqual(util.qualityText('BluRay'), '');
  assert.strictEqual(util.normalizeSizeToken('65.95 GB'), '65.95GB');
  assert.strictEqual(util.normalizeSizeToken('450MB'), '450MB');
  assert.strictEqual(util.normalizeSizeToken('5Mbps'), '');
});
test('parseSizeBytes reads declared sizes and leaves unknown empty', function () {
  assert.strictEqual(util.parseSizeBytes('65.95 GB'), Math.round(65.95 * 1024 * 1024 * 1024));
  assert.strictEqual(util.parseSizeBytes('650MB'), 650 * 1024 * 1024);
  assert.strictEqual(util.parseSizeBytes('1.5GB'), Math.round(1.5 * 1024 * 1024 * 1024));
  assert.strictEqual(util.parseSizeBytes(''), 0);
  assert.strictEqual(util.parseSizeBytes('unknown'), 0);
  assert.strictEqual(util.parseSizeBytes('2048'), 2048);
});
test('displayName prism-style naming', function () {
  assert.strictEqual(util.displayName('4KHDHub', 'Hindi, English', null, '65.95GB', ''), '4KHDHub (🇮🇳 Hindi, 🇬🇧 English) 65.95GB');
  assert.strictEqual(util.displayName('Sample', 'Original', null, '', ''), 'Sample (Original)');
  assert.strictEqual(util.displayName('MovieBox', '', null, '', ''), 'MovieBox (Unknown)');
});
test('episodeMatches/episodeOrSeason', function () {
  assert.strictEqual(util.episodeMatches('S01E05', 1, 5), true);
  assert.strictEqual(util.episodeMatches('S01E05', 1, 6), false);
  assert.strictEqual(util.episodeMatches('Episode 5', 1, 5), true);
  assert.strictEqual(util.episodeMatches('Season 1 Complete', 1, 5), false);
  assert.strictEqual(util.episodeMatches('Ep01 – 720p [560MB]', 1, 1), true);
  assert.strictEqual(util.episodeMatches('Ep01 – 720p [560MB]', 1, 2), false);
  assert.strictEqual(util.episodeMatches('S01 Ep02 720p', 1, 2), true);
  assert.strictEqual(util.episodeMatches('S02 Ep01 720p', 1, 1), false);
  assert.strictEqual(util.episodeMatches('1x03', 1, 3), true);
  assert.ok(util.seasonPackMatches('Season 1 Complete', 1));
  const groups = [
    { heading: 'Movie 1080p' },
    { heading: 'S01E05 720p' },
    { heading: 'S01E06 720p' },
  ];
  const tv = util.episodeOrSeason(groups, function (g) { return g.heading; }, 'tv', 1, 5);
  assert.strictEqual(tv.length, 1);
  assert.strictEqual(tv[0].heading, 'S01E05 720p');
  const movie = util.episodeOrSeason(groups, function (g) { return g.heading; }, 'movie', 0, 0);
  assert.strictEqual(movie.length, 3);
});
test('parseHlsMaster reads heights and audio languages', function () {
  const master = '#EXTM3U\n' +
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio0",NAME="Hindi",LANGUAGE="hi",DEFAULT=YES,URI="a1.txt"\n' +
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio0",NAME="English",LANGUAGE="en",DEFAULT=NO,URI="a2.txt"\n' +
    '#EXT-X-STREAM-INF:BANDWIDTH=1,RESOLUTION=852x480,AUDIO="audio0"\nv1.txt\n' +
    '#EXT-X-STREAM-INF:BANDWIDTH=2,RESOLUTION=1920x1080,AUDIO="audio0"\nv2.txt\n';
  const parsed = util.parseHlsMaster(master);
  assert.strictEqual(parsed.height, 1080);
  assert.deepStrictEqual(parsed.languages, ['Hindi', 'English']);
  assert.strictEqual(util.parseHlsMaster('not a playlist').height, 0);
});
test('parseHlsMaster treats letterboxed renditions as their width tier', function () {
  const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1,RESOLUTION=1920x800\nv1.m3u8\n';
  assert.strictEqual(util.parseHlsMaster(master).height, 1080);
});
test('parseDashHeights normalizes letterboxed representations', function () {
  const mpd = '<MPD><Period><AdaptationSet>' +
    '<Representation width="1920" height="800" bandwidth="1000" />' +
    '<Representation width="1280" height="720" bandwidth="500" />' +
    '</AdaptationSet></Period></MPD>';
  assert.strictEqual(util.parseDashHeights(mpd).height, 1080);
  assert.strictEqual(util.parseDashHeights('<MPD height="1080" />').height, 1080);
  assert.strictEqual(util.parseDashHeights('not a manifest').height, 0);
});

section('finalize');
const FAKE_PROVIDERS = [
  { id: 'alpha', name: 'Alpha' },
  { id: 'beta', name: 'Beta' },
];
function fakeStream(overrides) {
  return Object.assign(
    { url: '', type: 'mp4', quality: '', height: 0, language: '', provider: 'Alpha', providerId: 'alpha' },
    overrides
  );
}
test('floor and dash filtering', function () {
  const out = finalize.finalizeStreams([
    fakeStream({ url: 'https://x/480', quality: '480p', height: 480 }),
    fakeStream({ url: 'https://x/720', quality: '720p', height: 720 }),
    fakeStream({ url: 'https://x/unknown', quality: '' }),
    fakeStream({ url: 'https://x/dash.mpd', type: 'dash', quality: '1080p', height: 1080 }),
  ], { minQuality: 720, includeDash: false, providers: FAKE_PROVIDERS });
  assert.deepStrictEqual(out.map(function (s) { return s.url; }), ['https://x/720', 'https://x/unknown']);
});
test('hideNonSeekable drops only non-seekable streams', function () {
  const streams = [
    fakeStream({ url: 'https://x/live.m3u8', height: 1080, seekable: false }),
    fakeStream({ url: 'https://x/vod.m3u8', height: 1080, seekable: true }),
    fakeStream({ url: 'https://x/unknown.m3u8', height: 1080 }),
  ];
  const hidden = finalize.finalizeStreams(streams, { hideNonSeekable: true, providers: FAKE_PROVIDERS });
  assert.strictEqual(hidden.length, 2);
  assert.strictEqual(hidden.some(function (s) { return s.url === 'https://x/live.m3u8'; }), false);
  const shown = finalize.finalizeStreams(streams, { providers: FAKE_PROVIDERS });
  assert.strictEqual(shown.length, 3);
});
test('size limits keep unknown sizes and drop known outliers', function () {
  const streams = [
    fakeStream({ url: 'https://x/small', height: 1080, size: '500MB' }),
    fakeStream({ url: 'https://x/medium', height: 1080, size: '4.5GB' }),
    fakeStream({ url: 'https://x/large', height: 1080, size: '50GB' }),
    fakeStream({ url: 'https://x/unknown', height: 1080, size: '' }),
  ];
  const min = finalize.finalizeStreams(streams, { minSize: '2', providers: FAKE_PROVIDERS });
  assert.strictEqual(min.some(function (s) { return s.url === 'https://x/small'; }), false);
  assert.strictEqual(min.some(function (s) { return s.url === 'https://x/unknown'; }), true);
  const max = finalize.finalizeStreams(streams, { maxSize: '10', providers: FAKE_PROVIDERS });
  assert.strictEqual(max.some(function (s) { return s.url === 'https://x/large'; }), false);
  assert.strictEqual(max.some(function (s) { return s.url === 'https://x/unknown'; }), true);
  assert.strictEqual(finalize.finalizeStreams(streams, { providers: FAKE_PROVIDERS }).length, 4);
});
test('normalizeStream marks declared live streams as non-seekable', function () {
  const stream = finalize.normalizeStream(
    { url: 'https://x/live.m3u8', quality: '1080p', height: 1080, isLive: true },
    { id: 'fake', name: 'Fake' },
    { settings: {} }
  );
  assert.strictEqual(stream.seekable, false);
  assert.strictEqual(finalize.finalizeStreams([stream], { hideNonSeekable: true }).length, 0);
});
test('normalizeStream exposes request headers as proxy headers', function () {
  const stream = finalize.normalizeStream(
    {
      url: 'https://x/stream.m3u8',
      quality: '1080p',
      height: 1080,
      headers: { Referer: ' https://x/', 'User-Agent': 'Agent', Empty: '  ' },
    },
    { id: 'fake', name: 'Fake' },
    { settings: {} }
  );
  assert.deepStrictEqual(stream.behaviorHints.proxyHeaders.request, {
    Referer: 'https://x/',
    'User-Agent': 'Agent',
  });
  const bare = finalize.normalizeStream(
    { url: 'https://x/plain.mp4', quality: '1080p', height: 1080 },
    { id: 'fake', name: 'Fake' },
    { settings: {} }
  );
  assert.strictEqual(bare.behaviorHints, undefined);
  const relabelled = finalize.normalizeStream(
    {
      url: 'https://x/wrong-type.m3u8',
      type: 'mp4',
      quality: '1080p',
      height: 1080,
      headers: { Referer: 'https://x/' },
      behaviorHints: { bingeGroup: 'g1' },
    },
    { id: 'fake', name: 'Fake' },
    { settings: {} }
  );
  assert.strictEqual(relabelled.type, 'hls');
  assert.strictEqual(relabelled.behaviorHints.bingeGroup, 'g1');
  assert.strictEqual(relabelled.behaviorHints.proxyHeaders.request.Referer, 'https://x/');
  const dims = finalize.normalizeStream(
    { url: 'https://x/letterboxed.m3u8', height: '1920x800' },
    { id: 'fake', name: 'Fake' },
    { settings: {} }
  );
  assert.strictEqual(dims.height, 1080);
  assert.strictEqual(dims.quality, '1080p');
});
test('isLiveManifest detects live and VOD playlists', function () {
  assert.strictEqual(streamProbe.isLiveManifest('#EXTM3U\n#EXT-X-PLAYLIST-TYPE:LIVE\n#EXTINF:6\nseg.ts', 'hls'), true);
  assert.strictEqual(streamProbe.isLiveManifest('#EXTM3U\n#EXTINF:6\nseg.ts', 'hls'), true);
  assert.strictEqual(streamProbe.isLiveManifest('#EXTM3U\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:6\nseg.ts\n#EXT-X-ENDLIST', 'hls'), false);
  assert.strictEqual(streamProbe.isLiveManifest('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\nvariant.m3u8', 'hls'), false);
  assert.strictEqual(streamProbe.firstVariant('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\nvariant.m3u8', 'https://x/master.m3u8'), 'https://x/variant.m3u8');
  assert.strictEqual(streamProbe.rangeSeekable({ status: 206, headers: { get: function () { return 'bytes 0-0/100'; } } }), true);
  assert.strictEqual(streamProbe.rangeSeekable({ status: 200, headers: { get: function () { return ''; } } }), false);
  assert.strictEqual(streamProbe.rangeSeekable({ status: 0, headers: null }), null);
  assert.strictEqual(streamProbe.isLiveManifest('<MPD type="dynamic"></MPD>', 'dash'), true);
  assert.strictEqual(streamProbe.isLiveManifest('<MPD type="static" mediaPresentationDuration="PT2H"></MPD>', 'dash'), false);
  assert.strictEqual(streamProbe.isLiveManifest('', 'hls'), false);
});
test('linkState rejects dead bytes and keeps playable responses', function () {
  const typed = function (type, text) {
    return {
      status: 206,
      headers: { get: function () { return type; } },
      text: text || '',
    };
  };
  assert.strictEqual(streamProbe.linkState(null), null);
  assert.strictEqual(streamProbe.linkState({ status: 400 }), false);
  assert.strictEqual(streamProbe.linkState({ status: 403 }), false);
  assert.strictEqual(streamProbe.linkState({ status: 428 }), false);
  assert.strictEqual(streamProbe.linkState({ status: 429 }), false);
  assert.strictEqual(streamProbe.linkState({ status: 404 }), false);
  assert.strictEqual(streamProbe.linkState({ status: 503 }), false);
  assert.strictEqual(streamProbe.linkState(typed('video/x-matroska')), true);
  assert.strictEqual(streamProbe.linkState(typed('application/octet-stream')), true);
  assert.strictEqual(streamProbe.linkState(typed('application/zip')), false);
  assert.strictEqual(streamProbe.linkState(typed('text/html')), false);
  assert.strictEqual(streamProbe.linkState(typed('application/octet-stream', 'PK\u0003\u0004rest')), false);
  assert.strictEqual(streamProbe.linkState(typed('application/json', '{"error":{"message":"File not found"}}')), false);
});
test('filterStreams probes only matching hosts and drops proven dead links', async function () {
  const seen = [];
  const client = {
    request: function (url) {
      seen.push(url);
      return Promise.resolve({
        status: url.indexOf('dead') >= 0 ? 403 : 206,
        headers: { get: function () { return 'video/mp4'; } },
        text: '',
      });
    },
  };
  const streams = [
    { url: 'https://dead.example.com/a.mp4' },
    { url: 'https://live.example.com/b.mp4' },
    { url: 'https://stable.example.net/c.mp4' },
  ];
  const out = await streamProbe.filterStreams(client, streams, {
    hosts: /example\.com/,
    timeoutMs: 50,
  });
  assert.deepStrictEqual(out.map(function (s) { return s.url; }), [
    'https://live.example.com/b.mp4',
    'https://stable.example.net/c.mp4',
  ]);
  assert.deepStrictEqual(seen.sort(), ['https://dead.example.com/a.mp4', 'https://live.example.com/b.mp4']);
});
test('junk samples and non-http urls are dropped', function () {
  const out = finalize.finalizeStreams([
    fakeStream({ url: 'https://x/720', height: 720 }),
    fakeStream({ url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4', height: 720 }),
    fakeStream({ url: 'https://x/sample.mp4?a=1', height: 720 }),
    fakeStream({ url: 'rtmp://x/live', height: 720 }),
  ], { minQuality: 720, providers: FAKE_PROVIDERS });
  assert.deepStrictEqual(out.map(function (s) { return s.url; }), ['https://x/720']);
});
test('non-standard sub-720 labels are filtered even when height is unknown', function () {
  const stream = finalize.normalizeStream(
    { url: 'https://x/600.m3u8', quality: '600p', height: 0 },
    { id: 'fake', name: 'Fake' },
    { settings: {} }
  );
  assert.strictEqual(stream.height, 600);
  assert.strictEqual(finalize.finalizeStreams([stream], { providers: FAKE_PROVIDERS }).length, 0);
});
test('dedupe keeps the best duplicate regardless of arrival order', function () {
  const low = fakeStream({ url: 'https://x/1?token=a', height: 720, provider: 'Beta', providerId: 'beta' });
  const high = fakeStream({ url: 'https://x/1?token=b', height: 1080, provider: 'Alpha', providerId: 'alpha' });
  const one = finalize.finalizeStreams([low, high], { minQuality: 720, providers: FAKE_PROVIDERS });
  const two = finalize.finalizeStreams([high, low], { minQuality: 720, providers: FAKE_PROVIDERS });
  assert.strictEqual(one.length, 1);
  assert.strictEqual(one[0].url, high.url);
  assert.deepStrictEqual(one, two);
});
test('sort uses height, language, provider rank and url', function () {
  const out = finalize.finalizeStreams([
    fakeStream({ url: 'https://x/720', height: 720, language: 'Hindi' }),
    fakeStream({ url: 'https://x/4k', height: 2160, language: 'English' }),
    fakeStream({ url: 'https://x/1080b', height: 1080, language: 'Hindi', provider: 'Beta', providerId: 'beta' }),
    fakeStream({ url: 'https://x/1080a', height: 1080, language: 'Hindi', provider: 'Alpha', providerId: 'alpha' }),
  ], { minQuality: 720, providers: FAKE_PROVIDERS });
  assert.deepStrictEqual(out.map(function (s) { return s.url; }), [
    'https://x/4k',
    'https://x/1080a',
    'https://x/1080b',
    'https://x/720',
  ]);
});
test('result limit applies after sorting', function () {
  const out = finalize.finalizeStreams([
    fakeStream({ url: 'https://x/720', height: 720 }),
    fakeStream({ url: 'https://x/1080', height: 1080 }),
  ], { minQuality: 720, resultLimit: 1, providers: FAKE_PROVIDERS });
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].url, 'https://x/1080');
});
test('quality bucket maps heights', function () {
  assert.strictEqual(finalize.qualityBucket(fakeStream({ height: 2160 })), '2160');
  assert.strictEqual(finalize.qualityBucket(fakeStream({ height: 1440 })), '1440');
  assert.strictEqual(finalize.qualityBucket(fakeStream({ height: 1080 })), '1080');
  assert.strictEqual(finalize.qualityBucket(fakeStream({ height: 900 })), 'auto');
  assert.strictEqual(finalize.qualityBucket(fakeStream({ height: 480 })), 'below');
  assert.strictEqual(finalize.qualityBucket(fakeStream({ height: 0 })), 'unknown');
});
test('known below-720 streams are always hidden', function () {
  const out = finalize.finalizeStreams([
    fakeStream({ url: 'https://x/480', height: 480 }),
    fakeStream({ url: 'https://x/576', height: 576 }),
    fakeStream({ url: 'https://x/720', height: 720 }),
  ], { providers: FAKE_PROVIDERS });
  assert.deepStrictEqual(out.map(function (s) { return s.url; }), ['https://x/720']);
});
test('quality order decides ranking', function () {
  const streams = [
    fakeStream({ url: 'https://x/4k', height: 2160 }),
    fakeStream({ url: 'https://x/1080', height: 1080 }),
    fakeStream({ url: 'https://x/720', height: 720 }),
    fakeStream({ url: 'https://x/auto', height: 900 }),
    fakeStream({ url: 'https://x/unknown', height: 0 }),
  ];
  const out = finalize.finalizeStreams(streams, {
    qualityOrder: ['720', 'unknown', 'auto', '1080', '1440', '2160'],
    providers: FAKE_PROVIDERS,
  });
  assert.deepStrictEqual(out.map(function (s) { return s.url; }), [
    'https://x/720',
    'https://x/unknown',
    'https://x/auto',
    'https://x/1080',
    'https://x/4k',
  ]);
});
test('disabled quality is hidden', function () {
  const out = finalize.finalizeStreams([
    fakeStream({ url: 'https://x/1080', height: 1080 }),
    fakeStream({ url: 'https://x/unknown', height: 0 }),
    fakeStream({ url: 'https://x/720', height: 720 }),
  ], {
    qualityOrder: ['720'],
    providers: FAKE_PROVIDERS,
  });
  assert.deepStrictEqual(out.map(function (s) { return s.url; }), ['https://x/720']);
});
test('auto catches other heights and can be disabled', function () {
  const streams = [
    fakeStream({ url: 'https://x/900', height: 900 }),
    fakeStream({ url: 'https://x/1080', height: 1080 }),
  ];
  const enabled = finalize.finalizeStreams(streams, {
    qualityOrder: ['2160', '1440', '1080', '720', 'auto', 'unknown'],
    providers: FAKE_PROVIDERS,
  });
  assert.deepStrictEqual(enabled.map(function (s) { return s.url; }), ['https://x/1080', 'https://x/900']);
  const hidden = finalize.finalizeStreams(streams, {
    qualityOrder: ['2160', '1440', '1080', '720', 'unknown'],
    providers: FAKE_PROVIDERS,
  });
  assert.deepStrictEqual(hidden.map(function (s) { return s.url; }), ['https://x/1080']);
});
test('quality preference outranks language preference', function () {
  const streams = [
    fakeStream({ url: 'https://x/4k-english', height: 2160, language: 'English' }),
    fakeStream({ url: 'https://x/1080-hindi', height: 1080, language: 'Hindi' }),
    fakeStream({ url: 'https://x/720-hindi', height: 720, language: 'Hindi' }),
  ];
  const out = finalize.finalizeStreams(streams, {
    languageOrder: ['Hindi', 'English'],
    providers: FAKE_PROVIDERS,
  });
  assert.deepStrictEqual(out.map(function (s) { return s.url; }), [
    'https://x/4k-english',
    'https://x/1080-hindi',
    'https://x/720-hindi',
  ]);
});
test('quality order still outranks language when reordered', function () {
  const streams = [
    fakeStream({ url: 'https://x/4k-english', height: 2160, language: 'English' }),
    fakeStream({ url: 'https://x/720-hindi', height: 720, language: 'Hindi' }),
  ];
  const out = finalize.finalizeStreams(streams, {
    qualityOrder: ['720', '1080', '1440', '2160', 'auto', 'unknown'],
    languageOrder: ['Hindi', 'English'],
    providers: FAKE_PROVIDERS,
  });
  assert.deepStrictEqual(out.map(function (s) { return s.url; }), [
    'https://x/720-hindi',
    'https://x/4k-english',
  ]);
});
test('language preference decides ties inside a quality bucket', function () {
  const streams = [
    fakeStream({ url: 'https://x/english', height: 1080, language: 'English' }),
    fakeStream({ url: 'https://x/tamil', height: 1080, language: 'Tamil' }),
    fakeStream({ url: 'https://x/hindi', height: 1080, language: 'Hindi' }),
  ];
  const out = finalize.finalizeStreams(streams, {
    languageOrder: ['Tamil', 'Hindi', 'English'],
    providers: FAKE_PROVIDERS,
  });
  assert.deepStrictEqual(out.map(function (s) { return s.url; }), [
    'https://x/tamil',
    'https://x/hindi',
    'https://x/english',
  ]);
});
test('strict language filter keeps unlabelled streams', function () {
  const streams = [
    fakeStream({ url: 'https://x/hindi', height: 1080, language: 'Hindi' }),
    fakeStream({ url: 'https://x/tamil', height: 1080, language: 'Tamil' }),
    fakeStream({ url: 'https://x/unlabelled', height: 1080, language: '' }),
  ];
  const out = finalize.finalizeStreams(streams, {
    languageOrder: ['Hindi'],
    langStrict: true,
    providers: FAKE_PROVIDERS,
  });
  assert.deepStrictEqual(out.map(function (s) { return s.url; }), [
    'https://x/hindi',
    'https://x/unlabelled',
  ]);
});


section('html');
test('blocks extracts nested download-item blocks', function () {
  const markup =
    '<div class="download-item">' +
    '<div class="download-header">Inception 2160p</div>' +
    '<div class="inner"><a href="https://greenmotors.club/?id=abc">Download HubDrive</a>' +
    '<a href="https://greenmotors.club/?id=def">Download HubCloud</a></div>' +
    '</div>';
  const blocks = html.blocks(markup, 'div', 'download-item');
  assert.strictEqual(blocks.length, 1);
  assert.ok(blocks[0].inner.indexOf('greenmotors') >= 0);
});
test('anchors parse href/text', function () {
  const anchors = html.anchors('<a href="https://x.com/a" class="btn">Download File [10 GB]</a>');
  assert.strictEqual(anchors.length, 1);
  assert.strictEqual(anchors[0].href, 'https://x.com/a');
  assert.strictEqual(anchors[0].text, 'Download File [10 GB]');
});
test('orderedTokens keeps document order', function () {
  const tokens = html.orderedTokens(
    '<h2>1080p</h2><a href="https://vcloud.xyz/abc123">Download</a>' +
    '<h3>720p</h3><a href="https://vcloud.xyz/def456">Server 1</a>'
  );
  assert.strictEqual(tokens.length, 4);
  assert.strictEqual(tokens[0].kind, 'heading');
  assert.strictEqual(tokens[1].kind, 'anchor');
});

section('settings');
test('defaults', function () {
  globalThis.SCRAPER_SETTINGS = undefined;
  const s = settings.getSettings();
  assert.deepStrictEqual(s.qualityOrder, ['2160', '1440', '1080', '720', 'auto', 'unknown']);
  assert.deepStrictEqual(s.qualityOff, []);
  assert.strictEqual(s.resultLimit, 0);
  assert.strictEqual(s.includeDash, true);
  assert.strictEqual(s.probeQuality, false);
  assert.strictEqual(s.hideNonSeekable, false);
  assert.strictEqual(s.minSize, '0');
  assert.strictEqual(s.maxSize, '0');
  assert.strictEqual(s.requestTimeout, 7);
});
test('size limits are normalized to whole GB choices', function () {
  globalThis.SCRAPER_SETTINGS = JSON.stringify({ minSize: '2', maxSize: '0.5' });
  const s = settings.getSettings();
  assert.strictEqual(s.minSize, '2');
  assert.strictEqual(s.maxSize, '0');
  globalThis.SCRAPER_SETTINGS = undefined;
});
test('hideNonSeekable setting is normalized', function () {
  globalThis.SCRAPER_SETTINGS = JSON.stringify({ hideNonSeekable: 'true' });
  assert.strictEqual(settings.getSettings().hideNonSeekable, true);
  globalThis.SCRAPER_SETTINGS = undefined;
});
test('legacy minQuality migrate', function () {
  globalThis.SCRAPER_SETTINGS = JSON.stringify({ minQuality: '1080' });
  const s = settings.getSettings();
  assert.deepStrictEqual(s.qualityOrder, ['2160', '1440', '1080', 'unknown']);
  assert.deepStrictEqual(s.qualityOff, ['720', 'auto']);
});
test('quality order is sanitized and reordered', function () {
  globalThis.SCRAPER_SETTINGS = JSON.stringify({
    qualityOrder: ['1080', 'nope', '2160', '2160'],
    qualityOff: ['720'],
  });
  const s = settings.getSettings();
  assert.deepStrictEqual(s.qualityOrder, ['1080', '2160', '1440', 'auto', 'unknown']);
  assert.deepStrictEqual(s.qualityOff, ['720']);
});
test('at least one quality stays enabled', function () {
  globalThis.SCRAPER_SETTINGS = JSON.stringify({
    qualityOrder: ['1080', '720'],
    qualityOff: ['1080', '720', '1440', '2160', 'auto', 'unknown'],
  });
  const s = settings.getSettings();
  assert.deepStrictEqual(s.qualityOrder, ['1080']);
});
test('override', function () {
  globalThis.SCRAPER_SETTINGS = JSON.stringify({
    minQuality: '1080',
    resultLimit: '20',
    includeDash: false,
  });
  const s = settings.getSettings();
  assert.deepStrictEqual(s.qualityOrder, ['2160', '1440', '1080', 'unknown']);
  assert.strictEqual(s.resultLimit, 20);
  assert.strictEqual(s.includeDash, false);
});
test('onSettings shape', function () {
  const layout = settings.onSettings();
  assert.ok(Array.isArray(layout));
  const keys = layout.filter(function (item) { return item.key; }).map(function (item) { return item.key; });
  ['resultLimit', 'requestTimeout', 'probeQuality', 'includeDash', 'streamStyle', 'debug'].forEach(function (key) {
    assert.ok(keys.indexOf(key) >= 0, 'missing key ' + key);
  });
  assert.strictEqual(typeof settings.onSettings, 'function');
});

section('http');
test('request honors its deadline', async function () {
  const original = globalThis.fetch;
  globalThis.fetch = function (url, init) {
    return new Promise(function (resolve, reject) {
      if (init && init.signal && typeof init.signal.addEventListener === 'function') {
        init.signal.addEventListener('abort', function () {
          reject(new Error('aborted'));
        });
      }
    });
  };
  try {
    const res = await http.request('https://example.invalid', { timeoutMs: 30 });
    assert.strictEqual(res.ok, false);
  } finally {
    globalThis.fetch = original;
  }
});
test('external abort signal cancels a request', async function () {
  const original = globalThis.fetch;
  globalThis.fetch = function (url, init) {
    return new Promise(function (resolve, reject) {
      if (init && init.signal && typeof init.signal.addEventListener === 'function') {
        init.signal.addEventListener('abort', function () {
          reject(new Error('aborted'));
        });
      }
    });
  };
  const controller = new AbortController();
  try {
    const pending = http.request('https://example.invalid', { timeoutMs: 5000, signal: controller.signal });
    setTimeout(function () {
      controller.abort();
    }, 10);
    const res = await pending;
    assert.strictEqual(res.ok, false);
  } finally {
    globalThis.fetch = original;
  }
});
test('firstSuccess uses the first valid result and tolerates failures', async function () {
  const slow = new Promise(function (resolve) { setTimeout(function () { resolve('slow'); }, 60); });
  assert.strictEqual(await http.firstSuccess([slow, Promise.resolve('fast')], function (v) { return v === 'fast'; }), 'fast');
  assert.strictEqual(await http.firstSuccess([Promise.resolve('bad'), Promise.reject(new Error('down'))], function (v) { return v === 'ok'; }), null);
  assert.strictEqual(await http.firstSuccess([], function () { return true; }), null);
});
test('truncate reads only the requested leading bytes', async function () {
  const original = globalThis.fetch;
  globalThis.fetch = function () {
    return Promise.resolve(new Response('0123456789', { status: 200, headers: { 'content-type': 'text/plain' } }));
  };
  try {
    const res = await http.request('https://example.com/big', { maxBytes: 4, truncate: true });
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.text, '0123');
    const capped = await http.request('https://example.com/big', { maxBytes: 4 });
    assert.strictEqual(capped.ok, false);
  } finally {
    globalThis.fetch = original;
  }
});
test('provider egress proxy stays off unless configured', async function () {
  assert.strictEqual(typeof http.proxyEnabled, 'function');
  assert.strictEqual(http.proxyEnabled(), !!(process.env.EGRESS_PROXY_URL || '').trim());
});
test('egress proxy host patterns match globs and plain domains', async function () {
  const pats = http._test.compileProxyHosts('vcloud.*, example.com, .ignored.org');
  assert.strictEqual(http._test.matchesAnyProxyHost('vcloud.my', pats), true);
  assert.strictEqual(http._test.matchesAnyProxyHost('vcloud.xyz', pats), true);
  assert.strictEqual(http._test.matchesAnyProxyHost('VCLOUD.MY', pats), true);
  assert.strictEqual(http._test.matchesAnyProxyHost('www.example.com', pats), true);
  assert.strictEqual(http._test.matchesAnyProxyHost('example.com', pats), true);
  assert.strictEqual(http._test.matchesAnyProxyHost('sub.ignored.org', pats), true);
  assert.strictEqual(http._test.matchesAnyProxyHost('notexample.com', pats), false);
  assert.strictEqual(http._test.matchesAnyProxyHost('vegamoviez.cv', pats), false);
  assert.strictEqual(http._test.matchesAnyProxyHost('vcloud.my.evil.com', pats), false);
  assert.strictEqual(http._test.compileProxyHosts('').length, 0);
});

section('probe');
test('mediaKind classifies media containers and wrapped payloads', function () {
  const ts = new Uint8Array(1024);
  ts[0] = 0x47; ts[188] = 0x47;
  assert.strictEqual(streamProbe.mediaKind(ts), 'ts');
  assert.strictEqual(streamProbe.mediaKind(new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d])), 'mp4');
  assert.strictEqual(streamProbe.mediaKind(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x01])), 'mkv');
  assert.strictEqual(streamProbe.mediaKind(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'png');
  assert.strictEqual(streamProbe.mediaKind(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])), 'webp');
  assert.strictEqual(streamProbe.mediaKind(new TextEncoder().encode('<!DOCTYPE html><html></html>')), 'html');
  assert.strictEqual(streamProbe.mediaKind(new TextEncoder().encode('{"error":"missing"}')), 'json');
  assert.strictEqual(streamProbe.mediaKind(new Uint8Array([0, 1, 2, 3])), '');
});
test('verifyPlayable follows the playlist chain and rejects wrapped fragments', async function () {
  const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080\nhttps://cdn.example.com/variant.m3u8\n';
  const media = '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\nhttps://cdn.example.com/seg0\n#EXT-X-ENDLIST\n';
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const ts = new Uint8Array(1024);
  ts[0] = 0x47; ts[188] = 0x47;
  const netFor = function (bytes) {
    return {
      getText: async function (url) {
        return /variant/.test(url) ? media : master;
      },
      request: async function (url) {
        return { ok: true, status: 206, url: url, headers: null, text: '', bytes: bytes };
      },
    };
  };
  assert.strictEqual(
    await streamProbe.verifyPlayable(netFor(png), 'https://cdn.example.com/master.m3u8', {}, { timeoutMs: 1000 }),
    false
  );
  assert.strictEqual(
    await streamProbe.verifyPlayable(netFor(ts), 'https://cdn.example.com/master.m3u8', {}, { timeoutMs: 1000 }),
    true
  );
  const deadNet = {
    getText: async function (url) { return /variant/.test(url) ? media : master; },
    request: async function (url) { return { ok: false, status: 0, url: url, headers: null, text: '', error: 'timeout' }; },
  };
  assert.strictEqual(
    await streamProbe.verifyPlayable(deadNet, 'https://cdn.example.com/master.m3u8', {}, { timeoutMs: 1000 }),
    null
  );
});

section('hdhub');
test('streamPath builds movie and tv paths from ids without metadata', async function () {
  assert.strictEqual(await hdhub._test.streamPath({ type: 'movie', tmdbId: 27205 }), 'tmdb:27205');
  assert.strictEqual(
    await hdhub._test.streamPath({ type: 'tv', tmdbId: 1399, season: 2, episode: 3 }),
    'tmdb:1399:2:3'
  );
  assert.strictEqual(await hdhub._test.streamPath({ type: 'movie', imdbId: 'tt1375666' }), 'tt1375666');
  assert.strictEqual(
    await hdhub._test.streamPath({ type: 'tv', imdbId: 'tt0944947', season: 1, episode: 5 }),
    'tt0944947:1:5'
  );
});
test('streamPath falls back to metadata only when no id exists', async function () {
  const meta = { id: 27205, imdbId: 'tt1375666' };
  assert.strictEqual(
    await hdhub._test.streamPath({ type: 'movie', meta: meta, metaPromise: Promise.resolve(meta) }),
    'tt1375666'
  );
});
test('isFilePage rejects dead file-host links but keeps direct media', function () {
  assert.strictEqual(hdhub._test.isFilePage('https://hubdrive.blog/file/47594547667'), true);
  assert.strictEqual(hdhub._test.isFilePage('https://pixel.hubcloud.mov/?id=abc'), true);
  assert.strictEqual(hdhub._test.isFilePage('https://cdn.example.com/video.m3u8'), false);
});
test('sourceOf tags the actual source site', function () {
  assert.strictEqual(hdhub._test.sourceOf('4KHDHub 4K'), '4KHDHub');
  assert.strictEqual(hdhub._test.sourceOf('HdHub 2160p'), 'HdHub4u');
  assert.strictEqual(hdhub._test.sourceOf('Movie.2010.2160p-HDHub4u.Ms.mkv'), 'HdHub4u');
  assert.strictEqual(
    hdhub._test.sourceOf('4KHDHub 1080p Movie.HDHub4u.Tv.mkv\npixeldrain | 4KHDHub'),
    '4KHDHub'
  );
  assert.strictEqual(
    hdhub._test.sourceOf('HdHub 1080p\n10Gbps Download Only | HdHub'),
    'HdHub4u'
  );
});
test('audioLabel reads declared audio names only', function () {
  assert.strictEqual(
    hdhub._test.audioLabel('Inception (2010) 1080p BluRay [Hindi DDP 5.1 + English DTS-HD MA 5.1] x264'),
    'Hindi, English'
  );
  assert.strictEqual(
    hdhub._test.audioLabel('Movie.2023.2160p.BluRay.Hindi.DD5.1-English.5.1.x265-HDHub4u.Ms.mkv'),
    'Hindi, English'
  );
  assert.strictEqual(hdhub._test.audioLabel('Movie.2023.1080p.HEVC [Hindi + English] ESub.mkv'), 'Hindi, English');
  assert.strictEqual(
    hdhub._test.audioLabel('Show S01E01 2160p [Hindi-Tamil-Telugu NF DDP 5.1 + Eng DDP 5.1] x264'),
    'Hindi, Tamil, Telugu, English'
  );
  assert.strictEqual(hdhub._test.audioLabel('Movie.2023.2160p.NF.WEB-DL.MULTi.DDP5.1.HDR'), 'Multi');
  assert.strictEqual(hdhub._test.audioLabel('Movie.2023.1080p.WEB-DL.x264'), '');
});

section('vidrift');
test('vidriftStreams builds stream objects from orionStreams', function () {
  const meta = {
    orionStreams: [
      { name: 'Orion · Hindi', url: '/api/orion/a/master.m3u8', rungs: [{ width: 1920, height: 1080 }, { width: 1280, height: 720 }], subtitleListUrl: '/api/orion/a/subtitles.json' },
      { name: 'Orion · Original', url: '/api/orion/b/master.m3u8', rungs: [{ width: 854, height: 480 }] },
    ],
    evionUrl: '',
  };
  const out = vidrift._test.vidriftStreams(meta);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].url, 'https://embed.vidrift.net/api/orion/a/master.m3u8');
  assert.strictEqual(out[0].type, 'hls');
  assert.strictEqual(out[0].height, 1080);
  assert.strictEqual(out[0].quality, '1080p');
  assert.strictEqual(out[0].language, 'Hindi');
  assert.strictEqual(out[0]._subtitleListUrl, '/api/orion/a/subtitles.json');
});
test('sourceStreams derives height from the url segment and drops 480p', function () {
  const out = vidrift._test.sourceStreams({ maxRes: 720, streams: [
    { name: 'Multi-audio', url: '/480/index_287.m3u8' },
    { name: 'Multi-audio', url: '/720/index_287.m3u8' },
  ] });
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].height, 720);
  assert.strictEqual(out[0].language, 'Multi');
});
test('vidriftLabel reads declared multi-audio names', function () {
  assert.strictEqual(vidrift._test.vidriftLabel('Multi-audio'), 'Multi');
  assert.strictEqual(vidrift._test.vidriftLabel('Orion · Tamil'), 'Tamil');
});
test('vidriftStreams falls back to evionUrl', function () {
  const meta = { orionStreams: [], evionUrl: 'https://cdn.example.com/master.m3u8' };
  const out = vidrift._test.vidriftStreams(meta);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].url, 'https://cdn.example.com/master.m3u8');
});
test('vidriftStreams returns nothing for empty meta', function () {
  assert.strictEqual(vidrift._test.vidriftStreams({}).length, 0);
});
test('vidrift streams carry their sub-provider label', function () {
  const orion = vidrift._test.vidriftStreams({
    orionStreams: [{ name: 'Orion · Hindi', url: '/api/orion/a/master.m3u8', rungs: [{ width: 1920, height: 1080 }] }],
    evionUrl: '',
  });
  assert.strictEqual(orion[0].server, 'Orion');
  const evion = vidrift._test.vidriftStreams({ orionStreams: [], evionUrl: 'https://cdn.example.com/master.m3u8' });
  assert.strictEqual(evion[0].server, 'Evion');
  const sourced = vidrift._test.sourceStreams({ streams: [
    { name: 'Multi-audio', url: '/720/index_287.m3u8' },
  ] }, 'Titan');
  assert.strictEqual(sourced[0].server, 'Titan');
});
test('vidrift bigbangUrls reads direct masters in order and dedupes', function () {
  const out = vidrift._test.bigbangUrls({
    bigbangUrl: 'https://cdn.example.com/a/index.m3u8',
    bigbangFallback: 'https://cdn.example.com/a/index.m3u8?cdn=b',
    bigbangLast: 'https://cdn.example.com/a/index.m3u8',
  });
  assert.deepStrictEqual(out, [
    'https://cdn.example.com/a/index.m3u8',
    'https://cdn.example.com/a/index.m3u8?cdn=b',
  ]);
  assert.deepStrictEqual(vidrift._test.bigbangUrls({}), []);
  assert.deepStrictEqual(vidrift._test.bigbangUrls({ bigbangUrl: '/relative.m3u8' }), []);
});

section('moviebox');
test('seasonEndOf', function () {
  assert.strictEqual(moviebox._test.seasonEndOf('Show S1'), 1);
  assert.strictEqual(moviebox._test.seasonEndOf('Show S1-S2'), 2);
  assert.strictEqual(moviebox._test.seasonEndOf('Show'), 0);
});
test('matchSubjects exact title', function () {
  const items = [
    { subjectId: '1', title: 'Inception (2010)' },
    { subjectId: '2', title: 'Inception 2' },
    { subjectId: '3', title: 'Other Movie' },
    { subjectId: '4', title: 'Inception [Hindi]', corner: 'Hindi' },
  ];
  const subjects = moviebox._test.matchSubjects(items, 'Inception', 'movie', 1);
  assert.strictEqual(subjects.length, 2);
  assert.strictEqual(subjects[0].id, '1');
  assert.strictEqual(subjects[1].id, '4');
  assert.strictEqual(subjects[1].language, 'Hindi');
});
test('matchSubjects keeps bracketed titles', function () {
  const items = [{ subjectId: '5', title: '[REC] (2007)' }];
  const subjects = moviebox._test.matchSubjects(items, '[REC]', 'movie', 1);
  assert.strictEqual(subjects.length, 1);
});
test('declaredAudio reads declared tags', function () {
  assert.strictEqual(moviebox._test.declaredAudio({ corner: 'Hindi' }, 'Inception [Hindi]'), 'Hindi');
  assert.strictEqual(moviebox._test.declaredAudio({ corner: '' }, 'Inception'), '');
  assert.strictEqual(moviebox._test.declaredAudio({ corner: '' }, 'Inception - Telugu'), 'Telugu');
});
test('sizeLabel formats bytes', function () {
  assert.strictEqual(moviebox._test.sizeLabel('1657124945'), '1.54 GB');
  assert.strictEqual(moviebox._test.sizeLabel('937454633'), '894 MB');
  assert.strictEqual(moviebox._test.sizeLabel('1.5 GB'), '1.5GB');
  assert.strictEqual(moviebox._test.sizeLabel(''), '');
});
test('streamHeight reads resolutions', function () {
  assert.strictEqual(moviebox._test.streamHeight({ resolutions: '1080' }), 1080);
  assert.strictEqual(moviebox._test.streamHeight({ resolution: '1920x1080' }), 1080);
  assert.strictEqual(moviebox._test.streamHeight({ resolution: '1920x800' }), 1080);
  assert.strictEqual(moviebox._test.streamHeight({}), 0);
});
test('cloudFrontCookie filters blanks', function () {
  const cookie = moviebox._test.cloudFrontCookie('CloudFront-Policy="abc"; CloudFront-Signature=""; CloudFront-Key-Pair-Id="k1"');
  assert.ok(cookie.indexOf('CloudFront-Policy="abc"') >= 0);
  assert.ok(cookie.indexOf('CloudFront-Signature') < 0);
});
test('isNoticeUrl', function () {
  assert.strictEqual(moviebox._test.isNoticeUrl('https://macdn.aoneroom.com/other/notice'), true);
  assert.strictEqual(moviebox._test.isNoticeUrl('https://cdn.example.com/v.mpd'), false);
});
test('matchSubjects respects media type', function () {
  const items = [
    { subjectId: '10', title: 'Show', subjectType: 2 },
    { subjectId: '11', title: 'Show', subjectType: 1 },
  ];
  const movies = moviebox._test.matchSubjects(items, 'Show', 'movie', 1);
  assert.deepStrictEqual(movies.map(function (s) { return s.id; }), ['11']);
  const shows = moviebox._test.matchSubjects(items, 'Show', 'tv', 1);
  assert.deepStrictEqual(shows.map(function (s) { return s.id; }), ['10']);
});
test('combinedSubjects merges web and mobile rows', function () {
  const refs = moviebox._test.combinedSubjects(
    [{ subjectId: '7', title: 'Movie', subjectType: 1, detailPath: 'movie-abc' }],
    [{ subjectId: '7', title: 'Movie [Hindi]', subjectType: 1, corner: 'Hindi' }],
    ['Movie'],
    'movie'
  );
  assert.strictEqual(refs.length, 1);
  assert.strictEqual(refs[0].web, true);
  assert.strictEqual(refs[0].mobile, true);
  assert.strictEqual(refs[0].detailPath, 'movie-abc');
  assert.strictEqual(refs[0].language, 'Hindi');
});
test('combinedSubjects merges season ranges across web and mobile rows', function () {
  const refs = moviebox._test.combinedSubjects(
    [{ subjectId: '20', title: 'Breaking Bad S1', subjectType: 2 }],
    [{ subjectId: '20', title: 'Breaking Bad S1-S5', subjectType: 2 }],
    ['Breaking Bad'],
    'tv'
  );
  assert.strictEqual(refs.length, 1);
  assert.strictEqual(refs[0].seasonStart, 1);
  assert.strictEqual(refs[0].seasonEnd, 5);
  const onlyMobile = moviebox._test.combinedSubjects(
    [],
    [{ subjectId: '21', title: 'Show S2-S3', subjectType: 2 }],
    ['Show'],
    'tv'
  );
  assert.strictEqual(onlyMobile[0].seasonStart, 2);
  assert.strictEqual(onlyMobile[0].seasonEnd, 3);
});
test('mobileCanonicalUrl sorts query pairs', function () {
  assert.strictEqual(
    moviebox._test.mobileCanonicalUrl('https://api.example.com/p?b=2&a=1'),
    '/p?a=1&b=2'
  );
});
test('mobileSignature carries schema version', function () {
  const sig = moviebox._test.mobileSignature('GET', 'https://api.example.com/p?a=1', 1700000000000);
  const parts = sig.split('|');
  assert.strictEqual(parts[0], '1700000000000');
  assert.strictEqual(parts[1], '2');
  assert.ok(parts[2].length > 10);
});
test('mobileSignature signs the body', function () {
  const withBody = moviebox._test.mobileSignature('POST', 'https://api.example.com/p?a=1', 1700000000000, '{"keyword":"x"}');
  const withoutBody = moviebox._test.mobileSignature('POST', 'https://api.example.com/p?a=1', 1700000000000, '');
  assert.notStrictEqual(withBody, withoutBody);
  assert.strictEqual(withBody.split('|')[0], '1700000000000');
});
test('matchSubjects strips bracket qualifiers', function () {
  const items = [
    { subjectId: '9', title: 'Spider-Man: Brand New Day[Hindi] [Full movie]' },
    { subjectId: '10', title: 'Some Movie [CAM]' },
  ];
  const subjects = moviebox._test.matchSubjects(items, 'Spider-Man: Brand New Day', 'movie', 1);
  assert.strictEqual(subjects.length, 1);
  assert.strictEqual(subjects[0].id, '9');
  assert.strictEqual(subjects[0].language, 'Hindi');
  const cam = moviebox._test.matchSubjects(items, 'Some Movie', 'movie', 1);
  assert.strictEqual(cam.length, 1);
  assert.strictEqual(cam[0].id, '10');
});
test('mobileLanguage reads declared dub rows', function () {
  const detail = {
    language: 'English',
    dubs: [
      { subjectId: '1', lanName: 'Original Audio', lanCode: 'en', original: true },
      { subjectId: '2', lanName: 'Hindi dub', lanCode: 'hi' },
    ],
  };
  assert.strictEqual(moviebox._test.mobileLanguage(detail, '1'), 'English');
  assert.strictEqual(moviebox._test.mobileLanguage(detail, '2'), 'Hindi');
  assert.strictEqual(moviebox._test.mobileLanguage(detail, '3'), '');
});
test('mobileStreamsFromDetail keeps only unlocked hd rungs', function () {
  const detail = {
    language: 'English',
    dubs: [{ subjectId: '1', lanName: 'Original Audio', original: true }],
    resourceDetectors: [{
      resolutionList: [
        { resolution: 480, resourceLink: 'https://cdn.example.com/480.mp4' },
        { resolution: 720, resourceLink: 'https://cdn.example.com/720.mp4', size: '1073741824' },
        { resolution: 1080, resourceLink: 'https://macdn.aoneroom.com/other/notice.mp4' },
        { resolution: 2160, resourceLink: 'https://cdn.example.com/2160.mp4', requireMemberType: 1 },
      ],
    }],
  };
  const out = moviebox._test.mobileStreamsFromDetail(detail, { id: '1', language: '' });
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].height, 720);
  assert.strictEqual(out[0].quality, '720p');
  assert.strictEqual(out[0].language, 'English');
  assert.strictEqual(out[0].size, '1 GB');
  assert.strictEqual(out[0].type, 'mp4');
});
test('searchMobile uses HTTP/1.1 first (HTTP/2 signature is rejected)', async function () {
  const userHeader = { get: function (name) { return name === 'x-user' ? '{"token":"tok"}' : ''; } };
  const calls = { http1: 0, h2: 0 };
  const net = {
    request: async function (url) {
      calls.http1 += 1;
      if (url.indexOf('tab-operating') >= 0) {
        return { status: 200, ok: true, text: '{}', headers: userHeader };
      }
      return {
        status: 200, ok: true, headers: {},
        text: JSON.stringify({ data: { items: [{ subjectId: '42', title: 'Dune: Part Two' }] } }),
      };
    },
    requestH2: async function () {
      calls.h2 += 1;
      return { status: 407, ok: false, text: '{"code":407}', headers: {} };
    },
  };
  const ctx = { http: net, timeoutMs: 5000, deadline: Date.now() + 5000, log: function () {} };
  const items = await moviebox._test.searchMobile(ctx, 'Dune: Part Two');
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].subjectId, '42');
  assert.strictEqual(calls.h2, 0);
});
test('searchMobile falls back to HTTP/2 when HTTP/1.1 fails', async function () {
  const userHeader = { get: function (name) { return name === 'x-user' ? '{"token":"tok"}' : ''; } };
  const calls = { http1: 0, h2: 0 };
  const net = {
    request: async function (url) {
      calls.http1 += 1;
      if (url.indexOf('tab-operating') >= 0) {
        return { status: 200, ok: true, text: '{}', headers: userHeader };
      }
      return { status: 407, ok: false, text: '{"code":407}', headers: {} };
    },
    requestH2: async function () {
      calls.h2 += 1;
      return {
        status: 200, ok: true, headers: {},
        text: JSON.stringify({ data: { items: [{ subjectId: '7', title: 'Game of Thrones S1' }] } }),
      };
    },
  };
  const ctx = { http: net, timeoutMs: 5000, deadline: Date.now() + 5000, log: function () {} };
  const items = await moviebox._test.searchMobile(ctx, 'Game of Thrones');
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].subjectId, '7');
  assert.ok(calls.h2 >= 1);
});

section('hub4k');
test('hubParseCards', function () {
  const markup =
    '<div class="card-grid"><a href="/inception-movie-509/" class="movie-card" aria-label="Inception details">' +
    '<img src="x.jpg" alt="Inception"></a></div>';
  const cards = hub4k._test.hubParseCards(markup, 'https://4khdhub.one');
  assert.strictEqual(cards.length, 1);
  assert.strictEqual(cards[0].title, 'Inception');
  assert.strictEqual(cards[0].url, 'https://4khdhub.one/inception-movie-509/');
});
test('hub4kItems extracts title/size/langs/gateways', function () {
  const markup =
    '<div class="download-item">' +
    '<div class="download-header"><div class="flex-1">Inception (2160p BluRay REMUX) ' +
    '<code><span class="badge">65.95 GB</span> <span class="badge">Hindi, English</span></code></div></div>' +
    '<div><a href="https://greenmotors.club/?id=abc">Download HubDrive</a>' +
    '<a href="https://greenmotors.club/?id=def">Download HubCloud</a></div>' +
    '</div>';
  const items = hub4k._test.hub4kItems(markup);
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].size, '65.95GB');
  assert.strictEqual(items[0].languages, 'Hindi, English');
  assert.strictEqual(items[0].gatewayUrls.length, 2);
  assert.strictEqual(items[0].gatewayUrls[0], 'https://greenmotors.club/?id=def');
});
test('hub4kItems finds episode entries in season containers', function () {
  const markup =
    '<div class="season-item episode-item">' +
    '<div class="episode-content"><div class="episode-downloads">' +
    '<div class="episode-download-item">' +
    '<div class="episode-file-title">Some Show S01E01 1080p BluRay [Hindi DDP 2.0 + English DTS] File.mkv</div>' +
    '<div class="episode-file-info"><span class="badge-psa">Episode-01</span>' +
    '<span class="badge-size">12.93 GB</span></div>' +
    '<div class="episode-links"><a href="https://greenmotors.club/?id=eps1">Download HubCloud</a></div>' +
    '</div></div></div></div>';
  const items = hub4k._test.hub4kItems(markup);
  assert.strictEqual(items.length, 1);
  assert.ok(items[0].title.indexOf('S01E01') >= 0);
  assert.ok(items[0].languages.indexOf('Hindi') >= 0);
  assert.ok(items[0].languages.indexOf('English') >= 0);
  assert.strictEqual(items[0].gatewayUrls[0], 'https://greenmotors.club/?id=eps1');
  assert.strictEqual(util.episodeMatches(items[0].title, 1, 1), true);
});
test('hubLangOf', function () {
  assert.strictEqual(hub4k._test.hubLangOf('Hindi'), 'Hindi');
  assert.strictEqual(hub4k._test.hubLangOf('Hindi, English'), 'Multi');
  assert.strictEqual(hub4k._test.hubLangOf('Tamil'), 'Tamil');
});

section('netmirror');
test('streamsOf parses embed streams and resolution', function () {
  const root = { ok: true, streams: [{ url: 'https://cdn.example.com/a.mp4?x=1', resolution: 1080, size: 2414667149 }] };
  const out = netmirror._test.streamsOf(root, 'Hindi');
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].height, 1080);
  assert.strictEqual(out[0].language, 'Hindi');
  assert.strictEqual(out[0].size, '2.25 GB');
  assert.strictEqual(out[0].type, 'mp4');
});
test('streamsOf falls back to mp4 field and rejects bad roots', function () {
  const root = { ok: true, mp4: 'https://cdn.example.com/b.mp4', resolution: 720 };
  assert.strictEqual(netmirror._test.streamsOf(root, '').length, 1);
  assert.strictEqual(netmirror._test.streamsOf({ ok: false }, '').length, 0);
  assert.strictEqual(netmirror._test.streamsOf(null, '').length, 0);
  assert.strictEqual(netmirror._test.streamsOf('<meta name="viewport">', '').length, 0);
});
test('parseJson rejects interstitial html', function () {
  assert.strictEqual(netmirror._test.parseJson('<meta name="x">'), null);
  assert.deepStrictEqual(netmirror._test.parseJson('{"ok":true}'), { ok: true });
});
test('captionsOf resolves relative urls against the base', function () {
  const root = { captions: [{ lang: 'en', name: 'English', url: '/api/proxy/video?url=enc' }] };
  const out = netmirror._test.captionsOf(root);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].url, 'https://netmirror.film/api/proxy/video?url=enc');
  assert.strictEqual(out[0].lang, 'en');
});
test('dubLabel maps dub suffixes to canonical languages', function () {
  assert.strictEqual(netmirror._test.dubLabel('Hindi dub', false), 'Hindi');
  assert.strictEqual(netmirror._test.dubLabel('Telugu dub', false), 'Telugu');
  assert.strictEqual(netmirror._test.dubLabel('Arabic sub', false), null);
  assert.strictEqual(netmirror._test.dubLabel('Default', false), null);
  assert.strictEqual(netmirror._test.dubLabel('Default', true), 'Original');
  assert.strictEqual(netmirror._test.dubLabel('esla dub', false), null);
});
test('streamsOf drops known streams below 720p', function () {
  const root = { ok: true, streams: [
    { url: 'https://cdn.example.com/low.mp4', resolution: 480 },
    { url: 'https://cdn.example.com/hd.mp4', resolution: 720 },
  ] };
  const out = netmirror._test.streamsOf(root, '');
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].url, 'https://cdn.example.com/hd.mp4');
});
test('streamsOf normalizes width-height resolutions', function () {
  const root = { ok: true, streams: [
    { url: 'https://cdn.example.com/letterboxed.mp4', resolution: '1920x800', size: 900000000 },
  ] };
  const out = netmirror._test.streamsOf(root, '');
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].height, 1080);
  assert.strictEqual(out[0].quality, '1080p');
});
test('streamsOf does not emit below-720p mp4 fallback', function () {
  const root = { ok: true, streams: [{ url: 'https://cdn.example.com/low.mp4', resolution: 480 }], mp4: 'https://cdn.example.com/low.mp4', resolution: 480 };
  assert.strictEqual(netmirror._test.streamsOf(root, '').length, 0);
});
test('streamsOf drops tiny declared-size preview clips and never relabels them via fallback', function () {
  const preview = { ok: true, streams: [{ url: 'https://cdn.example.com/preview.mp4', resolution: 1080, size: 824720 }], mp4: 'https://cdn.example.com/preview.mp4', resolution: 1080 };
  assert.strictEqual(netmirror._test.streamsOf(preview, '').length, 0);
  const relabelled = { ok: true, streams: [{ url: 'https://cdn.example.com/low.mp4', resolution: 480, size: 900000000 }], mp4: 'https://cdn.example.com/low.mp4?sign=x', resolution: 1080 };
  assert.strictEqual(netmirror._test.streamsOf(relabelled, '').length, 0);
  const real = { ok: true, streams: [{ url: 'https://cdn.example.com/real.mp4', resolution: 720, size: 500000000 }] };
  assert.strictEqual(netmirror._test.streamsOf(real, '').length, 1);
});
test('streamsOf drops unknown-height and text-size preview entries', function () {
  assert.strictEqual(netmirror._test.streamsOf({ ok: true, streams: [{ url: 'https://cdn.example.com/a.mp4' }] }, '').length, 0);
  assert.strictEqual(netmirror._test.streamsOf({ ok: true, streams: [{ url: 'https://cdn.example.com/a.mp4', resolution: 1080, size: '800 KB' }] }, '').length, 0);
  assert.strictEqual(netmirror._test.streamsOf({ ok: true, mp4: 'https://cdn.example.com/p.mp4', resolution: 1080, size: 824720 }, '').length, 0);
  assert.strictEqual(netmirror._test.streamsOf({ ok: true, mp4: 'https://cdn.example.com/p.mp4', resolution: 1080, size: 900000000 }, '').length, 1);
});
test('dubSpecs accepts a parsed variants object', function () {
  const out = netmirror._test.dubSpecs({ variants: [{ dubSubjectId: '2', language: 'Hindi dub', isOriginal: false, detailPath: 'd' }] });
  assert.deepStrictEqual(out, [{ sid: '2', dp: 'd', label: 'Hindi' }]);
});
test('resolve retries variants-tmdb independently so dubs are not lost on intercept pages', async function () {
  netmirror._test.clearTokenCache();
  let variantCalls = 0;
  const embedUrls = [];
  const fakeNet = {
    getText: async function (url) {
      if (url.indexOf('/watch-tmdb/') >= 0) {
        return '<div id="player-config" data-et="tok123"></div>';
      }
      if (url.indexOf('/api/variants-tmdb/') >= 0) {
        variantCalls += 1;
        if (variantCalls === 1) return '<html><iframe src="https://x/court-orders"></iframe></html>';
        return JSON.stringify({ ok: true, variants: [{ dubSubjectId: 'hi1', language: 'Hindi dub', isOriginal: false, detailPath: 'd-hi' }] });
      }
      embedUrls.push(url);
      if (url.indexOf('&dub=') >= 0) {
        return JSON.stringify({ ok: true, streams: [{ url: 'https://cdn.example.com/hi.mp4', resolution: 1080 }] });
      }
      return JSON.stringify({ ok: true, streams: [{ url: 'https://cdn.example.com/orig.mp4', resolution: 1080 }] });
    },
  };
  const out = await netmirror.resolve({
    http: fakeNet, type: 'movie', tmdbId: '27205', season: 0, episode: 0,
    log: function () {}, timeoutMs: 10000, deadline: Date.now() + 10000,
  });
  const hindi = out.find(function (s) { return s.language === 'Hindi'; });
  assert.ok(hindi, 'Hindi dub stream must survive a flaky variants response');
  assert.ok(variantCalls >= 2, 'variants-tmdb must be retried');
  assert.strictEqual(hindi.url, 'https://cdn.example.com/hi.mp4');
  assert.ok(embedUrls.length >= 2, 'default and dub embeds must both run');
  assert.ok(embedUrls.every(function (u) { return u.indexOf('&et=tok123') >= 0; }), 'every embed must carry the watch-page token');
});
test('embedToken reads the token from the watch page config', function () {
  assert.strictEqual(netmirror._test.embedToken('<div data-tmdbid="1" data-et="abc.def-1"></div>'), 'abc.def-1');
  assert.strictEqual(netmirror._test.embedToken('<div data-tmdbid="1"></div>'), '');
  assert.strictEqual(netmirror._test.embedToken(''), '');
  assert.strictEqual(netmirror._test.embedToken(null), '');
});
test('resolve refreshes the token once when embeds answer needToken', async function () {
  netmirror._test.clearTokenCache();
  let watchCalls = 0;
  const embedUrls = [];
  const fakeNet = {
    getText: async function (url) {
      if (url.indexOf('/watch-tmdb/') >= 0) {
        watchCalls += 1;
        return '<div id="player-config" data-et="tok' + watchCalls + '"></div>';
      }
      if (url.indexOf('/api/variants-tmdb/') >= 0) {
        return JSON.stringify({ ok: true, variants: [] });
      }
      embedUrls.push(url);
      if (url.indexOf('&et=tok1') >= 0) {
        return JSON.stringify({ ok: false, mode: 'none', noSource: true, needToken: true });
      }
      return JSON.stringify({ ok: true, streams: [{ url: 'https://cdn.example.com/a.mp4', resolution: 1080 }] });
    },
  };
  const ctx = {
    http: fakeNet, type: 'movie', tmdbId: '424242', season: 0, episode: 0,
    log: function () {}, timeoutMs: 10000, deadline: Date.now() + 10000,
  };
  const out = await netmirror.resolve(ctx);
  assert.strictEqual(out.length, 1, 'streams must survive a stale token refresh');
  assert.strictEqual(out[0].url, 'https://cdn.example.com/a.mp4');
  assert.ok(watchCalls >= 2, 'watch page must be refetched for a fresh token');
  assert.ok(embedUrls.some(function (u) { return u.indexOf('&et=tok2') >= 0; }), 'retry must use the fresh token');
  const watchCallsAfterFirst = watchCalls;
  const again = await netmirror.resolve(Object.assign({}, ctx, { deadline: Date.now() + 10000 }));
  assert.strictEqual(again.length, 1);
  assert.strictEqual(watchCalls, watchCallsAfterFirst, 'a still-valid cached token must skip the watch fetch');
});
test('dubSpecs prefers indian dubs, dedupes and emits every dub', function () {
  const variants = JSON.stringify({ variants: [
    { dubSubjectId: '1', language: 'Default', isOriginal: false, detailPath: 'd0' },
    { dubSubjectId: '2', language: 'French dub', isOriginal: false, detailPath: 'd1' },
    { dubSubjectId: '3', language: 'Hindi dub', isOriginal: false, detailPath: 'd2' },
    { dubSubjectId: '4', language: 'Telugu dub', isOriginal: false, detailPath: 'd3' },
    { dubSubjectId: '5', language: 'Tamil dub', isOriginal: false, detailPath: 'd4' },
    { dubSubjectId: '6', language: 'Malayalam dub', isOriginal: false, detailPath: 'd5' },
    { dubSubjectId: '7', language: 'Kannada dub', isOriginal: false, detailPath: 'd6' },
    { dubSubjectId: '3', language: 'Hindi dub', isOriginal: false, detailPath: 'd2' },
  ] });
  const out = netmirror._test.dubSpecs(variants);
  assert.deepStrictEqual(out.map(function (d) { return d.label; }), ['Hindi', 'Tamil', 'Telugu', 'Malayalam', 'Kannada', 'French']);
});
test('sizeLabel formats bytes', function () {
  assert.strictEqual(netmirror._test.sizeLabel(2414667149), '2.25 GB');
  assert.strictEqual(netmirror._test.sizeLabel(734003200), '700 MB');
  assert.strictEqual(netmirror._test.sizeLabel(0), '');
});

section('vegamovies');
test('parseSearchHits parses typesense hits', function () {
  const json = { found: 2, hits: [
    { document: { post_title: 'Download Spider-Man: Across the Spider-Verse (2023) BluRay Dual Audio 2160p 4K', permalink: '/download-spider-man-across-the-spider-verse-2023/', imdb_id: 'tt9362722', category: ['2160p 4K', 'Dual Audio'] } },
    { document: { post_title: 'Spider-Man Into the Spider-Verse', permalink: '/spider-man-into-the-spider-verse/', imdb_id: 'tt4633694', category: ['1080p'] } },
  ] };
  const out = vegamovies._test.parseSearchHits(json, 'https://vega.example');
  assert.strictEqual(out.length, 2);
  assert.strictEqual(out[0].url, 'https://vega.example/download-spider-man-across-the-spider-verse-2023/');
  assert.ok(out[0].title.indexOf('Spider-Man') >= 0);
});
test('parseSearchHits rejects malformed json', function () {
  assert.strictEqual(vegamovies._test.parseSearchHits(null, 'https://vega.example').length, 0);
  assert.strictEqual(vegamovies._test.parseSearchHits('not json', 'https://vega.example').length, 0);
  assert.strictEqual(vegamovies._test.parseSearchHits({ hits: [] }, 'https://vega.example').length, 0);
});
test('extractDownloadGroups pairs heading with dwd-button', function () {
  const html =
    '<h5>Spider-Man (2023) BluRay 1080p [3GB] Hindi ORG</h5>' +
    '<p><a href="https://nexdrive.beer/genxfm1111111/" target="_blank"><button class="dwd-button">Download Now</button></a></p>' +
    '<h5>Spider-Man (2023) BluRay 2160p 4K [20GB]</h5>' +
    '<p><a href="https://nexdrive.beer/genxfm2222222/" target="_blank"><button class="dwd-button">Download Now</button></a></p>';
  const groups = vegamovies._test.extractDownloadGroups(html);
  assert.strictEqual(groups.length, 2);
  assert.ok(groups[0].heading.indexOf('1080p') >= 0);
  assert.strictEqual(groups[0].embeds.length, 1);
  assert.strictEqual(groups[1].heading.indexOf('2160p') >= 0, true);
});
test('isGateway keeps every link after another gateway', function () {
  assert.strictEqual(vegamovies._test.isGateway('https://nexdrive.beer/genxfm111/'), true);
  assert.strictEqual(vegamovies._test.isGateway('https://nexdrive.beer/genxfm222/'), true);
  assert.strictEqual(vegamovies._test.isGateway('https://vcloud.my/abc123'), true);
  assert.strictEqual(vegamovies._test.isGateway('https://fastdl.beer/embed?download=abc'), true);
  assert.strictEqual(vegamovies._test.isGateway('https://example.com/file'), false);
});
test('vcloudLinks prefers R2, then the pxl value, then worker buttons', function () {
  const token =
    '<a href="https://bucket.r2.cloudflarestorage.com/file.mkv?sig=1">Download</a>' +
    '<a class="btn btn-success" href="https://host.workers.dev/abc">Download</a>' +
    '<script>var pxl = "https://pixeldrain.dev/u/real123";</script>';
  const out = vegamovies._test.vcloudLinks(token);
  assert.deepStrictEqual(out.r2, ['https://bucket.r2.cloudflarestorage.com/file.mkv?sig=1']);
  assert.deepStrictEqual(out.fallback, [
    'https://pixeldrain.dev/api/file/real123?download',
    'https://host.workers.dev/abc',
  ]);
});
test('vcloudLinks uses a worker button when no pxl value exists', function () {
  const out = vegamovies._test.vcloudLinks('<a class="btn" href="https://host.workers.dev/abc">Download</a>');
  assert.deepStrictEqual(out.fallback, ['https://host.workers.dev/abc']);
});
test('vcloudLinks ignores non-button worker links', function () {
  const out = vegamovies._test.vcloudLinks('<a href="https://host.workers.dev/ad">Ad</a>');
  assert.strictEqual(out.fallback.length, 0);
});
test('vcloudServerLabel reads the bracket tag off the download button', function () {
  const token = '<a href="https://bucket.r2.cloudflarestorage.com/f.mkv"><button>Download [flsv2]</button></a>';
  assert.strictEqual(vegamovies._test.vcloudServerLabel(token, 'https://bucket.r2.cloudflarestorage.com/f.mkv'), 'Vcloud(flsv2)');
  assert.strictEqual(vegamovies._test.vcloudServerLabel('<a href="https://x.dev/f">Download</a>', 'https://x.dev/f'), 'Vcloud');
  assert.strictEqual(vegamovies._test.vcloudServerLabel('<a href="https://x.dev/f">Download [1080p]</a>', 'https://x.dev/f'), 'Vcloud');
  assert.strictEqual(vegamovies._test.vcloudServerLabel('<a href="https://x.dev/f">Download</a>', 'https://other.dev/f'), 'Vcloud');
});
test('pixelApi converts share links to direct downloads', function () {
  assert.strictEqual(vegamovies._test.pixelApi('https://pixeldrain.dev/u/abc123'), 'https://pixeldrain.dev/api/file/abc123?download');
  assert.strictEqual(vegamovies._test.pixelApi('https://pixeldrain.dev/api/file/abc123?download'), 'https://pixeldrain.dev/api/file/abc123?download');
  assert.strictEqual(vegamovies._test.pixelApi('https://example.com/u/abc123'), '');
});
test('groupPicks keeps one direct per heading group', function () {
  const g1 = { heading: 'A title 1080p [2GB]' };
  const g2 = { heading: 'A title 720p [1GB]' };
  const picks = vegamovies._test.groupPicks([
    { group: g1, url: 'https://video-downloads.googleusercontent.com/aaa' },
    { group: g1, url: 'https://bucket.example/bbb?token=1' },
    { group: g2, url: 'https://pixeldrain.dev/api/file/ccc?download' },
  ], {});
  assert.strictEqual(picks.length, 2);
  assert.strictEqual(picks[0].url, 'https://video-downloads.googleusercontent.com/aaa');
  assert.strictEqual(picks[1].group, g2);
});
test('groupPicks skips archives and already-seen files', function () {
  const g1 = { heading: 'A title 1080p [2GB]' };
  const g2 = { heading: 'A title 1080p [2GB]' };
  const picks = vegamovies._test.groupPicks([
    { group: g1, url: 'https://bucket.example/movie.zip?token=1' },
    { group: g1, url: 'https://bucket.example/movie.mkv?token=1' },
    { group: g2, url: 'https://other.example/movie.mkv?sig=2' },
    { group: g2, url: 'https://other.example/movie2.mkv?sig=2' },
  ], {});
  assert.strictEqual(picks.length, 2);
  assert.strictEqual(picks[0].url, 'https://bucket.example/movie.mkv?token=1');
  assert.strictEqual(picks[1].url, 'https://other.example/movie2.mkv?sig=2');
});

section('play4u');
test('paDecode decodes sealed stream urls', function () {
  const sealed = 'pa!~GBVABV5JW10DFB9EHBYAAUgSWBFPQhxdXAYTCwYIAiQnCFgfQ3o1G0Q-ZEAkEyIGPkUbNFE4HgN8O1JmEmJEGSUcODoZQiwiCWIDUgI1fiBkQwNDAlQKYhsnPh4ZIVA5Dn8QQRo7Q1IpAX4WBiULa0Z5GgZEIRkmJTw2Jyx7ChQzAxwlckIlUBZMNgAnJAwlfwFcBj0DHEI';
  assert.strictEqual(
    play4u._test.paDecode(sealed),
    'https://furiosamedia.vip/range/WBi425KEzpKI3PaGgShhQ0T3uMK3RgO7mWyYW41ICeOucrTJUI0w1g5gOhB_r4WaIoKeliO17HlSecDgF0HjgpT4UQNSFAVyqRo1SC2DdcaEtUAmHRr9gQ.js'
  );
});
test('paDecode passes plain urls and rejects junk', function () {
  assert.strictEqual(play4u._test.paDecode('https://cdn.example.com/x.m3u8'), 'https://cdn.example.com/x.m3u8');
  assert.strictEqual(play4u._test.paDecode(''), '');
  assert.strictEqual(play4u._test.paDecode(null), '');
  assert.strictEqual(play4u._test.paDecode('pa!~%%%not-base64%%%'), '');
  assert.strictEqual(play4u._test.paDecode('/relative/path.m3u8'), '');
});
test('streamUrls extracts and decodes page urls', function () {
  const sealed = 'pa!~GBVABV5JW10DFB9EHBYAAUgSWBFPQhxdXAYTCwYIAiQnCFgfQ3o1G0Q-ZEAkEyIGPkUbNFE4HgN8O1JmEmJEGSUcODoZQiwiCWIDUgI1fiBkQwNDAlQKYhsnPh4ZIVA5Dn8QQRo7Q1IpAX4WBiULa0Z5GgZEIRkmJTw2Jyx7ChQzAxwlckIlUBZMNgAnJAwlfwFcBj0DHEI';
  const html = '{"streams":[{"m3u8_url":"' + sealed + '"},{"m3u8_url":"https://cdn.example.com/y.m3u8"},{"m3u8_url":"https://cdn.example.com/y.m3u8"}]}';
  const urls = play4u._test.streamUrls(html);
  assert.strictEqual(urls.length, 2);
  assert.ok(urls[0].indexOf('https://furiosamedia.vip/range/') === 0);
  assert.strictEqual(urls[1], 'https://cdn.example.com/y.m3u8');
  assert.strictEqual(play4u._test.streamUrls('<html></html>').length, 0);
  assert.strictEqual(play4u._test.streamUrls(null).length, 0);
});
test('subtitleTracks reads subtitle media tags', function () {
  const master = [
    '#EXTM3U',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="Hindi",LANGUAGE="hi",URI="audio/hi.m3u8"',
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="English",LANGUAGE="en",URI="subs/en.m3u8"',
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="English",LANGUAGE="en",URI="subs/en.m3u8"',
  ].join('\n');
  const subs = play4u._test.subtitleTracks(master, 'https://cdn.example.com/master.m3u8');
  assert.strictEqual(subs.length, 1);
  assert.strictEqual(subs[0].url, 'https://cdn.example.com/subs/en.m3u8');
  assert.strictEqual(subs[0].lang, 'en');
  assert.strictEqual(subs[0].label, 'English');
});
test('play4u unseals the encrypted patch payload', function () {
  const k = {
    v: 2,
    s: 'testsalt',
    c: 'c8e8c2ab4637478370196fc398bf3c909c318bed843b0ad0a37943ba972ce1b1',
    m: 20,
    b: 'KrZhMSpyU4Lk/i7sWcGpDnPVLSQfZXT6Juw4ohmOucFH+IJkPmhpWcS2/CZA9SvPGJoLrmZRKm/3g7g7PmrCgI4P++Sm/rO9kk9/PSy6E3cDW34gAe74bfZDFmoe0GgKDffT+PYKMdxP95swON311yaTn7DeQEUqG9djHQLmVyHbiS25rnTNNQsVEAUNWQ==',
  };
  const patches = play4u._test.unsealK(k);
  assert.ok(Array.isArray(patches));
  assert.strictEqual(patches.length, 2);
  const html = '<script>window.__PA_PLAY__ = ' + JSON.stringify({ ok: true, streams: [{ m3u8_url: '' }], k: k }) + ';</script>';
  assert.deepStrictEqual(play4u._test.streamUrls(html), ['https://cdn.example.com/stream.m3u8']);
  assert.deepStrictEqual(play4u._test.streamUrls('<p>no data</p>'), []);
});
test('play4u findNonce checks the proof-of-work hash', function () {
  assert.strictEqual(
    play4u._test.findNonce('testsalt', 'c8e8c2ab4637478370196fc398bf3c909c318bed843b0ad0a37943ba972ce1b1', 20),
    5
  );
  assert.strictEqual(
    play4u._test.findNonce('testsalt', '0000000000000000000000000000000000000000000000000000000000000000', 20),
    -1
  );
  assert.strictEqual(play4u._test.findNonce('testsalt', 'bad', 20), -1);
});

section('bingr');
test('bingr masterUrls unescapes and prefers the primary host', function () {
  const html = '\\"url\\":\\"https:\\/\\/cdn.example.com\\/media\\/demo.m3u8?token=1\\" ' +
    '\\"alt\\":\\"https:\\/\\/api.rousav.tech\\/p\\/x\\/master.m3u8?token=2\\u0026lang=1\\"';
  assert.deepStrictEqual(bingr._test.masterUrls(html), [
    'https://api.rousav.tech/p/x/master.m3u8?token=2&lang=1',
    'https://cdn.example.com/media/demo.m3u8?token=1',
  ]);
  assert.deepStrictEqual(bingr._test.masterUrls(''), []);
  assert.deepStrictEqual(bingr._test.masterUrls(null), []);
  assert.deepStrictEqual(bingr._test.masterUrls('<html>no streams</html>'), []);
});
test('bingr subtitleTracks reads subtitle media tags', function () {
  const master = [
    '#EXTM3U',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",LANGUAGE="en",NAME="English",URI="audio/en-1/index.m3u8"',
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",LANGUAGE="en",NAME="English",URI="subs/en-1/index.m3u8"',
  ].join('\n');
  const subs = bingr._test.subtitleTracks(master, 'https://api.example.com/master.m3u8');
  assert.strictEqual(subs.length, 1);
  assert.strictEqual(subs[0].url, 'https://api.example.com/subs/en-1/index.m3u8');
  assert.strictEqual(subs[0].lang, 'en');
  assert.strictEqual(subs[0].label, 'English');
});
test('bingr watchUrl builds movie and episode pages', function () {
  assert.strictEqual(bingr._test.watchUrl('movie', 19995, 0, 0), 'https://bingr.st/watch/movie/19995');
  assert.strictEqual(bingr._test.watchUrl('tv', 1399, 1, 2), 'https://bingr.st/watch/tv/1399/1/2');
});

section('bikiniflix');
test('bikiniAsset resolves the asset url and captions', function () {
  const json = JSON.stringify({
    url: '/asset/bikini1/abc123.m3u8',
    captions: [
      { label: 'en', language: 'en', url: '/asset/bikini1/cap1.vtt' },
      { label: 'en', language: 'en', url: '/asset/bikini1/cap1.vtt' },
      { url: 'https://cdn.example.com/cap2.vtt', lang: 'hi' },
      { label: 'Broken' },
    ],
  });
  const asset = bikiniflix._test.bikiniAsset(json, 'https://media.bikiniflix.xyz');
  assert.strictEqual(asset.url, 'https://media.bikiniflix.xyz/asset/bikini1/abc123.m3u8');
  assert.strictEqual(asset.subtitles.length, 2);
  assert.strictEqual(asset.subtitles[0].url, 'https://media.bikiniflix.xyz/asset/bikini1/cap1.vtt');
  assert.strictEqual(asset.subtitles[0].lang, 'en');
  assert.strictEqual(asset.subtitles[1].url, 'https://cdn.example.com/cap2.vtt');
  assert.strictEqual(asset.subtitles[1].lang, 'hi');
});
test('bikiniAsset rejects junk payloads', function () {
  assert.strictEqual(bikiniflix._test.bikiniAsset('', 'https://media.bikiniflix.xyz'), null);
  assert.strictEqual(bikiniflix._test.bikiniAsset(null, 'https://media.bikiniflix.xyz'), null);
  assert.strictEqual(bikiniflix._test.bikiniAsset('<html></html>', 'https://media.bikiniflix.xyz'), null);
  assert.strictEqual(bikiniflix._test.bikiniAsset('{"captions":[]}', 'https://media.bikiniflix.xyz'), null);
});
test('bikiniCaptions accepts the subtitles alias', function () {
  const caps = bikiniflix._test.bikiniCaptions({ subtitles: [{ src: '/s.vtt', label: 'English' }] }, 'https://media.example.com');
  assert.strictEqual(caps.length, 1);
  assert.strictEqual(caps[0].url, 'https://media.example.com/s.vtt');
  assert.strictEqual(caps[0].label, 'English');
});

section('vidrock');
test('verifyEntry drops HLS whose first fragment is image-wrapped', async function () {
  const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080\nhttps://cdn.example.com/seg/variant.m3u8\n';
  const media = '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\nhttps://cdn.example.com/seg/seg0\n#EXT-X-ENDLIST\n';
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const ts = new Uint8Array(1024);
  ts[0] = 0x47; ts[188] = 0x47;
  const netFor = function (bytes) {
    return {
      getText: async function (url) { return /variant/.test(url) ? media : master; },
      request: async function (url) {
        return { ok: true, status: 206, url: url, headers: null, text: '', bytes: bytes };
      },
    };
  };
  const entry = { name: 'Server', info: { type: 'hls' }, url: 'https://cdn.example.com/master.m3u8' };
  const deadline = Date.now() + 5000;
  assert.strictEqual(await vidrock._test.verifyEntry(netFor(png), entry, deadline), null);
  const ok = await vidrock._test.verifyEntry(netFor(ts), entry, deadline);
  assert.ok(ok && ok.type === 'hls' && ok.height === 1080);
});

section('toonix');
test('extract keeps only streams with a proven fragment', async function () {
  const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1920x1080\nhttps://toonix.bond/api/stream/variant.m3u8\n';
  const media = '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\nhttps://media.toonix.bond/d?u=abc\n#EXT-X-ENDLIST\n';
  const flight = '{"servers":[{"key":"ra","src":"https://toonix.bond/api/stream/s/abc"},' +
    '{"key":"ad-hx","src":"https://toonix.bond/api/hydrax/xyz"}]}';
  const net = {
    getText: async function (url) {
      if (url.indexOf('/api/stream/variant') >= 0) return media;
      if (url.indexOf('/api/stream/') >= 0) return master;
      return '';
    },
    getJson: async function () {
      return { qualities: [{ src: 'https://v4.hlsfastedge.workers.dev/v.mp4?filename=video.mp4', label: '1080p' }] };
    },
    request: async function (url) {
      if (url.indexOf('media.toonix.bond') >= 0) {
        return { ok: false, status: 0, url: url, headers: null, text: '', error: 'timeout' };
      }
      return {
        ok: true, status: 206, url: url, text: '',
        headers: { get: function () { return 'video/mp4'; } },
      };
    },
  };
  const out = await toonix._test.extract(net, flight, 'Title', Date.now() + 5000);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].server, 'Server 2');
  assert.strictEqual(out[0].url.indexOf('workers.dev') >= 0, true);
});

test('tvGroupFits rejects season packs and other seasons', function () {
  assert.strictEqual(vegamovies._test.tvGroupFits('Show Season 2 Complete 720p [1.7GB]', 1, 1), false);
  assert.strictEqual(vegamovies._test.tvGroupFits('Show Season 1 - 2 Complete 1080p', 1, 1), false);
  assert.strictEqual(vegamovies._test.tvGroupFits('Show (Season 1) S01E01 720p', 1, 1), true);
  assert.strictEqual(vegamovies._test.tvGroupFits('Season 1 Episode 5 1080p', 1, 5), true);
  assert.strictEqual(vegamovies._test.tvGroupFits('Season 5 Vol 2 (Episodes 5 + 7) 1080p', 5, 7), true);
  assert.strictEqual(vegamovies._test.tvGroupFits('Season 5 Vol 2 (Episodes 5 + 7) 1080p', 5, 6), false);
  assert.strictEqual(vegamovies._test.tvGroupFits('Show 720p [2.5GB]', 1, 1), true);
});
test('rankSearch keeps the fitted season post ahead of spin-offs', function () {
  const hits = [
    { title: "Download Stranger Things: Tales from '85 (Season 1 - 2) Dual Audio", url: 'https://x/spinoff/', category: ['Season 1 - 2'] },
    { title: 'Download Stranger Things (Season 1) Complete Dual Audio Hindi', url: 'https://x/s1/', category: ['Season 1'] },
  ];
  const out = vegamovies._test.rankSearch(hits, 'Stranger Things', '2016', 'tv', 1);
  assert.strictEqual(out[0].url, 'https://x/s1/');
});

section('bollyflix');
test('bollyflix slugToken strips punctuation', function () {
  assert.strictEqual(bollyflix._test.slugToken('Dune: Part Two'), 'dune');
  assert.strictEqual(bollyflix._test.slugToken('RRR'), 'rrr');
  assert.strictEqual(bollyflix._test.slugToken(''), '');
});
test('bollyflix titleHits finds poster slug anchors', function () {
  const html = '<a href="https://new1.bollyflix.tours/inception-2010-dual-audio-hindi-english-movie/"><img src="p.jpg" alt="Inception"></a>' +
    '<a href="https://new1.bollyflix.tours/category/hollywood/">Hollywood</a>';
  const hits = bollyflix._test.titleHits(html, 'https://new1.bollyflix.tours/', 'inception');
  assert.strictEqual(hits.length, 1);
  assert.strictEqual(hits[0].url, 'https://new1.bollyflix.tours/inception-2010-dual-audio-hindi-english-movie/');
});
test('bollyflix qualityBlocks keeps heading labels and anchor text', function () {
  const html = '<h3>Inception (2010) [Hindi-English] 720p [1.3GB]</h3>' +
    '<a href="https://dl.fastdlserver.site/?id=abc&type=file">Download Links</a>' +
    '<h3>Inception (2010) [Hindi-English] 480p [520MB]</h3>' +
    '<a href="https://example.com/about">About</a>';
  const blocks = bollyflix._test.qualityBlocks(html, 'https://new1.bollyflix.tours/inception-2010/');
  assert.strictEqual(blocks.length, 1);
  assert.ok(blocks[0].label.indexOf('720p') >= 0);
  assert.strictEqual(blocks[0].urls[0].text, 'Download Links');
});
test('bollyflix googleVideoLink reads embedded, dl.php and url-param links', function () {
  const direct = 'https://video-downloads.googleusercontent.com/ADGP_token-123';
  assert.strictEqual(bollyflix._test.googleVideoLink('<a href="' + direct + '">D</a>', 'https://gdflix.io/file/x'), direct);
  assert.strictEqual(bollyflix._test.googleVideoLink('', 'https://fastdl-one.pages.dev/?url=' + direct), direct);
  assert.strictEqual(bollyflix._test.googleVideoLink('', 'https://gw.example/dl.php?link=https://cdn.example.com/Film.mkv?sig=y'), 'https://cdn.example.com/Film.mkv?sig=y');
  assert.strictEqual(bollyflix._test.googleVideoLink('', 'https://busycdn.instadl.rest/abc?bytes=100'), null);
});
test('bollyflix tvBlockFits honors season and episode tags', function () {
  assert.strictEqual(bollyflix._test.tvBlockFits('Show (Season 1) [Hindi-English] 720p', 1, 5), true);
  assert.strictEqual(bollyflix._test.tvBlockFits('Show (Season 2) [Hindi-English] 720p', 1, 5), false);
  assert.strictEqual(bollyflix._test.tvBlockFits('Show Season 1 Complete 720p', 1, 1), false);
  assert.strictEqual(bollyflix._test.tvBlockFits('Show S01E05 720p', 1, 5), true);
  assert.strictEqual(bollyflix._test.tvBlockFits('Show S01E05 720p', 1, 4), false);
});
test('bollyflix episodeTaggedFiles keeps only the requested episode', function () {
  const files = [
    { url: 'https://dl.example.com/1', tag: 'Episode 01' },
    { url: 'https://dl.example.com/2', tag: 'Episode 02' },
    { url: 'https://dl.example.com/3', tag: 'Episode 03' },
  ];
  const picked = bollyflix._test.episodeTaggedFiles(files, 'tv', 1, 2);
  assert.strictEqual(picked.length, 1);
  assert.strictEqual(picked[0].url, 'https://dl.example.com/2');
  assert.strictEqual(bollyflix._test.episodeTaggedFiles(files, 'movie', 0, 0).length, 3);
  assert.strictEqual(bollyflix._test.episodeTaggedFiles([{ url: 'https://dl.example.com/a', tag: 'Download' }], 'tv', 1, 1).length, 1);
});
test('bollyflix isFileEntry treats pixeldrain links as terminal files', function () {
  assert.strictEqual(bollyflix._test.isFileEntry('https://pixeldrain.dev/u/abc123XYZ'), true);
  assert.strictEqual(bollyflix._test.isFileEntry('https://pixeldrain.dev/api/file/abc123XYZ'), true);
  assert.strictEqual(bollyflix._test.isFileEntry('https://dl.fastdlserver.site/?id=x&type=file'), false);
  assert.strictEqual(bollyflix._test.isFileEntry('https://cdn.example.com/movie.mkv'), true);
});
test('bollyflix rankHits rejects posts from a different release year', function () {
  const hits = [
    { title: 'Dune: Part Three (2026)', url: 'https://x/dune-part-three-2026/' },
    { title: 'Dune: Part Two (2024)', url: 'https://x/dune-part-two-2024/' },
  ];
  const out = bollyflix._test.rankHits(hits, 'Dune: Part Two', '2024');
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].url, 'https://x/dune-part-two-2024/');
});
test('bollyflix pickFinal prefers google finals and drops redirectors', function () {
  const google = 'https://video-downloads.googleusercontent.com/token';
  const busy = 'https://busycdn.instadl.rest/abc?bytes=100';
  assert.strictEqual(bollyflix._test.pickFinal([busy, google]), google);
  assert.strictEqual(bollyflix._test.pickFinal([busy]), '');
});
test('bollyflix harvest skips navigation noise paths', function () {
  const html = '<a href="https://validate.example.workers.dev/en/mirror/abc">Mirror</a>' +
    '<a href="https://validate.example.workers.dev/en/tutorials">Tutorials</a>' +
    '<a href="https://example.com/copyright-policy">Copyright</a>' +
    '<a href="https://dl.example.com/movie.mkv">Download</a>';
  const found = bollyflix._test.harvest(html, 'https://example.com/');
  assert.deepStrictEqual(found.map(function (f) { return f.url; }), ['https://dl.example.com/movie.mkv']);
});
test('bollyflix firstFinal skips download workers that land on an HTML page', async function () {
  const html = new TextEncoder().encode('<!DOCTYPE html><html><body>transfer</body></html>');
  const mp4 = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
  const net = {
    request: async function (url) {
      const wrapped = /workers\.dev/.test(url);
      return {
        ok: true, status: 200, url: url, text: '',
        headers: { get: function () { return wrapped ? 'text/html' : 'video/mp4'; } },
        bytes: wrapped ? html : mp4,
      };
    },
  };
  const post = 'https://bollyflix.example/post/';
  const deadline = Date.now() + 5000;
  const picked = await bollyflix._test.firstFinal(net, [
    'https://speed-dl.example.workers.dev/x.mkv',
    'https://cdn.example.com/movie.mkv',
  ], post, deadline, 'https://bollyflix.example/');
  assert.strictEqual(picked, 'https://cdn.example.com/movie.mkv');
  const none = await bollyflix._test.firstFinal(net, [
    'https://speed-dl.example.workers.dev/x.mkv',
  ], post, deadline, 'https://bollyflix.example/');
  assert.strictEqual(none, '');
});
test('bollyflix firstFinal skips finals whose probe returns an HTTP error', async function () {
  const mp4 = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
  const net = {
    request: async function (url) {
      if (/googleusercontent/.test(url)) {
        return { ok: false, status: 400, url: url, text: '', headers: null, bytes: new Uint8Array(0) };
      }
      return { ok: true, status: 200, url: url, text: '', headers: null, bytes: mp4 };
    },
  };
  const deadline = Date.now() + 5000;
  const picked = await bollyflix._test.firstFinal(net, [
    'https://video-downloads.googleusercontent.com/dead-token',
    'https://cdn.example.com/movie.mkv',
  ], 'https://bollyflix.example/post/', deadline, 'https://bollyflix.example/');
  assert.strictEqual(picked, 'https://cdn.example.com/movie.mkv');
});

section('punkflix');
test('punkflix api and player urls are tmdb keyed', function () {
  assert.strictEqual(punkflix._test.apiUrl('movie', '27205'), 'https://punkflix.net/movie/27205.json');
  assert.strictEqual(punkflix._test.apiUrl('tv', '1399', 1, 1), 'https://punkflix.net/tv/1399/1/1.json');
  assert.strictEqual(punkflix._test.playerReferer('movie', '27205'), 'https://player.cinezo.live/embed/movie/27205');
  assert.strictEqual(punkflix._test.playerReferer('tv', '1399', 1, 1), 'https://player.cinezo.live/embed/tv/1399/1/1');
});
test('punkflix hlsFromJson reads stream fields only', function () {
  assert.strictEqual(punkflix._test.hlsFromJson({ stream: { hls: 'https://media.example.com/i.m3u8?t=1&s=x' } }), 'https://media.example.com/i.m3u8?t=1&s=x');
  assert.strictEqual(punkflix._test.hlsFromJson({ stream: { original: 'https://media.example.com/o.m3u8' } }), 'https://media.example.com/o.m3u8');
  assert.strictEqual(punkflix._test.hlsFromJson({ stream: { remux: 'https://example.com/file' } }), '');
  assert.strictEqual(punkflix._test.hlsFromJson(null), '');
});
test('punkflix declaredLanguages prefers master tracks, falls back to json audio codes', function () {
  const json = { audio: [{ language: 'hin' }, { language: 'eng' }] };
  assert.deepStrictEqual(punkflix._test.declaredLanguages(json, { languages: ['English', 'Hindi'] }), ['English', 'Hindi']);
  assert.deepStrictEqual(punkflix._test.declaredLanguages(json, { languages: [] }), ['Hindi', 'English']);
  assert.deepStrictEqual(punkflix._test.declaredLanguages({ audio: [{ language: 'und' }] }, { languages: [] }), []);
});
test('punkflix subtitleTracks keeps signed subtitle uris intact', function () {
  const master = [
    '#EXTM3U',
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",LANGUAGE="en",URI="subs_en.m3u8?token=tok"',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Hindi",LANGUAGE="hi",URI="audio_hi.m3u8"',
  ].join('\n');
  const subs = punkflix._test.subtitleTracks(master, 'https://media.example.com/s/abc/index.m3u8?t=1&s=x');
  assert.strictEqual(subs.length, 1);
  assert.strictEqual(subs[0].url, 'https://media.example.com/s/abc/subs_en.m3u8?token=tok');
  assert.strictEqual(subs[0].lang, 'en');
});

section('insertunit');
test('insertunit embed urls are imdb keyed', function () {
  assert.strictEqual(insertunit._test.embedUrl('movie', 'tt0499549'), 'https://api.insertunit.ws/embed/imdb/tt0499549');
  assert.strictEqual(
    insertunit._test.embedUrl('tv', 'tt0944947', 1, 2),
    'https://api.insertunit.ws/embed/imdb/tt0944947?season=1&episode=2'
  );
});
test('insertunit masterUrls extracts and dedupes masters', function () {
  const html = '<a href="https://cdn.example.com/a/master.m3u8?x=1&amp;y=2">x</a>' +
    '<script>var u="https://cdn.example.com/a/master.m3u8?x=1&y=2";</script>';
  assert.deepStrictEqual(insertunit._test.masterUrls(html), ['https://cdn.example.com/a/master.m3u8?x=1&y=2']);
  assert.deepStrictEqual(insertunit._test.masterUrls(''), []);
});

section('vidnext');
test('vidnext page paths are tmdb keyed', function () {
  assert.strictEqual(vidnext._test.pagePath('movie', '19995', 0, 0), '/movie/19995');
  assert.strictEqual(vidnext._test.pagePath('tv', '1399', 1, 2), '/tv/1399/1/2');
});
test('vidnext extracts the play pass and bundle src', function () {
  const html = '<html><head><meta name="vp" content="abc123,1798755591" />' +
    '<script type="module" crossorigin src="/assets/index-deadbeef.js"></script></head></html>';
  assert.strictEqual(vidnext._test.extractPass(html), 'abc123,1798755591');
  assert.strictEqual(vidnext._test.extractBundleSrc(html), 'https://vidnext.pro/assets/index-deadbeef.js');
  assert.strictEqual(vidnext._test.extractPass('<html></html>'), '');
});
test('vidnext decryptLink reverses the gcm envelope', function () {
  const keyHex = '79f8dd4e6917a0b9de2574f99db9d06ccbc18d2b7dc1bf1f3ca91c056987b4cf';
  const key = Buffer.from(keyHex, 'hex');
  const iv = crypto.randomBytes(12);
  const plain = 'https://cdn.example.com/hls2/x/master.m3u8?t=tok&e=43200';
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const payload = Buffer.concat([iv, encrypted, cipher.getAuthTag()]).toString('base64url');
  assert.strictEqual(vidnext._test.decryptLink(payload, keyHex), plain);
});
test('vidnext decryptLink rejects short payloads', function () {
  assert.strictEqual(vidnext._test.decryptLink('', '00'), '');
  assert.strictEqual(vidnext._test.decryptLink('AAAA', '00'), '');
});

section('vidlink');
test('vidlinkToken seals the media id with the timestamp', function () {
  assert.strictEqual(
    vidlink._test.vidlinkToken('27205', 1700000000),
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAZPp6-1CH1nG83sMBmp91BsKECs54QFYZ2aEZeaY'
  );
});
test('toStreams maps qualities and captions without faking audio', function () {
  const json = {
    stream: {
      qualities: {
        '1080': { type: 'mp4', url: 'https://cdn.example.com/v.mp4', headers: { referer: 'https://filmboom.top/' } },
        '720': { type: 'm3u8', url: 'https://cdn.example.com/v.m3u8' },
      },
      captions: [
        { url: 'https://cdn.example.com/hi.srt', language: 'हिन्दी' },
        { url: 'https://cdn.example.com/en.srt', language: 'English' },
      ],
    },
  };
  const out = vidlink._test.toStreams(json, 'https://vidlink.pro/movie/27205');
  assert.strictEqual(out.length, 2);
  assert.strictEqual(out[0].height, 1080);
  assert.strictEqual(out[1].type, 'hls');
  assert.strictEqual(out[0].language, '');
  assert.ok(out[0].subtitles.length >= 1);
  assert.strictEqual(out[0].headers.Referer, 'https://filmboom.top/');
  assert.strictEqual(out[1].headers['User-Agent'], 'ExoPlayer');
});
test('toStreams returns empty for missing stream data', function () {
  assert.deepStrictEqual(vidlink._test.toStreams(null, 'https://vidlink.pro/movie/1'), []);
  assert.deepStrictEqual(vidlink._test.toStreams({ stream: { qualities: {} } }, 'https://vidlink.pro/movie/1'), []);
});
test('toStreams normalizes width-height quality keys', function () {
  const out = vidlink._test.toStreams({ stream: { qualities: {
    '1920x800': { type: 'mp4', url: 'https://cdn.example.com/letterboxed.mp4' },
    '1280x720': { type: 'mp4', url: 'https://cdn.example.com/720.mp4' },
  } } }, 'https://vidlink.pro/movie/1');
  assert.deepStrictEqual(out.map(function (s) { return s.height; }), [1080, 720]);
});
test('toStreams keeps direct signed links and drops sub-720 rungs', function () {
  const out = vidlink._test.toStreams({ stream: { qualities: {
    '1080': { type: 'mp4', url: 'https://bcdn.example.com/a.mp4?sign=abc&t=1', headers: {}, language: 'Hindi' },
    '720': { type: 'mp4', url: 'https://bcdn.example.com/b.mp4?sign=def&t=2', headers: {} },
    '480': { type: 'mp4', url: 'https://bcdn.example.com/c.mp4?sign=ghi&t=3', headers: {} },
  } } }, 'https://vidlink.pro/movie/1');
  assert.strictEqual(out.length, 2);
  assert.strictEqual(out[0].url, 'https://bcdn.example.com/a.mp4?sign=abc&t=1');
  assert.strictEqual(out[0].language, 'Hindi');
});

section('moviesdrive');
test('searchCards parses poster cards and decodes titles', function () {
  const markup =
    '<a href="https://new5.moviesdrive.cyou/inception-2010/" data-wpel-link="internal">' +
    '<div class="poster-card"><div class="poster-inner"><div class="poster-image">' +
    '<img src="x.jpg" alt="Inception"><span class="poster-quality">4K</span></div>' +
    '<div class="poster-info"><p class="poster-title">Inception (2010) BluRay [Hindi (ORG 5.1) &#038; English] 4K 1080p</p></div>' +
    '</div></div></a>';
  const cards = moviesdrive._test.searchCards(markup);
  assert.strictEqual(cards.length, 1);
  assert.strictEqual(cards[0].url, 'https://new5.moviesdrive.cyou/inception-2010/');
  assert.strictEqual(cards[0].year, '2010');
  assert.ok(cards[0].title.indexOf('Hindi (ORG 5.1) & English') >= 0);
});
test('rankCards matches the requested season and rejects spin-offs', function () {
  const cards = [
    { url: 'https://x/tales/', title: "Stranger Things: Tales from '85 (2026) Season 1 – 2", year: '2026' },
    { url: 'https://x/s5/', title: 'Stranger Things (Season 5) Dual Audio', year: '' },
    { url: 'https://x/s1/', title: 'Stranger Things (Season 1) 2016 Dual Audio', year: '2016' },
  ];
  const ranked = moviesdrive._test.rankCards(cards, 'Stranger Things', '2016', 'tv', 1);
  assert.deepStrictEqual(ranked.map(function (c) { return c.url; }), ['https://x/s1/']);
  const multi = cards.concat([{ url: 'https://x/all/', title: 'Stranger Things Season 1-5 Dual Audio', year: '' }]);
  const rankedMulti = moviesdrive._test.rankCards(multi, 'Stranger Things', '2016', 'tv', 3);
  assert.deepStrictEqual(rankedMulti.map(function (c) { return c.url; }), ['https://x/all/']);
});
test('postGroups keeps archive links and decodes labels', function () {
  const markup =
    '<h5>Stranger Things (Season 1) [Hindi &ndash; English] 720p x264 [420MB/E]</h5>' +
    '<h5><a href="https://mdrive.lol/archive/10383/">720p Single Episode</a></h5>' +
    '<h5><a href="https://mdrive.lol/archive/10388/">ZIp [3.3GB]</a></h5>' +
    '<h5>Stranger Things (Season 1) [Hindi – English] 1080p x264 [930MB/E]</h5>' +
    '<h5><a href="https://mdrive.lol/archive/10377/">1080p Single Episode</a></h5>';
  const groups = moviesdrive._test.postGroups(markup);
  assert.strictEqual(groups.length, 2);
  assert.strictEqual(groups[0].heading, 'Stranger Things (Season 1) [Hindi – English] 720p x264 [420MB/E]');
  assert.strictEqual(groups[0].archive, 'https://mdrive.lol/archive/10383/');
  assert.strictEqual(groups[0].label, '720p Single Episode');
  assert.strictEqual(groups[1].archive, 'https://mdrive.lol/archive/10377/');
});
test('archiveItems groups nested HubCloud links by episode', function () {
  const markup =
    '<h5><span>Ep01</span>– 720p [410MB]</h5>' +
    '<h5><a href="https://hubcloud.mov/drive/uue1dl92thtdzdz">HubCloud</a></h5>' +
    '<h5><a href="https://hubcloud.mov/video/tgt9yttbtgb1hfb">HubCloud</a></h5>' +
    '<h5><span>Ep02</span>– 720p [450MB]</h5>' +
    '<h5><a href="https://hubcloud.mov/drive/kr6s8rs0zqrfbrz">HubCloud</a></h5>';
  const ep1 = moviesdrive._test.archiveItems(markup, 'tv', 1, 1);
  assert.strictEqual(ep1.length, 1);
  assert.strictEqual(ep1[0].height, 720);
  assert.strictEqual(ep1[0].links.length, 2);
  const ep2 = moviesdrive._test.archiveItems(markup, 'tv', 1, 2);
  assert.strictEqual(ep2.length, 1);
  assert.strictEqual(ep2[0].links.length, 1);
  assert.strictEqual(moviesdrive._test.archiveItems(markup, 'tv', 1, 3).length, 0);
});
test('usableFile rejects landing hosts and postGroups keeps graph links', function () {
  assert.strictEqual(moviesdrive._test.usableFile({ url: 'https://transfer.it/t/abc123' }), false);
  assert.strictEqual(moviesdrive._test.usableFile({ url: 'https://pixeldrain.dev/api/file/abc123?download' }), true);
  const markup =
    '<h5>A title 720p [1GB]</h5>' +
    '<p><a href="https://graph.example.workers.dev/Download-A-720p">Download Now</a></p>';
  const groups = moviesdrive._test.postGroups(markup);
  assert.strictEqual(groups.length, 1);
  assert.strictEqual(groups[0].graph, true);
  const items = moviesdrive._test.graphItems(
    '<a href="https://hubcloud.one/video/xyz789">HubCloud</a>',
    { heading: 'A title 720p [1GB]', label: 'Download Now', height: 720 },
    'movie', 0, 0
  );
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].links[0].href, 'https://hubcloud.one/video/xyz789');
});
test('postGroups recognizes search-recover and direct drive links', function () {
  const markup =
    '<h5>Ep01 – 720p [560MB]</h5>' +
    '<h5><a href="https://hubcloud.ist/drive/search-recover.php?from_ac=abc123&q=R0FHRUQgQkFEIEUwMQ">Recover</a></h5>' +
    '<h5>Ep02 – 1080p [900MB]</h5>' +
    '<h5><a href="https://hubcloud.mov/drive/kr6s8rs0zqrfbrz">HubCloud</a></h5>';
  const groups = moviesdrive._test.postGroups(markup);
  assert.strictEqual(groups.length, 2);
  assert.strictEqual(groups[0].recover, true);
  assert.strictEqual(groups[1].direct, true);
  assert.strictEqual(groups[1].archive, 'https://hubcloud.mov/drive/kr6s8rs0zqrfbrz');
});
test('recoverApiUrl decodes the base64 query and rebuilds the JSON api', function () {
  const href = 'https://hubcloud.ist/drive/search-recover.php?from_ac=abc123&q=' +
    Buffer.from('GAME OF THRONES S01 720p').toString('base64');
  const api = moviesdrive._test.recoverApiUrl(href);
  const parsed = new URL(api);
  assert.strictEqual(parsed.pathname, '/drive/search-recover.php');
  assert.strictEqual(parsed.searchParams.get('api'), 'search');
  assert.strictEqual(parsed.searchParams.get('q'), 'GAME OF THRONES S01 720p');
  assert.strictEqual(parsed.searchParams.get('page'), '1');
  assert.strictEqual(parsed.searchParams.get('from_ac'), 'abc123');
  assert.strictEqual(moviesdrive._test.recoverApiUrl('https://x/y'), '');
  assert.strictEqual(moviesdrive._test.recoverApiUrl(''), '');
});
test('recoverItems picks hits matching the wanted height and size', async function () {
  const net = {
    getJson: async function () {
      return { hits: [
        { file_name: 'GOT S01 E01 480p.mkv', size: '300MB', url: 'https://hubcloud.mov/drive/small' },
        { file_name: 'GOT S01 E02 720p.mkv', size: '560MB', url: 'https://hubcloud.mov/drive/other-ep' },
        { file_name: 'GOT S01 E01 720p.mkv', size: '560MB', url: 'https://hubcloud.mov/drive/ep1' },
      ] };
    },
  };
  const group = { heading: 'Ep01 – 720p [560MB]', label: '720p', archive:
    'https://hubcloud.ist/drive/search-recover.php?from_ac=t&q=' +
    Buffer.from('GOT S01 720p').toString('base64') };
  const items = await moviesdrive._test.recoverItems(net, group, 'https://x/', 'tv', 1, 1, Date.now() + 5000);
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].height, 720);
  assert.ok(items[0].links.some(function (l) { return l.href === 'https://hubcloud.mov/drive/ep1'; }));
  assert.ok(!items[0].links.some(function (l) { return l.href === 'https://hubcloud.mov/drive/small'; }));
});
test('directItems filters sub-720 and mismatched episodes', function () {
  const movie = moviesdrive._test.directItems(
    { heading: 'Avatar 720p [1GB]', label: '1GB', archive: 'https://hubcloud.mov/drive/abc' },
    'movie', 0, 0
  );
  assert.strictEqual(movie.length, 1);
  assert.strictEqual(movie[0].height, 720);
  assert.strictEqual(movie[0].links[0].href, 'https://hubcloud.mov/drive/abc');
  assert.strictEqual(moviesdrive._test.directItems(
    { heading: 'Avatar 480p [500MB]', label: '500MB', archive: 'https://hubcloud.mov/drive/abc' },
    'movie', 0, 0
  ).length, 0);
  assert.strictEqual(moviesdrive._test.directItems(
    { heading: 'Ep02 – 720p [560MB]', label: '560MB', archive: 'https://hubcloud.mov/drive/abc' },
    'tv', 1, 1
  ).length, 0);
  assert.strictEqual(moviesdrive._test.directItems(
    { heading: 'Ep01 – 720p [560MB]', label: '560MB', archive: 'https://hubcloud.mov/drive/abc' },
    'tv', 1, 1
  ).length, 1);
});

section('allanime');
test('pickShow matches titles and aliases only above threshold', function () {
  const json = { data: { shows: { edges: [
    { _id: 'show1', name: 'Sousou no Frieren', englishName: "Frieren: Beyond Journey's End" },
    { _id: 'show2', name: 'Something Else' },
  ] } } };
  assert.strictEqual(allanime._test.pickShow(json, ["Frieren: Beyond Journey's End"], '2023'), 'show1');
  assert.strictEqual(allanime._test.pickShow(json, ['Unrelated Title'], ''), '');
});
test('cdnStreams builds direct media and drops known sub-720 tracks', function () {
  const info = { data: { episodeInfos: [{
    vidInforssub: { vidPath: 'videos/sub/1.mp4', vidResolution: '1080', vidSize: 1073741824 },
    vidInforsdub: { vidPath: 'https://cdn.example.com/dub.mp4', vidResolution: '480' },
  }] } };
  const out = allanime._test.cdnStreams(info);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].url, 'https://aln.youtube-anime.com/videos/sub/1.mp4');
  assert.strictEqual(out[0].height, 1080);
  assert.strictEqual(out[0].size, '1.00 GB');
  assert.strictEqual(out[0].language, '');
  assert.strictEqual(out[0].type, 'mp4');
});
test('cdnStreams normalizes width-height resolutions', function () {
  const info = { data: { episodeInfos: [{
    vidInforssub: { vidPath: 'videos/sub/2.mp4', vidResolution: '1920x800' },
  }] } };
  const out = allanime._test.cdnStreams(info);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].height, 1080);
});
test('parseSourceUrls accepts arrays and JSON strings', function () {
  const raw = JSON.stringify([{ sourceUrl: 'abc', sourceName: 'Default', priority: 2 }]);
  assert.deepStrictEqual(allanime._test.parseSourceUrls(raw), [
    { sourceUrl: 'abc', sourceName: 'Default', priority: 2, type: '' },
  ]);
  assert.strictEqual(allanime._test.parseSourceUrls('not json').length, 0);
  assert.strictEqual(allanime._test.parseSourceUrls(null).length, 0);
});
test('decodeSourceUrl reverses the XOR mask and keeps only media paths', function () {
  const encode = function (text) {
    let out = '';
    for (let i = 0; i < text.length; i += 1) out += ('0' + (text.charCodeAt(i) ^ 56).toString(16)).slice(-2);
    return out;
  };
  assert.strictEqual(allanime._test.decodeSourceUrl('--' + encode('/clock.json')), '/clock.json');
  assert.strictEqual(allanime._test.decodeSourceUrl('ap/' + encode('/videos/a.m3u8')), '/videos/a.m3u8');
  assert.strictEqual(allanime._test.decodeSourceUrl('https://cdn.example.com/a.mp4'), 'https://cdn.example.com/a.mp4');
  assert.strictEqual(allanime._test.decodeSourceUrl('zzzz'), '');
});
test('providerStreams maps links and hls but drops known low quality', function () {
  const json = { links: [
    { link: 'https://cdn.example.com/a.m3u8', resolutionStr: '720' },
    { link: 'https://cdn.example.com/b.mp4', resolutionStr: '480' },
  ], hls: { url: 'https://cdn.example.com/master.m3u8' } };
  const out = allanime._test.providerStreams(json, 'Default');
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].height, 720);
  assert.strictEqual(out[0].type, 'hls');
  assert.strictEqual(out[0].language, '');
});
test('providerStreams carries the declared source name as sub-server', function () {
  const json = { links: [
    { link: 'https://cdn.example.com/a.m3u8', resolutionStr: '720' },
  ] };
  assert.strictEqual(allanime._test.providerStreams(json, 'LuluStream')[0].server, 'LuluStream');
  assert.strictEqual(allanime._test.providerStreams(json, 'Default')[0].server, '');
  assert.strictEqual(allanime._test.providerStreams(json, '')[0].server, '');
});
test('providerStreams normalizes width-height resolutions', function () {
  const json = { links: [
    { link: 'https://cdn.example.com/letterboxed.mp4', resolutionStr: '1920x800' },
  ] };
  const out = allanime._test.providerStreams(json, 'Default');
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].height, 1080);
});

section('hianime');
test('parseSearch reads anime id from absolute hrefs and native titles', function () {
  const html = '<div class="flw-item"><h3 class="film-name"><a href="https://hianime.fm/frieren-beyond-journeys-end-481" ' +
    'title="Frieren: Beyond Journey&#039;s End" class="dynamic-name" data-jname="Sousou no Frieren">Frieren</a></h3></div>';
  const out = hianime._test.parseSearch(html);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].id, 'frieren-beyond-journeys-end-481');
  assert.strictEqual(out[0].name, 'Frieren');
  assert.strictEqual(out[0].jname, 'Sousou no Frieren');
});
test('pickAnimeSeasonEntry finds the titled season entry', function () {
  const items = [
    { id: 'attack-on-titan-240', name: 'Attack on Titan' },
    { id: 'attack-on-titan-season-2-865', name: 'Attack on Titan Season 2' },
    { id: 'attack-on-titan-season-3-866', name: 'Attack on Titan Season 3' },
  ];
  assert.strictEqual(hianime._test.pickAnimeSeasonEntry(items, ['Attack on Titan'], 2).id, 'attack-on-titan-season-2-865');
  assert.strictEqual(hianime._test.pickAnimeSeasonEntry(items, ['Attack on Titan'], 4), null);
});
test('pickAnime matches native aliases', function () {
  const items = [{ id: 'a', name: 'Something', jname: '葬送のフリーレン' }];
  assert.strictEqual(hianime._test.pickAnime(items, ['Frieren']), null);
  assert.strictEqual(hianime._test.pickAnime(items, ['Something']).id, 'a');
});
test('parseEpisodeList reads numbered episode ids', function () {
  const html = '<a class="ssl-item ep-item" data-number="1" data-id="9227" href="https://hianime.fm/watch/show-481?ep=9227">1</a>' +
    '<a class="ssl-item ep-item" data-number="2" data-id="9228" href="https://hianime.fm/watch/show-481?ep=9228">2</a>';
  const out = hianime._test.parseEpisodeList(html);
  assert.strictEqual(out.length, 2);
  assert.strictEqual(out[0].number, 1);
  assert.strictEqual(out[0].episodeId, '9227');
});
test('parseServerItems and pickServers prefer declared player lanes', function () {
  const html = '<div class="server-item" data-type="sub" data-server-name="HD-1" data-hash="aGQx"></div>' +
    '<div class="server-item" data-type="sub" data-server-name="ZokoAnime" data-hash="em9rbw=="></div>' +
    '<div class="server-item" data-type="dub" data-server-name="ZokoAnime" data-hash="ZHVi"></div>';
  const parsed = hianime._test.parseServerItems(html);
  assert.strictEqual(parsed.length, 3);
  const picked = hianime._test.pickServers(parsed);
  assert.strictEqual(picked.length, 3);
  assert.strictEqual(picked[0].type, 'sub');
  assert.strictEqual(picked[1].type, 'sub');
  assert.strictEqual(picked[2].type, 'dub');
});
test('embedInfo decodes the player config and keeps subtitles separate from audio', function () {
  const key = 'otaku-embed-v1';
  const json = JSON.stringify({
    src: 'https://cdn.example.com/index.m3u8',
    subtitles: [{ lang: 'en', label: 'English', src: 'https://cdn.example.com/en.vtt' }],
  });
  const bytes = Buffer.from(json, 'utf8').map(function (byte, index) {
    return byte ^ key.charCodeAt(index % key.length);
  });
  const blob = bytes.toString('base64');
  const page = '<script>window.__P="' + blob + '"</script>';
  const info = hianime._test.embedInfo(page);
  assert.strictEqual(info.src, 'https://cdn.example.com/index.m3u8');
  assert.strictEqual(info.subtitles.length, 1);
  assert.strictEqual(info.subtitles[0].label, 'English');
  assert.strictEqual(hianime._test.embedInfo('<html>no config</html>'), null);
});
test('extractMediaUrls unescapes upstream encodings', function () {
  const html = '{"file":"https:\\u002F\\u002Fcdn.example.com\\u002Fa.m3u8"} ' +
    '<source src="https:\\/\\/cdn.example.com\\/b.mp4">';
  const out = hianime._test.extractMediaUrls(html, 'https://hianime.at/');
  assert.deepStrictEqual(out, ['https://cdn.example.com/a.m3u8', 'https://cdn.example.com/b.mp4']);
});
test('parseMaster resolves variants and filters below 720', function () {
  const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000,RESOLUTION=1280x720\n720.m3u8\n' +
    '#EXT-X-STREAM-INF:BANDWIDTH=500,RESOLUTION=854x480\n480.m3u8';
  const out = hianime._test.parseMaster(master, 'https://cdn.example.com/hls/index.m3u8');
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].url, 'https://cdn.example.com/hls/720.m3u8');
  assert.strictEqual(out[0].height, 720);
});
test('parseMaster treats letterboxed renditions as their width tier', function () {
  const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000,RESOLUTION=1920x800\n1080.m3u8\n';
  const out = hianime._test.parseMaster(master, 'https://cdn.example.com/hls/index.m3u8');
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].height, 1080);
});

section('animeworld');
test('build urls carry encoded title, season and player id', function () {
  assert.strictEqual(animeworld._test.searchUrl("Frieren: Beyond Journey's End"),
    "https://animesalt.cx/?s=Frieren%3A%20Beyond%20Journey's%20End");
  assert.ok(animeworld._test.seasonUrl(1258, 2).indexOf('season=2&post=1258') >= 0);
  assert.ok(animeworld._test.playerUrl('abc123').indexOf('data=abc123&do=getVideo') >= 0);
});
test('parseAnimeCards keeps series and movie cards only', function () {
  const html =
    '<article class="post dfx fcl series">' +
    '<h2 class="entry-title">Frieren: Beyond Journey&#039;s End</h2>' +
    '<a href="https://watchanimeworld.one/series/frieren-beyond-journeys-end/" class="lnk-blk"></a></article>' +
    '<article class="post dfx fcl movies"><h2 class="entry-title">Your Name</h2>' +
    '<a href="https://watchanimeworld.one/movies/your-name/" class="lnk-blk"></a></article>' +
    '<article class="post"><h2 class="entry-title">News</h2><a href="/news/" class="lnk-blk"></a></article>';
  const out = animeworld._test.parseAnimeCards(html);
  assert.strictEqual(out.length, 2);
  assert.strictEqual(out[0].title, "Frieren: Beyond Journey's End");
  assert.strictEqual(out[0].movie, false);
  assert.strictEqual(out[1].movie, true);
});
test('search queries fall back to the short title', function () {
  assert.deepStrictEqual(
    animeworld._test.searchQueries(['Demon Slayer: Kimetsu no Yaiba']),
    ['Demon Slayer: Kimetsu no Yaiba', 'Demon Slayer']
  );
  assert.deepStrictEqual(animeworld._test.searchQueries(['Your Name', '君の名は。']), ['Your Name', '君の名は。']);
});
test('pickAnimeCard matches the requested media type and rejects weak titles', function () {
  const cards = [
    { url: 'a', title: 'Frieren: Beyond Journey\'s End (2023)', movie: false },
    { url: 'b', title: 'Your Name', movie: true },
  ];
  assert.strictEqual(animeworld._test.pickAnimeCard(cards, ['Frieren'], '2023', false).url, 'a');
  assert.strictEqual(animeworld._test.pickAnimeCard(cards, ['Frieren'], '2023', true), null);
  assert.strictEqual(animeworld._test.pickAnimeCard(cards, ['Something Else'], '', false), null);
  assert.strictEqual(animeworld._test.pickAnimeCard(cards, ['Frieren'], '1999', false), null);
});
test('episode helpers read post, seasons and numbered links', function () {
  const series = '<div data-post="1258"><span data-season="1"></span><span data-season="2"></span>' +
    '<a href="https://watchanimeworld.one/episode/frieren-beyond-journeys-end-2x10/">10</a></div>';
  assert.strictEqual(animeworld._test.animePostId(series), '1258');
  assert.deepStrictEqual(animeworld._test.animeSeasonNumbers(series), [1, 2]);
  const links = animeworld._test.animeEpisodeLinks(series);
  assert.strictEqual(links.length, 1);
  assert.strictEqual(animeworld._test.animeEpisodeSeason(links[0]), 2);
  assert.strictEqual(animeworld._test.animeEpisodeNumber(links[0]), 10);
  assert.strictEqual(animeworld._test.animeBucketGuess(1, 2, 28), 1);
  const season1 = [
    'https://watchanimeworld.one/episode/show-1x1/',
    'https://watchanimeworld.one/episode/show-1x5/',
  ];
  assert.ok(animeworld._test.pickEpisodeOf(season1, 1, 5).indexOf('1x5') >= 0);
  assert.strictEqual(animeworld._test.pickEpisodeOf(season1, 1, 9), '');
});
test('player helpers read the embed id and prefer secured links', function () {
  const html = '<iframe src="https://play.zephyrix.org/video/ecb78e3b1dd950b9621f548bcc02dbe9"></iframe>';
  assert.strictEqual(animeworld._test.animePlayerId(html), 'ecb78e3b1dd950b9621f548bcc02dbe9');
  assert.strictEqual(animeworld._test.playerSource('{"securedLink":"https://cdn.example.com/a.m3u8"}'),
    'https://cdn.example.com/a.m3u8');
  assert.strictEqual(animeworld._test.playerSource('{"videoSource":"https://cdn.example.com/b.m3u8"}'),
    'https://cdn.example.com/b.m3u8');
  assert.strictEqual(animeworld._test.playerSource('not json'), '');
  assert.strictEqual(animeworld._test.animeRavokId('<iframe src="https://ravok.buzz/video/xyz789"></iframe>'), 'xyz789');
  assert.strictEqual(animeworld._test.animeRavokId('<html></html>'), '');
});
test('masterInfo declares audio only from renditions and resolves subtitle urls', function () {
  const master = '#EXTM3U\n' +
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="jpn",NAME="Japanese",DEFAULT=NO\n' +
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="hin",NAME="Hindi",DEFAULT=NO\n' +
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",LANGUAGE="en",NAME="English",URI="sub/en.vtt"\n' +
    '#EXT-X-STREAM-INF:BANDWIDTH=1000,RESOLUTION=1280x720,AUDIO="audio"\n720.m3u8\n' +
    '#EXT-X-STREAM-INF:BANDWIDTH=2000,RESOLUTION=1920x1080,AUDIO="audio"\n1080.m3u8';
  const info = animeworld._test.masterInfo(master, 'https://play.example.com/hls/master.m3u8');
  assert.strictEqual(info.height, 1080);
  assert.deepStrictEqual(info.languages, ['Japanese', 'Hindi']);
  assert.strictEqual(info.subtitles.length, 1);
  assert.strictEqual(info.subtitles[0].url, 'https://play.example.com/hls/sub/en.vtt');
  assert.strictEqual(animeworld._test.masterInfo('<html>no playlist</html>', 'https://x/').height, 0);
});
test('masterInfo treats letterboxed renditions as their width tier', function () {
  const master = '#EXTM3U\n' +
    '#EXT-X-STREAM-INF:BANDWIDTH=2000,RESOLUTION=1920x800\n1080.m3u8';
  const info = animeworld._test.masterInfo(master, 'https://play.example.com/hls/master.m3u8');
  assert.strictEqual(info.height, 1080);
});

section('filehost');
test('rotatorTarget decodes gateway blob', function () {
  const blob = 'Y214WE0xWjNZbXRhVUdwMmIxQldObFo2ZFRCeFZVOXRRbmxxYVV0UU9XRndla2w1YjNveGFYRlVPV3h3YkRWM1RERnFhVzVVT1dkTlNtdDFiM3BGZVhCNWFtbFdkbXAyYjJ4V05sWjZVMVpJZDA5M1JsSXdNa2RWZURWdk1rVkxSbnBuZDI5S2FteEtlVm94YmtsNVRFWkxUVzV2U210dFNubGFORnBTTlRaSlIwbENSVk5JYWtkaFkwMWFlRFV6UTBjd2RuTkVQVDA9';
  const page = "<script>s('o','" + blob + "');</script>";
  const target = filehost.rotatorTarget(page);
  assert.ok(target.indexOf('hubdrive.bar/file/') >= 0 || target.indexOf('hubcloud') >= 0, target);
});
test('hubFileButtons filters non-btn and archive links', function () {
  const markup =
    '<a class="btn btn-success" href="https://drive.workers.dev/1">Download File [10 GB]</a>' +
    '<a class="btn" href="https://r2.dev/2.zip">ZIP</a>' +
    '<a class="plain" href="https://drive.workers.dev/3">No btn</a>' +
    '<a class="btn" href="https://pixel.hubcloud.ist/?id=1">Pixel</a>' +
    '<a class="btn" href="https://gpdl.hubcloud.mov/?id=dead">gpdl</a>';
  const buttons = filehost._test.hubFileButtons(markup);
  assert.strictEqual(buttons.length, 1);
  assert.strictEqual(buttons[0].url, 'https://drive.workers.dev/1');
  assert.strictEqual(buttons[0].server, 'HubCloud');
});
test('hubFileButtons prefers var pxl over the static pxl-1 href', function () {
  const markup =
    '<a href="https://pixeldrain.dev/u/decoy123" id="pxl-1" class="btn btn-success">Download [PixelServer : 2]</a>' +
    '<script>var pxl = "https://pixeldrain.dev/u/REAL4567"; document.getElementById("pxl-1").href = pxl;</script>';
  const buttons = filehost._test.hubFileButtons(markup);
  assert.strictEqual(buttons.length, 1);
  assert.strictEqual(buttons[0].url, 'https://pixeldrain.dev/api/file/REAL4567');
});
test('hubFileButtons labels bracket sub-servers and skips watch buttons', function () {
  const markup =
    '<a class="btn" href="https://bucket.r2.dev/movie.mkv">Download [FSLv2 Server]</a>' +
    '<a class="btn" href="https://files.example.workers.dev/movie.mkv">Download File [64.89 GB]</a>' +
    '<a class="btn" href="https://play.example.dev/watch/1">Watch Online</a>';
  const buttons = filehost._test.hubFileButtons(markup);
  assert.strictEqual(buttons.length, 2);
  assert.strictEqual(buttons[0].server, 'HubCloud(FSLv2)');
  assert.strictEqual(buttons[1].server, 'HubCloud');
});
test('isArchiveUrl catches signed archive links without a query-free suffix', function () {
  assert.strictEqual(filehost.isArchiveUrl('https://r2.example.com/hub2/movie.720p.zip?X-Amz-Signature=abc'), true);
  assert.strictEqual(filehost.isArchiveUrl('https://r2.example.com/hub2/movie.720p.mkv?X-Amz-Signature=abc'), false);
  assert.strictEqual(filehost.isArchiveUrl('https://cdn.example.com/show.s01.rar#x'), true);
});

section('tmdb ids');
test('normalizeImdbId accepts bare ids and urls', function () {
  assert.strictEqual(tmdb.normalizeImdbId('tt1375666'), 'tt1375666');
  assert.strictEqual(tmdb.normalizeImdbId(' TT1375666 '), 'tt1375666');
  assert.strictEqual(tmdb.normalizeImdbId('https://www.imdb.com/title/tt1375666/'), 'tt1375666');
  assert.strictEqual(tmdb.normalizeImdbId('27205'), '');
  assert.strictEqual(tmdb.normalizeImdbId(''), '');
});
test('isImdbId distinguishes id formats', function () {
  assert.strictEqual(tmdb.isImdbId('tt1375666'), true);
  assert.strictEqual(tmdb.isImdbId('27205'), false);
  assert.strictEqual(tmdb.isImdbId('tt12'), false);
});
test('firstFindResult picks the requested media type', function () {
  const raw = {
    movie_results: [{ id: 27205, title: 'Inception', release_date: '2010-07-15' }],
    tv_results: [{ id: 1399, name: 'Game of Thrones', first_air_date: '2011-04-17' }],
  };
  assert.strictEqual(tmdb._test.firstFindResult(raw, 'movie').id, 27205);
  assert.strictEqual(tmdb._test.firstFindResult(raw, 'tv').id, 1399);
  assert.strictEqual(tmdb._test.firstFindResult(null, 'movie'), null);
  assert.strictEqual(tmdb._test.firstFindResult({ movie_results: raw.movie_results, tv_results: [] }, 'tv').id, 27205);
  assert.strictEqual(tmdb._test.firstFindResult({ movie_results: [], tv_results: [] }, 'tv'), null);
});
test('resolveMeta accepts numeric and tmdb-prefixed ids', async function () {
  const original = http.getJson;
  const urls = [];
  http.getJson = async function (url) {
    urls.push(url);
    const id = Number((url.match(/\/(?:movie|tv)\/(\d+)/) || [])[1] || 0);
    return id ? { id: id, title: 'Mock ' + id, release_date: '2020-01-01' } : null;
  };
  try {
    const movie = await tmdb.resolveMeta('tmdb:27205', 'movie');
    assert.strictEqual(movie.id, 27205);
    assert.ok(urls[0].indexOf('/movie/27205') >= 0);
    const show = await tmdb.resolveMeta('tmdb:66732', 'series');
    assert.strictEqual(show.id, 66732);
    assert.ok(urls.some(function (url) { return url.indexOf('/tv/66732') >= 0; }));
    assert.strictEqual(await tmdb.resolveMeta('not-an-id', 'movie'), null);
  } finally {
    http.getJson = original;
  }
});
test('awaitMeta reuses resolved metadata and respects expired budgets', async function () {
  const meta = { id: 27205, title: 'Inception', imdbId: 'tt1375666' };
  assert.strictEqual(await tmdb.awaitMeta({ meta: meta }), meta);
  assert.strictEqual(await tmdb.awaitMeta({ metaPromise: Promise.resolve(meta) }), meta);
  assert.strictEqual(
    await tmdb.awaitMeta({ metaPromise: new Promise(function () {}), deadline: Date.now() - 1 }),
    null
  );
});
test('awaitMeta fills ids on the provider scope', async function () {
  const meta = { id: 27205, title: 'Inception', imdbId: 'tt1375666' };
  const scope = { metaPromise: Promise.resolve(meta), tmdbId: 0, imdbId: '' };
  assert.strictEqual(await tmdb.awaitMeta(scope), meta);
  assert.strictEqual(scope.meta, meta);
  assert.strictEqual(scope.tmdbId, 27205);
  assert.strictEqual(scope.imdbId, 'tt1375666');
});

section('providers');
test('registry contract', function () {
  const ids = {};
  assert.deepStrictEqual(
    providers.PROVIDERS.map(function (provider) { return provider.id; }),
    ['hdhub', 'vidrift', 'moviebox', 'hub4k', 'netmirror', 'vegamovies', 'vidlink', 'moviesdrive', 'allanime', 'hianime', 'animeworld', 'vidrock', 'toonix', 'play4u', 'bingr', 'bikiniflix', 'punkflix', 'vidnext', 'bollyflix', 'insertunit']
  );
  providers.PROVIDERS.forEach(function (provider) {
    assert.ok(provider.id, 'missing id');
    assert.ok(!ids[provider.id], 'duplicate id ' + provider.id);
    ids[provider.id] = true;
    assert.ok(provider.name, provider.id + ' missing name');
    assert.strictEqual(typeof provider.resolve, 'function', provider.id + ' missing resolve');
    assert.ok(Number(provider.raceTimeoutMs) > 0, provider.id + ' missing raceTimeoutMs');
    assert.strictEqual(provider.timeoutMs, undefined, provider.id + ' must use one race budget');
    assert.ok(provider.supports && provider.supports.movie && provider.supports.tv, provider.id + ' missing supports');
    assert.ok(provider.toggle && provider.toggle.key, provider.id + ' missing toggle metadata');
    assert.strictEqual(providers.BY_ID[provider.id], provider);
  });
});
test('settings have no per-provider toggles', function () {
  const layout = settings.onSettings();
  const providerToggleKeys = layout.filter(function (item) {
    return item.key && /^source[A-Z]/.test(item.key);
  });
  assert.strictEqual(providerToggleKeys.length, 0);
});
test('enabled filters by source toggle and media type', function () {
  const fake = [
    { id: 'movie-only', supports: { movie: true, tv: false } },
    { id: 'both', supports: { movie: true, tv: true } },
  ];
  assert.deepStrictEqual(
    providers.enabled({}, 'tv', fake).map(function (provider) { return provider.id; }),
    ['both']
  );
  assert.deepStrictEqual(
    providers.enabled({ both: false }, 'movie', fake).map(function (provider) { return provider.id; }),
    ['movie-only']
  );
});
test('racer returns fast results and isolates failures', async function () {
  const logs = [];
  const out = await racer.race(
    [
      {
        id: 'fast',
        name: 'Fast',
        raceTimeoutMs: 1000,
        resolve: async function () { return [{ url: 'https://example.com/1.m3u8' }]; },
      },
      {
        id: 'bad',
        name: 'Bad',
        raceTimeoutMs: 300,
        resolve: async function () { throw new Error('boom'); },
      },
      {
        id: 'slow',
        name: 'Slow',
        raceTimeoutMs: 300,
        resolve: function () { return new Promise(function () {}); },
      },
    ],
    {
      settings: { requestTimeout: 1 },
      log: function (message) { logs.push(message); },
    },
    function (raw, provider) {
      return { url: raw.url, provider: provider.name };
    }
  );
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].provider, 'Fast');
  assert.ok(logs.some(function (message) { return message.indexOf('done:') >= 0; }));
});
test('racer lets slow providers use their full budget', async function () {
  const out = await racer.race(
    [
      {
        id: 'fast',
        name: 'Fast',
        raceTimeoutMs: 1000,
        resolve: async function () { return [{ url: 'https://example.com/fast.m3u8' }]; },
      },
      {
        id: 'slow',
        name: 'Slow',
        raceTimeoutMs: 6000,
        resolve: function () {
          return new Promise(function (resolve) {
            setTimeout(function () {
              resolve([{ url: 'https://example.com/slow.m3u8' }]);
            }, 5200);
          });
        },
      },
    ],
    {
      settings: {},
      log: function () {},
    },
    function (raw, provider) {
      return { url: raw.url, provider: provider.name };
    }
  );
  assert.deepStrictEqual(out.map(function (s) { return s.provider; }).sort(), ['Fast', 'Slow']);
});
test('racer normalizes with metadata resolved during provider work', async function () {
  let releaseMeta = null;
  const metaPromise = new Promise(function (resolve) { releaseMeta = resolve; });
  const out = await racer.race(
    [
      {
        id: 'metadata',
        name: 'Metadata',
        raceTimeoutMs: 1000,
        resolve: function () {
          return new Promise(function (resolve) {
            releaseMeta({ title: 'Inception' });
            setTimeout(function () {
              resolve([{ url: 'https://example.com/1.m3u8' }]);
            }, 10);
          });
        },
      },
    ],
    {
      settings: { requestTimeout: 10 },
      log: function () {},
      metaPromise: metaPromise,
    },
    function (raw, provider, ctx) {
      return { url: raw.url, title: ctx.meta && ctx.meta.title ? ctx.meta.title : '' };
    }
  );
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].title, 'Inception');
});
test('racer aborts unfinished providers when it finishes', async function () {
  let aborted = false;
  const out = await racer.race(
    [
      {
        id: 'fast',
        name: 'Fast',
        raceTimeoutMs: 1000,
        resolve: async function () { return [{ url: 'https://example.com/1.m3u8' }]; },
      },
      {
        id: 'slow',
        name: 'Slow',
        raceTimeoutMs: 5000,
        resolve: function (ctx) {
          return new Promise(function () {
            if (ctx.signal) {
              ctx.signal.addEventListener('abort', function () {
                aborted = true;
              });
            }
          });
        },
      },
    ],
    {
      settings: { requestTimeout: 1 },
      log: function () {},
    },
    function (raw, provider) {
      return { url: raw.url, provider: provider.name };
    }
  );
  await new Promise(function (resolve) { setTimeout(resolve, 50); });
  assert.strictEqual(out.length, 1);
  assert.strictEqual(aborted, true);
});
test('racer finishes early instead of waiting out slow stragglers', async function () {
  const providers = [];
  for (let i = 0; i < 5; i += 1) {
    providers.push({
      id: 'p' + i,
      name: 'P' + i,
      raceTimeoutMs: 8000,
      resolve: async function () {
        return [
          { url: 'https://example.com/' + i + 'a.m3u8' },
          { url: 'https://example.com/' + i + 'b.m3u8' },
        ];
      },
    });
  }
  providers.push({
    id: 'straggler',
    name: 'Straggler',
    raceTimeoutMs: 8000,
    resolve: function () { return new Promise(function () {}); },
  });
  providers.push({
    id: 'straggler2',
    name: 'Straggler2',
    raceTimeoutMs: 8000,
    resolve: function () { return new Promise(function () {}); },
  });
  const startedAt = Date.now();
  const out = await racer.race(providers, { settings: {}, log: function () {} }, function (raw, provider) {
    return { url: raw.url, provider: provider.name };
  });
  const elapsed = Date.now() - startedAt;
  assert.strictEqual(out.length, 10);
  assert.ok(elapsed < 2500, 'race took ' + elapsed + 'ms, stragglers were not cut');
});
test('racer waits out a pending slow-tagged provider', async function () {
  const mk = function (id, streams, ms) {
    return {
      id: id, name: id.toUpperCase(), raceTimeoutMs: 6000,
      resolve: function () {
        return new Promise(function (resolve) {
          setTimeout(function () {
            resolve(streams.map(function (n) { return { url: 'https://example.com/' + id + n + '.m3u8' }; }));
          }, ms);
        });
      },
    };
  };
  const slow = mk('slowtag', [1], 1800);
  slow.speed = 'slow';
  const providers = [mk('a', [1, 2], 0), mk('b', [1, 2], 0), mk('c', [1, 2], 0), mk('d', [], 300), slow, mk('e', [], 9000)];
  const startedAt = Date.now();
  const out = await racer.race(providers, { settings: {}, log: function () {} }, function (raw, provider) {
    return { url: raw.url, provider: provider.name };
  });
  const elapsed = Date.now() - startedAt;
  assert.ok(out.some(function (s) { return s.provider === 'SLOWTAG'; }), 'slow-tagged provider was stranded');
  assert.ok(elapsed >= 1700 && elapsed < 4000, 'race took ' + elapsed + 'ms');
});
test('racer waits out a slow provider even with a large fast haul', async function () {
  const providers = [];
  for (let i = 0; i < 6; i += 1) {
    providers.push({
      id: 'f' + i, name: 'F' + i, raceTimeoutMs: 8000,
      resolve: async function () {
        return [
          { url: 'https://example.com/f' + i + 'a.m3u8' },
          { url: 'https://example.com/f' + i + 'b.m3u8' },
        ];
      },
    });
  }
  providers.push({
    id: 'slowtag', name: 'SLOWTAG', speed: 'slow', raceTimeoutMs: 8000,
    resolve: function () {
      return new Promise(function (resolve) {
        setTimeout(function () { resolve([{ url: 'https://example.com/slow.m3u8' }]); }, 2200);
      });
    },
  });
  const startedAt = Date.now();
  const out = await racer.race(providers, { settings: {}, log: function () {} }, function (raw, provider) {
    return { url: raw.url, provider: provider.name };
  });
  assert.ok(out.some(function (s) { return s.provider === 'SLOWTAG'; }), 'slow-tagged provider was stranded by a large fast haul');
  assert.ok(Date.now() - startedAt >= 2000, 'race finished before the slow provider settled');
});
test('racer finishes after slow grace when fast streams are already enough', async function () {
  const providers = [];
  for (let i = 0; i < 6; i += 1) {
    providers.push({
      id: 'f' + i, name: 'F' + i, raceTimeoutMs: 8000,
      resolve: async function () {
        return [
          { url: 'https://example.com/f' + i + 'a.m3u8' },
          { url: 'https://example.com/f' + i + 'b.m3u8' },
        ];
      },
    });
  }
  providers.push({
    id: 'slowtag', name: 'SLOWTAG', speed: 'slow', raceTimeoutMs: 8000,
    resolve: function () {
      return new Promise(function (resolve) {
        setTimeout(function () { resolve([{ url: 'https://example.com/slow.m3u8' }]); }, 6500);
      });
    },
  });
  const startedAt = Date.now();
  const out = await racer.race(providers, { settings: {}, log: function () {} }, function (raw, provider) {
    return { url: raw.url, provider: provider.name };
  });
  const elapsed = Date.now() - startedAt;
  assert.strictEqual(out.length, 12);
  assert.ok(!out.some(function (s) { return s.provider === 'SLOWTAG'; }), 'slow provider should be cut after grace');
  assert.ok(elapsed >= 3900 && elapsed < 5600, 'race took ' + elapsed + 'ms');
});
test('racer status probes still wait for every provider', async function () {
  const reported = [];
  const providers = [
    {
      id: 'a', name: 'A', raceTimeoutMs: 1000,
      resolve: async function () { return [{ url: 'https://example.com/a.m3u8' }]; },
    },
    {
      id: 'b', name: 'B', raceTimeoutMs: 1000,
      resolve: function () {
        return new Promise(function (resolve) {
          setTimeout(function () { resolve([{ url: 'https://example.com/b.m3u8' }]); }, 300);
        });
      },
    },
  ];
  const out = await racer.race(providers, {
    settings: {},
    log: function () {},
    onProviderResult: function (result) { reported.push(result.id); },
  }, function (raw, provider) { return { url: raw.url, provider: provider.name }; });
  assert.strictEqual(out.length, 2);
  assert.deepStrictEqual(reported.sort(), ['a', 'b']);
});

section('factory');
test('provider work starts before metadata resolves', async function () {
  const original = tmdb.resolveMeta;
  let releaseMeta = null;
  const gate = new Promise(function (resolve) { releaseMeta = resolve; });
  let started = false;
  tmdb.resolveMeta = function () { return gate; };
  try {
    const provider = {
      id: 'fake',
      name: 'Fake',
      supports: { movie: true, tv: true },
      raceTimeoutMs: 1000,
      resolve: async function () {
        started = true;
        return [{ url: 'https://example.com/1.m3u8', type: 'hls', height: 1080 }];
      },
    };
    const api = factory.createPlugin(provider);
    const pending = api.getStreams('tt1375666', 'movie', null, null);
    await new Promise(function (resolve) { setTimeout(resolve, 20); });
    assert.strictEqual(started, true);
    releaseMeta(null);
    const streams = await pending;
    assert.strictEqual(streams.length, 1);
  } finally {
    tmdb.resolveMeta = original;
  }
});

section('styles');
const styles = require('../src/indstream/styles');
const HDR_RAW = {
  url: 'https://example.com/inception.2160p.mkv',
  type: 'mp4',
  quality: '2160p',
  height: 2160,
  size: '65.95 GB',
  language: 'English, Hindi',
  releaseText: 'Inception.2010.2160p.BluRay.REMUX.DV.HDR.10bit.HEVC.Hindi.DDP.English.Atmos.5.1.mkv',
};
const HDR_CTX = { season: 0, episode: 0, meta: { title: 'Inception', year: '2010', originalLanguage: 'English' } };
test('lightgdrive renders declared specs only', function () {
  const out = styles.renderNameTitle({ id: 'hdhub', name: 'HdHub' }, HDR_RAW, HDR_CTX, 'lightgdrive');
  assert.strictEqual(out.name, 'HdHub 2160p');
  assert.ok(out.title.indexOf('📁 Inception (2010)') === 0);
  assert.ok(out.title.indexOf('BluRay') >= 0);
  assert.ok(out.title.indexOf('HEVC') >= 0);
  assert.ok(out.title.indexOf('📦 65.95 GB') >= 0);
  assert.ok(out.title.indexOf('🇬🇧') >= 0);
});
test('lightgdrive episode tag', function () {
  const raw = Object.assign({}, HDR_RAW, { quality: '1080p', height: 1080, releaseText: 'Stranger.Things.S01E01.1080p.WEB-DL.DDP5.1.H.264.mkv' });
  const ctx = { season: 1, episode: 1, meta: { title: 'Stranger Things', year: '2016' } };
  const out = styles.renderNameTitle({ id: 'netmirror', name: 'NetMirror' }, raw, ctx, 'lightgdrive');
  assert.strictEqual(out.name, 'NetMirror 1080p');
  assert.ok(out.title.indexOf('S01E01') >= 0);
  assert.ok(out.title.indexOf('WEB-DL') >= 0);
});
test('unknown release text omits spec lines instead of guessing', function () {
  const raw = { url: 'https://example.com/v.mp4', type: 'mp4', quality: '1080p', height: 1080, language: '' };
  const out = styles.renderNameTitle({ id: 'sample', name: 'Sample' }, raw, { season: 0, episode: 0 }, 'lightgdrive');
  assert.ok(out.title.indexOf('🎥') < 0);
  assert.ok(out.title.indexOf('📺') < 0);
  assert.ok(out.title.indexOf('🔍 Sample') >= 0);
});
test('url file name feeds spec parsing when no release text is declared', function () {
  const raw = {
    url: 'https://r2.example.com/movies/Inception.2010.2160p.BluRay.REMUX.DV.HDR.10bit.HEVC.Hindi.DDP.English.Atmos.5.1.mkv',
    type: 'mp4', quality: '2160p', height: 2160, size: '65.95 GB', language: 'Hindi, English',
  };
  const ctx = { type: 'movie', season: 0, episode: 0, meta: { title: 'Inception', year: '2010', originalLanguage: 'English' } };
  const out = styles.renderNameTitle({ id: 'sample', name: 'Sample' }, raw, ctx, 'indstream');
  assert.ok(out.title.indexOf('💿 BluRay REMUX') >= 0);
  assert.ok(out.title.indexOf('🔆 DV HDR') >= 0);
  assert.ok(out.title.indexOf('🎞️ HEVC 10bit') >= 0);
  assert.ok(out.title.indexOf('🎧 Atmos · DD+') >= 0);
  assert.ok(out.title.indexOf('🔊 5.1') >= 0);
});
test('opaque url with no release text yields no spec lines', function () {
  const raw = { url: 'https://cdn.example.com/master.m3u8?token=abc123', type: 'hls', quality: '1080p', height: 1080, language: '' };
  const out = styles.renderNameTitle({ id: 'sample', name: 'Sample' }, raw, { type: 'movie', season: 0, episode: 0 }, 'lightgdrive');
  assert.ok(out.title.indexOf('🎥') < 0);
  assert.ok(out.title.indexOf('📺') < 0);
  assert.ok(out.title.indexOf('🎞️') < 0);
  assert.ok(out.title.indexOf('🔍 Sample') >= 0);
});
test('releaseNameFromUrl takes only the last path segment', function () {
  assert.strictEqual(styles._test.releaseNameFromUrl('https://cdn.example.com/movies/Inception.mkv?x=1#frag'), 'Inception.mkv');
  assert.strictEqual(styles._test.releaseNameFromUrl('https://cdn.example.com/'), '');
  assert.strictEqual(styles._test.releaseNameFromUrl(''), '');
});
test('indstream is the default signature style', function () {
  assert.strictEqual(styles.DEFAULT_STYLE, 'indstream');
  assert.strictEqual(styles.STYLE_OPTIONS[0].id, 'indstream');
});
test('indstream renders one icon per meaning', function () {
  const ctx = Object.assign({ type: 'movie' }, HDR_CTX);
  const out = styles.renderNameTitle({ id: 'hdhub', name: 'HdHub' }, HDR_RAW, ctx, 'indstream');
  assert.strictEqual(out.name, 'IND 4K · HdHub');
  assert.strictEqual(out.title, [
    '🎬 Inception (2010)',
    '💿 BluRay REMUX · 🔆 DV HDR · 🎞️ HEVC 10bit · 💾 65.95 GB',
    '🎧 Atmos · DD+ · 🔊 5.1',
    'Lang: Multi 🌐 English 🇬🇧 Hindi 🇮🇳',
  ].join('\n'));
});
test('indstream marks a series and shows the episode once', function () {
  const raw = Object.assign({}, HDR_RAW, { quality: '1080p', height: 1080, language: 'English', subtitles: [{ label: 'English' }, { label: 'Hindi' }], releaseText: 'Stranger.Things.S01E01.1080p.WEB-DL.DDP5.1.H.264.mkv' });
  const ctx = { type: 'tv', season: 1, episode: 1, meta: { title: 'Stranger Things', year: '2016' } };
  const out = styles.renderNameTitle({ id: 'netmirror', name: 'NetMirror' }, raw, ctx, 'indstream');
  assert.strictEqual(out.name, 'IND 1080p · NetMirror');
  assert.ok(out.title.indexOf('📺 Stranger Things (2016) · S01E01') === 0);
  assert.strictEqual(out.title.split('S01E01').length - 1, 1);
  assert.ok(out.title.indexOf('☁️ WEB-DL') >= 0);
  assert.ok(out.title.indexOf('Lang: English 🇬🇧') >= 0);
  assert.ok(out.title.indexOf('Subtitle: 💬 English 💬 Hindi') >= 0);
});
test('indstream maps each declared source to its own mark', function () {
  const cases = [
    ['BluRay', '💿'],
    ['WEB-DL', '☁️'],
    ['HDTV', '📡'],
    ['DVDRip', '📀'],
    ['CAM', '📹'],
    ['HDRip', '🎥'],
  ];
  cases.forEach(function (item) {
    const raw = { url: 'https://example.com/a.mkv', quality: '1080p', height: 1080, size: '1 GB', releaseText: item[0] + ' HEVC' };
    const out = styles.renderNameTitle({ id: 'src', name: 'Src' }, raw, { type: 'movie', season: 0, episode: 0 }, 'indstream');
    assert.ok(out.title.indexOf(item[1] + ' ' + item[0]) >= 0, item[0] + ' icon missing');
  });
});
test('indstream renders Multi beyond three audio languages and invents nothing', function () {
  const raw = { url: 'https://example.com/v.mp4', type: 'mp4', quality: '1080p', height: 1080, language: 'German, English, Spanish, French, Hindi' };
  const out = styles.renderNameTitle({ id: 'sample', name: 'Sample' }, raw, { type: 'movie', season: 0, episode: 0, meta: { title: 'Inception', year: '2010' } }, 'indstream');
  assert.ok(out.title.indexOf('Lang: Multi 🌐') >= 0);
  assert.ok(out.title.indexOf('German') < 0);
  assert.ok(out.title.indexOf('💿') < 0);
  assert.ok(out.title.indexOf('💾') < 0);
});
test('indstream puts the original audio language first', function () {
  const raw = { url: 'https://example.com/v.mp4', type: 'mp4', quality: '1080p', height: 1080, language: 'English, Hindi, Korean' };
  const ctx = { type: 'movie', season: 0, episode: 0, meta: { title: 'Parasite', year: '2019', originalLanguage: 'Korean' } };
  const out = styles.renderNameTitle({ id: 'sample', name: 'Sample' }, raw, ctx, 'indstream');
  assert.ok(out.title.indexOf('Lang: Multi 🌐 Korean 🇰🇷 Hindi 🇮🇳 English 🇬🇧') >= 0);
});
test('invalid style falls back to the default signature', function () {
  const out = styles.renderNameTitle({ id: 'hdhub', name: 'HdHub' }, HDR_RAW, HDR_CTX, 'nope');
  assert.strictEqual(out.name, 'IND 4K · HdHub');
});
test('sub-server name joins the heading from the stream host', function () {
  const raw = { url: 'https://bcdnxw.hakunaymatata.com/resource/x.mp4', quality: '1080p', height: 1080, language: 'English' };
  const out = styles.renderNameTitle({ id: 'moviebox', name: 'MovieBox' }, raw, { type: 'movie', season: 0, episode: 0 }, 'indstream');
  assert.strictEqual(out.name, 'IND 1080p · MovieBox · hakunaymatata');
});
test('a plain declared sub-server wins over a generic stream host', function () {
  const raw = { url: 'https://hls.dramahot.top/x.m3u8', quality: '1080p', height: 1080, server: 'ZokoAnime' };
  const out = styles.renderNameTitle({ id: 'hianime', name: 'Hianime' }, raw, { type: 'movie', season: 0, episode: 0 }, 'indstream');
  assert.strictEqual(out.name, 'IND 1080p · Hianime · ZokoAnime');
  const rockRaw = { url: 'https://planetaryodyssey.xyz/x.m3u8', quality: '1080p', height: 1080, server: 'Nova' };
  const rockOut = styles.renderNameTitle({ id: 'vidrock', name: 'VidRock' }, rockRaw, { type: 'movie', season: 0, episode: 0 }, 'indstream');
  assert.strictEqual(rockOut.name, 'IND 1080p · VidRock · Nova');
});
test('a declared sub-server wins over host derivation', function () {
  const raw = { url: 'https://bucket.r2.cloudflarestorage.com/x.mkv', quality: '2160p', height: 2160, server: 'Vcloud(flsv2)', language: 'Hindi, English' };
  const out = styles.renderNameTitle({ id: 'vegamovies', name: 'Vegamovies' }, raw, { type: 'movie', season: 0, episode: 0 }, 'indstream');
  assert.strictEqual(out.name, 'IND 4K · Vegamovies · Vcloud(flsv2)');
});
test('sub-server joins headings in the other styles too', function () {
  const raw = { url: 'https://bcdnxw.hakunaymatata.com/resource/x.mp4', quality: '1080p', height: 1080, language: 'English' };
  const ctx = { type: 'movie', season: 0, episode: 0 };
  const provider = { id: 'moviebox', name: 'MovieBox' };
  assert.strictEqual(styles.renderNameTitle(provider, raw, ctx, 'lightgdrive').name, 'MovieBox 1080p · hakunaymatata');
  assert.strictEqual(styles.renderNameTitle(provider, raw, ctx, 'torbox').name, 'MovieBox (1080p) · hakunaymatata');
  assert.ok(styles.renderNameTitle(provider, raw, ctx, 'prism').name.indexOf('hakunaymatata') >= 0);
});
test('file-host brands keep their own name over a plain gateway label', function () {
  const onPx = { url: 'https://pixeldrain.dev/api/file/abc?download', quality: '1080p', height: 1080, server: 'HubCloud' };
  assert.strictEqual(
    styles.renderNameTitle({ id: 'hub4k', name: '4KHDHub' }, onPx, { type: 'movie', season: 0, episode: 0 }, 'indstream').name,
    'IND 1080p · 4KHDHub · Pixeldrain');
  const onR2 = { url: 'https://bucket.r2.cloudflarestorage.com/x.mkv', quality: '1080p', height: 1080, server: 'HubCloud' };
  assert.strictEqual(
    styles.renderNameTitle({ id: 'moviesdrive', name: 'MoviesDrive' }, onR2, { type: 'movie', season: 0, episode: 0 }, 'indstream').name,
    'IND 1080p · MoviesDrive · HubCloud');
  const onGoogle = { url: 'https://video-downloads.googleusercontent.com/x', quality: '1080p', height: 1080, server: 'HubCloud' };
  assert.strictEqual(
    styles.renderNameTitle({ id: 'hub4k', name: '4KHDHub' }, onGoogle, { type: 'movie', season: 0, episode: 0 }, 'indstream').name,
    'IND 1080p · 4KHDHub · GDrive');
});
test('hostServerOf maps known hosts and skips generic or reserved ones', function () {
  assert.strictEqual(styles._test.hostServerOf('https://video-downloads.googleusercontent.com/x'), 'GDrive');
  assert.strictEqual(styles._test.hostServerOf('https://pixeldrain.dev/api/file/x'), 'Pixeldrain');
  assert.strictEqual(styles._test.hostServerOf('https://hubcloud.ist/?id=1'), 'HubCloud');
  assert.strictEqual(styles._test.hostServerOf('https://pixel.hubcloud.mov/?id=1'), 'HubCloud');
  assert.strictEqual(styles._test.hostServerOf('https://bucket.r2.cloudflarestorage.com/x'), '');
  assert.strictEqual(styles._test.hostServerOf('https://host.workers.dev/x'), '');
  assert.strictEqual(styles._test.hostServerOf('https://d123.cloudfront.net/x.m3u8'), '');
  assert.strictEqual(styles._test.hostServerOf('https://example.com/x.mp4'), '');
  assert.strictEqual(styles._test.hostServerOf('http://localhost:8080/x.mp4'), '');
  assert.strictEqual(styles._test.hostServerOf('not a url'), '');
});
test('a sub-server equal to the provider name is not repeated', function () {
  const raw = { url: 'https://segments.punkflix.site/x.m3u8', quality: '1080p', height: 1080 };
  const out = styles.renderNameTitle({ id: 'punkflix', name: 'Punkflix' }, raw, { type: 'movie', season: 0, episode: 0 }, 'indstream');
  assert.strictEqual(out.name, 'IND 1080p · Punkflix');
});
test('toonix server keys map to their display labels', function () {
  const toonix = require('../src/indstream/providers/toonix');
  assert.strictEqual(toonix._test.labelOfKey('ra'), 'Server 1');
  assert.strictEqual(toonix._test.labelOfKey('ad-hx'), 'Server 2');
  assert.strictEqual(toonix._test.labelOfKey('other'), '');
});
test('toonix search queries fall back to the short title', function () {
  const toonix = require('../src/indstream/providers/toonix');
  assert.deepStrictEqual(
    toonix._test.searchQueries(['Demon Slayer: Kimetsu no Yaiba']),
    ['Demon Slayer: Kimetsu no Yaiba', 'Demon Slayer']
  );
  assert.deepStrictEqual(toonix._test.searchQueries(['Your Name', 'Your Name']), ['Your Name']);
  const cards = [
    { url: 'm', title: 'Demon Slayer Infinity Castle', movie: true },
    { url: 's', title: 'Demon Slayer: Kimetsu no Yaiba', movie: false },
  ];
  assert.strictEqual(toonix._test.pickCard(cards, 'Demon Slayer', false).url, 's');
  assert.strictEqual(toonix._test.pickCard(cards, 'Demon Slayer Infinity Castle', true).url, 'm');
  assert.strictEqual(toonix._test.pickCard(cards, 'Unrelated Show', false), null);
});
test('style default stays in sync across server and UI', function () {
  const root = path.join(__dirname, '..');
  const ui = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
  const page = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
  assert.ok(ui.indexOf("streamStyle: '" + styles.DEFAULT_STYLE + "'") >= 0, 'UI config default');
  assert.ok(ui.indexOf("const DEFAULT_STYLE = '" + styles.DEFAULT_STYLE + "'") >= 0, 'UI fallback default');
  assert.ok(page.indexOf('value="' + styles.DEFAULT_STYLE + '"') >= 0, 'page initial option');
});
test('recommended sources stay in sync across server and UI', function () {
  const root = path.join(__dirname, '..');
  const server = fs.readFileSync(path.join(root, 'index.js'), 'utf8');
  const ui = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
  const read = function (text) {
    const match = text.match(/const RECOMMENDED_IDS = (\[[^\]]+\]);/);
    return match ? JSON.parse(match[1].replace(/'/g, '"')) : null;
  };
  const serverList = read(server);
  const uiList = read(ui);
  assert.ok(serverList && uiList, 'both layers declare the default sources');
  assert.deepStrictEqual(serverList, uiList);
  assert.strictEqual(serverList.indexOf('netmirror'), -1, 'down source must not be recommended');
  assert.strictEqual(serverList.indexOf('allanime'), -1, 'challenged source must not be recommended');
  assert.ok(/p:\s*RECOMMENDED_IDS\.slice\(\)/.test(server), 'server defaults to the recommended set');
  assert.ok(/p:\s*RECOMMENDED_IDS\.slice\(\)/.test(ui), 'UI defaults to the recommended set');
});
test('every preset renders without throwing', function () {
  styles.STYLE_IDS.forEach(function (id) {
    const samples = styles.previewSamples(id);
    assert.strictEqual(samples.length, 3);
    samples.forEach(function (sample) {
      assert.ok(sample.name && sample.title, 'empty render for ' + id);
    });
  });
});

section('display languages');
test('sortDisplayLanguages orders original first, then hindi, then english', function () {
  assert.deepStrictEqual(util.sortDisplayLanguages(['English', 'Hindi', 'French', 'German'], 'German'), ['German', 'Hindi', 'English', 'French']);
  assert.deepStrictEqual(util.sortDisplayLanguages(['English', 'Telugu', 'Tamil'], 'Tamil'), ['Tamil', 'English', 'Telugu']);
  assert.deepStrictEqual(util.sortDisplayLanguages(['English', 'Hindi'], ''), ['Hindi', 'English']);
});
test('capDisplayLanguages caps at three and renders Multi beyond', function () {
  assert.deepStrictEqual(util.capDisplayLanguages(['Hindi', 'English', 'German'], ''), ['Hindi', 'English', 'German']);
  assert.deepStrictEqual(util.capDisplayLanguages(['Hindi', 'English', 'German', 'French'], ''), ['Multi']);
  assert.deepStrictEqual(util.capDisplayLanguages(['Tamil', 'English', 'Hindi', 'Telugu'], ''), ['Multi']);
});
test('renderNameTitle caps embedded language lists at Multi', function () {
  const raw = { url: 'https://example.com/x.m3u8', type: 'hls', quality: '1080p', height: 1080, language: 'German, English, Spanish, French, Hindi, Italian, Japanese, Polish, Portuguese, Turkish' };
  const ctx = { season: 0, episode: 0, meta: { title: 'Inception', year: '2010' } };
  const out = styles.renderNameTitle({ id: 'vidly', name: 'Vidly' }, raw, ctx, 'lightgdrive');
  assert.ok(out.title.indexOf('Multi') >= 0);
  assert.ok(out.title.indexOf('German') < 0);
  assert.ok(out.title.indexOf('Japanese') < 0);
});
test('renderNameTitle shows original first then hindi then english', function () {
  const raw = { url: 'https://example.com/x.mp4', type: 'mp4', quality: '1080p', height: 1080, language: 'English, Hindi, French' };
  const ctx = { season: 0, episode: 0, meta: { title: 'Inception', year: '2010', originalLanguage: 'fr' } };
  const out = styles.renderNameTitle({ id: 'hdhub', name: 'HdHub' }, raw, ctx, 'gdrive');
  const fr = out.title.indexOf('French');
  const hi = out.title.indexOf('Hindi');
  const en = out.title.indexOf('English');
  assert.ok(fr >= 0 && hi > fr && en > hi, 'expected French, Hindi, English order in: ' + out.title);
});

section('racer');
test('capOf honors the ui timeout per provider', function () {
  assert.strictEqual(racer.capOf({ raceTimeoutMs: 9000 }, { requestTimeout: 5 }), 5000);
  assert.strictEqual(racer.capOf({ raceTimeoutMs: 3000 }, { requestTimeout: 5 }), 5000);
  assert.strictEqual(racer.capOf({ raceTimeoutMs: 3000 }, { requestTimeout: 10 }), 10000);
  assert.strictEqual(racer.capOf({ raceTimeoutMs: 4321 }, {}), 4321);
  assert.strictEqual(racer.capOf({ raceTimeoutMs: 0 }, { requestTimeout: 0 }), 12000);
});
test('every provider gets the full selected timeout', function () {
  assert.strictEqual(racer.capOf({ raceTimeoutMs: 12000 }, { requestTimeout: 5 }), 5000);
  assert.strictEqual(racer.capOf({ raceTimeoutMs: 12000 }, { requestTimeout: 7 }), 7000);
  assert.strictEqual(racer.capOf({ raceTimeoutMs: 12000 }, { requestTimeout: 10 }), 10000);
  assert.strictEqual(racer.capOf({ raceTimeoutMs: 3000 }, { requestTimeout: 10 }), 10000);
});
test('default provider timeout is 7s in every layer', function () {
  assert.strictEqual(settings.getSettings().requestTimeout, 7);
  const root = path.join(__dirname, '..');
  const server = fs.readFileSync(path.join(root, 'index.js'), 'utf8');
  const ui = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
  assert.ok(/requestTimeout:\s*'7'/.test(server));
  assert.ok(/requestTimeout:\s*'7'/.test(ui));
});
test('http server timeout exceeds the largest selectable provider budget', function () {
  const src = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
  const match = src.match(/server\.requestTimeout\s*=\s*(\d+)/);
  assert.ok(match, 'server.requestTimeout must be set explicitly');
  assert.ok(Number(match[1]) > 15000 + 9000, 'server timeout must outlast the 15s budget plus racer hard-stop margin');
});
test('provider timeout options are 5s, 7s, 10s and 15s', function () {
  const root = path.join(__dirname, '..');
  const layout = settings.SETTINGS_LAYOUT.filter(function (item) { return item.key === 'requestTimeout'; })[0];
  assert.deepStrictEqual(layout.options.map(function (opt) { return opt.value; }), ['5', '7', '10', '15']);
  const html = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
  const buttons = html.match(/<button data-value="(\d+)" type="button"[^>]*>\d+s<\/button>/g) || [];
  assert.deepStrictEqual(buttons.map(function (tag) { return tag.match(/data-value="(\d+)"/)[1]; }), ['5', '7', '10', '15']);
  const ui = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
  assert.ok(/\['5', '7', '10', '15'\]/.test(ui));
  const server = fs.readFileSync(path.join(root, 'index.js'), 'utf8');
  assert.ok(/\['5', '7', '10', '15'\]/.test(server));
});

section('cache');
test('cached values are reused without re-running the producer', async function () {
  const calls = { n: 0 };
  const cache = cacheLib.createTtlCache({ ttlMs: 60000, maxEntries: 10, now: function () { return 1000; } });
  const first = await cache.get('k', async function () { calls.n += 1; return [{ url: 'a' }]; });
  const second = await cache.get('k', async function () { calls.n += 1; return [{ url: 'b' }]; });
  assert.strictEqual(calls.n, 1);
  assert.strictEqual(first.cached, false);
  assert.strictEqual(second.cached, true);
  assert.strictEqual(second.value[0].url, 'a');
});
test('empty results are never cached', async function () {
  const calls = { n: 0 };
  const cache = cacheLib.createTtlCache({ ttlMs: 60000, maxEntries: 10, now: function () { return 1000; } });
  await cache.get('k', async function () { calls.n += 1; return []; });
  const again = await cache.get('k', async function () { calls.n += 1; return []; });
  assert.strictEqual(calls.n, 2);
  assert.strictEqual(again.cached, false);
});
test('entries expire after the ttl', async function () {
  let t = 1000;
  const calls = { n: 0 };
  const cache = cacheLib.createTtlCache({ ttlMs: 1000, maxEntries: 10, now: function () { return t; } });
  await cache.get('k', async function () { calls.n += 1; return [{ url: 'a' }]; });
  t = 2500;
  const fresh = await cache.get('k', async function () { calls.n += 1; return [{ url: 'b' }]; });
  assert.strictEqual(calls.n, 2);
  assert.strictEqual(fresh.value[0].url, 'b');
});
test('oldest entries are evicted past maxEntries', async function () {
  const cache = cacheLib.createTtlCache({ ttlMs: 60000, maxEntries: 2, now: function () { return 1000; } });
  const mk = function (id) { return async function () { return [{ url: id }]; }; };
  await cache.get('a', mk('a'));
  await cache.get('b', mk('b'));
  await cache.get('c', mk('c'));
  assert.strictEqual(cache.size(), 2);
  const a = await cache.get('a', mk('a2'));
  assert.strictEqual(a.value[0].url, 'a2');
  assert.strictEqual(a.cached, false);
});
test('concurrent identical requests join a single producer', async function () {
  const calls = { n: 0 };
  const cache = cacheLib.createTtlCache({ ttlMs: 60000, maxEntries: 10, now: function () { return 1000; } });
  const producer = async function () {
    calls.n += 1;
    await new Promise(function (resolve) { setImmediate(resolve); });
    return [{ url: 'x' }];
  };
  const out = await Promise.all([cache.get('k', producer), cache.get('k', producer)]);
  assert.strictEqual(calls.n, 1);
  assert.strictEqual(out[0].value[0].url, 'x');
  assert.strictEqual(out[1].value[0].url, 'x');
});

section('userStore');
test('userStore keeps one config per account and reloads it from disk', async function () {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'indstream-users-'));
  try {
    const store = userStore.createUserStore({ dir: dir });
    assert.strictEqual(store.get('missing'), null);
    await store.set('user-a', { p: ['hdhub'], minQuality: '1080' });
    await store.set('user-b', { p: [], langs: ['Hindi'] });
    await store.flush();

    const reloaded = userStore.createUserStore({ dir: dir });
    assert.deepStrictEqual(reloaded.get('user-a'), { p: ['hdhub'], minQuality: '1080' });
    assert.deepStrictEqual(reloaded.get('user-b'), { p: [], langs: ['Hindi'] });
    assert.strictEqual(reloaded.get('missing'), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test('userStore migrates legacy entries to a tokenized preset', async function () {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'indstream-users-'));
  try {
    fs.writeFileSync(path.join(dir, 'user-settings.json'), JSON.stringify({
      'user-a': { cfg: { p: ['hdhub'] }, updatedAt: 1 },
    }));
    const store = userStore.createUserStore({ dir: dir });
    const account = store.getAccount('user-a');
    assert.strictEqual(account.profiles.length, 1);
    assert.deepStrictEqual(account.profiles[0].cfg, { p: ['hdhub'] });
    assert.ok(/^[A-Za-z0-9_-]{16,64}$/.test(account.profiles[0].token));
    assert.strictEqual(store.findByToken(account.profiles[0].token).profile.name, 'Default');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test('userStore syncs preset profiles with stable addon tokens', async function () {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'indstream-users-'));
  try {
    const store = userStore.createUserStore({ dir: dir });
    const account = store.setAccount('user-a', {
      profiles: [
        { id: 'p1', name: 'Movie night', cfg: { p: ['hdhub'], langs: ['Hindi'] } },
        { id: 'p2', name: 'Work', cfg: { p: ['vidly'] } },
      ],
      activeId: 'p2',
    });
    await store.flush();
    assert.strictEqual(account.profiles.length, 2);
    assert.strictEqual(account.activeId, 'p2');
    account.profiles.forEach(function (profile) {
      assert.ok(/^[A-Za-z0-9_-]{16,64}$/.test(profile.token));
    });
    assert.strictEqual(store.get('user-a').p[0], 'vidly');
    const hit = store.findByToken(account.profiles[0].token);
    assert.strictEqual(hit.profile.name, 'Movie night');
    assert.deepStrictEqual(hit.profile.cfg.langs, ['Hindi']);

    const reloaded = userStore.createUserStore({ dir: dir });
    const hitAfterReload = reloaded.findByToken(account.profiles[0].token);
    assert.strictEqual(hitAfterReload.profile.name, 'Movie night');

    const again = reloaded.setAccount('user-a', {
      profiles: [{ id: 'p1', name: 'Movie night', cfg: { p: ['hdhub'], langs: ['English'] } }],
      activeId: 'p1',
    });
    assert.strictEqual(again.profiles[0].token, account.profiles[0].token);
    assert.deepStrictEqual(again.profiles[0].cfg.langs, ['English']);
    assert.strictEqual(reloaded.findByToken(account.profiles[1].token), null);
    await reloaded.flush();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test('userStore ignores malformed files and empty keys', async function () {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'indstream-users-'));
  try {
    fs.writeFileSync(path.join(dir, 'user-settings.json'), 'not json');
    const store = userStore.createUserStore({ dir: dir });
    assert.strictEqual(store.get('user-a'), null);
    await store.set('', { p: ['hdhub'] });
    await store.set('user-a', null);
    assert.strictEqual(store.get('user-a'), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

main();
