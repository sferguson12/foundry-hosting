import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

export function parseConfiguration(text) {
  const values = parseEnv(text);
  const projectId = values.GCP_PROJECT_ID;
  const baseDomain = values.BASE_DOMAIN;
  const region = values.GCP_REGION;
  const machineType = values.GCP_MACHINE_TYPE;
  const foundryImageTag = values.FOUNDRY_IMAGE_TAG;
  const foundryVersion = values.FOUNDRY_VERSION;
  const foundrySecretVersion = values.FOUNDRY_SECRET_VERSION || "";
  const idleDiscordWebhookSecretVersion = values.IDLE_DISCORD_WEBHOOK_SECRET_VERSION || "";
  const idleTimeoutMinutes = values.IDLE_TIMEOUT_MINUTES || "30";
  const monitorDiskThresholdPercent = values.MONITOR_DISK_THRESHOLD_PERCENT || "80";
  const monitorCpuThresholdPercent = values.MONITOR_CPU_THRESHOLD_PERCENT || "85";
  const monitorNetworkThresholdMbps = values.MONITOR_NETWORK_THRESHOLD_MBPS || "50";
  if (!projectId || !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId)) {
    throw new Error("Set GCP_PROJECT_ID to a valid GCP project ID in .env.");
  }
  if (
    !baseDomain ||
    baseDomain.length > 253 ||
    !baseDomain.includes(".") ||
    !baseDomain.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
  ) {
    throw new Error("Set BASE_DOMAIN to a DNS domain without a scheme, path, or trailing dot.");
  }
  if (!region || !/^[a-z]+-[a-z]+[0-9]+$/.test(region)) {
    throw new Error("Set GCP_REGION to a GCP region such as us-central1 in .env.");
  }
  if (!machineType || !/^[a-z][a-z0-9-]+$/.test(machineType))
    throw new Error("Set GCP_MACHINE_TYPE to a GCP machine type name in .env.");
  if (!foundryImageTag || !/^14\.\d+\.\d+$/.test(foundryImageTag)) {
    throw new Error("Set FOUNDRY_IMAGE_TAG to an exact Felddy 14 image tag, such as 14.370.1.");
  }
  if (!foundryVersion || !/^14\.\d+$/.test(foundryVersion)) {
    throw new Error("Set FOUNDRY_VERSION to an exact Foundry 14 release, such as 14.371.");
  }
  if (foundrySecretVersion && !/^[1-9][0-9]*$/.test(foundrySecretVersion)) {
    throw new Error(
      "FOUNDRY_SECRET_VERSION must be an explicit positive version number, or empty to keep the VM stopped.",
    );
  }
  if (idleDiscordWebhookSecretVersion && !/^[1-9][0-9]*$/.test(idleDiscordWebhookSecretVersion)) {
    throw new Error(
      "IDLE_DISCORD_WEBHOOK_SECRET_VERSION must be an explicit positive version number, or empty to disable Discord notifications.",
    );
  }
  if (!/^[1-9][0-9]*$/.test(idleTimeoutMinutes) || Number(idleTimeoutMinutes) > 1440) {
    throw new Error("IDLE_TIMEOUT_MINUTES must be a whole number from 1 to 1440.");
  }
  for (const [name, value] of [
    ["MONITOR_DISK_THRESHOLD_PERCENT", monitorDiskThresholdPercent],
    ["MONITOR_CPU_THRESHOLD_PERCENT", monitorCpuThresholdPercent],
  ]) {
    if (!/^(?:[1-9]|[1-9][0-9]|100)$/.test(value)) {
      throw new Error(`${name} must be a whole number from 1 to 100.`);
    }
  }
  if (
    !/^[1-9][0-9]*$/.test(monitorNetworkThresholdMbps) ||
    Number(monitorNetworkThresholdMbps) > 100000
  ) {
    throw new Error("MONITOR_NETWORK_THRESHOLD_MBPS must be a whole number from 1 to 100000.");
  }
  return {
    projectId,
    baseDomain: baseDomain.toLowerCase(),
    region,
    machineType,
    foundryImageTag,
    foundryVersion,
    foundrySecretVersion,
    idleDiscordWebhookSecretVersion,
    idleTimeoutMinutes: Number(idleTimeoutMinutes),
    monitorDiskThresholdPercent: Number(monitorDiskThresholdPercent),
    monitorCpuThresholdPercent: Number(monitorCpuThresholdPercent),
    monitorNetworkThresholdMbps: Number(monitorNetworkThresholdMbps),
  };
}

export function loadConfiguration(root) {
  let text;
  try {
    text = readFileSync(new URL(".env", root), "utf8");
  } catch {
    throw new Error(
      "Create .env from .env.example and fill in the required project, region, domain, and Foundry settings.",
    );
  }
  return parseConfiguration(text);
}

export function verifyProject(project, config) {
  if (
    project.projectId !== config.projectId ||
    project.lifecycleState !== "ACTIVE" ||
    !/^\d+$/.test(String(project.projectNumber))
  ) {
    throw new Error("The returned project does not match the configured active project.");
  }
}

export function verifyBucket(bucket, projectNumber, region) {
  if (String(bucket.projectNumber) !== String(projectNumber)) {
    throw new Error("The state bucket belongs to a different project.");
  }
  if (bucket.location?.toLowerCase() !== region) {
    throw new Error("The existing state bucket is in a different region.");
  }
  if (
    bucket.iamConfiguration?.uniformBucketLevelAccess?.enabled !== true ||
    bucket.iamConfiguration?.publicAccessPrevention !== "enforced" ||
    bucket.versioning?.enabled !== true
  ) {
    throw new Error(
      "The state bucket requires uniform access, public access prevention, and versioning.",
    );
  }
}
