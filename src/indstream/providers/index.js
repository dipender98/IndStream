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
const bikiniflix = require('./bikiniflix');
const punkflix = require('./punkflix');
const vidnext = require('./vidnext');
const bollyflix = require('./bollyflix');
const insertunit = require('./insertunit');

// Independent providers; the racer runs them concurrently.
const PROVIDERS = [hdhub, vidrift, moviebox, hub4k, netmirror, vegamovies, vidlink, moviesdrive, allanime, hianime, animeworld, vidrock, toonix, play4u, bingr, bikiniflix, punkflix, vidnext, bollyflix, insertunit];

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
