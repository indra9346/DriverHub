// npm run test:server   (needs an empty throwaway MySQL/MariaDB: TEST_DB_PORT, user root, no password)
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const files = ['flows.js', 'platform.js', 'scripts.js'];
const codes = await Promise.all(files.map(name => new Promise(resolve => {
  const child = spawn(process.execPath, [fileURLToPath(new URL(name, import.meta.url))]);
  let text = '';
  child.stdout.on('data', d => { text += d; });
  child.stderr.on('data', d => { text += d; });
  child.on('close', code => { console.log(`--- ${name}\n${text.trim()}`); resolve(code); });
})));
process.exitCode = codes.some(Boolean) ? 1 : 0;
