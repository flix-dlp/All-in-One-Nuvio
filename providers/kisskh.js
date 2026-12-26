/**
 * KissKh Provider Plugin for Nuvio
 *
 * Extracts direct 1080p MP4 & HLS streams with subtitles for K-Drama, Asian
 * Drama, C-Drama, J-Drama & Anime from kisskh.is using pure fetch + pure-JS
 * kkey generator (zero external dependencies).
 */

(function () {
  'use strict';

  var DEFAULT_BASE_URL = 'https://kisskh.is';
  var URLS_ENDPOINT = 'https://raw.githubusercontent.com/Zenda-Cross/vega-providers/refs/heads/main/urls.json';
  var TMDB_PROXY_URL = 'https://db.wecollege.net/3';
  var TMDB_DIRECT_URL = 'https://api.themoviedb.org/3';
  var TMDB_API_KEY = '439c478a771f35c05022f9feabcca01c';
  var DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
  var cachedBaseUrl = '';
  var cachedBaseAt = 0;

  var DEFAULT_CONFIG = {
    viGuid: '62f176f3bb1b5b8e70e39932ad34a0c7',
    subGuid: 'VgV52sWhwvBSf8BsM3BRY9weWiiCbtGp',
    appVer: '2.8.10',
    platformVer: 4830201,
    appName: 'kisskh'
  };
  var cachedCfg = DEFAULT_CONFIG;
  var cfgAt = 0;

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

  function toWords(str) {
    var len = str.length, words = [];
    for (var i = 0; i < len; i++) words[i >>> 2] |= (0xff & str.charCodeAt(i)) << (24 - (i % 4) * 8);
    return [words, len];
  }
  function wordsToHex(words, sigBytes) {
    var res = [];
    for (var i = 0; i < sigBytes; i++) {
      var b = (words[i >>> 2] >>> (24 - (i % 4) * 8)) & 0xff;
      res.push(('0' + b.toString(16)).slice(-2));
    }
    return res.join('');
  }
  function stringHash(s) {
    var h = 0;
    for (var i = 0; i < s.length; i++) h = (h << 5) - h + s.charCodeAt(i);
    return h;
  }
  function pkcs7Pad(s) {
    var pad = 16 - (s.length % 16);
    for (var i = 0; i < pad; i++) s += String.fromCharCode(pad);
    return s;
  }

  var RK = [
    0x4f6bdaa3, -0x61d07350, 0x7f5e722d, -0x61210cec, 0x536620a8, -0x32b653e8,
    -0x4de821cb, 0x2cc92d21, -0x73412227, 0x41f771c1, -0xc1f500c, -0x20d67d2b,
    0x2dadde47, 0x6c5aaf86, -0x6045ff8e, 0x409382a7, -0x6417db2, -0x6a1bd238,
    0xa5e2dba, 0x4acdaf1d, 0x54c72698, -0x3edcf4b0, -0x3482d916, -0x7e4f7609,
    -0x6c9fb16c, 0x524345c4, -0x66c19cd2, 0x188eead9, -0x351884c7, -0x675bc103,
    0x19a5dd3, 0x1914b70a, -0x4fb1e313, 0x28ea2210, 0x29707fc3, 0x3064c8c9,
    -0x17593e17, -0x3fb31c07, -0x16c363c6, -0x26a7ab0d, -0x4b793324, 0x74ca2f25,
    -0x62094ce1, 0x44aee7ec
  ];
  var SBOX = [], T0 = [], T1 = [], T2 = [], T3 = [];
  (function init() {
    var d = [];
    for (var i = 0; i < 256; i++) d[i] = i < 128 ? i << 1 : (i << 1) ^ 0x11b;
    var x = 0, xi = 0;
    for (var j = 0; j < 256; j++) {
      var sx = xi ^ (xi << 1) ^ (xi << 2) ^ (xi << 3) ^ (xi << 4);
      sx = (sx >>> 8) ^ (0xff & sx) ^ 0x63;
      SBOX[x] = sx;
      var dx = d[x], ddx = d[d[dx]];
      var m = (0x101 * d[sx]) ^ (0x1010100 * sx);
      T0[x] = (m << 24) | (m >>> 8);
      T1[x] = (m << 16) | (m >>> 16);
      T2[x] = (m << 8) | (m >>> 24);
      T3[x] = m;
      if (x) { x = dx ^ d[d[d[ddx ^ dx]]]; xi ^= d[d[xi]]; } else { x = xi = 1; }
    }
  })();

  function encryptBlock(words, off) {
    var iv = off === 0 ? [0x1504af3, 0x56e619cf, 0x2e42bba6, -0x73c08f07] : words.slice(off - 4, off);
    for (var i = 0; i < 4; i++) words[off + i] ^= iv[i];
    var s0 = words[off] ^ RK[0], s1 = words[off + 1] ^ RK[1], s2 = words[off + 2] ^ RK[2], s3 = words[off + 3] ^ RK[3];
    var k = 4;
    for (var r = 1; r < 10; r++) {
      var a0 = T0[s0 >>> 24] ^ T1[(s1 >>> 16) & 0xff] ^ T2[(s2 >>> 8) & 0xff] ^ T3[s3 & 0xff] ^ RK[k++];
      var a1 = T0[s1 >>> 24] ^ T1[(s2 >>> 16) & 0xff] ^ T2[(s3 >>> 8) & 0xff] ^ T3[s0 & 0xff] ^ RK[k++];
      var a2 = T0[s2 >>> 24] ^ T1[(s3 >>> 16) & 0xff] ^ T2[(s0 >>> 8) & 0xff] ^ T3[s1 & 0xff] ^ RK[k++];
      var a3 = T0[s3 >>> 24] ^ T1[(s0 >>> 16) & 0xff] ^ T2[(s1 >>> 8) & 0xff] ^ T3[s2 & 0xff] ^ RK[k++];
      s0 = a0; s1 = a1; s2 = a2; s3 = a3;
    }
    words[off] = ((SBOX[s0 >>> 24] << 24) | (SBOX[(s1 >>> 16) & 0xff] << 16) | (SBOX[(s2 >>> 8) & 0xff] << 8) | SBOX[s3 & 0xff]) ^ RK[k++];
    words[off + 1] = ((SBOX[s1 >>> 24] << 24) | (SBOX[(s2 >>> 16) & 0xff] << 16) | (SBOX[(s3 >>> 8) & 0xff] << 8) | SBOX[s0 & 0xff]) ^ RK[k++];
    words[off + 2] = ((SBOX[s2 >>> 24] << 24) | (SBOX[(s3 >>> 16) & 0xff] << 16) | (SBOX[(s0 >>> 8) & 0xff] << 8) | SBOX[s1 & 0xff]) ^ RK[k++];
    words[off + 3] = ((SBOX[s3 >>> 24] << 24) | (SBOX[(s0 >>> 16) & 0xff] << 16) | (SBOX[(s1 >>> 8) & 0xff] << 8) | SBOX[s2 & 0xff]) ^ RK[k++];
  }

  function genKey(epId, guid, cfg) {
    var an = cfg.appName;
    var parts = ['', epId, null, 'mg3c3b04ba', cfg.appVer, guid, cfg.platformVer, an.slice(0, 48), an.toLowerCase().slice(0, 48), an.slice(0, 48), an, an, an, '00', ''];
    parts.splice(1, 0, stringHash(parts.join('|')));
    var pair = toWords(pkcs7Pad(parts.join('|')));
    var words = pair[0], sig = pair[1];
    for (var o = 0; o < words.length; o += 4) encryptBlock(words, o);
    return wordsToHex(words, sig).toUpperCase();
  }

  async function getConfig(baseUrl) {
    if (Date.now() - cfgAt < 3600000 && cfgAt > 0) return cachedCfg;
    try {
      var hr = await fetchWithTimeout(baseUrl, { headers: { 'User-Agent': DEFAULT_UA } }, 4500);
      if (hr && hr.ok) {
        var html = await hr.text();
        var rm = html.match(/src=["'](runtime\.[a-f0-9]+\.js)["']/i);
        if (rm) {
          var rr = await fetchWithTimeout(baseUrl + '/' + rm[1], { headers: { 'User-Agent': DEFAULT_UA } }, 4500);
          if (rr && rr.ok) {
            var rjs = await rr.text();
            var cm = rjs.match(/502\s*:\s*["']([a-f0-9]+)["']/);
            if (cm) {
              var cr = await fetchWithTimeout(baseUrl + '/502.' + cm[1] + '.js', { headers: { 'User-Agent': DEFAULT_UA } }, 4500);
              if (cr && cr.ok) {
                var cjs = await cr.text();
                var vi = cjs.match(/viGuid\s*=\s*["']([^"']+)["']/);
                var sub = cjs.match(/subGuid\s*=\s*["']([^"']+)["']/);
                var av = cjs.match(/appVer\s*=\s*["']([^"']+)["']/);
                var pv = cjs.match(/platformVer\s*=\s*([0-9]+)/);
                cachedCfg = {
                  viGuid: vi ? vi[1] : DEFAULT_CONFIG.viGuid,
                  subGuid: sub ? sub[1] : DEFAULT_CONFIG.subGuid,
                  appVer: av ? av[1] : DEFAULT_CONFIG.appVer,
                  platformVer: pv ? parseInt(pv[1], 10) : DEFAULT_CONFIG.platformVer,
                  appName: DEFAULT_CONFIG.appName
                };
                cfgAt = Date.now();
                return cachedCfg;
              }
            }
          }
        }
      }
    } catch (e) {}
    return DEFAULT_CONFIG;
  }

  function norm(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function scoreMatch(candidate, targetTitle, season) {
    var c = norm(candidate), t = norm(targetTitle);
    if (!c || !t) return 0;
    var score = 0;
    if (c === t) score += 80;
    else if (c.indexOf(t) >= 0) score += 50;
    var words = t.split(' ').filter(function (w) { return w.length > 1; });
    var hits = 0;
    for (var i = 0; i < words.length; i++) if (c.indexOf(words[i]) >= 0) hits++;
    if (words.length) score += Math.round((hits / words.length) * 35);
    if (season && parseInt(season, 10) > 1 && new RegExp('season\\s*' + parseInt(season, 10) + '\\b', 'i').test(candidate)) score += 30;
    return score;
  }

  async function resolveBaseUrl() {
    if (cachedBaseUrl && Date.now() - cachedBaseAt < 3600000) return cachedBaseUrl;
    try {
      var r = await fetchWithTimeout(URLS_ENDPOINT, { headers: { 'User-Agent': DEFAULT_UA } }, 5000);
      if (r && r.ok) {
        var j = await r.json();
        var u = j && j.kissKh && j.kissKh.url;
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
        if (cr && cr.ok) {
          var cd = await cr.json();
          if (cd && cd.meta && cd.meta.name) return { title: cd.meta.name };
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
      var hdrs = { 'User-Agent': DEFAULT_UA, 'Accept': 'application/json, text/plain, */*', 'Referer': baseUrl + '/', 'Origin': baseUrl };

      var query = (!isMovie && parseInt(season, 10) > 1) ? (meta.title + ' Season ' + parseInt(season, 10)) : meta.title;
      var sr = await fetchWithTimeout(baseUrl + '/api/DramaList/Search?q=' + encodeURIComponent(query) + '&type=0', { headers: hdrs }, 9000);
      var list = (sr && sr.ok) ? await sr.json() : [];
      if ((!Array.isArray(list) || !list.length) && query !== meta.title) {
        sr = await fetchWithTimeout(baseUrl + '/api/DramaList/Search?q=' + encodeURIComponent(meta.title) + '&type=0', { headers: hdrs }, 9000);
        list = (sr && sr.ok) ? await sr.json() : [];
      }
      if (!Array.isArray(list) || !list.length) return [];

      var ranked = list.map(function (it) {
        return { id: it.id, title: it.title || '', score: scoreMatch(it.title || '', meta.title, isMovie ? null : season) };
      }).sort(function (a, b) { return b.score - a.score; });
      if (!ranked[0] || ranked[0].score < 35) return [];

      var dr = await fetchWithTimeout(baseUrl + '/api/DramaList/Drama/' + ranked[0].id + '?isq=false', { headers: hdrs }, 9000);
      if (!dr || !dr.ok) return [];
      var drama = await dr.json();
      var eps = (drama && drama.episodes) || [];
      if (!eps.length) return [];

      var targetNum = isMovie ? 1 : (parseInt(episode, 10) || 1);
      var chosen = eps.find(function (e) { return Number(e.number) === targetNum; }) || (isMovie ? eps[0] : null);
      if (!chosen || !chosen.id) return [];

      var cfg = await getConfig(baseUrl);
      var epId = String(chosen.id);
      var streamKey = genKey(epId, cfg.viGuid, cfg);
      var subKey = genKey(epId, cfg.subGuid, cfg);

      var [subRes, stRes] = await Promise.all([
        fetchWithTimeout(baseUrl + '/api/Sub/' + epId + '?kkey=' + subKey, { headers: hdrs }, 7000).catch(function () { return null; }),
        fetchWithTimeout(baseUrl + '/api/DramaList/Episode/' + epId + '.png?err=false&ts=null&time=null&kkey=' + streamKey, { headers: hdrs }, 9000).catch(function () { return null; })
      ]);

      var subtitles = [];
      if (subRes && subRes.ok) {
        try {
          var subArr = await subRes.json();
          if (Array.isArray(subArr)) {
            for (var s = 0; s < subArr.length; s++) {
              if (subArr[s] && subArr[s].src) {
                subtitles.push({
                  url: subArr[s].src,
                  lang: subArr[s].land || subArr[s].label || 'en',
                  label: subArr[s].label || 'Subtitle'
                });
              }
            }
          }
        } catch (e) {}
      }

      if (!stRes || !stRes.ok) return [];
      var data = await stRes.json();
      var out = [];
      var playHeaders = { 'Referer': baseUrl + '/', 'Origin': baseUrl, 'User-Agent': DEFAULT_UA };

      if (data && data.Video) {
        var vUrl = data.Video;
        var isHls = vUrl.indexOf('.m3u8') >= 0 || data.Type === 1;
        var qm = vUrl.match(/\b(360|480|720|1080|2160)p?\b/i);
        var q = qm ? qm[1] + 'p' : (vUrl.indexOf('.mp4') >= 0 ? '1080p' : 'Auto');
        out.push({
          name: 'KissKh · ' + q,
          title: ranked[0].title + (isMovie ? '' : (' · Ep ' + targetNum)) + ' (' + q + ')',
          url: vUrl,
          quality: q,
          type: isHls ? 'hls' : 'mp4',
          headers: playHeaders,
          subtitles: subtitles
        });
      }
      if (data && data.Video_tmp) {
        var bUrl = data.Video_tmp;
        out.push({
          name: 'KissKh · Backup',
          title: ranked[0].title + ' · Backup',
          url: bUrl,
          quality: 'Auto',
          type: bUrl.indexOf('.m3u8') >= 0 ? 'hls' : 'mp4',
          headers: playHeaders,
          subtitles: subtitles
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
