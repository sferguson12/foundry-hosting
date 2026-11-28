import test from "node:test";
import assert from "node:assert/strict";
import {
  crc32c,
  decodeCredentials,
  dnsChange,
  dnsRecordUrl,
  composeConfiguration,
} from "./runtime.mjs";

test("validates payload integrity and rejects missing admin credentials without leaking values", () => {
  assert.equal(crc32c(Buffer.from("123456789")), 0xe3069283);
  const credentials = Object.fromEntries(
    ["foundry_username", "foundry_password", "foundry_license_key", "foundry_admin_key"].map(
      (key) => [key, "private-placeholder"],
    ),
  );
  const encode = (data) => {
    const bytes = Buffer.from(JSON.stringify(data));
    return { data: bytes.toString("base64"), dataCrc32c: String(crc32c(bytes)) };
  };
  assert.deepEqual(decodeCredentials(encode(credentials)), credentials);
  assert.throws(() => decodeCredentials({ ...encode(credentials), dataCrc32c: "0" }), /integrity/);
  assert.throws(
    () => decodeCredentials(encode({ ...credentials, foundry_admin_key: "" })),
    (error) => !error.message.includes("private-placeholder"),
  );
});

test("DNS changes only update the configured names and skip unchanged records", () => {
  const records = [
    { name: "vtt.example.com.", type: "A", ttl: 30, rrdatas: ["192.0.2.1"] },
    { name: "other.example.com.", type: "A", ttl: 30, rrdatas: ["192.0.2.2"] },
  ];
  const change = dnsChange(records, ["vtt.example.com", "game.vtt.example.com"], "192.0.2.1");
  assert.equal(change.additions.length, 1);
  assert.equal(change.additions[0].name, "game.vtt.example.com.");
  assert.equal(change.deletions.length, 0);
});

test("Cloud DNS record queries supply both the name and type required by the API", () => {
  const url = new URL(
    dnsRecordUrl(
      "https://dns.googleapis.com/dns/v1/projects/example-project/managedZones/foundry-vtt",
      "game.vtt.example.com",
    ),
  );
  assert.equal(url.searchParams.get("name"), "game.vtt.example.com.");
  assert.equal(url.searchParams.get("type"), "A");
});

test("Compose uses exact pins, a stable hostname, and a read-only secret file without credential environment values", () => {
  const compose = composeConfiguration({
    foundryImage: "ghcr.io/felddy/foundryvtt:14.370.1",
    foundryVersion: "14.371",
    gameHostname: "game.vtt.example.com",
    caddyImage: "caddy:2.11.9",
  });
  assert.equal(compose.services.foundry.environment.FOUNDRY_VERSION, "14.371");
  assert.equal(compose.services.foundry.hostname, "foundry-vtt");
  assert.equal(compose.services.foundry.environment.FOUNDRY_PASSWORD, undefined);
  assert.equal(compose.services.foundry.volumes[1].read_only, true);
  assert.equal(compose.services.foundry.volumes[1].bind.create_host_path, false);
  assert.deepEqual(compose.services.foundry.ports, ["127.0.0.1:30000:30000"]);
});
