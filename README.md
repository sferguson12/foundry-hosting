# Foundry VTT — Self-Hosted GCP Infrastructure

## Overview

Host Foundry Virtual Tabletop on Google Cloud Platform (GCP), running the server only when needed to minimize costs while preserving persistent game data, secure access, and standard Foundry compatibility.

Implementation is incremental: manual VM lifecycle, authenticated browser-based startup, and automatic idle shutdown.

## Project Documentation

- [Project design](docs/design.md): goals, architectural direction, delivery phases, and open decisions.
- [Agent guidance](AGENTS.md): high-level conventions for working in this repository.
- [State foundation implementation](docs/state-foundation.md): Node.js bootstrap, GCS remote state, and OpenTofu commands.
- [Phase 1 hosting plan](docs/hosting-plan.md): provisioning, Secret Manager delivery, runtime startup, and manual delegation.
- [Hosting infrastructure implementation](docs/hosting-infrastructure.md): provisioning commands, resource protections, and console secret-entry instructions.
- [Hosting runtime implementation](docs/hosting-runtime.md): secret retrieval, ordered startup, DNS updates, and HTTPS activation.
- [Snapshot backups implementation](docs/snapshot-backups.md): weekly Sunday disk backups, 90-day retention, and verification.

Independent implementations will have separate documentation under `docs/`.

## Deployment Preconditions

A dedicated GCP project must exist before deployment; project creation is outside the provisioning scope. Provisioning assumes a fresh deployment. Supply the target project's ID locally as `GCP_PROJECT_ID` in a repository-root `.env` file copied from [.env.example](.env.example). Keep the local file excluded from version control and omit actual project identifiers from documentation and committed files.

Set `GCP_REGION` and `GCP_MACHINE_TYPE` in the same local `.env` file. The template uses `us-central1` and `e2-custom-2-4096`. `GCP_REGION` is the single region setting for hosting, state storage, and the credential secret. The VM zone is derived from the available zones in that region; there is no independent zone setting.

Set `BASE_DOMAIN` in the same local `.env` file to the base domain managed at the existing DNS provider, without a scheme, path, or trailing dot. The domain administrator must be able to add NS delegation records for its `vtt` subdomain.

