# 🎬 All-in-One Nuvio Provider Repository

Official Community Scraper & Provider Repository for **[Nuvio Mobile](https://github.com/NuvioMedia/NuvioMobile)** (Android / iOS / TV).

Provides high-speed **Castle VIP** (AES-128 Decrypted), **NetMirror Net77** (Multi-OTT Adaptive HLS), **Bingr** (Multi-Source Streaming), **MovieBox** (MP4 playback/download & DASH), **AniFam** (Sub & Dub Anime HLS), **RiveStream** (Multi-Server HLS & MP4 playback/download), **Streamrip** (Direct R2 & Drive MKV/MP4 playback/download), **Vidbox** (`vidbox.ac` Multi-Audio HLS & direct MKV/MP4 download), and **HiStream** (`histream.lol` Direct R2 MKV/MP4 playback/download featuring Hindi, Dual-Audio & Indian shows) with full **Multi-Audio (Hindi, English, Tamil, Telugu, Japanese, etc.)** in up to 4K, 1080p, 720p, and 480p.

---

## 🚀 How to Add this Repository in Nuvio

1. Open the **Nuvio** app on your phone, TV, or desktop.
2. Go to **Settings ⚙️** ➡️ **Local Scrapers** (or **Content & Discovery** ➡️ **Plugins**).
3. Select **Add Repository** (or **Add Plugin**).
4. Paste your GitHub Raw URL:
   ```text
   https://raw.githubusercontent.com/flix-dlp/All-in-One-Nuvio/main/manifest.json
   ```
5. Click **Add / Sync** and enable the providers!

---

## 📦 Included Providers (v2.2.1 — 22 Nuvio Providers / 27 Vega Providers)

| Provider | ID | Description | Audio / Quality |
| :--- | :--- | :--- | :--- |
| **🏰 Castle VIP Streams** | `castle` | Direct Castle VIP streams with local AES-128 decryption | Hindi, English, Tamil, Telugu (1080p, 720p) |
| **🌐 NetMirror (Net77)** | `net77` | Multi-OTT master HLS streams from Netflix, Prime & Hotstar | Multi-Audio (Hindi, English, Tamil, Telugu, etc.) |
| **⚡ Bingr Multi-Source** | `bingr` | Aggregated streams from Vidbolt, Punkflix, Flikhub, Filmu | Multi-Audio & Subtitles (1080p, 720p) |
| **🎬 MovieBox Streams** | `moviebox` | Full-length `play/v2` MP4 playback/download & DASH streams (filters out 15m preview clips) | Multi-Audio & Subtitles (1080p, 720p, 480p, 360p) |
| **⛩️ AniFam Anime** | `anifam` | Direct AniFam adaptive HLS streams for anime series & movies | Japanese Sub & English Dub (1080p, 720p) |
| **🌊 RiveStream Multi** | `rivestream` | Multi-server HLS playback and MP4 playback/download with RezeSubs/provider VTTs | Multi-Audio & Subtitles (4K, 1080p, 720p) |
| **📦 Streamrip Direct** | `streamrip` | Direct Cloudflare R2 & Drive MKV/MP4 playback and downloads for movies, series & anime | Multi-Audio (4K, 1080p, 720p, 480p) |
| **🎥 Vidbox Multi-Source** | `vidbox` | Direct `vidbox.ac` multi-audio HLS streams and downloadable MKV/MP4 files for movies, TV shows & anime | Hindi, English, Tamil, Telugu, Multi-Audio & Subtitles |
| **🍿 HiStream Direct & Hindi** | `histream` | Direct Cloudflare R2 MKV/MP4 playback and downloads for movies, series, anime & Indian shows (Bigg Boss) | Hindi, Dual Audio, English, Tamil, Telugu & Subtitles |
| **📁 111477 Direct (.mkv)** | `111477` | Direct 4K/1080p/720p MKV & MP4 streams for movies & TV series | English / Multi |
| **🎞️ 4KHDHub Direct** | `4khdhub` | Direct MKV streams via HubCloud (CF Storage R2, CF Worker, Pixeldrain) | Hindi, English, Multi-Audio (4K, 1080p, 720p) |
| **🍿 Vegamovies Direct** | `vegamovies` | Dual-Audio MKV streams via HubCloud (CF Storage R2, CF Worker, Pixeldrain) | Hindi, English, Multi-Audio (480p–4K) |
| **💾 MoviesDrive Direct** | `moviesdrive` | Dual-Audio MKV streams via HubCloud (CF Storage R2, CF Worker, Pixeldrain) | Hindi, English, Multi-Audio (480p–4K) |
| **🐉 RareAnimes Hindi** | `rareanimes` | Hindi-dubbed & Multi-Audio anime MKV via Cloudflare R2 / HubCloud | Hindi, Japanese, English, Tamil, Telugu |
| **🎬 MoviezWap South** | `moviezwap` | Direct MP4 playback & downloads for South Indian movies | Telugu, Tamil, Hindi |
| **💖 KissKh K-Drama** | `kisskh` | K-Drama, Asian Drama & anime HLS/MP4 streams with subtitles | Korean, Chinese, Japanese, Thai, English |
| **🎭 DramaCool Asian** | `dramacool` | K-Drama & Asian Drama adaptive HLS streams (VidBasic AES) | Korean, Chinese, Japanese, Thai, English |
| **⚔️ KickAssAnime** | `kickassanime` | Sub & Dub anime adaptive HLS streams with subtitles | Japanese, English |
| **🌸 Anikoto Anime** | `anikoto` | Sub & Dub anime adaptive HLS streams (MegaPlay AES-256-CBC) | Japanese, English, Multi |
| **🌍 AnimeWorld Hindi** | `animeworld` | Hindi & Multi-Audio anime HLS streams (ZephyrFlick & AbyssPlayer) | Hindi, Tamil, Telugu, Japanese, English |
| **🧸 Kartoons2 Hindi** | `kartoons2` | Hindi cartoons & anime (Doraemon, Shin Chan, Pokemon, Ben 10) | Hindi, English |
| **🏛️ Internet Archive** | `internetarchive` | Public domain & open-licensed classic movies/TV up to 1080p with subtitles | English / Multi |

---

## 🛠️ Testing Providers Locally

Run the test script with Node.js:
```bash
node test-plugin.js
```

---

## 📺 Live TV & XMLTV EPG

Live TV playlists and merged XMLTV EPG metadata live in [livetv/](livetv/):

- **Playlists & EPG Config:** [livetv/playlists.json](livetv/playlists.json)
- **Merged XMLTV EPG:** [livetv/epg-merged.xml.gz](livetv/epg-merged.xml.gz) (1,437 channels, 60,067 deduplicated programmes with normalized JioTV/ZEE5/SunNXT CDN icons & `catchup-id` support)
- **Extracted Sources & CDNs:** [livetv/epg-sources.json](livetv/epg-sources.json)
- **Channel Directory (`tvg-id` lookup):** [livetv/epg-channels.json](livetv/epg-channels.json)

### Live Upstream EPG URLs (`tsneh-tvepg.vercel.app`)

| Source | URL | Coverage |
| :--- | :--- | :--- |
| **TS AIO OTT EPG** | `https://avkb.short.gy/epg.xml.gz` | JioTV, ZEE5, Tata Play, Sun NXT, SonyLIV |
| **JioTV (2 Days + Catch-Up)** | `https://avkb.short.gy/jioepg.xml.gz` | JioTV channels (`catchup-id` enabled) |
| **Tata Play (2 Days + Catch-Up)** | `https://avkb.short.gy/tsepg.xml.gz` | Tata Play channels (`catchup-id` enabled) |

### Refresh / Re-Merge Local EPG Files

Place updated `epg.xml.gz` and `epg (1).xml.gz` in the repository root and run:
```bash
python3 livetv/merge_epg.py
```

---

## 📺 Nuvio TV Web Portal (Rust + Live Channels + XMLTV EPG)

Run the dedicated TV Channels & EPG portal locally (pure Rust server, zero TMDB, 1,437 TV channels, live M3U matching, HLS proxy & custom M3U import):

```bash
cargo run --release --offline -- --port 3000
```

Then open **http://localhost:3000** in your browser.

---

## 🌐 Stremio Addon (Cloudflare Workers Free Tier)

Want to use all **9 providers + HiStream Indian/Bigg Boss Catalog** as Stremio Addon HTTP URLs hosted free on Cloudflare Workers (or locally via Node)? See **[stremio-addon/README.md](stremio-addon/README.md)** for the 6 Free-tier-safe addon packs and one-step deployment guide.
