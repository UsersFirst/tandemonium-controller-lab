#!/usr/bin/env node
// After a deploy of the games hub: the files answer, the headers are there, others do not.
//   node scripts/check-play.js https://play.housetandem.com [--wait 180]
const base = (process.argv[2] || '').replace(/\/$/, '');
const waitArg = process.argv.indexOf('--wait');
const waitS = waitArg > 0 ? Number(process.argv[waitArg + 1]) || 0 : 0;
const OK = ['/', '/app.js', '/games.js', '/icons.js', '/images/tandemonium.jpg', '/nav.js', '/hub.css', '/brand/favicon.svg', '/brand/housetandem-mark.svg',
  '/phone', '/phone.js', '/phone.css', '/hub-net.js', '/handoff.js', '/vendor/qrcode-generator.js',
  '/js/ht-config.js', '/js/ht-analytics.js', '/js/vendor/posthog-array.js'];
const GONE = ['/wrangler.jsonc', '/package.json', '/site/index.html', '/overlay/'];
const HEADERS = ['x-content-type-options', 'x-frame-options', 'referrer-policy', 'strict-transport-security', 'content-security-policy'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function problems() {
  const bad = [];
  try {
    for (const p of OK) { const r = await fetch(base + p, { cache: 'no-store' }); if (r.status !== 200) bad.push(`${p}: ${r.status}`); }
    for (const p of GONE) { const r = await fetch(base + p, { cache: 'no-store' }); if (r.status !== 404) bad.push(`${p} should be 404: ${r.status}`); }
    const home = await fetch(base + '/', { cache: 'no-store' });
    for (const h of HEADERS) if (!home.headers.get(h)) bad.push(`missing header: ${h}`);
  } catch (e) { bad.push(`no answer: ${(e.cause && e.cause.code) || e.message}`); }
  return bad;
}

(async () => {
  if (!/^https?:\/\//.test(base)) throw new Error('Usage: node scripts/check-play.js <address> [--wait seconds]');
  const deadline = Date.now() + waitS * 1000;
  let bad = await problems();
  while (bad.length && Date.now() < deadline) { console.log(`Not ready yet (${bad.length}): ${bad[0]}`); await sleep(15000); bad = await problems(); }
  if (bad.length) { console.error(bad.join('\n')); process.exit(1); }
  console.log(`${base}: ${OK.length} paths, ${GONE.length} unpublished paths and ${HEADERS.length} headers OK`);
})().catch((e) => { console.error(e); process.exit(1); });
