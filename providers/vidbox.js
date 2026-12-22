/**
 * Vidbox (https://vidbox.ac) Provider Plugin for Nuvio / Universal Streaming Architecture
 *
 * Queries Vidbox's multi-language streaming backend (nxsha.space) using pure JS
 * OpenSSL-compatible AES-256-CBC token encoding/decoding (QuickJS/Hermes/Node safe),
 * unwraps direct MKV/MP4 origins when available for Android DownloadManager compatibility,
 * applies required Referer/Origin headers for protected HLS edge workers, live-probes every
 * master/child playlist and media magic bytes before returning to ExoPlayer, and aggregates
 * multi-language WebVTT/SRT subtitles.
 */

var NXSHA_BASE_URL = 'https://nxsha.space';
var VIDBOX_ORIGIN = 'https://vidbox.ac';
var NXSHA_AES_KEY = '38c8cd65d781936f4b9fe1fd985234fd7335699855051abf76ea3493bcfc0120';

var TMDB_PROXY_URL = 'https://db.wecollege.net/3';
var TMDB_DIRECT_URL = 'https://api.themoviedb.org/3';
var TMDB_API_KEY = '439c478a771f35c05022f9feabcca01c';
var REZESUBS_BASE_URL = 'https://rezesubs.com';
var WYZIE_SUB_KEY = 'wyzie-bdc33980f1590134693cda293930eade';

var DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
var NXSHA_API_HEADERS = {
    'User-Agent': DEFAULT_UA,
    'Accept': 'application/json, text/plain, */*',
    'Origin': NXSHA_BASE_URL,
    'Referer': NXSHA_BASE_URL + '/'
};

var PRIORITY_SCRAPERS = [
    'streamflix',
    'k4khdhub',
    'castle',
    'nitro',
    'hdhub4u',
    'moviesdrive',
    'mahalala',
    'purstream',
    'watchout',
    'bdxs',
    'vixolity',
    'ophim'
];

var SKIPPED_SCRAPERS = {
    'showbox-online': true,
    'awsind': true,
    'k4khdhub-direct': true,
    'hdhub4u-direct': true,
    'filmyfly-direct': true,
    'movone': true
};

var NXSHA_REFERER_HOST_RE = /(?:alessiorizzo0127\.workers\.dev|itsnitrox\.tech|workers\.dev)/i;
var MAX_SUBTITLES_PER_STREAM = 8;

var LANGUAGE_MAP = {
    'en': { name: 'English', tag: 'ENG', code: 'en' },
    'eng': { name: 'English', tag: 'ENG', code: 'en' },
    'english': { name: 'English', tag: 'ENG', code: 'en' },
    'hi': { name: 'Hindi', tag: 'HIN', code: 'hi' },
    'hin': { name: 'Hindi', tag: 'HIN', code: 'hi' },
    'hindi': { name: 'Hindi', tag: 'HIN', code: 'hi' },
    'ta': { name: 'Tamil', tag: 'TAM', code: 'ta' },
    'tam': { name: 'Tamil', tag: 'TAM', code: 'ta' },
    'tamil': { name: 'Tamil', tag: 'TAM', code: 'ta' },
    'te': { name: 'Telugu', tag: 'TEL', code: 'te' },
    'tel': { name: 'Telugu', tag: 'TEL', code: 'te' },
    'telugu': { name: 'Telugu', tag: 'TEL', code: 'te' },
    'ml': { name: 'Malayalam', tag: 'MAL', code: 'ml' },
    'malayalam': { name: 'Malayalam', tag: 'MAL', code: 'ml' },
    'kn': { name: 'Kannada', tag: 'KAN', code: 'kn' },
    'kannada': { name: 'Kannada', tag: 'KAN', code: 'kn' },
    'ja': { name: 'Japanese', tag: 'JPN', code: 'ja' },
    'jpn': { name: 'Japanese', tag: 'JPN', code: 'ja' },
    'japanese': { name: 'Japanese', tag: 'JPN', code: 'ja' },
    'ko': { name: 'Korean', tag: 'KOR', code: 'ko' },
    'korean': { name: 'Korean', tag: 'KOR', code: 'ko' },
    'es': { name: 'Spanish', tag: 'SPA', code: 'es' },
    'spanish': { name: 'Spanish', tag: 'SPA', code: 'es' },
    'fr': { name: 'French', tag: 'FRA', code: 'fr' },
    'french': { name: 'French', tag: 'FRA', code: 'fr' },
    'de': { name: 'German', tag: 'GER', code: 'de' },
    'german': { name: 'German', tag: 'GER', code: 'de' },
    'vi': { name: 'Vietnamese', tag: 'VIE', code: 'vi' },
    'vietsub': { name: 'Vietnamese', tag: 'VIE', code: 'vi' },
    'multi': { name: 'Multi Audio', tag: 'MULTI', code: 'multi' }
};

/* =========================================================================
   PURE-JS CRYPTO (UTF-8, Base64, MD5 EVP_BytesToKey, AES-256-CBC PKCS#7)
   ========================================================================= */

function utf8ToBytes(str) {
    var out = [];
    for (var i = 0; i < str.length; i++) {
        var code = str.charCodeAt(i);
        if (code < 0x80) {
            out.push(code);
        } else if (code < 0x800) {
            out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
        } else if (code < 0xd800 || code >= 0xe000) {
            out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
        } else {
            i++;
            var cp = 0x10000 + (((code & 0x3ff) << 10) | (str.charCodeAt(i) & 0x3ff));
            out.push(
                0xf0 | (cp >> 18),
                0x80 | ((cp >> 12) & 0x3f),
                0x80 | ((cp >> 6) & 0x3f),
                0x80 | (cp & 0x3f)
            );
        }
    }
    return out;
}

