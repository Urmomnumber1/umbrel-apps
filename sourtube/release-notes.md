SourTube plays YouTube and Shorts without ads. Nothing is downloaded or stored: the video is streamed straight to the screen.

## Pick the file for your device

| Device | File | How to install |
| --- | --- | --- |
| Windows | `SourTube-win.exe` | Run it. Windows warns that the publisher is unknown: choose **More info**, then **Run anyway**. |
| Mac with an Apple chip (M1 or newer) | `SourTube-mac-arm64.dmg` | Open it and drag SourTube to Applications. The first time, right-click the app and choose **Open**. |
| Mac with an Intel chip | `SourTube-mac-x64.dmg` | Same as above. |
| Linux | `SourTube-linux-x86_64.AppImage` or `SourTube-linux-amd64.deb` | Make the AppImage executable and run it, or install the `.deb`. |
| Android phone or tablet, Android TV, Google TV, Fire TV | `SourTube-android-{VERSION}.apk` | Open the file and allow the install ("install unknown apps"). On a TV, use the Downloader app or `adb install`. |
| iPhone, iPad | `SourTube-ios-{VERSION}.ipa` | It is unsigned: install it with AltStore or SideStore, which sign it with your own Apple ID. |

The apps are not signed with paid developer certificates, which is why Windows, macOS and Android warn on first install.

## What it needs

- **On a computer (Windows, Mac, Linux): nothing else.** On the first screen choose **Use this computer**. The first time, the app fetches a small helper program (yt-dlp) that finds the video streams.
- **On a phone, tablet or TV:** these cannot fetch YouTube streams by themselves, so the app asks once for the address of a SourTube server. That can be:
  - **a computer running SourTube:** in the computer app, Settings → This device → **Let my other devices use this computer** shows the address to type. The computer has to be on, on the same home network, with SourTube open;
  - **an Umbrel:** add the community app store https://github.com/Urmomnumber1/hermes-umbrel-store in Umbrel's App Store, install **SourTube Server**, and type `umbrel.local:3418`;
  - **someone else's server:** your device has to be able to reach it (the same home network, or a private network such as Tailscale). You then share whatever YouTube account is signed in there.

## New in this version

- **Original audio.** Videos always play in the voice they were made with, never an AI-translated one. Settings → Playback → *Always play the original audio* turns this off; an audio-track picker then appears under the video.
- **Playlists.** Mix playlists open, and every playlist plays in order: **Play all**, a list beside the video, previous / next, and the next video starts by itself.
- **No Umbrel needed on a computer.** The computer app can now be its own server, and share itself with your other devices.

## Good to know

- Not affiliated with YouTube or Google. Using an unofficial player is against YouTube's terms of service.
- If the Android build was signed with a throwaway key, remove the old app before installing a newer version.
- Details: https://github.com/Urmomnumber1/umbrel-apps/tree/main/sourtube
