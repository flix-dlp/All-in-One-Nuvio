/**
 * RiveStream Provider Plugin for Nuvio / Universal Streaming Architecture
 *
 * Queries RiveStream's direct scraper API (https://scrapper.rivestream.app)
 * in parallel across verified direct providers (Citadel, Fortress, Ionis, Faye,
 * Ridge, Electra, Armis, Kismet, AsiaCloud, Arcturus, Astron, Horizon),
 * unwraps direct upstream stream/caption URLs with required request headers where
 * supported, aggregates RezeSubs & provider VTT subtitles, and validates streams
 * for QuickJS / React Native / NuvioMobile compatibility.
 */

var SCRAPPER_BASE_URL = 'https://scrapper.rivestream.app';
var RIVE_REFERER = 'https://www.rivestream.app/';
var RIVE_ORIGIN = 'https://www.rivestream.app';
var REZESUBS_BASE_URL = 'https://rezesubs.com';
var TMDB_PROXY_URL = 'https://db.wecollege.net/3';
var TMDB_API_KEY = '439c478a771f35c05022f9feabcca01c';

var DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
var RIVE_API_HEADERS = {
    'User-Agent': DEFAULT_UA,
    'Accept': 'application/json',
    'Origin': RIVE_ORIGIN,
    'Referer': RIVE_REFERER
};

// Curated fallback list if /api/providers is unreachable; dead segment hosts omitted.
var FALLBACK_PROVIDERS = [
    'citadel',
    'fortress',
    'ionis',
    'faye',
    'ridge',
    'electra',
    'armis',
    'kismet',
    'asiacloud',
    'arcturus',
    'astron',
    'horizon'
];

// Known broken upstream segment hosts (403/502 across segments/playlists).
var SKIPPED_PROVIDERS = {
    'primetime': true,
    'primevids': true,
    'auris': true,
    'pulse': true,
    'bellatrix': true,
    'lumen': true,
    'riona': true,
    'rune': true
};

// Hosts whose TLS/anti-bot check rejects direct unwrapped client requests and works via Rive proxy.
var PROXY_REQUIRED_HOST_RE = /minochinos\.com/i;

var MAX_SUBTITLES_PER_STREAM = 8;

var LANGUAGE_MAP = {
    'en': { name: 'English', tag: 'ENG', code: 'en' },
    'eng': { name: 'English', tag: 'ENG', code: 'en' },
    'english': { name: 'English', tag: 'ENG', code: 'en' },
    'hi': { name: 'Hindi', tag: 'HIN', code: 'hi' },
    'hin': { name: 'Hindi', tag: 'HIN', code: 'hi' },
    'hindi': { name: 'Hindi', tag: 'HIN', code: 'hi' },
    'ja': { name: 'Japanese', tag: 'JPN', code: 'ja' },
    'jpn': { name: 'Japanese', tag: 'JPN', code: 'ja' },
    'japanese': { name: 'Japanese', tag: 'JPN', code: 'ja' },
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
    'ko': { name: 'Korean', tag: 'KOR', code: 'ko' },
    'kor': { name: 'Korean', tag: 'KOR', code: 'ko' },
    'korean': { name: 'Korean', tag: 'KOR', code: 'ko' },
    'es': { name: 'Spanish', tag: 'SPA', code: 'es' },
    'spa': { name: 'Spanish', tag: 'SPA', code: 'es' },
    'spanish': { name: 'Spanish', tag: 'SPA', code: 'es' },
    'fr': { name: 'French', tag: 'FRA', code: 'fr' },
    'fra': { name: 'French', tag: 'FRA', code: 'fr' },
    'french': { name: 'French', tag: 'FRA', code: 'fr' },
    'de': { name: 'German', tag: 'GER', code: 'de' },
    'ger': { name: 'German', tag: 'GER', code: 'de' },
    'german': { name: 'German', tag: 'GER', code: 'de' },
    'it': { name: 'Italian', tag: 'ITA', code: 'it' },
    'ita': { name: 'Italian', tag: 'ITA', code: 'it' },
    'italian': { name: 'Italian', tag: 'ITA', code: 'it' },
    'pt': { name: 'Portuguese', tag: 'POR', code: 'pt' },
    'por': { name: 'Portuguese', tag: 'POR', code: 'pt' },
    'portuguese': { name: 'Portuguese', tag: 'POR', code: 'pt' },
    'ru': { name: 'Russian', tag: 'RUS', code: 'ru' },
    'rus': { name: 'Russian', tag: 'RUS', code: 'ru' },
    'russian': { name: 'Russian', tag: 'RUS', code: 'ru' },
    'ar': { name: 'Arabic', tag: 'ARA', code: 'ar' },
    'ara': { name: 'Arabic', tag: 'ARA', code: 'ar' },
    'arabic': { name: 'Arabic', tag: 'ARA', code: 'ar' },
    'id': { name: 'Indonesian', tag: 'IND', code: 'id' },
    'indonesian': { name: 'Indonesian', tag: 'IND', code: 'id' },
    'zh': { name: 'Chinese', tag: 'CHI', code: 'zh' },
    'chi': { name: 'Chinese', tag: 'CHI', code: 'zh' },
    'chinese': { name: 'Chinese', tag: 'CHI', code: 'zh' },
    'multi': { name: 'Multi', tag: 'MULTI', code: 'multi' }
};

