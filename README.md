# Video Download

**Detect and download videos from the page you are viewing, with one tap. Built for Chromium-based browsers and Firefox (128+). Everything runs on your device.**

By latervipro · Free · [GitHub](https://github.com/Hmm-25/Video-Download) · [Discord community](https://discord.gg/Q4b7mEyHD8) · [Tiếng Việt](README.vi.md)

![Popup](assets/screenshots/1-popup.png)

## Features
- A small download icon pinned to the corner of **every visible video** (it follows the video as you scroll), plus a progress panel (percentage, speed, size, time left). Pause, resume, cancel and retry.
- **Direct files** (MP4 / WebM / MKV) with parallel Range downloads when the server allows it.
- **HLS** (VOD; AES-128, fMP4, separate audio) and **DASH without DRM**, merged into one MP4 or MKV without re-encoding when it is safe.
- **Telegram Web** (`web`, `webk`, `webz.telegram.org`): download one media item or everything in a chat, skip duplicates, refuse a download whose duration does not match the message.
- Vietnamese and English interface (follows the browser by default).
- **Copy error** button (popup, in-page panel, Telegram panel) builds a full report to paste into an issue.
- No account, no ads, no analytics. See [PRIVACY.md](PRIVACY.md).

## What it does not do
No DRM (Widevine, FairPlay, PlayReady), paywall, login or expired-token bypass. No live streams, no transcoding, no `blob:`/MSE-only players, no local or private network addresses. Only download content you have the right to download.

| Source | Supported |
|---|---|
| MP4 / WebM / MKV direct | Yes |
| HLS VOD (AES-128, fMP4, `BYTERANGE`, separate audio) | Yes |
| DASH without DRM (several Periods: you choose) | Yes |
| Telegram Web | Yes |
| Live streams, DRM / SAMPLE-AES / CENC | No (reason shown; no broken file) |
| Transcoding | No |

## Install
**Firefox (desktop and Android):** install from [Firefox Add-ons](https://addons.mozilla.org/addon/video-download-latervipro/). The `.xpi` built by `scripts/build.sh` is unsigned and is only for submission or temporary loading in `about:debugging`. Firefox support is not yet verified on real devices.

**Chrome / Edge / Chromium:** download `video-download-<version>.zip` from [Releases](https://github.com/Hmm-25/Video-Download/releases), unzip it to a folder you will keep, open `chrome://extensions`, turn on *Developer mode*, choose *Load unpacked* and select the folder that contains `manifest.json`.

**Kiwi Browser (Android):** open `kiwi://extensions`, turn on *Developer mode*, choose *+ (from .zip/.crx/.user.js)* and select the zip.

**Build it yourself:** `bash scripts/build.sh` creates `dist/` (needs `zip` and `python3`).

## Use
Open a page with a video and play it for a few seconds. A small download icon appears in the corner of the video (grey = cannot download yet; tap to see why). Tap it. The first time, you choose a language and accept the [terms of use](ui/terms.html). Click the extension icon to list every source on the tab, pick a quality, and see your tasks.

![First-run dialog](assets/screenshots/2-first-run-dialog.png) ![Progress](assets/screenshots/3-progress.png) ![Telegram Web panel](assets/screenshots/4-telegram.png)

Screenshots were taken in Chromium against a local test page.

## Permissions
| Permission | Why |
|---|---|
| `webRequest` | Recognize video and playlist responses. |
| HTTP/HTTPS host access (all sites) | Find videos on whichever site you open and request the media. |
| `downloads` | Ask the browser to save files and track progress. |
| `declarativeNetRequestWithHostAccess` | Set `Referer`/`Origin` some servers require; block redirects to local or private addresses. |
| `storage` | Settings, language, terms acceptance, history, task state. |

## Notes
- Free space of about **twice** the video size is needed while saving (temporary parts plus the saved file).
- If the browser stops the extension, tasks become *paused* and can resume when the data already downloaded is still usable.
- History keeps file name, format, size, domain and status, never full URLs, cookies or tokens.

## Testing status
| Platform | Status |
|---|---|
| Chromium (headless, automated + simulated; 86 unit checks and four end-to-end suites pass) | Verified in simulation |
| Chrome / Edge desktop, real device | Not yet verified |
| Kiwi Browser, Chrome Android | Not yet verified |
| Firefox desktop, Firefox for Android | Not yet verified on real devices |
| Telegram Web (only a mock page was used) | Not yet verified on the real site |

Details and commands: [docs/TESTING.md](docs/TESTING.md). Reports from real devices are welcome.

## Contributing, security, support
[CONTRIBUTING.md](CONTRIBUTING.md) · [SECURITY.md](SECURITY.md) · [CHANGELOG.md](CHANGELOG.md) · [Discord](https://discord.gg/Q4b7mEyHD8)

## License
Free to use, copy, modify and republish publicly **if you credit the source** (the author's name and a link to this project). See [LICENSE](LICENSE). Provided "AS IS", without warranty.
