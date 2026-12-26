/**
 * Vegamovies (Vega) Provider Plugin for Nuvio
 *
 * Extracts direct Dual-Audio (Hindi + English) 480p-2160p MKV streams from
 * vegamoviez.im via HubCloud (CF Storage R2, CF Worker, Pixeldrain, FastDl,
 * HubCdn) using pure fetch with zero external dependencies.
 */

(function () {
  'use strict';

  var DEFAULT_BASE_URL = 'https://vegamoviez.im';
  var URLS_ENDPOINT = 'https://raw.githubusercontent.com/Zenda-Cross/vega-providers/refs/heads/main/urls.json';
  var TMDB_PROXY_URL = 'https://db.wecollege.net/3';
  var TMDB_DIRECT_URL = 'https://api.themoviedb.org/3';
  var TMDB_API_KEY = '439c478a771f35c05022f9feabcca01c';
  var DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';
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
      if (bits >= 8) {
        bits -= 8;
        out += String.fromCharCode((buf >> bits) & 0xff);
      }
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
      clearTimeout(timer);
      return r;
    }, function (err) {
      clearTimeout(timer);
      throw err;
    });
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
    var tWords = t.split(' ').filter(function (w) { return w.length > 1; });
    var hits = 0;
    for (var i = 0; i < tWords.length; i++) {
      if (c.indexOf(tWords[i]) >= 0) hits++;
    }
    if (tWords.length > 0) score += Math.round((hits / tWords.length) * 40);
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
    if (/\bjapanese\b|\bjpn\b/.test(s)) parts.push('JPN');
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
        var u = json && json.Vega && json.Vega.url;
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
    var imdbId = extraArgs.imdbId || '';
    var cleanId = String(tmdbId || '').trim().replace(/^(?:tmdb|imdb|series|movie):/i, '').replace(/:\d+:\d+$/, '');
    if (title && year) return { title: title, year: String(year).slice(0, 4), imdbId: imdbId };

    var isMovie = mediaType === 'movie';
    if (/^tt\d+$/i.test(cleanId)) {
      imdbId = cleanId;
      try {
        var cRes = await fetchWithTimeout('https://v3-cinemeta.strem.io/meta/' + (isMovie ? 'movie' : 'series') + '/' + cleanId + '.json', { headers: { 'User-Agent': DEFAULT_UA } }, 6000);
        if (cRes && cRes.ok) {
          var cData = await cRes.json();
          if (cData && cData.meta) {
            return { title: cData.meta.name || title, year: String(cData.meta.year || '').slice(0, 4), imdbId: cleanId };
          }
        }
      } catch (e) {}
    }

    var tmdbType = isMovie ? 'movie' : 'tv';
    var urls = [
      TMDB_PROXY_URL + '/' + tmdbType + '/' + cleanId + '?language=en-US&append_to_response=external_ids',
      TMDB_DIRECT_URL + '/' + tmdbType + '/' + cleanId + '?api_key=' + TMDB_API_KEY + '&language=en-US&append_to_response=external_ids'
    ];
    for (var i = 0; i < urls.length; i++) {
      try {
        var res = await fetchWithTimeout(urls[i], { headers: { 'User-Agent': DEFAULT_UA, 'Accept': 'application/json' } }, 6500);
        if (!res || !res.ok) continue;
        var d = await res.json();
        if (d && (d.title || d.name)) {
          return {
            title: d.title || d.name,
            year: String(d.release_date || d.first_air_date || '').slice(0, 4),
            imdbId: (d.external_ids && d.external_ids.imdb_id) || imdbId
          };
        }
      } catch (e) {}
    }
    return { title: title, year: String(year || '').slice(0, 4), imdbId: imdbId };
  }

  function extractVcloudLink(html, baseUrl) {
    var doubleM = html.match(/(?:var|let|const)\s+\w+\s*=\s*atob\(atob\(['"]([^'"]+)['"]\)\)/);
    if (doubleM && doubleM[1]) {
      var dec = safeAtob(safeAtob(doubleM[1]));
      if (dec && /^https?:\/\//i.test(dec)) return dec;
    }
    var plainM = html.match(/var\s+url\s*=\s*['"]([^'"]+)['"]/);
    if (plainM && plainM[1]) {
      var parts = plainM[1].split('r=');
      var decoded = parts[1] ? safeAtob(parts[1]) : '';
      var cand = decoded || plainM[1];
      if (cand) return extractAbsUrl(cand, baseUrl);
    }
    var dlM = html.match(/<a[^>]+href=["']([^"']+)["'][^>]*>[\s\S]{0,200}?fa-file-download/i);
    if (dlM && dlM[1]) return extractAbsUrl(dlM[1], baseUrl);
    return '';
  }

  async function extractHubcloud(link, metaLabel) {
    var headers = {
      'User-Agent': DEFAULT_UA,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
    };
    var initialHtml = '';
    var resolvedLink = link;
    var candidates = [link];
    var hm = link.match(/^(https?:\/\/)([^/?#]+)(\/.*)?$/i);
    if (hm && /hubcloud/i.test(hm[2])) {
      for (var h = 0; h < HUBCLOUD_HOSTS.length; h++) {
        if (HUBCLOUD_HOSTS[h] !== hm[2].toLowerCase()) {
          candidates.push(hm[1] + HUBCLOUD_HOSTS[h] + (hm[3] || ''));
        }
      }
    }
    for (var i = 0; i < candidates.length; i++) {
      try {
        var r = await fetchWithTimeout(candidates[i], { headers: headers }, 9000);
        if (r && r.ok) {
          initialHtml = await r.text();
          resolvedLink = r.url || candidates[i];
          break;
        }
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
    var out = [];
    var seen = {};
    var btnRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    var m;
    while ((m = btnRe.exec(vcloudHtml)) !== null) {
      var href = m[1].replace(/&amp;/g, '&').trim();
      if (!/^https?:\/\//i.test(href) || seen[href]) continue;

      var server = '';
      var prio = 0;
      if (href.indexOf('cloudflarestorage.com') >= 0) { server = 'CF Storage'; prio = 100; }
      else if (href.indexOf('.workers.dev') >= 0 || (href.indexOf('.dev/') >= 0 && href.indexOf('/?id=') < 0)) { server = 'CF Worker'; prio = 90; }
      else if (href.indexOf('pixeld') >= 0) {
        var pxlM = (initialHtml + '\n' + vcloudHtml).match(/var\s+pxl\s*=\s*['"]([^'"]+)['"]/i);
        if (href.indexOf('/api/file/') < 0) {
          var srcPxl = pxlM ? pxlM[1] : href;
          var tok = srcPxl.split('/').pop().split('?')[0];
          var pBase = srcPxl.split('/').slice(0, -2).join('/');
          href = pBase + '/api/file/' + tok + '?download';
        }
        server = 'Pixeldrain'; prio = 80;
      } else if (href.indexOf('fastdl') >= 0 || href.indexOf('fsl.') >= 0) { server = 'FastDl'; prio = 70; }
      else if (href.indexOf('hubcdn') >= 0 && href.indexOf('/?id=') < 0) { server = 'HubCdn'; prio = 60; }
      else continue;

      if (seen[href]) continue;
      seen[href] = true;
      var info = [quality];
      if (audio) info.push(audio);
      if (size) info.push(size);
      out.push({
        name: 'Vegamovies · ' + server + (audio ? ' [' + audio + ']' : ''),
        title: (metaLabel || 'Vegamovies') + ' • ' + server + ' (' + info.join(' • ') + ')',
        url: href,
        quality: quality,
        type: /\.mp4(?:\?|$)/i.test(href) ? 'mp4' : 'mkv',
        size: size || undefined,
        _score: prio + qualityRank(quality) * 1000 + (audio.indexOf('HIN') >= 0 ? 500 : 0)
      });
    }
    return out;
  }

  async function resolveNexdriveOrCloud(link, label, headers) {
    if (link.indexOf('cloud') >= 0) return extractHubcloud(link, label);
    try {
      var r = await fetchWithTimeout(link, { headers: headers }, 9000);
      if (!r || !r.ok) return [];
      var html = await r.text();
      var vcM = html.match(/<a\b[^>]*href=["']([^"']*(?:vcloud|hubcloud)[^"']*)["'][^>]*>/i);
      if (vcM && vcM[1]) {
        return await extractHubcloud(vcM[1].replace(/&amp;/g, '&'), label);
      }
    } catch (e) {}
    return [];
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
        var t = String(doc.post_title || '').replace(/^Download\s+/i, '').trim();
        var s = scoreMatch(t, meta.title, meta.year);
        if (type === 'tv' && /season\s*\d/i.test(t)) s += 10;
        if (type === 'movie' && /season\s*\d/i.test(t)) s -= 20;
        return { title: t, url: extractAbsUrl(doc.permalink, baseUrl), score: s };
      }).filter(Boolean).sort(function (a, b) { return b.score - a.score; });

      if (!ranked.length || ranked[0].score < 35) return [];

      var pRes = await fetchWithTimeout(ranked[0].url, { headers: hdrs }, 10000);
      if (!pRes || !pRes.ok) return [];
      var pHtml = await pRes.text();

      var candidates = [];
      if (type === 'movie') {
        var re = /<(?:h3|h4|h5|p)[^>]*>([\s\S]{0,400}?)<\/(?:h3|h4|h5|p)>[\s\S]{0,600}?<a\b[^>]*href=["']([^"']*(?:vcloud|hubcloud|nexdrive)[^"']*)["'][^>]*>/gi;
        var m;
        var seen = {};
        while ((m = re.exec(pHtml)) !== null) {
          var lbl = decodeHtml(m[1]);
          var href = m[2].replace(/&amp;/g, '&');
          if (/zip|batch|telegram|how to download/i.test(lbl + ' ' + href)) continue;
          if (!/\d{3,4}p|4k/i.test(lbl)) continue;
          if (seen[href]) continue;
          seen[href] = true;
          candidates.push({ label: lbl, link: href });
        }
      } else {
        var targetS = parseInt(season, 10) || 1;
        var targetE = parseInt(episode, 10) || 1;
        var seasonPageUrls = [];
        var sre = /<(?:h3|h4|h5|p)[^>]*>([\s\S]{0,400}?)<\/(?:h3|h4|h5|p)>[\s\S]{0,500}?<a\b[^>]*href=["']([^"']*(?:nexdrive|vcloud|hubcloud)[^"']*)["'][^>]*>/gi;
        var sm;
        while ((sm = sre.exec(pHtml)) !== null) {
          var slbl = decodeHtml(sm[1]);
          var shref = sm[2].replace(/&amp;/g, '&');
          if (/zip|batch/i.test(slbl + ' ' + shref)) continue;
          var sn = slbl.match(/season\s*0*(\d+)/i);
          if (sn && parseInt(sn[1], 10) !== targetS) continue;
          if (seasonPageUrls.length < 3) seasonPageUrls.push({ label: slbl, url: shref });
        }
        var epRe = new RegExp('(?:Episode\\s*0*' + targetE + '\\b|E0*' + targetE + '\\b)', 'i');
        for (var si = 0; si < seasonPageUrls.length; si++) {
          var sp = seasonPageUrls[si];
          if (sp.url.indexOf('vcloud') >= 0 || sp.url.indexOf('hubcloud') >= 0) continue;
          try {
            var epPage = await fetchWithTimeout(sp.url, { headers: hdrs }, 9000);
            if (!epPage || !epPage.ok) continue;
            var epHtml = await epPage.text();
            var ere = /<(?:h3|h4|h5|p)[^>]*>([\s\S]{0,200}?)<\/(?:h3|h4|h5|p)>[\s\S]{0,400}?<a\b[^>]*href=["']([^"']*(?:vcloud|hubcloud)[^"']*)["'][^>]*>/gi;
            var em;
            while ((em = ere.exec(epHtml)) !== null) {
              var elbl = decodeHtml(em[1]);
              if (epRe.test(elbl)) {
                candidates.push({ label: sp.label + ' ' + elbl, link: em[2].replace(/&amp;/g, '&') });
                break;
              }
            }
          } catch (e) {}
        }
      }

      if (!candidates.length) return [];
      candidates.sort(function (a, b) {
        var sa = qualityRank(detectQuality(a.label)) * 10 + (detectAudioTag(a.label).indexOf('HIN') >= 0 ? 5 : 0);
        var sb = qualityRank(detectQuality(b.label)) * 10 + (detectAudioTag(b.label).indexOf('HIN') >= 0 ? 5 : 0);
        return sb - sa;
      });

      var selected = candidates.slice(0, 4);
      var settled = await Promise.all(selected.map(function (c) {
        return resolveNexdriveOrCloud(c.link, c.label, hdrs).catch(function () { return []; });
      }));

      var streams = [];
      var seenUrl = {};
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
