'use strict';

const hdhub = require('./hdhub');
const vidrift = require('./vidrift');
const moviebox = require('./moviebox');
const hub4k = require('./hub4k');
const netmirror = require('./netmirror');
const vegamovies = require('./vegamovies');
const vidlink = require('./vidlink');
const moviesdrive = require('./moviesdrive');
const allanime = require('./allanime');
const hianime = require('./hianime');
const animeworld = require('./animeworld');
const vidrock = require('./vidrock');
const toonix = require('./toonix');
const play4u = require('./play4u');
const bingr = require('./bingr');
const insertunit = require('./insertunit');
const bikiniflix = require('./bikiniflix');
const lemovie = require('./lemovie');
const punkflix = require('./punkflix');
const bollyflix = require('./bollyflix');

// Every entry is an independent provider. The racer runs them concurrently;
// none of them knows about the others.
const PROVIDERS = [hdhub, vidrift, moviebox, hub4k, netmirror, vegamovies, vidlink, moviesdrive, allanime, hianime, animeworld, vidrock, toonix, play4u, bingr, insertunit, bikiniflix, lemovie, punkflix, bollyflix];

const BY_ID = {};
PROVIDERS.forEach(function (provider) {
  BY_ID[provider.id] = provider;
});

function enabled(sources, type, list) {
  return (list || PROVIDERS).filter(function (provider) {
    if (sources && sources[provider.id] === false) return false;
    if (provider.supports && provider.supports[type] === false) return false;
    return true;
  });
}

module.exports = {
  PROVIDERS: PROVIDERS,
  BY_ID: BY_ID,
  enabled: enabled,
};
