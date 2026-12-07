# SourTube

An app for watching YouTube and YouTube Shorts without ads. It has its own interface (home feed, subscriptions,
search, channels, playlists, comments, a Shorts swiper) and plays the plain video streams, so there are no pre-rolls,
mid-rolls, banners or promoted results. Sponsor reads inside videos are skipped too.

**Nothing is downloaded.** Video is streamed: it passes from YouTube through the SourTube server to the screen and
is never written to a file, on the Umbrel or on the device.

Not affiliated with YouTube or Google. An unofficial player is against YouTube's terms of service; see [Caveats](#caveats).

## The parts

```
 computer         iPhone / iPad      Android phone      TV (Android TV, Google TV,
 (Windows, Mac,   app                or tablet app      Fire TV app; Apple TV by
  Linux app)                                             AirPlay; any TV browser)
     │                 │                  │                      │
     └─────────────────┴────────┬─────────┴──────────────────────┘
                                ▼
        SourTube Server (runs on your Umbrel)
           ├─ browsing: youtubei.js ──► YouTube's own app API (feeds, search, Shorts, likes, subscribe)
           ├─ streams:  yt-dlp ───────► the address of the video's HLS stream (never the video itself)
           └─ relay:    /api/px/… ────► Google's video servers, piped straight to the app
```

| Folder | What it is |
| --- | --- |
| [`desktop/`](desktop) | The SourTube app for Windows, macOS and Linux (Electron). A window onto your server; it asks for the server's address once. |
| [`android/`](android) | The SourTube app for Android phones and tablets, and for TVs: Android TV, Google TV and Fire TV (one `.apk`, about 50 KB, no libraries). |
| [`ios/`](ios) | The SourTube app for iPhone and iPad (Swift, built with XcodeGen like Sour Player TV). |
| [`server/`](server) | SourTube Server: the streaming engine and the interface (Node). Runs on the Umbrel as a Docker container. |
| [`tests/`](tests) | Offline tests for the server. |
| [`umbrel-store/`](umbrel-store) | The files that list SourTube Server in the community app store. |

Phones and TVs cannot fetch YouTube streams by themselves, which is why the engine lives on the Umbrel and every
device connects to it. Your YouTube sign-in is also set up there once, for all devices. Every app is the same thing:
a window that asks once for the server's address (the connect screen in `desktop/connect.html` is shared by all
of them) and then shows the server's interface. Settings → This device → **Connect to a different server** changes it.

## How "streaming, not downloading" is kept

- yt-dlp is only ever run with `-J` (describe the video). It returns stream addresses; it is never asked to download.
- The relay pipes each piece of video from Google to the app as it arrives. There are no temporary files.
- Every relayed response is marked `no-store`, so browsers and the phone and TV apps do not keep it either, and the
  desktop app runs with its disk cache switched off. The apps themselves store one thing: the server's address.
- The data folder holds only settings, your saved sign-in, and yt-dlp itself (a few MB). A test checks this.

## Installing

### 1. The server, on your Umbrel

1. Merge to `main`. The **SourTube server** workflow publishes `ghcr.io/urmomnumber1/sourtube:<VERSION>` (amd64 + arm64).
2. The first time, make the package public: GitHub → your profile → Packages → `sourtube` → Package settings → Change visibility.
3. Copy [`umbrel-store/anjalo-sourtube/`](umbrel-store/anjalo-sourtube) into the community store repo
   (https://github.com/Urmomnumber1/hermes-umbrel-store).
4. On Umbrel: App Store → Community App Stores → install **SourTube Server**. It listens on port `3418`.

Umbrel's login protects the server through its app proxy.

### Where to get the apps

Everything is on the releases page, which anyone can download from without a GitHub account:
https://github.com/Urmomnumber1/umbrel-apps/releases

To publish a version there, run the **SourTube release** workflow (Actions → SourTube release → Run workflow).
It builds the apps for every device and attaches them to a release named after `server/VERSION`. Between
releases, each build workflow also keeps its result under the run's Artifacts (those need a GitHub sign-in).

### 2. The app, on a computer

Download the installer for your system (`.exe`, `.dmg`, `.AppImage` or `.deb`). On first start, type your Umbrel's address, for example `umbrel.local:3418`.
If Umbrel asks for its password inside the window, enter it once.

The builds are not signed with paid developer certificates (the same as Sour Player), so Windows and macOS warn on
first launch.

### 3. On an Android phone or tablet

Download `SourTube-android-<version>.apk` onto the phone, open it and allow the install ("install unknown apps"). On first start,
type your Umbrel's address.

Without a signing key in the repository the `.apk` is signed with a throwaway key: it installs and works, but to
install a newer build you first have to remove the old app. To avoid that, add the secrets `SOUR_KEYSTORE`
(a `.p12` key store, base64) and `SOUR_KEYSTORE_PASSWORD` to this repository (key alias `sour`, the same ones Sour
Player uses).

### 4. On an iPhone or iPad

`SourTube-ios-<version>.ipa` is unsigned. Install it with
AltStore or SideStore, which sign it with your own Apple ID (the same way as Sour Player). The first time you
connect, iOS asks whether SourTube may find devices on your local network: allow it, then tap Connect again.

The video player's own buttons give you full screen, picture-in-picture and AirPlay.

### 5. On a TV

- **Android TV, Google TV, Fire TV**: install the same `.apk` as for Android phones (for example with the
  "Downloader" app, or `adb install`). It appears on the TV's home screen and turns on **TV remote mode** by itself:
  the arrow buttons move around, OK opens, Back goes back. While a video plays, left and right jump 10 seconds
  and OK pauses; down shows the title, the buttons and the next videos. In Shorts, up and down change the Short,
  OK pauses and right turns the sound on or off.
- **Apple TV**: play a video in the iPhone or iPad app (or in Safari on a Mac) and use the AirPlay button of the
  player. There is no separate Apple TV app: Apple TV cannot show web pages, so it would have to be a second,
  fully native app, and putting it on an Apple TV needs a Mac or a paid Apple developer account.
- **Any other smart TV with a browser** (Samsung, LG, a games console): open `http://umbrel.local:3418` in it.
  TV remote mode turns on by itself on most of them; otherwise switch it on under Settings → This device.

### Without installing anything

Open `http://umbrel.local:3418` in any browser. On a phone, **Add to Home Screen** makes it open full-screen from
its own icon.

## Signing in to YouTube

Google does not allow other apps to use its sign-in page, so signing in means giving the server a browser session's cookies:

1. On a computer, open a private (incognito) window and sign in at youtube.com.
2. Export that tab's cookies with a cookies.txt extension (for example "Get cookies.txt LOCALLY"),
   or copy the `Cookie` request header from the developer tools. A JSON export from Cookie-Editor also works.
3. Close the private window without signing out, so the browser does not replace the session.
4. In SourTube → Settings, paste the cookies (or choose the file) and press **Sign in**.

The cookies are checked with YouTube, then stored in the server's data folder (`cookies.txt` and `account.json`,
readable only by the server) and sent only to YouTube. Playback does not use your account unless a video needs it
(age-restricted, members-only) or YouTube asks the network to sign in; this can be changed in Settings.
If the feed stops loading later, YouTube has expired the cookies: sign out in Settings and repeat.

