# Hosting Infrastructure Implementation

This implementation provisions the infrastructure described in the [Phase 1 hosting plan](hosting-plan.md). Foundry activation follows separate credential population and runtime configuration.

## Resources and Configuration

Use the local environment settings documented in [.env.example](../.env.example) and the [state foundation](state-foundation.md). Run all commands from the repository root. OpenTofu configuration is in `infrastructure/hosting.tf` and shares the existing GCS backend.

| Resource               | Configuration                                                                                                                                                                                           |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Required APIs          | Compute Engine, Cloud DNS, IAM, IAP, Cloud Logging, OS Login, Secret Manager; remain enabled on removal from state                                                                                      |
| Network                | Dedicated custom VPC and regional `10.77.0.0/24` subnet                                                                                                                                                 |
| Public ingress         | TCP 80/443 to the VM service account; Foundry's application port is not exposed                                                                                                                         |
| Administrative ingress | SSH only from IAP's `35.235.240.0/20` range; OS Login enabled and project SSH keys blocked                                                                                                              |
| DNS                    | Public zone for `vtt.${BASE_DOMAIN}` with destruction protection                                                                                                                                        |
| Runtime identity       | Dedicated `foundry-vm` service account with `cloud-platform` OAuth scope                                                                                                                                |
| DNS permissions        | Custom record-update role bound to the Foundry zone only                                                                                                                                                |
| Credential access      | Secret Accessor bound to the Foundry credential secret only                                                                                                                                             |
| Secret                 | Empty `foundry-credentials` container with a replica in `GCP_REGION` and deletion protection                                                                                                            |
| Discord notifications  | Empty `foundry-idle-discord-webhook` secret with a replica in `GCP_REGION`; VM service account access is limited to this secret                                                                         |
| Guest agent logging    | Cloud Logging forwarding enabled with `roles/logging.logWriter` on the VM service account                                                                                                               |
| Guest clock correction | `util-linux-extra` supplies `hwclock`, which the Compute Engine guest agent uses during clock-skew correction                                                                                           |
| Shutdown DNS cleanup   | VM shutdown script removes both delegated-zone VM A records and waits for the Cloud DNS change and their TTL window before shutdown completes                                                           |
| Boot disk              | Separate 15 GiB `pd-standard` disk initialized from Debian 13, protected against destruction and retained on VM deletion                                                                                |
| Backups                | Standard snapshots every Sunday at 09:00 UTC, retained for 90 days, stored in `GCP_REGION`; see [snapshot backups](snapshot-backups.md)                                                                 |
| VM                     | Required `GCP_MACHINE_TYPE` (template `e2-custom-2-4096`) in the first available zone alphabetically within `GCP_REGION`; Shielded VM enabled, explicit `STANDARD` IPv4 networking, deletion protection |

The VM is provisioned with `desired_status = "TERMINATED"`, and OpenTofu ignores later changes to that status. An apply does not start a stopped VM to reconcile its status. Use `npm run infra:start` and `npm run infra:stop` or GCP Console to control it. Foundry startup requires an enabled numeric credential version. The CLI stop command removes both VM A records before stopping; the guest shutdown script also handles graceful Console stops. Storage, DNS, state storage, and any paid secret usage remain billable while the VM is stopped. Review plans for unrelated VM changes, which may require a stop or restart.

The boot disk's initialization source is retained across subsequent image-family changes or adoption of a restored disk to prevent unintended replacement. Changing region, subnet, or disk initialization requires reviewing any proposed replacement and protecting existing game data. Destruction protection must be deliberately removed before retiring protected resources. For a fresh installation without game data, unused resources from failed provisioning attempts can be deleted and recreated. An `UP` zone can still lack capacity for a particular machine type.

`GCP_REGION` controls all regional placement, including the state bucket and secret replica. The zone is derived and cannot be independently overridden. For an empty installation, recreate regional resources when changing region and copy only small state and credential configuration as necessary. Avoid paid relocation or disk/image transfer operations for disposable resources. Migration of populated game disks requires a separate data-preservation procedure.

## Provision and Verify

```sh
npm run infra:check
npm run infra:fmt
npm run infra:validate
npm test
npm run infra:plan
npm run infra:apply
npm run infra:verify
npm run infra:details
```

Review the plan before applying. Applying enables APIs and creates hosting resources and access grants. It does not upload or read secret payloads. `infra:verify` checks remote state and deployed networking, disk retention and size, runtime identity and OAuth scope, both secret access grants, and DNS zone identity. `infra:details` additionally displays the secret console links, enabled version numbers, and nameservers; it does not display secret values.

Browser authentication, billing, and IAM prerequisites are described in the state foundation documentation. IAP SSH also requires the administrator to hold the appropriate IAP tunnel and OS Login permissions; this implementation does not grant administrative access to additional users.

## Populate Foundry Credentials in the Console

1. Run `npm run infra:details` and open the displayed Secret Manager link.
2. Open the secret's **Versions** tab and choose **Add new version**.
3. Enter one valid JSON object with these keys, replacing every placeholder with its private value:

   ```json
   {
     "foundry_username": "<Foundry website username or email>",
     "foundry_password": "<Foundry website password>",
     "foundry_license_key": "<Foundry license key>",
     "foundry_admin_key": "<Foundry setup administrator password>"
   }
   ```

4. Save the version and note its numeric version identifier. Communicate only that identifier when coordinating activation.

Use JSON escaping for quotes and backslashes in values. Keep the payload out of chat, committed files, OpenTofu inputs, and VM metadata. Secret versions are created outside OpenTofu and are preserved by subsequent applies.

## Configure the Discord Webhook Secret

1. Run `npm run infra:details` and open the **Discord notification webhook secret** link.
2. Add a new Secret Manager version containing only the Discord webhook URL you created.
3. Note its numeric version and set `IDLE_DISCORD_WEBHOOK_SECRET_VERSION` in local `.env`.
4. Set the optional resource thresholds: `MONITOR_DISK_THRESHOLD_PERCENT` defaults to 80; `MONITOR_CPU_THRESHOLD_PERCENT` defaults to 85; `MONITOR_NETWORK_THRESHOLD_MBPS` defaults to 50.
5. Review `npm run infra:plan` before applying. The URL is not included in OpenTofu variables or state; only the non-secret version number and thresholds are configured.

Leave the version empty to keep Discord notifications disabled. The runtime reads the selected version and all monitor thresholds when the VM starts. If changing the webhook version or thresholds on a running VM, apply the configuration and deliberately stop/start the VM to run updated startup metadata.

## Activation and DNS Handoff

Set `FOUNDRY_SECRET_VERSION` locally to an enabled numeric version for the runtime to retrieve at boot. To enable periodic status messages and resource alerts, also set `IDLE_DISCORD_WEBHOOK_SECRET_VERSION` to the enabled webhook secret version. Review and apply the configuration, then use `npm run infra:start` to start the VM and activate the [Node.js runtime](hosting-runtime.md). Infrastructure applies leave VM lifecycle under operator control. Verify runtime and container restart behavior before accepting the deployment.

Use the nameservers from `infra:details` to manually delegate the `vtt` subdomain at the existing parent DNS provider. The zone initially contains NS and SOA records; runtime DNS updates supply the A records. Public game access and TLS validation follow delegation and propagation.

## Validation Boundaries

Formatting, configuration validation, and Node.js tests are local checks. Plan/apply, deployed-resource verification, and secret version metadata checks require GCP access. DNS delegation, secret payload validation, application readiness, HTTPS, WebSockets, persistent-data restart checks, and backup recovery must be verified during activation. Record deployment-specific results outside shared repository documentation.
