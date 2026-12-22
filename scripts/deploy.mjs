/** `npm run deploy`: puts the app on Cloudflare. The first time it also asks who may sign in and makes the secret that seals sign-ins. */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const file = join(root, '.data', 'cloudflare-secrets.json');
const windows = process.platform === 'win32';
const extra = process.argv.slice(2);

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 19)) {
  console.error(`This needs Node.js 22.19 or newer; you have ${process.versions.node}. Get it at https://nodejs.org`);
  process.exit(1);
}
if (!existsSync(join(root, 'dist', 'index.html'))) {
  console.error('There is no built app in "dist". Run: npm install, then npm run build');
  process.exit(1);
}
if (!existsSync(file)) {
  let users = '';
  if (process.stdin.isTTY) {
    const ask = createInterface({ input: process.stdin, output: process.stdout });
    console.log('\nThe app gets a public address. Only the Apple Accounts you name here can sign in there.');
    users = (await ask.question('Emails, separated by commas (leave empty to allow anyone): ')).trim();
    ask.close();
  }
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  // Keep this file: with a new SESSION_SECRET everybody has to sign in to iCloud again.
  writeFileSync(file, `${JSON.stringify({ SESSION_SECRET: randomBytes(32).toString('base64url'), ALLOWED_USERS: users }, null, 2)}\n`, { mode: 0o600 });
  console.log('Saved in .data/cloudflare-secrets.json. Change it there and deploy again if someone is to be added.\n');
}

const local = join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const [command, first] = existsSync(local) ? [process.execPath, [local]] : [windows ? 'npx.cmd' : 'npx', ['--yes', 'wrangler@4']];
// The path is relative, so a space in the folder's name does no harm where Windows needs a shell.
const r = spawnSync(command, [...first, 'deploy', '--secrets-file', '.data/cloudflare-secrets.json', ...extra], { cwd: root, stdio: 'inherit', shell: windows && command === 'npx.cmd' });
process.exit(r.status ?? 1);
