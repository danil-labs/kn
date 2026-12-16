#!/usr/bin/env node
/**
 * CI guard: prevents real customer subdomains (*.danil.ai outside the platform
 * allowlist) and realistic Mexican phone numbers (+52 ... or 521... wa_id) from
 * leaking into source code, examples, placeholders, tests or docs.
 *
 * Never add real customer names, domains or identifiers to this script.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SKIP_DIRS = new Set([
  '.git', 'node_modules', 'dist', 'dist-worker', 'target', 'coverage', '.wrangler', 'third-party',
]);
const SKIP_FILES = new Set(['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'Cargo.lock']);
const TEXT_EXTS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.md', '.mdx',
  '.html', '.css', '.yml', '.yaml', '.toml', '.txt', '.sh', '.py', '.rs', '.sql', '.astro',
  '.csv', '.svg',
]);

export const ALLOWED_DANIL_SUBDOMAINS = new Set([
  'api', 'api-beta', 'edge', 'edge-beta', 'edge-staging', 'embed', 'app', 'beta',
  'alfa', 'alfa-app', 'ops', 'messaging', 'messaging-ui', 'messaging-staging',
  'messaging-hooks', 'hooks', 'agents', 'widget', 'mcp', 'mcp-beta', 'connect',
  'harness', 'cdn', 'docs', 'status', 'www', 'terminus', 'admin', 'clients',
  'billing', 'billing-api', 'identity', 'identity-internal-beta', 'workspaces',
  'credentials', 'connectors', 'extensions', 'bitrix24', 'relay', 'treasury',
  'inventory', 'staging', 'preview', 'auth', 'mail', 'gateway', 'updates',
  'downloads', 'assets', 'static', 'webhooks', 'contracts', 'computers',
  'computers-dev', 'machines', 'machines-session', 'crm', 'crm-mcp', 'ext',
  'soporte', 'x',
]);

const PREVIEW_TUNNEL_RE = /^tun-[a-z0-9-]+\.preview$/;
const DANIL_HOST_RE = /\b([a-z0-9-]+(?:\.[a-z0-9-]+)*)\.danil\.ai\b/gi;
const MX_PLUS_PHONE_RE = /\+52(?:[\s.-]*1)?[\s.-]*\(?(\d{2,3})\)?(?:[\s.-]*(\d{2,4}))(?:[\s.-]*(\d{2,4}))(?:[\s.-]*(\d{2}))?(?:[\s.-]*(\d{2}))?\b/g;
const MX_WA_ID_RE = /(?<!\d)521?(\d{10})(?!\d)/g;

export function isAllowedDanilSubdomain(sub) {
  const low = sub.toLowerCase();
  return ALLOWED_DANIL_SUBDOMAINS.has(low) || PREVIEW_TUNNEL_RE.test(low);
}

export function isSyntheticMxLocal(digits10) {
  if (digits10.length !== 10) return false;
  const sub8 = digits10.slice(2);
  const sub7 = digits10.slice(3);
  if (/0000/.test(sub8)) return true;
  if (/^(12345678|87654321|01234567|11112222|22223333|33334444|55556666|90001234)$/.test(sub8)) return true;
  if (/^(\d)\1(\d)\2(\d)\3(\d)\4$/.test(sub8)) return true;
  if (/^(\d)000(\d)000$/.test(sub8)) return true;
  if (/^(\d)\1{4,}/.test(sub8) || /(\d)\1{4,}$/.test(sub8)) return true;
  if (sub7 === '1112222' || sub7 === '1234567' || sub7 === '0000000') return true;
  if (/^1234/.test(sub8) && /5678$/.test(sub8)) return true;
  return false;
}

export function scanContentForClientData(content, fileLabel = '<memory>') {
  const violations = [];
  const lines = content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];

    DANIL_HOST_RE.lastIndex = 0;
    let m;
    while ((m = DANIL_HOST_RE.exec(line)) !== null) {
      if (!isAllowedDanilSubdomain(m[1])) {
        violations.push(`${fileLabel}:${i + 1}: disallowed *.danil.ai host "${m[0]}" (use example.com / ejemplo.com / acme.example for examples)`);
      }
    }

    const seenOnLine = new Set();
    MX_PLUS_PHONE_RE.lastIndex = 0;
    while ((m = MX_PLUS_PHONE_RE.exec(line)) !== null) {
      const d10 = [m[1], m[2], m[3], m[4], m[5]].filter(Boolean).join('');
      if (d10.length === 10 && !isSyntheticMxLocal(d10)) {
        seenOnLine.add(d10);
        violations.push(`${fileLabel}:${i + 1}: realistic MX phone "${m[0]}" (use a clearly synthetic number like +52 55 0000 0001 or +52 55 1234 5678)`);
      }
    }

    MX_WA_ID_RE.lastIndex = 0;
    while ((m = MX_WA_ID_RE.exec(line)) !== null) {
      const d10 = m[1];
      if (!seenOnLine.has(d10) && !isSyntheticMxLocal(d10)) {
        seenOnLine.add(d10);
        violations.push(`${fileLabel}:${i + 1}: realistic MX wa_id "${m[0]}" (use a clearly synthetic number like 5215500000001 or 5215512345678)`);
      }
    }
  }

  return violations;
}

export function scanDirectory(rootDir) {
  const violations = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (SKIP_FILES.has(entry.name)) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!TEXT_EXTS.has(ext)) continue;
      const rel = path.relative(rootDir, full);
      const content = fs.readFileSync(full, 'utf8');
      violations.push(...scanContentForClientData(content, rel));
    }
  }
  walk(rootDir);
  return violations;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const violations = scanDirectory(process.cwd());
  if (violations.length > 0) {
    console.error('Client-data guard failed:');
    for (const v of violations) console.error(`  - ${v}`);
    process.exit(1);
  }
  console.log('check-no-client-data: OK');
}
