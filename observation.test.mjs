import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runObservation, buildConfig, runDiscovery } from './observation.mjs';
const config = { hostOrigin: 'https://host.example', providerOrigin: 'https://deploy.example',
 scope: { boardUID: 'board000001', resourceUID: 'resour00001', appRevision: 'a'.repeat(64), bindingRevision: 'b'.repeat(64),
 projectId: 'project', environmentId: 'env', resourceType: 'application', externalId: 'app' } };
const credentials = { hostToken: 'lbac_' + 'a'.repeat(43), providerToken: 'private-provider-test' };
test('partial batch failure saves all events and explicit recovery retains identities', async () => {
 const directory = await mkdtemp(join(tmpdir(), 'dokploy-observation-'));
 try {
  const path = join(directory, 'batch.json'); let reads = 0; const bodies = [];
  const request = async (url, options) => {
   if (url.startsWith(config.providerOrigin)) {
    reads++; const endpoint = new URL(url).pathname;
    const data = endpoint.endsWith('project.all') ? [{ projectId: 'project' }] :
     endpoint.endsWith('environment.byProjectId') ? [{ environmentId: 'env' }] :
     endpoint.endsWith('environment.one') ? { environmentId: 'env', projectId: 'project', applications: [{ applicationId: 'app' }] } :
     ['one','two','three'].map((deploymentId, i) => ({ deploymentId, applicationId: 'app', status: 'done', finishedAt: `2026-10-11T00:00:0${i}Z`, logs: 'private' }));
    return new Response(JSON.stringify(data));
   }
   bodies.push(options.body); assert.equal((await stat(path)).mode & 0o777, 0o600);
   if (bodies.length === 2) throw new Error('Unknown receipt');
   return new Response(JSON.stringify({ signal_uid: 'signal00001', duplicate: true }));
  };
  const args = { path, config, credentials };
  await assert.rejects(runObservation(args, request), /Unknown receipt/);
  const saved = await readFile(path, 'utf8');
  assert.equal(JSON.parse(saved).envelopes.length, 3);
  assert.ok(!saved.includes('private') && !saved.includes(credentials.hostToken));
  const result = await runObservation({ ...args, resend: true }, request);
  assert.equal(result.receipts.length, 3); assert.equal(reads, 4);
  assert.deepEqual(bodies[0], bodies[2]); assert.deepEqual(bodies[1], bodies[3]);
  await assert.rejects(runObservation({ ...args, config: { ...config, hostOrigin: 'https://other.example' }, resend: true }, request), /destination changed/);
  assert.equal(bodies.length, 5); assert.equal(await readFile(path, 'utf8'), saved);
 } finally { await rm(directory, { recursive: true, force: true }); }
});

test('init builds a validated portable Dokploy config without embedding credentials', () => {
  const built = buildConfig(
    { DOKPLOY_ORIGIN: 'https://dokploy.other-company.example', LANGBOARD_HOST_ORIGIN: 'https://board.other-company.example', DOKPLOY_READ_TOKEN: 'secret-never-saved' },
    { projectId: 'proj_1', environmentId: 'env_prod', resourceType: 'compose', externalId: 'cmp_42' },
  );
  assert.deepEqual(built, {
    hostOrigin: 'https://board.other-company.example',
    providerOrigin: 'https://dokploy.other-company.example',
    scope: { projectId: 'proj_1', environmentId: 'env_prod', resourceType: 'compose', externalId: 'cmp_42' },
  });
  assert.ok(!JSON.stringify(built).includes('secret-never-saved'));
  assert.throws(() => buildConfig({ DOKPLOY_ORIGIN: 'http://insecure.example', LANGBOARD_HOST_ORIGIN: 'https://board.example' }, { projectId: 'p', environmentId: 'e', resourceType: 'application', externalId: 'a' }), /HTTPS/);
  assert.throws(() => buildConfig({ DOKPLOY_ORIGIN: 'https://dokploy.example', LANGBOARD_HOST_ORIGIN: 'https://board.example' }, { projectId: 'p', environmentId: 'e', resourceType: 'invalid', externalId: 'a' }), /Invalid/);
});

test('discover lists applications and compose services across any Dokploy instance with search filter', async () => {
  const request = async url => {
    const endpoint = new URL(url).pathname;
    const data = endpoint.endsWith('project.all')
      ? [{ projectId: 'p1', name: 'Platform' }]
      : endpoint.endsWith('environment.byProjectId')
        ? [{ environmentId: 'e1', name: 'production' }]
        : {
            environmentId: 'e1',
            projectId: 'p1',
            applications: [{ applicationId: 'a1', name: 'web-api' }],
            compose: [{ composeId: 'c1', name: 'langboard-stack' }],
          };
    return new Response(JSON.stringify(data));
  };
  const all = await runDiscovery({ providerOrigin: 'https://dokploy.custom.example' }, { providerToken: 'tok-123' }, {}, request);
  assert.equal(all.truncated, false);
  assert.equal(all.items.length, 2);
  assert.deepEqual(all.items.map(i => `${i.resourceType}:${i.externalId}`), ['application:a1', 'compose:c1']);

  const filtered = await runDiscovery({ providerOrigin: 'https://dokploy.custom.example' }, { providerToken: 'tok-123' }, { search: 'langboard' }, request);
  assert.equal(filtered.items.length, 1);
  assert.equal(filtered.items[0].externalId, 'c1');
});
