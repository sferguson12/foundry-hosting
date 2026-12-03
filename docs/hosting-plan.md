# Phase 1 Hosting Implementation Plan

Implement manually operated Foundry hosting after establishing the [state foundation](state-foundation.md). Follow the [project design](design.md), including Standard Tier networking, pinned Foundry releases, persistent data, and [Secret Manager credential delivery](design.md#configuration-and-credential-delivery).

Use the [hosting infrastructure implementation](hosting-infrastructure.md) for provisioning commands and console-based credential entry. Runtime activation follows credential population.

## Preconditions

- Configure the target project, region, base domain, and exact Foundry image and application pins locally as described in [.env.example](../.env.example).
- Establish the GCS backend and authenticate a deployment identity with the required provisioning permissions.
- Have the four Foundry credential values available for separate secret population. Keep actual values out of shared documentation and infrastructure configuration.
- Have access to the parent domain's DNS provider for manual delegation after zone provisioning.

## Implementation Sequence

1. **Provision infrastructure with OpenTofu.** Enable required APIs and create the VPC, subnet, HTTP/HTTPS firewall rules, dedicated VM service account, Cloud DNS managed zone, and Secret Manager secret container. Grant the VM DNS-update permissions and `roles/secretmanager.secretAccessor` on the specific credential secret. Create the VM with persistent storage, `cloud-platform` OAuth scope, and explicit `STANDARD` networking. Output the assigned DNS nameservers and non-secret secret reference.

2. **Populate credentials outside OpenTofu.** Provide a Node.js upload command accepting private local input or use the Secret Manager console. Store one JSON payload containing `foundry_username`, `foundry_password`, `foundry_license_key`, and `foundry_admin_key`. Keep values out of CLI arguments, logs, plan context, and OpenTofu state. Record only the resulting numeric secret version in non-secret deployment configuration.

3. **Implement ordered runtime startup in Node.js.** Authenticate through the VM identity, retrieve the pinned secret version, validate the payload, and create the RAM-backed delivery file under `/run` with ownership and permissions appropriate to the container. Start Foundry only after successful retrieval; mount the file read-only at `/run/secrets/config.json`. Handle retries and subsequent container restarts without allowing an empty or missing admin key. Select the VM initialization/service tooling as part of this implementation.

4. **Configure the pinned runtime and DNS updates.** Generate persistent Compose configuration using the selected image tag and `FOUNDRY_VERSION`. Use a stable container hostname, persistent `/data` and download cache, and Caddy with persistent certificate storage. Derive the advertised hostname from `game.vtt.${BASE_DOMAIN}`, set HTTPS proxy options, and update the required DNS records from the VM's ephemeral IPv4 address. Keep secret values out of generated Compose and VM metadata.

5. **Complete manual DNS delegation.** Use the nameservers output by OpenTofu to add the subdomain's NS records at the existing parent DNS provider. After propagation, activate public certificate issuance and verify HTTPS readiness.

6. **Validate operation and recovery.** Complete the acceptance checks below and document reusable setup, deployment, restart, backup, and recovery commands with the hosting implementation.

## Acceptance Checks

- Verify the plan and deployed VM specify Standard Tier and the expected region and release pins.
- Verify the VM can read the intended secret while unrelated service accounts lack grants from this implementation.
- Verify credential values do not appear in OpenTofu plans/state, startup metadata, generated Compose, or logs.
- Verify the delivery file resides on RAM-backed storage, has restrictive ownership and permissions, and is mounted read-only in Foundry.
- Verify a missing version, denied access, invalid JSON, or empty required field prevents Foundry startup without revealing secret contents.
- Verify a cold VM restart reconstructs the delivery file and preserves the pinned release, admin authentication, license binding, and game data. Verify container restart behavior separately.
- Verify DNS updates, public HTTPS, WebSockets, and a working game session after delegation.
- Verify a graceful GCP Console initiated stop removes both VM A records before the ephemeral IP is released, and that the next boot restores them.
- Verify a consistent backup and restoration procedure before migrating production worlds.

## Credential Rotation and Manual Work

An authorized operator supplies the initial secret payload through the console or the upload command. For rotation, upload a new version, explicitly change the selected version, and restart/recreate Foundry through the deployment workflow. Retain or destroy superseded versions according to recovery requirements and their storage costs.

Browser sign-in, billing or IAM administration when required, secret entry, and parent-provider DNS delegation are operator actions. Automate provisioning, credential retrieval, DNS updates, and runtime startup once those preconditions are satisfied.
