/**
 * MoviezWap Provider Plugin for Nuvio
 *
 * Extracts direct MP4 playback & download links for Telugu, Tamil, Hindi &
 * South Indian movies from moviezwap.eat using pure fetch.
 */

(function () {
  'use strict';

  var DEFAULT_BASE_URL = 'https://www.moviezwap.eat';
  var URLS_ENDPOINT = 'https://raw.githubusercontent.com/Zenda-Cross/vega-providers/refs/heads/main/urls.json';
  var TMDB_PROXY_URL = 'https://db.wecollege.net/3';
  var TMDB_DIRECT_URL = 'https://api.themoviedb.org/3';
  var TMDB_API_KEY = '439c478a771f35c05022f9feabcca01c';
  var DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  var cachedBaseUrl = '';
  var cachedBaseAt = 0;

  function fetchWithTimeout(url, options, timeoutMs) {
    var ms = timeoutMs || 9000;
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var opts = Object.assign({}, options || {});
    if (ctrl && !opts.signal) opts.signal = ctrl.signal;
    var timer;
    var tp = new Promise(function (_, reject) {
      timer = setTimeout(function () {
        if (ctrl) { try { ctrl.abort(); } catch (e) {} }
        reject(new Error('Timeout ' + ms + 'ms'));
      }, ms);
    });
    return Promise.race([fetch(url, opts), tp]).then(function (r) {
      clearTimeout(timer); return r;
    }, function (err) { clearTimeout(timer); throw err; });
  }

  function decodeHtml(s) {
    return String(s || '')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }

  function normalizeTitle(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function scoreMatch(candidate, targetTitle, targetYear) {
    var c = normalizeTitle(candidate);
    var t = normalizeTitle(targetTitle);
    if (!c || !t) return 0;
    var score = 0;
    if (c.indexOf(t) >= 0) score += 50;
    var words = t.split(' ').filter(function (w) { return w.length > 1; });
    var hits = 0;
    for (var i = 0; i < words.length; i++) if (c.indexOf(words[i]) >= 0) hits++;
    if (words.length) score += Math.round((hits / words.length) * 40);
    if (targetYear && String(candidate).indexOf(String(targetYear)) >= 0) score += 25;
    return score;
  }

  function detectQuality(text) {
    var s = String(text || '').toUpperCase();
    if (s.indexOf('2160') >= 0 || /\b4K\b/.test(s)) return '4K';
    if (s.indexOf('1080') >= 0) return '1080p';
    if (s.indexOf('720') >= 0) return '720p';
    if (s.indexOf('480') >= 0) return '480p';
    if (s.indexOf('360') >= 0) return '360p';
    return 'Auto';
  }

  function qRank(q) {
    if (q === '4K') return 4;
    if (q === '1080p') return 3;
    if (q === '720p') return 2;
    if (q === '480p') return 1;
    return 0;
  }

  async function resolveBaseUrl() {
    if (cachedBaseUrl && Date.now() - cachedBaseAt < 3600000) return cachedBaseUrl;
    try {
      var r = await fetchWithTimeout(URLS_ENDPOINT, { headers: { 'User-Agent': DEFAULT_UA } }, 5000);
      if (r && r.ok) {
        var j = await r.json();
        var u = j && j.moviezwap && j.moviezwap.url;
        if (u) { cachedBaseUrl = u.replace(/\/+$/, ''); cachedBaseAt = Date.now(); return cachedBaseUrl; }
      }
    } catch (e) {}
    return DEFAULT_BASE_URL;
  }

  async function resolveMetadata(tmdbId, mediaType, extraArgs) {
    extraArgs = extraArgs || {};
    var title = extraArgs.title || extraArgs.name || '';
    var year = extraArgs.year || (extraArgs.releaseDate ? String(extraArgs.releaseDate).slice(0, 4) : '');
    var cleanId = String(tmdbId || '').trim().replace(/^(?:tmdb|imdb|series|movie):/i, '').replace(/:\d+:\d+$/, '');
    if (title && year) return { title: title, year: String(year).slice(0, 4) };
    var isMovie = mediaType === 'movie';
    if (/^tt\d+$/i.test(cleanId)) {
      try {
        var cr = await fetchWithTimeout('https://v3-cinemeta.strem.io/meta/' + (isMovie ? 'movie' : 'series') + '/' + cleanId + '.json', { headers: { 'User-Agent': DEFAULT_UA } }, 6000);
        if (cr && cr.ok) {
          var cd = await cr.json();
          if (cd && cd.meta) return { title: cd.meta.name || title, year: String(cd.meta.year || '').slice(0, 4) };
        }
      } catch (e) {}
    }
    var tt = isMovie ? 'movie' : 'tv';
    var urls = [
      TMDB_PROXY_URL + '/' + tt + '/' + cleanId + '?language=en-US',
      TMDB_DIRECT_URL + '/' + tt + '/' + cleanId + '?api_key=' + TMDB_API_KEY + '&language=en-US'
    ];
    for (var i = 0; i < urls.length; i++) {
      try {
        var r = await fetchWithTimeout(urls[i], { headers: { 'User-Agent': DEFAULT_UA, 'Accept': 'application/json' } }, 6500);
        if (!r || !r.ok) continue;
        var d = await r.json();
        if (d && (d.title || d.name)) return { title: d.title || d.name, year: String(d.release_date || d.first_air_date || '').slice(0, 4) };
      } catch (e) {}
    }
    return { title: title, year: String(year || '').slice(0, 4) };
  }

  async function getStreams(tmdbId, mediaType, season, episode, extraArgs) {
    try {
      if (mediaType === 'tv' || mediaType === 'series') return [];
      var meta = await resolveMetadata(tmdbId, 'movie', extraArgs);
      if (!meta.title) return [];
      var baseUrl = await resolveBaseUrl();
      var hdrs = { 'User-Agent': DEFAULT_UA, 'Referer': baseUrl + '/' };

      var sr = await fetchWithTimeout(baseUrl + '/search.php?q=' + encodeURIComponent(meta.title), { headers: hdrs }, 9000);
      if (!sr || !sr.ok) return [];
      var sHtml = await sr.text();

      var cards = [], seen = {};
      var re = /<a\b[^>]*href=["'](\/movie\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, m;
      while ((m = re.exec(sHtml)) !== null) {
        var href = baseUrl + m[1].replace(/&amp;/g, '&');
        var t = decodeHtml(m[2]);
        if (!t || seen[href]) continue;
        seen[href] = true;
        cards.push({ title: t, url: href, score: scoreMatch(t, meta.title, meta.year) });
      }
      if (!cards.length) return [];
      cards.sort(function (a, b) { return b.score - a.score; });
      if (cards[0].score < 35) return [];

      var pr = await fetchWithTimeout(cards[0].url, { headers: hdrs }, 9000);
      if (!pr || !pr.ok) return [];
      var pHtml = await pr.text();

      var dlPages = [];
      var dre = /<a\b[^>]*href=["']([^"']*(?:download|dwload)\.php\?file=[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, dm;
      while ((dm = dre.exec(pHtml)) !== null) {
        var txt = decodeHtml(dm[2]);
        if (!/\d+p/i.test(txt)) continue;
        var path = dm[1].replace(/&amp;/g, '&').replace('dwload.php', 'download.php');
        var fullUrl = /^https?:\/\//i.test(path) ? path : baseUrl + (path.charAt(0) === '/' ? '' : '/') + path;
        dlPages.push({ label: txt, url: fullUrl, q: detectQuality(txt) });
      }
      if (!dlPages.length) return [];
      dlPages.sort(function (a, b) { return qRank(b.q) - qRank(a.q); });

      var selected = dlPages.slice(0, 4);
      var streams = [], seenUrl = {};
      await Promise.all(selected.map(async function (dp) {
        try {
          var dr = await fetchWithTimeout(dp.url, { headers: hdrs }, 9000);
          if (!dr || !dr.ok) return;
          var dh = await dr.text();
          var fre = /<a\b[^>]*href=["']([^"']+\.mp4[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi, fm;
          while ((fm = fre.exec(dh)) !== null) {
            var u = fm[1].replace(/&amp;/g, '&');
            var ftxt = decodeHtml(fm[2]);
            if (!/^https?:\/\//i.test(u) || seenUrl[u]) continue;
            if (!/fast download/i.test(ftxt) && !/\.mp4/i.test(u)) continue;
            seenUrl[u] = true;
            streams.push({
              name: 'MoviezWap · ' + dp.q,
              title: cards[0].title + ' • ' + dp.label,
              url: u,
              quality: dp.q,
              type: 'mp4',
              headers: hdrs
            });
          }
        } catch (e) {}
      }));
      streams.sort(function (a, b) { return qRank(b.quality) - qRank(a.quality); });
      return streams;
    } catch (err) {
      return [];
    }
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { getStreams: getStreams };
  if (typeof globalThis !== 'undefined') globalThis.getStreams = getStreams;
  if (typeof window !== 'undefined') window.getStreams = getStreams;
})();
