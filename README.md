# 🎬 All-in-One Nuvio Provider Repository

Official Community Scraper & Provider Repository for **[Nuvio Mobile](https://github.com/NuvioMedia/NuvioMobile)** (Android / iOS / TV).

Provides high-speed **Castle VIP** (AES-128 Decrypted), **NetMirror Net77** (Multi-OTT Adaptive HLS), **Bingr** (Multi-Source Streaming), **MovieBox** (4K/1080p Direct MP4 & DASH), **AniFam** (1080p Sub & Dub Anime HLS), **RiveStream** (Multi-Server 4K/1080p HLS & MP4), and **Streamrip** (Direct R2 & Drive 4K/1080p MKV Downloads) with full **Multi-Audio (Hindi, English, Tamil, Telugu, Japanese, etc.)** in up to 4K, 1080p, 720p, and 480p.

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

## 📦 Included Providers (v1.9.0)

| Provider | ID | Description | Audio / Quality |
| :--- | :--- | :--- | :--- |
| **🏰 Castle VIP Streams** | `castle` | Direct Castle VIP streams with local AES-128 decryption | Hindi, English, Tamil, Telugu (1080p, 720p) |
| **🌐 NetMirror (Net77)** | `net77` | Multi-OTT master HLS streams from Netflix, Prime & Hotstar | Multi-Audio (Hindi, English, Tamil, Telugu, etc.) |
| **⚡ Bingr Multi-Source** | `bingr` | Aggregated streams from Vidbolt, Punkflix, Flikhub, Filmu | Multi-Audio & Subtitles (1080p, 720p) |
| **🎬 MovieBox Streams** | `moviebox` | Direct MovieBox MP4 & DASH streams for movies, series & anime | Multi-Audio & Subtitles (4K, 1080p, 720p, 480p) |
| **⛩️ AniFam Anime** | `anifam` | Direct AniFam adaptive HLS streams for anime series & movies | Japanese Sub & English Dub (1080p, 720p) |
| **🌊 RiveStream Multi** | `rivestream` | Multi-server direct HLS & MP4 streams with RezeSubs/provider VTTs | Multi-Audio & Subtitles (4K, 1080p, 720p) |
| **📦 Streamrip Direct** | `streamrip` | Direct Cloudflare R2 & Drive MKV/MP4 downloads for movies, series & anime | Multi-Audio (4K, 1080p, 720p, 480p) |

---

## 🛠️ Testing Providers Locally

Run the test script with Node.js:
```bash
node test-plugin.js
```
