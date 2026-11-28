import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const version = "1.13.10";
const platform = { win32: "windows", linux: "linux", darwin: "darwin" }[process.platform];
const architecture = { x64: "amd64", arm64: "arm64" }[process.arch];
if (!platform || !architecture) throw new Error("Unsupported platform or architecture.");
const directory = new URL("../.tools/opentofu/", import.meta.url);
const extension = platform === "windows" ? "zip" : "tar.gz";
const archive = `tofu_${version}_${platform}_${architecture}.${extension}`;
const release = `https://github.com/opentofu/opentofu/releases/download/v${version}/`;

async function download(name) {
  const response = await fetch(release + name, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`OpenTofu download failed: HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

await mkdir(directory, { recursive: true });
const [binary, sums] = await Promise.all([
  download(archive),
  download(`tofu_${version}_SHA256SUMS`),
]);
const expected = sums
  .toString("utf8")
  .split(/\r?\n/)
  .map((line) => line.trim().split(/\s+/))
  .find((parts) => parts[1] === archive)?.[0];
const actual = createHash("sha256").update(binary).digest("hex");
if (!expected || actual !== expected)
  throw new Error("OpenTofu archive checksum verification failed.");
await writeFile(new URL(archive, directory), binary);
const executable = platform === "windows" ? "tofu.exe" : "tofu";
const result = spawnSync(
  "tar",
  ["-xf", fileURLToPath(new URL(archive, directory)), "-C", fileURLToPath(directory), executable],
  { stdio: "inherit" },
);
if (result.error || result.status !== 0)
  throw new Error("Archive extraction failed; ensure tar is installed.");
await writeFile(new URL("version", directory), version + "\n");
console.log(`Installed OpenTofu ${version} in infrastructure/.tools/opentofu; SHA-256 verified.`);
