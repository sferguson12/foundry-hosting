# Hosting Runtime Implementation

The [hosting infrastructure](hosting-infrastructure.md) installs the runtime through a Compute Engine startup script. On each boot, a thin shell entry point refreshes APT package indexes and installs Debian's Node.js, Docker, Compose, or `util-linux-extra` package only when the corresponding command is missing; it does not run `apt-get upgrade`. It then registers systemd services. Runtime logic is written in Node.js in `infrastructure/runtime/runtime.mjs`; the VM runtime requires Node.js 20.19 or newer and supports the native Debian 13 Node.js 20.19 install.

## Activation

Populate the four-key Foundry JSON secret and the Discord webhook URL secret through the console as described in the infrastructure documentation. Put only their numeric versions in local `.env` as `FOUNDRY_SECRET_VERSION` and `IDLE_DISCORD_WEBHOOK_SECRET_VERSION`. The runtime reads the selected Foundry secret version at boot; leave the Discord webhook version empty to disable notifications. Set `MONITOR_DISK_THRESHOLD_PERCENT` from 1 to 100 (default 80), `MONITOR_CPU_THRESHOLD_PERCENT` from 1 to 100 (default 85), and `MONITOR_NETWORK_THRESHOLD_MBPS` from 1 to 100000 (default 50). OpenTofu provisions the VM stopped. The VM zone is derived automatically within `GCP_REGION`.

```sh
npm test
npm run infra:fmt
npm run infra:validate
npm run infra:plan
npm run infra:apply
npm run infra:verify
```

The startup script is stored in VM metadata and contains only source code and non-secret configuration. Actual credential values are retrieved on the VM, using its attached service account and the selected numeric secret version. The Node.js code checks the API payload's CRC32C checksum, validates all four fields, verifies that the delivery directory is on tmpfs, and creates an owner-readable file for container UID 1000. The file is mounted read-only at `/run/secrets/config.json` without putting its contents into Compose environment variables.

The runtime creates `/opt/foundry/compose.json`, `/opt/foundry/Caddyfile`, and persistent data directories. Foundry uses the configured exact image and application release, hostname `foundry-vtt`, `/data/container_cache`, and HTTPS proxy settings. Telemetry is disabled. The application port is published only on host loopback for readiness checks. Caddy uses the exact image tag `2.11.9`, with persistent certificate/configuration storage and public TCP 80/443.

## Boot and Restart Ordering

Use `npm run infra:start` and `npm run infra:stop` from the repository root for manual VM lifecycle operations. They use the configured project and the zone recorded in remote state. `infra:start` requires an enabled numeric Foundry secret version. OpenTofu creates the VM stopped and ignores later `desired_status` changes, so an apply does not start a stopped VM to reconcile its status. Starting incurs runtime charges.

The Compute Engine startup script runs at each VM boot and starts `foundry.service` after installing required packages and writing runtime configuration. That service loads and validates the pinned secret, updates both Phase 1 DNS A records to the ephemeral IPv4 address with a 30-second TTL, and recreates the pinned Foundry container. On shutdown, a Compute Engine guest shutdown script uses the VM service account to remove both A records, waits for Cloud DNS to apply the change and for the records' TTL window to elapse, then allows shutdown to continue. This also covers a normal stop from GCP Console. The CLI stop workflow removes the records before stopping the VM. Forced stops can skip guest shutdown and bypass the VM-side cleanup. The runtime waits for an HTTP response on loopback before declaring startup complete. After Foundry is ready, `idle-monitor.service` retrieves the selected Discord webhook secret and checks filesystem usage, CPU, and network throughput for threshold alerts. It posts an immediate status message after public DNS validation, then every 30 minutes. The status includes CPU, memory, disk capacity and usage, and uptime since boot. The monitor uses local Linux counters and persistent state; it does not install an Ops Agent or create Cloud Monitoring alert policies.

`foundry-proxy.timer` checks public DNS every 30 seconds. Caddy starts only after both configured hostnames resolve to the VM's current address. This allows manual parent-domain delegation after provisioning and avoids premature public certificate requests.

Docker's automatic restart policy is disabled so containers cannot start on a new boot before the RAM-backed secret has been reconstructed. Restart the service to repeat credential retrieval and configuration:

```sh
sudo systemctl restart foundry.service
sudo systemctl status foundry.service foundry-proxy.timer idle-monitor.service
```

These commands run on the VM through an authorized administrative connection. Foundry stops gracefully through Compose with a 120-second timeout and posts a final status message first. The service retries failed startup operations after 30 seconds; credential or DNS API errors stop Foundry without printing payloads. Unexpected container failures after successful startup require a service restart. The monitor checks once per minute, sends one message on each disk, CPU, or directional network threshold crossing, and sends one recovery message when that metric clears. These alerts are independent of the 30-minute status schedule. Alert state persists on the boot disk across VM restarts; failed posts retry on the next poll. All Discord notifications are disabled when no webhook secret version is selected. See [VM Status and Resource Alerts](status-notifications.md) for metrics, thresholds, and behavior.

Changing startup metadata on a running VM does not automatically execute the new script. After a configuration or secret-version change, apply the plan and deliberately stop/start the VM to run the updated boot configuration. Applying does not change the VM's running state. Subsequent boots reuse the selected Foundry and Discord webhook secret versions.

Follow the [Foundry version upgrade procedure](foundry-upgrades.md) when changing application or image release pins, including the consistent backup, compatibility checks, deployment, and rollback steps.

## Validation and Manual Handoff

The Node.js tests cover credential integrity, required-field validation, scoped DNS updates, fixed release settings, and read-only file mounts. OpenTofu validation checks infrastructure schema. On a deployed VM, verify that a graceful GCP Console stop removes both A records before the VM reaches `TERMINATED`, and that a subsequent boot restores them. Actual image compatibility, secret retrieval, container readiness, admin authentication, license binding, and restart behavior also require deployment validation.

Manually configure NS delegation using the nameservers from `npm run infra:details`. After propagation, verify public HTTPS and WebSockets at the configured game hostname. Any Foundry license-agreement acceptance shown in the application must be completed by the operator. Runtime readiness alone does not establish completed license acceptance or migrated game compatibility.

Before hosting production games, validate independent backups and recovery as required by the design. The persistent disk is not a backup; application-generated license and administrator files under `/data` must be protected along with worlds and assets.
