import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { loadConfiguration, verifyProject, verifyBucket } from "./config.mjs";

const root = new URL("../../", import.meta.url);
const infrastructure = fileURLToPath(new URL("../", import.meta.url));
const local = join(infrastructure, ".local");
const command = process.argv[2];
const commands = [
  "check",
  "bootstrap",
  "init",
  "plan",
  "apply",
  "verify",
  "details",
  "start",
  "stop",
  "fmt",
  "validate",
];

function findExecutable(name) {
  for (const directory of (process.env.PATH ?? "").split(delimiter)) {
    const candidate = join(directory.replace(/^"|"$/g, ""), name);
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`Install ${name} and make it available on PATH.`);
}

function run(executable, args, { env = {}, visible = false, allowFailure = false } = {}) {
  const result = spawnSync(executable, args, {
    cwd: infrastructure,
    env: { ...process.env, CLOUDSDK_CORE_DISABLE_FILE_LOGGING: "true", ...env },
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    stdio: visible ? "inherit" : "pipe",
    windowsHide: true,
  });
  if (result.error) throw new Error(`Could not start ${executable}: ${result.error.message}`);
  if (result.status !== 0 && !allowFailure) {
    const error = new Error(`Command failed (${result.status}). ${result.stderr?.trim() ?? ""}`);
    throw error;
  }
  return { status: result.status, stdout: result.stdout?.trim() ?? "" };
}

function gcloud(args) {
  if (process.platform === "win32") {
    return run("pwsh", [
      "-NoProfile",
      "-NonInteractive",
      "-File",
      findExecutable("gcloud.ps1"),
      ...args,
      "--quiet",
    ]);
  }
  return run("gcloud", [...args, "--quiet"]);
}

function cloudJson(args) {
  return JSON.parse(gcloud([...args, "--format=json"]).stdout);
}

function removeRuntimeDnsRecords(hosting, config, projectFlag) {
  const expectedZone = `vtt.${config.baseDomain}.`;
  const zone = cloudJson(["dns", "managed-zones", "describe", hosting.dns_zone, projectFlag]);
  if (zone.dnsName !== expectedZone) {
    throw new Error("Refusing to change DNS records in an unexpected managed zone.");
  }

  const names = new Set([expectedZone, `game.${expectedZone}`]);
  const records = cloudJson([
    "dns",
    "record-sets",
    "list",
    `--zone=${hosting.dns_zone}`,
    projectFlag,
  ]);
  const staleRecords = records.filter((record) => names.has(record.name) && record.type === "A");
  for (const record of staleRecords) {
    gcloud([
      "dns",
      "record-sets",
      "delete",
      record.name,
      "--type=A",
      `--zone=${hosting.dns_zone}`,
      projectFlag,
    ]);
  }
  console.log(
    staleRecords.length
      ? `Removed ${staleRecords.length} VM DNS A record(s) before shutdown.`
      : "No VM DNS A records needed removal before shutdown.",
  );
}

function stopHostingVm(hosting, config, projectFlag) {
  removeRuntimeDnsRecords(hosting, config, projectFlag);
  const instance = cloudJson([
    "compute",
    "instances",
    "describe",
    hosting.instance_name,
    `--zone=${hosting.zone}`,
    projectFlag,
  ]);
  if (instance.status !== "TERMINATED") {
    gcloud([
      "compute",
      "instances",
      "stop",
      hosting.instance_name,
      `--zone=${hosting.zone}`,
      projectFlag,
    ]);
  }
  console.log("Foundry VM stopped; ephemeral-IP DNS records are cleared.");
}

function tofuExecutable() {
  const name = process.platform === "win32" ? "tofu.exe" : "tofu";
  const installed = join(infrastructure, ".tools", "opentofu", name);
  return existsSync(installed) ? installed : findExecutable(name);
}

function writeBackend(bucket) {
  mkdirSync(local, { recursive: true });
  writeFileSync(
    join(local, "backend.hcl"),
    `bucket = ${JSON.stringify(bucket)}\nprefix = "foundry/hosting"\n`,
  );
}

