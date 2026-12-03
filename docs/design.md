# Foundry VTT Hosting Design

This document records project goals, architectural direction, preconditions, and assumptions, derived from [README.md](../README.md).

## Project Goals

- Host a standard, compatible Foundry Virtual Tabletop installation on Google Cloud Platform.
- Minimize costs for intermittent play by running the game VM only when needed.
- Preserve worlds, systems, modules, assets, and configuration across VM shutdowns and container replacement.
- Provide stable player URLs and secure HTTPS access despite changes to the VM's public IP.
- Keep VM startup and shutdown under administrator control through GCP Console or the CLI; provide periodic status and resource notifications without stopping the VM.
- Make provisioning and operations reproducible, with independent backups and a defined recovery process.
- Migrate existing games from The Forge while preserving usable worlds, content, and authentication.

## Scope and Documentation

The design covers hosting infrastructure, the Foundry runtime, DNS and TLS, manual startup, shutdown behavior, backup and recovery, and migration.

Each independent implementation must have separate documentation describing its tooling, configuration, deployment, operation, and validation. Implementation documents should reference this design and identify deviations or newly resolved decisions. Agent working conventions belong in [AGENTS.md](../AGENTS.md).

## Deployment Preconditions

- A dedicated GCP project must exist before deployment. Project creation is outside the provisioning scope; implementations provision resources within the supplied target project.
- Provisioning assumes a fresh deployment. Adoption of pre-existing infrastructure requires separate implementation planning.
- Supply the GCP project ID as `GCP_PROJECT_ID` in a repository-root `.env` file. Copy [.env.example](../.env.example) to `.env` and fill in the value locally. Actual project identifiers must not appear in documentation, committed configuration, or examples.
- Supply `GCP_REGION` and `GCP_MACHINE_TYPE` in the same local `.env` file for hosting placement and sizing. The template uses `us-central1` and `e2-custom-2-4096`; revalidate pricing and availability when changing either setting.
- Use `GCP_REGION` as the only regional setting for hosting, state storage, and credential-secret replication. Derive the VM zone from available zones within this region; do not accept a separately configured full zone name. When changing region, recreate empty installation resources as needed and copy only the small state and credential payloads necessary to preserve configuration. Migration of populated game data requires a separate procedure.
- Keep `.env` local and excluded from version control. Each implementation must document how it loads this environment file and explicitly targets the supplied project before provisioning or changing resources.
- Supply `BASE_DOMAIN` in the same local `.env` file as the base domain managed at the existing DNS provider, without a scheme, path, or trailing dot. The domain administrator must be able to add NS delegation records for its `vtt` subdomain. Keep the deployment-specific value local and use example domains in shared documentation.

## Architectural Direction

### Infrastructure Management

Use **OpenTofu** as the selected infrastructure-as-code tool. Provision Compute Engine, disks, firewall rules, DNS, service accounts, IAM, Secret Manager secret containers, IAP for administrative SSH, and backup storage within the existing GCP project as each delivery phase requires. Keep provisioning configuration in `infrastructure/` and document implementation-specific setup and operations separately. Secret payloads are populated separately from OpenTofu.

