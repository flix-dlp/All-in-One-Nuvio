/**
 * Anikoto Provider Plugin for Nuvio
 *
 * Extracts adaptive HLS anime streams (Sub & Dub) with subtitles from
 * anikototv.bz using pure fetch + pure-JS RC4 VRF + AES-256-CBC decryption
 * (zero external dependencies).
 */

(function () {
  'use strict';

  var BASE_URL = 'https://anikototv.bz';
  var TMDB_PROXY_URL = 'https://db.wecollege.net/3';
  var TMDB_DIRECT_URL = 'https://api.themoviedb.org/3';
  var TMDB_API_KEY = '439c478a771f35c05022f9feabcca01c';
  var DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36';

  var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  function b64Dec(str) {
    try { if (typeof atob === 'function') return atob(str); } catch (e) {}
    var s = String(str || '').replace(/[^A-Za-z0-9+/=]/g, '').replace(/=+$/, '');
    var out = '', buf = 0, bits = 0;
    for (var i = 0; i < s.length; i++) {
      var idx = B64.indexOf(s.charAt(i));
      if (idx < 0) continue;
      buf = (buf << 6) | idx; bits += 6;
      if (bits >= 8) { bits -= 8; out += String.fromCharCode((buf >> bits) & 255); }
    }
    return out;
  }
  function b64Enc(str) {
    try { if (typeof btoa === 'function') return btoa(str); } catch (e) {}
    var out = '', i = 0;
    while (i < str.length) {
      var c1 = str.charCodeAt(i++);
      var c2 = i < str.length ? str.charCodeAt(i++) : NaN;
      var c3 = i < str.length ? str.charCodeAt(i++) : NaN;
      out += B64.charAt(c1 >> 2);
      out += B64.charAt(((c1 & 3) << 4) | (isNaN(c2) ? 0 : (c2 >> 4)));
      out += isNaN(c2) ? '=' : B64.charAt(((c2 & 15) << 2) | (isNaN(c3) ? 0 : (c3 >> 6)));
      out += isNaN(c3) ? '=' : B64.charAt(c3 & 63);
    }
    return out;
  }

  function rc4(key, input) {
    var s = [], i, a = 0, t;
    for (i = 0; i < 256; i++) s[i] = i;
    for (i = 0; i < 256; i++) {
      a = (s[i] + a + key.charCodeAt(i % key.length)) % 256;
      t = s[i]; s[i] = s[a]; s[a] = t;
    }
    var out = '', n2 = 0, a2 = 0;
    for (var r = 0; r < input.length; r++) {
      n2 = (n2 + 1) % 256; a2 = (s[n2] + a2) % 256;
      t = s[n2]; s[n2] = s[a2]; s[a2] = t;
      out += String.fromCharCode(input.charCodeAt(r) ^ s[(s[n2] + s[a2]) % 256]);
    }
    return out;
  }
  function encodeVrf(animeId) { return b64Enc(rc4('simple-hash', String(animeId))); }

  var AES_SBOX = [
    0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,
    0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,
    0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,
    0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,
    0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,
    0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,
    0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,
    0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,
    0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,
    0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,
    0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,
    0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,
    0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,
    0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,
    0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,
    0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16
  ];
  var AES_INV = new Uint8Array(256);
  for (var ii = 0; ii < 256; ii++) AES_INV[AES_SBOX[ii]] = ii;
  var RCON = [0,1,2,4,8,16,32,64,128,27,54];
  function aesMul(a, b) {
    var p = 0;
    for (var i = 0; i < 8; i++) { if (b & 1) p ^= a; var hi = a & 0x80; a = (a << 1) & 0xff; if (hi) a ^= 0x1b; b >>= 1; }
    return p;
  }
  function aesExpand(kb) {
    var w = new Uint32Array(60);
    for (var i = 0; i < 8; i++) w[i] = (kb[4*i]<<24)|(kb[4*i+1]<<16)|(kb[4*i+2]<<8)|kb[4*i+3];
    for (var j = 8; j < 60; j++) {
      var t = w[j - 1];
      if (j % 8 === 0) {
        t = (t << 8) | (t >>> 24);
        t = (AES_SBOX[(t>>>24)&255]<<24)|(AES_SBOX[(t>>>16)&255]<<16)|(AES_SBOX[(t>>>8)&255]<<8)|AES_SBOX[t&255];
        t ^= RCON[j / 8] << 24;
      } else if (j % 8 === 4) {
        t = (AES_SBOX[(t>>>24)&255]<<24)|(AES_SBOX[(t>>>16)&255]<<16)|(AES_SBOX[(t>>>8)&255]<<8)|AES_SBOX[t&255];
      }
      w[j] = w[j - 8] ^ t;
    }
    return w;
  }
  function invShiftSub(s) {
    var t1=s[13]; s[13]=s[9]; s[9]=s[5]; s[5]=s[1]; s[1]=t1;
    var t2=s[2]; s[2]=s[10]; s[10]=t2;
    var t6=s[6]; s[6]=s[14]; s[14]=t6;
    var t3=s[3]; s[3]=s[7]; s[7]=s[11]; s[11]=s[15]; s[15]=t3;
    for (var i = 0; i < 16; i++) s[i] = AES_INV[s[i]];
  }
  function invMix(s) {
    for (var c = 0; c < 4; c++) {
      var i=c*4, a=s[i], b=s[i+1], d=s[i+2], e=s[i+3];
      s[i]=aesMul(14,a)^aesMul(11,b)^aesMul(13,d)^aesMul(9,e);
      s[i+1]=aesMul(9,a)^aesMul(14,b)^aesMul(11,d)^aesMul(13,e);
      s[i+2]=aesMul(13,a)^aesMul(9,b)^aesMul(14,d)^aesMul(11,e);
      s[i+3]=aesMul(11,a)^aesMul(13,b)^aesMul(9,d)^aesMul(14,e);
    }
  }
  function decryptMegaPlay(encStr) {
    try {
      var ks = 'i?LMTAx0Q6,:}50U', is = "W0;27ToaUpl_P%'c";
      var kb = new Uint8Array(32), ib = new Uint8Array(16);
      for (var i = 0; i < Math.min(32, ks.length); i++) kb[i] = ks.charCodeAt(i);
      for (var j = 0; j < Math.min(16, is.length); j++) ib[j] = is.charCodeAt(j);
      var b64 = String(encStr).replace(/-/g, '+').replace(/_/g, '/');
      if (b64.length % 4) b64 += '===='.slice(b64.length % 4);
      var bin = b64Dec(b64);
      var cb = new Uint8Array(bin.length);
      for (var q = 0; q < bin.length; q++) cb[q] = bin.charCodeAt(q);
      var w = aesExpand(kb);
      var out = new Uint8Array(cb.length), prev = ib;
      for (var off = 0; off < cb.length; off += 16) {
        var blk = cb.subarray(off, off + 16), st = new Uint8Array(blk);
        for (var c=0;c<4;c++) { var rk=w[56+c]; st[4*c]^=(rk>>>24)&255; st[4*c+1]^=(rk>>>16)&255; st[4*c+2]^=(rk>>>8)&255; st[4*c+3]^=rk&255; }
        for (var r=13;r>=1;r--) {
          invShiftSub(st);
          for (var c2=0;c2<4;c2++) { var rk2=w[r*4+c2]; st[4*c2]^=(rk2>>>24)&255; st[4*c2+1]^=(rk2>>>16)&255; st[4*c2+2]^=(rk2>>>8)&255; st[4*c2+3]^=rk2&255; }
          invMix(st);
        }
        invShiftSub(st);
        for (var c3=0;c3<4;c3++) { var rk3=w[c3]; st[4*c3]^=(rk3>>>24)&255; st[4*c3+1]^=(rk3>>>16)&255; st[4*c3+2]^=(rk3>>>8)&255; st[4*c3+3]^=rk3&255; }
        for (var k=0;k<16;k++) out[off+k] = st[k] ^ prev[k];
        prev = blk;
      }
      var pad = out[out.length - 1];
      var end = (pad > 0 && pad <= 16) ? out.length - pad : out.length;
      var s = '';
      for (var z = 0; z < end; z++) s += String.fromCharCode(out[z]);
      return decodeURIComponent(escape(s));
    } catch (e) { return ''; }
  }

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
    for (var i = 0; i < 2; i++) {
      var u = i === 0 ? (TMDB_PROXY_URL + '/' + tt + '/' + cleanId + '?language=en-US') : (TMDB_DIRECT_URL + '/' + tt + '/' + cleanId + '?api_key=' + TMDB_API_KEY + '&language=en-US');
      try {
        var r = await fetchWithTimeout(u, { headers: { 'User-Agent': DEFAULT_UA, 'Accept': 'application/json' } }, 6500);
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
      var hdrs = { 'User-Agent': DEFAULT_UA, 'Accept': '*/*', 'Referer': BASE_URL + '/' };

      var sr = await fetchWithTimeout(BASE_URL + '/filter?keyword=' + encodeURIComponent(meta.title) + '&page=1', { headers: hdrs }, 9000);
      if (!sr || !sr.ok) return [];
      var sHtml = await sr.text();

      var cards = [], seen = {};
      var re = /<a\b[^>]*href=["']([^"']*\/watch\/[^"']+)["'][^>]*>([\s\S]{0,600}?)<\/a>/gi, m;
      while ((m = re.exec(sHtml)) !== null) {
        var href = m[1].replace(/^https?:\/\/(?:www\.)?anikototv\.[a-z]+/i, BASE_URL).replace(/\/ep-\d+.*$/, '');
        if (href.charAt(0) === '/') href = BASE_URL + href;
        var inner = m[2];
        var altM = inner.match(/alt=["']([^"']+)["']/i);
        var title = altM ? decodeHtml(altM[1]) : decodeHtml(inner);
        if (!title || seen[href]) continue;
        seen[href] = true;
        cards.push({ title: title, url: href, score: scoreMatch(title, meta.title, isMovie ? null : season) });
      }
      if (!cards.length) return [];
      cards.sort(function (a, b) { return b.score - a.score; });
      if (cards[0].score < 35) return [];

      var slugM = cards[0].url.match(/\/watch\/([^/?#]+)/);
      if (!slugM) return [];
      var slug = slugM[1];
      var targetE = isMovie ? '1' : String(parseInt(episode, 10) || 1);
      var watchUrl = BASE_URL + '/watch/' + slug + '/ep-' + targetE;
      var wr = await fetchWithTimeout(watchUrl, { headers: hdrs }, 9000);
      if (!wr || !wr.ok) return [];
      var wHtml = await wr.text();
      var idM = wHtml.match(/data-id=["'](\d+)["']/);
      if (!idM) return [];

      var vrf = encodeURIComponent(encodeVrf(idM[1]));
      var epRes = await fetchWithTimeout(BASE_URL + '/ajax/episode/list/' + idM[1] + '?vrf=' + vrf + '&style=default', {
        headers: Object.assign({}, hdrs, { 'X-Requested-With': 'XMLHttpRequest', 'Referer': watchUrl })
      }, 9000);
      var epJson = (epRes && epRes.ok) ? await epRes.json() : null;
      if (!epJson || epJson.status !== 200 || !epJson.result) return [];

      var epRe = new RegExp('data-num=["\']' + targetE + '["\'][^>]*data-ids=["\']([^"\']+)["\']|data-ids=["\']([^"\']+)["\'][^>]*data-num=["\']' + targetE + '["\']', 'i');
      var epM = epJson.result.match(epRe) || epJson.result.match(/data-ids=["']([^"']+)["']/i);
      var dataIds = epM ? (epM[1] || epM[2] || '') : '';
      if (!dataIds) return [];

      var srvRes = await fetchWithTimeout(BASE_URL + '/ajax/server/list?servers=' + encodeURIComponent(dataIds), {
        headers: Object.assign({}, hdrs, { 'X-Requested-With': 'XMLHttpRequest', 'Referer': watchUrl })
      }, 9000);
      var srvJson = (srvRes && srvRes.ok) ? await srvRes.json() : null;
      if (!srvJson || srvJson.status !== 200 || !srvJson.result) return [];

      var tasks = [], seenLid = {};
      var types = srvJson.result.split(/class=["'][^"']*\btype\b[^"']*["']/i).slice(1);
      for (var ti = 0; ti < types.length; ti++) {
        var block = types[ti];
        var dtM = block.match(/data-type=["']([^"']+)["']/i);
        var dataType = dtM ? dtM[1] : 'sub';
        var itemRe = /data-(?:link-)?id=["']([^"']+)["'][^>]*>([\s\S]{0,60}?)<\//gi, im;
        while ((im = itemRe.exec(block)) !== null) {
          var lid = im[1];
          if (!lid || seenLid[lid]) continue;
          seenLid[lid] = true;
          tasks.push({ dataType: dataType.toUpperCase(), name: decodeHtml(im[2]) || 'Server', linkId: lid });
        }
      }

      var streams = [], seenU = {};
      await Promise.all(tasks.slice(0, 6).map(async function (task) {
        try {
          var gr = await fetchWithTimeout(BASE_URL + '/ajax/server?get=' + encodeURIComponent(task.linkId), {
            headers: Object.assign({}, hdrs, { 'X-Requested-With': 'XMLHttpRequest', 'Referer': watchUrl })
          }, 8000);
          var gj = (gr && gr.ok) ? await gr.json() : null;
          var iframeUrl = gj && gj.result && gj.result.url;
          if (!iframeUrl) return;

          if (iframeUrl.indexOf('#') >= 0) {
            var dec = b64Dec(iframeUrl.slice(iframeUrl.indexOf('#') + 1));
            if (dec && /^https?:\/\//i.test(dec) && !seenU[dec]) {
              seenU[dec] = true;
              streams.push({
                name: 'Anikoto · ' + task.name + ' (' + task.dataType + ')',
                title: cards[0].title + ' · Ep ' + targetE + ' [' + task.dataType + ']',
                url: dec, quality: 'Auto', type: 'hls',
                headers: { 'Referer': 'https://vibeplayer.site/', 'Origin': 'https://vibeplayer.site', 'User-Agent': DEFAULT_UA }
              });
              return;
            }
          }

          var host = (iframeUrl.match(/^https?:\/\/([^/?#]+)/i) || ['', ''])[1];
          if (!host) return;
          var pr = await fetchWithTimeout(iframeUrl, { headers: { 'User-Agent': DEFAULT_UA, 'Referer': 'https://' + host + '/' } }, 8000);
          if (!pr || !pr.ok) return;
          var pHtml = await pr.text();
          var idMatch = pHtml.match(/data-id=["']?([^"'\s>]+)["']?/i) || iframeUrl.match(/\/stream\/[^/]+\/([^/?#]+)/);
          if (!idMatch) return;
          var dataId = idMatch[1];
          var apiH = { 'User-Agent': DEFAULT_UA, 'X-Requested-With': 'XMLHttpRequest', 'Referer': iframeUrl, 'Origin': 'https://' + host };
          var eps = [
            'https://' + host + '/stream/getSources?id=' + encodeURIComponent(dataId) + '&type=' + encodeURIComponent(task.dataType.toLowerCase()),
            'https://' + host + '/stream/getSourcesNew?id=' + encodeURIComponent(dataId) + '&type=' + encodeURIComponent(task.dataType.toLowerCase())
          ];
          for (var ei = 0; ei < eps.length; ei++) {
            try {
              var sr2 = await fetchWithTimeout(eps[ei], { headers: apiH }, 7000);
              if (!sr2 || !sr2.ok) continue;
              var data = await sr2.json();
              var m3u8 = '';
              if (data && typeof data.enc === 'string') {
                var plain = decryptMegaPlay(data.enc);
                try {
                  var pj = JSON.parse(plain);
                  m3u8 = (typeof pj === 'string' ? pj : (pj.file || (pj.sources && (pj.sources.file || (pj.sources[0] && (pj.sources[0].file || pj.sources[0])))))) || '';
                } catch (e) { if (/^https?:\/\//i.test(plain)) m3u8 = plain; }
              } else if (data && data.sources) {
                m3u8 = typeof data.sources === 'string' ? data.sources : (data.sources.file || (data.sources[0] && (data.sources[0].file || data.sources[0])) || '');
              } else if (data && data.file) m3u8 = data.file;
              if (m3u8 && /^https?:\/\//i.test(m3u8) && !seenU[m3u8]) {
                seenU[m3u8] = true;
                var subs = (Array.isArray(data.tracks) ? data.tracks : []).filter(function (t) { return t && t.file && /^https?:\/\//i.test(t.file); }).map(function (t) {
                  return { url: t.file, lang: t.label || 'en', label: t.label || 'Subtitle' };
                });
                streams.push({
                  name: 'Anikoto · ' + task.name + ' (' + task.dataType + ')',
                  title: cards[0].title + ' · Ep ' + targetE + ' [' + task.dataType + ']',
                  url: m3u8, quality: 'Auto', type: 'hls',
                  headers: { 'Referer': 'https://' + host + '/', 'Origin': 'https://' + host, 'User-Agent': DEFAULT_UA },
                  subtitles: subs
                });
                break;
              }
            } catch (e) {}
          }
        } catch (e) {}
      }));
      return streams;
    } catch (err) {
      return [];
    }
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { getStreams: getStreams };
  if (typeof globalThis !== 'undefined') globalThis.getStreams = getStreams;
  if (typeof window !== 'undefined') window.getStreams = getStreams;
})();