function getLanguageInfo(code) {
    if (!code) return { name: 'English', tag: 'ENG', code: 'en' };
    var lower = String(code).toLowerCase().trim().replace(/[_-]+.*$/, '');
    if (LANGUAGE_MAP[lower]) return LANGUAGE_MAP[lower];
    var fullLower = String(code).toLowerCase().trim();
    if (LANGUAGE_MAP[fullLower]) return LANGUAGE_MAP[fullLower];
    return {
        name: fullLower.charAt(0).toUpperCase() + fullLower.slice(1),
        tag: fullLower.slice(0, 3).toUpperCase(),
        code: fullLower.slice(0, 2)
    };
}

function fetchWithTimeout(url, options, timeoutMs) {
    var ms = timeoutMs || 6500;
    var timer;
    var timeoutPromise = new Promise(function(_, reject) {
        timer = setTimeout(function() {
            reject(new Error('Request timeout (' + ms + 'ms)'));
        }, ms);
    });
    return Promise.race([
        fetch(url, options || {}),
        timeoutPromise
    ]).then(function(res) {
        clearTimeout(timer);
        return res;
    }, function(err) {
        clearTimeout(timer);
        throw err;
    });
}

function parseQueryParamRaw(urlStr, key) {
    if (!urlStr) return '';
    var qIdx = urlStr.indexOf('?');
    if (qIdx < 0) return '';
    var hashIdx = urlStr.indexOf('#', qIdx);
    var query = hashIdx >= 0 ? urlStr.slice(qIdx + 1, hashIdx) : urlStr.slice(qIdx + 1);
    var parts = query.split('&');
    for (var i = 0; i < parts.length; i++) {
        var eqIdx = parts[i].indexOf('=');
        var k = eqIdx >= 0 ? parts[i].slice(0, eqIdx) : parts[i];
        if (k === key) {
            var val = eqIdx >= 0 ? parts[i].slice(eqIdx + 1) : '';
            try {
                return decodeURIComponent(val.replace(/\+/g, '%20'));
            } catch (e) {
                return val;
            }
        }
    }
    return '';
}

