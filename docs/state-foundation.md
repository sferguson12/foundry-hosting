# State Foundation Implementation

This implementation establishes GCS remote state and an OpenTofu configuration that verifies the target project and derives the game hostnames. It provides the foundation for subsequent hosting provisioning. See the [project design](design.md) for architectural requirements.

## Prerequisites and Local Configuration

- Node.js 24 or newer, Google Cloud CLI, and `tar` on PATH. Windows also requires PowerShell 7 (`pwsh`) to invoke the installed Google Cloud CLI launcher.
- An existing GCP project with billing enabled and permission to read project metadata and billing status.
- Bootstrap permissions to list and enable services, and list, create, read, and update Cloud Storage buckets in the target project. Bootstrap does not grant IAM roles or change billing accounts. Subsequent OpenTofu commands require project metadata access and Storage Object Admin permissions on the state bucket for state and lock objects; the wrapper also reads bucket metadata and billing status.
- A Google Cloud CLI sign-in for the intended deployment identity. Run `gcloud auth login` if needed and complete the browser authentication manually.

Copy [.env.example](../.env.example) to a repository-root `.env` file and configure:

| Setting                               | Meaning                                                                                                               |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `GCP_PROJECT_ID`                      | Existing target GCP project ID, rather than its display name or numeric project number                                |
| `GCP_REGION`                          | Single region for hosting, state storage, and the credential secret; template value `us-central1`; VM zone is derived |
| `GCP_MACHINE_TYPE`                    | Required VM sizing; template value `e2-custom-2-4096`; review costs before changing                                   |
| `BASE_DOMAIN`                         | Base DNS domain, such as `example.com`, used to derive `vtt.example.com` and `game.vtt.example.com`                   |
| `FOUNDRY_IMAGE_TAG`                   | Exact three-part Felddy Foundry 14 image tag; floating tags are rejected                                              |
| `FOUNDRY_VERSION`                     | Exact two-part Foundry 14 application release supplied to the container                                               |
| `FOUNDRY_SECRET_VERSION`              | Numeric Secret Manager version to activate the runtime; empty keeps the VM stopped                                    |
| `IDLE_DISCORD_WEBHOOK_SECRET_VERSION` | Numeric Secret Manager version containing the Discord webhook URL; empty disables Discord notifications               |
| `IDLE_TIMEOUT_MINUTES`                | Whole-minute idle duration before a Discord notification; 1–1440, default 30                                          |
| `MONITOR_DISK_THRESHOLD_PERCENT`      | Root filesystem use threshold; 1–100, default 80 percent                                                              |
| `MONITOR_CPU_THRESHOLD_PERCENT`       | Host CPU use threshold; 1–100, default 85 percent                                                                     |
| `MONITOR_NETWORK_THRESHOLD_MBPS`      | Incoming or outgoing throughput threshold; 1–100000, default 50 Mbps                                                  |

Scripts read `.env` directly using Node.js's dotenv parser. They do not execute its contents, load `.env.local`, or change the CLI's default project. Keep actual project and domain settings local.

## Install and Check

Run commands from the repository root:

```sh
npm run tools:install
npm test
npm run infra:check
```

The installer downloads OpenTofu 1.13.10 from its official GitHub release, verifies the archive against the published SHA-256 checksum, and extracts it under `infrastructure/.tools/opentofu/`. The archive and local binary are excluded from version control. No npm dependencies are required. Alternatively, install a compatible OpenTofu 1.13 release on PATH.

The check verifies the active Google Cloud CLI account, configured project identity, active project lifecycle, and enabled billing. Missing authentication requires a manual browser sign-in. Billing and insufficient IAM permissions must be addressed by an authorized administrator.

## Bootstrap Remote State

```sh
npm run infra:bootstrap
npm run infra:init
npm run infra:fmt
npm run infra:validate
```

Bootstrap enables `storage.googleapis.com` if necessary, resolves the project number from GCP, and creates `foundry-tofu-state-<resolved-project-number>-<region>` in `GCP_REGION`. It enables uniform bucket-level access, public access prevention, and object versioning. Existing bucket ownership and location must match the configuration before updates are made.