function assertBackend(bucket, { optional = false } = {}) {
  if (
    existsSync(join(infrastructure, "terraform.tfstate")) ||
    existsSync(join(infrastructure, "terraform.tfstate.backup"))
  ) {
    throw new Error(
      "Local deployment state exists. Recover or migrate it explicitly before continuing.",
    );
  }
  const metadata = join(infrastructure, ".terraform", "terraform.tfstate");
  if (!existsSync(metadata)) {
    if (optional) return;
    throw new Error("Initialize the remote backend with npm run infra:init first.");
  }
  const backend = JSON.parse(readFileSync(metadata, "utf8")).backend;
  if (
    backend?.type !== "gcs" ||
    backend.config.bucket !== bucket ||
    backend.config.prefix !== "foundry/hosting"
  ) {
    throw new Error(
      "Initialized backend differs from the target. Use a separate checkout for a different deployment.",
    );
  }
  const workspace = join(infrastructure, ".terraform", "environment");
  if (
    (process.env.TF_WORKSPACE && process.env.TF_WORKSPACE !== "default") ||
    (existsSync(workspace) && readFileSync(workspace, "utf8").trim() !== "default")
  ) {
    throw new Error("This deployment uses the default workspace only.");
  }
}

async function main() {
  if (!commands.includes(command) || process.argv.length !== 3) {
    throw new Error(`Usage: node infrastructure/scripts/foundation.mjs <${commands.join("|")}>`);
  }
  if (command === "fmt" || command === "validate") {
    run(
      tofuExecutable(),
      command === "fmt" ? ["fmt", "-check", "-recursive"] : ["validate", "-no-color"],
      { visible: true },
    );
    return;
  }

  const config = loadConfiguration(root);
  const accounts = cloudJson(["auth", "list"]).filter((account) => account.status === "ACTIVE");
  if (accounts.length !== 1)
    throw new Error("Sign in to the intended account with gcloud auth login.");
  const project = cloudJson(["projects", "describe", config.projectId]);
  verifyProject(project, config);
  const billing = cloudJson([
    "billing",
    "projects",
    "describe",
    config.projectId,
    `--project=${config.projectId}`,
  ]);
  if (billing.billingEnabled !== true)
    throw new Error("Enable billing on the target project before bootstrap.");
  console.log("Active GCP project and billing verified.");
  if (command === "check") return;

  const bucket = `foundry-tofu-state-${project.projectNumber}-${config.region}`;
  const bucketUrl = `gs://${bucket}`;
  const projectFlag = `--project=${config.projectId}`;
  assertBackend(bucket, { optional: command === "bootstrap" || command === "init" });

  if (command === "bootstrap") {
    const services = cloudJson(["services", "list", "--enabled", projectFlag]);
    if (!services.some((service) => service.config?.name === "storage.googleapis.com")) {
      gcloud(["services", "enable", "storage.googleapis.com", projectFlag]);
    }
    const buckets = cloudJson(["storage", "buckets", "list", projectFlag]);
    const exists = buckets.some(
      (item) => item.name === bucket || item.name === bucketUrl || item.id === bucket,
    );
    if (!exists) {
      gcloud([
        "storage",
        "buckets",
        "create",
        bucketUrl,
        projectFlag,
        `--location=${config.region}`,
        "--default-storage-class=STANDARD",
        "--uniform-bucket-level-access",
        "--public-access-prevention",
      ]);
      console.log("Created the remote state bucket.");
    }
    const metadata = cloudJson(["storage", "buckets", "describe", bucketUrl, "--raw", projectFlag]);
    if (
      String(metadata.projectNumber) !== String(project.projectNumber) ||
      metadata.location?.toLowerCase() !== config.region
    ) {
      throw new Error(
        "The existing bucket project or region differs from the deployment; no bucket settings changed.",
      );
    }
    gcloud([
      "storage",
      "buckets",
      "update",
      bucketUrl,
      projectFlag,
      "--uniform-bucket-level-access",
      "--public-access-prevention",
      "--versioning",
    ]);
  }
  verifyBucket(
    cloudJson(["storage", "buckets", "describe", bucketUrl, "--raw", projectFlag]),
    project.projectNumber,
    config.region,
  );
  console.log("State bucket ownership, region, versioning, and access protections verified.");
  writeBackend(bucket);
  if (command === "bootstrap") return;

  // A fresh token per command stays in the child process environment, never in files or CLI arguments.
  const token = gcloud(["auth", "print-access-token"]).stdout;
  if (!token || /\s/.test(token))
    throw new Error("Unable to obtain an access token; run gcloud auth login.");
  const env = {
    GOOGLE_OAUTH_ACCESS_TOKEN: token,
    TF_VAR_project_id: config.projectId,
    TF_VAR_base_domain: config.baseDomain,
    TF_VAR_region: config.region,
    TF_VAR_machine_type: config.machineType,
    TF_VAR_foundry_image_tag: config.foundryImageTag,
    TF_VAR_foundry_version: config.foundryVersion,
    TF_VAR_foundry_secret_version: config.foundrySecretVersion,
    TF_VAR_idle_discord_webhook_secret_version: config.idleDiscordWebhookSecretVersion,
    TF_VAR_monitor_disk_threshold_percent: String(config.monitorDiskThresholdPercent),
    TF_VAR_monitor_cpu_threshold_percent: String(config.monitorCpuThresholdPercent),
    TF_VAR_monitor_network_threshold_mbps: String(config.monitorNetworkThresholdMbps),
    TF_IN_AUTOMATION: "true",
    TF_LOG: "OFF",
  };
  const tofu = (args, visible = true) => run(tofuExecutable(), args, { env, visible });
  if (command === "init") {
    tofu(["init", "-input=false", "-no-color", "-backend-config=.local/backend.hcl"]);
    assertBackend(bucket);
    const metadata = readFileSync(join(infrastructure, ".terraform", "terraform.tfstate"), "utf8");
    if (metadata.includes(token))
      throw new Error("Unexpected credential persistence in backend metadata.");
  } else if (command === "plan") {
    tofu([
      "plan",
      "-input=false",
      "-no-color",
      "-lock-timeout=60s",
      "-out=.local/foundation.tfplan",
    ]);
    writeFileSync(join(local, "plan-context.json"), JSON.stringify({ ...config, bucket }));
  } else if (command === "apply") {
    const context = join(local, "plan-context.json");
    if (
      !existsSync(context) ||
      readFileSync(context, "utf8") !== JSON.stringify({ ...config, bucket })
    ) {
      throw new Error(
        "Create a plan for the current environment with npm run infra:plan before applying.",
      );
    }
    const plan = JSON.parse(tofu(["show", "-json", ".local/foundation.tfplan"], false).stdout);
    const applyWillStopVm = plan.resource_changes?.some(
      (resource) =>
        resource.type === "google_compute_instance" &&
        resource.change.actions.some((action) => action === "create" || action === "update") &&
        resource.change.after?.desired_status === "TERMINATED",
    );
    if (applyWillStopVm) {
      const state = JSON.parse(tofu(["state", "pull"], false).stdout);
      const hosting = state.outputs?.hosting?.value;
      if (hosting?.dns_zone) stopHostingVm(hosting, config, projectFlag);
    }
    tofu(["apply", "-input=false", "-no-color", "-lock-timeout=60s", ".local/foundation.tfplan"]);
  } else if (command === "start" || command === "stop") {
    const state = JSON.parse(tofu(["state", "pull"], false).stdout);
    const hosting = state.outputs?.hosting?.value;
    if (!hosting?.instance_name || !hosting.zone?.startsWith(`${config.region}-`)) {
      throw new Error(
        "Provision the configured regional hosting resources before changing VM status.",
      );
    }
    if (command === "stop") {
      stopHostingVm(hosting, config, projectFlag);
    } else {
      gcloud([
        "compute",
        "instances",
        command,
        hosting.instance_name,
        `--zone=${hosting.zone}`,
        projectFlag,
      ]);
      console.log("Foundry VM started; runtime readiness follows boot.");
    }
  } else if (command === "verify" || command === "details") {
    const state = JSON.parse(tofu(["state", "pull"], false).stdout);
    if (
      state.outputs?.project_id?.value !== config.projectId ||
      state.outputs?.entry_hostname?.value !== `vtt.${config.baseDomain}` ||
      state.outputs?.game_hostname?.value !== `game.vtt.${config.baseDomain}` ||
      state.outputs?.foundry_image?.value !==
        `ghcr.io/felddy/foundryvtt:${config.foundryImageTag}` ||
      state.outputs?.foundry_version?.value !== config.foundryVersion
    ) {
      throw new Error("Remote state outputs differ from the current configuration.");
    }
    cloudJson([
      "storage",
      "objects",
      "describe",
      `${bucketUrl}/foundry/hosting/default.tfstate`,
      projectFlag,
    ]);
    assertBackend(bucket);
    console.log(
      "Remote state object and deployment outputs verified; no local deployment state exists.",
    );
    if (state.outputs?.hosting) {
      const hosting = state.outputs.hosting.value;
      const instance = cloudJson([
        "compute",
        "instances",
        "describe",
        hosting.instance_name,
        `--zone=${hosting.zone}`,
        projectFlag,
      ]);
      if (
        instance.machineType?.split("/").at(-1) !== config.machineType ||
        !instance.zone?.split("/").at(-1)?.startsWith(`${config.region}-`) ||
        instance.networkInterfaces?.[0]?.accessConfigs?.[0]?.networkTier !== "STANDARD" ||
        instance.disks?.[0]?.autoDelete !== false ||
        instance.deletionProtection !== true ||
        instance.serviceAccounts?.[0]?.email !== hosting.vm_account ||
        !instance.serviceAccounts?.[0]?.scopes?.includes(
          "https://www.googleapis.com/auth/cloud-platform",
        )
      ) {
        throw new Error(
          "Deployed VM sizing, region, networking, disk protection, or runtime identity differs from the design.",
        );
      }
      const diskName = instance.disks[0].source.split("/").at(-1);
      const disk = cloudJson([
        "compute",
        "disks",
        "describe",
        diskName,
        `--zone=${hosting.zone}`,
        projectFlag,
      ]);
      if (!disk.type.endsWith("/pd-standard") || Number(disk.sizeGb) !== 15) {
        throw new Error("Deployed boot disk does not match the expected type and size.");
      }
      const secretPolicy = cloudJson([
        "secrets",
        "get-iam-policy",
        hosting.foundry_secret_id,
        projectFlag,
      ]);
      if (
        !secretPolicy.bindings?.some(
          (binding) =>
            binding.role === "roles/secretmanager.secretAccessor" &&
            binding.members?.includes(`serviceAccount:${hosting.vm_account}`),
        )
      ) {
        throw new Error("The runtime secret access grant is missing.");
      }
      const idleWebhookPolicy = cloudJson([
        "secrets",
        "get-iam-policy",
        hosting.idle_webhook_secret_id,
        projectFlag,
      ]);
      if (
        !idleWebhookPolicy.bindings?.some(
          (binding) =>
            binding.role === "roles/secretmanager.secretAccessor" &&
            binding.members?.includes(`serviceAccount:${hosting.vm_account}`),
        )
      ) {
        throw new Error("The Discord notification secret access grant is missing.");
      }
      const zone = cloudJson(["dns", "managed-zones", "describe", hosting.dns_zone, projectFlag]);
      if (zone.dnsName !== `vtt.${config.baseDomain}.`)
        throw new Error("Unexpected DNS delegation zone.");
      console.log(
        `Hosting verified: STANDARD networking, persistent disk, secret IAM, and DNS zone. VM status: ${instance.status}.`,
      );
      if (command === "details") {
        const versions = cloudJson([
          "secrets",
          "versions",
          "list",
          hosting.foundry_secret_id,
          projectFlag,
        ]);
        console.log(`Foundry secret: ${hosting.foundry_secret_url}`);
        console.log(
          `Enabled secret versions: ${
            versions
              .filter((version) => version.state === "ENABLED")
              .map((version) => version.name.split("/").at(-1))
              .join(", ") || "none"
          }`,
        );
        const webhookVersions = cloudJson([
          "secrets",
          "versions",
          "list",
          hosting.idle_webhook_secret_id,
          projectFlag,
        ]);
        console.log(`Discord notification webhook secret: ${hosting.idle_webhook_secret_url}`);
        console.log(
          `Enabled webhook secret versions: ${
            webhookVersions
              .filter((version) => version.state === "ENABLED")
              .map((version) => version.name.split("/").at(-1))
              .join(", ") || "none"
          }`,
        );
        console.log(`DNS nameservers: ${zone.nameServers.join(", ")}`);
      }
    } else if (command === "details") {
      throw new Error("Provision hosting resources before requesting their details.");
    }
  }
}

main().catch((error) => {
  let message = error.message;
  try {
    const config = loadConfiguration(root);
    for (const value of [config.projectId, config.baseDomain])
      message = message.replaceAll(value, "[local setting]");
  } catch {
    /* Configuration errors already omit values. */
  }
  console.error(message.replace(/ya29\.[^\s"']+/g, "[redacted token]"));
  process.exitCode = 1;
});
