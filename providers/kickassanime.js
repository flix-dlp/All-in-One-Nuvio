/**
 * KickAssAnime Provider Plugin for Nuvio
 *
 * Extracts adaptive HLS anime streams (Sub & Dub) with subtitles from kaa.al
 * using pure fetch with zero external dependencies.
 */

(function () {
  'use strict';

  var DEFAULT_BASE_URL = 'https://kaa.al';
  var URLS_ENDPOINT = 'https://raw.githubusercontent.com/Zenda-Cross/vega-providers/refs/heads/main/urls.json';
  var TMDB_PROXY_URL = 'https://db.wecollege.net/3';
  var TMDB_DIRECT_URL = 'https://api.themoviedb.org/3';
  var TMDB_API_KEY = '439c478a771f35c05022f9feabcca01c';
  var DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36';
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

  function fixUrl(raw, base) {
    var t = String(raw || '').trim();
    if (/^https?:\/\//i.test(t)) return t.replace(/^(https?:)\/\/+/, '$1//');
    if (t.indexOf('//') === 0) return 'https://' + t.replace(/^\/+/, '');
    if (t.charAt(0) === '/') {
      var o = (String(base).match(/^(https?:\/\/[^/?#]+)/i) || ['', DEFAULT_BASE_URL])[1];
      return o + t;
    }
    return t;
  }

  function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim(); }
  function scoreMatch(c, t, season) {
    c = norm(c); t = norm(t);
    if (!c || !t) return 0;
    var s = c === t ? 80 : (c.indexOf(t) >= 0 ? 50 : 0);
    var ws = t.split(' ').filter(function (w) { return w.length > 1; }), h = 0;
    for (var i = 0; i < ws.length; i++) if (c.indexOf(ws[i]) >= 0) h++;
    if (ws.length) s += Math.round((h / ws.length) * 35);
    if (season && parseInt(season, 10) > 1 && new RegExp('season\\s*' + parseInt(season, 10) + '\\b', 'i').test(c)) s += 30;
    return s;
  }

  async function resolveBaseUrl() {
    if (cachedBaseUrl && Date.now() - cachedBaseAt < 600000) return cachedBaseUrl;
    var origin = DEFAULT_BASE_URL;
    try {
      var r = await fetchWithTimeout(URLS_ENDPOINT, { headers: { 'User-Agent': DEFAULT_UA } }, 5000);
      if (r && r.ok) {
        var j = await r.json();
        if (j && j.kickAssAnime && j.kickAssAnime.url) origin = j.kickAssAnime.url.replace(/\/+$/, '');
      }
    } catch (e) {}
    try {
      var pr = await fetchWithTimeout(origin + '/', { method: 'HEAD', redirect: 'follow', headers: { 'User-Agent': DEFAULT_UA } }, 5000);
      if (pr && pr.url) {
        var om = pr.url.match(/^(https?:\/\/[^/?#]+)/i);
        if (om) origin = om[1];
      }
    } catch (e) {}
    cachedBaseUrl = origin; cachedBaseAt = Date.now();
    return origin;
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

  async function getStreams(tmdbId, mediaType, season, episode, extraArgs) {
    try {
      var isMovie = mediaType === 'movie';
      var meta = await resolveMetadata(tmdbId, isMovie ? 'movie' : 'tv', extraArgs);
      if (!meta.title) return [];
      var baseUrl = await resolveBaseUrl();
      var hdrs = { 'User-Agent': DEFAULT_UA, 'Accept': 'application/json, text/plain, */*' };

      var sr = await fetchWithTimeout(baseUrl + '/api/search', {
        method: 'POST',
        headers: Object.assign({}, hdrs, { 'Content-Type': 'application/json', 'Referer': baseUrl + '/' }),
        body: JSON.stringify({ query: meta.title })
      }, 9000);
      var results = (sr && sr.ok) ? await sr.json() : [];
      if (!Array.isArray(results) || !results.length) {
        var gr = await fetchWithTimeout(baseUrl + '/api/fsearch?query=' + encodeURIComponent(meta.title) + '&page=1', { headers: hdrs }, 9000);
        var gJson = (gr && gr.ok) ? await gr.json() : {};
        results = gJson.result || [];
      }
      if (!Array.isArray(results) || !results.length) return [];

      var ranked = results.map(function (it) {
        var t = it.title_en || it.title || '';
        return { slug: it.slug, title: t, score: Math.max(scoreMatch(t, meta.title, isMovie ? null : season), scoreMatch(it.title || '', meta.title, isMovie ? null : season)) };
      }).filter(function (x) { return x.slug; }).sort(function (a, b) { return b.score - a.score; });
      if (!ranked.length || ranked[0].score < 35) return [];

      var targetE = isMovie ? '1' : String(parseInt(episode, 10) || 1);
      var epRes = await fetchWithTimeout(baseUrl + '/api/show/' + ranked[0].slug + '/episodes?page=1&lang=ja-JP', { headers: hdrs }, 9000);
      var epData = (epRes && epRes.ok) ? await epRes.json() : {};
      var eps = epData.result || [];
      var ep = eps.find(function (e) { return String(e.episode_string) === targetE || String(e.episode_number) === targetE; }) || (isMovie ? eps[0] : null);
      var epApi = (ep && ep.slug)
        ? (baseUrl + '/api/show/' + ranked[0].slug + '/episode/ep-' + targetE + '-' + ep.slug)
        : (baseUrl + '/api/show/' + ranked[0].slug + '/episode/ep-' + targetE);

      var srvRes = await fetchWithTimeout(epApi, { headers: hdrs }, 9000);
      var srvJson = (srvRes && srvRes.ok) ? await srvRes.json() : {};
      var servers = srvJson.servers || [];
      if (!servers.length) return [];

      var out = [], seen = {};
      await Promise.all(servers.slice(0, 4).map(async function (srv) {
        if (!srv || !srv.src) return;
        try {
          var src = srv.src.indexOf('/cat-player/vast') >= 0 ? srv.src.replace('/cat-player/vast', '/cat-player/player') : srv.src;
          var pUrl = fixUrl(src, baseUrl);
          var pr = await fetchWithTimeout(pUrl, { headers: Object.assign({}, hdrs, { Referer: baseUrl + '/' }) }, 9000);
          if (!pr || !pr.ok) return;
          var html = (await pr.text()).replace(/&quot;/g, '"');
          var mm = html.match(/manifest":\[\d+,"(?:https?:)?(\/\/[^"]+)"]/) || html.match(/manifest":\[\d+,"([^"]+)"]/);
          if (!mm) return;
          var mUrl = fixUrl(mm[1].split('\\').join(''), pUrl);
          if (!mUrl || seen[mUrl] || mUrl.indexOf('.m3u8') < 0) return;
          seen[mUrl] = true;
          var pOrigin = (pUrl.match(/^(https?:\/\/[^/?#]+)/i) || ['', baseUrl])[1];
          var hlsHdrs = { 'User-Agent': DEFAULT_UA, 'Origin': pOrigin, 'Referer': pUrl };
          var subs = [];
          var tRe = /"language":\[\d+,"([^"]+)"][^}]+?"name":\[\d+,"([^"]+)"][^}]+?"src":\[\d+,"([^"]+)"]/g, tm;
          while ((tm = tRe.exec(html)) !== null) {
            subs.push({ url: fixUrl(tm[3].split('\\').join(''), pUrl), lang: tm[1], label: tm[2] + ' (' + tm[1] + ')' });
          }
          out.push({
            name: 'KickAssAnime · ' + (srv.name || 'HLS'),
            title: ranked[0].title + ' · Ep ' + targetE + ' (' + (srv.name || 'Auto') + ')',
            url: mUrl,
            quality: 'Auto',
            type: 'hls',
            headers: hlsHdrs,
            subtitles: subs
          });
        } catch (e) {}
      }));
      return out;
    } catch (err) {
      return [];
    }
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { getStreams: getStreams };
  if (typeof globalThis !== 'undefined') globalThis.getStreams = getStreams;
  if (typeof window !== 'undefined') window.getStreams = getStreams;
})();
