# Umbrel apps: source

Source code for the Umbrel apps listed in the community store
https://github.com/Urmomnumber1/hermes-umbrel-store

| App | Folder | Image |
| --- | --- | --- |
| **Stocks AI**: an AI portfolio assistant with hard risk limits | [`stocks-ai/`](stocks-ai/README.md) | `ghcr.io/urmomnumber1/stocks-ai` |
| **Quiet Tube**: YouTube and Shorts without the ads | [`quiet-tube/`](quiet-tube/README.md) | `ghcr.io/urmomnumber1/quiet-tube` |

GitHub Actions builds each app's Docker image (amd64 + arm64) when its `app/` folder changes on `main`
and publishes it to GitHub's container registry.