function extractHostname(urlStr) {
    var m = String(urlStr || '').match(/^https?:\/\/([^\/:?#]+)/i);
    return m ? m[1].toLowerCase() : '';
}

async function resolveTmdbIdAndLang(rawId, mediaType, extraArgs) {
    extraArgs = extraArgs || {};
    var origLang = extraArgs.originalLanguage || extraArgs.original_language || '';
    var strId = String(rawId || '').trim();
    var tmdbType = (mediaType === 'movie') ? 'movie' : 'tv';

    if (/^tt\d+$/i.test(strId)) {
        try {
            var findUrl = TMDB_PROXY_URL + '/find/' + encodeURIComponent(strId) + '?api_key=' + TMDB_API_KEY + '&external_source=imdb_id';
            var findRes = await fetchWithTimeout(findUrl, { headers: { 'User-Agent': DEFAULT_UA } }, 5000);
            if (findRes && findRes.ok) {
                var findJson = await findRes.json();
                var hits = tmdbType === 'movie' ? (findJson.movie_results || []) : (findJson.tv_results || []);
                if (!hits.length) hits = (findJson.movie_results || []).concat(findJson.tv_results || []);
                if (hits.length > 0 && hits[0].id) {
                    strId = String(hits[0].id);
                    if (!origLang && hits[0].original_language) origLang = hits[0].original_language;
                }
            }
        } catch (e) {}
    }

    if (!origLang && /^\d+$/.test(strId)) {
        try {
            var metaUrl = TMDB_PROXY_URL + '/' + tmdbType + '/' + strId + '?api_key=' + TMDB_API_KEY;
            var metaRes = await fetchWithTimeout(metaUrl, { headers: { 'User-Agent': DEFAULT_UA } }, 4000);
            if (metaRes && metaRes.ok) {
                var metaJson = await metaRes.json();
                if (metaJson && metaJson.original_language) origLang = metaJson.original_language;
            }
        } catch (e) {}
    }

    return { tmdbId: strId, origLang: origLang };
}

/**
 * Unwraps cors.corsflix.net wrapper URLs into direct upstream URL + request headers
 * whenever safe, avoiding proxy rate limits (429) while preserving compatibility for
 * upstreams requiring origin/referer or TLS fronting.
 */
function resolveStreamTarget(rawUrl, explicitHeaders) {
    if (!rawUrl || typeof rawUrl !== 'string') return null;
    var urlStr = rawUrl.trim();
    if (urlStr.indexOf('//') === 0) urlStr = 'https:' + urlStr;
    if (!/^https?:\/\//i.test(urlStr)) return null;

    var host = extractHostname(urlStr);
    if (host.indexOf('corsflix.') >= 0) {
        var inner = parseQueryParamRaw(urlStr, 'url') || parseQueryParamRaw(urlStr, 'destination');
        var innerHdrRaw = parseQueryParamRaw(urlStr, 'headers');
        var innerHdr = null;
        if (innerHdrRaw) {
            try {
                innerHdr = JSON.parse(innerHdrRaw);
            } catch (e) {
                innerHdr = null;
            }
        }

        if (inner && /^https?:\/\//i.test(inner) && !PROXY_REQUIRED_HOST_RE.test(inner)) {
            if (innerHdr && typeof innerHdr === 'object' && Object.keys(innerHdr).length > 0) {
                var cleanHdr = {};
                var hdrKeys = Object.keys(innerHdr);
                for (var i = 0; i < hdrKeys.length; i++) {
                    var k = hdrKeys[i];
                    if (innerHdr[k]) cleanHdr[k] = String(innerHdr[k]);
                }
                if (!cleanHdr['User-Agent'] && !cleanHdr['user-agent']) {
                    cleanHdr['User-Agent'] = DEFAULT_UA;
                }
                return { url: inner, headers: cleanHdr, proxied: false };
            }
            if (/hakunaymatata\.com/i.test(inner)) {
                return { url: inner, headers: undefined, proxied: false };
            }
        }

        return {
            url: urlStr,
            headers: {
                'User-Agent': DEFAULT_UA,
                'Origin': RIVE_ORIGIN,
                'Referer': RIVE_REFERER
            },
            proxied: true
        };
    }

    var mergedHeaders = explicitHeaders && typeof explicitHeaders === 'object' && Object.keys(explicitHeaders).length > 0
        ? explicitHeaders
        : undefined;
    return { url: urlStr, headers: mergedHeaders, proxied: false };
}

function unwrapCaptionUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    var trimmed = rawUrl.trim();
    if (!trimmed) return '';
    if (trimmed.charAt(0) === '/') {
        return REZESUBS_BASE_URL + trimmed;
    }
    var host = extractHostname(trimmed);
    if (host.indexOf('corsflix.') >= 0) {
        var dest = parseQueryParamRaw(trimmed, 'destination') || parseQueryParamRaw(trimmed, 'url');
        if (dest && /^https?:\/\//i.test(dest)) {
            return dest;
        }
    }
    return trimmed;
}

function parseQualityAndLang(rawQuality, origLang) {
    var qStr = String(rawQuality || '').trim();
    var langPart = '';
    var resPart = qStr;

    if (qStr.indexOf('|') >= 0) {
        var splitParts = qStr.split('|');
        resPart = splitParts[0].trim();
        langPart = splitParts.slice(1).join(' ').trim();
    }

    var normQuality = 'Auto';
    if (/\b(?:4k|2160p)\b/i.test(resPart)) normQuality = '4K';
    else if (/\b1440p\b/i.test(resPart)) normQuality = '1440p';
    else if (/\b1080p\b/i.test(resPart)) normQuality = '1080p';
    else if (/\b720p\b/i.test(resPart)) normQuality = '720p';
    else if (/\b480p\b/i.test(resPart)) normQuality = '480p';
    else if (/\b360p\b/i.test(resPart)) normQuality = '360p';
    else if (/^\d{3,4}p$/i.test(resPart)) normQuality = resPart.toLowerCase();
    else if (/\bHD\b/i.test(resPart)) normQuality = '1080p';
    else if (langPart === '' && qStr && LANGUAGE_MAP[qStr.toLowerCase()]) {
        langPart = qStr;
        normQuality = 'Auto';
    } else if (resPart) {
        normQuality = resPart;
    }

    var langInfo = langPart ? getLanguageInfo(langPart) : getLanguageInfo(origLang || 'en');
    return { quality: normQuality, langInfo: langInfo };
}

function qualityRank(quality) {
    var q = String(quality || '').toUpperCase();
    if (q.indexOf('4K') >= 0 || q.indexOf('2160') >= 0) return 500;
    if (q.indexOf('1440') >= 0) return 400;
    if (q.indexOf('1080') >= 0) return 300;
    if (q.indexOf('720') >= 0) return 200;
    if (q.indexOf('480') >= 0) return 100;
    if (q.indexOf('360') >= 0) return 50;
    return 150;
}

function subtitleLangRank(langName, url) {
    var l = String(langName || '').toLowerCase();
    var u = String(url || '').toLowerCase();
    var hostBonus = (/rezesubs\.com|bhcxy\.com|fhxod\.com|acek-cdn\.com|earn-\d+\.workers\.dev/.test(u)) ? 30 : 0;
    if (l.indexOf('english') === 0 || l === 'en' || l === 'eng') return 100 + hostBonus;
    if (l.indexOf('hindi') >= 0 || l === 'hi' || l === 'hin') return 90 + hostBonus;
    if (l.indexOf('spanish') >= 0 || l.indexOf('french') >= 0 || l.indexOf('german') >= 0 || l.indexOf('japanese') >= 0) return 50 + hostBonus;
    return 10 + hostBonus;
}

function normalizeCaptionEntry(cap) {
    if (!cap || typeof cap !== 'object') return null;
    var rawUrl = cap.file || cap.url || '';
    var subUrl = unwrapCaptionUrl(rawUrl);
    if (!subUrl || !/^https?:\/\//i.test(subUrl)) return null;
    // vidsync-shard commonly returns 422 "Subtitle upstream unavailable"; rousav.tech blocks headerless VTT requests (403)
    if (/vidsync-shard\.vs-deals\d*\.workers\.dev|rousav\.tech\//i.test(subUrl)) return null;

    var rawLabel = String(cap.label || cap.language || cap.lang || cap.display || 'English').trim();
    rawLabel = rawLabel.replace(/\s*-\s*(?:Fortress|Kismet|Faye|Ionis|Citadel|AsiaCloud|Horizon|Electra|Ridge|Armis)\s*$/i, '').trim();
    if (!rawLabel || rawLabel.toLowerCase() === 'und') {
        var fileMatch = subUrl.match(/\/([a-zA-Z]+)(?:_\d+)?\.(?:vtt|srt)/i);
        rawLabel = fileMatch ? fileMatch[1] : 'Subtitle';
    }
    var info = getLanguageInfo(rawLabel);
    var langDisplay = info.name || rawLabel;
    return {
        url: subUrl,
        language: langDisplay,
        name: langDisplay,
        lang: info.code || 'en',
        type: /\.srt\b/i.test(subUrl) ? 'srt' : 'vtt'
    };
}

function dedupAndLimitSubtitles(rawSubs) {
    if (!Array.isArray(rawSubs) || rawSubs.length === 0) return [];
    var seenUrl = {};
    var seenLangCount = {};
    var normalized = [];
    for (var i = 0; i < rawSubs.length; i++) {
        var norm = normalizeCaptionEntry(rawSubs[i]);
        if (!norm || seenUrl[norm.url]) continue;
        seenUrl[norm.url] = true;
        normalized.push(norm);
    }
    normalized.sort(function(a, b) {
        return subtitleLangRank(b.language, b.url) - subtitleLangRank(a.language, a.url);
    });
    var result = [];
    for (var j = 0; j < normalized.length && result.length < MAX_SUBTITLES_PER_STREAM; j++) {
        var item = normalized[j];
        var langKey = item.language.toLowerCase();
        var count = seenLangCount[langKey] || 0;
        if (count >= 2) continue;
        seenLangCount[langKey] = count + 1;
        if (count > 0) {
            item = {
                url: item.url,
                language: item.language + ' (' + (count + 1) + ')',
                name: item.language + ' (' + (count + 1) + ')',
                lang: item.lang,
                type: item.type
            };
        }
        result.push(item);
    }
    return result;
}

async function fetchActiveProviders() {
    try {
        var res = await fetchWithTimeout(SCRAPPER_BASE_URL + '/api/providers', { headers: RIVE_API_HEADERS }, 3500);
        if (res && res.ok) {
            var json = await res.json();
            var list = Array.isArray(json && json.data) ? json.data : (Array.isArray(json) ? json : []);
            if (list.length > 0) {
                var filtered = [];
                for (var i = 0; i < list.length; i++) {
                    var name = String(list[i] || '').toLowerCase().trim();
                    if (name && !SKIPPED_PROVIDERS[name]) filtered.push(name);
                }
                if (filtered.length > 0) return filtered;
            }
        }
    } catch (e) {}
    return FALLBACK_PROVIDERS;
}

async function fetchProviderResult(providerName, tmdbId, isMovie, season, episode) {
    var cb = (providerName === 'primevids' || providerName === 'citadel') ? ('&cb=' + Math.floor(Date.now() / 3000000)) : '';
    var endpoint = isMovie
        ? (SCRAPPER_BASE_URL + '/api/provider?provider=' + encodeURIComponent(providerName) + '&id=' + encodeURIComponent(tmdbId) + cb)
        : (SCRAPPER_BASE_URL + '/api/provider?provider=' + encodeURIComponent(providerName) + '&id=' + encodeURIComponent(tmdbId) + '&season=' + season + '&episode=' + episode + cb);
    try {
        var res = await fetchWithTimeout(endpoint, { headers: RIVE_API_HEADERS }, 6500);
        if (!res || !res.ok) return null;
        var json = await res.json();
        var data = (json && json.data) ? json.data : json;
        if (!data || !Array.isArray(data.sources) || data.sources.length === 0) return null;
        return {
            provider: providerName,
            sources: data.sources,
            captions: Array.isArray(data.captions) ? data.captions : []
        };
    } catch (e) {
        return null;
    }
}

async function fetchRezeSubtitles(tmdbId, isMovie, season, episode) {
    var url = isMovie
        ? (REZESUBS_BASE_URL + '/data/subs/movie/' + encodeURIComponent(tmdbId))
        : (REZESUBS_BASE_URL + '/data/subs/tv/' + encodeURIComponent(tmdbId) + '/' + season + '/' + episode);
    try {
        var res = await fetchWithTimeout(url, { headers: { 'User-Agent': DEFAULT_UA, 'Accept': 'application/json' } }, 4000);
        if (!res || !res.ok) return [];
        var json = await res.json();
        if (!json || json.status !== 'present' || !Array.isArray(json.subtitles)) return [];
        return json.subtitles.map(function(s) {
            return {
                url: s.url,
                language: s.lang || 'English'
            };
        });
    } catch (e) {
        return [];
    }
}

async function getStreams(tmdbId, mediaType, season, episode, extraArgs) {
    try {
        var resolved = await resolveTmdbIdAndLang(tmdbId, mediaType, extraArgs);
        var cleanId = resolved.tmdbId;
        var origLang = resolved.origLang;
        if (!cleanId) return [];

        var isMovie = (mediaType === 'movie');
        var s = season ? parseInt(season, 10) : 1;
        var e = episode ? parseInt(episode, 10) : 1;

        var providersPromise = fetchActiveProviders();
        var rezeSubsPromise = fetchRezeSubtitles(cleanId, isMovie, s, e);

        var providerNames = await providersPromise;
        var results = await Promise.all(
            providerNames.map(function(p) {
                return fetchProviderResult(p, cleanId, isMovie, s, e);
            })
        );

        var rawCaptions = await rezeSubsPromise;
        for (var rIdx = 0; rIdx < results.length; rIdx++) {
            var resItem = results[rIdx];
            if (resItem && Array.isArray(resItem.captions) && resItem.captions.length > 0) {
                rawCaptions = rawCaptions.concat(resItem.captions);
            }
        }
        var sharedSubtitles = dedupAndLimitSubtitles(rawCaptions);

        var streams = [];
        var seenUrls = {};

        for (var i = 0; i < results.length; i++) {
            var item = results[i];
            if (!item) continue;

            for (var j = 0; j < item.sources.length; j++) {
                var src = item.sources[j];
                if (!src || !src.url) continue;

                var target = resolveStreamTarget(src.url, src.headers);
                if (!target || seenUrls[target.url]) continue;
                seenUrls[target.url] = true;

                var parsedInfo = parseQualityAndLang(src.quality, origLang);
                var qLabel = parsedInfo.quality;
                var langInfo = parsedInfo.langInfo;
                var serverName = src.source || (item.provider.charAt(0).toUpperCase() + item.provider.slice(1));

                var rawFormat = String(src.format || '').toLowerCase();
                var isMp4 = rawFormat === 'mp4' || /\.mp4(?:\?|$)/i.test(target.url);
                var fmt = isMp4 ? 'mp4' : 'hls';
                var typeStr = isMp4 ? 'mp4' : 'm3u8';

                var streamName = 'RiveStream | ' + serverName + ' \u2022 ' + langInfo.name + ' [' + langInfo.tag + '] (' + qLabel + ')';
                var streamObj = {
                    name: streamName,
                    title: streamName,
                    url: target.url,
                    quality: qLabel,
                    size: src.size || null,
                    type: typeStr,
                    format: fmt,
                    provider: 'RiveStream',
                    language: langInfo.name
                };
                if (target.headers && Object.keys(target.headers).length > 0) {
                    streamObj.headers = target.headers;
                }
                if (sharedSubtitles.length > 0) {
                    streamObj.subtitles = sharedSubtitles;
                }

                streamObj._rank = qualityRank(qLabel)
                    + (langInfo.code === 'hi' ? 120 : (langInfo.code === 'multi' ? 90 : (langInfo.code === 'en' ? 60 : 20)))
                    + (target.proxied ? -10 : 15)
                    + (item.provider === 'citadel' ? 20 : (item.provider === 'kismet' || item.provider === 'asiacloud' ? -15 : 0));

                streams.push(streamObj);
            }
        }

        streams.sort(function(a, b) {
            return b._rank - a._rank;
        });
        for (var k = 0; k < streams.length; k++) {
            delete streams[k]._rank;
        }

        return streams;
    } catch (err) {
        console.error('[RiveStream] Fatal error:', err);
        return [];
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { getStreams: getStreams };
}
if (typeof globalThis !== 'undefined') {
    globalThis.getStreams = getStreams;
}
if (typeof window !== 'undefined') {
    window.getStreams = getStreams;
}
