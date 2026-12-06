# Apps: source

Source code for the apps whose Umbrel side is listed in the community store
https://github.com/Urmomnumber1/hermes-umbrel-store

| App | Folder | Image |
| --- | --- | --- |
| **Stocks AI**: an AI portfolio assistant with hard risk limits | [`stocks-ai/`](stocks-ai/README.md) | `ghcr.io/urmomnumber1/stocks-ai` |
| **SourTube**: YouTube and Shorts without the ads. Its own app for computers, iPhone and iPad, Android and TVs, plus the server on the Umbrel that streams to it | [`sourtube/`](sourtube/README.md) | `ghcr.io/urmomnumber1/sourtube` (server) |

GitHub Actions builds each Docker image (amd64 + arm64) when its source changes on `main`
and publishes it to GitHub's container registry.
