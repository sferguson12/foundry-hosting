# Idle Notification Implementation

This is the minimum viable Phase 2 implementation. It adds a local monitor to the existing Node.js and systemd runtime and posts an idle alert to the administrator's already-created Discord webhook. It never shuts down Foundry or the VM.

## Behavior

- After `foundry.service` is ready, start one `idle-monitor.service` running the existing Node.js runtime in monitor mode.
- Once per minute, check for established TCP connections to Foundry port `30000` in the Foundry container network namespace and SSH port `22` on the host. Either connection counts as activity and resets the in-memory idle timer.
- Treat any socket-inspection error as activity. A failed check must not trigger an alert.
- After the configured timeout without a connection, send one Discord message stating the configured idle duration and that Foundry is still running.
- On a successful post, suppress further alerts until a connection is observed. If posting fails, log its status without exposing the webhook URL and try again on the next one-minute poll.
- Keep the VM running regardless of activity or delivery outcome. The administrator continues to stop it manually.

Set `IDLE_TIMEOUT_MINUTES` in the local `.env` file to a whole number from 1 to 1440; it defaults to 30. The poll interval remains one minute. The monitor keeps only the timer and whether it has successfully sent the alert in memory. Restarting the service or VM starts a fresh idle interval and can cause a duplicate alert during one long idle stretch.

## Webhook Secret

Use the Discord incoming webhook already created by the administrator. Store its full URL as the payload of a separate Secret Manager secret. Do not place it in `.env`, VM metadata, source code, OpenTofu state, or logs. Populate the secret version through the GCP console, and configure its numeric version as non-secret runtime configuration.

Add the secret container and a secret-level `roles/secretmanager.secretAccessor` grant for the existing VM service account to the OpenTofu hosting configuration. At monitor startup, retrieve the selected version through the VM's attached identity and keep the URL in memory. Use Node.js's built-in `fetch` to POST a JSON Discord message with mentions disabled. Do not add a bot, inbound firewall rule, extra VM permission, or new runtime package.

The monitor needs outbound HTTPS, already available to the VM. Discord posts to the selected channel; phone and desktop push behavior depends on the user's Discord notification settings. The additional secret version may incur a small Secret Manager charge if the billing account exceeds its shared free allowance.

## Implementation Components

The monitor logic is in `infrastructure/runtime/runtime.mjs`. The startup script installs and enables `idle-monitor.service` after `foundry.service`. OpenTofu provisions a separate webhook secret and narrow IAM grant. Runtime configuration contains only its numeric version; the webhook payload stays outside OpenTofu. See [Hosting Infrastructure](hosting-infrastructure.md) for secret population and [Hosting Runtime](hosting-runtime.md) for service operation.

No Foundry API integration, event database, persistent idle state, repeated reminders, multi-channel delivery, automatic shutdown, or pre-shutdown backup hook is included.

## Trade-offs

- An open Foundry browser connection or SSH session suppresses the alert even if the user is otherwise idle. Brief requests that begin and end between polls may be missed.
- GCP Console activity is not visible to this local monitor.
- A failed Discord request is retried each minute until it succeeds or activity resumes. There is no alternate notification channel.
- A monitor restart resets the idle period and its sent state, favoring simplicity over durable deduplication.

## Minimum Validation

- A Foundry browser session and an SSH session each reset the idle timer.
- Socket-inspection errors do not cause an alert.
- After the threshold, the Discord channel receives one message while Foundry and the VM remain running.
- A failed webhook post is retried on the next poll without exposing the URL; success suppresses further messages until activity resumes.
- VM and monitor restarts do not change Foundry data, and both start a new idle interval.