## Other things it does

- **Self-updating engine**: YouTube changes often and yt-dlp follows within days. The server checks PyPI twice a day
  (and after a failed video) and installs a newer yt-dlp into the data folder, switching over only once it starts.
- **Sponsor skipping** uses the community [SponsorBlock](https://sponsor.ajay.app) list. Only the first four
  characters of a hash of the video id are sent, so the service cannot tell which video is being watched. Can be turned off.
- The relay only fetches addresses the server signed itself, and only on Google's video hosts.

## Working on it

```bash
# server
cd server
npm install
pip install "yt-dlp[default]"          # needs Python 3.10+
ST_DATA=./data PORT=8000 npm start     # http://localhost:8000
npm test                               # offline: a pretend video host and a pretend yt-dlp

# desktop app
cd desktop
npm install
npm start                              # then connect it to localhost:8000
npm test
npm run package                        # installers for the system you are on, in dist/

# Android / TV app (needs a JDK 17+ and the Android SDK; ANDROID_HOME points at it)
cd android
./gradlew testReleaseUnitTest lintRelease assembleRelease   # app/build/outputs/apk/release/app-release.apk

# iPhone / iPad app (on a Mac with Xcode)
cd ios
brew install xcodegen && xcodegen generate && open SourTube.xcodeproj
```

TV remote mode can be tried in any desktop browser: turn it on under Settings → This device and use the arrow keys.

| Server variable | Meaning |
| --- | --- |
| `ST_DATA` | Data folder (settings, cookies, updated yt-dlp). Default `./data`, `/data` in the image. |
| `PORT` | Port to listen on. Default `8000`. |
| `ST_YTDLP_ARGS` | Extra yt-dlp arguments, space-separated (for example `--extractor-args youtube:player_client=web_safari`). |
| `ST_NO_UPDATE=1` | Never update yt-dlp by itself. |
| `ST_YTDLP`, `ST_EXTRA_STREAM_HOSTS` | For tests and development only: a stand-in for yt-dlp, and extra hosts the relay may fetch from. |

To release a new server version, change `server/VERSION`, and the `version`/`image` lines in the store's two files.
The Android and iPhone apps take their version from `server/VERSION` too; for the computer app, change `version`
in `desktop/package.json`.

## Caveats

- **Terms of service and your account.** YouTube's terms forbid unofficial players, and Google can restrict an account
  it sees used by one. A second Google account is the cautious choice. Playback itself runs without your account by default.
- **It can break.** When YouTube changes something, playback or a feed may stop until yt-dlp or youtubei.js catches up.
  The yt-dlp side heals by itself; a youtubei.js fix needs a new server version.
- **"Sign in to confirm you're not a bot".** YouTube shows this to networks it distrusts (VPNs, data centres, sometimes
  busy home connections). Signing in usually clears it.
- **Watch history is best effort.** YouTube does not always hand out what is needed to record a view from outside its own
  player. Shorts are not added to history.
- **Away from home** the app only works if the device can reach the Umbrel (for example over Tailscale).
- Cookies expire or get replaced by Google from time to time; then you sign in again.
- No Chromecast, no subtitles picker and no live chat in this version. AirPlay works from Apple devices only.
- The phone and TV apps reach the server over plain `http` on your home network (or Tailscale), like a browser would.
