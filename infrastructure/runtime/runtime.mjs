import { readFile, writeFile, mkdir, chmod, chown, rename, statfs } from "node:fs/promises";
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve4 } from "node:dns/promises";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const directory = "/opt/foundry";
const composeFile = `${directory}/compose.json`;
const metadataRoot = "http://metadata.google.internal/computeMetadata/v1/";

export function crc32c(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0x82f63b78 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function decodeCredentials(payload) {
  const bytes = Buffer.from(payload?.data ?? "", "base64");
  if (!bytes.length || String(crc32c(bytes)) !== String(payload?.dataCrc32c)) {
    throw new Error("Credential payload integrity verification failed.");
  }
  let credentials;
  try {
    credentials = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new Error("Credential payload must be valid JSON.");
  }
  const fields = [
    "foundry_username",
    "foundry_password",
    "foundry_license_key",
    "foundry_admin_key",
  ];
  if (
    !credentials ||
    Array.isArray(credentials) ||
    fields.some((key) => typeof credentials[key] !== "string" || !credentials[key].trim())
  ) {
    throw new Error(
      "Credential payload must contain all four nonempty Foundry credential strings.",
    );
  }
  return Object.fromEntries(fields.map((key) => [key, credentials[key]]));
}

export function dnsChange(records, names, address) {
  const additions = [];
  const deletions = [];
  for (const name of names) {
    const record = records.find((item) => item.type === "A" && item.name === `${name}.`);
    if (record?.ttl === 30 && record.rrdatas?.length === 1 && record.rrdatas[0] === address)
      continue;
    if (record) deletions.push(record);
    additions.push({ name: `${name}.`, type: "A", ttl: 30, rrdatas: [address] });
  }
  return { additions, deletions };
}

export function dnsRecordUrl(zoneUrl, name) {
  const url = new URL(`${zoneUrl}/rrsets`);
  url.searchParams.set("name", `${name}.`);
  url.searchParams.set("type", "A");
  return url.toString();
}

export function decodeDiscordWebhook(payload) {
  const bytes = Buffer.from(payload?.data ?? "", "base64");
  if (!bytes.length || String(crc32c(bytes)) !== String(payload?.dataCrc32c)) {
    throw new Error("Discord webhook payload integrity verification failed.");
  }
  const value = bytes.toString("utf8").trim();
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Discord webhook secret must contain a valid HTTPS webhook URL.");
  }
  if (
    url.protocol !== "https:" ||
    url.hostname !== "discord.com" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^\/api\/webhooks\/[0-9]+\/[^/]+$/.test(url.pathname)
  ) {
    throw new Error("Discord webhook secret must contain a Discord HTTPS webhook URL.");
  }
  return url.toString();
}

export function composeConfiguration(config) {
  return {
    name: "foundry",
    services: {
      foundry: {
        image: config.foundryImage,
        container_name: "foundry",
        hostname: "foundry-vtt",
        restart: "no",
        pull_policy: "missing",
        environment: {
          FOUNDRY_VERSION: config.foundryVersion,
          FOUNDRY_HOSTNAME: config.gameHostname,
          FOUNDRY_PROXY_SSL: "true",
          FOUNDRY_PROXY_PORT: "443",
          FOUNDRY_TELEMETRY: "false",
          CONTAINER_CACHE: "/data/container_cache",
          CONTAINER_PRESERVE_CONFIG: "false",
          CONTAINER_VERBOSE: "false",
        },
        ports: ["127.0.0.1:30000:30000"],
        volumes: [
          {
            type: "bind",
            source: `${directory}/data`,
            target: "/data",
            bind: { create_host_path: false },
          },
          {
            type: "bind",
            source: "/run/foundry/config.json",
            target: "/run/secrets/config.json",
            read_only: true,
            bind: { create_host_path: false },
          },
        ],
        stop_grace_period: "120s",
        logging: { driver: "json-file", options: { "max-size": "10m", "max-file": "3" } },
      },
      caddy: {
        image: config.caddyImage,
        container_name: "foundry-caddy",
        restart: "no",
        pull_policy: "missing",
        ports: ["80:80", "443:443"],
        volumes: [
          {
            type: "bind",
            source: `${directory}/Caddyfile`,
            target: "/etc/caddy/Caddyfile",
            read_only: true,
            bind: { create_host_path: false },
          },
          {
            type: "bind",
            source: `${directory}/caddy/data`,
            target: "/data",
            bind: { create_host_path: false },
          },
          {
            type: "bind",
            source: `${directory}/caddy/config`,
            target: "/config",
            bind: { create_host_path: false },
          },
        ],
        logging: { driver: "json-file", options: { "max-size": "10m", "max-file": "3" } },
      },
    },
  };
}

