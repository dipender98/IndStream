'use strict';
const path = require('path');
const probeLocal = require('./probe-local');

const PROVIDER_IDS = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ['hdhub', 'vidrift', 'moviebox', 'hub4k', 'netmirror', 'vegamovies', 'vidlink', 'moviesdrive', 'allanime', 'hianime', 'animeworld', 'vidrock', 'toonix', 'play4u', 'bingr', 'bikiniflix', 'punkflix', 'vidnext', 'bollyflix', 'insertunit'];

(async function () {
  for (const id of PROVIDER_IDS) {
    const provider = require(path.join(__dirname, '..', 'src', 'indstream', 'providers', id));
    const rows = await probeLocal.probe(provider, probeLocal.TITLES, 8);
    const total = rows.reduce(function (sum, row) { return sum + row.streams; }, 0);
    const avg = Math.round(rows.reduce(function (sum, row) { return sum + row.ms; }, 0) / rows.length);
    console.log(id + ' streams=' + total + ' avgMs=' + avg + ' ' + rows.map(function (r) {
      return r.title + ':' + r.streams + '(' + r.ms + 'ms)';
    }).join(' | '));
  }
})().catch(function (error) {
  console.error(error);
  process.exit(1);
});
