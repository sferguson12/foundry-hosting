# Getting Started

## Required

- **Node.js 24 or newer** (includes npm): [download](https://nodejs.org/). A version manager is optional: [nvm](https://github.com/nvm-sh/nvm) or [nvm-windows](https://github.com/coreybutler/nvm-windows).
- **Google Cloud CLI (`gcloud`)**: [install](https://cloud.google.com/sdk/docs/install).
- **`tar`** on PATH. Windows also requires **PowerShell 7** (`pwsh`): [install](https://learn.microsoft.com/powershell/scripting/install/installing-powershell-on-windows).
- **Google Cloud account and an existing GCP project with billing enabled.**
- **gcloud CLI authentication** for an identity with the project and billing permissions described in [State Foundation](docs/state-foundation.md#prerequisites-and-local-configuration).
- **Foundry VTT license credentials** to activate the hosted server.

OpenTofu does not need a separate installation; the repository includes an installer.

## Optional

- **Custom DNS domain**: needed for the project’s public domain names; otherwise DNS delegation is not required to work on the infrastructure foundation.
- **Discord incoming webhook**: needed only for optional idle notifications.
