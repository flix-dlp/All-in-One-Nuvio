/**
 * AnimeWorld Provider Plugin for Nuvio
 *
 * Extracts Hindi & Multi-Audio Anime adaptive HLS streams from
 * watchanimeworld.one (via ZephyrFlick & AbyssPlayer) using pure fetch
 * with zero external dependencies.
 */

(function () {
  'use strict';

  var DEFAULT_BASE_URL = 'https://watchanimeworld.one';
  var URLS_ENDPOINT = 'https://raw.githubusercontent.com/Zenda-Cross/vega-providers/refs/heads/main/urls.json';
  var TMDB_PROXY_URL = 'https://db.wecollege.net/3';
  var TMDB_DIRECT_URL = 'https://api.themoviedb.org/3';
  var TMDB_API_KEY = '439c478a771f35c05022f9feabcca01c';
  var DEFAULT_UA = 'Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
  var cachedBaseUrl = '';
  var cachedBaseAt = 0;

  function fetchWithTimeout(url, options, timeoutMs) {
    var ms = timeoutMs || 9000;
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var opts = Object.assign({}, options || {});
    if (ctrl && !opts.signal) opts.signal = ctrl.signal;
    var timer;
    var tp = new Promise(function (_, reject) {
      timer = setTimeout(function () { if (ctrl) { try { ctrl.abort(); } catch (e) {} } reject(new Error('Timeout ' + ms + 'ms')); }, ms);
    });
    return Promise.race([fetch(url, opts), tp]).then(function (r) { clearTimeout(timer); return r; }, function (err) { clearTimeout(timer); throw err; });
  }

  function decodeHtml(s) {
    return String(s || '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim(); }
  function scoreMatch(c, t) {
    c = norm(c); t = norm(t);
    if (!c || !t) return 0;
    var s = c === t ? 80 : (c.indexOf(t) >= 0 ? 50 : 0);
    var ws = t.split(' ').filter(function (w) { return w.length > 1; }), h = 0;
    for (var i = 0; i < ws.length; i++) if (c.indexOf(ws[i]) >= 0) h++;
    if (ws.length) s += Math.round((h / ws.length) * 35);
    return s;
  }
  function absUrl(u, base) {
    u = String(u || '').replace(/&amp;/g, '&').trim();
    if (!u) return '';
    if (/^https?:\/\//i.test(u)) return u;
    if (u.indexOf('//') === 0) return 'https:' + u;
    var o = (String(base).match(/^(https?:\/\/[^/?#]+)/i) || ['', DEFAULT_BASE_URL])[1];
    return u.charAt(0) === '/' ? o + u : o + '/' + u;
  }

  async function resolveBaseUrl() {
    if (cachedBaseUrl && Date.now() - cachedBaseAt < 3600000) return cachedBaseUrl;
    try {
      var r = await fetchWithTimeout(URLS_ENDPOINT, { headers: { 'User-Agent': DEFAULT_UA } }, 5000);
      if (r && r.ok) {
        var j = await r.json();
        var u = j && j.animeworld && j.animeworld.url;
        if (u) { cachedBaseUrl = u.replace(/\/+$/, ''); cachedBaseAt = Date.now(); return cachedBaseUrl; }
      }
    } catch (e) {}
    return DEFAULT_BASE_URL;
  }

  async function resolveMetadata(tmdbId, mediaType, extraArgs) {
    extraArgs = extraArgs || {};
    var title = extraArgs.title || extraArgs.name || '';
    var cleanId = String(tmdbId || '').trim().replace(/^(?:tmdb|imdb|series|movie):/i, '').replace(/:\d+:\d+$/, '');
    if (title) return { title: title };
    var isMovie = mediaType === 'movie';
    if (/^tt\d+$/i.test(cleanId)) {
      try {
        var cr = await fetchWithTimeout('https://v3-cinemeta.strem.io/meta/' + (isMovie ? 'movie' : 'series') + '/' + cleanId + '.json', { headers: { 'User-Agent': DEFAULT_UA } }, 6000);
        if (cr && cr.ok) { var cd = await cr.json(); if (cd && cd.meta && cd.meta.name) return { title: cd.meta.name }; }
      } catch (e) {}
    }
    var tt = isMovie ? 'movie' : 'tv';
    var urls = [TMDB_PROXY_URL + '/' + tt + '/' + cleanId + '?language=en-US', TMDB_DIRECT_URL + '/' + tt + '/' + cleanId + '?api_key=' + TMDB_API_KEY + '&language=en-US'];
    for (var i = 0; i < urls.length; i++) {
      try {
        var r = await fetchWithTimeout(urls[i], { headers: { 'User-Agent': DEFAULT_UA, 'Accept': 'application/json' } }, 6500);
        if (!r || !r.ok) continue;
        var d = await r.json();
        if (d && (d.title || d.name)) return { title: d.title || d.name };
      } catch (e) {}
    }
    return { title: '' };
  }

  async function extractZypter(link, titleLabel) {
    try {
      var m = link.match(/\/video\/([a-zA-Z0-9_-]+)/) || link.match(/\/([a-zA-Z0-9_-]+)\/?$/);
      if (!m) return [];
      var dataId = m[1];
      var base = (link.match(/^(https?:\/\/[^/?#]+)/i) || ['', ''])[1];
      if (!base) return [];
      var apiUrl = base + '/player/index.php?data=' + encodeURIComponent(dataId) + '&do=getVideo';
      var r = await fetchWithTimeout(apiUrl, {
        method: 'POST',
        headers: {
          'Accept': '*/*',
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'Origin': base,
          'Referer': link,
          'User-Agent': DEFAULT_UA,
          'X-Requested-With': 'XMLHttpRequest'
        },
        body: 'hash=' + encodeURIComponent(dataId) + '&r=' + encodeURIComponent(base)
      }, 9000);
      if (!r || !r.ok) return [];
      var j = await r.json();
      var u = j && (j.securedLink || j.videoSource);
      if (!u) return [];
      return [{
        name: 'AnimeWorld · Zephyr [MULTI]',
        title: titleLabel + ' • ZephyrFlick',
        url: u,
        quality: 'Auto',
        type: u.indexOf('.m3u8') >= 0 ? 'hls' : 'mp4',
        headers: { 'Referer': base, 'Origin': base, 'User-Agent': DEFAULT_UA }
      }];
    } catch (e) { return []; }
  }

  async function extractAbyss(pageUrl, titleLabel, baseUrl) {
    try {
      var cuid = '';
      var cuidP = fetchWithTimeout('https://meatusbyway.cfd/cuid/?f=' + encodeURIComponent(baseUrl), {
        method: 'POST',
        headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'Origin': baseUrl, 'Referer': baseUrl + '/', 'User-Agent': DEFAULT_UA },
        body: '{}'
      }, 4500).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { return (j && j.key) ? ('a97fa794a0f9=' + j.key) : ''; }).catch(function () { return ''; });

      var pr = await fetchWithTimeout(pageUrl, { headers: { 'User-Agent': DEFAULT_UA, 'Referer': baseUrl + '/', 'Origin': baseUrl } }, 8000);
      if (!pr || !pr.ok) return [];
      var html = await pr.text();
      var cm = html.match(/var CONFIG = (\{[\s\S]*?\});/);
      if (!cm) return [];
      var cfg = JSON.parse(cm[1]);
      var ready = cfg.ready || {};
      var langMap = cfg.lang || {};
      var langs = Object.keys(ready).map(function (code) {
        var info = langMap[code] || {};
        return { code: code, name: info.name || code, short: info.short || code.slice(0, 2).toUpperCase(), slug: ready[code] };
      });
      if (!langs.length) return [];
      cuid = await cuidP;

      var out = [];
      await Promise.all(langs.map(async function (lang) {
        try {
          var pUrl = 'https://player.abyssplayer.com/' + lang.slug;
          var hr = { 'User-Agent': DEFAULT_UA, 'Referer': baseUrl + '/' };
          if (cuid) hr.Cookie = cuid;
          var ar = await fetchWithTimeout(pUrl, { headers: hr }, 7000);
          if (!ar || !ar.ok) return;
          var aHtml = await ar.text();
          var dm = aHtml.match(/const\s+datas\s*=\s*["']([A-Za-z0-9+/=]+)["']/);
          if (!dm) return;
          var decRes = await fetchWithTimeout('https://enc-dec.app/api/dec-abyss', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'User-Agent': DEFAULT_UA, 'Referer': 'https://enc-dec.app/' },
            body: JSON.stringify({ data: dm[1] })
          }, 9000);
          if (!decRes || !decRes.ok) return;
          var dj = await decRes.json();
          var srcs = (dj && dj.result && Array.isArray(dj.result.sources)) ? dj.result.sources : (Array.isArray(dj && dj.sources) ? dj.sources : []);
          for (var i = 0; i < srcs.length; i++) {
            var s = srcs[i];
            if (!s || !s.url || s.status === false) continue;
            var sLang = s.language || s.lang || lang.name;
            out.push({
              name: 'AnimeWorld · ' + sLang + (s.type ? ' ' + s.type : ''),
              title: titleLabel + ' • Abyss [' + sLang + (s.type ? ' • ' + s.type : '') + ']',
              url: s.url,
              quality: s.type || 'Auto',
              type: s.url.indexOf('.m3u8') >= 0 ? 'hls' : 'mp4',
              headers: { 'User-Agent': DEFAULT_UA, 'Accept': '*/*', 'Referer': 'https://playhydrax.com/' }
            });
          }
        } catch (e) {}
      }));
      return out;
    } catch (e) { return []; }
  }

  async function getStreams(tmdbId, mediaType, season, episode, extraArgs) {
    try {
      var isMovie = mediaType === 'movie';
      var meta = await resolveMetadata(tmdbId, isMovie ? 'movie' : 'tv', extraArgs);
      if (!meta.title) return [];
      var baseUrl = await resolveBaseUrl();
      var hdrs = { 'User-Agent': DEFAULT_UA, 'Referer': 'https://www.google.com' };

      var sr = await fetchWithTimeout(baseUrl + '/?s=' + encodeURIComponent(meta.title), { headers: hdrs }, 9000);
      if (!sr || !sr.ok) return [];
      var sHtml = await sr.text();

      var cards = [], seen = {};
      var re = /<article\b[^>]*>([\s\S]*?)<\/article>/gi, m;
      while ((m = re.exec(sHtml)) !== null) {
        var blk = m[1];
        var lM = blk.match(/<a\b[^>]*href=["']([^"']*(?:\/series\/|\/movies\/)[^"']*)["']/i);
        var tM = blk.match(/<h2[^>]*class=["'][^"']*entry-title[^"']*["'][^>]*>([\s\S]*?)<\/h2>/i) || blk.match(/alt=["']([^"']+)["']/i);
        if (!lM || !tM) continue;
        var u = absUrl(lM[1], baseUrl);
        var t = decodeHtml(tM[1]).replace(/^Image\s+/i, '').trim();
        if (!t || seen[u]) continue;
        seen[u] = true;
        cards.push({ title: t, url: u, score: scoreMatch(t, meta.title) });
      }
      if (!cards.length) return [];
      cards.sort(function (a, b) { return b.score - a.score; });
      if (cards[0].score < 35) return [];

      var targetUrl = cards[0].url;
      var targetLabel = cards[0].title;
      if (!isMovie && targetUrl.indexOf('/series/') >= 0) {
        var slug = (targetUrl.match(/\/series\/([^/?#]+)/i) || ['', ''])[1];
        var sNum = parseInt(season, 10) || 1;
        var eNum = parseInt(episode, 10) || 1;
        if (slug) {
          targetUrl = baseUrl + '/episode/' + slug + '-' + sNum + 'x' + eNum + '/';
          targetLabel += ' · S' + sNum + 'E' + eNum;
        }
      }

      var pr = await fetchWithTimeout(targetUrl, { headers: { 'User-Agent': DEFAULT_UA, 'Referer': baseUrl + '/' } }, 9000);
      if (!pr || !pr.ok) return [];
      var pHtml = await pr.text();
      var iframes = [];
      for (var oi = 0; oi <= 2; oi++) {
        var box = pHtml.match(new RegExp('id=["\']options-' + oi + '["\'][\\s\\S]{0,600}?<iframe[^>]+(?:data-src|src)=["\']([^"\']+)["\']', 'i'));
        if (box && box[1]) iframes.push(absUrl(box[1], targetUrl));
      }
      if (!iframes.length) return [];

      var settled = await Promise.all(iframes.map(function (u) {
        return /zephyr|ravok/i.test(u) ? extractZypter(u, targetLabel) : extractAbyss(u, targetLabel, baseUrl);
      }));
      var streams = [], seenU = {};
      for (var k = 0; k < settled.length; k++) {
        for (var n = 0; n < settled[k].length; n++) {
          if (!seenU[settled[k][n].url]) { seenU[settled[k][n].url] = true; streams.push(settled[k][n]); }
        }
      }
      streams.sort(function (a, b) {
        var ah = /hindi/i.test(a.name) ? 1 : 0;
        var bh = /hindi/i.test(b.name) ? 1 : 0;
        return bh - ah;
      });
      return streams;
    } catch (err) {
      return [];
    }
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { getStreams: getStreams };
  if (typeof globalThis !== 'undefined') globalThis.getStreams = getStreams;
  if (typeof window !== 'undefined') window.getStreams = getStreams;
})();