The bucket uses the Standard storage class and incurs storage and operation charges. This storage class is separate from the VM's Standard Network Service Tier; see the [networking design](design.md#dns-and-player-access). State versions and soft-deleted objects can accumulate; retention and cleanup policy changes should preserve recovery requirements. The bucket uses the target project's inherited IAM permissions. Bootstrap adds no public or additional identity grants; deployment administrators must review inherited access and grant other deployment identities only the required bucket permissions.

The state bucket is bootstrapped through Google Cloud CLI and remains outside the OpenTofu resource lifecycle. This permits creation before backend initialization and prevents a normal OpenTofu destroy from deleting its own state bucket. Manage changes to the bucket through the bootstrap script or an explicit separate administrative procedure.

Backend settings are generated in ignored `infrastructure/.local/backend.hcl`. State resides at `gs://<state-bucket>/foundry/hosting/default.tfstate`, using the default OpenTofu workspace and GCS locking. The wrapper rejects a backend for a different target, a non-default workspace, and unexpected local deployment state. Use a separate checkout for an independent deployment.

Each authenticated OpenTofu command obtains a fresh short-lived access token from the active `gcloud` sign-in and passes it through the child environment as `GOOGLE_OAUTH_ACCESS_TOKEN`. Tokens are not written into configuration, command arguments, or plan context. A separate Application Default Credentials login and service account key are unnecessary for this wrapper. Tokens cannot refresh during an individual OpenTofu operation; rerun a failed command after resolving authentication if it exceeds the token lifetime.

`infrastructure/.terraform/terraform.tfstate` contains backend initialization metadata; the deployment's authoritative state is stored in GCS. Provider downloads and local plans remain local and ignored. Commit `infrastructure/.terraform.lock.hcl` to preserve selected provider versions and checksums.

## Plan, Apply, and Verify

```sh
npm run infra:plan
npm run infra:apply
npm run infra:verify
```

Review the plan before applying. The foundation reads the existing project, saves sensitive outputs for its ID and derived hostnames, and records the pinned container image and Foundry release. The same OpenTofu root also includes the [hosting infrastructure](hosting-infrastructure.md), so plan/apply includes those resources and access grants. Bootstrap separately manages the state bucket settings and enables the Storage API if required.

Apply uses the saved plan in ignored `infrastructure/.local/foundation.tfplan` and requires a plan context matching the current environment. Verify checks the remote state outputs and the GCS state object's existence without writing a local copy of deployment state. Re-run plan after configuration changes. Do not commit or share generated plans, backend metadata, or pulled state.

## Verification Procedures

`npm test` exercises environment validation and rejects mismatched project identities, wrong bucket ownership or location, and missing state-bucket protections. `infra:fmt` checks OpenTofu formatting, and `infra:validate` checks configuration and provider schema after initialization. These are local checks. `infra:check`, bootstrap, initialization, plan, apply, and remote verification require GCP access; their success must be established separately for each deployment.

## Manual Steps and Later Provisioning

Manual action is required for Google sign-in when no usable CLI credentials exist, and for billing or IAM changes when the deployment identity lacks access. The scripts handle bucket creation and backend initialization once these preconditions are met.

Follow the [hosting implementation plan](hosting-plan.md) for hosting resources, Secret Manager credential delivery, and runtime setup. Populate the credential secret outside OpenTofu and keep its payload out of foundation variables and state. After hosting provisions a Cloud DNS zone and outputs its assigned nameservers, manually add NS delegation records at the parent DNS provider. Delegation is unnecessary for the state foundation.

## References

- [OpenTofu GCS backend](https://opentofu.org/docs/language/settings/backends/gcs/)
- [OpenTofu releases](https://github.com/opentofu/opentofu/releases)
- [Google Cloud bucket creation](https://docs.cloud.google.com/sdk/gcloud/reference/storage/buckets/create)
- [Google Cloud bucket updates](https://docs.cloud.google.com/sdk/gcloud/reference/storage/buckets/update)
