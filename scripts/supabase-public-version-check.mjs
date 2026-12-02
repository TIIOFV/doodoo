import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

// Public documents and static bundles only. No authentication or Supabase access.
const origin = 'https://appdoodoo.vercel.app';
const releaseResponse = await fetch(origin + '/api/release', { cache: 'no-store' });
const servedRelease = releaseResponse.ok ? await releaseResponse.json() : null;
const response = await fetch(origin + '/dashboard');
const html = await response.text();
const assets = [...new Set([...html.matchAll(/(?:src|href)="([^" ]+\.js(?:\?[^" ]*)?)"/g)].map(match => match[1]))];
const bundles = await Promise.all(assets.map(async asset => {
  const r = await fetch(new URL(asset, origin));
  return { asset, status: r.status, text: await r.text() };
}));
const local = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const signals = {
  recoveryCadence60And120: bundles.some(b => /12e4/.test(b.text) && /6e4/.test(b.text) && b.text.includes('Conversation list unavailable.')),
  recoveryHintDeduplication: bundles.some(b => b.text.includes('hasReceived') && b.text.includes('message_committed')),
  presenceStorageAndHeartbeat: bundles.some(b => b.text.includes('doodoo:presence:') && /setInterval\(.{0,500}6e4/.test(b.text)),
};
const report = { checkedAt: new Date().toISOString(), origin, route: '/dashboard', status: response.status, localHead: local,
  servedRelease, releaseEndpointStatus: releaseResponse.status,
  integratedCommit: 'c5e1d18373495fac54421656cc9d11df4d3c873a',
  integrationEvidence: 'See github-version.json for separately observed PR and Vercel status; this script checks the public release endpoint and bundles.',
  assets: bundles.map(({ asset, status }) => ({ asset, status })), signals,
  limitation: 'Public release metadata and selected bundle signatures do not validate authenticated behavior, RLS or Supabase consumption.' };
fs.mkdirSync('docs/supabase-usage/2026-12-02', { recursive: true });
fs.writeFileSync('docs/supabase-usage/2026-12-02/public-version.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