Bootstrap a GCS state bucket before the first OpenTofu deployment and configure remote state as described under [Infrastructure Management](#infrastructure-management).

See [deployment preconditions](docs/design.md#deployment-preconditions) for the implementation requirements.

## Infrastructure

| Property | Configuration |
|---|---|
| Region | `GCP_REGION` (template: `us-central1`) |
| Machine type | `GCP_MACHINE_TYPE` (template: `e2-custom-2-4096`) |
| CPU | 2 full vCPUs with the template machine type |
| Memory | 4 GiB |
| OS | Debian 13 |
| Boot disk | 15 GiB standard Persistent Disk (`pd-standard`) |
| Public IP | Ephemeral IPv4 |
| Network Service Tier | Standard (`STANDARD`) for the VM's public IPv4 connection |
| Operating model | On demand |

The VM remains stopped when not in use. Compute and ephemeral public IP charges apply while running; persistent storage remains billable while stopped.

Adjust `GCP_MACHINE_TYPE` after validating performance, capacity availability, and pricing. `e2-medium` is a lower-cost shared-core alternative with 4 GiB RAM. Disk capacity can be expanded in place, with filesystem expansion if required. If HDD performance is insufficient, replace the boot disk with a balanced SSD (`pd-balanced`) using a snapshot and disk replacement procedure.

The initial disk size assumes a relatively small Foundry installation and must be validated against actual storage consumption.

## Application Runtime

Use Docker Compose with the [Felddy Foundry VTT image](https://github.com/felddy/foundryvtt-docker). The container starts automatically when the VM boots. Pin the Foundry version and persist its data through a host bind mount (for example, `/opt/foundry/data:/data`). Worlds, modules, systems, assets and configuration remain independent of the container lifecycle.

Select the latest stable Foundry 14 release at initial deployment, then keep it fixed. Set `FOUNDRY_IMAGE_TAG` to an exact Felddy image tag and `FOUNDRY_VERSION` to the exact application release in local `.env`. Hosting must use `ghcr.io/felddy/foundryvtt:${FOUNDRY_IMAGE_TAG}` and pass `FOUNDRY_VERSION` to the container. Floating tags such as `latest`, `release`, and `14` are disallowed. Restarts must reuse the configured versions without checking for or installing newer releases. Upgrades require an explicit environment change and deployment; see the [release policy](docs/design.md#foundry-release-policy).

Use [Caddy](https://caddyserver.com/) for automatic TLS, HTTPS reverse proxying and WebSocket support. Persist its configuration and certificate storage. Expose HTTP/HTTPS through the firewall, not the Foundry application port.

Deliver Foundry credentials through one Secret Manager JSON secret. OpenTofu manages the secret container and access grants; populate secret versions separately so payloads stay out of infrastructure state. At boot, Node.js retrieves an explicitly selected version through the VM's identity and mounts a restricted RAM-backed file read-only as Felddy's `/run/secrets/config.json`. Keep domain, region, and release pins in ordinary environment configuration. See the [credential delivery design](docs/design.md#configuration-and-credential-delivery).

A future native installation can reuse the same data directory, replacing Docker with a compatible Node.js runtime, Foundry installation and systemd service.

## DNS and Networking

Use **Standard Tier** for the VM's regional external IPv4 connection to control internet data-transfer costs. GCP defaults to Premium Tier, so hosting provisioning must explicitly set `network_tier = "STANDARD"` in the VM's `network_interface.access_config` block. Verify the planned and deployed tier; do not rely on an inherited project default. See [GCP Network Service Tiers](https://docs.cloud.google.com/network-tiers/docs/overview).

Delegate a single subdomain, `vtt.example.com`, from the existing DNS provider to a Cloud DNS public managed zone. The parent domain remains with its existing provider. Delegation is a one-time NS record configuration.

All `example.com` names in this document are placeholders. Implementations must derive the delegated zone and permanent entry hostname as `vtt.${BASE_DOMAIN}`, and the direct game hostname as `game.vtt.${BASE_DOMAIN}`, from the local environment setting. Keep deployment-specific domain values in `.env`.

Provision the managed zone and hosting infrastructure before delegation. Output the assigned Cloud DNS nameservers so the deployment operator can manually configure the subdomain's NS records at the parent DNS provider afterward. Public DNS and HTTPS validation follow delegation and propagation; activate public certificate issuance at that stage.

| Hostname | Purpose |
|---|---|
| `vtt.example.com` | Permanent player entry URL |
| `game.vtt.example.com` | Direct Foundry endpoint |

### Phase 1 DNS

```mermaid
flowchart TD
    Parent[Existing DNS provider: example.com] -->|NS delegation| Zone[Cloud DNS: vtt.example.com]
    Zone --> A1["A: vtt.example.com"]
    Zone --> A2["A: game.vtt.example.com"]
    A1 --> IP[Ephemeral public IPv4]
    A2 --> IP
    IP --> Caddy[Caddy HTTPS reverse proxy]
    Caddy --> Foundry[Foundry Docker container]
    Foundry --> Disk[(Persistent Disk)]
    VM[VM startup script] -->|Update both A records| Zone
```

The delegated zone contains its automatically managed NS and SOA records, plus two A records pointing to the VM. A conventional CNAME cannot be used at the zone apex because NS and SOA records already exist there.

On boot, a startup script retrieves the ephemeral public IP from the GCP metadata server and updates both A records with a 30-second TTL. A dedicated VM service account receives the required Cloud DNS permissions. Caddy supports both hostnames initially.

### Phase 2 DNS

The same delegation remains in place. The permanent entry hostname resolves to the public Cloud Run landing service, while the game hostname continues resolving to the VM. The VM startup script then updates only the game hostname. The exact Cloud Run custom domain mapping configuration remains to be validated.

A reserved static public IPv4 address is avoided because idle address charges undermine the economics of on-demand hosting.

## Implementation Phases

### Phase 1 — Manual Server Lifecycle

Provision the VM, persistent disk, firewall, service account, Cloud DNS zone, Secret Manager secret container, Docker Compose, Foundry and Caddy. Populate credentials separately, then configure runtime retrieval, automatic DNS updates and application startup on boot. Follow the [hosting implementation plan](docs/hosting-plan.md).

Start and stop manually using the GCP console or the project-aware Node.js commands, which derive the zone from deployed state:

```bash
npm run infra:start
npm run infra:stop
```

Players can access the game only while the VM is running and Foundry is ready.

### Phase 2 — On-Demand Startup

Deploy two lightweight Cloud Run services with request-based billing and zero minimum instances.

```mermaid
flowchart TD
    Player[GM or player] --> Landing[Public Cloud Run landing service]
    Landing --> Ready{Foundry ready?}
    Ready -->|Yes| Game[Foundry VTT]
    Ready -->|No| Offline[Offline page with Start Server button]
    Offline --> IAP[Google Identity-Aware Proxy]
    IAP --> Startup[Protected Cloud Run startup service]
    Startup --> API[Compute Engine API]
    API --> VM[Compute Engine VM]
    VM --> DNS[Cloud DNS update]
    VM --> Game
    Startup --> Wait[Browser polls for readiness]
    Wait --> Game
    Game --> Disk[(Persistent Disk)]
```

#### Public Landing Service

Accessible at `vtt.example.com` without authentication. Check VM status and Foundry readiness. Redirect immediately to the game hostname when ready; otherwise display an offline or starting page with a link to the protected startup service. The public service cannot start the VM.

#### Protected Startup Service

Protect the startup service with Google Identity-Aware Proxy (IAP). Its default `run.app` URL can be used without an additional custom domain.

Authenticate the user through IAP, check VM status, start the VM if stopped, and display startup progress. Use browser-based polling rather than maintaining a long-running Cloud Run request. Redirect to Foundry when HTTPS and application readiness checks succeed. Startup must be idempotent and handle concurrent requests safely.

Estimated cold startup is 30–90 seconds, including VM boot, Docker startup, Foundry initialization and DNS propagation. This estimate is unmeasured.

#### Authentication and Authorization

Initially authorize only the administrator's Google account. Additional players with Google accounts can be granted IAP access through IAM without application changes. External Google account access requires appropriate OAuth client configuration.

| Capability | Unauthenticated visitor | Authorized Google account |
|---|---|---|
| Access landing page | Yes | Yes |
| Check availability | Yes | Yes |
| Reach running Foundry instance | Yes | Yes |
| Start stopped VM | No | Yes |

Foundry native authentication remains independent. Players without Google accounts can access a running game but cannot initiate startup. Players do not need direct Compute Engine permissions.

#### Service Accounts

| Service | Required access |
|---|---|
| Public landing | Read VM status (`compute.instances.get`) |
| Protected startup | Read VM status and start VM (`compute.instances.start`) |
| VM | Update relevant Cloud DNS records and access the selected Foundry credential secret |

Use separate service accounts and least-privilege IAM grants.

### Phase 3 — Automatic Shutdown

Introduce a lightweight local idle-monitoring service. Detect active Foundry connections and relevant administrative activity, then gracefully stop Foundry and shut down the VM after a configurable idle period. A 30-minute threshold is proposed, not finalized. Perform configured backup operations before shutdown if applicable.

```mermaid
flowchart TD
    Monitor[Local idle monitor] --> Active{Active connections or activity?}
    Active -->|Yes| Monitor
    Active -->|No| Idle{Idle threshold reached?}
    Idle -->|No| Monitor
    Idle -->|Yes| Stop[Gracefully stop Foundry]
    Stop --> Backup[Configured backup operations]
    Backup --> Shutdown[Shut down VM]
```

The activity detection mechanism remains to be determined. Shutdown must not interrupt active sessions or administrative work.

## Backup and Recovery

Persistent Disk preserves data across VM shutdowns and container replacement, but is not a backup. Store independent backups, potentially in Cloud Storage. Ensure database consistency before copying Foundry data. Backup schedule, retention and recovery procedures remain to be defined.

## Migration from The Forge

- Export worlds and restore them into the self-hosted Foundry data directory.
- Reinstall game systems and public modules, matching existing versions where possible.
- Export and restore custom compendium modules.
- Use the [Forge Foundry module](https://foundryvtt.com/packages/forge-vtt/) Asset Sync feature to download assets and rewrite Forge CDN references in worlds and compendiums to local assets.
- Preserve world-scoped settings through world exports. Browser-local client settings may require reconfiguration.
- Restore premium Foundry account content and download Forge Bazaar purchases where supported by the package.
- Validate worlds, modules, assets, commercial content and native user authentication before cancelling existing hosting.

## Estimated Operating Costs

Illustrative `us-central1` on-demand rates in USD for the template `e2-custom-2-4096` sizing, based on November 2026 planning assumptions. Verify actual rates for the configured region and machine type before deployment.

| Fixed resource | Monthly | Annual |
|---|---:|---:|
| 15 GiB standard Persistent Disk | $0.60 | $7.20 |
| Cloud DNS managed zone | $0.20 | $2.40 |
| **Total** | **$0.80** | **$9.60** |

| Runtime resource | Hourly |
|---|---:|
| e2-custom-2-4096 | $0.05808 |
| Ephemeral public IPv4 | $0.00500 |
| **Total** | **$0.06308** |

```text
Annual Cost = $9.60 + ($0.06308 × Annual Runtime Hours)
```

| Monthly runtime | Annual cost | Savings vs. hypothetical $100/year hosting |
|---:|---:|---:|
| 0 hours | $9.60 | 90.4% |
| 5 hours | $13.38 | 86.6% |
| 6 hours | $14.14 | 85.9% |
| 10 hours | $17.17 | 82.8% |
| 20 hours | $24.74 | 75.3% |
| 40 hours | $39.88 | 60.1% |
| 80 hours | $70.16 | 29.8% |
| 180 hours | $145.85 | -45.9% |

For intermittent usage of 6–20 hours per month, baseline infrastructure costs are approximately $14–25 per year with the template sizing. Cloud Run and standard IAP are expected to introduce no material additional cost at this usage level, assuming free-tier eligibility and no additional paid domain-mapping infrastructure.

Secret Manager is expected to fit within its billing-account-wide free allowance at this usage; retained secret versions and other projects can affect charges. See the [credential cost assumptions](docs/design.md#configuration-and-credential-delivery). Estimates exclude paid Secret Manager usage, internet outbound transfer, backup storage and operations, remote state storage and operations, DNS queries, container registry storage and domain registration. Other applicable free-tier allowances are not included in the baseline estimate.

## Infrastructure Management

Use **OpenTofu** for reproducible infrastructure as code, provisioning Compute Engine, disks, firewall rules, DNS, service accounts, IAM, Cloud Run, IAP and backup storage within the existing GCP project. OpenTofu is the selected provisioning tool. Use Compute Engine startup scripts for OS initialization and Node.js with systemd for credential retrieval, DNS updates, and runtime startup.

Store OpenTofu state in GCS using the `gcs` backend, with state locking, bucket object versioning, and restricted access. Create the backend bucket first through the GCP console or `gcloud`, then initialize OpenTofu against that remote backend before provisioning resources. See the [remote state design](docs/design.md#infrastructure-management) for details.

## Architectural Decisions

| Decision | Rationale |
|---|---|
| OpenTofu | Selected tool for reproducible infrastructure provisioning |
| GCS remote state | Keep deployment state in GCP with locking and recoverable object versions |
| Secret Manager runtime delivery | Restrict credential access and keep secret payloads out of infrastructure state; target free-tier usage |
| Compute Engine rather than Cloud Run for Foundry | Conventional persistent filesystem semantics and no Cloud Run request-duration limit on WebSockets |
| On-demand VM | Low runtime cost for intermittent use |
| Environment-configured machine type | Template uses two full vCPUs and 4 GiB RAM; sizing and cost changes remain explicit |
| Standard HDD, 15 GiB | Low fixed cost; expand or upgrade as needed |
| Docker and Felddy image | Simplified runtime dependency management |
| Ephemeral IP | Avoid idle static IP charges |
| Standard Tier VM networking | Select cost-oriented internet routing explicitly and avoid the Premium Tier default |
| Delegated Cloud DNS zone | Automated DNS updates without migrating the parent domain |
| Caddy | Automatic HTTPS and WebSocket proxying |
| Separate Cloud Run services | Isolate public status checks from privileged startup |
| IAP | Avoid custom authentication code |
| Incremental implementation | Validate basic hosting before introducing automation |

## Outstanding Validation

- Actual cold-start duration, CPU performance, HDD performance and disk consumption.
- DNS propagation and HTTPS readiness following IP changes.
- Explicit Standard Tier configuration and deployed VM network tier; game latency and connection reliability with Standard Tier routing.
- Cloud Run custom domain mapping and associated costs.
- IAP configuration for external Google accounts.
- Reliable idle detection and graceful shutdown.
- Backup consistency, retention and recovery.
- Migration of module-specific configuration and premium content.

## References

- [Foundry requirements](https://foundryvtt.com/article/requirements/)
- [Foundry installation](https://foundryvtt.com/article/installation/)
- [Felddy Docker image](https://github.com/felddy/foundryvtt-docker)
- [Caddy](https://caddyserver.com/)
- [Compute Engine pricing](https://cloud.google.com/products/compute/pricing/general-purpose)
- [E2 machine types](https://docs.cloud.google.com/compute/docs/general-purpose-machines#e2_machine_types)
- [Persistent Disk resizing](https://docs.cloud.google.com/compute/docs/disks/resize-persistent-disk)
- [Persistent Disk performance](https://docs.cloud.google.com/compute/docs/disks/performance)
- [Network pricing](https://cloud.google.com/vpc/network-pricing)
- [Cloud DNS pricing](https://cloud.google.com/dns/pricing)
- [Cloud Run pricing](https://cloud.google.com/run/pricing)
- [Cloud Run IAP](https://docs.cloud.google.com/run/docs/securing/identity-aware-proxy-cloud-run)
- [Forge migration](https://forums.forge-vtt.com/t/how-to-move-your-forge-content-to-a-separate-installation/15510)
- [Forge module](https://foundryvtt.com/packages/forge-vtt/)
