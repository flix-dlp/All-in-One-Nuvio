/**
 * Kartoons2 (Orangestream / Toonix) Provider Plugin for Nuvio
 *
 * Extracts direct Hindi Cartoon & Anime MP4/HLS streams (Doraemon, Shinchan,
 * Ben 10, etc.) via Orangestream Stremio JSON addon using pure fetch.
 */

(function () {
  'use strict';

  var BASE_URL = 'https://cd2735efc006-orangestream.baby-beamup.club';
  var TMDB_PROXY_URL = 'https://db.wecollege.net/3';
  var TMDB_DIRECT_URL = 'https://api.themoviedb.org/3';
  var TMDB_API_KEY = '439c478a771f35c05022f9feabcca01c';
  var DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

  function fetchWithTimeout(url, options, timeoutMs) {
    var ms = timeoutMs || 10000;
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var opts = Object.assign({}, options || {});
    if (ctrl && !opts.signal) opts.signal = ctrl.signal;
    var timer;
    var tp = new Promise(function (_, reject) {
      timer = setTimeout(function () { if (ctrl) { try { ctrl.abort(); } catch (e) {} } reject(new Error('Timeout ' + ms + 'ms')); }, ms);
    });
    return Promise.race([fetch(url, opts), tp]).then(function (r) { clearTimeout(timer); return r; }, function (err) { clearTimeout(timer); throw err; });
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
      var stType = isMovie ? 'movie' : 'series';
      var meta = await resolveMetadata(tmdbId, isMovie ? 'movie' : 'tv', extraArgs);
      if (!meta.title) return [];
      var hdrs = { 'User-Agent': DEFAULT_UA, 'Accept': 'application/json', 'Referer': BASE_URL + '/' };

      var sr = await fetchWithTimeout(BASE_URL + '/catalog/' + stType + '/toonix_search/search=' + encodeURIComponent(meta.title) + '.json', { headers: hdrs }, 10000);
      var metas = (sr && sr.ok) ? ((await sr.json()).metas || []) : [];
      if (!metas.length) {
        var tr = await fetchWithTimeout(BASE_URL + '/catalog/' + stType + '/toonix_trending.json', { headers: hdrs }, 10000);
        var tMetas = (tr && tr.ok) ? ((await tr.json()).metas || []) : [];
        if (tMetas.length) metas = tMetas;
      }
      if (!metas.length) return [];

      var ranked = metas.map(function (m) {
        return { id: String(m.id || '').replace(/^v\d+:/, ''), name: m.name || '', score: scoreMatch(m.name || '', meta.title) };
      }).filter(function (x) { return x.id; }).sort(function (a, b) { return b.score - a.score; });
      if (!ranked.length || ranked[0].score < 45) return [];

      var streamId = ranked[0].id;
      if (!isMovie) {
        var mr = await fetchWithTimeout(BASE_URL + '/meta/series/' + encodeURIComponent(streamId) + '.json', { headers: hdrs }, 15000);
        if (!mr || !mr.ok) return [];
        var videos = ((await mr.json()).meta || {}).videos || [];
        var targetS = parseInt(season, 10) || 1;
        var targetE = parseInt(episode, 10) || 1;
        var epCands = [];
        var exactEp = videos.find(function (v) { return Number(v.season) === targetS && Number(v.episode) === targetE; });
        var zeroEp = videos.find(function (v) { return Number(v.season) === 0 && Number(v.episode) === targetE; });
        var anyEp = videos.find(function (v) { return Number(v.episode) === targetE; });
        if (exactEp) epCands.push(exactEp);
        if (zeroEp && zeroEp !== exactEp) epCands.push(zeroEp);
        if (anyEp && epCands.indexOf(anyEp) < 0) epCands.push(anyEp);
        if (!epCands.length && videos[0]) epCands.push(videos[0]);
        if (!epCands.length) return [];

        var stRes = null;
        for (var ci = 0; ci < epCands.length; ci++) {
          var candId = String(epCands[ci].id || '').replace(/^v\d+:/, '');
          if (!candId) continue;
          var tryRes = await fetchWithTimeout(BASE_URL + '/stream/' + stType + '/' + encodeURIComponent(candId) + '.json', { headers: hdrs }, 15000);
          if (tryRes && tryRes.ok) {
            streamId = candId;
            stRes = tryRes;
            break;
          }
        }
        if (!stRes) return [];
      } else {
        var stRes = await fetchWithTimeout(BASE_URL + '/stream/' + stType + '/' + encodeURIComponent(streamId) + '.json', { headers: hdrs }, 15000);
        if (!stRes || !stRes.ok) return [];
      }
      var rawStreams = (await stRes.json()).streams || [];
      var out = [];
      for (var i = 0; i < rawStreams.length; i++) {
        var s = rawStreams[i];
        var u = s && s.url;
        if (!u || !/^https?:\/\//i.test(u)) continue;
        var lbl = (s.name || s.title || 'Toonix').replace(/\s+/g, ' ').trim();
        var qm = (lbl + ' ' + u).match(/\b(\d{3,4}p)\b/i);
        var subs = Array.isArray(s.subtitles) ? s.subtitles.filter(function (t) { return t && t.url; }).map(function (t) {
          return { url: t.url, lang: t.lang || 'en', label: t.label || t.lang || 'Subtitle' };
        }) : [];
        out.push({
          name: 'Kartoons2 · ' + lbl,
          title: ranked[0].name + (isMovie ? '' : (' · S' + (season || 1) + 'E' + (episode || 1))),
          url: u,
          quality: qm ? qm[1] : 'Auto',
          type: /\.m3u8(\?|$)/i.test(u) ? 'hls' : 'mp4',
          headers: (s.behaviorHints && s.behaviorHints.proxyHeaders && s.behaviorHints.proxyHeaders.request) || undefined,
          subtitles: subs
        });
      }
      return out;
    } catch (err) {
      return [];
    }
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { getStreams: getStreams };
  if (typeof globalThis !== 'undefined') globalThis.getStreams = getStreams;
  if (typeof window !== 'undefined') window.getStreams = getStreams;
})();
