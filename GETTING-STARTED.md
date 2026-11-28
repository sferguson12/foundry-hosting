# Getting Started

## What You Need

- **Node.js 24 or newer** (includes npm): [download](https://nodejs.org/). A version manager is optional: [nvm](https://github.com/nvm-sh/nvm) or [nvm-windows](https://github.com/coreybutler/nvm-windows).
- **Google Cloud CLI (`gcloud`)**: [install](https://cloud.google.com/sdk/docs/install).
- **`tar`** on PATH. Windows also requires **PowerShell 7** (`pwsh`): [install](https://learn.microsoft.com/powershell/scripting/install/installing-powershell-on-windows).
- **Google Cloud account**, an existing project with billing enabled, and `gcloud` authentication for an identity with the permissions in [State Foundation](docs/state-foundation.md#prerequisites-and-local-configuration).
- **Foundry VTT website username/password and license key**, plus a Foundry setup administrator password.

OpenTofu does not need a separate installation; the repository includes an installer.

## Deploy and Start Foundry

1. Copy `.env.example` to `.env`. Set `GCP_PROJECT_ID`, `GCP_REGION`, `GCP_MACHINE_TYPE`, and `BASE_DOMAIN`. Keep the supplied Foundry image and version pins unless intentionally selecting another supported release. Leave `FOUNDRY_SECRET_VERSION` empty for the initial infrastructure deployment.
2. Authenticate and prepare the local deployment tools:

   ```sh
   gcloud auth login
   npm run tools:install
   ```

3. Bootstrap remote state and deploy the infrastructure:

   ```sh
   npm run infra:check
   npm run infra:bootstrap
   npm run infra:init
   npm run infra:plan
   npm run infra:apply
   npm run infra:verify
   npm run infra:details
   ```

4. In the Secret Manager console link printed by `infra:details`, open the `foundry-credentials` secret and add one version containing this JSON. Replace each placeholder with its private value; the admin key is the password used for Foundry setup.

   ```json
   {
     "foundry_username": "<Foundry website username or email>",
     "foundry_password": "<Foundry website password>",
     "foundry_license_key": "<Foundry license key>",
     "foundry_admin_key": "<Foundry setup administrator password>"
   }
   ```

   Enter valid JSON and escape any quotes or backslashes in values. Keep the secret out of `.env`, source files, and command arguments. Note the new version's **numeric version number**.

5. Set `FOUNDRY_SECRET_VERSION` in `.env` to that number, then activate the VM:

   ```sh
   npm run infra:plan
   npm run infra:apply
   npm run infra:verify
   ```

   Applying this change starts the VM. Startup retrieves the secret and launches Foundry. See [Hosting Runtime](docs/hosting-runtime.md) for operational details.

## Optional

- **Custom DNS for public HTTPS access.** A base-domain value is needed in `.env`; control of that domain is only needed to publish the game hostnames. After provisioning, `npm run infra:details` prints the Cloud DNS nameservers for `vtt.<BASE_DOMAIN>`. At your existing DNS provider, add NS records for the **`vtt` subdomain** using all the nameservers shown. This delegates only that subdomain; keep the parent domain at its current provider. Do not manually create A records: when the VM starts, it updates `vtt.<BASE_DOMAIN>` and `game.vtt.<BASE_DOMAIN>` to its current IP. After delegation propagates, allow DNS and HTTPS to become ready, then open `https://game.vtt.<BASE_DOMAIN>`. Without delegation, the VM can run but the public hostnames and HTTPS will not work.
- **Discord incoming webhook** for periodic status updates and resource alerts. Add the webhook URL as a version of the `foundry-idle-discord-webhook` secret, then set `IDLE_DISCORD_WEBHOOK_SECRET_VERSION` in `.env` to its numeric version. Leave it empty to disable notifications. See [Hosting Infrastructure](docs/hosting-infrastructure.md#configure-the-discord-webhook-secret).

## Migrating an Existing World

If you already host Foundry elsewhere, export or back up your worlds using your current provider's instructions, then restore them to this server. Migrate asset files separately, reinstall the required systems and modules, and update world references when moved assets receive new URLs (for example, Forge CDN assets moved to this server). Verify the world, modules, and assets before cancelling the existing hosting. The exact steps depend on your current provider and Foundry version.
