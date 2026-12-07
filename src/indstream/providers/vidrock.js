'use strict';

const crypto = require('crypto');
const http = require('../http');
const util = require('../util');
const tmdb = require('../tmdb');

const ORIGIN = 'https://vidrock.net';
const API = ORIGIN + '/api';
const KEY = Buffer.from('7f3e9c2a8b5d1f4e6a9c3b7d2e5f8a1c4b6d9e2f5a8c1b4d7e9f2a5c8b1d4e7f', 'hex');

function decode(value) {
  let b64 = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4;
  if (pad === 2) b64 += '==';
  else if (pad === 3) b64 += '=';
  else if (pad === 1) throw new Error('bad base64url');
  const buf = Buffer.from(b64, 'base64');
  if (buf.length < 28) throw new Error('ciphertext too short');
  const iv = buf.slice(0, 12);
  const tag = buf.slice(buf.length - 16);
  const data = buf.slice(12, buf.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', KEY, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

function heightFromUrl(url) {
  const m = String(url || '').match(/\/(2160|1440|1080|720|480|360)(?:p)?\//i);
  return m ? Number(m[1]) : util.parseHeight(url);
}

module.exports = {
  id: 'vidrock',
  name: 'VidRock',
  speed: 'fast',
  supports: { movie: true, tv: true },
  raceTimeoutMs: 7000,
  toggle: {
    key: 'sourceVidrock',
    label: 'VidRock',
    description: 'Multi-server HLS catalogue with language-labelled streams.',
  },

  async resolve(ctx) {
    const net = ctx.http || http;
    let tmdbId = Number(ctx.tmdbId) || 0;
    if (!tmdbId) {
      const meta = await tmdb.awaitMeta(ctx, 1000);
      tmdbId = meta && Number(meta.id) ? Number(meta.id) : 0;
    }
    if (!tmdbId) {
      ctx.log('vidrock: missing id, skipping');
      return [];
    }

    const type = ctx.type === 'tv' || ctx.type === 'series' ? 'tv' : 'movie';
    const path = type === 'tv'
      ? 'tv/' + tmdbId + '/' + (Number(ctx.season) || 1) + '/' + (Number(ctx.episode) || 1)
      : 'movie/' + tmdbId;

    const json = await net.getJson(API + '/' + path, {
      timeoutMs: Math.min(Number(ctx.timeoutMs) || 8000, 8000),
      deadline: ctx.deadline,
      headers: { 'User-Agent': http.DEFAULT_UA, Referer: ORIGIN + '/', Origin: ORIGIN },
    });
    if (!json || typeof json !== 'object') return [];

    const out = [];
    const seen = {};
    Object.keys(json).forEach(function (name) {
      const info = json[name];
      if (!info || !info.url) return;
      let url = '';
      try { url = decode(info.url); } catch (error) { return; }
      if (typeof url !== 'string' || url.indexOf('http') !== 0) return;
      if (seen[url]) return;
      seen[url] = true;

      const height = heightFromUrl(url);
      if (util.isKnownBelowFloor(height, 720)) return;

      const kind = String(info.type || '').toLowerCase();
      const isHls = kind === 'hls' || /.m3u8(?:[?#]|$)/i.test(url);
      const isDash = kind === 'dash' || /.mpd(?:[?#]|$)/i.test(url);
      const language = util.languageLabel(info.language || '');
      out.push({
        provider: module.exports.name,
        url: url,
        type: isDash ? 'dash' : isHls ? 'hls' : 'mp4',
        quality: util.qualityLabel(height),
        height: height,
        language: language,
        size: '',
        title: name || '',
        headers: {
          'User-Agent': http.DEFAULT_UA,
          Referer: ORIGIN + '/',
          Origin: ORIGIN,
        },
      });
    });
    return out;
  },

  _test: {
    decode: decode,
    heightFromUrl: heightFromUrl,
  },
};
