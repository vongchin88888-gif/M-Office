#!/usr/bin/env node
/**
 * Phase 19: Automated Secret & Credential Leakage Scanner for CI & Pre-Release Audits.
 * Scans source trees for committed private keys, high-entropy credential patterns, or unsafe dev secrets.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SCAN_DIRS = [
  'apps',
  'packages',
  'services',
  'database',
  'infrastructure',
  'scripts',
  '.github',
];
const IGNORE_DIRS = new Set(['node_modules', '.next', 'dist', '.git', 'coverage']);
const EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.mjs',
  '.json',
  '.yml',
  '.yaml',
  '.sql',
  '.conf',
]);

const PATTERNS = [
  { name: 'Private Key Block', regex: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/ },
  { name: 'AWS Access Key ID', regex: /\bAKIA[0-9A-Z]{16}\b/ },
  {
    name: 'Hardcoded Postgres URI with Password',
    regex: /postgresql:\/\/[a-zA-Z0-9_]+:(?!ci_postgres_password|\$\{)[A-Za-z0-9!@#%^&*_+-]{10,}@/,
  },
  { name: 'GitHub Personal Access Token', regex: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/ },
];

const ALLOWLIST_PATHS = new Set([
  path.normalize('packages/validation/src/phase19-validation.spec.ts'),
  path.normalize('scripts/secret-scan.mjs'),
]);

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (EXTENSIONS.has(path.extname(entry.name))) out.push(full);
  }
  return out;
}

const findings = [];
for (const base of SCAN_DIRS) {
  for (const file of walk(path.join(ROOT, base))) {
    const rel = path.normalize(path.relative(ROOT, file));
    if (ALLOWLIST_PATHS.has(rel)) continue;
    const text = fs.readFileSync(file, 'utf8');
    const lines = text.split(/\r?\n/);
    lines.forEach((line, idx) => {
      for (const p of PATTERNS) {
        if (p.regex.test(line)) {
          findings.push({ file: rel, line: idx + 1, rule: p.name });
        }
      }
    });
  }
}

console.log(
  JSON.stringify({
    scannedRoots: SCAN_DIRS,
    findingsCount: findings.length,
    findings,
  }),
);

if (findings.length > 0) {
  process.exit(1);
}
