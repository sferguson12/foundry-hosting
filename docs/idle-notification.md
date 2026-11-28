# VM Monitoring and Discord Alerts

The local Node.js monitor reports Foundry idle periods and VM resource threshold changes to the administrator's Discord webhook. It runs on the VM and does not create Cloud Monitoring metrics, alert policies, or an Ops Agent dependency. It never shuts down Foundry or the VM.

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

## Idle Alert

Once per minute, the monitor checks for established TCP connections to Foundry port `30000` in the Foundry container network namespace and SSH port `22` on the host. Either connection counts as activity and resets the idle timer. After the configured timeout without a connection, it posts one Discord notification and leaves Foundry and the VM running.

Set `IDLE_TIMEOUT_MINUTES` to a whole number from 1 to 1440; it defaults to 30. Restarting the service or VM starts a fresh idle interval. Socket-inspection errors count as activity, so a failed check cannot trigger an idle alert.

## Webhook Secret

Use the existing `foundry-idle-discord-webhook` Secret Manager secret for both idle and resource notifications. Store its full URL as a secret version, and set its numeric version as `IDLE_DISCORD_WEBHOOK_SECRET_VERSION` in the local `.env`. Leave that setting empty to disable all Discord notifications. The secret payload stays outside `.env`, VM metadata, OpenTofu state, source files, and logs.

At startup, the monitor retrieves the selected version through the VM's attached identity and keeps the URL in memory. The webhook secret container and narrow secret-level access grant are managed by OpenTofu. The additional secret version may incur a small Secret Manager charge if the billing account exceeds its shared free allowance. Discord delivery uses outbound HTTPS, which is already available to the VM.

## Implementation and Operations

The monitor logic is in `infrastructure/runtime/runtime.mjs`; the startup script enables `idle-monitor.service` after `foundry.service` and provides its persistent state directory. Runtime configuration contains only the numeric webhook version and alert thresholds. No monitoring agent or added VM permission is required.

Use the hosting commands to review and apply configuration changes. Startup metadata updates on a running VM do not run immediately; apply the change, then deliberately stop and start the VM so it boots with the new monitor configuration. The monitor runs only while the VM is running. Local checks and deployed alert delivery must be verified separately.

The connection-based idle signal is coarse: open browser tabs and SSH shells delay an idle alert, brief requests between polls may be missed, and GCP Console actions are not visible. Disk, CPU, and network sampling errors retain the previous alert state rather than generating a false recovery message. Discord and network availability affect delivery, but never stop the VM.
