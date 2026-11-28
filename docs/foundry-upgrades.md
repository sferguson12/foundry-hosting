# Foundry Version Upgrades

Use the existing [deployment setup](state-foundation.md). Run local commands from the repository root. Schedule downtime with no active players; VM runtime, snapshots, and recovery disks incur charges.

## 1. Choose versions

Check the [Foundry releases](https://foundryvtt.com/releases/) and [Felddy releases](https://github.com/felddy/foundryvtt-docker/releases) for a compatible stable release. Confirm game-system and required-module compatibility.

Save the current `.env` release values for rollback:

- `FOUNDRY_IMAGE_TAG`: exact image tag, `14.BUILD.PATCH`.
- `FOUNDRY_VERSION`: exact application release, `14.BUILD`.

These pins can have different build numbers. The current configuration supports only Foundry 14; another major version requires updating the [release policy](design.md#foundry-release-policy) and validators first. Use this deployment process instead of Foundry's software updater.

## 2. Back up

If running, return the world to Setup, check free space with `sudo df -h /opt/foundry`, and run **on the VM**:

```sh
sudo systemctl stop foundry-proxy.timer foundry-proxy.service
sudo systemctl stop foundry.service
```

Confirm shutdown succeeds, then run **locally**:

```sh
npm run infra:stop
```

In Compute Engine, confirm `foundry` is stopped (`TERMINATED`). Create a Standard snapshot of `foundry-boot`, storing it in `GCP_REGION`. Wait for `READY` and record its name alongside the old pins. Keep the selected Secret Manager version available.

Take this snapshot immediately before upgrading; the [weekly backup](snapshot-backups.md) is not a substitute. Restrict snapshot access and retain it until the upgrade is accepted. Manual snapshots require manual deletion.

## 3. Deploy

Update the two release pins in local `.env`; keep `FOUNDRY_SECRET_VERSION` unchanged. Run:

```sh
npm run infra:plan
```

Review the plan: expect release outputs and startup metadata changes, plus a possible VM start. Resolve any replacement, deletion, or unrelated change before applying.

```sh
npm run infra:apply
npm run infra:stop
npm run infra:start
npm run infra:verify
```

The explicit stop/start runs the updated startup script and recreates Foundry. Allow time for downloads, DNS propagation, and HTTPS startup.

## 4. Verify

Open the game over HTTPS and confirm the displayed Foundry version matches `FOUNDRY_VERSION`. Log in as administrator, launch each important world, let migrations finish, and check player login, required modules, compendiums, and assets. Keep any offered migration backups. `infra:verify` checks infrastructure, not world compatibility.

Return to Setup, stop/start the VM once more, and confirm saved data and HTTPS still work before reopening play. Stop the VM afterward if it is not needed.

## Rollback

Migrated data requires the pre-upgrade backup; reverting pins alone is insufficient. Recovery loses changes made since the snapshot.

1. Keep the VM running for administration, but stop the proxy timer, proxy service, and Foundry service using the commands above.
2. Restore the old pins in `.env`, then plan, review, and apply. Keep Foundry stopped; do not reboot until data restoration is complete. Resolve any planned VM restart or replacement first.
3. [Create a temporary disk from the snapshot](https://docs.cloud.google.com/compute/docs/disks/restore-snapshot) in the same zone and attach it read-only. Identify its root partition with `lsblk -f` and mount it read-only (for ext4, use `ro,noload`). Preserve the failed data separately, check available space, and replace the entire `/opt/foundry/data` directory with the snapshot's copy, preserving ownership and permissions. Do not merge directories or replace the managed boot disk.
4. Unmount and detach the recovery disk. Run the stop/start commands and repeat verification. Remove temporary resources when recovery is accepted.
