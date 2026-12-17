#!/usr/bin/env node
// Fails if a plaintext secret-like value is found in git-tracked files (spec §4.1).
import { execFileSync } from 'node:child_process'; // eslint-disable-line no-restricted-imports -- static args only, dev script
import { readFileSync } from 'node:fs';

const PATTERNS = [
  ['AWS access key', /AKIA[0-9A-Z]{16}/],
  ['Google API key', /AIza[0-9A-Za-z_-]{35}/],
  ['OpenAI key', /sk-(?:proj-)?[A-Za-z0-9_-]{20,}/],
  ['GitHub token', /gh[pousr]_[A-Za-z0-9]{36,}/],
  ['Stripe key', /(?:sk|rk)_live_[A-Za-z0-9]{20,}/],
  ['Private key', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['Mongo URI with credentials', /mongodb(?:\+srv)?:\/\/[^\s:@/]+:[^\s@/]+@/],
  [
    'Assigned secret',
    /^(?:JWT_SECRET|JWT_REFRESH_SECRET|PHOENIX_MASTER_KEY|DEMO_APP_CONTROL_KEY|GEMINI_API_KEY|OPENAI_API_KEY|DOTENV_PRIVATE_KEY)=(?!encrypted:)\S{8,}/m,
  ],
];
const ALLOW = [/test-key-not-real/, /fake[-_]/i];

const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { encoding: 'utf8' })
  .split('\n')
  .filter((f) => f && !/(^|\/)(package-lock\.json|.*\.(png|jpg|svg|ico|woff2?))$/.test(f));

let findings = 0;
for (const file of files) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  for (const [name, re] of PATTERNS) {
    const m = text.match(re);
    if (m && !ALLOW.some((a) => a.test(m[0]))) {
      findings++;
      console.error(`✗ ${file}: possible ${name}`);
    }
  }
}
if (findings) {
  console.error(
    `\n${findings} possible plaintext secret(s) found. Remove them or encrypt with dotenvx.`,
  );
  process.exit(1);
}
console.log(`✓ secrets:check passed (${files.length} files scanned)`);
