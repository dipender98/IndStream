'use strict';

let http2 = null;
try {
  http2 = require('http2');
} catch (error) {
  http2 = null;
}
const net = require('net');
const tls = require('tls');

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

// Optional egress proxy for outbound provider requests; direct when unset.
let proxyDispatcher = null;
let proxyTarget = null;
(function initProxy() {
  const raw = String(process.env.EGRESS_PROXY_URL || '').trim();
  if (!raw) return;
  let parsed;
  try { parsed = new URL(raw); } catch (e) { return; }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return;
  try {
    proxyDispatcher = new (require('undici').ProxyAgent)(raw);
  } catch (e) {
    console.warn('provider egress proxy unavailable; using direct');
    return;
  }
  let auth = null;
  if (parsed.username) {
    try {
      const user = decodeURIComponent(parsed.username);
      const pass = decodeURIComponent(parsed.password || '');
      auth = 'Basic ' + Buffer.from(user + ':' + pass).toString('base64');
    } catch (e) { /* ignore */ }
  }
  proxyTarget = {
    protocol: parsed.protocol,
    hostname: parsed.hostname,
    port: Number(parsed.port) || (parsed.protocol === 'https:' ? 443 : 80),
    auth: auth,
  };
})();

function proxyEnabled() {
  return !!proxyDispatcher;
}

// Optional EGRESS_PROXY_HOSTS glob list limits proxy use; unset proxies all requests.
let proxyPatterns = [];
function compileProxyHosts(raw) {
  const out = [];
  String(raw || '').split(',').forEach(function (part) {
    const entry = String(part || '').trim().toLowerCase().replace(/\.$/, '');
    if (!entry) return;
    const esc = function (s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); };
    if (entry.indexOf('*') >= 0) {
      out.push(new RegExp('^' + entry.split('*').map(esc).join('[^.]*') + '$'));
    } else {
      out.push(new RegExp('(^|\\.)' + esc(entry.replace(/^\./, '')) + '$'));
    }
  });
  return out;
}
function matchesAnyProxyHost(hostname, patterns) {
  const list = patterns || proxyPatterns;
  const host = String(hostname || '').toLowerCase().replace(/^\[/, '').replace(/\]$/, '').replace(/\.$/, '');
  return list.some(function (re) { return re.test(host); });
}
const PROXY_EXTRA_HOSTS = [
  'punkflix.net',
  '*.punkflix.net',
  'netmirror.film',
  '*.netmirror.film',
  'netmirror.app',
  '*.netmirror.app',
  'net20.cc',
  '*.net20.cc',
  'net51.cc',
  '*.net51.cc',
  'net52.cc',
  '*.net52.cc',
  'netmirror.8man.dev',
  '*.netmirror.8man.dev',
  'netfree2.cc',
  '*.netfree2.cc',
  'dramahot.fun',
  '*.dramahot.fun',
  'dramafull.co',
  '*.dramafull.co',
  'hianime.do',
  '*.hianime.do',
  'hianime.to',
  '*.hianime.to',
];
const proxyExtraPatterns = compileProxyHosts(PROXY_EXTRA_HOSTS.join(','));
function useProxyFor(url) {
  if (!proxyDispatcher) return false;
  if (!proxyPatterns.length) return true;
  let host = '';
  try { host = new URL(url).hostname; } catch (e) { return true; }
  if (matchesAnyProxyHost(host, proxyPatterns)) return true;
  return matchesAnyProxyHost(host, proxyExtraPatterns);
}
proxyPatterns = compileProxyHosts(process.env.EGRESS_PROXY_HOSTS);
function egressSummary() {
  if (!proxyDispatcher) return 'direct';
  return proxyPatterns.length ? 'proxy(selective x' + proxyPatterns.length + ')' : 'proxy';
}

function noop() {}

function baseHeaders(extra) {
  const headers = {
    'User-Agent': DEFAULT_UA,
    Accept: '*/*',
    'Accept-Language': 'en-US,en;q=0.9',
  };
  if (extra) {
    Object.keys(extra).forEach(function (key) {
      const value = extra[key];
      if (value == null) delete headers[key];
      else headers[key] = String(value);
    });
  }
  return headers;
}

