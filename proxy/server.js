'use strict';

const crypto = require('crypto');
const http = require('http');
const net = require('net');

const PORT = Number(process.env.PORT) || 3128;
const HOST = process.env.HOST || '0.0.0.0';
const PROXY_USER = String(process.env.PROXY_USER || '');
const PROXY_PASS = String(process.env.PROXY_PASS || '');
const AUTH_REQUIRED = !!(PROXY_USER && PROXY_PASS);
const ALLOWED_PORTS = new Set([80, 443, 8080, 8443]);

function authorized(req) {
  if (!AUTH_REQUIRED) return true;
  const header = String(req.headers['proxy-authorization'] || '');
  if (header.indexOf('Basic ') !== 0) return false;
  let decoded = '';
  try {
    decoded = Buffer.from(header.slice(6).trim(), 'base64').toString('utf8');
  } catch (e) {
    return false;
  }
  const expected = Buffer.from(PROXY_USER + ':' + PROXY_PASS);
  const actual = Buffer.from(decoded);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function deny(res) {
  res.writeHead(407, { 'Proxy-Authenticate': 'Basic realm="proxy"' });
  res.end('Proxy Authentication Required');
}

const server = http.createServer(function (req, res) {
  if (req.url === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
    return;
  }
  if (!authorized(req)) {
    deny(res);
    return;
  }
  let target;
  try {
    target = new URL(req.url || '');
  } catch (e) {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }
  if (target.protocol !== 'http:') {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }
  const port = Number(target.port) || 80;
  if (!ALLOWED_PORTS.has(port)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  const headers = Object.assign({}, req.headers);
  delete headers['proxy-authorization'];
  delete headers['proxy-connection'];
  const upstream = http.request({
    hostname: target.hostname,
    port: port,
    path: target.pathname + target.search,
    method: req.method,
    headers: headers,
  }, function (upstreamRes) {
    res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers);
    upstreamRes.pipe(res);
  });
  upstream.on('error', function () {
    if (!res.headersSent) res.writeHead(502);
    res.end();
  });
  req.pipe(upstream);
});

server.on('connect', function (req, clientSocket, head) {
  if (!authorized(req)) {
    clientSocket.write('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="proxy"\r\n\r\n');
    clientSocket.destroy();
    return;
  }
  const authority = String(req.url || '');
  const idx = authority.lastIndexOf(':');
  const host = idx > 0 ? authority.slice(0, idx).replace(/^\[|\]$/g, '') : authority;
  const port = idx > 0 ? Number(authority.slice(idx + 1)) : 443;
  if (!host || !ALLOWED_PORTS.has(port)) {
    clientSocket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
    clientSocket.destroy();
    return;
  }
  const upstream = net.connect(port, host, function () {
    clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    if (head && head.length) upstream.write(head);
    upstream.pipe(clientSocket);
    clientSocket.pipe(upstream);
  });
  clientSocket.setTimeout(120000, function () { clientSocket.destroy(); });
  upstream.setTimeout(120000, function () { upstream.destroy(); });
  upstream.on('error', function () {
    try { clientSocket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n'); } catch (e) { /* ignore */ }
    clientSocket.destroy();
    upstream.destroy();
  });
  clientSocket.on('error', function () { upstream.destroy(); });
});

server.listen(PORT, HOST, function () {
  console.log('proxy listening on ' + HOST + ':' + PORT + ' auth=' + (AUTH_REQUIRED ? 'on' : 'off'));
});
