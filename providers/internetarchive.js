/**
 * Internet Archive Provider Plugin for Nuvio
 *
 * Extracts direct public-domain & open-licensed MP4/MKV streams (up to 1080p)
 * with subtitles from archive.org using pure fetch (zero external deps).
 */

(function () {
  'use strict';

  var IA_BASE = 'https://archive.org';
  var TMDB_PROXY_URL = 'https://db.wecollege.net/3';
  var TMDB_DIRECT_URL = 'https://api.themoviedb.org/3';
  var TMDB_API_KEY = '439c478a771f35c05022f9feabcca01c';
  var DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  var VIDEO_EXTS = ['.mp4', '.m4v', '.mkv', '.webm'];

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

  function sanitizeQuery(s) {
    return String(s || '').replace(/[\\+\-!(){}\[\]^"~*?:\/&|]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function fileUrl(id, name) {
    return IA_BASE + '/download/' + encodeURIComponent(id) + '/' + name.split('/').map(encodeURIComponent).join('/');
  }

  function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim(); }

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
        if (cr && cr.ok) { var cd = await cr.json(); if (cd && cd.meta) return { title: cd.meta.name || title, year: String(cd.meta.year || '').slice(0, 4) }; }
      } catch (e) {}
    }
    var tt = isMovie ? 'movie' : 'tv';
    var urls = [TMDB_PROXY_URL + '/' + tt + '/' + cleanId + '?language=en-US', TMDB_DIRECT_URL + '/' + tt + '/' + cleanId + '?api_key=' + TMDB_API_KEY + '&language=en-US'];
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

  function formatBytes(b) {
    var n = Number(b);
    if (!n || !isFinite(n) || n <= 0) return '';
    if (n >= 1073741824) return (n / 1073741824).toFixed(2) + ' GB';
    return Math.round(n / 1048576) + ' MB';
  }

  async function getStreams(tmdbId, mediaType, season, episode, extraArgs) {
    try {
      var meta = await resolveMetadata(tmdbId, mediaType === 'movie' ? 'movie' : 'tv', extraArgs);
      if (!meta.title) return [];
      var cleaned = sanitizeQuery(meta.title);
      if (!cleaned) return [];
      var q = 'mediatype:movies AND licenseurl:(*publicdomain* OR *creativecommons*) AND title:(' + cleaned + ')';
      var sUrl = IA_BASE + '/advancedsearch.php?q=' + encodeURIComponent(q) + '&fl[]=identifier&fl[]=title&fl[]=year&fl[]=downloads&sort[]=downloads+desc&rows=5&page=1&output=json';
      var sr = await fetchWithTimeout(sUrl, { headers: { 'User-Agent': DEFAULT_UA } }, 9000);
      if (!sr || !sr.ok) return [];
      var sData = await sr.json();
      var docs = (sData && sData.response && sData.response.docs) || [];
      if (!docs.length) return [];

      var targetNorm = norm(meta.title);
      var ranked = docs.map(function (d) {
        var dn = norm(d.title || '');
        var score = dn === targetNorm ? 100 : (dn.indexOf(targetNorm) >= 0 ? 60 : 0);
        if (meta.year && String(d.year || '') === String(meta.year)) score += 30;
        return { doc: d, score: score };
      }).sort(function (a, b) { return b.score - a.score; });

      // Only accept exact / strong title match (avoid random junk for modern copyrighted titles)
      if (!ranked[0] || ranked[0].score < 60) return [];
      var id = ranked[0].doc.identifier;
      var mr = await fetchWithTimeout(IA_BASE + '/metadata/' + encodeURIComponent(id), { headers: { 'User-Agent': DEFAULT_UA } }, 9000);
      if (!mr || !mr.ok) return [];
      var item = await mr.json();
      var files = (item && item.files) || [];
      var subs = [];
      for (var s = 0; s < files.length; s++) {
        var fn = String(files[s].name || '');
        if (fn.indexOf('.thumbs/') >= 0) continue;
        if (/\.(vtt|srt)$/i.test(fn)) {
          subs.push({ url: fileUrl(id, fn), lang: 'en', label: fn.replace(/^.*\//, '') });
        }
      }
      var streams = [];
      for (var i = 0; i < files.length; i++) {
        var f = files[i];
        var name = String(f.name || '');
        var lower = name.toLowerCase();
        if (lower.indexOf('.thumbs/') >= 0) continue;
        if (!VIDEO_EXTS.some(function (ext) { return lower.endsWith(ext); })) continue;
        var h = parseInt(f.height, 10) || 0;
        var qLabel = h >= 1080 ? '1080p' : (h >= 720 ? '720p' : (h >= 480 ? '480p' : (h >= 360 ? '360p' : 'Auto')));
        var sz = formatBytes(f.size);
        streams.push({
          name: 'Archive.org · ' + qLabel,
          title: (ranked[0].doc.title || name) + (sz ? ' (' + sz + ')' : ''),
          url: fileUrl(id, name),
          quality: qLabel,
          type: lower.endsWith('.mkv') ? 'mkv' : 'mp4',
          size: sz || undefined,
          subtitles: subs,
          _h: h
        });
      }
      streams.sort(function (a, b) { return (b._h || 0) - (a._h || 0); });
      return streams.slice(0, 6).map(function (x) { delete x._h; return x; });
    } catch (err) {
      return [];
    }
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { getStreams: getStreams };
  if (typeof globalThis !== 'undefined') globalThis.getStreams = getStreams;
  if (typeof window !== 'undefined') window.getStreams = getStreams;
})();
