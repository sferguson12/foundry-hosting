# VM Status and Resource Alerts

The local Node.js monitor posts VM status updates and resource threshold alerts to the administrator's Discord webhook. It runs on the VM and does not create Cloud Monitoring metrics, alert policies, or an Ops Agent dependency. It never shuts down Foundry or the VM.

## Status Messages

The monitor posts a status message once the Foundry service is HTTP-ready, both public DNS A records resolve to the VM's current address, and Caddy has started. This sends one startup message after public DNS validation. It then sends one status update every 30 minutes while the VM remains online. A clean Foundry shutdown sends one final status message before the containers stop.

Each status message reports:

- CPU utilization from a one-second sample and available vCPU count.
- One-, five-, and fifteen-minute system load averages.
- Used and total memory in decimal GB, based on Linux `MemAvailable`.
- Used and total capacity of the root filesystem in decimal GB, which also holds `/opt/foundry/data`.
- Total system uptime since boot.

Status cadence is tracked separately from resource alerts. A threshold alert or recovery notification does not reset or delay the next 30-minute status message. If a status post fails, the monitor retries at its next check.

## Resource Alerts

The monitor checks once per minute:

| Resource    | Measurement                                                                  | Default threshold |
| ----------- | ---------------------------------------------------------------------------- | ----------------: |
| Disk        | Percent used on the VM root filesystem, which also holds `/opt/foundry/data` |               80% |
| CPU         | Host CPU utilization averaged over the preceding poll interval               |               85% |
| Network in  | Incoming throughput on the default network interface                         |           50 Mbps |
| Network out | Outgoing throughput on the default network interface                         |           50 Mbps |

Set `MONITOR_DISK_THRESHOLD_PERCENT` and `MONITOR_CPU_THRESHOLD_PERCENT` to whole percentages from 1 to 100. Set `MONITOR_NETWORK_THRESHOLD_MBPS` to a whole decimal megabit-per-second value from 1 to 100000; that threshold applies independently to incoming and outgoing traffic. A metric is over threshold when it is strictly greater than its configured value and clears at or below the threshold.

Each metric sends one Discord alert when it crosses above its threshold and one recovery message when it clears. Multiple transitions detected in one poll are combined in one Discord post. Failed posts retry on the next poll. Alert states are kept under `/var/lib/foundry-monitor` across service and VM restarts, so an ongoing condition does not generate another crossing alert after a reboot. CPU and network rates need two samples, so their first reading after a monitor start establishes a baseline.

## Webhook Secret

Use the existing `foundry-idle-discord-webhook` Secret Manager secret for status and resource notifications. Store its full URL as a secret version, and set its numeric version as `IDLE_DISCORD_WEBHOOK_SECRET_VERSION` in the local `.env`. Leave that setting empty to disable all Discord notifications. The secret payload stays outside `.env`, VM metadata, OpenTofu state, source files, and logs.

At startup, the monitor retrieves the selected version through the VM's attached identity and keeps the URL in memory. A short-lived, root-only copy is kept in `/run/foundry` so clean shutdown can report status without making a Secret Manager request while stopping. `/run` is RAM-backed and is cleared at reboot. The webhook secret container and narrow secret-level access grant are managed by OpenTofu. Discord delivery uses outbound HTTPS, which is already available to the VM.

## Implementation and Operations

The monitor logic is in `infrastructure/runtime/runtime.mjs`; the startup script starts `idle-monitor.service` after `foundry.service` is active and provides a persistent state directory for threshold alerts. The monitor unit has no Foundry start dependency, so an enabled monitor cannot start Foundry before the boot script prepares it. It waits for `/run/foundry/config.json`, then starts monitoring. A runtime readiness marker is created only after DNS resolution matches the VM address and Caddy starts; the monitor waits for it before posting startup or periodic status. During clean shutdown, `foundry.service` invokes the runtime to send the final status before Compose stops the containers. No monitoring agent or added VM permission is required.

When updating an existing VM that already has the earlier monitor unit enabled, run `sudo systemctl disable idle-monitor.service` once before rebooting into the updated startup script. This removes its early-boot start link without stopping the running monitor. The startup script enables and starts it again after Foundry is ready.

Use the hosting commands to review and apply configuration changes. Startup metadata updates on a running VM do not run immediately; apply the change, then deliberately stop and start the VM so it boots with the new monitor configuration. The monitor runs only while the VM is running. Local checks and deployed alert delivery must be verified separately.

Disk, CPU, and network sampling errors retain the previous alert state rather than generating a false recovery message. Discord and network availability affect alert delivery, but never stop the VM. An unclean VM termination cannot send the final shutdown status because the VM must still be running to reach Discord.