function createAbortController() {
  if (typeof AbortController === 'undefined') return null;
  try {
    return new AbortController();
  } catch (error) {
    return null;
  }
}

function abort(controller) {
  if (!controller) return;
  try {
    controller.abort();
  } catch (error) {
    /* ignore */
  }
}

// Combines the request timeout with the provider's abort signal.
function timeoutSignal(ms, externalSignal) {
  const controller = createAbortController();
  if (!controller) return { signal: externalSignal, cancel: noop, controlled: false };

  const onAbort = function () {
    abort(controller);
  };
  const timer = setTimeout(onAbort, Math.max(1, ms || 12000));

  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      onAbort();
    } else if (typeof externalSignal.addEventListener === 'function') {
      externalSignal.addEventListener('abort', onAbort);
    }
  }

  return {
    signal: controller.signal,
    controlled: true,
    cancel: function () {
      clearTimeout(timer);
      if (externalSignal && typeof externalSignal.removeEventListener === 'function') {
        externalSignal.removeEventListener('abort', onAbort);
      }
    },
  };
}

function failure(url, message) {
  return { ok: false, status: 0, url: url, headers: null, text: '', error: message };
}

// Timer fallback when AbortController is unavailable.
function timed(promise, ms) {
  return new Promise(function (resolve, reject) {
    const timer = setTimeout(function () {
      resolve(null);
    }, Math.max(1, ms || 12000));
    promise.then(
      function (value) {
        clearTimeout(timer);
        resolve(value);
      },
      function (error) {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

function isPrivateHost(host) {
  const h = String(host || '').toLowerCase();
  if (!h) return true;
  const bare = h.replace(/^\[/, '').replace(/\]$/, '');
  let mapped = bare.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mapped) return isPrivateHost(mapped[1]);
  mapped = bare.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mapped) {
    const hi = parseInt(mapped[1], 16);
    const lo = parseInt(mapped[2], 16);
    return isPrivateHost(((hi >> 8) & 255) + '.' + (hi & 255) + '.' + ((lo >> 8) & 255) + '.' + (lo & 255));
  }
  if (h === 'localhost' || h === '0.0.0.0' || h === '[::1]' || h.endsWith('.localhost') || h.endsWith('.local')) return true;
  if (/^(10|127|169\.254|192\.168)\./.test(h)) return true;
  const m = h.match(/^172\.(\d{1,3})\./);
  if (m) {
    const n = Number(m[1]);
    return n >= 16 && n <= 31;
  }
  if (h.indexOf('[fc') === 0 || h.indexOf('[fe80') === 0 || h.indexOf('[fd') === 0) return true;
  return false;
}

function blockedUrl(value) {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true;
    return isPrivateHost(parsed.hostname);
  } catch (e) {
    return true;
  }
}

async function readCappedBytes(response, maxBytes, truncate) {
  const body = response.body;
  if (!body || !body.getReader) return new Uint8Array(await response.arrayBuffer());
  const reader = body.getReader();
  const chunks = [];
  let total = 0;
  let kept = 0;
  for (;;) {
    const result = await reader.read();
    if (result.done) break;
    const chunk = result.value;
    total += chunk.length;
    if (total > maxBytes) {
      if (truncate) {
        const part = chunk.subarray(0, Math.max(0, chunk.length - (total - maxBytes)));
        if (part.length) { chunks.push(part); kept += part.length; }
        try { await reader.cancel(); } catch (e) {}
        break;
      }
      try { await reader.cancel(); } catch (e) {}
      throw new Error('response too large');
    }
    chunks.push(chunk);
    kept += chunk.length;
  }
  const merged = new Uint8Array(kept);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

async function readCapped(response, maxBytes, truncate) {
  return new TextDecoder().decode(await readCappedBytes(response, maxBytes, truncate));
}

async function request(url, options) {
  const opts = options || {};
  if (opts.signal && opts.signal.aborted) return failure(url, 'aborted');
  if (blockedUrl(url)) return failure(url, 'blocked');

  const deadline = Number(opts.deadline) || 0;
  let timeoutMs = Number(opts.timeoutMs) || 12000;
  if (deadline) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return failure(url, 'deadline exceeded');
    timeoutMs = Math.min(timeoutMs, remaining);
  }

  const guard = timeoutSignal(timeoutMs, opts.signal);
  const headers = baseHeaders(opts.headers);
  const init = {
    method: opts.body != null && !opts.method ? 'POST' : (opts.method || 'GET'),
    headers: headers,
    redirect: 'follow',
  };
  if (guard.signal) init.signal = guard.signal;
  if (useProxyFor(url)) init.dispatcher = proxyDispatcher;
  if (opts.body != null) init.body = opts.body;
  if (opts.credentials) init.credentials = opts.credentials;

  try {
    const response = await timed(fetch(url, init), timeoutMs);
    if (!response) return failure(url, 'timeout');
    const maxBytes = Number(opts.maxBytes) || 10 * 1024 * 1024;
    const length = Number(response.headers.get('content-length') || 0);
    if (length > maxBytes && !opts.truncate) return failure(url, 'response too large');
    const bytes = await readCappedBytes(response, maxBytes, !!opts.truncate);
    const result = {
      ok: response.ok,
      status: response.status,
      url: response.url || url,
      headers: response.headers,
      text: opts.binary ? '' : new TextDecoder().decode(bytes),
    };
    if (opts.binary) result.bytes = bytes;
    return result;
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    return failure(url, message);
  } finally {
    guard.cancel();
  }
}

function getText(url, options) {
  return request(url, options).then(function (res) {
    return res.ok ? res.text : '';
  });
}

function getJson(url, options) {
  return request(url, options).then(function (res) {
    if (!res.ok || !res.text) return null;
    try {
      return JSON.parse(res.text);
    } catch (error) {
      return null;
    }
  });
}

function postJson(url, body, options) {
  const opts = options || {};
  const payload = typeof body === 'string' ? body : JSON.stringify(body || {});
  return request(url, {
    method: 'POST',
    body: payload,
    timeoutMs: opts.timeoutMs,
    deadline: opts.deadline,
    signal: opts.signal,
    headers: Object.assign(
      {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/plain, */*',
      },
      opts.headers || {}
    ),
  }).then(function (res) {
    if (!res.ok || !res.text) return null;
    try {
      return JSON.parse(res.text);
    } catch (error) {
      return null;
    }
  });
}

function postText(url, body, options) {
  const opts = options || {};
  const payload = typeof body === 'string' ? body : JSON.stringify(body || {});
  return request(url, {
    method: 'POST',
    body: payload,
    timeoutMs: opts.timeoutMs,
    deadline: opts.deadline,
    signal: opts.signal,
    headers: Object.assign(
      {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/plain, */*',
      },
      opts.headers || {}
    ),
  }).then(function (res) {
    return res.ok ? res.text : '';
  });
}

// HTTP/2 client for hosts that reject HTTP/1.1 requests.
const h2Sessions = new Map();

function h2PoolKey(origin, viaProxy) {
  return (viaProxy ? 'p:' : 'd:') + origin;
}

function pooledH2Session(origin, viaProxy) {
  const key = h2PoolKey(origin, viaProxy);
  const hit = h2Sessions.get(key);
  if (hit && !hit.session.destroyed && Date.now() - hit.usedAt < 120000) {
    hit.usedAt = Date.now();
    return hit.session;
  }
  if (hit) {
    try { hit.session.destroy(); } catch (error) { /* ignore */ }
    h2Sessions.delete(key);
  }
  return null;
}

function trackH2Session(origin, session, viaProxy) {
  const key = h2PoolKey(origin, viaProxy);
  while (h2Sessions.size >= 32) {
    const oldest = h2Sessions.keys().next().value;
    const entry = h2Sessions.get(oldest);
    h2Sessions.delete(oldest);
    try { entry.session.destroy(); } catch (error) { /* ignore */ }
  }
  if (typeof session.unref === 'function') session.unref();
  const entry = { session: session, usedAt: Date.now() };
  h2Sessions.set(key, entry);
  const evict = function () {
    if (h2Sessions.get(key) === entry) h2Sessions.delete(key);
  };
  session.on('error', evict);
  session.on('close', evict);
  return session;
}

function h2SessionFor(origin) {
  const hit = pooledH2Session(origin, false);
  if (hit) return hit;
  return trackH2Session(origin, http2.connect(origin), false);
}

// Open a proxied socket/tunnel for HTTP/2 sessions.
function proxyTunnelSocket(origin, timeoutMs) {
  return new Promise(function (resolve, reject) {
    const target = new URL(origin);
    const secureTarget = target.protocol === 'https:';
    const targetPort = Number(target.port) || (secureTarget ? 443 : 80);
    const authority = target.hostname + ':' + targetPort;
    let settled = false;
    let stream = null;
    let wrapped = null;
    const timer = setTimeout(function () {
      fail(new Error('proxy tunnel timeout'));
    }, Math.max(1, timeoutMs || 12000));

    function fail(error) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { if (wrapped) wrapped.destroy(); } catch (e) { /* ignore */ }
      try { if (stream) stream.destroy(); } catch (e) { /* ignore */ }
      reject(error);
    }

    function succeed(socket) {
      if (settled) {
        try { socket.destroy(); } catch (e) { /* ignore */ }
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(socket);
    }

    function wrapTargetTLS(tunnel) {
      let tlsSocket;
      try {
        tlsSocket = tls.connect({
          socket: tunnel,
          servername: target.hostname,
          ALPNProtocols: ['h2'],
        });
      } catch (e) {
        fail(e);
        return;
      }
      wrapped = tlsSocket;
      tlsSocket.once('secureConnect', function () { succeed(tlsSocket); });
      tlsSocket.once('error', fail);
    }

    function sendConnect(tunnel) {
      let buf = Buffer.alloc(0);
      const onData = function (chunk) {
        buf = Buffer.concat([buf, chunk]);
        if (buf.length > 65536) {
          tunnel.removeListener('data', onData);
          fail(new Error('proxy tunnel response too large'));
          return;
        }
        const idx = buf.indexOf('\r\n\r\n');
        if (idx < 0) return;
        tunnel.removeListener('data', onData);
        const head = buf.slice(0, idx).toString('latin1');
        if (!/^HTTP\/1\.[01] 200\b/.test(head)) {
          fail(new Error('proxy tunnel refused'));
          return;
        }
        const leftover = buf.slice(idx + 4);
        if (leftover.length) {
          try { tunnel.unshift(leftover); } catch (e) { /* ignore */ }
        }
        if (secureTarget) wrapTargetTLS(tunnel);
        else succeed(tunnel);
      };
      tunnel.on('data', onData);
      const lines = [
        'CONNECT ' + authority + ' HTTP/1.1',
        'Host: ' + authority,
      ];
      if (proxyTarget.auth) lines.push('Proxy-Authorization: ' + proxyTarget.auth);
      lines.push('', '');
      tunnel.write(lines.join('\r\n'));
    }

    const raw = net.connect(proxyTarget.port, proxyTarget.hostname);
    stream = raw;
    raw.once('error', fail);
    if (proxyTarget.protocol === 'https:') {
      let proxyTls;
      try {
        proxyTls = tls.connect({ socket: raw, servername: proxyTarget.hostname });
      } catch (e) {
        fail(e);
        return;
      }
      wrapped = proxyTls;
      stream = proxyTls;
      proxyTls.once('secureConnect', function () { sendConnect(proxyTls); });
      proxyTls.once('error', fail);
    } else {
      raw.once('connect', function () { sendConnect(raw); });
    }
  });
}

function h2SessionViaProxy(origin, timeoutMs) {
  const hit = pooledH2Session(origin, true);
  if (hit) return Promise.resolve(hit);
  return proxyTunnelSocket(origin, timeoutMs).then(function (socket) {
    let session;
    try {
      session = http2.connect(origin, {
        createConnection: function () { return socket; },
      });
    } catch (e) {
      try { socket.destroy(); } catch (err) { /* ignore */ }
      throw e;
    }
    return trackH2Session(origin, session, true);
  });
}

function requestH2Once(url, options) {
  const opts = options || {};
  return new Promise(function (resolve) {
    let parsed;
    try {
      parsed = new URL(url);
    } catch (error) {
      resolve(failure(url, 'invalid url'));
      return;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      resolve(failure(url, 'invalid url'));
      return;
    }

    const requestHeaders = {
      ':method': opts.method || 'GET',
      ':path': parsed.pathname + parsed.search,
    };
    const extra = opts.headers || {};
    Object.keys(extra).forEach(function (key) {
      const value = extra[key];
      if (value != null) requestHeaders[String(key).toLowerCase()] = String(value);
    });

    let session;

    let settled = false;
    let status = 0;
    let responseHeaders = null;
    let total = 0;
    const chunks = [];
    const maxBytes = Number(opts.maxBytes) || 10 * 1024 * 1024;

    const onAbort = function () {
      finish(failure(url, 'aborted'));
    };
    const timer = setTimeout(function () {
      finish(failure(url, 'timeout'));
    }, Math.max(1, Number(opts.timeoutMs) || 12000));

    const onSessionError = function (error) {
      finish(failure(url, error && error.message ? error.message : 'http2 error'));
    };

    function finish(value) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (session && typeof session.removeListener === 'function') session.removeListener('error', onSessionError);
      if (opts.signal && typeof opts.signal.removeEventListener === 'function') {
        opts.signal.removeEventListener('abort', onAbort);
      }
      if (!value.ok && !value.status) {
        try { session.destroy(); } catch (error) { /* ignore */ }
      }
      resolve(value);
    }

    const acquire = useProxyFor(url)
      ? h2SessionViaProxy(parsed.origin, Number(opts.timeoutMs) || 12000)
      : Promise.resolve().then(function () { return h2SessionFor(parsed.origin); });
    acquire.then(function (sess) {
      if (settled) return;
      session = sess;
      session.on('error', onSessionError);

      if (opts.signal) {
        if (opts.signal.aborted) {
          finish(failure(url, 'aborted'));
          return;
        }
        if (typeof opts.signal.addEventListener === 'function') {
          opts.signal.addEventListener('abort', onAbort);
        }
      }

      if (settled) return;

      let req;
      try {
        req = session.request(requestHeaders);
      } catch (error) {
        finish(failure(url, error && error.message ? error.message : 'request failed'));
        return;
      }

      req.on('response', function (raw) {
        status = Number(raw && raw[':status']) || 0;
        responseHeaders = raw;
      });
      req.setEncoding('utf8');
      req.on('data', function (chunk) {
        total += chunk.length;
        if (total > maxBytes) {
          try { req.close(); } catch (error) { /* ignore */ }
          finish(failure(url, 'response too large'));
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', function () {
        finish({
          ok: status >= 200 && status < 300,
          status: status,
          url: url,
          headers: responseHeaders,
          text: chunks.join(''),
        });
      });
      req.on('error', function (error) {
        finish(failure(url, error && error.message ? error.message : 'request error'));
      });
      req.end(opts.body != null ? String(opts.body) : undefined);
    }, function (error) {
      finish(failure(url, error && error.message ? error.message : 'connect failed'));
    });
  });
}

function requestH2(url, options) {
  const opts = options || {};
  if (opts.signal && opts.signal.aborted) return Promise.resolve(failure(url, 'aborted'));
  if (blockedUrl(url)) return Promise.resolve(failure(url, 'blocked'));
  if (!http2) return Promise.resolve(failure(url, 'http2 unavailable'));

  let current = url;
  const deadline = Number(opts.deadline) || 0;

  function hop(remaining) {
    if (deadline && Date.now() >= deadline) return Promise.resolve(failure(current, 'deadline exceeded'));
    if (blockedUrl(current)) return Promise.resolve(failure(current, 'blocked'));
    let callOpts = opts;
    if (deadline) {
      const left = deadline - Date.now();
      if (left <= 0) return Promise.resolve(failure(current, 'deadline exceeded'));
      callOpts = Object.assign({}, opts, { timeoutMs: Math.min(Number(opts.timeoutMs) || 12000, left) });
    }
    return requestH2Once(current, callOpts).then(function (res) {
      if (res.status >= 300 && res.status < 400 && remaining > 0) {
        const location = res.headers && res.headers.location;
        if (location) {
          try {
            current = new URL(String(location), current).toString();
          } catch (error) {
            return res;
          }
          return hop(remaining - 1);
        }
      }
      return res;
    });
  }

  // HTTP/1.1 fallback only when the HTTP/2 connection itself fails.
  return hop(3).then(function (res) {
    if (res.ok || !res.error || res.status > 0) return res;
    if (res.error === 'timeout' || res.error === 'aborted' || res.error === 'deadline exceeded') return res;
    return request(url, opts);
  });
}

function get2Text(url, options) {
  return requestH2(url, options).then(function (res) {
    return res.ok ? res.text : '';
  });
}

function get2Json(url, options) {
  return requestH2(url, options).then(function (res) {
    if (!res.ok || !res.text) return null;
    try {
      return JSON.parse(res.text);
    } catch (error) {
      return null;
    }
  });
}

// Resolves with the first value that passes validation; late results are ignored.
function firstSuccess(promises, isValid) {
  const list = Array.isArray(promises) ? promises.slice() : [];
  return new Promise(function (resolve) {
    if (!list.length) { resolve(null); return; }
    let remaining = list.length;
    let settled = false;
    const fail = function () {
      remaining -= 1;
      if (!settled && remaining === 0) { settled = true; resolve(null); }
    };
    list.forEach(function (promise) {
      Promise.resolve(promise).then(function (value) {
        if (settled) return;
        if (isValid(value)) { settled = true; resolve(value); return; }
        fail();
      }, fail);
    });
  });
}

function parallelMap(items, limit, worker) {
  const list = items || [];
  const size = Math.max(1, Math.min(limit || 4, list.length || 1));
  const results = new Array(list.length);
  let cursor = 0;

  function run() {
    if (cursor >= list.length) return Promise.resolve();
    const index = cursor;
    cursor += 1;
    return Promise.resolve()
      .then(function () {
        return worker(list[index], index);
      })
      .then(
        function (value) {
          results[index] = value;
        },
        function () {
          results[index] = null;
        }
      )
      .then(run);
  }

  const workers = [];
  for (let i = 0; i < size; i += 1) workers.push(run());
  return Promise.all(workers).then(function () {
    return results;
  });
}

// Resolves with the fallback on timeout; onTimeout aborts provider work.
function withTimeout(promise, ms, fallback, onTimeout) {
  let settled = false;
  let timer = null;
  const wrapped = new Promise(function (resolve) {
    timer = setTimeout(function () {
      if (settled) return;
      settled = true;
      if (onTimeout) {
        try {
          onTimeout();
        } catch (error) {
          /* ignore */
        }
      }
      resolve(fallback);
    }, Math.max(250, ms || 12000));

    Promise.resolve(promise).then(
      function (value) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      function () {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(fallback);
      }
    );
  });

  wrapped.cancel = function () {
    if (settled) return;
    settled = true;
    if (timer) clearTimeout(timer);
  };
  return wrapped;
}

// Binds a client to one provider's deadline and abort signal.
function scope(ctx) {
  const base = ctx || {};

  function merge(options) {
    const opts = Object.assign({}, options || {});
    if (opts.deadline == null && base.deadline) opts.deadline = base.deadline;
    if (opts.signal == null && base.signal) opts.signal = base.signal;
    return opts;
  }

  return {
    request: function (url, options) {
      return request(url, merge(options));
    },
    getText: function (url, options) {
      return getText(url, merge(options));
    },
    getJson: function (url, options) {
      return getJson(url, merge(options));
    },
    requestH2: function (url, options) {
      return requestH2(url, merge(options));
    },
    get2Text: function (url, options) {
      return get2Text(url, merge(options));
    },
    get2Json: function (url, options) {
      return get2Json(url, merge(options));
    },
    postJson: function (url, body, options) {
      return postJson(url, body, merge(options));
    },
    postText: function (url, body, options) {
      return postText(url, body, merge(options));
    },
  };
}

module.exports = {
  DEFAULT_UA: DEFAULT_UA,
  createAbortController: createAbortController,
  abort: abort,
  scope: scope,
  request: request,
  getText: getText,
  getJson: getJson,
  requestH2: requestH2,
  get2Text: get2Text,
  get2Json: get2Json,
  postJson: postJson,
  postText: postText,
  parallelMap: parallelMap,
  firstSuccess: firstSuccess,
  proxyEnabled: proxyEnabled,
  egressSummary: egressSummary,
  blockedUrl: blockedUrl,
  withTimeout: withTimeout,
  _test: {
    compileProxyHosts: compileProxyHosts,
    matchesAnyProxyHost: matchesAnyProxyHost,
  },
};