function bytesToUtf8(bytes) {
    var out = '';
    for (var i = 0; i < bytes.length;) {
        var b0 = bytes[i++];
        if (b0 < 0x80) {
            out += String.fromCharCode(b0);
        } else if ((b0 & 0xe0) === 0xc0) {
            out += String.fromCharCode(((b0 & 0x1f) << 6) | (bytes[i++] & 0x3f));
        } else if ((b0 & 0xf0) === 0xe0) {
            var b1 = bytes[i++] & 0x3f;
            var b2 = bytes[i++] & 0x3f;
            out += String.fromCharCode(((b0 & 0x0f) << 12) | (b1 << 6) | b2);
        } else {
            var cp = ((b0 & 0x07) << 18) | ((bytes[i++] & 0x3f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f);
            cp -= 0x10000;
            out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
        }
    }
    return out;
}

var B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function bytesToBase64Url(bytes) {
    var out = '';
    for (var i = 0; i < bytes.length; i += 3) {
        var a = bytes[i];
        var b = i + 1 < bytes.length ? bytes[i + 1] : 0;
        var c = i + 2 < bytes.length ? bytes[i + 2] : 0;
        var triplet = (a << 16) | (b << 8) | c;
        out += B64_CHARS.charAt((triplet >> 18) & 63);
        out += B64_CHARS.charAt((triplet >> 12) & 63);
        out += i + 1 < bytes.length ? B64_CHARS.charAt((triplet >> 6) & 63) : '';
        out += i + 2 < bytes.length ? B64_CHARS.charAt(triplet & 63) : '';
    }
    return out.replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlToBytes(b64u) {
    var clean = String(b64u || '').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
    var out = [];
    for (var i = 0; i < clean.length; i += 4) {
        var c0 = B64_CHARS.indexOf(clean.charAt(i));
        var c1 = B64_CHARS.indexOf(clean.charAt(i + 1));
        var c2 = i + 2 < clean.length ? B64_CHARS.indexOf(clean.charAt(i + 2)) : -1;
        var c3 = i + 3 < clean.length ? B64_CHARS.indexOf(clean.charAt(i + 3)) : -1;
        if (c0 < 0 || c1 < 0) break;
        out.push((c0 << 2) | (c1 >> 4));
        if (c2 >= 0) out.push(((c1 & 15) << 4) | (c2 >> 2));
        if (c3 >= 0) out.push(((c2 & 3) << 6) | c3);
    }
    return out;
}

function md5Bytes(inputBytes) {
    var msg = inputBytes.slice();
    var bitLen = inputBytes.length * 8;
    msg.push(0x80);
    while (msg.length % 64 !== 56) msg.push(0);
    for (var li = 0; li < 4; li++) msg.push((bitLen >>> (li * 8)) & 0xff);
    var hiBits = Math.floor(inputBytes.length / 0x20000000);
    for (var hi = 0; hi < 4; hi++) msg.push((hiBits >>> (hi * 8)) & 0xff);

    var K = [
        0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
        0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
        0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
        0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
        0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
        0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
        0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
        0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391
    ];
    var S = [
        7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
        5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
        4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
        6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
    ];

    var a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
    for (var offset = 0; offset < msg.length; offset += 64) {
        var M = new Array(16);
        for (var j = 0; j < 16; j++) {
            var k = offset + j * 4;
            M[j] = msg[k] | (msg[k + 1] << 8) | (msg[k + 2] << 16) | (msg[k + 3] << 24);
        }
        var A = a0, B = b0, C = c0, D = d0;
        for (var i = 0; i < 64; i++) {
            var F, g;
            if (i < 16) { F = (B & C) | ((~B) & D); g = i; }
            else if (i < 32) { F = (D & B) | ((~D) & C); g = (5 * i + 1) % 16; }
            else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
            else { F = C ^ (B | (~D)); g = (7 * i) % 16; }
            var sum = (A + F + K[i] + M[g]) | 0;
            A = D; D = C; C = B;
            B = (B + ((sum << S[i]) | (sum >>> (32 - S[i])))) | 0;
        }
        a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
    }
    var digest = [];
    [a0, b0, c0, d0].forEach(function(w) {
        digest.push(w & 0xff, (w >>> 8) & 0xff, (w >>> 16) & 0xff, (w >>> 24) & 0xff);
    });
    return digest;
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
var AES_INV_SBOX = new Array(256);
for (var si = 0; si < 256; si++) AES_INV_SBOX[AES_SBOX[si]] = si;
var AES_RCON = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];

function gmul(a, b) {
    var p = 0;
    for (var i = 0; i < 8; i++) {
        if (b & 1) p ^= a;
        var hi = a & 0x80;
        a = (a << 1) & 0xff;
        if (hi) a ^= 0x1b;
        b >>>= 1;
    }
    return p;
}

function aes256KeyExpand(keyBytes) {
    var w = keyBytes.slice();
    var i = 8; // 8 4-byte words initially (256-bit)
    while (w.length < 240) {
        var t0 = w[w.length - 4], t1 = w[w.length - 3], t2 = w[w.length - 2], t3 = w[w.length - 1];
        if (i % 8 === 0) {
            var tmp = t0;
            t0 = AES_SBOX[t1] ^ AES_RCON[(i / 8) - 1];
            t1 = AES_SBOX[t2];
            t2 = AES_SBOX[t3];
            t3 = AES_SBOX[tmp];
        } else if (i % 8 === 4) {
            t0 = AES_SBOX[t0]; t1 = AES_SBOX[t1]; t2 = AES_SBOX[t2]; t3 = AES_SBOX[t3];
        }
        var base = w.length - 32;
        w.push(w[base] ^ t0, w[base + 1] ^ t1, w[base + 2] ^ t2, w[base + 3] ^ t3);
        i++;
    }
    return w;
}

function aesAddRoundKey(s, w, round) {
    var off = round * 16;
    for (var i = 0; i < 16; i++) s[i] ^= w[off + i];
}

function aesEncryptBlock(block, w) {
    var s = block.slice();
    aesAddRoundKey(s, w, 0);
    for (var r = 1; r <= 14; r++) {
        for (var i = 0; i < 16; i++) s[i] = AES_SBOX[s[i]];
        var t = s[1]; s[1] = s[5]; s[5] = s[9]; s[9] = s[13]; s[13] = t;
        t = s[2]; s[2] = s[10]; s[10] = t; t = s[6]; s[6] = s[14]; s[14] = t;
        t = s[15]; s[15] = s[11]; s[11] = s[7]; s[7] = s[3]; s[3] = t;
        if (r < 14) {
            for (var c = 0; c < 16; c += 4) {
                var s0 = s[c], s1 = s[c + 1], s2 = s[c + 2], s3 = s[c + 3];
                s[c] = gmul(s0, 2) ^ gmul(s1, 3) ^ s2 ^ s3;
                s[c + 1] = s0 ^ gmul(s1, 2) ^ gmul(s2, 3) ^ s3;
                s[c + 2] = s0 ^ s1 ^ gmul(s2, 2) ^ gmul(s3, 3);
                s[c + 3] = gmul(s0, 3) ^ s1 ^ s2 ^ gmul(s3, 2);
            }
        }
        aesAddRoundKey(s, w, r);
    }
    return s;
}

function aesDecryptBlock(block, w) {
    var s = block.slice();
    aesAddRoundKey(s, w, 14);
    for (var r = 13; r >= 0; r--) {
        var t = s[13]; s[13] = s[9]; s[9] = s[5]; s[5] = s[1]; s[1] = t;
        t = s[2]; s[2] = s[10]; s[10] = t; t = s[6]; s[6] = s[14]; s[14] = t;
        t = s[3]; s[3] = s[7]; s[7] = s[11]; s[11] = s[15]; s[15] = t;
        for (var i = 0; i < 16; i++) s[i] = AES_INV_SBOX[s[i]];
        aesAddRoundKey(s, w, r);
        if (r > 0) {
            for (var c = 0; c < 16; c += 4) {
                var s0 = s[c], s1 = s[c + 1], s2 = s[c + 2], s3 = s[c + 3];
                s[c] = gmul(s0, 14) ^ gmul(s1, 11) ^ gmul(s2, 13) ^ gmul(s3, 9);
                s[c + 1] = gmul(s0, 9) ^ gmul(s1, 14) ^ gmul(s2, 11) ^ gmul(s3, 13);
                s[c + 2] = gmul(s0, 13) ^ gmul(s1, 9) ^ gmul(s2, 14) ^ gmul(s3, 11);
                s[c + 3] = gmul(s0, 11) ^ gmul(s1, 13) ^ gmul(s2, 9) ^ gmul(s3, 14);
            }
        }
    }
    return s;
}

function evpBytesToKey256(passwordStr, salt8) {
    var pwBytes = utf8ToBytes(passwordStr);
    var d = [];
    var prev = [];
    while (d.length < 48) {
        prev = md5Bytes(prev.concat(pwBytes, salt8));
        d = d.concat(prev);
    }
    return { key: d.slice(0, 32), iv: d.slice(32, 48) };
}

var NXSHA_V8_KEY = [
    0xcc,0x83,0xd7,0xf7,0xd3,0xbd,0xf7,0xf6,0xdc,0x36,0xbf,0xa1,0x94,0xd9,0x38,0x13,
    0xef,0xcc,0x8c,0x61,0x41,0x18,0x96,0xf9,0xdd,0x2b,0xf6,0xc1,0x90,0xe7,0x07,0xd9
];
var NXSHA_V8_AAD = utf8ToBytes('nxsha-route-token:v8');

function rotl32(v, n) { return ((v << n) | (v >>> (32 - n))) >>> 0; }
function u32le(b, off) {
    return (b[off] | (b[off + 1] << 8) | (b[off + 2] << 16) | (b[off + 3] << 24)) >>> 0;
}
function pushU32le(out, off, v) {
    out[off] = v & 0xff;
    out[off + 1] = (v >>> 8) & 0xff;
    out[off + 2] = (v >>> 16) & 0xff;
    out[off + 3] = (v >>> 24) & 0xff;
}
function chachaQuarterRound(s, a, b, c, d) {
    s[a] = (s[a] + s[b]) >>> 0; s[d] = rotl32(s[d] ^ s[a], 16);
    s[c] = (s[c] + s[d]) >>> 0; s[b] = rotl32(s[b] ^ s[c], 12);
    s[a] = (s[a] + s[b]) >>> 0; s[d] = rotl32(s[d] ^ s[a], 8);
    s[c] = (s[c] + s[d]) >>> 0; s[b] = rotl32(s[b] ^ s[c], 7);
}
function chacha20Block(keyWords, counter, nonceWords) {
    var state = [
        0x61707865, 0x3320646e, 0x79622d32, 0x6b206574,
        keyWords[0], keyWords[1], keyWords[2], keyWords[3],
        keyWords[4], keyWords[5], keyWords[6], keyWords[7],
        counter >>> 0, nonceWords[0], nonceWords[1], nonceWords[2]
    ];
    var w = state.slice();
    for (var i = 0; i < 10; i++) {
        chachaQuarterRound(w, 0, 4, 8, 12); chachaQuarterRound(w, 1, 5, 9, 13);
        chachaQuarterRound(w, 2, 6, 10, 14); chachaQuarterRound(w, 3, 7, 11, 15);
        chachaQuarterRound(w, 0, 5, 10, 15); chachaQuarterRound(w, 1, 6, 11, 12);
        chachaQuarterRound(w, 2, 7, 8, 13); chachaQuarterRound(w, 3, 4, 9, 14);
    }
    var out = new Array(64);
    for (var j = 0; j < 16; j++) pushU32le(out, j * 4, (w[j] + state[j]) >>> 0);
    return out;
}
function hchacha20Words(keyBytes, nonce16) {
    var w = [
        0x61707865, 0x3320646e, 0x79622d32, 0x6b206574,
        u32le(keyBytes, 0), u32le(keyBytes, 4), u32le(keyBytes, 8), u32le(keyBytes, 12),
        u32le(keyBytes, 16), u32le(keyBytes, 20), u32le(keyBytes, 24), u32le(keyBytes, 28),
        u32le(nonce16, 0), u32le(nonce16, 4), u32le(nonce16, 8), u32le(nonce16, 12)
    ];
    for (var i = 0; i < 10; i++) {
        chachaQuarterRound(w, 0, 4, 8, 12); chachaQuarterRound(w, 1, 5, 9, 13);
        chachaQuarterRound(w, 2, 6, 10, 14); chachaQuarterRound(w, 3, 7, 11, 15);
        chachaQuarterRound(w, 0, 5, 10, 15); chachaQuarterRound(w, 1, 6, 11, 12);
        chachaQuarterRound(w, 2, 7, 8, 13); chachaQuarterRound(w, 3, 4, 9, 14);
    }
    return [w[0], w[1], w[2], w[3], w[12], w[13], w[14], w[15]];
}
function chacha20Xor(keyWords, counter, nonceWords, data) {
    var out = new Array(data.length);
    for (var off = 0; off < data.length; off += 64) {
        var block = chacha20Block(keyWords, counter++, nonceWords);
        var end = Math.min(64, data.length - off);
        for (var i = 0; i < end; i++) out[off + i] = data[off + i] ^ block[i];
    }
    return out;
}
function bytesToLimbs13(bytes, hibit) {
    var h = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    var acc = 0, bits = 0, idx = 0;
    for (var i = 0; i < bytes.length; i++) {
        acc += bytes[i] * Math.pow(2, bits);
        bits += 8;
        while (bits >= 13 && idx < 10) {
            h[idx++] = acc & 0x1fff;
            acc = Math.floor(acc / 8192);
            bits -= 13;
        }
    }
    if (hibit) acc += Math.pow(2, bits);
    if (idx < 10) h[idx] = acc & 0x1fff;
    return h;
}
function poly1305Tag(otk32, msgBytes) {
    var rBytes = otk32.slice(0, 16);
    rBytes[3] &= 15; rBytes[7] &= 15; rBytes[11] &= 15; rBytes[15] &= 15;
    rBytes[4] &= 252; rBytes[8] &= 252; rBytes[12] &= 252;
    var r = bytesToLimbs13(rBytes, false);
    var r5 = [0, r[1] * 5, r[2] * 5, r[3] * 5, r[4] * 5, r[5] * 5, r[6] * 5, r[7] * 5, r[8] * 5, r[9] * 5];
    var h = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (var off = 0; off < msgBytes.length; off += 16) {
        var chunk = msgBytes.slice(off, Math.min(off + 16, msgBytes.length));
        var m = bytesToLimbs13(chunk, true);
        for (var i = 0; i < 10; i++) h[i] += m[i];
        var d = new Array(10);
        for (var k = 0; k < 10; k++) {
            var sum = 0;
            for (var j = 0; j <= k; j++) sum += h[j] * r[k - j];
            for (var j2 = k + 1; j2 < 10; j2++) sum += h[j2] * r5[10 + k - j2];
            d[k] = sum;
        }
        var c = 0;
        for (var p = 0; p < 10; p++) {
            var tot = d[p] + c;
            c = Math.floor(tot / 8192);
            h[p] = tot - c * 8192;
        }
        h[0] += c * 5;
        c = Math.floor(h[0] / 8192);
        h[0] -= c * 8192;
        h[1] += c;
    }
    var fc = 0;
    for (var f = 0; f < 10; f++) {
        var ft = h[f] + fc;
        fc = Math.floor(ft / 8192);
        h[f] = ft - fc * 8192;
    }
    h[0] += fc * 5;
    fc = Math.floor(h[0] / 8192);
    h[0] -= fc * 8192;
    h[1] += fc;

    var g = h.slice();
    g[0] += 5;
    var gc = 0;
    for (var gi = 0; gi < 10; gi++) {
        var gt = g[gi] + gc;
        gc = Math.floor(gt / 8192);
        g[gi] = gt - gc * 8192;
    }
    if (gc > 0) h = g;
    var mac = new Array(16);
    var outAcc = 0, outBits = 0, bIdx = 0;
    for (var hi = 0; hi < 10 && bIdx < 16; hi++) {
        outAcc += h[hi] * Math.pow(2, outBits);
        outBits += 13;
        while (outBits >= 8 && bIdx < 16) {
            mac[bIdx++] = outAcc & 0xff;
            outAcc = Math.floor(outAcc / 256);
            outBits -= 8;
        }
    }
    var addC = 0;
    for (var sIdx = 0; sIdx < 16; sIdx++) {
        var sSum = mac[sIdx] + otk32[16 + sIdx] + addC;
        mac[sIdx] = sSum & 0xff;
        addC = sSum >>> 8;
    }
    return mac;
}
function aeadMacInput(aad, ct) {
    var out = [];
    for (var i = 0; i < aad.length; i++) out.push(aad[i]);
    var rA = aad.length % 16;
    if (rA) for (var pA = 0; pA < 16 - rA; pA++) out.push(0);
    for (var j = 0; j < ct.length; j++) out.push(ct[j]);
    var rC = ct.length % 16;
    if (rC) for (var pC = 0; pC < 16 - rC; pC++) out.push(0);
    function pushU64le(n) {
        var lo = n >>> 0;
        var hi = Math.floor(n / 4294967296) >>> 0;
        for (var x = 0; x < 4; x++) out.push((lo >>> (x * 8)) & 0xff);
        for (var y = 0; y < 4; y++) out.push((hi >>> (y * 8)) & 0xff);
    }
    pushU64le(aad.length);
    pushU64le(ct.length);
    return out;
}
function randomBytes(len) {
    var arr = new Array(len);
    if (typeof crypto !== 'undefined' && crypto && typeof crypto.getRandomValues === 'function') {
        var u8 = new Uint8Array(len);
        crypto.getRandomValues(u8);
        for (var i = 0; i < len; i++) arr[i] = u8[i];
        return arr;
    }
    for (var j = 0; j < len; j++) arr[j] = Math.floor(Math.random() * 256);
    return arr;
}
function xchachaEncryptPure(keyBytes, nonce24, aadBytes, ptBytes) {
    var subWords = hchacha20Words(keyBytes, nonce24.slice(0, 16));
    var n12Words = [0, u32le(nonce24, 16), u32le(nonce24, 20)];
    var otk = chacha20Block(subWords, 0, n12Words).slice(0, 32);
    var ct = chacha20Xor(subWords, 1, n12Words, ptBytes);
    var tag = poly1305Tag(otk, aeadMacInput(aadBytes, ct));
    return nonce24.concat(ct, tag);
}
function xchachaDecryptPure(keyBytes, aadBytes, fullBytes) {
    if (!fullBytes || fullBytes.length < 40) return null;
    var nonce24 = fullBytes.slice(0, 24);
    var ct = fullBytes.slice(24, fullBytes.length - 16);
    var tag = fullBytes.slice(fullBytes.length - 16);
    var subWords = hchacha20Words(keyBytes, nonce24.slice(0, 16));
    var n12Words = [0, u32le(nonce24, 16), u32le(nonce24, 20)];
    var otk = chacha20Block(subWords, 0, n12Words).slice(0, 32);
    var expected = poly1305Tag(otk, aeadMacInput(aadBytes, ct));
    var diff = 0;
    for (var i = 0; i < 16; i++) diff |= tag[i] ^ expected[i];
    if (diff !== 0) return null;
    return chacha20Xor(subWords, 1, n12Words, ct);
}

function encryptNxshaPayload(obj) {
    var enriched = Object.assign({}, obj, {
        _req_ts: Date.now(),
        _req_salt: Math.random().toString(36).substring(2, 12)
    });
    var plain = utf8ToBytes(JSON.stringify(enriched));
    var nonce = randomBytes(24);
    var encrypted = xchachaEncryptPure(NXSHA_V8_KEY, nonce, NXSHA_V8_AAD, plain);
    return 'v8.' + bytesToBase64Url(encrypted);
}

function decryptNxshaPayload(token) {
    if (!token || typeof token !== 'string') return null;
    try {
        var json = null;
        if (token.indexOf('v8.') === 0) {
            var raw = base64UrlToBytes(token.slice(3));
            var plainV8 = xchachaDecryptPure(NXSHA_V8_KEY, NXSHA_V8_AAD, raw);
            if (!plainV8) return null;
            json = JSON.parse(bytesToUtf8(plainV8));
        } else {
            var bytes = base64UrlToBytes(token);
            if (bytes.length < 32) return null;
            var salt = bytes.slice(8, 16);
            var derived = evpBytesToKey256(NXSHA_AES_KEY, salt);
            var rk = aes256KeyExpand(derived.key);
            var prev = derived.iv.slice();
            var plain = [];
            for (var i = 16; i < bytes.length; i += 16) {
                var cipherBlock = bytes.slice(i, i + 16);
                if (cipherBlock.length < 16) break;
                var decBlock = aesDecryptBlock(cipherBlock, rk);
                for (var j = 0; j < 16; j++) plain.push(decBlock[j] ^ prev[j]);
                prev = cipherBlock;
            }
            var pad = plain[plain.length - 1];
            if (pad > 0 && pad <= 16 && pad <= plain.length) {
                plain = plain.slice(0, plain.length - pad);
            }
            json = JSON.parse(bytesToUtf8(plain));
        }
        if (json && typeof json === 'object') {
            delete json._req_ts;
            delete json._req_salt;
        }
        return json;
    } catch (e) {
        return null;
    }
}

/* =========================================================================
   NETWORK, METADATA, SUBTITLES & PLAYABILITY PROBE HELPERS
   ========================================================================= */

function fetchWithTimeout(url, options, timeoutMs) {
    var ms = timeoutMs || 6500;
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var opts = Object.assign({}, options || {});
    if (ctrl && !opts.signal) opts.signal = ctrl.signal;
    var timer;
    var timeoutPromise = new Promise(function(_, reject) {
        timer = setTimeout(function() {
            if (ctrl) { try { ctrl.abort(); } catch (e) {} }
            reject(new Error('Request timeout (' + ms + 'ms)'));
        }, ms);
    });
    return Promise.race([
        fetch(url, opts),
        timeoutPromise
    ]).then(function(res) {
        clearTimeout(timer);
        return res;
    }, function(err) {
        clearTimeout(timer);
        throw err;
    });
}

function readWithTimeout(promise, ms) {
    var limit = ms || 5500;
    var timer;
    var tp = new Promise(function(_, reject) {
        timer = setTimeout(function() {
            reject(new Error('Body read timeout (' + limit + 'ms)'));
        }, limit);
    });
    return Promise.race([Promise.resolve(promise), tp]).then(function(v) {
        clearTimeout(timer);
        return v;
    }, function(err) {
        clearTimeout(timer);
        throw err;
    });
}

function raceSuccess(promises) {
    return new Promise(function(resolve, reject) {
        var remaining = promises.length;
        var settled = false;
        if (!remaining) {
            reject(new Error('No promises'));
            return;
        }
        promises.forEach(function(p) {
            Promise.resolve(p).then(function(val) {
                if (!settled && val) {
                    settled = true;
                    resolve(val);
                } else if (--remaining === 0 && !settled) {
                    reject(new Error('All failed'));
                }
            }, function() {
                if (--remaining === 0 && !settled) {
                    reject(new Error('All failed'));
                }
            });
        });
    });
}

async function mapWithConcurrency(items, limit, worker) {
    if (!Array.isArray(items) || items.length === 0) return [];
    var results = new Array(items.length);
    var cursor = 0;
    async function runner() {
        while (cursor < items.length) {
            var idx = cursor++;
            try {
                results[idx] = await worker(items[idx], idx);
            } catch (e) {
                results[idx] = null;
            }
        }
    }
    var workers = [];
    var count = Math.min(limit, items.length);
    for (var i = 0; i < count; i++) workers.push(runner());
    await Promise.all(workers);
    return results;
}

function sanitizeInputId(rawId) {
    var s = String(rawId || '').trim();
    if (!s) return '';
    s = s.replace(/^(?:tmdb|imdb|series|movie):/i, '');
    s = s.replace(/^(tt\d+|\d+):\d+:\d+$/i, '$1');
    return s;
}

function resolveRelativeUrl(ref, baseUrl) {
    if (!ref) return '';
    if (/^https?:\/\//i.test(ref)) return ref;
    if (ref.indexOf('//') === 0) return 'https:' + ref;
    var originMatch = String(baseUrl || '').match(/^(https?:\/\/[^\/]+)/i);
    var origin = originMatch ? originMatch[1] : '';
    if (ref.charAt(0) === '/') return origin ? (origin + ref) : ref;
    var cleanBase = String(baseUrl || '').split('?')[0].split('#')[0];
    return cleanBase.replace(/\/[^\/]*$/, '/') + ref;
}

function normalizeHeaderMap(hdrObj) {
    var clean = {};
    if (hdrObj && typeof hdrObj === 'object') {
        var keys = Object.keys(hdrObj);
        for (var i = 0; i < keys.length; i++) {
            var k = String(keys[i] || '').trim();
            var v = hdrObj[keys[i]];
            if (!k || v === undefined || v === null) continue;
            var outKey = /^user-agent$/i.test(k) ? 'User-Agent' : (/^referer$/i.test(k) ? 'Referer' : (/^origin$/i.test(k) ? 'Origin' : k));
            clean[outKey] = String(v);
        }
    }
    if (!clean['User-Agent']) clean['User-Agent'] = DEFAULT_UA;
    return clean;
}

function formatBytes(bytes) {
    var n = Number(bytes);
    if (!n || !isFinite(n) || n <= 0) return null;
    if (n >= 1073741824) return (n / 1073741824).toFixed(2) + ' GB';
    return Math.round(n / 1048576) + ' MB';
}

function getLanguageInfo(code) {
    if (!code) return { name: 'English', tag: 'ENG', code: 'en' };
    var lower = String(code).toLowerCase().trim();
    if (LANGUAGE_MAP[lower]) return LANGUAGE_MAP[lower];
    var base = lower.replace(/[_-]+.*$/, '');
    if (LANGUAGE_MAP[base]) return LANGUAGE_MAP[base];
    return {
        name: lower.charAt(0).toUpperCase() + lower.slice(1),
        tag: lower.slice(0, 3).toUpperCase(),
        code: base.slice(0, 2) || 'en'
    };
}

function parseQualityAndLang(rawQuality, origLang, extraUrlHint) {
    var hint = '';
    if (extraUrlHint) {
        try { hint = ' ' + decodeURIComponent(String(extraUrlHint)); } catch (e) { hint = ' ' + String(extraUrlHint); }
    }
    var text = String(rawQuality || '').trim();
    var lower = (text + hint).toLowerCase();

    var quality = 'Auto';
    if (/\b(?:4k|2160p)\b/i.test(lower)) quality = '4K';
    else if (/\b1440p\b/i.test(lower)) quality = '1440p';
    else if (/\b1080p\b/i.test(lower)) quality = '1080p';
    else if (/\b720p\b/i.test(lower)) quality = '720p';
    else if (/\b480p\b/i.test(lower)) quality = '480p';
    else if (/\b360p\b/i.test(lower)) quality = '360p';
    else if (/\bHD\b/i.test(text)) quality = '720p';

    var hasHindi = /\bhindi\b|\bhin\b/i.test(lower);
    var hasEnglish = /\benglish\b|\beng\b/i.test(lower);
    var langInfo;
    if (hasHindi && hasEnglish) langInfo = { name: 'Hindi + English', tag: 'HIN · ENG', code: 'multi' };
    else if (/\bmulti\b|\bdual\b/i.test(lower)) langInfo = LANGUAGE_MAP.multi;
    else if (hasHindi) langInfo = LANGUAGE_MAP.hindi;
    else if (/\btamil\b|\btam\b/i.test(lower)) langInfo = LANGUAGE_MAP.tamil;
    else if (/\btelugu\b|\btel\b/i.test(lower)) langInfo = LANGUAGE_MAP.telugu;
    else if (/\bmalayalam\b/i.test(lower)) langInfo = LANGUAGE_MAP.malayalam;
    else if (/\bkannada\b/i.test(lower)) langInfo = LANGUAGE_MAP.kannada;
    else if (/\bjapanese\b|\bjpn\b/i.test(lower)) langInfo = LANGUAGE_MAP.japanese;
    else if (/\bkorean\b|\bkor\b/i.test(lower)) langInfo = LANGUAGE_MAP.korean;
    else if (/\bvietsub\b|thuy[^\s]*t\s*minh/i.test(lower)) langInfo = LANGUAGE_MAP.vi;
    else if (hasEnglish) langInfo = LANGUAGE_MAP.english;
    else langInfo = getLanguageInfo(origLang || 'en');

    return { quality: quality, langInfo: langInfo };
}

async function fetchTmdbJson(path) {
    var sep = path.indexOf('?') === -1 ? '?' : '&';
    var proxyUrl = TMDB_PROXY_URL + path + sep + 'language=en-US';
    var directUrl = TMDB_DIRECT_URL + path + sep + 'api_key=' + TMDB_API_KEY + '&language=en-US';
    var hdrs = { 'User-Agent': DEFAULT_UA, 'Accept': 'application/json' };
    function fetchOne(u) {
        return fetchWithTimeout(u, { headers: hdrs }, 6500).then(function(r) {
            if (!r || !r.ok) throw new Error('HTTP ' + (r ? r.status : 0));
            return r.json();
        });
    }
    return raceSuccess([fetchOne(proxyUrl), fetchOne(directUrl)]).catch(function() { return null; });
}

async function resolveMetadata(rawId, mediaType, extraArgs) {
    extraArgs = extraArgs || {};
    var strId = sanitizeInputId(rawId);
    var tmdbType = (mediaType === 'movie') ? 'movie' : 'tv';
    var imdbId = extraArgs.imdbId || extraArgs.imdb_id || '';
    var title = extraArgs.title || extraArgs.name || '';
    var year = extraArgs.year ? String(extraArgs.year) : '';
    var origLang = extraArgs.originalLanguage || extraArgs.original_language || '';
    var isAnime = Boolean(extraArgs.isAnime || mediaType === 'anime' || origLang === 'ja');

    if (/^tt\d+$/i.test(strId)) {
        imdbId = strId;
        var findJson = await fetchTmdbJson('/find/' + encodeURIComponent(strId) + '?external_source=imdb_id');
        if (findJson) {
            var hits = tmdbType === 'movie' ? (findJson.movie_results || []) : (findJson.tv_results || []);
            if (!hits.length) hits = (findJson.movie_results || []).concat(findJson.tv_results || []);
            if (hits[0] && hits[0].id) {
                strId = String(hits[0].id);
                if (!title) title = hits[0].title || hits[0].name || '';
                if (!year && (hits[0].release_date || hits[0].first_air_date)) {
                    year = String(hits[0].release_date || hits[0].first_air_date).slice(0, 4);
                }
                if (!origLang && hits[0].original_language) origLang = hits[0].original_language;
            }
        }
    }

    if (/^\d+$/.test(strId) && (!title || !imdbId || !year || !origLang)) {
        var meta = await fetchTmdbJson('/' + tmdbType + '/' + strId + '?append_to_response=external_ids');
        if (meta) {
            if (!title) title = meta.title || meta.name || meta.original_title || meta.original_name || '';
            var rel = meta.release_date || meta.first_air_date || '';
            if (!year && rel) year = rel.slice(0, 4);
            if (!origLang && meta.original_language) origLang = meta.original_language;
            if (origLang === 'ja') isAnime = true;
            if (!imdbId && meta.external_ids && meta.external_ids.imdb_id) imdbId = meta.external_ids.imdb_id;
            if (!imdbId && meta.imdb_id) imdbId = meta.imdb_id;
            if (!isAnime && Array.isArray(meta.genres)) {
                isAnime = meta.genres.some(function(g) {
                    return g && (g.id === 16 || String(g.name || '').toLowerCase() === 'animation');
                });
            }
        }
    }

    return {
        tmdbId: strId,
        imdbId: imdbId,
        title: title || ('TMDB_' + strId),
        year: year,
        origLang: origLang || 'en',
        isAnime: isAnime
    };
}

async function fetchExternalSubtitles(tmdbId, isMovie, season, episode) {
    var out = [];
    var seenUrl = {};
    var seenLang = {};

    function addSub(url, lang, headers) {
        if (!url || !/^https?:\/\//i.test(url) || seenUrl[url]) return;
        var info = getLanguageInfo(lang || 'English');
        var lk = info.name.toLowerCase();
        var count = seenLang[lk] || 0;
        if (count >= 2) return;
        seenUrl[url] = true;
        seenLang[lk] = count + 1;
        var label = count > 0 ? (info.name + ' (' + (count + 1) + ')') : info.name;
        var subObj = {
            url: url,
            language: label,
            name: label,
            lang: info.code,
            type: /\.srt\b/i.test(url) ? 'srt' : 'vtt'
        };
        if (headers) subObj.headers = headers;
        out.push(subObj);
    }

    var rezeUrl = isMovie
        ? (REZESUBS_BASE_URL + '/data/subs/movie/' + encodeURIComponent(tmdbId))
        : (REZESUBS_BASE_URL + '/data/subs/tv/' + encodeURIComponent(tmdbId) + '/' + season + '/' + episode);
    var wyzieUrl = 'https://sub.wyzie.io/search?id=' + encodeURIComponent(tmdbId) +
        (!isMovie ? ('&season=' + season + '&episode=' + episode) : '') +
        '&key=' + WYZIE_SUB_KEY;

    var results = await Promise.allSettled([
        fetchWithTimeout(rezeUrl, { headers: { 'User-Agent': DEFAULT_UA, 'Referer': VIDBOX_ORIGIN + '/' } }, 3800)
            .then(function(r) { return r && r.ok ? r.json() : null; }),
        fetchWithTimeout(wyzieUrl, { headers: { 'User-Agent': DEFAULT_UA } }, 3800)
            .then(function(r) { return r && r.ok ? r.json() : null; })
    ]);

    var rezeJson = results[0].status === 'fulfilled' ? results[0].value : null;
    if (rezeJson && Array.isArray(rezeJson.subtitles)) {
        rezeJson.subtitles.forEach(function(s) {
            if (!s) return;
            var u = s.url || s.file || s.src || '';
            if (u.charAt(0) === '/') u = REZESUBS_BASE_URL + u;
            addSub(u, s.lang || s.language || s.label, { 'User-Agent': DEFAULT_UA, 'Origin': VIDBOX_ORIGIN, 'Referer': VIDBOX_ORIGIN + '/' });
        });
    }

    var wyzieList = results[1].status === 'fulfilled' ? results[1].value : null;
    if (Array.isArray(wyzieList)) {
        wyzieList.forEach(function(s) {
            if (!s || !s.url) return;
            addSub(s.url, s.display || s.language || 'English', null);
        });
    }

    out.sort(function(a, b) {
        var score = function(x) {
            var l = x.language.toLowerCase();
            if (l.indexOf('english') === 0) return 100;
            if (l.indexOf('hindi') === 0) return 90;
            return 20;
        };
        return score(b) - score(a);
    });
    return out.slice(0, MAX_SUBTITLES_PER_STREAM);
}

function buildProbeSpecs(src) {
    var specs = [];
    var rawUrl = String(src.url || '').trim();
    var orgUri = String(src.org_uri || '').trim();
    var declaredType = String(src.type || src.format || '').toLowerCase();
    var qualityHint = String(src.quality || src.label || src.name || '');
    var isVideoFile = declaredType === 'mp4' || declaredType === 'mkv' ||
        /\.(?:mp4|mkv)(?:$|\?)/i.test(rawUrl) || /\.(?:mp4|mkv)(?:$|\?)/i.test(orgUri) ||
        /\.r2\.cloudflarestorage\.com/i.test(rawUrl) ||
        /\b(?:Direct R2|HubCdn|MKV|MP4)\b/i.test(qualityHint) ||
        /\b\d+(?:\.\d+)?\s*(?:GB|MB)\b/i.test(qualityHint);
    var explicitHdrs = (src.headers && typeof src.headers === 'object' && Object.keys(src.headers).length > 0) ? src.headers : null;
    var nxshaHdrs = { 'User-Agent': DEFAULT_UA, 'Referer': NXSHA_BASE_URL + '/', 'Origin': NXSHA_BASE_URL };

    if (isVideoFile && orgUri && orgUri !== rawUrl && /^https?:\/\//i.test(orgUri)) {
        specs.push({ url: orgUri, headers: { 'User-Agent': DEFAULT_UA }, headerlessSafe: true, isVideoFile: true });
    }

    if (explicitHdrs) {
        specs.push({ url: rawUrl, headers: normalizeHeaderMap(explicitHdrs), headerlessSafe: false, isVideoFile: isVideoFile });
    } else if (NXSHA_REFERER_HOST_RE.test(rawUrl)) {
        specs.push({ url: rawUrl, headers: nxshaHdrs, headerlessSafe: false, isVideoFile: isVideoFile });
        specs.push({ url: rawUrl, headers: { 'User-Agent': DEFAULT_UA }, headerlessSafe: true, isVideoFile: isVideoFile });
    } else {
        specs.push({ url: rawUrl, headers: { 'User-Agent': DEFAULT_UA }, headerlessSafe: true, isVideoFile: isVideoFile });
        specs.push({ url: rawUrl, headers: nxshaHdrs, headerlessSafe: false, isVideoFile: isVideoFile });
    }

    return specs;
}

async function probePlayableSpec(spec) {
    if (!spec || !spec.url || !/^https?:\/\//i.test(spec.url)) return null;
    var outHeaders = normalizeHeaderMap(spec.headers);
    var hdrs = Object.assign({ 'Accept-Encoding': 'identity' }, outHeaders);

    try {
        if (spec.isVideoFile) {
            var vRes = await fetchWithTimeout(spec.url, {
                method: 'GET',
                headers: Object.assign({ 'Range': 'bytes=0-127' }, hdrs)
            }, 5200);
            if (!vRes || (!vRes.ok && vRes.status !== 206)) return null;
            var ct = String(vRes.headers && vRes.headers.get ? vRes.headers.get('content-type') : '').toLowerCase();
            if (ct.indexOf('text/html') >= 0 || ct.indexOf('application/json') >= 0 || ct.indexOf('text/plain') >= 0) return null;

            var ext = /\.mkv(?:$|\?)/i.test(spec.url) || ct.indexOf('matroska') >= 0 ? 'mkv' : 'mp4';
            var sizeBytes = null;
            var cr = vRes.headers && vRes.headers.get ? (vRes.headers.get('content-range') || '') : '';
            var totalMatch = cr.match(/\/(\d+)$/);
            if (totalMatch) sizeBytes = Number(totalMatch[1]);
            if (!sizeBytes && vRes.status === 200 && vRes.headers && vRes.headers.get) {
                var cl = Number(vRes.headers.get('content-length') || 0);
                if (cl > 0) sizeBytes = cl;
            }

            if (typeof vRes.arrayBuffer === 'function') {
                var buf = await readWithTimeout(vRes.arrayBuffer(), 4500);
                if (!buf || buf.byteLength < 8) return null;
                var b = new Uint8Array(buf);
                if (b[0] === 0x3c && (b[1] === 0x21 || b[1] === 0x68 || b[1] === 0x48)) return null;
                if (b[0] === 0x7b) return null;
                if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) ext = 'mkv';
                else if (b.length >= 8 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) ext = 'mp4';
            }

            return {
                url: spec.url,
                headers: spec.headerlessSafe ? null : outHeaders,
                type: ext,
                format: ext,
                isDownloadable: true,
                sizeStr: formatBytes(sizeBytes)
            };
        }

        // HLS/DASH playlist verification: fetch manifest + child playlist + first segment magic bytes
        var mRes = await fetchWithTimeout(spec.url, { method: 'GET', headers: hdrs }, 5200);
        if (!mRes || !mRes.ok) return null;
        var mCt = String(mRes.headers && mRes.headers.get ? mRes.headers.get('content-type') : '').toLowerCase();
        var mTxt = await readWithTimeout(mRes.text(), 4500);
        if (!mTxt) return null;
        if (mCt.indexOf('dash+xml') >= 0 || mTxt.indexOf('<MPD') !== -1) {
            return {
                url: spec.url,
                headers: spec.headerlessSafe ? null : outHeaders,
                type: 'mpd',
                format: 'mpd',
                isDownloadable: false,
                sizeStr: null
            };
        }
        if (mTxt.indexOf('#EXTM3U') === -1) return null;

        var lines = mTxt.split(/\r?\n/);
        var firstChild = '';
        var firstSeg = '';
        var hasKey = /#EXT-X-KEY:/i.test(mTxt);
        var plBase = mRes.url || spec.url;

        for (var i = 0; i < lines.length; i++) {
            var line = lines[i].trim();
            if (!line || line.charAt(0) === '#') continue;
            var abs = resolveRelativeUrl(line, plBase);
            var prev = i > 0 ? lines[i - 1].trim() : '';
            if (prev.indexOf('#EXT-X-STREAM-INF') === 0 || /\.m3u8(?:$|\?)/i.test(abs)) {
                firstChild = abs;
            } else {
                firstSeg = abs;
            }
            break;
        }

        if (firstChild) {
            var cRes = await fetchWithTimeout(firstChild, { method: 'GET', headers: hdrs }, 4800);
            if (!cRes || !cRes.ok) return null;
            var cTxt = await readWithTimeout(cRes.text(), 4500);
            if (!cTxt || cTxt.indexOf('#EXTM3U') === -1) return null;
            if (/#EXT-X-KEY:/i.test(cTxt)) hasKey = true;
            var cBase = cRes.url || firstChild;
            var cLines = cTxt.split(/\r?\n/);
            for (var j = 0; j < cLines.length; j++) {
                var cl = cLines[j].trim();
                if (!cl || cl.charAt(0) === '#') continue;
                firstSeg = resolveRelativeUrl(cl, cBase);
                break;
            }
        }

        if (firstSeg && typeof ArrayBuffer !== 'undefined') {
            var sRes = await fetchWithTimeout(firstSeg, {
                method: 'GET',
                headers: Object.assign({ 'Range': 'bytes=0-127' }, hdrs)
            }, 4800);
            if (!sRes || (!sRes.ok && sRes.status !== 206)) return null;
            var sab = await readWithTimeout(sRes.arrayBuffer(), 4500);
            if (!sab || sab.byteLength < 8) return null;
            var sb = new Uint8Array(sab);
            if (sb[0] === 0x89 && sb[1] === 0x50 && sb[2] === 0x4e && sb[3] === 0x47) return null; // fake PNG
            if (sb[0] === 0x3c && (sb[1] === 0x21 || sb[1] === 0x68 || sb[1] === 0x48)) return null; // HTML
            if (!hasKey && sb[0] === 0x7b) return null; // JSON error
        }

        return {
            url: spec.url,
            headers: spec.headerlessSafe ? null : outHeaders,
            type: 'm3u8',
            format: 'hls',
            isDownloadable: false,
            sizeStr: null
        };
    } catch (e) {
        return null;
    }
}

async function validateSource(entry, deadline) {
    var specs = buildProbeSpecs(entry.src);
    for (var i = 0; i < specs.length; i++) {
        if (deadline && i > 0 && Date.now() >= deadline) break;
        var validated = await probePlayableSpec(specs[i]);
        if (validated) {
            return { scraper: entry.scraper, src: entry.src, target: validated };
        }
    }
    return null;
}

async function fetchScraperList(meta, isMovie, season, episode) {
    var token = encryptNxshaPayload({
        tmdbId: meta.tmdbId,
        imdb_id: meta.imdbId || '',
        type: isMovie ? 'movie' : 'tv',
        season: isMovie ? undefined : season,
        episode: isMovie ? undefined : episode
    });
    try {
        var res = await fetchWithTimeout(NXSHA_BASE_URL + '/api/servers?q=' + encodeURIComponent(token), {
            headers: NXSHA_API_HEADERS
        }, 5500);
        if (res && res.ok) {
            var json = await res.json();
            var dec = decryptNxshaPayload(json && json._hash);
            var list = dec && Array.isArray(dec.servers) ? dec.servers : [];
            var active = [];
            var seen = {};
            list.forEach(function(s) {
                if (!s || !s.scraper) return;
                if (s.enabled === false || s.disabled === true || s.isDisable === true) return;
                if (s.web_support === false && s.dl_support !== true) return;
                if (SKIPPED_SCRAPERS[s.scraper] || seen[s.scraper]) return;
                seen[s.scraper] = true;
                active.push(s.scraper);
            });
            // Sort known fast/reliable scrapers ahead
            active.sort(function(a, b) {
                var ia = PRIORITY_SCRAPERS.indexOf(a);
                var ib = PRIORITY_SCRAPERS.indexOf(b);
                return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
            });
            if (active.length > 0) return active;
        }
    } catch (e) {}
    return PRIORITY_SCRAPERS.slice();
}

async function fetchScraperSources(scraper, meta, isMovie, season, episode) {
    var token = encryptNxshaPayload({
        ex_lang: true,
        provider: scraper,
        tmdbId: meta.tmdbId,
        imdb_id: meta.imdbId || '',
        type: isMovie ? 'movie' : 'tv',
        season: isMovie ? undefined : season,
        episode: isMovie ? undefined : episode
    });
    try {
        var res = await fetchWithTimeout(NXSHA_BASE_URL + '/api/sources?q=' + encodeURIComponent(token), {
            headers: NXSHA_API_HEADERS
        }, 4500);
        if (!res || !res.ok) return null;
        var json = await readWithTimeout(res.json(), 3500);
        var dec = decryptNxshaPayload(json && json._hash);
        if (!dec || !Array.isArray(dec.sources) || dec.sources.length === 0) return null;
        var cleanSources = dec.sources.filter(function(s) {
            return s && s.url && /^https?:\/\//i.test(s.url) && !s.isEmbed;
        });
        if (cleanSources.length === 0) return null;
        return { scraper: scraper, sources: cleanSources };
    } catch (e) {
        return null;
    }
}

function qualityScore(q) {
    var u = String(q || '').toUpperCase();
    if (u.indexOf('4K') >= 0 || u.indexOf('2160') >= 0) return 500;
    if (u.indexOf('1440') >= 0) return 400;
    if (u.indexOf('1080') >= 0) return 300;
    if (u.indexOf('720') >= 0) return 200;
    if (u.indexOf('480') >= 0) return 100;
    return 150;
}

async function getStreams(tmdbId, mediaType, season, episode, extraArgs) {
    var callArgs = (typeof globalThis !== 'undefined' && globalThis.__CALL_ARGS__) || {};
    extraArgs = Object.assign({}, callArgs, extraArgs || {});

    try {
        var rawId = sanitizeInputId(tmdbId);
        if (!rawId) return [];

        var isMovie = (mediaType === 'movie');
        var s = season ? parseInt(season, 10) : 1;
        var e = episode ? parseInt(episode, 10) : 1;

        var meta = await resolveMetadata(rawId, mediaType, extraArgs);
        if (!meta || !meta.tmdbId) return [];

        var scraperPromise = fetchScraperList(meta, isMovie, s, e);
        var subsPromise = fetchExternalSubtitles(meta.tmdbId, isMovie, s, e);

        var scrapers = await scraperPromise;
        if (!meta.isAnime) {
            scrapers = scrapers.filter(function(sc) { return sc !== 'zoko'; });
        }

        var totalDeadline = Date.now() + 17500;
        // Skip secondary slow embed wrapper if direct scrapers suffice
        var maxScrapers = (extraArgs.maxScrapers && extraArgs.maxScrapers > 0) ? extraArgs.maxScrapers : 8;
        var maxCandidates = (extraArgs.maxCandidates && extraArgs.maxCandidates > 0) ? extraArgs.maxCandidates : 14;
        scrapers = scrapers.filter(function(sc) { return !/^em-/.test(sc); }).slice(0, maxScrapers);

        var sourceGroups = await mapWithConcurrency(scrapers, 8, function(sc) {
            if (Date.now() >= totalDeadline - 5000) return Promise.resolve(null);
            return fetchScraperSources(sc, meta, isMovie, s, e);
        });

        var candidates = [];
        var seenUrl = {};
        var perGroup = [];
        sourceGroups.forEach(function(grp) {
            if (!grp || !Array.isArray(grp.sources)) return;
            var groupList = [];
            grp.sources.forEach(function(src) {
                var key = String(src.org_uri || src.url).trim();
                if (!key || seenUrl[key]) return;
                seenUrl[key] = true;
                groupList.push({ scraper: grp.scraper, src: src });
            });
            if (groupList.length > 0) perGroup.push(groupList);
        });

        // Round-robin across scrapers so direct downloaders (streamflix, k4khdhub) and HLS (castle, nitro) all get probed
        var round = 0;
        var added = true;
        while (added && candidates.length < maxCandidates) {
            added = false;
            for (var gi = 0; gi < perGroup.length && candidates.length < maxCandidates; gi++) {
                if (round < perGroup[gi].length) {
                    candidates.push(perGroup[gi][round]);
                    added = true;
                }
            }
            round++;
        }

        if (candidates.length === 0) return [];

        var probeDeadline = Math.min(totalDeadline, Date.now() + 10000);
        var validResults = [];
        var validateWork = mapWithConcurrency(candidates, 7, function(cand) {
            if (Date.now() >= probeDeadline) return Promise.resolve(null);
            return validateSource(cand, probeDeadline).then(function(hit) {
                if (hit) validResults.push(hit);
                return hit;
            });
        });
        var remainingBudget = Math.max(1500, totalDeadline - Date.now());
        var capPromise = new Promise(function(resolve) {
            setTimeout(function() { resolve(validResults); }, remainingBudget);
        });
        var settledAll = await Promise.all([
            Promise.race([validateWork, capPromise]),
            subsPromise
        ]);
        var validatedList = validResults.length > 0 ? validResults : (settledAll[0] || []);
        var sharedSubs = settledAll[1] || [];

        var epTag = !isMovie ? ('S' + String(s).padStart(2, '0') + 'E' + String(e).padStart(2, '0')) : '';
        var titlePrefix = !isMovie
            ? (meta.title + ' ' + epTag)
            : (meta.title + (meta.year ? ' (' + meta.year + ')' : ''));

        var streams = [];
        var seenFinalUrl = {};

        validatedList.forEach(function(item) {
            if (!item || !item.target) return;
            var target = item.target;
            if (seenFinalUrl[target.url]) return;
            seenFinalUrl[target.url] = true;

            var parsed = parseQualityAndLang(item.src.quality || item.src.label || item.src.name, meta.origLang, target.url);
            var qLabel = parsed.quality;
            var langInfo = parsed.langInfo;
            var srvDisplay = item.scraper === 'streamflix' ? 'Direct'
                : (item.scraper === 'castle' ? 'CastVid'
                : (item.scraper === 'purstream' ? 'PureWave'
                : (item.scraper.charAt(0).toUpperCase() + item.scraper.slice(1))));

            var sizeDisplay = target.sizeStr || (target.isDownloadable ? target.format.toUpperCase() : null);
            var sizeSuffix = target.sizeStr ? (' - ' + target.sizeStr) : '';
            var displayName = 'Vidbox | ' + srvDisplay + ' \u2022 ' + langInfo.name + ' [' + langInfo.tag + '] (' + qLabel + sizeSuffix + ')';

            var streamObj = {
                name: displayName,
                title: titlePrefix + ' [' + langInfo.tag + '] - Vidbox ' + srvDisplay + ' [' + qLabel + ']',
                url: target.url,
                quality: qLabel,
                size: sizeDisplay,
                type: target.type,
                format: target.format,
                provider: 'Vidbox',
                language: langInfo.name
            };

            if (target.isDownloadable) {
                streamObj.download = true;
                streamObj.downloadUrl = target.url;
                streamObj.behaviorHints = {
                    filename: (titlePrefix + ' Vidbox ' + qLabel + '.' + target.format).replace(/[\\/:*?"<>|]+/g, '_')
                };
            }
            if (target.headers && Object.keys(target.headers).length > 0) {
                streamObj.headers = target.headers;
            }
            if (sharedSubs.length > 0) {
                streamObj.subtitles = sharedSubs;
            }

            var langScore = langInfo.code === 'hi' ? 120
                : (langInfo.code === 'multi' ? 95
                : (langInfo.code === 'en' ? 65
                : (langInfo.code === 'vi' ? -150 : 25)));
            streamObj._rank = qualityScore(qLabel)
                + langScore
                + (target.isDownloadable ? 45 : 0)
                + (!target.headers ? 20 : 0);

            streams.push(streamObj);
        });

        streams.sort(function(a, b) {
            return b._rank - a._rank;
        });
        streams.forEach(function(st) { delete st._rank; });

        return streams;
    } catch (err) {
        console.error('[Vidbox] Fatal error:', err);
        return [];
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        getStreams: getStreams,
        encryptNxshaPayload: encryptNxshaPayload,
        decryptNxshaPayload: decryptNxshaPayload
    };
} else if (typeof globalThis !== 'undefined') {
    globalThis.getStreams = getStreams;
}