async function metadata(path) {
  const response = await fetch(metadataRoot + path, {
    headers: { "Metadata-Flavor": "Google" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error("Unable to retrieve VM metadata.");
  return response.text();
}

async function api(url, token, options = {}) {
  for (let attempt = 0; attempt < 5; attempt++) {
    let response;
    try {
      response = await fetch(url, {
        ...options,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      if (attempt === 4) throw new Error("Google API request failed before receiving a response.");
      await delay(2000 * (attempt + 1));
      continue;
    }
    if (response.ok) return response.json();
    if (![409, 429, 500, 502, 503, 504].includes(response.status) || attempt === 4) {
      throw new Error(
        `Google API request to ${new URL(url).hostname} failed with HTTP ${response.status}; payload omitted.`,
      );
    }
    await delay(2000 * (attempt + 1));
  }
}

function compose(args, { optional = false } = {}) {
  const result = spawnSync("/usr/bin/docker", ["compose", "-f", composeFile, ...args], {
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
  });
  if (!optional && (result.error || result.status !== 0)) {
    throw new Error("Docker Compose operation failed; inspect service status on the VM.");
  }
  return result;
}

async function proxy(config) {
  if (!existsSync(composeFile)) return;
  const running = spawnSync("/usr/bin/docker", ["inspect", "-f", "{{.State.Running}}", "foundry"], {
    encoding: "utf8",
  });
  if (running.status !== 0 || running.stdout.trim() !== "true") return;
  const address = await metadata("instance/network-interfaces/0/access-configs/0/external-ip");
  const names = [config.entryHostname, config.gameHostname];
  const resolved = await Promise.all(names.map((name) => resolve4(name).catch(() => [])));
  if (!resolved.every((addresses) => addresses.length === 1 && addresses[0] === address)) {
    compose(["stop", "caddy"], { optional: true });
    console.log(
      "Waiting for public DNS delegation and A-record propagation before starting HTTPS.",
    );
    return;
  }
  compose(["up", "-d", "caddy"]);
  console.log("HTTPS proxy started after public DNS validation.");
}

async function start(config) {
  if (!/^[1-9][0-9]*$/.test(config.secretVersion))
    throw new Error("Select an explicit numeric credential version before activation.");
  const token = JSON.parse(await metadata("instance/service-accounts/default/token")).access_token;
  const secretUrl = `https://secretmanager.googleapis.com/v1/projects/${config.projectId}/secrets/${config.secretId}/versions/${config.secretVersion}:access`;
  const secret = await api(secretUrl, token);
  const credentials = decodeCredentials(secret.payload);

  await mkdir("/run/foundry", { recursive: true, mode: 0o700 });
  if ((await statfs("/run/foundry")).type !== 0x01021994)
    throw new Error("Credential delivery directory must reside on tmpfs.");
  await chmod("/run/foundry", 0o700);
  await writeFile("/run/foundry/config.json.new", JSON.stringify(credentials), { mode: 0o400 });
  await chmod("/run/foundry/config.json.new", 0o400);
  await chown("/run/foundry/config.json.new", 1000, 1000);
  await rename("/run/foundry/config.json.new", "/run/foundry/config.json");

  for (const path of [
    `${directory}/data`,
    `${directory}/caddy/data`,
    `${directory}/caddy/config`,
  ]) {
    await mkdir(path, { recursive: true, mode: 0o700 });
  }
  await chown(`${directory}/data`, 1000, 1000);
  await writeFile(composeFile, JSON.stringify(composeConfiguration(config), null, 2), {
    mode: 0o600,
  });
  await writeFile(
    `${directory}/Caddyfile`,
    `${config.entryHostname}, ${config.gameHostname} {\n  reverse_proxy foundry:30000\n}\n`,
    { mode: 0o600 },
  );

  const address = await metadata("instance/network-interfaces/0/access-configs/0/external-ip");
  const zoneUrl = `https://dns.googleapis.com/dns/v1/projects/${config.projectId}/managedZones/${config.dnsZone}`;
  const names = [config.entryHostname, config.gameHostname];
  const current = await Promise.all(names.map((name) => api(dnsRecordUrl(zoneUrl, name), token)));
  const change = dnsChange(
    current.flatMap((result) => result.rrsets ?? []),
    names,
    address,
  );
  if (change.additions.length)
    await api(`${zoneUrl}/changes`, token, { method: "POST", body: JSON.stringify(change) });
  console.log("Pinned credentials loaded and DNS records updated.");
  compose(["up", "-d", "--force-recreate", "foundry"]);
  for (let attempt = 0; attempt < 90; attempt++) {
    const state = spawnSync("/usr/bin/docker", ["inspect", "-f", "{{.State.Status}}", "foundry"], {
      encoding: "utf8",
    });
    if (state.status !== 0 || ["exited", "dead"].includes(state.stdout.trim())) {
      throw new Error("Foundry exited during startup; inspect its status on the VM.");
    }
    const response = await fetch("http://127.0.0.1:30000/", {
      redirect: "manual",
      signal: AbortSignal.timeout(2000),
    }).catch(() => null);
    if (response && response.status < 500) break;
    if (attempt === 89)
      throw new Error("Foundry did not become HTTP-ready before the startup deadline.");
    await delay(3000);
  }
  console.log("Pinned Foundry container is HTTP-ready.");
  await proxy(config);
}

function checkedCommand(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8", maxBuffer: 1024 * 1024 });
  if (result.error || result.status !== 0) throw new Error("Socket inspection command failed.");
  return result.stdout.trim();
}

export function hasActiveConnections() {
  const pid = checkedCommand("/usr/bin/docker", ["inspect", "-f", "{{.State.Pid}}", "foundry"]);
  if (!/^[1-9][0-9]*$/.test(pid)) throw new Error("Foundry container process is unavailable.");
  const foundrySockets = checkedCommand("/usr/bin/nsenter", [
    "--target",
    pid,
    "--net",
    "/usr/bin/ss",
    "-Htn",
    "state",
    "established",
    "sport",
    "=",
    ":30000",
  ]);
  if (foundrySockets) return true;
  return Boolean(
    checkedCommand("/usr/bin/ss", ["-Htn", "state", "established", "sport", "=", ":22"]),
  );
}

export function parseCpuCounters(text) {
  const fields = text.trim().split(/\s+/);
  if (fields[0] !== "cpu" || fields.length < 5) throw new Error("CPU counters are unavailable.");
  const counters = fields.slice(1).map(Number);
  if (counters.some((value) => !Number.isFinite(value) || value < 0))
    throw new Error("CPU counters are invalid.");
  return {
    total: counters.slice(0, 8).reduce((sum, value) => sum + value, 0),
    idle: counters[3] + (counters[4] ?? 0),
  };
}

export function cpuUtilization(previous, current) {
  const total = current.total - previous.total;
  const idle = current.idle - previous.idle;
  if (total <= 0 || idle < 0 || idle > total) throw new Error("CPU counter interval is invalid.");
  return ((total - idle) / total) * 100;
}

export function defaultNetworkInterface(routeText) {
  const routes = routeText
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.trim().split(/\s+/))
    .filter((fields) => fields[1] === "00000000" && (Number.parseInt(fields[3], 16) & 1) !== 0)
    .sort((left, right) => Number(left[6]) - Number(right[6]));
  if (!routes[0]?.[0]) throw new Error("Default network interface is unavailable.");
  return routes[0][0];
}

export function parseNetworkCounters(text, interfaceName) {
  const line = text
    .split(/\r?\n/)
    .find((entry) => entry.trimStart().startsWith(`${interfaceName}:`));
  if (!line) throw new Error("Default network interface counters are unavailable.");
  const counters = line
    .slice(line.indexOf(":") + 1)
    .trim()
    .split(/\s+/)
    .map(Number);
  if (counters.length < 9 || counters.some((value) => !Number.isFinite(value) || value < 0))
    throw new Error("Network counters are invalid.");
  return { received: counters[0], sent: counters[8] };
}

export function thresholdTransitions(state, readings, thresholds) {
  const labels = {
    disk: { name: "Disk usage", unit: "%" },
    cpu: { name: "CPU utilization", unit: "%" },
    networkReceived: { name: "Incoming network throughput", unit: "Mbps" },
    networkSent: { name: "Outgoing network throughput", unit: "Mbps" },
  };
  const events = [];
  for (const [key, value] of Object.entries(readings)) {
    if (!Number.isFinite(value) || !labels[key]) continue;
    const threshold = thresholds[key];
    const overThreshold = value > threshold;
    if (Boolean(state[key]) === overThreshold) continue;
    const { name, unit } = labels[key];
    events.push({
      key,
      overThreshold,
      message: overThreshold
        ? `⚠️ ${name} crossed its threshold: ${value.toFixed(1)} ${unit} (limit ${threshold} ${unit}).`
        : `✅ ${name} cleared: ${value.toFixed(1)} ${unit} (limit ${threshold} ${unit}).`,
    });
  }
  return events;
}

async function sendDiscordMessage(webhookUrl, content) {
  let response;
  try {
    response = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    console.error("Discord notification request failed; retrying on the next poll.");
    return false;
  }
  if (!response.ok) {
    console.error(
      `Discord notification returned HTTP ${response.status}; retrying on the next poll.`,
    );
    return false;
  }
  return true;
}

async function loadThresholdState(path) {
  try {
    const value = JSON.parse(await readFile(path, "utf8"));
    return Object.fromEntries(
      ["disk", "cpu", "networkReceived", "networkSent"].map((key) => [key, value[key] === true]),
    );
  } catch (error) {
    if (error.code !== "ENOENT")
      console.error("Monitor alert state could not be read; starting fresh.");
    return { disk: false, cpu: false, networkReceived: false, networkSent: false };
  }
}

async function saveThresholdState(path, state) {
  const temporaryPath = `${path}.new`;
  await writeFile(temporaryPath, JSON.stringify(state), { mode: 0o600 });
  await chmod(temporaryPath, 0o600);
  await rename(temporaryPath, path);
}

async function readResourceMetrics(previousCpu, previousNetwork, elapsedSeconds) {
  const metrics = {};
  try {
    const filesystem = await statfs("/");
    metrics.disk = ((filesystem.blocks - filesystem.bfree) / filesystem.blocks) * 100;
  } catch {
    console.error("Disk usage check failed; retaining the previous alert state.");
  }

  let nextCpu = previousCpu;
  try {
    const current = parseCpuCounters(
      await readFile("/proc/stat", "utf8").then((text) => text.split(/\r?\n/, 1)[0]),
    );
    if (previousCpu) metrics.cpu = cpuUtilization(previousCpu, current);
    nextCpu = current;
  } catch {
    console.error("CPU usage check failed; retaining the previous alert state.");
  }

  let nextNetwork = previousNetwork;
  try {
    const [routeText, networkText] = await Promise.all([
      readFile("/proc/net/route", "utf8"),
      readFile("/proc/net/dev", "utf8"),
    ]);
    const interfaceName = defaultNetworkInterface(routeText);
    const current = parseNetworkCounters(networkText, interfaceName);
    if (previousNetwork && previousNetwork.interfaceName === interfaceName) {
      const received = current.received - previousNetwork.received;
      const sent = current.sent - previousNetwork.sent;
      if (received >= 0 && sent >= 0 && elapsedSeconds > 0) {
        metrics.networkReceived = (received * 8) / elapsedSeconds / 1_000_000;
        metrics.networkSent = (sent * 8) / elapsedSeconds / 1_000_000;
      }
    }
    nextNetwork = { ...current, interfaceName };
  } catch {
    console.error("Network usage check failed; retaining the previous alert state.");
  }
  return { metrics, nextCpu, nextNetwork };
}

async function monitor(config) {
  if (!/^[1-9][0-9]*$/.test(config.idleWebhookSecretVersion ?? "")) {
    console.log("Discord monitoring alerts are disabled; no webhook secret version is selected.");
    return;
  }
  const token = JSON.parse(await metadata("instance/service-accounts/default/token")).access_token;
  const secretUrl = `https://secretmanager.googleapis.com/v1/projects/${config.projectId}/secrets/${config.idleWebhookSecretId}/versions/${config.idleWebhookSecretVersion}:access`;
  const secret = await api(secretUrl, token);
  const webhookUrl = decodeDiscordWebhook(secret.payload);
  console.log("Discord monitoring webhook loaded.");

  const idleTimeoutMinutes = config.idleTimeoutMinutes ?? 30;
  if (
    !Number.isInteger(idleTimeoutMinutes) ||
    idleTimeoutMinutes < 1 ||
    idleTimeoutMinutes > 1440
  ) {
    throw new Error("Idle timeout must be a whole number of minutes from 1 to 1440.");
  }
  const pollIntervalMs = 60_000;
  const idleThresholdMs = idleTimeoutMinutes * 60_000;
  const thresholds = {
    disk: config.monitorDiskThresholdPercent ?? 80,
    cpu: config.monitorCpuThresholdPercent ?? 85,
    networkReceived: config.monitorNetworkThresholdMbps ?? 50,
    networkSent: config.monitorNetworkThresholdMbps ?? 50,
  };
  for (const [name, value] of Object.entries(thresholds)) {
    if (!Number.isFinite(value) || value <= 0)
      throw new Error(`Monitor threshold ${name} must be a positive number.`);
  }
  const statePath = `${process.env.STATE_DIRECTORY ?? "/var/lib/foundry-monitor"}/threshold-state.json`;
  const thresholdState = await loadThresholdState(statePath);
  let lastActivityAt = Date.now();
  let notificationSent = false;
  let previousCpu = null;
  let previousNetwork = null;
  let previousPollAt = Date.now();
  while (true) {
    await delay(pollIntervalMs);
    const now = Date.now();
    const { metrics, nextCpu, nextNetwork } = await readResourceMetrics(
      previousCpu,
      previousNetwork,
      (now - previousPollAt) / 1000,
    );
    previousCpu = nextCpu;
    previousNetwork = nextNetwork;
    previousPollAt = now;
    const events = thresholdTransitions(thresholdState, metrics, thresholds);
    if (
      events.length &&
      (await sendDiscordMessage(webhookUrl, events.map((event) => event.message).join("\n")))
    ) {
      const previousState = { ...thresholdState };
      for (const event of events) thresholdState[event.key] = event.overThreshold;
      try {
        await saveThresholdState(statePath, thresholdState);
      } catch {
        Object.assign(thresholdState, previousState);
        console.error(
          "Monitor alert state could not be saved; a later restart might repeat an alert.",
        );
      }
    }

    let active;
    try {
      active = hasActiveConnections();
    } catch {
      console.error("Idle activity check failed; treating the VM as active.");
      active = true;
    }

    if (active) {
      lastActivityAt = Date.now();
      notificationSent = false;
      continue;
    }
    if (notificationSent || Date.now() - lastActivityAt < idleThresholdMs) continue;

    const content = `Foundry has been idle for ${idleTimeoutMinutes} minute${idleTimeoutMinutes === 1 ? "" : "s"} and is still running.`;
    if (!(await sendDiscordMessage(webhookUrl, content))) continue;
    notificationSent = true;
    console.log("Discord idle notification sent; the VM remains running.");
  }
}

async function main() {
  const config = JSON.parse(await readFile(`${directory}/runtime-config.json`, "utf8"));
  if (process.argv[2] === "start") await start(config);
  else if (process.argv[2] === "proxy") await proxy(config);
  else if (process.argv[2] === "monitor") await monitor(config);
  else throw new Error("Expected start, proxy, or monitor command.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    if (process.argv[2] === "start" && existsSync(composeFile))
      compose(["down"], { optional: true });
    console.error(error.message);
    process.exitCode = 1;
  });
}
