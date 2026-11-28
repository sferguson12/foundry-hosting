import test from "node:test";
import assert from "node:assert/strict";
import { parseConfiguration, verifyProject, verifyBucket } from "./config.mjs";

const text =
  "GCP_PROJECT_ID=example-project\nBASE_DOMAIN=example.com\nGCP_REGION=us-east5\nGCP_MACHINE_TYPE=e2-medium\nFOUNDRY_IMAGE_TAG=14.370.1\nFOUNDRY_VERSION=14.371\n";
const config = parseConfiguration(text);

test("reads literal dotenv values without executing content", () => {
  assert.deepEqual(
    parseConfiguration("# comment\n" + text.replace("example.com", '"EXAMPLE.COM"')),
    config,
  );
  assert.throws(() => parseConfiguration(text.replace("example-project", "$(other-project)")));
});

test("rejects incomplete configuration and malformed domain or region", () => {
  for (const replacement of [
    "https://example.com",
    "example.com/path",
    "example.com.",
    "-bad.example",
    "a..example",
  ]) {
    assert.throws(() => parseConfiguration(text.replace("example.com", replacement)));
  }
  assert.throws(() => parseConfiguration(text.replace("GCP_REGION=us-east5", "")));
  assert.throws(() => parseConfiguration(text.replace("us-east5", "us-east5-a")));
  assert.throws(() => parseConfiguration(text.replace("GCP_PROJECT_ID=example-project", "")));
});

test("rejects the wrong project or an inactive project", () => {
  const project = { projectId: config.projectId, projectNumber: "123", lifecycleState: "ACTIVE" };
  verifyProject(project, config);
  assert.throws(() => verifyProject({ ...project, projectId: "other-project" }, config));
  assert.throws(() => verifyProject({ ...project, lifecycleState: "DELETE_REQUESTED" }, config));
});

test("requires exact Foundry 14 image and application pins", () => {
  for (const tag of ["latest", "release", "14", "14.370", "15.1.0", ""]) {
    assert.throws(() =>
      parseConfiguration(text.replace("FOUNDRY_IMAGE_TAG=14.370.1", `FOUNDRY_IMAGE_TAG=${tag}`)),
    );
  }
  for (const version of ["latest", "14", "14.371.0", "15.1", ""]) {
    assert.throws(() =>
      parseConfiguration(text.replace("FOUNDRY_VERSION=14.371", `FOUNDRY_VERSION=${version}`)),
    );
  }
  const updated = parseConfiguration(text.replace("14.370.1", "14.371.0"));
  assert.equal(updated.foundryVersion, "14.371");
  assert.equal(updated.foundryImageTag, "14.371.0");
});

test("keeps runtime credential values out of infrastructure configuration", () => {
  const credentials =
    "\nFOUNDRY_USERNAME=private-placeholder\nFOUNDRY_PASSWORD=private-placeholder\nFOUNDRY_LICENSE_KEY=private-placeholder\nFOUNDRY_ADMIN_KEY=private-placeholder\n";
  assert.deepEqual(parseConfiguration(text + credentials), config);
});

test("activation requires a positive pinned secret version and validates machine-type input", () => {
  assert.equal(parseConfiguration(text).foundrySecretVersion, "");
  assert.equal(parseConfiguration(text + "\nFOUNDRY_SECRET_VERSION=1\n").foundrySecretVersion, "1");
  for (const version of ["latest", "0", "-1", "1.0"]) {
    assert.throws(() => parseConfiguration(text + `\nFOUNDRY_SECRET_VERSION=${version}\n`));
  }
  assert.equal(
    parseConfiguration(text + "\nGCP_MACHINE_TYPE=e2-custom-2-4096\n").machineType,
    "e2-custom-2-4096",
  );
  assert.throws(() => parseConfiguration(text + '\nGCP_MACHINE_TYPE="e2-medium --other-option"\n'));
});

test("refuses a bucket in another project or region or without protection", () => {
  const bucket = {
    projectNumber: "123",
    location: "US-EAST5",
    versioning: { enabled: true },
    iamConfiguration: {
      uniformBucketLevelAccess: { enabled: true },
      publicAccessPrevention: "enforced",
    },
  };
  verifyBucket(bucket, "123", "us-east5");
  assert.throws(() => verifyBucket(bucket, "456", "us-east5"));
  assert.throws(() => verifyBucket(bucket, "123", "us-east1"));
  assert.throws(() => verifyBucket({ ...bucket, versioning: {} }, "123", "us-east5"));
  assert.throws(() => verifyBucket({ ...bucket, iamConfiguration: {} }, "123", "us-east5"));
});
