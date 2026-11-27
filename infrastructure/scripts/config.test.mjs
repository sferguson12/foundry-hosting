import test from 'node:test';
import assert from 'node:assert/strict';
import { parseConfiguration, verifyProject, verifyBucket } from './config.mjs';

const text = 'GCP_PROJECT_ID=example-project\nBASE_DOMAIN=example.com\nGCP_REGION=us-east5\n';
const config = parseConfiguration(text);

test('reads literal dotenv values without executing content', () => {
  assert.deepEqual(parseConfiguration('# comment\n' + text.replace('example.com', '"EXAMPLE.COM"')), config);
  assert.throws(() => parseConfiguration(text.replace('example-project', '$(other-project)')));
});

test('rejects incomplete configuration and malformed domain or region', () => {
  for (const replacement of ['https://example.com', 'example.com/path', 'example.com.', '-bad.example', 'a..example']) {
    assert.throws(() => parseConfiguration(text.replace('example.com', replacement)));
  }
  assert.throws(() => parseConfiguration(text.replace('GCP_REGION=us-east5', '')));
  assert.throws(() => parseConfiguration(text.replace('us-east5', 'us-east5-a')));
  assert.throws(() => parseConfiguration(text.replace('GCP_PROJECT_ID=example-project', '')));
});

test('rejects the wrong project or an inactive project', () => {
  const project = { projectId: config.projectId, projectNumber: '123', lifecycleState: 'ACTIVE' };
  verifyProject(project, config);
  assert.throws(() => verifyProject({ ...project, projectId: 'other-project' }, config));
  assert.throws(() => verifyProject({ ...project, lifecycleState: 'DELETE_REQUESTED' }, config));
});

test('refuses a bucket in another project or region or without protection', () => {
  const bucket = {
    projectNumber: '123', location: 'US-EAST5', versioning: { enabled: true },
    iamConfiguration: { uniformBucketLevelAccess: { enabled: true }, publicAccessPrevention: 'enforced' },
  };
  verifyBucket(bucket, '123', 'us-east5');
  assert.throws(() => verifyBucket(bucket, '456', 'us-east5'));
  assert.throws(() => verifyBucket(bucket, '123', 'us-east1'));
  assert.throws(() => verifyBucket({ ...bucket, versioning: {} }, '123', 'us-east5'));
  assert.throws(() => verifyBucket({ ...bucket, iamConfiguration: {} }, '123', 'us-east5'));
});
