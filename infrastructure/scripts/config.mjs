import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

export function parseConfiguration(text) {
  const values = parseEnv(text);
  const projectId = values.GCP_PROJECT_ID;
  const baseDomain = values.BASE_DOMAIN;
  const region = values.GCP_REGION;
  if (!projectId || !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId)) {
    throw new Error('Set GCP_PROJECT_ID to a valid GCP project ID in .env.');
  }
  if (!baseDomain || baseDomain.length > 253 || !baseDomain.includes('.') ||
      !baseDomain.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) {
    throw new Error('Set BASE_DOMAIN to a DNS domain without a scheme, path, or trailing dot.');
  }
  if (!region || !/^[a-z]+-[a-z]+[0-9]+$/.test(region)) {
    throw new Error('Set GCP_REGION to a GCP region such as us-east5 in .env.');
  }
  return { projectId, baseDomain: baseDomain.toLowerCase(), region };
}

export function loadConfiguration(root) {
  let text;
  try {
    text = readFileSync(new URL('.env', root), 'utf8');
  } catch {
    throw new Error('Create .env from .env.example and fill in GCP_PROJECT_ID, GCP_REGION, and BASE_DOMAIN.');
  }
  return parseConfiguration(text);
}

export function verifyProject(project, config) {
  if (project.projectId !== config.projectId || project.lifecycleState !== 'ACTIVE' ||
      !/^\d+$/.test(String(project.projectNumber))) {
    throw new Error('The returned project does not match the configured active project.');
  }
}

export function verifyBucket(bucket, projectNumber, region) {
  if (String(bucket.projectNumber) !== String(projectNumber)) {
    throw new Error('The state bucket belongs to a different project.');
  }
  if (bucket.location?.toLowerCase() !== region) {
    throw new Error('The existing state bucket is in a different region.');
  }
  if (bucket.iamConfiguration?.uniformBucketLevelAccess?.enabled !== true ||
      bucket.iamConfiguration?.publicAccessPrevention !== 'enforced' ||
      bucket.versioning?.enabled !== true) {
    throw new Error('The state bucket requires uniform access, public access prevention, and versioning.');
  }
}
