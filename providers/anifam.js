/**
 * AniFam Provider Plugin for Nuvio / Universal Streaming Architecture
 *
 * Standalone Zero-Server extraction for AniFam (https://anifam.net):
 *  - Supports Anime Series (all seasons/parts & continuous series like One Piece) & Anime Movies
 *  - Multi-server HLS extraction across AniFam primary HLS & resolved mirror servers (HD-1, Vidstream, HD-2)
 *  - Extracts both Sub (Japanese audio + WebVTT/ASS subtitles) and English Dub tracks
 *  - Strict ES5 + Promise implementation for Hermes / QuickJS / Node.js compatibility
 */

(function () {
  'use strict';

  var ANIFAM_BASE_URL = 'https://anifam.net';
  var TMDB_BASE_URL = 'https://api.themoviedb.org/3';
  var TMDB_MIRROR_URL = 'https://db.wecollege.net/3';
  var TMDB_KEYS = [
    '1865f43a0549ca50d341dd9ab8b29f49',
    '439c478a771f35c05022f9feabcca01c',
    '6dc830f9624b43261325bed3bf7d0dfa',
    '5f39fd16e987a9e3fce30d55cf09b438'
  ];

  var API_HEADERS = {
    'Accept': 'application/json',
    'Content-Type': 'application/json',
    'x-app-version': '20',
    'x-app-platform': 'android',
    'User-Agent': 'okhttp/4.12.0'
  };

  var REQUEST_TIMEOUT_MS = 6500;

  /* =========================================================================
     Network & TMDB / Cinemeta Metadata Helpers
     ========================================================================= */

  function fetchWithTimeout(url, options, timeoutMs) {
    var ms = timeoutMs || REQUEST_TIMEOUT_MS;
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var opts = Object.assign({}, options || {});
    if (ctrl && !opts.signal) opts.signal = ctrl.signal;
    var timer;
    var timeoutPromise = new Promise(function (_, reject) {
      timer = setTimeout(function () {
        if (ctrl) { try { ctrl.abort(); } catch (e) {} }
        reject(new Error('Request timeout (' + ms + 'ms)'));
      }, ms);
    });
    return Promise.race([fetch(url, opts), timeoutPromise]).then(
      function (res) {
        clearTimeout(timer);
        if (res && ctrl) { try { res._abortCtrl = ctrl; } catch (e) {} }
        return res;
      },
      function (err) {
        clearTimeout(timer);
        throw err;
      }
    );
  }

  function readWithTimeout(promise, ms, res) {
    var timer;
    return Promise.race([
      promise,
      new Promise(function (_, reject) {
        timer = setTimeout(function () {
          if (res && res._abortCtrl) { try { res._abortCtrl.abort(); } catch (e) {} }
          reject(new Error('Body read timeout (' + ms + 'ms)'));
        }, ms);
      })
    ]).then(
      function (v) { clearTimeout(timer); return v; },
      function (err) { clearTimeout(timer); throw err; }
    );
  }

  function fetchJsonSafe(url, headers) {
    return fetchWithTimeout(url, {
      headers: headers || {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
        'Accept': 'application/json'
      }
    }, REQUEST_TIMEOUT_MS).then(function (res) {
      if (!res || !res.ok) throw new Error('HTTP ' + (res ? res.status : 0));
      return readWithTimeout(res.json(), 5000, res);
    });
  }

  function aniFamRequest(method, path, body, retriesLeft) {
    var attempts = retriesLeft !== undefined ? retriesLeft : 2;
    var opts = { method: method, headers: API_HEADERS };
    if (body !== null && body !== undefined) {
      opts.body = typeof body === 'string' ? body : JSON.stringify(body);
    }
    var url = ANIFAM_BASE_URL + '/' + path.replace(/^\/+/, '');
    return fetchWithTimeout(url, opts, REQUEST_TIMEOUT_MS)
      .then(function (res) {
        if (!res || !res.ok) {
          var status = res ? res.status : 0;
          if (attempts > 0 && (status === 429 || status >= 500 || status === 0)) {
            var delayMs = status === 429 ? (attempts === 2 ? 700 : 1600) : 450;
            return new Promise(function (resolve) { setTimeout(resolve, delayMs); }).then(function () {
              return aniFamRequest(method, path, body, attempts - 1);
            });
          }
          throw new Error('AniFam HTTP ' + status);
        }
        return readWithTimeout(res.json(), 6000, res);
      })
      .catch(function (err) {
        if (attempts > 0 && !/AniFam HTTP 4(?!29)\d\d/.test(String(err && err.message))) {
          return new Promise(function (resolve) { setTimeout(resolve, 600); }).then(function () {
            return aniFamRequest(method, path, body, attempts - 1);
          });
        }
        throw err;
      });
  }

  function sanitizeInputId(rawId) {
    var s = String(rawId || '').trim();
    if (!s) return '';
    s = s.replace(/^(?:tmdb|imdb|series|movie):/i, '');
    var stremioMatch = s.match(/^(tt\d+|\d+):\d+:\d+$/i);
    if (stremioMatch) return stremioMatch[1];
    return s;
  }

  function raceSuccess(promises) {
    if (!promises || promises.length === 0) return Promise.reject(new Error('All failed'));
    return new Promise(function (resolve, reject) {
      var remaining = promises.length;
      var settled = false;
      var lastErr = null;
      promises.forEach(function (p) {
        Promise.resolve(p).then(function (val) {
          if (!settled && val) {
            settled = true;
            resolve(val);
          } else if (--remaining === 0 && !settled) {
            reject(lastErr || new Error('All failed'));
          }
        }, function (err) {
          lastErr = err;
          if (--remaining === 0 && !settled) {
            reject(lastErr || new Error('All failed'));
          }
        });
      });
    });
  }

  function fetchTmdbPath(tmdbPath) {
    var sep = tmdbPath.indexOf('?') === -1 ? '?' : '&';
    var mirrorUrl = TMDB_MIRROR_URL + tmdbPath + sep + 'language=en-US';
    var primaryUrl = TMDB_BASE_URL + tmdbPath + sep + 'api_key=' + encodeURIComponent(TMDB_KEYS[0]) + '&language=en-US';
    return raceSuccess([
      fetchJsonSafe(mirrorUrl),
      fetchJsonSafe(primaryUrl)
    ]).catch(function () {
      return fetchJsonSafe(TMDB_BASE_URL + tmdbPath + sep + 'api_key=' + encodeURIComponent(TMDB_KEYS[1]) + '&language=en-US');
    });
  }

  function resolveImdbToTmdb(imdbId, mediaType) {
    var isTv = /^(tv|series|show|anime|tvshow|tv_show)$/i.test(String(mediaType || ''));
    return fetchTmdbPath('/find/' + encodeURIComponent(imdbId) + '?external_source=imdb_id')
      .then(function (data) {
        var rows = isTv ? (data && data.tv_results) : (data && data.movie_results);
        if (rows && rows[0] && rows[0].id) return String(rows[0].id);
        var alt = isTv ? (data && data.movie_results) : (data && data.tv_results);
        if (alt && alt[0] && alt[0].id) return String(alt[0].id);
        return null;
      })
      .catch(function () { return null; });
  }

  function parseTmdbPayload(data, mediaType, resolvedId, imdbId) {
    var isTv = mediaType !== 'movie';
    var title = isTv ? (data.name || data.original_name || data.title) : (data.title || data.original_title || data.name);
    var originalTitle = isTv ? (data.original_name || data.name) : (data.original_title || data.title);
    var relDate = data.release_date || data.first_air_date || '';
    var year = relDate ? relDate.substring(0, 4) : '';
    var origLang = data.original_language || '';
    var isAnime = mediaType === 'anime' || origLang === 'ja';
    if (!isAnime && Array.isArray(data.genres)) {
      isAnime = data.genres.some(function (g) {
        return g && (g.id === 16 || (g.name && g.name.toLowerCase() === 'animation'));
      });
    }
    return {
      title: title || '',
      originalTitle: originalTitle || '',
      year: year,
      originalLanguage: origLang,
      isAnime: isAnime,
      tmdbId: resolvedId ? String(resolvedId) : '',
      imdbId: imdbId ? String(imdbId) : (data && data.imdb_id ? String(data.imdb_id) : ''),
      seasons: Array.isArray(data && data.seasons) ? data.seasons : null
    };
  }

  function fetchTmdbDetails(id, mediaType, extraArgs) {
    var extra = extraArgs || {};
    var idStr = String(id || '').trim();
    if (!idStr) return Promise.resolve(null);

    var isImdb = /^tt\d+$/i.test(idStr);
    if (extra.title || extra.name) {
      var yearFromExtra = extra.year || (extra.releaseDate ? String(extra.releaseDate).substring(0, 4) : '');
      var origLang = extra.originalLanguage || extra.original_language || '';
      var hasAnimeFlag = extra.isAnime !== undefined || Boolean(origLang);
      if (yearFromExtra && (mediaType === 'movie' || hasAnimeFlag)) {
        return Promise.resolve({
          title: extra.title || extra.name,
          originalTitle: extra.originalTitle || extra.original_title || extra.title || extra.name,
          year: String(yearFromExtra),
          originalLanguage: origLang,
          isAnime: Boolean(extra.isAnime || mediaType === 'anime' || origLang === 'ja'),
          tmdbId: isImdb ? '' : idStr,
          imdbId: isImdb ? idStr : (extra.imdbId || ''),
          seasons: Array.isArray(extra.seasons) ? extra.seasons : null
        });
      }
    }

    var tmdbIdPromise = isImdb ? resolveImdbToTmdb(idStr, mediaType) : Promise.resolve(idStr);
    return tmdbIdPromise.then(function (resolvedId) {
      var tType = mediaType === 'movie' ? 'movie' : 'tv';
      var knownImdb = isImdb ? idStr : (extra.imdbId || '');
      if (!resolvedId) {
        if (!isImdb) return null;
        var cUrl = 'https://v3-cinemeta.strem.io/meta/' + (tType === 'tv' ? 'series' : 'movie') + '/' + encodeURIComponent(idStr) + '.json';
        return fetchJsonSafe(cUrl).then(function (c) {
          if (!c || !c.meta || !c.meta.name) return null;
          var genres = Array.isArray(c.meta.genres) ? c.meta.genres : [];
          return {
            title: c.meta.name,
            originalTitle: c.meta.name,
            year: c.meta.year ? String(c.meta.year).substring(0, 4) : '',
            originalLanguage: '',
            isAnime: mediaType === 'anime' || genres.indexOf('Animation') >= 0,
            tmdbId: '',
            imdbId: idStr,
            seasons: null,
            cinemetaVideos: Array.isArray(c.meta.videos) ? c.meta.videos : null
          };
        }).catch(function () { return null; });
      }

      return fetchTmdbPath('/' + tType + '/' + encodeURIComponent(resolvedId))
        .then(function (data) { return parseTmdbPayload(data, mediaType, resolvedId, knownImdb); })
        .catch(function () { return null; });
    });
  }

  function sumPriorSeasonEpisodes(seasons, targetSeason) {
    if (!Array.isArray(seasons)) return 0;
    var total = 0;
    for (var i = 0; i < seasons.length; i++) {
      var s = seasons[i];
      if (!s) continue;
      var sNum = Number(s.season_number);
      if (sNum >= 1 && sNum < targetSeason) {
        total += Number(s.episode_count || 0);
      }
    }
    return total;
  }

  function resolveAbsoluteFromCinemeta(imdbId, season, episode, cachedVideos) {
    var videosPromise = Array.isArray(cachedVideos)
      ? Promise.resolve(cachedVideos)
      : (imdbId
        ? fetchJsonSafe('https://v3-cinemeta.strem.io/meta/series/' + encodeURIComponent(imdbId) + '.json')
            .then(function (c) { return (c && c.meta && Array.isArray(c.meta.videos)) ? c.meta.videos : null; })
            .catch(function () { return null; })
        : Promise.resolve(null));

    return videosPromise.then(function (videos) {
      if (!Array.isArray(videos) || videos.length === 0) return null;
      var priorCount = 0;
      var matched = null;
      for (var i = 0; i < videos.length; i++) {
        var v = videos[i];
        if (!v) continue;
        var vSe = Number(v.season || 0);
        if (vSe >= 1 && vSe < season) {
          priorCount++;
        } else if (vSe === season && Number(v.episode) === episode) {
          matched = v;
        }
      }
      if (!matched) return null;
      return { absoluteEpisode: priorCount + episode, relativeEpisode: episode, title: matched.name || '' };
    });
  }

  function resolveTmdbSeasonContext(rawTmdbId, details, season, episode) {
    var d = details || {};
    var idStr = String(d.tmdbId || rawTmdbId || '').trim();
    var isImdb = /^tt\d+$/i.test(idStr);
    var tmdbIdPromise = d.tmdbId
      ? Promise.resolve(d.tmdbId)
      : (isImdb ? resolveImdbToTmdb(idStr, 'tv') : Promise.resolve(idStr));

    return tmdbIdPromise.then(function (resolvedId) {
      var imdbId = d.imdbId || (isImdb ? idStr : '');
      if (!resolvedId) {
        return resolveAbsoluteFromCinemeta(imdbId, season, episode, d.cinemetaVideos).then(function (cm) {
          return {
            absoluteEpisode: cm ? cm.absoluteEpisode : episode,
            relativeEpisode: episode,
            seasonName: ''
          };
        });
      }

      var seasonsPromise = Array.isArray(d.seasons)
        ? Promise.resolve(d.seasons)
        : fetchTmdbPath('/tv/' + encodeURIComponent(resolvedId))
            .then(function (showData) {
              if (showData && Array.isArray(showData.seasons)) {
                d.seasons = showData.seasons;
                return showData.seasons;
              }
              return null;
            })
            .catch(function () { return null; });

      var seasonEpPromise = fetchTmdbPath('/tv/' + encodeURIComponent(resolvedId) + '/season/' + encodeURIComponent(season))
        .catch(function () { return null; });

      return Promise.all([seasonsPromise, seasonEpPromise]).then(function (pair) {
        var seasons = pair[0];
        var seasonData = pair[1];
        var priorCount = sumPriorSeasonEpisodes(seasons, season);
        var seasonName = (seasonData && seasonData.name) ? String(seasonData.name) : '';
        var episodes = (seasonData && Array.isArray(seasonData.episodes)) ? seasonData.episodes : [];

        if (episodes.length > 0) {
          var firstEpNum = Number(episodes[0].episode_number || 0);
          var usesContinuous = firstEpNum > 1 && (priorCount === 0 || firstEpNum >= Math.max(2, Math.floor(priorCount * 0.7)));

          if (usesContinuous) {
            var matchIdx = -1;
            for (var i = 0; i < episodes.length; i++) {
              if (Number(episodes[i].episode_number) === episode) {
                matchIdx = i;
                break;
              }
            }
            if (matchIdx !== -1) {
              return { absoluteEpisode: episode, relativeEpisode: matchIdx + 1, seasonName: seasonName };
            }
            if (episode >= 1 && episode <= episodes.length) {
              var epObj = episodes[episode - 1];
              var absNum = Number(epObj && epObj.episode_number);
              return {
                absoluteEpisode: absNum > 0 ? absNum : (priorCount + episode),
                relativeEpisode: episode,
                seasonName: seasonName
              };
            }
            if (episode >= firstEpNum || (priorCount > 0 && episode > priorCount)) {
              return {
                absoluteEpisode: episode,
                relativeEpisode: priorCount > 0 ? Math.max(1, episode - priorCount) : episode,
                seasonName: seasonName
              };
            }
          }

          if (episode >= 1 && episode <= episodes.length) {
            return { absoluteEpisode: priorCount + episode, relativeEpisode: episode, seasonName: seasonName };
          }
          if (priorCount > 0 && episode > priorCount) {
            return { absoluteEpisode: episode, relativeEpisode: Math.max(1, episode - priorCount), seasonName: seasonName };
          }
          return { absoluteEpisode: priorCount + episode, relativeEpisode: episode, seasonName: seasonName };
        }

        if (priorCount > 0) {
          return {
            absoluteEpisode: episode > priorCount ? episode : (priorCount + episode),
            relativeEpisode: episode,
            seasonName: seasonName
          };
        }

        return resolveAbsoluteFromCinemeta(imdbId, season, episode, d.cinemetaVideos).then(function (cm) {
          return {
            absoluteEpisode: cm ? cm.absoluteEpisode : episode,
            relativeEpisode: episode,
            seasonName: seasonName
          };
        });
      });
    });
  }

  /* =========================================================================
     AniFam Search, Matching, and Season / Episode Resolution
     ========================================================================= */

  function stripDiacritics(s) {
    if (!s) return '';
    var str = String(s);
    if (typeof str.normalize === 'function') {
      str = str.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    }
    return str
      .replace(/[āáàâãäå]/gi, 'a')
      .replace(/[ēéèêë]/gi, 'e')
      .replace(/[īíìîï]/gi, 'i')
      .replace(/[ōóòôõö]/gi, 'o')
      .replace(/[ūúùûü]/gi, 'u')
      .replace(/[ñ]/gi, 'n')
      .replace(/[ç]/gi, 'c');
  }

  function normalizeTitle(s) {
    if (!s) return '';
    return stripDiacritics(s)
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/\([^)]*\)/g, ' ')
      .toLowerCase()
      .replace(/['’`]/g, '')
      .replace(/:/g, ' ')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function searchAniFam(query) {
    var cleanQ = stripDiacritics(query).trim();
    return aniFamRequest('GET', 'api/v1/app/search?q=' + encodeURIComponent(cleanQ || query) + '&page=1')
      .then(function (res) {
        return (res && Array.isArray(res.data)) ? res.data : [];
      })
      .catch(function () { return []; });
  }

  function getItemEpisodeCount(item) {
    if (!item) return 0;
    var sub = Number(item.sub || 0);
    var dub = Number(item.dub || 0);
    var eps = Number(item.eps || 0);
    return Math.max(eps, sub, dub);
  }

  function scoreAniFamCandidate(cand, details, mediaType) {
    if (!cand || !cand.id) return -1000;
    var isMovie = mediaType === 'movie';
    var candType = String(cand.type || '').toLowerCase();

    if (isMovie && candType && candType !== 'movie') return -500;
    if (!isMovie && candType === 'movie') return -500;

    var targets = [];
    if (details.title) targets.push(normalizeTitle(details.title));
    if (details.originalTitle) targets.push(normalizeTitle(details.originalTitle));
    targets = targets.filter(Boolean);
    if (targets.length === 0) return -1000;

    var titles = [cand.title, cand.name, cand.title_romaji, cand.title_jp]
      .map(normalizeTitle)
      .filter(Boolean);
    if (titles.length === 0) return -1000;

    var score = 0;
    var matched = false;

    for (var t = 0; t < targets.length; t++) {
      var target = targets[t];
      for (var c = 0; c < titles.length; c++) {
        var candNorm = titles[c];
        if (candNorm === target) {
          score = Math.max(score, 100);
          matched = true;
        } else if (candNorm.indexOf(target) === 0 || target.indexOf(candNorm) === 0) {
          score = Math.max(score, 65);
          matched = true;
        } else if (candNorm.indexOf(target) !== -1 || target.indexOf(candNorm) !== -1) {
          score = Math.max(score, 40);
          matched = true;
        }
      }
    }

    if (!matched) return -1000;

    if (!isMovie) {
      if (candType === 'tv') score += 35;
      else if (candType === 'ona') score += 20;
      else if (candType === 'ova') score -= 10;
      else if (candType === 'special') score -= 60;

      // Prefer base series entry over sequel/arc/part entries when searching the main title
      var rawLower = String(cand.title || cand.name || '').toLowerCase();
      var targetLower = String(details.title || '').toLowerCase();
      if (/\b(season\s*\d+|2nd\s*season|3rd\s*season|4th\s*season|final\s*season|part\s*\d+|arc)\b/i.test(rawLower) &&
          !/\b(season\s*\d+|2nd\s*season|3rd\s*season|4th\s*season|final\s*season|part\s*\d+|arc)\b/i.test(targetLower)) {
        score -= 30;
      }
    } else {
      if (candType === 'movie') score += 35;
    }

    var epCount = getItemEpisodeCount(cand);
    if (epCount > 0) {
      score += Math.min(20, Math.floor(Math.log(epCount + 1) * 3));
    } else if (!isMovie) {
      score -= 20;
    }

    return score;
  }

  function findBestAniFamMatch(items, details, mediaType) {
    var best = null;
    var bestScore = 0;
    for (var i = 0; i < items.length; i++) {
      var s = scoreAniFamCandidate(items[i], details, mediaType);
      if (s > bestScore) {
        bestScore = s;
        best = items[i];
      }
    }
    return bestScore >= 40 ? best : null;
  }

  function resolveTargetAnimeAndEpisode(detail, season, episode, seasonCtx, mediaType) {
    if (mediaType === 'movie') {
      return { animeId: detail.id, episodeNumber: 1 };
    }

    var absEp = (seasonCtx && seasonCtx.absoluteEpisode) ? seasonCtx.absoluteEpisode : episode;
    var relEp = (seasonCtx && seasonCtx.relativeEpisode) ? seasonCtx.relativeEpisode : episode;
    var seasonName = (seasonCtx && seasonCtx.seasonName) ? normalizeTitle(seasonCtx.seasonName) : '';

    var detailEpCount = getItemEpisodeCount(detail);
    var targetEp = season <= 1 ? episode : absEp;
    if (detailEpCount > 0 && targetEp <= detailEpCount) {
      return {
        animeId: detail.id,
        episodeNumber: targetEp
      };
    }

    var allSeasons = Array.isArray(detail.seasons) ? detail.seasons : [];
    var tvSeasons = allSeasons.filter(function (s) {
      if (!s || !s.id) return false;
      var t = String(s.type || '').toLowerCase();
      return t === 'tv' || t === 'ona' || !t;
    });

    if (tvSeasons.length <= 1) {
      return { animeId: detail.id, episodeNumber: targetEp };
    }

    // Start from the matched series entry onward to skip predecessor entries if present
    var startIdx = 0;
    for (var i = 0; i < tvSeasons.length; i++) {
      if (Number(tvSeasons[i].id) === Number(detail.id)) {
        startIdx = i;
        break;
      }
    }
    var orderedSeasons = tvSeasons.slice(startIdx);

    // 1. Try matching explicit season name if TMDB provided a distinct arc/season title
    if (seasonName && seasonName.indexOf('season') === -1) {
      for (var n = 0; n < orderedSeasons.length; n++) {
        var sTitle = normalizeTitle(orderedSeasons[n].title || orderedSeasons[n].name || '');
        if (sTitle && (sTitle.indexOf(seasonName) !== -1 || seasonName.indexOf(sTitle) !== -1)) {
          return { animeId: orderedSeasons[n].id, episodeNumber: relEp };
        }
      }
    }

    // 1b. Match explicit "Season N" entries even when TMDB names the season
    // only as "Season 2" rather than an arc title.
    var seasonNumberMatch = String(season || '').match(/\d+/);
    var seasonNumber = seasonNumberMatch ? seasonNumberMatch[0] : '';
    if (seasonNumber) {
      for (var sn = 0; sn < orderedSeasons.length; sn++) {
        var seasonEntryTitle = normalizeTitle(orderedSeasons[sn].title || orderedSeasons[sn].name || '');
        var seasonEntryTitleJp = normalizeTitle(orderedSeasons[sn].title_jp || orderedSeasons[sn].title_romaji || '');
        var ordinalSeasonLabels = {
          '2': '2nd season',
          '3': '3rd season',
          '4': '4th season',
          '5': '5th season'
        };
        var ordinalLabel = ordinalSeasonLabels[seasonNumber] || '';
        if (seasonEntryTitle.indexOf('season ' + seasonNumber) !== -1 ||
            (ordinalLabel && (seasonEntryTitle.indexOf(ordinalLabel) !== -1 || seasonEntryTitleJp.indexOf(ordinalLabel) !== -1)) ||
            seasonEntryTitleJp.indexOf('season ' + seasonNumber) !== -1) {
          return { animeId: orderedSeasons[sn].id, episodeNumber: relEp };
        }
      }
    }

    // 2. Map cumulative absolute episode across AniFam's ordered season entries
    var runningTotal = 0;
    for (var k = 0; k < orderedSeasons.length; k++) {
      var entry = orderedSeasons[k];
      var count = getItemEpisodeCount(entry);
      if (count <= 0) continue;
      if (targetEp <= runningTotal + count) {
        return {
          animeId: entry.id,
          episodeNumber: targetEp - runningTotal
        };
      }
      runningTotal += count;
    }

    // 3. Fallback to 1-based season index if cumulative counts fell short
    var fallbackEntry = orderedSeasons[season - 1] || orderedSeasons[orderedSeasons.length - 1];
    return {
      animeId: fallbackEntry ? fallbackEntry.id : detail.id,
      episodeNumber: relEp
    };
  }

  /* =========================================================================
     Stream Resolution, Playback Headers & Formatting
     ========================================================================= */

  function buildMediaHeaders(url, rawMediaHeaders) {
    var headers = {};
    if (rawMediaHeaders && typeof rawMediaHeaders === 'object') {
      for (var k in rawMediaHeaders) {
        if (Object.prototype.hasOwnProperty.call(rawMediaHeaders, k) && rawMediaHeaders[k]) {
          headers[k] = String(rawMediaHeaders[k]);
        }
      }
    }

    var u = String(url || '').toLowerCase();
    var isMegaFamily = u.indexOf('shiora') !== -1 ||
      u.indexOf('embermeadow') !== -1 ||
      u.indexOf('megaplay') !== -1 ||
      u.indexOf('laggedduringcutscene') !== -1 ||
      u.indexOf('nexabloom') !== -1;

    if (isMegaFamily) {
      if (!headers.Referer) headers.Referer = 'https://megaplay.buzz/';
      if (!headers.Origin) headers.Origin = 'https://megaplay.buzz';
      if (!headers['User-Agent']) {
        headers['User-Agent'] = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
      }
    } else if (u.indexOf('anipixcdn') !== -1) {
      if (!headers['User-Agent']) headers['User-Agent'] = 'okhttp/4.12.0';
    } else {
      if (!headers.Referer) headers.Referer = 'https://zokoanime.video/';
      if (!headers.Origin) headers.Origin = 'https://zokoanime.video';
      if (!headers['User-Agent']) headers['User-Agent'] = 'okhttp/4.12.0';
    }

    return headers;
  }

  function cleanSubtitleLabel(sub) {
    var label = sub && sub.label ? String(sub.label).trim() : '';
    if (label) {
      if (/english/i.test(label) && /subtitled\s+by/i.test(label)) {
        return 'English';
      }
      return label;
    }
    var lang = sub && sub.lang ? String(sub.lang).trim() : '';
    if (/^en$/i.test(lang)) return 'English';
    if (lang) return lang.toUpperCase();
    return 'English';
  }

  var AUDIO_LANG_MAP = {
    ja: { name: 'Japanese', tag: 'JPN', code: 'ja' },
    jpn: { name: 'Japanese', tag: 'JPN', code: 'ja' },
    japanese: { name: 'Japanese', tag: 'JPN', code: 'ja' },
    en: { name: 'English', tag: 'ENG', code: 'en' },
    eng: { name: 'English', tag: 'ENG', code: 'en' },
    english: { name: 'English', tag: 'ENG', code: 'en' },
    hi: { name: 'Hindi', tag: 'HIN', code: 'hi' },
    hin: { name: 'Hindi', tag: 'HIN', code: 'hi' },
    hindi: { name: 'Hindi', tag: 'HIN', code: 'hi' },
    ta: { name: 'Tamil', tag: 'TAM', code: 'ta' },
    tam: { name: 'Tamil', tag: 'TAM', code: 'ta' },
    tamil: { name: 'Tamil', tag: 'TAM', code: 'ta' },
    te: { name: 'Telugu', tag: 'TEL', code: 'te' },
    tel: { name: 'Telugu', tag: 'TEL', code: 'te' },
    telugu: { name: 'Telugu', tag: 'TEL', code: 'te' },
    ml: { name: 'Malayalam', tag: 'MAL', code: 'ml' },
    mal: { name: 'Malayalam', tag: 'MAL', code: 'ml' },
    malayalam: { name: 'Malayalam', tag: 'MAL', code: 'ml' },
    kn: { name: 'Kannada', tag: 'KAN', code: 'kn' },
    kan: { name: 'Kannada', tag: 'KAN', code: 'kn' },
    kannada: { name: 'Kannada', tag: 'KAN', code: 'kn' },
    de: { name: 'German', tag: 'DEU', code: 'de' },
    deu: { name: 'German', tag: 'DEU', code: 'de' },
    ger: { name: 'German', tag: 'DEU', code: 'de' },
    german: { name: 'German', tag: 'DEU', code: 'de' },
    fr: { name: 'French', tag: 'FRA', code: 'fr' },
    fra: { name: 'French', tag: 'FRA', code: 'fr' },
    fre: { name: 'French', tag: 'FRA', code: 'fr' },
    french: { name: 'French', tag: 'FRA', code: 'fr' },
    es: { name: 'Spanish', tag: 'SPA', code: 'es' },
    spa: { name: 'Spanish', tag: 'SPA', code: 'es' },
    spanish: { name: 'Spanish', tag: 'SPA', code: 'es' },
    pt: { name: 'Portuguese', tag: 'POR', code: 'pt' },
    por: { name: 'Portuguese', tag: 'POR', code: 'pt' },
    portuguese: { name: 'Portuguese', tag: 'POR', code: 'pt' },
    it: { name: 'Italian', tag: 'ITA', code: 'it' },
    ita: { name: 'Italian', tag: 'ITA', code: 'it' },
    italian: { name: 'Italian', tag: 'ITA', code: 'it' },
    ru: { name: 'Russian', tag: 'RUS', code: 'ru' },
    rus: { name: 'Russian', tag: 'RUS', code: 'ru' },
    russian: { name: 'Russian', tag: 'RUS', code: 'ru' },
    ar: { name: 'Arabic', tag: 'ARA', code: 'ar' },
    ara: { name: 'Arabic', tag: 'ARA', code: 'ar' },
    arabic: { name: 'Arabic', tag: 'ARA', code: 'ar' },
    ko: { name: 'Korean', tag: 'KOR', code: 'ko' },
    kor: { name: 'Korean', tag: 'KOR', code: 'ko' },
    korean: { name: 'Korean', tag: 'KOR', code: 'ko' },
    zh: { name: 'Chinese', tag: 'CHI', code: 'zh' },
    zho: { name: 'Chinese', tag: 'CHI', code: 'zh' },
    chi: { name: 'Chinese', tag: 'CHI', code: 'zh' },
    chinese: { name: 'Chinese', tag: 'CHI', code: 'zh' }
  };

  function resolveAudioMeta(rawName, rawLang) {
    var nameStr = String(rawName || '').trim();
    var langStr = String(rawLang || '').trim();
    var langKey = langStr.toLowerCase().split(/[-_]/)[0];
    var nameKey = nameStr.toLowerCase().replace(/\s*\([^)]*\)/g, '').trim();

    if (AUDIO_LANG_MAP[langKey]) return AUDIO_LANG_MAP[langKey];
    if (AUDIO_LANG_MAP[nameKey]) return AUDIO_LANG_MAP[nameKey];

    var display = nameStr || (langStr ? langStr.toUpperCase() : 'Audio');
    var tagSource = langKey || nameKey || 'AUD';
    return {
      name: display,
      tag: tagSource.slice(0, 3).toUpperCase(),
      code: langKey ? langKey.slice(0, 2) : tagSource.slice(0, 2)
    };
  }

  function resolveRelativeM3u8Url(ref, baseUrl) {
    if (!ref) return '';
    if (/^https?:\/\//i.test(ref)) return ref;
    try {
      return new URL(ref, baseUrl).href;
    } catch (_) {
      if (ref.charAt(0) === '/') {
        var originMatch = String(baseUrl || '').match(/^(https?:\/\/[^\/]+)/);
        return originMatch ? (originMatch[1] + ref) : ref;
      }
      return String(baseUrl || '').replace(/\/[^\/]*$/, '/') + ref;
    }
  }

  function parseMasterPlaylistMeta(m3u8Text, baseUrl) {
    var lines = String(m3u8Text || '').split(/\r?\n/);
    var seenTags = {};
    var audioTracks = [];
    var subs = [];
    var maxHeight = 0;

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (line.indexOf('#EXT-X-MEDIA:TYPE=AUDIO') === 0) {
        var nameMatch = line.match(/NAME="([^"]+)"/);
        var langMatch = line.match(/LANGUAGE="([^"]+)"/);
        var audioInfo = resolveAudioMeta(nameMatch ? nameMatch[1] : '', langMatch ? langMatch[1] : '');
        if (audioInfo && !seenTags[audioInfo.tag] && audioInfo.tag !== 'UND' && audioInfo.tag !== 'UNK') {
          seenTags[audioInfo.tag] = true;
          audioTracks.push(audioInfo);
        }
      } else if (line.indexOf('#EXT-X-MEDIA:TYPE=SUBTITLES') === 0) {
        var sNameMatch = line.match(/NAME="([^"]+)"/);
        var sLangMatch = line.match(/LANGUAGE="([^"]+)"/);
        var uriMatch = line.match(/URI="([^"]+)"/);
        if (uriMatch && uriMatch[1]) {
          var subUrl = resolveRelativeM3u8Url(uriMatch[1], baseUrl);
          if (/\.vtt(?:$|\?)/i.test(subUrl)) {
            subs.push({
              url: subUrl,
              lang: sLangMatch ? sLangMatch[1] : 'en',
              label: sNameMatch ? sNameMatch[1] : (sLangMatch ? sLangMatch[1] : 'Subtitle')
            });
          }
        }
      } else if (line.indexOf('#EXT-X-STREAM-INF:') === 0) {
        var resMatch = line.match(/RESOLUTION=\d+x(\d+)/i);
        if (resMatch) {
          var h = parseInt(resMatch[1], 10);
          if (h > maxHeight) maxHeight = h;
        }
      }
    }

    return {
      audioTracks: audioTracks,
      subs: subs,
      maxHeight: maxHeight
    };
  }

  function inspectMasterM3u8(url, headers) {
    if (!url || !/\.m3u8(?:$|\?)/i.test(url)) {
      return Promise.resolve(null);
    }
    return fetchWithTimeout(url, { headers: headers || {} }, 3500)
      .then(function (res) {
        if (!res || !res.ok) return null;
        return readWithTimeout(res.text(), 4000, res);
      })
      .then(function (text) {
        if (!text || text.indexOf('#EXTM3U') === -1) return null;
        return parseMasterPlaylistMeta(text, url);
      })
      .catch(function () { return null; });
  }

  function formatSubtitles(rawSubs, mediaHeaders) {
    if (!Array.isArray(rawSubs)) return [];
    var seen = {};
    var out = [];
    var subReferer = (mediaHeaders && mediaHeaders.Referer) ? mediaHeaders.Referer : ANIFAM_BASE_URL + '/';
    rawSubs.forEach(function (sub) {
      if (!sub || !sub.url || seen[sub.url]) return;
      seen[sub.url] = true;
      var name = cleanSubtitleLabel(sub);
      out.push({
        url: sub.url,
        language: sub.lang || 'en',
        name: name,
        headers: { 'User-Agent': 'okhttp/4.12.0', Referer: subReferer }
      });
    });
    return out;
  }

  function getTopQualityLabel(qualities) {
    if (!Array.isArray(qualities) || qualities.length === 0) return '1080p';
    var maxH = 0;
    qualities.forEach(function (q) {
      var h = Number(q && q.height || 0);
      if (h > maxH) maxH = h;
    });
    if (!maxH) return '1080p';
    if (maxH >= 2160) return '4K';
    return maxH + 'p';
  }

  function isPlayableMediaSource(src) {
    if (!src || !src.url) return false;
    var kind = String(src.kind || '').toLowerCase();
    if (kind === 'iframe') return false;
    var u = String(src.url).toLowerCase();
    if (u.indexOf('.m3u8') !== -1 || u.indexOf('.mp4') !== -1) return true;
    return kind === 'hls' || kind === 'mp4';
  }

  function resolvePlaySource(episodeId, track, src) {
    if (isPlayableMediaSource(src)) return Promise.resolve(src);
    if (!src || src.server_id === null || src.server_id === undefined) return Promise.resolve(null);

    return aniFamRequest('POST', 'api/v1/app/episodes/' + encodeURIComponent(episodeId) + '/resolve', {
      server_id: src.server_id,
      track: track
    }).then(function (resolved) {
      return isPlayableMediaSource(resolved) ? resolved : null;
    }).catch(function () { return null; });
  }

  function extractTrackStreams(episodeId, track, details, season, episode, isMovie) {
    return aniFamRequest('POST', 'api/v1/app/episodes/' + encodeURIComponent(episodeId) + '/play', {
      track: track
    }).then(function (playResp) {
      var sources = (playResp && Array.isArray(playResp.sources)) ? playResp.sources : [];
      if (sources.length === 0) return { streams: [], availableTracks: (playResp && playResp.tracks) || [] };

      // Prioritize direct HLS first, then try up to 1 mirror resolver (2 if direct failed) to stay gentle on rate limits
      var directSources = [];
      var resolverSources = [];
      var seenServerIds = {};

      sources.forEach(function (src) {
        if (!src) return;
        if (isPlayableMediaSource(src)) {
          directSources.push(src);
        } else if (src.server_id !== null && src.server_id !== undefined && !seenServerIds[src.server_id]) {
          seenServerIds[src.server_id] = true;
          resolverSources.push(src);
        }
      });

      var resolverPromise = Promise.resolve([]);
      if (resolverSources.length > 0) {
        resolverPromise = resolvePlaySource(episodeId, track, resolverSources[0]).then(function (first) {
          if (first) return [first];
          if (resolverSources.length > 1) {
            return resolvePlaySource(episodeId, track, resolverSources[1]).then(function (second) {
              return second ? [second] : [];
            });
          }
          return [];
        });
      }

      return resolverPromise.then(function (resolvedMirrors) {
        var validSources = directSources.concat(resolvedMirrors);
        if (validSources.length === 0) return { streams: [], availableTracks: playResp.tracks || [] };

        var epTag = !isMovie ? ('S' + String(season).padStart(2, '0') + 'E' + String(episode).padStart(2, '0')) : '';
        var titlePrefix = !isMovie ? (details.title + ' ' + epTag) : (details.title + (details.year ? ' (' + details.year + ')' : ''));
        var isDub = track === 'dub';
        var isHsub = track === 'hsub';
        var defaultLangLabel = isDub ? 'English' : 'Japanese';
        var defaultLangTag = isDub ? 'ENG · DUB' : (isHsub ? 'JPN · HARDSUB' : 'JPN · SUB');
        var defaultLangCode = isDub ? 'en' : 'ja';

        var prepared = validSources.map(function (src) {
          var headers = buildMediaHeaders(src.url, src.media_headers);
          return inspectMasterM3u8(src.url, headers).then(function (m3u8Meta) {
            return { src: src, headers: headers, m3u8Meta: m3u8Meta };
          });
        });

        return Promise.all(prepared).then(function (enrichedList) {
          // Collect fallback subtitles across resolved servers on the same track
          var trackSubs = [];
          for (var i = 0; i < enrichedList.length; i++) {
            var item = enrichedList[i];
            var rawSubs = (item.src.subtitles || []).concat((item.m3u8Meta && item.m3u8Meta.subs) || []);
            var formatted = formatSubtitles(rawSubs, item.headers);
            if (formatted.length > 0) {
              trackSubs = formatted;
              break;
            }
          }

          var seenUrls = {};
          var streams = [];

          enrichedList.forEach(function (entry) {
            var src = entry.src;
            var headers = entry.headers;
            var m3u8Meta = entry.m3u8Meta;
            var urlKey = String(src.url).split('?')[0];
            if (seenUrls[urlKey]) return;
            seenUrls[urlKey] = true;

            var rawServer = src.server ? String(src.server) : 'AniFam';
            var isPrimary = rawServer.toLowerCase() === 'anifam';
            var displayServer = isPrimary ? 'Direct' : rawServer;
            var titleServer = isPrimary ? 'AniFam' : ('AniFam ' + rawServer);

            var quality = getTopQualityLabel(src.qualities);
            if (m3u8Meta && m3u8Meta.maxHeight) {
              quality = m3u8Meta.maxHeight >= 2160 ? '4K' : (m3u8Meta.maxHeight + 'p');
            }

            var rawSubs = (src.subtitles || []).concat((m3u8Meta && m3u8Meta.subs) || []);
            var subs = formatSubtitles(rawSubs, headers);
            if (subs.length === 0 && trackSubs.length > 0) subs = trackSubs;

            var audioTracks = (m3u8Meta && Array.isArray(m3u8Meta.audioTracks)) ? m3u8Meta.audioTracks : [];
            var langLabel = defaultLangLabel;
            var langTag = defaultLangTag;
            var langCode = defaultLangCode;
            var titleAudioTag = defaultLangTag;
            var audioBonus = isDub ? 0 : 200;

            if (audioTracks.length > 1) {
              langLabel = 'Multi';
              langTag = audioTracks.map(function (a) { return a.tag; }).join(' · ');
              titleAudioTag = 'MULTI · ' + audioTracks.map(function (a) { return a.name; }).join(' · ');
              langCode = 'multi';
              audioBonus = 260;
            } else if (audioTracks.length === 1) {
              langLabel = audioTracks[0].name;
              langTag = audioTracks[0].tag + (isDub ? ' · DUB' : (isHsub ? ' · HARDSUB' : ' · SUB'));
              titleAudioTag = langTag;
              langCode = audioTracks[0].code;
              audioBonus = audioTracks[0].code === 'ja' ? 200 : 120;
            }

            var isMp4 = String(src.kind || '').toLowerCase() === 'mp4' || /\.mp4(?:$|[?#])/i.test(src.url);
            var streamBadge = audioTracks.length > 1
              ? '[MULTI] [' + langTag + ']'
              : langLabel + ' [' + langTag + ']';

            streams.push({
              name: 'AniFam | ' + displayServer + ' • ' + streamBadge + ' (' + quality + ')',
              title: titlePrefix + ' [' + titleAudioTag + '] - ' + titleServer + ' [' + quality + ']',
              url: src.url,
              quality: quality,
              size: isMovie ? '1.8 GB' : '650 MB',
              type: isMp4 ? 'mp4' : 'm3u8',
              format: isMp4 ? 'mp4' : 'hls',
              provider: 'anifam',
              language: langCode,
              headers: headers,
              subtitles: subs,
              _urlKey: urlKey,
              _rank: audioBonus + (isPrimary ? 50 : 10) + (parseInt(quality, 10) || 1080)
            });
          });

          return {
            streams: streams,
            availableTracks: Array.isArray(playResp && playResp.tracks) ? playResp.tracks : []
          };
        });
      });
    }).catch(function () { return { streams: [], availableTracks: [] }; });
  }

  /* =========================================================================
     Main Entrypoint
     ========================================================================= */

  function getStreams(tmdbId, mediaType, seasonNum, episodeNum, extraArgs) {
    var callArgs = (typeof globalThis !== 'undefined' && globalThis.__CALL_ARGS__) || {};
    var mergedExtra = Object.assign({}, callArgs, extraArgs || {});
    var cleanTmdbId = sanitizeInputId(tmdbId);
    var type = mediaType || 'movie';
    var isMovie = type === 'movie';
    var season = isMovie ? 0 : (parseInt(seasonNum, 10) || 1);
    var episode = isMovie ? 0 : (parseInt(episodeNum, 10) || 1);

    console.log('[AniFam] Querying streams for ' + type + ' ID: ' + cleanTmdbId + (isMovie ? '' : ' (S:' + season + ' E:' + episode + ')'));

    return fetchTmdbDetails(cleanTmdbId, type, mergedExtra)
      .then(function (details) {
        if (!details || !details.title || !details.isAnime) {
          return null;
        }

        return searchAniFam(details.title).then(function (items) {
          var match = findBestAniFamMatch(items, details, type);
          if (!match && details.title.indexOf(':') !== -1) {
            var shortTitle = details.title.split(':')[0].trim();
            if (shortTitle) {
              return searchAniFam(shortTitle).then(function (shortItems) {
                return { details: details, match: findBestAniFamMatch(shortItems, details, type) };
              });
            }
          }
          if (!match && details.originalTitle && details.originalTitle !== details.title) {
            return searchAniFam(details.originalTitle).then(function (origItems) {
              return { details: details, match: findBestAniFamMatch(origItems, details, type) };
            });
          }
          return { details: details, match: match };
        });
      })
      .then(function (resolved) {
        if (!resolved || !resolved.match) {
          return [];
        }

        var details = resolved.details;
        var baseId = resolved.match.id;
        var detailPromise = aniFamRequest('GET', 'api/v1/app/anime/' + encodeURIComponent(baseId));
        var seasonCtxPromise = (isMovie || season <= 1)
          ? Promise.resolve(null)
          : resolveTmdbSeasonContext(cleanTmdbId, details, season, episode);

        return Promise.all([detailPromise, seasonCtxPromise]).then(function (pair) {
          var detail = pair[0];
          var seasonCtx = pair[1];
          if (!detail || !detail.id) return [];

          if (!Array.isArray(detail.seasons) || detail.seasons.length === 0) {
            detail.seasons = [];
          }
          if (Array.isArray(detail.related)) {
            detail.related.forEach(function (related) {
              if (!related || !related.id) return;
              var relatedType = String(related.type || '').toLowerCase();
              if (relatedType && relatedType !== 'tv' && relatedType !== 'ona') return;
              var alreadyAdded = detail.seasons.some(function (entry) {
                return entry && Number(entry.id) === Number(related.id);
              });
              if (!alreadyAdded) detail.seasons.push(related);
            });
          }

          var target = resolveTargetAnimeAndEpisode(detail, season, episode, seasonCtx, type);
          return aniFamRequest('GET', 'api/v1/app/anime/' + encodeURIComponent(target.animeId) + '/episodes')
            .then(function (epRes) {
              var epList = (epRes && Array.isArray(epRes.data)) ? epRes.data : [];
              if (epList.length === 0) return [];

              var matchedEp = epList.find(function (e) {
                return e && Math.floor(Number(e.number || 0)) === Number(target.episodeNumber);
              });
              if (!matchedEp && isMovie) {
                matchedEp = epList[0];
              }
              if (!matchedEp || !matchedEp.id) return [];

              var tracks = [];
              var hasSub = matchedEp.has_sub === undefined || matchedEp.has_sub === true || matchedEp.has_sub === 1 || matchedEp.has_sub === '1' || matchedEp.has_sub === 'true';
              var hasDub = matchedEp.has_dub === true || matchedEp.has_dub === 1 || matchedEp.has_dub === '1' || matchedEp.has_dub === 'true';
              var hasHsub = matchedEp.has_hsub === true || matchedEp.has_hsub === 1 || matchedEp.has_hsub === '1' || matchedEp.has_hsub === 'true';
              if (hasSub) tracks.push('sub');
              if (hasDub) tracks.push('dub');
              if (hasHsub) tracks.push('hsub');
              if (tracks.length === 0) tracks.push('sub');

              var queriedTracks = {};
              tracks.forEach(function (t) { queriedTracks[t] = true; });

              return Promise.all(
                tracks.map(function (track) {
                  return extractTrackStreams(matchedEp.id, track, details, season, episode, isMovie);
                })
              ).then(function (groups) {
                var extraTracks = [];
                groups.forEach(function (g) {
                  if (g && Array.isArray(g.availableTracks)) {
                    g.availableTracks.forEach(function (t) {
                      var tName = String(t || '').trim();
                      if (tName && !queriedTracks[tName]) {
                        queriedTracks[tName] = true;
                        extraTracks.push(tName);
                      }
                    });
                  }
                });

                if (extraTracks.length === 0) return groups;
                return Promise.all(
                  extraTracks.map(function (track) {
                    return extractTrackStreams(matchedEp.id, track, details, season, episode, isMovie);
                  })
                ).then(function (extraGroups) {
                  return groups.concat(extraGroups);
                });
              }).then(function (allGroups) {
                var mergedByUrl = {};
                var all = [];
                allGroups.forEach(function (g) {
                  var list = (g && Array.isArray(g.streams)) ? g.streams : (Array.isArray(g) ? g : []);
                  list.forEach(function (s) {
                    var key = s._urlKey || String(s.url).split('?')[0];
                    if (mergedByUrl[key]) {
                      var existing = mergedByUrl[key];
                      if ((!existing.subtitles || existing.subtitles.length === 0) && s.subtitles && s.subtitles.length > 0) {
                        existing.subtitles = s.subtitles;
                      }
                      if ((s._rank || 0) > (existing._rank || 0)) {
                        existing.name = s.name;
                        existing.title = s.title;
                        existing.language = s.language;
                        existing._rank = s._rank;
                      }
                      return;
                    }
                    mergedByUrl[key] = s;
                    all.push(s);
                  });
                });
                all.sort(function (a, b) {
                  return (b._rank || 0) - (a._rank || 0);
                });
                return all.map(function (s) {
                  delete s._rank;
                  delete s._urlKey;
                  return s;
                });
              });
            });
        });
      })
      .catch(function (err) {
        console.error('[AniFam] Unexpected error:', err && err.message ? err.message : err);
        return [];
      });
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
})();
