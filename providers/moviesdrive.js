/**
 * MoviesDrive Provider Plugin for Nuvio
 *
 * Extracts direct Dual-Audio (Hindi + English) 480p-2160p MKV streams from
 * MoviesDrive (new7.moviesdrive.cyou) via HubCloud (CF Worker, CF Storage R2,
 * Pixeldrain, FastDl, HubCdn) using pure fetch with zero external dependencies.
 */

(function () {
  'use strict';

  var DEFAULT_BASE_URL = 'https://new7.moviesdrive.cyou';
  var URLS_ENDPOINT = 'https://raw.githubusercontent.com/Zenda-Cross/vega-providers/refs/heads/main/urls.json';
  var TMDB_PROXY_URL = 'https://db.wecollege.net/3';
  var TMDB_DIRECT_URL = 'https://api.themoviedb.org/3';
  var TMDB_API_KEY = '439c478a771f35c05022f9feabcca01c';
  var DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  var HUBCLOUD_HOSTS = ['hubcloud.mov', 'hubcloud.club', 'hubcloud.pw', 'hubcloud.one'];
  var cachedBaseUrl = '';
  var cachedBaseAt = 0;

  var B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  function safeAtob(str) {
    if (!str) return '';
    try { if (typeof atob === 'function') return atob(str); } catch (e) {}
    var clean = String(str).replace(/[^A-Za-z0-9+/=]/g, '').replace(/=+$/, '');
    var out = '', buf = 0, bits = 0;
    for (var i = 0; i < clean.length; i++) {
      var idx = B64_CHARS.indexOf(clean.charAt(i));
      if (idx < 0) continue;
      buf = (buf << 6) | idx;
      bits += 6;
      if (bits >= 8) { bits -= 8; out += String.fromCharCode((buf >> bits) & 0xff); }
    }
    return out;
  }

  function fetchWithTimeout(url, options, timeoutMs) {
    var ms = timeoutMs || 10000;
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
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#x27;/g, "'")
      .replace(/&nbsp;/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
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
    return 'Auto';
  }

  function qualityRank(q) {
    var s = String(q || '').toUpperCase();
    if (s.indexOf('4K') >= 0 || s.indexOf('2160') >= 0) return 4;
    if (s.indexOf('1080') >= 0) return 3;
    if (s.indexOf('720') >= 0) return 2;
    if (s.indexOf('480') >= 0) return 1;
    return 0;
  }

  function detectAudioTag(text) {
    var s = String(text || '').toLowerCase();
    var parts = [];
    if (/\bhindi\b|\bhin\b/.test(s)) parts.push('HIN');
    if (/\benglish\b|\beng\b/.test(s)) parts.push('ENG');
    if (/\btamil\b/.test(s)) parts.push('TAM');
    if (/\btelugu\b/.test(s)) parts.push('TEL');
    if (parts.length > 1 || /\bdual\b|\bmulti\b/.test(s)) return parts.length ? parts.join('+') : 'MULTI';
    return parts[0] || '';
  }

  function detectSize(text) {
    var m = String(text || '').match(/(\d+(?:\.\d+)?\s*(?:GB|MB))/i);
    return m ? m[1].toUpperCase() : '';
  }

  function extractAbsUrl(ref, base) {
    if (!ref) return '';
    if (/^https?:\/\//i.test(ref)) return ref;
    if (ref.indexOf('//') === 0) return 'https:' + ref;
    var origin = (String(base).match(/^(https?:\/\/[^/?#]+)/i) || ['', DEFAULT_BASE_URL])[1];
    return ref.charAt(0) === '/' ? origin + ref : origin + '/' + ref;
  }

  async function resolveBaseUrl() {
    if (cachedBaseUrl && Date.now() - cachedBaseAt < 3600000) return cachedBaseUrl;
    try {
      var res = await fetchWithTimeout(URLS_ENDPOINT, { headers: { 'User-Agent': DEFAULT_UA } }, 5000);
      if (res && res.ok) {
        var json = await res.json();
        var u = json && json.drive && json.drive.url;
        if (u) {
          cachedBaseUrl = u.replace(/\/+$/, '');
          cachedBaseAt = Date.now();
          return cachedBaseUrl;
        }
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

  function extractVcloudLink(html, baseUrl) {
    var dm = html.match(/(?:var|let|const)\s+\w+\s*=\s*atob\(atob\(['"]([^'"]+)['"]\)\)/);
    if (dm && dm[1]) {
      var dec = safeAtob(safeAtob(dm[1]));
      if (dec && /^https?:\/\//i.test(dec)) return dec;
    }
    var pm = html.match(/var\s+url\s*=\s*['"]([^'"]+)['"]/);
    if (pm && pm[1]) {
      var parts = pm[1].split('r=');
      var decoded = parts[1] ? safeAtob(parts[1]) : '';
      return extractAbsUrl(decoded || pm[1], baseUrl);
    }
    var dl = html.match(/<a[^>]+href=["']([^"']+)["'][^>]*>[\s\S]{0,200}?fa-file-download/i);
    if (dl && dl[1]) return extractAbsUrl(dl[1], baseUrl);
    return '';
  }

  async function extractHubcloud(link, metaLabel) {
    var headers = { 'User-Agent': DEFAULT_UA, 'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' };
    var initialHtml = '';
    var resolvedLink = link;
    var candidates = [link];
    var hm = link.match(/^(https?:\/\/)([^/?#]+)(\/.*)?$/i);
    if (hm && /hubcloud/i.test(hm[2])) {
      for (var h = 0; h < HUBCLOUD_HOSTS.length; h++) {
        if (HUBCLOUD_HOSTS[h] !== hm[2].toLowerCase()) candidates.push(hm[1] + HUBCLOUD_HOSTS[h] + (hm[3] || ''));
      }
    }
    for (var i = 0; i < candidates.length; i++) {
      try {
        var r = await fetchWithTimeout(candidates[i], { headers: headers }, 9000);
        if (r && r.ok) { initialHtml = await r.text(); resolvedLink = r.url || candidates[i]; break; }
      } catch (e) {}
    }
    if (!initialHtml) return [];
    var vcloudLink = extractVcloudLink(initialHtml, resolvedLink) || resolvedLink;
    var vcloudHtml = initialHtml;
    if (vcloudLink && vcloudLink !== resolvedLink && vcloudLink.indexOf('gofile.io') < 0) {
      try {
        var vr = await fetchWithTimeout(vcloudLink, { headers: Object.assign({}, headers, { Referer: resolvedLink }) }, 9000);
        if (vr && vr.ok) vcloudHtml = await vr.text();
      } catch (e) {}
    }
    var quality = detectQuality(metaLabel);
    var audio = detectAudioTag(metaLabel);
    var size = detectSize(metaLabel);
    var out = [], seen = {};
    var btnRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    var m;
    while ((m = btnRe.exec(vcloudHtml)) !== null) {
      var href = m[1].replace(/&amp;/g, '&').trim();
      if (!/^https?:\/\//i.test(href) || seen[href]) continue;
      var server = '', prio = 0;
      if (href.indexOf('cloudflarestorage.com') >= 0) { server = 'CF Storage'; prio = 100; }
      else if (href.indexOf('.workers.dev') >= 0 || (href.indexOf('.dev/') >= 0 && href.indexOf('/?id=') < 0)) { server = 'CF Worker'; prio = 90; }
      else if (href.indexOf('pixeld') >= 0) {
        if (href.indexOf('/api/file/') < 0) {
          var tok = href.split('/').pop().split('?')[0];
          href = href.split('/').slice(0, -2).join('/') + '/api/file/' + tok + '?download';
        }
        server = 'Pixeldrain'; prio = 80;
      } else if (href.indexOf('fastdl') >= 0 || href.indexOf('fsl.') >= 0) { server = 'FastDl'; prio = 70; }
      else if (href.indexOf('hubcdn') >= 0 && href.indexOf('/?id=') < 0) { server = 'HubCdn'; prio = 60; }
      else continue;
      if (seen[href]) continue;
      seen[href] = true;
      out.push({
        name: 'MoviesDrive · ' + server + (audio ? ' [' + audio + ']' : ''),
        title: (metaLabel || 'MoviesDrive') + ' • ' + server + ' (' + [quality, audio, size].filter(Boolean).join(' • ') + ')',
        url: href,
        quality: quality,
        type: /\.mp4(?:\?|$)/i.test(href) ? 'mp4' : 'mkv',
        size: size || undefined,
        _score: prio + qualityRank(quality) * 1000 + (audio.indexOf('HIN') >= 0 ? 500 : 0)
      });
    }
    return out;
  }

  async function unwrapArchiveToHubcloud(url, headers) {
    if (url.indexOf('hubcloud') >= 0) return url;
    try {
      var r = await fetchWithTimeout(url, { headers: headers }, 9000);
      if (!r || !r.ok) return '';
      var html = await r.text();
      var hc = html.match(/https?:\/\/hubcloud\.[^/"'\s]+\/[^"'\s<>]+/i);
      if (hc) return hc[0].replace(/&amp;/g, '&');
      var meta = html.match(/<meta[^>]+http-equiv=["']refresh["'][^>]+content=["'][^"']*url=([^"']+)["']/i);
      if (meta) return meta[1].replace(/&amp;/g, '&');
    } catch (e) {}
    return '';
  }

  async function getStreams(tmdbId, mediaType, season, episode, extraArgs) {
    try {
      var type = (mediaType === 'tv' || mediaType === 'series' || mediaType === 'anime') ? 'tv' : 'movie';
      var meta = await resolveMetadata(tmdbId, type === 'tv' ? 'tv' : 'movie', extraArgs);
      if (!meta.title) return [];
      var baseUrl = await resolveBaseUrl();
      var hdrs = { 'User-Agent': DEFAULT_UA, 'Referer': baseUrl + '/' };
      var sUrl = baseUrl + '/search.php?q=' + encodeURIComponent(meta.title) + '&page=1';
      var sRes = await fetchWithTimeout(sUrl, { headers: hdrs }, 9000);
      if (!sRes || !sRes.ok) return [];
      var sData = await sRes.json();
      var hits = (sData && sData.hits) || [];
      if (!hits.length) return [];

      var ranked = hits.map(function (h) {
        var doc = h && h.document;
        if (!doc || !doc.permalink) return null;
        var t = String(doc.post_title || '').trim();
        var s = scoreMatch(t, meta.title, meta.year);
        if (type === 'tv' && /season\s*\d/i.test(t)) s += 10;
        if (type === 'movie' && /season\s*\d/i.test(t)) s -= 20;
        return { title: t, url: extractAbsUrl(doc.permalink, baseUrl), score: s };
      }).filter(Boolean).sort(function (a, b) { return b.score - a.score; });

      if (!ranked.length || ranked[0].score < 35) return [];

      var pRes = await fetchWithTimeout(ranked[0].url, { headers: hdrs }, 10000);
      if (!pRes || !pRes.ok) return [];
      var pHtml = await pRes.text();

      var links = [];
      var aRe = /<a\b[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
      var am, seenHref = {};
      while ((am = aRe.exec(pHtml)) !== null) {
        var href = am[1].replace(/&amp;/g, '&');
        var aTxt = decodeHtml(am[2]);
        if (seenHref[href]) continue;
        if (/moviesdrive|playdrive|imdb\.com|zip|sample|trailer|telegram/i.test(href + ' ' + aTxt)) continue;
        if (/\/archive\/\d+|hubcloud/i.test(href) || /\b(?:480|720|1080|2160|4k)\b/i.test(aTxt)) {
          seenHref[href] = true;
          links.push({ label: aTxt, url: href });
        }
      }
      if (!links.length) return [];

      var candidates = [];
      if (type === 'movie') {
        candidates = links.filter(function (l) { return /\/archive\/\d+|hubcloud/i.test(l.url); });
      } else {
        var targetS = parseInt(season, 10) || 1;
        var targetE = parseInt(episode, 10) || 1;
        var epRe = new RegExp('(?:Ep(?:isode)?\\s*0*' + targetE + '\\b|E0*' + targetE + '\\b)', 'i');
        var seasonArchives = links.filter(function (l) {
          var sm = l.label.match(/season\s*0*(\d+)/i);
          return !sm || parseInt(sm[1], 10) === targetS;
        }).slice(0, 3);
        for (var i = 0; i < seasonArchives.length; i++) {
          try {
            var er = await fetchWithTimeout(seasonArchives[i].url, { headers: hdrs }, 9000);
            if (!er || !er.ok) continue;
            var eHtml = await er.text();
            var ere = /<(?:h3|h4|h5|h6|strong|p)[^>]*>([\s\S]{0,180}?)<\/(?:h3|h4|h5|h6|strong|p)>[\s\S]{0,400}?<a\b[^>]*href=["'](https?:\/\/[^"']*hubcloud[^"']*)["']/gi;
            var em;
            while ((em = ere.exec(eHtml)) !== null) {
              var elbl = decodeHtml(em[1]);
              if (epRe.test(elbl)) {
                candidates.push({ label: seasonArchives[i].label + ' ' + elbl, url: em[2].replace(/&amp;/g, '&') });
                break;
              }
            }
          } catch (e) {}
        }
      }

      if (!candidates.length) return [];
      candidates.sort(function (a, b) {
        return qualityRank(detectQuality(b.label)) - qualityRank(detectQuality(a.label));
      });
      var selected = candidates.slice(0, 4);
      var settled = await Promise.all(selected.map(async function (c) {
        var hc = await unwrapArchiveToHubcloud(c.url, hdrs);
        if (!hc) return [];
        return await extractHubcloud(hc, c.label);
      }));

      var streams = [], seenUrl = {};
      for (var k = 0; k < settled.length; k++) {
        for (var n = 0; n < settled[k].length; n++) {
          var st = settled[k][n];
          if (!seenUrl[st.url]) { seenUrl[st.url] = true; streams.push(st); }
        }
      }
      streams.sort(function (a, b) { return (b._score || 0) - (a._score || 0); });
      for (var z = 0; z < streams.length; z++) delete streams[z]._score;
      return streams;
    } catch (err) {
      return [];
    }
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { getStreams: getStreams };
  if (typeof globalThis !== 'undefined') globalThis.getStreams = getStreams;
  if (typeof window !== 'undefined') window.getStreams = getStreams;
})();
