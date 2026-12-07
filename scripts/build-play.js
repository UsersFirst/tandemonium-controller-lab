#!/usr/bin/env node
// Builds play.housetandem.com (the House Tandem games hub) into play/public/ for Cloudflare
// Workers static assets: the hub's files, the brand icons, and the response headers.
//
//   node scripts/build-play.js                      production
//   node scripts/build-play.js --env staging        staging and previews: not indexed
//   node scripts/build-play.js --root <checkout>    read the files from another checkout
//   node scripts/build-play.js --out <dir>          build somewhere else (tests)
//   node scripts/build-play.js --sha <commit> [--pr <number>]   stamp the build version
//
// Like build-site.js it only copies files and never runs anything from the tree it reads.
const fs = require('fs');
const path = require('path');
const { buildStamp, files } = require('./build-site.js');

const REPO = path.join(__dirname, '..');
const PUBLISHED = [
  ['play/site', ''],
  ['web/brand/favicon.svg', 'brand/favicon.svg'],
  ['web/brand/favicon-64.png', 'brand/favicon-64.png'],
  ['web/brand/apple-touch-icon.png', 'brand/apple-touch-icon.png'],
  ['web/brand/housetandem-controller.svg', 'brand/housetandem-controller.svg'],
  // The QR on the TV (MIT; the UI kit's vendored copy).
  ['packages/ui/src/third_party/qrcode-generator.js', 'vendor/qrcode-generator.js'],
  // House Tandem analytics: the shared loader and the pinned PostHog SDK (play/site/js/ht-config.js
  // is the hub's own config).
  ['web/js/ht-analytics.js', 'js/ht-analytics.js'],
  ['web/js/vendor/posthog-array.js', 'js/vendor/posthog-array.js'],
];
// The first-party PostHog proxy every House Tandem site sends its events through.
const ANALYTICS = 'https://e.housetandem.com';
// The phone-pad relay the hub and its phones connect to (play/site/handoff.js PAD_RELAY).
const PAD_RELAY = 'wss://tandemonium-remote.housetandem.com';
const NEVER = /^(\..*|.*\.map|.*\.test\.[cm]?js|package(-lock)?\.json)$/i;
const STAMP_RE = /(<span id="build-version">)[\s\S]*?(<\/span>)/;

function copyTree(from, to) {
  const stat = fs.lstatSync(from);
  if (stat.isFile()) {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
    return;
  }
  if (!stat.isDirectory()) return;
  for (const name of fs.readdirSync(from)) {
    if (!NEVER.test(name)) copyTree(path.join(from, name), path.join(to, name));
  }
}

// The hub loads only its own files and talks only to the phone-pad relay and the analytics
// proxy. Games open as
// top-level pages, never in a frame.
function headersFile(env) {
  const lines = [
    '/*',
    '  Strict-Transport-Security: max-age=31536000',
    '  X-Content-Type-Options: nosniff',
    '  X-Frame-Options: DENY',
    '  Referrer-Policy: strict-origin-when-cross-origin',
    '  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()',
    `  Content-Security-Policy: default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self' ${PAD_RELAY} ${ANALYTICS}; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
  ];
  if (env !== 'production') lines.push('  X-Robots-Tag: noindex, nofollow');
  return lines.join('\n') + '\n';
}

function build({ env = 'production', root = REPO, out = path.join(REPO, 'play', 'public'), sha, pr } = {}) {
  if (env !== 'production' && env !== 'staging') throw new Error(`Unknown environment: ${env}`);
  const from = (rel) => path.join(root, ...rel.split('/'));
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  for (const [src, dest] of PUBLISHED) {
    if (!fs.existsSync(from(src))) throw new Error(`Missing: ${src}`);
    copyTree(from(src), dest ? path.join(out, ...dest.split('/')) : out);
  }
  if (sha) {
    const file = path.join(out, 'index.html');
    const before = fs.readFileSync(file, 'utf8');
    const stamp = buildStamp({ sha, pr });
    const after = before.replace(STAMP_RE, (_, open, close) => open + stamp + close);
    if (after === before) throw new Error('No build-version placeholder in index.html');
    fs.writeFileSync(file, after);
  }
  fs.writeFileSync(path.join(out, '_headers'), headersFile(env));
  if (env !== 'production') fs.writeFileSync(path.join(out, 'robots.txt'), 'User-agent: *\nDisallow: /\n');
  return { out, files: files(out) };
}

if (require.main === module) {
  const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
  const r = build({
    env: arg('--env') || 'production',
    root: arg('--root') ? path.resolve(arg('--root')) : undefined,
    out: arg('--out') ? path.resolve(arg('--out')) : undefined,
    sha: arg('--sha'),
    pr: arg('--pr'),
  });
  console.log(`Built ${r.files.length} files into ${path.relative(REPO, r.out) || r.out}`);
}

module.exports = { build, headersFile };
