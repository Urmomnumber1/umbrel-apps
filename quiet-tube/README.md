# Quiet Tube

A self-hosted Umbrel app for watching YouTube and YouTube Shorts without ads. It has its own web page
(home feed, subscriptions, search, channels, playlists, comments, a Shorts swiper) and plays the plain
video streams, so there are no pre-rolls, mid-rolls, banners or promoted results. Sponsor reads inside videos
are skipped too.

Not affiliated with YouTube or Google. An unofficial player is against YouTube's terms of service; see [Caveats](#caveats).

## How it works

```
Browser (phone, laptop, TV)
   │  page + JSON + video, all from your Umbrel
   ▼
Quiet Tube (Node)
   ├─ browsing: youtubei.js ──► YouTube's own app API (feeds, search, channels, Shorts, likes, subscribe)
   ├─ streams:  yt-dlp ───────► the video's HLS stream address
   └─ proxy:    /api/px/… ────► Google's video servers (playlists rewritten, segments passed through)
```

- **No ads** because the page never loads YouTube's player or ad code; it only asks for the video itself.
- **Your account**: paste the cookies of a signed-in browser session in Settings. They are checked with YouTube,
  then stored in the app's data folder (`cookies.txt` and `account.json`, readable only by the app) and sent only to YouTube.
- **Playback does not use your account** unless a video needs it (age-restricted, members-only) or YouTube asks
  the network to sign in. This can be changed in Settings.
- **Self-updating engine**: YouTube changes often and yt-dlp follows within days. The app checks PyPI twice a day
  (and after a failed video) and installs a newer yt-dlp into the data folder, switching over only once it starts.
- **Sponsor skipping** uses the community [SponsorBlock](https://sponsor.ajay.app) list. Only the first four
  characters of a hash of the video id are sent, so the service cannot tell which video is being watched. Can be turned off.
- The stream proxy only fetches addresses this server signed itself, and only on Google's video hosts.

## Signing in

Google does not allow other apps to use its sign-in page, so signing in means giving the app a browser session's cookies:

1. On a computer, open a private (incognito) window and sign in at youtube.com.
2. Export that tab's cookies with a cookies.txt extension (for example "Get cookies.txt LOCALLY"),
   or copy the `Cookie` request header from the developer tools. A JSON export from Cookie-Editor also works.
3. Close the private window without signing out, so the browser does not replace the session.
4. Open Quiet Tube → Settings, paste the cookies (or choose the file) and press **Sign in**.

If the feed stops loading later, YouTube has expired the cookies: sign out in Settings and repeat.

## Installing on Umbrel

The app runs from a Docker image that GitHub Actions builds from this folder.

1. Merge to `main`. The **Build Quiet Tube image** workflow publishes `ghcr.io/urmomnumber1/quiet-tube:<VERSION>` (amd64 + arm64).
2. The first time, make the package public: GitHub → your profile → Packages → `quiet-tube` → Package settings → Change visibility.
3. Copy [`umbrel-store/anjalo-quiet-tube/`](umbrel-store/anjalo-quiet-tube) into the community store repo
   (https://github.com/Urmomnumber1/hermes-umbrel-store).
4. On Umbrel: App Store → Community App Stores → install **Quiet Tube**.

Umbrel's login protects the app through its app proxy. To release a new version, change `app/VERSION`, and the
`version`/`image` lines in the store's two files.

## Running locally

```bash
cd app
npm install
pip install "yt-dlp[default]"          # needs Python 3.10+
QT_DATA=./data PORT=8000 npm start     # http://localhost:8000
```

| Variable | Meaning |
| --- | --- |
| `QT_DATA` | Data folder (settings, cookies, updated yt-dlp). Default `./data`, `/data` in the image. |
| `PORT` | Port to listen on. Default `8000`. |
| `QT_YTDLP_ARGS` | Extra yt-dlp arguments, space-separated (for example `--extractor-args youtube:player_client=web_safari`). |
| `QT_NO_UPDATE=1` | Never update yt-dlp by itself. |
| `QT_YTDLP`, `QT_EXTRA_STREAM_HOSTS` | For tests and development only: a stand-in for yt-dlp, and extra hosts the proxy may fetch from. |

Tests run offline, against a pretend video host and a pretend yt-dlp:

```bash
cd app && npm test
```

## Caveats

- **Terms of service and your account.** YouTube's terms forbid unofficial players, and Google can restrict an account
  it sees used by one. A second Google account is the cautious choice. Playback itself runs without your account by default.
- **It can break.** When YouTube changes something, playback or a feed may stop until yt-dlp or youtubei.js catches up.
  The yt-dlp side heals by itself; a youtubei.js fix needs a new app version.
- **"Sign in to confirm you're not a bot".** YouTube shows this to networks it distrusts (VPNs, data centres, sometimes
  busy home connections). Signing in usually clears it.
- **Watch history is best effort.** YouTube does not always hand out what is needed to record a view from outside its own
  player. Shorts are not added to history.
- Cookies expire or get replaced by Google from time to time; then you sign in again.
- No downloads, no casting, no subtitles picker and no live chat in this version.
