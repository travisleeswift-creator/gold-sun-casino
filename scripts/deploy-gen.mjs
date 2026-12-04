// deploy-gen.mjs — writes .deploy/deploy-connector.js: an async arrow function for the Cloudflare
// API "execute" connector that uploads .deploy/worker.js as the `gold-sun-casino` Worker with its
// Durable Object bindings + SQLite migration, sets the ADMIN_KEY_SHA256 secret and enables workers.dev.
// Usage: ADMIN_KEY_FILE=path BUILD_SHA=<sha> node scripts/deploy-gen.mjs
// The generated file contains only the SHA-256 of the admin key, never the key itself. It is git-ignored.
import fs from 'node:fs';
import crypto from 'node:crypto';
const NAME = process.env.WORKER_NAME ?? 'gold-sun-casino';
if (process.env.TEST_HOOKS === '1' && NAME === 'gold-sun-casino') throw new Error('refusing to enable TEST_HOOKS on the production Worker');
const keyFile = process.env.ADMIN_KEY_FILE;
if (!keyFile) throw new Error('ADMIN_KEY_FILE is required');
const keyHash = crypto.createHash('sha256').update(fs.readFileSync(keyFile, 'utf8').trim()).digest('hex');
const code = fs.readFileSync('.deploy/worker.js', 'utf8');
const sha = process.env.BUILD_SHA ?? 'dev';
const metadata = {
  main_module: 'worker.js',
  compatibility_date: '2026-11-30',
  bindings: [
    { type: 'durable_object_namespace', name: 'LEDGER', class_name: 'LedgerDO' },
    { type: 'durable_object_namespace', name: 'TABLE', class_name: 'TableDO' },
    { type: 'plain_text', name: 'MC_SEED_SOURCE', text: 'fair-stream' },
    { type: 'plain_text', name: 'BUILD_SHA', text: sha },
    // TEST_HOOKS=1 only for the gold-sun-casino-3d preview: enables the admin-keyed test-seed hook. Production never gets it.
    ...(process.env.TEST_HOOKS === '1' ? [{ type: 'plain_text', name: 'TEST_HOOKS', text: '1' }] : []),
  ],
  keep_bindings: ['secret_text'],
  migrations: process.env.SKIP_MIGRATION ? undefined : { new_tag: 'v1', new_sqlite_classes: ['LedgerDO', 'TableDO'] },
};
const fn = `async () => {
  const NAME = ${JSON.stringify(NAME)};
  const existing = (await cloudflare.request({ method: 'GET', path: \`/accounts/\${accountId}/workers/scripts\` })).result.map(s => s.id);
  const isNew = !existing.includes(NAME);
  const metadata = ${JSON.stringify(metadata)};
  if (!isNew) delete metadata.migrations;
  const code = ${JSON.stringify(code)};
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('worker.js', new Blob([code], { type: 'application/javascript+module' }), 'worker.js');
  const up = await cloudflare.request({ method: 'PUT', path: \`/accounts/\${accountId}/workers/scripts/\${NAME}\`, body: form });
  const sec = await cloudflare.request({ method: 'PUT', path: \`/accounts/\${accountId}/workers/scripts/\${NAME}/secrets\`, body: { name: 'ADMIN_KEY_SHA256', text: ${JSON.stringify(keyHash)}, type: 'secret_text' } });
  const sub = await cloudflare.request({ method: 'POST', path: \`/accounts/\${accountId}/workers/scripts/\${NAME}/subdomain\`, body: { enabled: true, previews_enabled: false } });
  const subName = (await cloudflare.request({ method: 'GET', path: \`/accounts/\${accountId}/workers/subdomain\` })).result.subdomain;
  return { isNew, upload: up.success, etag: up.result?.etag, secret: sec.success, workersDev: sub.success, url: \`https://\${NAME}.\${subName}.workers.dev\` };
}`;
fs.mkdirSync('.deploy', { recursive: true });
fs.writeFileSync('.deploy/deploy-connector.js', fn);
console.log(`wrote .deploy/deploy-connector.js (${(fn.length / 1024).toFixed(1)} KiB, build ${sha})`);
