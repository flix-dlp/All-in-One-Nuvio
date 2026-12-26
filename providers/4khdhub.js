/**
 * 4KHDHub Provider Plugin for Nuvio
 *
 * Extracts direct 4K/1080p/720p Multi-Audio (Hindi, English, Dual-Audio) MKV
 * streams from 4khdhub.lol via HubCloud (CF Storage R2, CF Worker, Pixeldrain,
 * FastDl, HubCdn) using pure fetch with zero external dependencies.
 */

(function () {
  'use strict';

  var DEFAULT_BASE_URL = 'https://4khdhub.lol';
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
      if (bits >= 8) {
        bits -= 8;
        out += String.fromCharCode((buf >> bits) & 0xff);
      }
    }
    return out;
  }

  function safeBtoa(str) {
    try { if (typeof btoa === 'function') return btoa(str); } catch (e) {}
    var out = '', i = 0;
    str = String(str || '');
    while (i < str.length) {
      var c1 = str.charCodeAt(i++);
      var c2 = i < str.length ? str.charCodeAt(i++) : NaN;
      var c3 = i < str.length ? str.charCodeAt(i++) : NaN;
      out += B64_CHARS.charAt(c1 >> 2);
      out += B64_CHARS.charAt(((c1 & 3) << 4) | (isNaN(c2) ? 0 : (c2 >> 4)));
      out += isNaN(c2) ? '=' : B64_CHARS.charAt(((c2 & 15) << 2) | (isNaN(c3) ? 0 : (c3 >> 6)));
      out += isNaN(c3) ? '=' : B64_CHARS.charAt(c3 & 63);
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
    var hasHi = /\bhindi\b|\bhin\b/.test(s);
    var hasEn = /\benglish\b|\beng\b/.test(s);
    var hasTa = /\btamil\b/.test(s);
    var hasTe = /\btelugu\b/.test(s);
    var isMulti = /\bmulti\b|\bdual\b/.test(s);
    var parts = [];
    if (hasHi) parts.push('HIN');
    if (hasEn) parts.push('ENG');
    if (hasTa) parts.push('TAM');
    if (hasTe) parts.push('TEL');
    if (parts.length > 1 || isMulti) return parts.length ? parts.join('+') : 'MULTI';
    return parts[0] || '';
  }

  function detectSize(text) {
    var m = String(text || '').match(/(\d+(?:\.\d+)?\s*(?:GB|MB))/i);
    return m ? m[1].toUpperCase() : '';
  }

  async function resolveBaseUrl() {
    if (cachedBaseUrl && Date.now() - cachedBaseAt < 3600000) return cachedBaseUrl;
    try {
      var res = await fetchWithTimeout(URLS_ENDPOINT, { headers: { 'User-Agent': DEFAULT_UA } }, 5000);
      if (res && res.ok) {
        var json = await res.json();
        var u = json && json['4khdhub'] && json['4khdhub'].url;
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

  function extractAbsUrl(ref, base) {
    if (!ref) return '';
    if (/^https?:\/\//i.test(ref)) return ref;
    if (ref.indexOf('//') === 0) return 'https:' + ref;
    var origin = (String(base).match(/^(https?:\/\/[^/?#]+)/i) || ['', DEFAULT_BASE_URL])[1];
    return ref.charAt(0) === '/' ? origin + ref : origin + '/' + ref;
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

  function rot13(str) {
    return String(str || '').replace(/[a-zA-Z]/g, function (c) {
      var code = c.charCodeAt(0);
      var base = c <= 'Z' ? 65 : 97;
      return String.fromCharCode(((code - base + 13) % 26) + base);
    });
  }

  function decode4khdPayload(enc) {
    try {
      var d = safeAtob(enc);
      d = safeAtob(d);
      d = rot13(d);
      d = safeAtob(d);
      return JSON.parse(d);
    } catch (e) { return null; }
  }

  async function extractHubcloud(link, metaLabel) {
    var headers = {
      'User-Agent': DEFAULT_UA,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
    };
    var initialHtml = '';
    var resolvedLink = link;
    var candidates = [link];
    try {
      var hostMatch = link.match(/^(https?:\/\/)([^/?#]+)(\/.*)?$/i);
      if (hostMatch && /hubcloud/i.test(hostMatch[2])) {
        for (var h = 0; h < HUBCLOUD_HOSTS.length; h++) {
          if (HUBCLOUD_HOSTS[h] !== hostMatch[2].toLowerCase()) {
            candidates.push(hostMatch[1] + HUBCLOUD_HOSTS[h] + (hostMatch[3] || ''));
          }
        }
      }
    } catch (e) {}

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
      var txt = decodeHtml(m[2]);
      if (!/^https?:\/\//i.test(href)) continue;
      if (seen[href]) continue;

      var server = '';
      var prio = 0;
      if (href.indexOf('cloudflarestorage.com') >= 0) {
        server = 'CF Storage'; prio = 100;
      } else if (href.indexOf('.workers.dev') >= 0 || (href.indexOf('.dev/') >= 0 && href.indexOf('/?id=') < 0)) {
        server = 'CF Worker'; prio = 90;
      } else if (href.indexOf('pixeld') >= 0) {
        var pxlM = (initialHtml + '\n' + vcloudHtml).match(/var\s+pxl\s*=\s*['"]([^'"]+)['"]/i);
        if (href.indexOf('/api/file/') < 0) {
          var srcPxl = pxlM ? pxlM[1] : href;
          var tok = srcPxl.split('/').pop().split('?')[0];
          var pBase = srcPxl.split('/').slice(0, -2).join('/');
          href = pBase + '/api/file/' + tok + '?download';
        }
        server = 'Pixeldrain'; prio = 80;
      } else if (href.indexOf('fastdl') >= 0 || href.indexOf('fsl.') >= 0) {
        server = 'FastDl'; prio = 70;
      } else if (href.indexOf('hubcdn') >= 0 && href.indexOf('/?id=') < 0) {
        server = 'HubCdn'; prio = 60;
      } else if (/\.(?:mkv|mp4)(?:\?|$)/i.test(href) && href.indexOf('hubcloud') < 0) {
        server = 'Direct'; prio = 50;
      } else {
        continue;
      }
      if (seen[href]) continue;
      seen[href] = true;

      var labelParts = [quality];
      if (audio) labelParts.push(audio);
      if (size) labelParts.push(size);
      out.push({
        name: '4KHDHub · ' + server + (audio ? ' [' + audio + ']' : ''),
        title: (metaLabel || '4KHDHub') + ' • ' + server + ' (' + labelParts.join(' • ') + ')',
        url: href,
        quality: quality,
        type: /\.mp4(?:\?|$)/i.test(href) ? 'mp4' : 'mkv',
        size: size || undefined,
        _score: prio + qualityRank(quality) * 1000 + (audio.indexOf('HIN') >= 0 ? 500 : 0)
      });
    }
    return out;
  }

  async function unwrap4khdLink(link, headers) {
    if (!link) return '';
    if (link.indexOf('hubcloud') >= 0 || link.indexOf('/drive/') >= 0) return link;
    try {
      var res = await fetchWithTimeout(link, { headers: headers }, 9000);
      if (!res || !res.ok) return link;
      var html = await res.text();
      if (link.indexOf('hubdrive') >= 0) {
        var hd = html.match(/href=["'](https?:\/\/[^"']*hubcloud[^"']*)["']/i);
        return hd ? hd[1] : link;
      }
      var encPart = (html.split("s('o','")[1] || '').split("',180")[0];
      if (encPart) {
        var decodedObj = decode4khdPayload(encPart);
        var next = decodedObj && decodedObj.o ? safeAtob(decodedObj.o) : '';
        if (next) link = next;
      }
      if (link.indexOf('hubcloud') >= 0 || link.indexOf('/drive/') >= 0) return link;
      var r2 = await fetchWithTimeout(link, { headers: headers }, 9000);
      if (r2 && r2.ok) {
        var h2 = await r2.text();
        var hcM = h2.match(/href=["'](https?:\/\/hubcloud\.[^/"']+\/drive\/[^"']+)["']/i);
        if (hcM) return hcM[1];
        var metaM = h2.match(/<meta[^>]+http-equiv=["']refresh["'][^>]+content=["'][^"']*url=([^"']+)["']/i);
        if (metaM) return metaM[1];
      }
    } catch (e) {}
    return link;
  }

  async function getStreams(tmdbId, mediaType, season, episode, extraArgs) {
    try {
      var type = (mediaType === 'tv' || mediaType === 'series' || mediaType === 'anime') ? 'tv' : 'movie';
      var meta = await resolveMetadata(tmdbId, type === 'tv' ? 'tv' : 'movie', extraArgs);
      if (!meta.title) return [];

      var baseUrl = await resolveBaseUrl();
      var hdrs = { 'User-Agent': DEFAULT_UA, 'Referer': baseUrl + '/' };
      var searchUrl = baseUrl + '/?s=' + encodeURIComponent(meta.title);
      var sRes = await fetchWithTimeout(searchUrl, { headers: hdrs }, 10000);
      if (!sRes || !sRes.ok) return [];
      var sHtml = await sRes.text();

      var cards = [];
      var cardRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*class=["'][^"']*movie-card[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi;
      var altCardRe = /<a\b[^>]*class=["'][^"']*movie-card[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
      var cm;
      var scan = function (re) {
        while ((cm = re.exec(sHtml)) !== null) {
          var tM = cm[2].match(/class=["'][^"']*movie-card-title[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/i);
          var cTitle = tM ? decodeHtml(tM[1]) : decodeHtml(cm[2]);
          if (!cTitle) continue;
          cards.push({ title: cTitle, url: extractAbsUrl(cm[1].replace(/&amp;/g, '&'), baseUrl), score: scoreMatch(cTitle, meta.title, meta.year) });
        }
      };
      scan(cardRe);
      if (!cards.length) scan(altCardRe);
      if (!cards.length) {
        var gridM = sHtml.match(/class=["'][^"']*card-grid[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*<\/div>/i) || [sHtml, sHtml];
        var aRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
        while ((cm = aRe.exec(gridM[1] || sHtml)) !== null) {
          if (cm[2].indexOf('movie-card-title') < 0) continue;
          var tM2 = cm[2].match(/class=["'][^"']*movie-card-title[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/i);
          var cTitle2 = tM2 ? decodeHtml(tM2[1]) : '';
          if (cTitle2) cards.push({ title: cTitle2, url: extractAbsUrl(cm[1].replace(/&amp;/g, '&'), baseUrl), score: scoreMatch(cTitle2, meta.title, meta.year) });
        }
      }
      if (!cards.length) return [];
      cards.sort(function (a, b) { return b.score - a.score; });
      if (cards[0].score < 35) return [];

      var pRes = await fetchWithTimeout(cards[0].url, { headers: hdrs }, 10000);
      if (!pRes || !pRes.ok) return [];
      var pHtml = await pRes.text();

      var bodyIdx = pHtml.toLowerCase().indexOf('<body');
      var bodyHtml = bodyIdx >= 0 ? pHtml.slice(bodyIdx) : pHtml;
      var candidates = [];
      if (type === 'movie') {
        var dlParts = bodyHtml.split(/download-item["'\s]/i).slice(1);
        for (var i = 0; i < dlParts.length; i++) {
          var block = dlParts[i].slice(0, 6000);
          var labelM = block.match(/flex-1\s+text-left\s+font-semibold[^>]*>([\s\S]*?)<\/div>/i) || block.match(/font-semibold[^>]*>([\s\S]*?)<\/(?:div|span|p)>/i);
          var label = labelM ? decodeHtml(labelM[1]) : '';
          var hcM = block.match(/<a\b[^>]*href=["']([^"']+)["'][^>]*>[\s\S]{0,1200}?Download\s+HubCloud/i);
          if (hcM && hcM[1]) {
            candidates.push({ label: label || meta.title, link: hcM[1].replace(/&amp;/g, '&') });
          }
        }
      } else {
        var targetS = parseInt(season, 10) || 1;
        var targetE = parseInt(episode, 10) || 1;
        var sPad = targetS < 10 ? '0' + targetS : '' + targetS;
        var ePad = targetE < 10 ? '0' + targetE : '' + targetE;
        var epRe = new RegExp('(?:S0*' + targetS + '[\\s._-]*E0*' + targetE + '\\b|Episode[\\s._-]*0*' + targetE + '\\b|E' + ePad + '\\b)', 'i');
        var sBlocks = bodyHtml.split(/episode-download-item["'\s]/i).slice(1);
        for (var j = 0; j < sBlocks.length; j++) {
          var eb = sBlocks[j].slice(0, 5000);
          var infoM = eb.match(/episode-file-info[^>]*>([\s\S]*?)<\/(?:div|span|p)>/i);
          var eInfo = infoM ? decodeHtml(infoM[1]) : '';
          if (!epRe.test(eInfo)) continue;
          if (/S0*(\d+)/i.test(eInfo)) {
            var sm = eInfo.match(/S0*(\d+)/i);
            if (sm && parseInt(sm[1], 10) !== targetS) continue;
          }
          var ehcM = eb.match(/<a\b[^>]*href=["']([^"']+)["'][^>]*>[\s\S]{0,1200}?Download\s+HubCloud/i);
          if (ehcM && ehcM[1]) {
            candidates.push({ label: eInfo || ('S' + sPad + 'E' + ePad), link: ehcM[1].replace(/&amp;/g, '&') });
          }
        }
      }

      if (!candidates.length) return [];
      // Pick up to 4 best candidates (prefer 1080p/4K/720p Hindi)
      candidates.sort(function (a, b) {
        var sa = qualityRank(detectQuality(a.label)) * 10 + (detectAudioTag(a.label).indexOf('HIN') >= 0 ? 5 : 0);
        var sb = qualityRank(detectQuality(b.label)) * 10 + (detectAudioTag(b.label).indexOf('HIN') >= 0 ? 5 : 0);
        return sb - sa;
      });
      var selected = candidates.slice(0, 4);

      var settled = await Promise.all(selected.map(async function (cand) {
        try {
          var unwrapped = await unwrap4khdLink(cand.link, hdrs);
          return await extractHubcloud(unwrapped, cand.label);
        } catch (e) { return []; }
      }));

      var streams = [];
      var seenUrl = {};
      for (var k = 0; k < settled.length; k++) {
        for (var n = 0; n < settled[k].length; n++) {
          var st = settled[k][n];
          if (!seenUrl[st.url]) {
            seenUrl[st.url] = true;
            streams.push(st);
          }
        }
      }
      streams.sort(function (a, b) { return (b._score || 0) - (a._score || 0); });
      for (var z = 0; z < streams.length; z++) delete streams[z]._score;
      return streams;
    } catch (err) {
      return [];
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { getStreams: getStreams };
  }
  if (typeof globalThis !== 'undefined') globalThis.getStreams = getStreams;
  if (typeof window !== 'undefined') window.getStreams = getStreams;
})();
