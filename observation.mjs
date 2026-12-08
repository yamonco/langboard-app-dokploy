import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { signalPublisher, signalStore } from '@langboard/app-server';
import { dokployApi, DokployReadError } from './provider-api.mjs';
import { refreshDeployments } from './signals.mjs';

const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(value);

/** Operator-owned mapping, bounded read batch, explicit durable recovery only. */
export async function runObservation({ path, config, credentials, resend = false }, request = fetch) {
  const host = { origin: config.hostOrigin, token: credentials.hostToken };
  const publish = signalPublisher(host, request);
  const store = signalStore(path, { origin: config.hostOrigin, providerOrigin: config.providerOrigin, ...config.scope });
  if (resend) {
    const receipts = [];
    for (const envelope of await store.load()) receipts.push(await publish(envelope));
    return { receipts };
  }
  return refreshDeployments({ api: dokployApi({ origin: config.providerOrigin, token: credentials.providerToken }, request),
    scope: config.scope, host, saveEnvelopes: envelopes => store.save(envelopes) }, request);
}

/** Operator-owned observation config from explicit selection. Tokens stay in the environment. */
export function buildConfig(env = process.env, { projectId, environmentId, resourceType, externalId } = {}) {
  if (![projectId, environmentId, externalId].every(validId) || !['application', 'compose'].includes(resourceType)) {
    throw new Error('Invalid Dokploy resource selection');
  }
  const providerOrigin = env.DOKPLOY_ORIGIN || '';
  const origin = new URL(providerOrigin);
  if (origin.protocol !== 'https:' || origin.origin !== providerOrigin) {
    throw new Error('DOKPLOY_ORIGIN must be an exact HTTPS origin');
  }
  const hostOrigin = env.LANGBOARD_HOST_ORIGIN || '';
  const host = new URL(hostOrigin);
  if (!['http:', 'https:'].includes(host.protocol) || host.origin !== hostOrigin) {
    throw new Error('LANGBOARD_HOST_ORIGIN must be an exact HTTP(S) origin');
  }
  return {
    hostOrigin: host.origin,
    providerOrigin: origin.origin,
    scope: { projectId, environmentId, resourceType, externalId },
  };
}

/** Generic read-only discovery across any Dokploy instance without touching the signal store. */
export async function runDiscovery({ providerOrigin }, credentials, { search = '', limit = 50 } = {}, request = fetch) {
  const api = dokployApi({ origin: providerOrigin, token: credentials.providerToken }, request);
  return api.listResources({ search, limit });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [mode, ...args] = process.argv.slice(2);
  const usage = 'Usage: observation.mjs observe|resend CONFIG FILE | discover [SEARCH] | init PROJECT_ID ENV_ID application|compose EXTERNAL_ID';
  if (!['observe', 'resend', 'discover', 'init'].includes(mode)) {
    console.error(usage); process.exitCode = 2;
  } else if (mode === 'init' && args.length !== 4) {
    console.error(usage); process.exitCode = 2;
  } else if (mode === 'discover' && args.length > 1) {
    console.error(usage); process.exitCode = 2;
  } else if (['observe', 'resend'].includes(mode) && args.length !== 2) {
    console.error(usage); process.exitCode = 2;
  } else {
    try {
      const credentials = { hostToken: process.env.LANGBOARD_APP_TOKEN, providerToken: process.env.DOKPLOY_READ_TOKEN };
      if (mode === 'init') {
        const [projectId, environmentId, resourceType, externalId] = args;
        const result = buildConfig(process.env, { projectId, environmentId, resourceType, externalId });
        process.stdout.write(JSON.stringify(result, null, 2) + '\n');
      } else if (mode === 'discover') {
        const result = await runDiscovery({ providerOrigin: process.env.DOKPLOY_ORIGIN || '' }, credentials, { search: args[0] || '' });
        process.stdout.write(JSON.stringify(result, null, 2) + '\n');
      } else {
        const [configPath, outputPath] = args;
        const file = await readFile(configPath);
        if (file.length > 16384) throw new Error('Configuration exceeds limit');
        const result = await runObservation({ path: outputPath, config: JSON.parse(file), resend: mode === 'resend', credentials });
        process.stdout.write(JSON.stringify({ ...result, receipts: result.receipts.map(({ signal_uid, duplicate }) => ({ signal_uid, duplicate })) }) + '\n');
      }
    } catch (error) {
      if (error instanceof DokployReadError) console.error(error.message);
      console.error('Observation failed; inspect the saved batch and native receipts before explicit resend.'); process.exitCode = 1;
    }
  }
}
