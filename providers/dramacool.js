/**
 * DramaCool (AsianC) Provider Plugin for Nuvio
 *
 * Extracts adaptive HLS streams with subtitles for K-Drama & Asian Dramas
 * from asianc.id using pure fetch + pure-JS AES-256-CBC decryption for
 * VidBasic (zero external dependencies).
 */

(function () {
  'use strict';

  var DEFAULT_BASE_URL = 'https://asianc.id';
  var URLS_ENDPOINT = 'https://raw.githubusercontent.com/Zenda-Cross/vega-providers/refs/heads/main/urls.json';
  var TMDB_PROXY_URL = 'https://db.wecollege.net/3';
  var TMDB_DIRECT_URL = 'https://api.themoviedb.org/3';
  var TMDB_API_KEY = '439c478a771f35c05022f9feabcca01c';
  var DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
  var AES_KEY = '94588293375053432799222445521289';
  var AES_IV = '5259228356829423';
  var cachedBaseUrl = '';
  var cachedBaseAt = 0;

  var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  function b64ToBytes(b64) {
    var clean = String(b64 || '').replace(/[\r\n\s]/g, '').replace(/-/g, '+').replace(/_/g, '/');
    var pad = clean.length % 4;
    if (pad) clean += '===='.slice(pad);
    var out = [];
    for (var i = 0; i < clean.length; i += 4) {
      var b0 = B64.indexOf(clean.charAt(i));
      var b1 = B64.indexOf(clean.charAt(i + 1));
      var b2 = clean.charAt(i + 2) === '=' ? -1 : B64.indexOf(clean.charAt(i + 2));
      var b3 = clean.charAt(i + 3) === '=' ? -1 : B64.indexOf(clean.charAt(i + 3));
      out.push((b0 << 2) | (b1 >> 4));
      if (b2 >= 0) out.push(((b1 & 15) << 4) | (b2 >> 2));
      if (b3 >= 0) out.push(((b2 & 3) << 6) | b3);
    }
    return new Uint8Array(out);
  }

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
  function invMix(s) {
    for (var c = 0; c < 4; c++) {
      var i = c * 4, a = s[i], b = s[i+1], d = s[i+2], e = s[i+3];
      s[i] = aesMul(14,a)^aesMul(11,b)^aesMul(13,d)^aesMul(9,e);
      s[i+1] = aesMul(9,a)^aesMul(14,b)^aesMul(11,d)^aesMul(13,e);
      s[i+2] = aesMul(13,a)^aesMul(9,b)^aesMul(14,d)^aesMul(11,e);
      s[i+3] = aesMul(11,a)^aesMul(13,b)^aesMul(9,d)^aesMul(14,e);
    }
  }
  function invShiftSub(s) {
    var t1 = s[13]; s[13]=s[9]; s[9]=s[5]; s[5]=s[1]; s[1]=t1;
    var t2 = s[2]; s[2]=s[10]; s[10]=t2;
    var t6 = s[6]; s[6]=s[14]; s[14]=t6;
    var t3 = s[3]; s[3]=s[7]; s[7]=s[11]; s[11]=s[15]; s[15]=t3;
    for (var i = 0; i < 16; i++) s[i] = AES_INV[s[i]];
  }
  function decryptVidbasic(b64) {
    try {
      var kb = new Uint8Array(AES_KEY.length);
      for (var i = 0; i < AES_KEY.length; i++) kb[i] = AES_KEY.charCodeAt(i);
      var ib = new Uint8Array(AES_IV.length);
      for (var j = 0; j < AES_IV.length; j++) ib[j] = AES_IV.charCodeAt(j);
      var cb = b64ToBytes(b64);
      if (!cb.length || cb.length % 16) return '';
      var w = aesExpand(kb);
      var out = new Uint8Array(cb.length);
      var prev = ib;
      for (var off = 0; off < cb.length; off += 16) {
        var blk = cb.subarray(off, off + 16);
        var st = new Uint8Array(blk);
        for (var c = 0; c < 4; c++) { var rk = w[56+c]; st[4*c]^=(rk>>>24)&255; st[4*c+1]^=(rk>>>16)&255; st[4*c+2]^=(rk>>>8)&255; st[4*c+3]^=rk&255; }
        for (var r = 13; r >= 1; r--) {
          invShiftSub(st);
          for (var c2 = 0; c2 < 4; c2++) { var rk2 = w[r*4+c2]; st[4*c2]^=(rk2>>>24)&255; st[4*c2+1]^=(rk2>>>16)&255; st[4*c2+2]^=(rk2>>>8)&255; st[4*c2+3]^=rk2&255; }
          invMix(st);
        }
        invShiftSub(st);
        for (var c3 = 0; c3 < 4; c3++) { var rk3 = w[c3]; st[4*c3]^=(rk3>>>24)&255; st[4*c3+1]^=(rk3>>>16)&255; st[4*c3+2]^=(rk3>>>8)&255; st[4*c3+3]^=rk3&255; }
        for (var k = 0; k < 16; k++) out[off + k] = st[k] ^ prev[k];
        prev = blk;
      }
      var pad = out[out.length - 1];
      if (pad < 1 || pad > 16) return '';
      var end = out.length - pad, str = '';
      for (var z = 0; z < end; z++) str += String.fromCharCode(out[z]);
      return decodeURIComponent(escape(str));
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
  function absUrl(path, base) {
    if (!path) return '';
    path = path.replace(/&amp;/g, '&').trim();
    if (/^https?:\/\//i.test(path)) return path;
    if (path.indexOf('//') === 0) return 'https:' + path;
    return base.replace(/\/+$/, '') + (path.charAt(0) === '/' ? '' : '/') + path;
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
    if (cachedBaseUrl && Date.now() - cachedBaseAt < 3600000) return cachedBaseUrl;
    try {
      var r = await fetchWithTimeout(URLS_ENDPOINT, { headers: { 'User-Agent': DEFAULT_UA } }, 5000);
      if (r && r.ok) {
        var j = await r.json();
        var u = (j && j.dramacool && j.dramacool.url) || (j && j.asianc && j.asianc.url);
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
      var hdrs = { 'User-Agent': DEFAULT_UA, 'Referer': baseUrl + '/' };
      var q = (!isMovie && parseInt(season, 10) > 1) ? (meta.title + ' Season ' + parseInt(season, 10)) : meta.title;
      var sr = await fetchWithTimeout(baseUrl + '/search?type=drama&keyword=' + encodeURIComponent(q), { headers: hdrs }, 9000);
      var sHtml = (sr && sr.ok) ? await sr.text() : '';
      var cards = [], seen = {};
      var re = /<li\b[^>]*>[\s\S]{0,600}?<a\b[^>]*href=["']([^"']*drama-detail[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi, m;
      while ((m = re.exec(sHtml)) !== null) {
        var href = absUrl(m[1], baseUrl);
        var t = decodeHtml(m[2]);
        if (!t || seen[href]) continue;
        seen[href] = true;
        cards.push({ title: t, url: href, score: scoreMatch(t, meta.title, isMovie ? null : season) });
      }
      if (!cards.length) return [];
      cards.sort(function (a, b) { return b.score - a.score; });
      if (cards[0].score < 35) return [];

      var dr = await fetchWithTimeout(cards[0].url, { headers: hdrs }, 9000);
      if (!dr || !dr.ok) return [];
      var dHtml = await dr.text();
      var epList = [];
      var epRe = /<a\b[^>]*href=["']([^"']+\.html)["'][^>]*>([\s\S]*?)<\/a>/gi, em;
      var allBlock = (dHtml.split(/class=["'][^"']*all-episode[^"']*["']/i)[1] || dHtml).split(/<\/ul>/i)[0] || '';
      while ((em = epRe.exec(allBlock)) !== null) {
        epList.push({ url: absUrl(em[1], baseUrl), title: decodeHtml(em[2]) });
      }
      if (!epList.length) return [];
      epList.reverse();
      var targetE = isMovie ? 1 : (parseInt(episode, 10) || 1);
      var chosen = epList.find(function (e) {
        var nm = e.title.match(/episode\s*0*(\d+)/i);
        return nm && parseInt(nm[1], 10) === targetE;
      }) || (isMovie ? epList[0] : epList[targetE - 1]);
      if (!chosen) return [];

      var epr = await fetchWithTimeout(chosen.url, { headers: hdrs }, 9000);
      if (!epr || !epr.ok) return [];
      var epHtml = await epr.text();
      var ifrM = epHtml.match(/<iframe\b[^>]*src=["']([^"']+)["']/i);
      if (!ifrM) return [];
      var embedUrl = absUrl(ifrM[1], 'https://vidbasic.top');

      var embRes = await fetchWithTimeout(embedUrl, { headers: { 'User-Agent': DEFAULT_UA, 'Referer': baseUrl + '/', 'Origin': baseUrl } }, 9000);
      if (!embRes || !embRes.ok) return [];
      var embHtml = await embRes.text();
      var pM = embHtml.match(/data-video=["']([^"']*3rdplayer[^"']*)["']/i);
      if (!pM) return [];
      var playerUrl = absUrl(pM[1], 'https://vidbasic.top');

      var pRes = await fetchWithTimeout(playerUrl, { headers: { 'User-Agent': DEFAULT_UA, 'Referer': embedUrl, 'Origin': 'https://vidbasic.top' } }, 9000);
      if (!pRes || !pRes.ok) return [];
      var pHtml = await pRes.text();
      var cM = pHtml.match(/data-name=["']crypto["'][^>]*data-value=["']([^"']+)["']/i) || pHtml.match(/data-value=["']([^"']+)["'][^>]*data-name=["']crypto["']/i);
      if (!cM) return [];
      var streamUrl = decryptVidbasic(cM[1]);
      if (!streamUrl || !/^https?:\/\//i.test(streamUrl)) return [];

      var subtitles = [];
      var subM = playerUrl.match(/[?&]sub=([^&]+)/);
      if (subM) {
        var subUrl = decryptVidbasic(decodeURIComponent(subM[1]));
        if (subUrl && /^https?:\/\//i.test(subUrl)) subtitles.push({ url: subUrl, lang: 'en', label: 'English' });
      }
      return [{
        name: 'DramaCool · VidBasic',
        title: cards[0].title + (isMovie ? '' : (' · Ep ' + targetE)),
        url: streamUrl,
        quality: 'Auto',
        type: streamUrl.indexOf('.m3u8') >= 0 ? 'hls' : 'mp4',
        headers: { 'Referer': 'https://vidbasic.top/', 'Origin': 'https://vidbasic.top', 'User-Agent': DEFAULT_UA },
        subtitles: subtitles
      }];
    } catch (err) {
      return [];
    }
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { getStreams: getStreams };
  if (typeof globalThis !== 'undefined') globalThis.getStreams = getStreams;
  if (typeof window !== 'undefined') window.getStreams = getStreams;
})();