Store OpenTofu state remotely in a Google Cloud Storage bucket in the target project, using the `gcs` backend with state locking and bucket object versioning for recovery. Bootstrap the bucket using the GCP console or `gcloud` before initializing the backend, then configure the backend before the first OpenTofu deployment. This avoids a bootstrap deployment using local state. Keep bucket access restricted to authorized deployment identities. The [GCS backend documentation](https://opentofu.org/docs/language/settings/backends/gcs/) describes the pre-existing bucket requirement, locking, and versioning recommendation.

Use Compute Engine startup scripts for VM initialization and systemd for runtime ordering. Keep the OS package-installation entry point minimal and implement credential retrieval, DNS updates, and runtime configuration in Node.js. See the [hosting runtime implementation](hosting-runtime.md).

### Game Server

Use an on-demand Compute Engine VM in the region supplied by `GCP_REGION` (template: `us-central1`), initially configured as follows:

| Resource             | Initial choice                                                                |
| -------------------- | ----------------------------------------------------------------------------- |
| Machine              | `GCP_MACHINE_TYPE` (template: `e2-custom-2-4096`, 2 full vCPUs and 4 GiB RAM) |
| OS                   | Debian 13                                                                     |
| Boot disk            | 15 GiB standard Persistent Disk (`pd-standard`)                               |
| Public address       | Ephemeral IPv4                                                                |
| Network Service Tier | Standard (`STANDARD`) for the VM's public IPv4 connection                     |
| Runtime              | Docker Compose with the Felddy Foundry VTT image                              |
| Proxy                | Caddy for HTTPS and WebSockets                                                |

Pin the Foundry version and persist its data through a host bind mount, such as `/opt/foundry/data:/data`. Persist Caddy configuration and certificate storage. Start the runtime automatically when the VM boots. Expose HTTP and HTTPS through the firewall; keep the Foundry application port behind the proxy.

Compute Engine provides the conventional persistent filesystem and long-lived connections expected by this design. Docker simplifies runtime dependencies; a future native installation may reuse the same data directory with a compatible Node.js runtime and systemd service.

Validate sizing against actual usage and placement capacity. Select the machine type explicitly through `.env`; `e2-medium` is a lower-cost shared-core alternative. Disk expansion and migration to `pd-balanced` are potential upgrades when performance or storage capacity requires them. On-demand stop/start releases compute capacity, so validate subsequent starts and fallback options rather than assuming placement is guaranteed.

### Foundry Release Policy

Target the latest stable Foundry 14 application release when selecting the initial deployment version, then pin it until an explicit upgrade. Configure `FOUNDRY_IMAGE_TAG` as a full three-part Felddy image tag and `FOUNDRY_VERSION` as a two-part Foundry application release in local `.env`. Hosting must use `ghcr.io/felddy/foundryvtt:${FOUNDRY_IMAGE_TAG}` and pass the application pin as the container's `FOUNDRY_VERSION` environment variable.

Felddy image releases and Foundry application releases have separate release schedules. The image supports an application version override; validate the selected combination before deployment when the application is newer than the image's default. Consult the [Foundry release list](https://foundryvtt.com/releases/) and [Felddy releases](https://github.com/felddy/foundryvtt-docker/releases) when selecting pins. An exact image tag identifies a release; an image digest can additionally make the container artifact immutable.

VM and container restarts must reuse the configured release. Startup must not resolve a latest release, pull a floating tag, enable Foundry's in-application updater, or run an automatic container updater. Keep generated Compose configuration and persistent data on the VM's persistent disk. Before upgrading, take a consistent backup and check system and module compatibility, explicitly change the relevant pins, review the deployment plan, and recreate the container. After a data migration, reverting an image alone is insufficient; use a compatible backup when recovery requires it.

### Configuration and Credential Delivery

Use **Google Secret Manager** for runtime credentials. Bundle the four values consumed by Foundry into one JSON secret with keys `foundry_username`, `foundry_password`, `foundry_license_key`, and `foundry_admin_key`, matching [Felddy's secret-file format](https://github.com/felddy/foundryvtt-docker#secrets). Keep ordinary settings, including domain, region, image tag, application version, and secret references, in non-secret deployment configuration.

OpenTofu provisions the Secret Manager API, secret container, and secret-level IAM grant. Grant the VM's dedicated service account `roles/secretmanager.secretAccessor` on that secret only, and configure the VM with the `cloud-platform` OAuth scope. Retrieve credentials through the VM's attached identity; do not create a service-account key file. See [Secret Manager authentication](https://docs.cloud.google.com/secret-manager/docs/accessing-the-api).

Populate secret versions separately through the console or a Node.js upload command. Secret payloads must not pass through OpenTofu variables, resources, data sources, outputs, plans, or state, or be embedded in VM metadata, startup-script contents, committed Compose files, command arguments, or logs. A secret identifier and explicit numeric version may be supplied as non-secret configuration. Pin the version instead of resolving `latest`; rotation requires explicitly selecting and deploying a new version.

At VM boot, a Node.js startup step retrieves the selected version before Foundry starts, validates the required fields, and writes a permission-restricted JSON file into RAM-backed storage under `/run`. Set ownership so the Foundry container can read it, and mount it read-only as `/run/secrets/config.json`. Ensure the startup ordering also handles an empty `/run` after reboot and subsequent container restarts. If retrieval or validation fails, leave Foundry stopped and report an error without logging the payload. In particular, do not start with an empty admin key. Felddy-generated application configuration can still persist under `/data`; protect the data disk and its backups accordingly.

Secret Manager is expected to add no charge within its shared free allowance of six active versions and 10,000 access operations per billing account per month. With that allowance exhausted, one active version in one billable location is approximately $0.06/month plus access charges. Disabled versions remain billable; account for retained versions when rotating credentials. These are planning assumptions to verify against [Secret Manager pricing](https://cloud.google.com/secret-manager/pricing).

### DNS and Player Access

Use **Standard Tier** for the VM's regional external IPv4 connection. This selects lower-cost internet routing, with latency and reliability to be validated for game sessions. GCP's default is Premium Tier; provisioning must explicitly set `network_tier = "STANDARD"` in `google_compute_instance.network_interface.access_config` and verify the deployed API field `networkInterfaces[].accessConfigs[].networkTier` is `STANDARD`. An inherited project default is insufficient to express this requirement. See [Network Service Tiers](https://docs.cloud.google.com/network-tiers/docs/overview) and the [Google provider configuration reference](https://registry.terraform.io/providers/hashicorp/google/latest/docs/resources/compute_instance#network_tier).

This choice applies to the VM's public connection. Cloud Storage access uses its own service networking and pricing; a bucket's Standard storage class is separate from Network Service Tiers.

Delegate `vtt.${BASE_DOMAIN}` from the existing DNS provider to a Cloud DNS public managed zone. Keep the base domain with its existing provider. Derive the permanent entry hostname as `vtt.${BASE_DOMAIN}` and the direct game hostname as `game.vtt.${BASE_DOMAIN}`. All `example.com` names below are placeholders for the configured base domain.

Provision the managed zone and hosting infrastructure first, and output the zone's assigned nameservers. The deployment operator then manually adds the subdomain's NS delegation records at the existing parent DNS provider. Delegation is a post-provisioning step; successful public DNS resolution and HTTPS validation are required to complete deployment acceptance. Configure or activate Caddy's public certificate issuance after delegation has propagated. See [Cloud DNS delegation](https://docs.cloud.google.com/dns/docs/dns-overview) and [Caddy HTTPS requirements](https://caddyserver.com/docs/automatic-https#overview).

| Hostname               | Purpose                    |
| ---------------------- | -------------------------- |
| `vtt.example.com`      | Permanent player entry URL |
| `game.vtt.example.com` | Direct Foundry endpoint    |

Use an ephemeral public address to avoid idle static-address charges. On VM boot, retrieve the address from the metadata server and update the relevant Cloud DNS A records with a 30-second TTL.

Both hostnames resolve to the VM, and Caddy supports both. The VM updates both A records at boot.

### Availability and Startup

The administrator starts and stops the VM through GCP Console or `npm run infra:start` and `npm run infra:stop`. OpenTofu creates the VM stopped and ignores subsequent status changes, leaving lifecycle control to the administrator. The CLI removes the delegated zone's VM A records before stopping the instance; a VM shutdown script also removes both records during graceful guest shutdown, including a normal Console stop. Startup restores both A records with the new ephemeral IP. Forced stops can bypass guest shutdown. Players request startup from the administrator and can join once Foundry is ready. Foundry authentication remains independent; players do not need Google accounts.

Browser-based startup has been abandoned. There is no public availability service, startup function, or entry-hostname cutover. If manual startup becomes a problem, a shared-password startup page may be evaluated separately; it is not approved for implementation.

### VM Status and Resource Notifications

Use one local Node.js systemd service for Discord status reports and resource threshold alerts. After Foundry is HTTP-ready and public DNS resolves to the VM, post an initial status report and repeat every 30 minutes while online. Include CPU utilization and capacity, one-, five-, and fifteen-minute load averages, memory and root disk capacity and usage in decimal GB, and uptime since boot. During clean Foundry shutdown, post one final status report. Keep the same service's threshold alerts independent: disk, CPU, and incoming/outgoing network thresholds default to 80%, 85%, and 50 Mbps. Send one alert on each threshold crossing and one recovery notification when the metric clears; persist threshold states on the boot disk across VM restarts. Failed posts retry on the next poll. Store the webhook URL in a separate Secret Manager secret and grant the VM service account access to that secret only. No Cloud Monitoring metrics, Ops Agent, Compute Engine shutdown permission, or backup hook is needed.

CPU and network resource rates need two samples after monitor startup. Discord and network availability affect alert delivery, but never stop the VM. See the [VM monitoring implementation](status-notifications.md) for setup and validation details.

### Data Protection and Migration

Persistent Disk preserves data across shutdowns and container replacement, but does not provide an independent backup. Define consistent backups, retention, and recovery procedures; Cloud Storage is a potential destination. Ensure database consistency before copying Foundry data.

Use native Standard disk snapshots every Sunday at 09:00 UTC, with 90-day retention and storage in `GCP_REGION`. This corresponds to early Sunday morning in US Eastern time, with a one-hour seasonal shift. Back up the complete boot disk while allowing the VM to remain stopped. If the VM is running, accept crash-consistent snapshots without interrupting Foundry; application-consistent hooks remain a possible enhancement. Continue retention cleanup if the source disk is deleted. See the [snapshot backups implementation](snapshot-backups.md) for configuration and verification.

Migration from The Forge includes world exports, matching system and module versions where possible, custom compendium modules, local asset restoration and CDN reference rewriting, and supported premium content downloads. World-scoped settings should follow world exports; browser-local settings may require reconfiguration.

Validate worlds, modules, assets, premium content, and native user authentication before cancelling existing hosting.

## Delivery Phases

| Phase               | Intended outcome                                                                                                                                | Validation focus                                                                                                                                       |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1: Manual lifecycle | Provision hosting, Secret Manager credential delivery, DNS updates, persistent runtime, and HTTPS; start and stop through the project-aware CLI | Secret retrieval and failure handling, Foundry readiness after boot, data persistence, DNS changes and cleanup, TLS, sizing, and working game sessions |
| 2: VM monitoring    | Add periodic status reports and resource threshold alerts through the local monitor and Discord webhook                                         | Validate DNS-gated startup status, 30-minute cadence, clean-shutdown report, threshold transitions, retry behavior, and VM remains running             |

Validate basic hosting before introducing later automation. Record implementation details and verification evidence in the corresponding implementation documents.

Follow the [Phase 1 hosting implementation plan](hosting-plan.md) for provisioning order, secret population, startup integration, and deployment validation.

## Cost Objective

Optimize for intermittent use while accounting for persistent storage and DNS costs when the VM is stopped. Runtime adds compute and ephemeral IPv4 costs. Avoid architectural additions that undermine this operating model without an explicit reason.

The README's November 2026 planning estimate is approximately $14–25 annually for 6–20 runtime hours per month with the template region and custom machine sizing. This is an illustrative baseline, not a measured bill or verified current quote. Verify rates before deployment and account for excluded costs such as outbound transfer, backups, remote state storage and operations, DNS queries, registry storage, and domain registration.

## Open Decisions and Validation

- Measure cold startup, CPU and disk performance, and actual storage consumption.
- Validate DNS propagation and HTTPS readiness after ephemeral IP changes.
- Verify explicit `STANDARD` VM access configuration in the OpenTofu plan and deployed resource, and validate game latency and connection reliability with Standard Tier routing.
- Validate periodic VM status reports and resource threshold notifications described in [VM Monitoring](status-notifications.md).
- Validate snapshot restoration and actual storage costs; evaluate application-consistent hooks if needed.
- Validate module-specific settings and premium content migration.

Consult the [README references](../README.md#references) for the external sources behind the initial design; verify changing product behavior and pricing during implementation.
