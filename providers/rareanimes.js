/**
 * RareAnimes Provider Plugin for Nuvio
 *
 * Extracts direct Hindi-Dubbed & Multi-Audio Anime MKV streams from
 * rareanimes.mov via HubCloud (CF Storage R2, CF Worker, Pixeldrain, FastDl)
 * using pure fetch with zero external dependencies.
 */

(function () {
  'use strict';

  var DEFAULT_BASE_URL = 'https://rareanimes.mov';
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
      buf = (buf << 6) | idx; bits += 6;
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

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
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

  function scoreMatch(candidate, targetTitle, season) {
    var c = normalizeTitle(candidate);
    var t = normalizeTitle(targetTitle);
    if (!c || !t) return 0;
    var score = 0;
    if (c.indexOf(t) >= 0) score += 50;
    var words = t.split(' ').filter(function (w) { return w.length > 1; });
    var hits = 0;
    for (var i = 0; i < words.length; i++) if (c.indexOf(words[i]) >= 0) hits++;
    if (words.length) score += Math.round((hits / words.length) * 35);
    if (season) {
      var sm = String(candidate).match(/season\s*0*(\d+)/i);
      if (sm && parseInt(sm[1], 10) === parseInt(season, 10)) score += 30;
    }
    if (/hindi/i.test(candidate)) score += 10;
    return score;
  }

  function extractAbsUrl(ref, base) {
    if (!ref) return '';
    ref = ref.replace(/&amp;/g, '&').trim();
    if (/^https?:\/\//i.test(ref)) return ref;
    if (ref.indexOf('//') === 0) return 'https:' + ref;
    var origin = (String(base).match(/^(https?:\/\/[^/?#]+)/i) || ['', DEFAULT_BASE_URL])[1];
    return ref.charAt(0) === '/' ? origin + ref : origin + '/' + ref;
  }

  function isZipperUrl(url) {
    return /codedew\.com|animetoonhindi\.com|\/zipper|ad_done/i.test(String(url || ''));
  }

  async function resolveBaseUrl() {
    if (cachedBaseUrl && Date.now() - cachedBaseAt < 3600000) return cachedBaseUrl;
    try {
      var r = await fetchWithTimeout(URLS_ENDPOINT, { headers: { 'User-Agent': DEFAULT_UA } }, 5000);
      if (r && r.ok) {
        var j = await r.json();
        var u = j && j.RareAnimes && j.RareAnimes.url;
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

  async function followZipper(startUrl, headers) {
    var current = startUrl;
    for (var hop = 0; hop < 5; hop++) {
      if (!isZipperUrl(current)) return current;
      var r = await fetchWithTimeout(current, { headers: headers }, 10000);
      if (!r || !r.ok) return '';
      var html = await r.text();
      var dh = html.match(/data-href=["']([^"']+)["']/i);
      var meta = html.match(/<meta[^>]+http-equiv=["']?refresh["']?[^>]+content=["'][^"']*?url=([^"'&\s]+)/i);
      var anc = html.match(/<a[^>]+href=["']([^"']*(?:hubcloud|gamerxyt|drive)[^"']*)["']/i);
      var js = html.match(/(?:window\.)?location(?:\.href)?\s*=\s*["']([^"']+)["']/i);
      var next = (dh && dh[1]) || (meta && meta[1]) || (anc && anc[1]) || (js && js[1]) || '';
      if (!next) return '';
      next = extractAbsUrl(next, current);
      if (!isZipperUrl(next)) return next;
      current = next;
      await sleep(900);
    }
    return isZipperUrl(current) ? '' : current;
  }

  async function extractHubcloud(link, label) {
    var headers = { 'User-Agent': DEFAULT_UA, 'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' };
    var initialHtml = '', resolved = link;
    var cands = [link];
    var hm = link.match(/^(https?:\/\/)([^/?#]+)(\/.*)?$/i);
    if (hm && /hubcloud/i.test(hm[2])) {
      for (var h = 0; h < HUBCLOUD_HOSTS.length; h++) {
        if (HUBCLOUD_HOSTS[h] !== hm[2].toLowerCase()) cands.push(hm[1] + HUBCLOUD_HOSTS[h] + (hm[3] || ''));
      }
    }
    for (var i = 0; i < cands.length; i++) {
      try {
        var r = await fetchWithTimeout(cands[i], { headers: headers }, 9000);
        if (r && r.ok) { initialHtml = await r.text(); resolved = r.url || cands[i]; break; }
      } catch (e) {}
    }
    if (!initialHtml) return [];
    var dm = initialHtml.match(/(?:var|let|const)\s+\w+\s*=\s*atob\(atob\(['"]([^'"]+)['"]\)\)/);
    var pm = initialHtml.match(/var\s+url\s*=\s*['"]([^'"]+)['"]/);
    var dl = initialHtml.match(/<a[^>]+href=["']([^"']+)["'][^>]*>[\s\S]{0,200}?fa-file-download/i);
    var vcloudLink = resolved;
    if (dm && dm[1]) vcloudLink = safeAtob(safeAtob(dm[1])) || resolved;
    else if (pm && pm[1]) { var sp = pm[1].split('r='); vcloudLink = extractAbsUrl((sp[1] ? safeAtob(sp[1]) : '') || pm[1], resolved); }
    else if (dl && dl[1]) vcloudLink = extractAbsUrl(dl[1], resolved);

    var vh = initialHtml;
    if (vcloudLink && vcloudLink !== resolved && vcloudLink.indexOf('gofile.io') < 0) {
      try {
        var vr = await fetchWithTimeout(vcloudLink, { headers: Object.assign({}, headers, { Referer: resolved }) }, 9000);
        if (vr && vr.ok) vh = await vr.text();
      } catch (e) {}
    }
    var out = [], seen = {};
    var bre = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, m;
    while ((m = bre.exec(vh)) !== null) {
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
      var q = /1080/.test(label) ? '1080p' : (/720/.test(label) ? '720p' : (/480/.test(label) ? '480p' : 'Auto'));
      out.push({
        name: 'RareAnimes · ' + server + ' [HIN]',
        title: label + ' • ' + server,
        url: href,
        quality: q,
        type: 'mkv',
        _prio: prio
      });
    }
    return out.sort(function (a, b) { return b._prio - a._prio; }).map(function (x) { delete x._prio; return x; });
  }

  async function getStreams(tmdbId, mediaType, season, episode, extraArgs) {
    try {
      var isMovie = mediaType === 'movie';
      var meta = await resolveMetadata(tmdbId, isMovie ? 'movie' : 'tv', extraArgs);
      if (!meta.title) return [];
      var baseUrl = await resolveBaseUrl();
      var hdrs = { 'User-Agent': DEFAULT_UA, 'Referer': 'https://www.google.com' };
      var sUrl = baseUrl + '/?s=' + encodeURIComponent(meta.title);
      var sr = await fetchWithTimeout(sUrl, { headers: hdrs }, 10000);
      if (!sr || !sr.ok) return [];
      var sHtml = await sr.text();

      var cards = [], seen = {};
      var are = /<h2[^>]*class=["'][^"']*entry-title[^"']*["'][^>]*>\s*<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, am;
      while ((am = are.exec(sHtml)) !== null) {
        var u = extractAbsUrl(am[1], baseUrl);
        var t = decodeHtml(am[2]);
        if (!u || !t || seen[u]) continue;
        seen[u] = true;
        cards.push({ title: t, url: u, score: scoreMatch(t, meta.title, isMovie ? null : (season || 1)) });
      }
      if (!cards.length) return [];
      cards.sort(function (a, b) { return b.score - a.score; });
      if (cards[0].score < 35) return [];

      var pr = await fetchWithTimeout(cards[0].url, { headers: Object.assign({}, hdrs, { Referer: baseUrl + '/' }) }, 10000);
      if (!pr || !pr.ok) return [];
      var pHtml = await pr.text();

      var targetLink = '';
      var targetLabel = cards[0].title;
      if (isMovie) {
        var mh = pHtml.match(/<a\b[^>]*href=["']([^"']*(?:\/zipper|hubcloud)[^"']*)["'][^>]*>[\s\S]{0,80}?HubCloud/i);
        if (mh) targetLink = extractAbsUrl(mh[1], baseUrl);
      } else {
        var targetE = parseInt(episode, 10) || 1;
        var epRe = new RegExp('Episode\\s*0*' + targetE + '\\b', 'i');
        var paras = pHtml.split(/<p\b[^>]*>/i);
        var matchedEp = false;
        for (var i = 0; i < paras.length; i++) {
          var pChunk = paras[i].split(/<\/p>/i)[0] || '';
          var pTxt = decodeHtml(pChunk);
          if (epRe.test(pTxt) && !/zipper|hubcloud/i.test(pChunk)) {
            matchedEp = true;
            targetLabel = cards[0].title + ' · Ep ' + targetE;
            continue;
          }
          if (matchedEp) {
            if (/^Episode\s*0*\d+\b/i.test(pTxt) && !epRe.test(pTxt)) break;
            var hc = pChunk.match(/<a\b[^>]*href=["']([^"']*(?:\/zipper|hubcloud)[^"']*)["'][^>]*>[\s\S]{0,80}?HubCloud/i);
            if (hc && hc[1]) {
              targetLink = extractAbsUrl(hc[1], baseUrl);
              if (/hindi/i.test(pTxt)) break;
            }
          }
        }
      }
      if (!targetLink) return [];

      var finalHc = await followZipper(targetLink, hdrs);
      if (!finalHc) return [];
      return await extractHubcloud(finalHc, targetLabel);
    } catch (err) {
      return [];
    }
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { getStreams: getStreams };
  if (typeof globalThis !== 'undefined') globalThis.getStreams = getStreams;
  if (typeof window !== 'undefined') window.getStreams = getStreams;
})();
