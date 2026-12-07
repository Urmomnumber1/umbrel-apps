SourTube plays YouTube and Shorts without ads. The app is a window onto a **SourTube Server**, which runs on an Umbrel and streams the videos; nothing is downloaded or stored.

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

## You also need a server

The app asks once for the address of a SourTube Server, for example `umbrel.local:3418`.

- **Your own Umbrel:** add the community app store https://github.com/Urmomnumber1/hermes-umbrel-store in Umbrel's App Store and install **SourTube Server**.
- **Someone else's server:** your device has to be able to reach their Umbrel (the same home network, or a private network such as Tailscale). You then share whatever YouTube account is signed in on that server.

## Good to know

- Not affiliated with YouTube or Google. Using an unofficial player is against YouTube's terms of service.
- If the Android build was signed with a throwaway key, remove the old app before installing a newer version.
- Details: https://github.com/Urmomnumber1/umbrel-apps/tree/main/sourtube
