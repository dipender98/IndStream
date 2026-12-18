'use strict';

const http = require('../http');
const html = require('../html');
const util = require('../util');
const tmdb = require('../tmdb');
const filehost = require('../filehost');
const streamProbe = require('../probe');

const BASES = ['https://4khdhub.one', 'https://4khdhub.com'];
const HUB_LANG_RE = /\b(hindi|english|tamil|telugu|malayalam|kannada|bengali|marathi|punjabi|dual|multi)\b/i;
const HUB_OTHER_LANG_RE = /english|dual|multi|tamil|telugu|malayalam|kannada|bengali|marathi|punjabi|urdu|japanese|korean|chinese/;
const HUB_QUALITY_RE = /\b(2160p|1440p|1080p|720p|480p)\b/i;
const HUB_GATEWAY_HOST_RE = /greenmotors|hubcloud|hubdrive/i;
const HUB_VERIFY_RE = /workers\.dev|pixeldrain|r2\.cloudflarestorage|googleusercontent|storage\.googleapis|hubcloud|transfer\.it/i;
const OG_TITLE_RE = /<meta\s+property="og:title"\s+content="([^"]+)"/i;
const HTML_TITLE_RE = /<title>([^<]+)<\/title>/i;

module.exports = {
  id: 'hub4k',
  name: '4KHDHub',
  speed: 'slow',
  supports: { movie: true, tv: true },
  raceTimeoutMs: 5000,
  toggle: {
    key: 'sourceHub4k',
    label: '4KHDHub',
    description: '4K-first release pages resolved through file-host gateways.',
  },

  async resolve(ctx) {
    const net = ctx.http || http;
    const meta = await tmdb.awaitMeta(ctx);
    const title = meta && meta.title ? meta.title : '';
    const year = meta && meta.year ? meta.year : '';
    if (!title) {
      ctx.log('hub4k: missing title, skipping');
      return [];
    }

    const deadline = ctx.deadline || (Date.now() + ctx.timeoutMs);

    const probeBases = async function (term) {
      const probes = await Promise.all(BASES.map(function (candidate) {
        if (Date.now() > deadline) return Promise.resolve(null);
        return net.getText(candidate + '/?s=' + encodeURIComponent(term), {
          timeoutMs: 5000,
          headers: { Referer: candidate + '/' },
        }).then(function (h) { return h ? { base: candidate, html: h } : null; }, function () { return null; });
      }));
      let foundBase = '';
      let foundHtml = '';
      let fallback = null;
      for (let i = 0; i < probes.length; i += 1) {
        const probe = probes[i];
        if (!probe) continue;
        if (hubParseCards(probe.html, probe.base).length) {
          foundBase = probe.base;
          foundHtml = probe.html;
          break;
        }
        if (!fallback) fallback = probe;
      }
      if (!foundBase && fallback) {
        foundBase = fallback.base;
        foundHtml = fallback.html;
      }
      return { base: foundBase, html: foundHtml };
    };

    const terms = [title];
    const originalTitle = meta && meta.originalTitle ? String(meta.originalTitle) : '';
    if (originalTitle && originalTitle !== title) terms.push(originalTitle);
    let base = '';
    let ranked = [];
    for (let ti = 0; ti < terms.length; ti += 1) {
      if (Date.now() > deadline) break;
      const hit = await probeBases(terms[ti]);
      if (!hit.base) continue;
      const scored = hubParseCards(hit.html, hit.base)
        .map(function (card) { return { card: card, score: util.titleScore(terms[ti], card.title, year, util.yearFromText(card.title)) }; })
        .sort(function (a, b) { return b.score - a.score; })
        .slice(0, 3);
      if (scored.length && scored[0].score >= 0.6) {
        base = hit.base;
        ranked = scored;
        break;
      }
    }
    if (!ranked.length) return [];

    const out = [];
    const seen = {};
    // Leave the racer's reserve for checks, never for unchecked one-time links.
    const verifyAt = Number(deadline) ? Number(deadline) + 600 : 0;
    const topCards = ranked.slice(0, Math.min(2, ranked.length));
    const posts = await http.parallelMap(topCards, 2, function (entry) {
      if (Date.now() > deadline) return '';
      return net.getText(entry.card.url, {
        timeoutMs: 5000,
        headers: { Referer: base + '/' },
      });
    });
    const tasks = [];
    topCards.forEach(function (entry, i) {
      const post = posts[i] || '';
      if (!post || !hubPostYearOk(post, year)) return;
      const card = entry.card;
      const season = Number(ctx.season) || 0;
      const episode = Number(ctx.episode) || 0;
      let items = hub4kItems(post);
      if (ctx.type === 'tv' || ctx.type === 'series') {
        items = items.filter(function (it) { return util.episodeMatches(it.title, season, episode); });
      }
      items = items.slice(0, 4);
      items.forEach(function (item) {
        const langNames = util.languageNames(item.languages);
        const lang = langNames.join(', ');
        const audioLang = util.languageLabel(item.languages) || lang;
        (item.gatewayUrls || []).forEach(function (gateway) {
          tasks.push({ card: card, item: item, gateway: gateway, lang: lang, audioLang: audioLang });
        });
      });
    });
    const runTask = async function (task) {
      if (Date.now() > deadline) return [];
      const gwPage = await net.getText(task.gateway, {
        timeoutMs: 6000,
        headers: { Referer: task.card.url },
      });
      if (!gwPage) return [];
      let resolvedDrive = '';
      [filehost.rotatorTarget(gwPage), filehost.jsRedirectTarget(gwPage)].forEach(function (target) {
        if (target && !resolvedDrive) resolvedDrive = util.resolveUrl(task.gateway, target);
      });
      if (!resolvedDrive) return [];

      let finalDrive = resolvedDrive;
      if (/hubdrive\./i.test(resolvedDrive)) {
        const innerPage = await net.getText(resolvedDrive, {
          timeoutMs: 5000,
          headers: { Referer: task.card.url },
        });
        if (!innerPage) return [];
        let mirror = '';
        html.anchors(innerPage).forEach(function (a) {
          if (!mirror && /hubcloud/i.test(a.href)) mirror = util.resolveUrl(resolvedDrive, a.href);
        });
        if (!mirror || mirror.indexOf('http') !== 0) return [];
        finalDrive = mirror;
      }

      const referer = util.originOf(finalDrive) || 'https://hubcloud.ist/';
      const files = await filehost.hubDriveFiles(finalDrive, task.card.url, net, 0, null, { deadline: deadline });
      return (files || []).map(function (file) { return { file: file, referer: referer }; });
    };
    const fileLists = new Array(tasks.length);
    let taskCursor = 0;
    const taskPool = (async function () {
      async function loop() {
        while (taskCursor < tasks.length) {
          if (Date.now() > deadline) return;
          const idx = taskCursor;
          taskCursor += 1;
          try {
            fileLists[idx] = await runTask(tasks[idx]);
          } catch (error) {
            fileLists[idx] = [];
          }
        }
      }
      const loops = [];
      const workerCount = Math.min(8, tasks.length);
      for (let i = 0; i < workerCount; i += 1) loops.push(loop());
      await Promise.all(loops);
    })();
    await Promise.race([taskPool, util.sleep(Math.max(0, deadline - 1000 - Date.now()))]);
    const candidates = [];
    for (let t = 0; t < tasks.length; t += 1) {
      if (Date.now() > deadline) break;
      const task = tasks[t];
      const item = task.item;
      (fileLists[t] || []).forEach(function (entry) {
        const file = entry.file;
        const qText = file.quality || (item.title.match(HUB_QUALITY_RE) || [])[0] || '';
        const fileAudio = util.languageLabel(file.language);
        const audio = fileAudio || task.audioLang || task.lang;
        if (seen[file.url]) return;
        seen[file.url] = true;
        candidates.push({
          item: item,
          stream: {
            provider: module.exports.name,
            url: file.url,
            type: /\.m3u8(?:[?#]|$)/i.test(file.url) ? 'hls' : /\.mpd(?:[?#]|$)/i.test(file.url) ? 'dash' : 'mp4',
            quality: util.qualityLabel(util.parseHeight(qText || item.title)),
            height: util.parseHeight(qText || item.title),
            language: audio,
            server: file.server || '',
            size: item.size,
            title: (module.exports.name + ' ' + qText).trim(),
            releaseText: String(item.title || '').slice(0, 300),
            headers: { Referer: entry.referer, 'User-Agent': http.DEFAULT_UA },
          },
        });
      });
    }
    const states = {};
    const checks = [];
    candidates.forEach(function (candidate) {
      const host = hostOf(candidate.stream.url);
      if (!HUB_VERIFY_RE.test(host)) return;
      if (verifyAt && Date.now() + 1200 >= verifyAt) {
        states[candidate.stream.url] = false;
        return;
      }
      const check = /workers\.dev/i.test(host)
        ? verifyPlain(net, candidate.stream, verifyAt)
        : streamProbe.verifyLink(net, candidate.stream.url, candidate.stream.headers, {
            timeoutMs: 3000,
            deadline: verifyAt || undefined,
          });
      checks.push(check.then(function (state) {
        states[candidate.stream.url] = state;
      }, function () {
        states[candidate.stream.url] = null;
      }));
    });
    if (checks.length) await Promise.all(checks);
    // One file per item: its gateway buttons are mirrors of the same file.
    const byItem = [];
    candidates.forEach(function (candidate) {
      if (states[candidate.stream.url] === false) return;
      let group = null;
      for (let i = 0; i < byItem.length; i += 1) {
        if (byItem[i].item === candidate.item) { group = byItem[i]; break; }
      }
      if (!group) {
        group = { item: candidate.item, list: [] };
        byItem.push(group);
      }
      group.list.push(candidate);
    });
    byItem.forEach(function (group) {
      group.list.sort(function (a, b) {
        const sa = states[a.stream.url] === true ? 0 : 1;
        const sb = states[b.stream.url] === true ? 0 : 1;
        if (sa !== sb) return sa - sb;
        return hostRank(a.stream.url) - hostRank(b.stream.url);
      });
      out.push(group.list[0].stream);
    });
    return out;
  },
};

function hostRank(url) {
  const host = hostOf(url);
  if (/pixeldrain/i.test(host)) return 0;
  if (/r2\.cloudflarestorage/i.test(host)) return 1;
  if (/googleusercontent/i.test(host)) return 2;
  if (/storage\.googleapis/i.test(host)) return 3;
  if (/workers\.dev/i.test(host)) return 5;
  if (/transfer\.it/i.test(host)) return 6;
  if (/hubcloud/i.test(host)) return 7;
  return 4;
}

async function verifyPlain(net, stream, deadline) {
  try {
    const res = await net.request(stream.url, {
      timeoutMs: 3000,
      deadline: deadline || undefined,
      maxBytes: 4096,
      truncate: true,
      headers: stream.headers || {},
    });
    return streamProbe.linkState(res);
  } catch (error) {
    return null;
  }
}

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch (error) {
    return '';
  }
}

function hubParseCards(htmlText, base) {
  const out = [];
  const seen = {};
  html.anchors(htmlText).forEach(function (a) {
    if (!/movie-card/.test(a.attrs.class || '')) return;
    const href = util.resolveUrl(base, a.href).trim();
    if (href.indexOf('http') !== 0) return;
    const title = String(a.attrs['aria-label'] || '')
      .replace(/ details$/i, '')
      .trim() || a.text.trim();
    if (!title || seen[href]) return;
    seen[href] = true;
    out.push({ url: href, title: title });
  });
  return out;
}

function hubPostYearOk(htmlText, year) {
  if (!year) return true;
  const title = (htmlText.match(OG_TITLE_RE) || [])[1] || (htmlText.match(HTML_TITLE_RE) || [])[1] || '';
  return title.indexOf(year) >= 0;
}

function hub4kItems(htmlText) {
  const out = [];
  const seen = {};
  const push = function (item) {
    if (!item || !item.gatewayUrls.length) return;
    const key = item.title + '|' + item.gatewayUrls[0];
    if (seen[key]) return;
    seen[key] = true;
    out.push(item);
  };
  html.blocks(htmlText, 'div', 'download-item').forEach(function (block) {
    html.blocks(block.inner, 'div', 'episode-download-item').forEach(function (ep) {
      push(itemFromBlock(ep));
    });
    push(itemFromBlock(block));
  });
  // Episode entries may also live in season containers outside download items.
  html.blocks(htmlText, 'div', 'episode-download-item').forEach(function (ep) {
    push(itemFromBlock(ep));
  });
  return out;
}

function itemFromBlock(block) {
  const header = html.firstTag(block.inner, 'div', 'download-header');
  const headerInner = header ? header.inner : block.inner;
  const title = html.firstTag(headerInner, 'div', 'flex-1') || html.firstTag(headerInner, 'div', 'font-semibold') ||
    html.firstTag(block.inner, 'div', 'file-title') || html.firstTag(block.inner, 'div', 'episode-file-title');
  const titleText = (title ? html.textOf(title.inner) : html.textOf(headerInner)).trim();
  if (!titleText) return null;

  const badges = [];
  html.eachTag(block.inner, 'span').forEach(function (s) {
    if (/badge/.test(s.attrs.class || '')) badges.push(html.textOf(s.inner).trim());
  });
  if (!badges.length) {
    html.eachTag(block.inner, 'code').forEach(function (c) {
      html.eachTag(c.inner, 'span').forEach(function (s) {
        badges.push(html.textOf(s.inner).trim());
      });
    });
  }
  let size = '';
  badges.forEach(function (badge) {
    const tok = util.normalizeSizeToken(badge);
    if (tok && !size) {
      size = tok;
    }
  });
  let langs = badges.filter(function (badge) { return HUB_LANG_RE.test(badge); }).filter(function (v, i, arr) { return arr.indexOf(v) === i; }).join(' ');
  if (!langs) langs = util.languageNames(titleText).join(', ');

  const gateways = [];
  const seen = {};
  html.anchors(block.inner).forEach(function (a) {
    if (a.href.indexOf('http') !== 0) return;
    if (!HUB_GATEWAY_HOST_RE.test(a.href)) return;
    if (seen[a.href]) return;
    seen[a.href] = true;
    gateways.push({ url: a.href, cloud: /hubcloud/i.test(a.text) });
  });
  gateways.sort(function (a, b) { return Number(b.cloud) - Number(a.cloud); });

  return { title: titleText, size: size, languages: langs, gatewayUrls: gateways.map(function (g) { return g.url; }) };
}

function hubLangOf(languages) {
  const s = String(languages || '').toLowerCase();
  if (s.indexOf('hindi') >= 0 && HUB_OTHER_LANG_RE.test(s)) return 'Multi';
  if (s.indexOf('hindi') >= 0) return 'Hindi';
  return util.languageLabel(languages);
}

module.exports._test = {
  hubParseCards: hubParseCards,
  hubPostYearOk: hubPostYearOk,
  hub4kItems: hub4kItems,
  hubLangOf: hubLangOf,
};
