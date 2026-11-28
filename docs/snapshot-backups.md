# Snapshot Backups Implementation

OpenTofu configures a native Compute Engine snapshot schedule in `infrastructure/snapshots.tf` and attaches it to the existing boot disk. See the [data protection design](design.md#data-protection-and-migration).

## Configuration and Behavior

| Setting                            | Value                                                                          |
| ---------------------------------- | ------------------------------------------------------------------------------ |
| Policy                             | `foundry-weekly-backup`                                                        |
| Frequency                          | Every Sunday, beginning within the 09:00–09:59 UTC window                      |
| Eastern time                       | 04:00–04:59 standard time; 05:00–05:59 daylight time                           |
| Retention                          | 90 days, approximately 13 weekly restore points                                |
| Snapshot type                      | Standard, created by the native schedule                                       |
| Policy and snapshot storage region | `GCP_REGION`                                                                   |
| Source                             | Entire 15 GiB boot disk, including OS, runtime, Foundry data, and certificates |
| Source disk deletion               | Continue applying the retention policy                                         |

The schedule works with a stopped VM and does not start it. If the VM is running, the snapshot proceeds without stopping Foundry. Guest flush is disabled: live backups are crash-consistent and can omit pending application writes. For a clean backup, gracefully stop Foundry or the VM before the scheduled window. Application-consistent hooks are a separate enhancement.

Snapshots are compressed and incremental. An unchanged disk generally adds little or no new data storage, although the service can occasionally create a full snapshot internally. Expiring an older snapshot preserves blocks required by retained restore points. Retention cleanup requires a newer snapshot, so the last successful snapshot can remain beyond 90 days. The schedule does not create an immediate backup when attached; the first automatic backup follows its Sunday window.

Snapshot storage is billed separately from the source disk. Using the configured region avoids the default multi-region storage selection and inter-region transfers. No additional VM, Cloud Scheduler job, or backup application is provisioned. Assess actual aggregate snapshot storage after backups begin; snapshot count alone does not determine cost.

Snapshots include private game data and any application credentials persisted on disk. They do not include RAM or external resources such as Secret Manager, DNS, and IAM. Preserve access restrictions and the OpenTofu configuration alongside the recovery process.

## Deploy and Verify

Use the existing authenticated deployment workflow:

```sh
npm run infra:fmt
npm run infra:validate
npm run infra:plan
npm run infra:apply
```

Review the plan before applying. Attaching the policy requires no disk replacement or application restart. The same deployment root manages the VM, so check for unrelated changes and any proposed start of a manually stopped VM.

Check the policy and disk attachment with the console or Google Cloud CLI. Replace `PROJECT_ID`, `REGION`, and `VM_ZONE` with the configured project, configured region, and deployed disk zone; these placeholders are command arguments, not additional environment settings.

```sh
gcloud compute resource-policies describe foundry-weekly-backup --project=PROJECT_ID --region=REGION
gcloud compute disks describe foundry-boot --project=PROJECT_ID --zone=VM_ZONE
gcloud compute snapshots list --project=PROJECT_ID --filter="sourceDisk:foundry-boot"
```

Confirm Sunday at `09:00`, 90-day retention, regional storage, `guestFlush: false`, and the policy reference on the boot disk. After the scheduled window, verify that a new snapshot reaches `READY`. Policy attachment alone does not validate snapshot creation or recovery. Test restoration into a separate disk and validate the recovered Foundry data before relying on backups; temporary recovery resources incur their own charges.

If the schedule is detached or deleted, its existing snapshots remain and automatic retention cleanup stops. Review and explicitly manage those snapshots when retiring or replacing the policy.

## References

- [Snapshot schedules and retention](https://docs.cloud.google.com/compute/docs/disks/about-snapshot-schedules)
- [Incremental snapshots](https://docs.cloud.google.com/compute/docs/disks/snapshots)
- [Snapshot consistency](https://docs.cloud.google.com/compute/docs/disks/snapshot-best-practices)
- [Snapshot pricing](https://cloud.google.com/compute/disks-image-pricing)
