// The whole end-to-end check with the stand-in engines, its five parts at once: npm test
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./e2e.mjs', import.meta.url));
const runs = ['guide', 'page', 'hover', 'places', 'app'].map((part) => new Promise((done) => {
  const child = spawn(process.execPath, [script], { env: { ...process.env, FAKE: '1', PART: part } });
  let said = '';
  for (const out of [child.stdout, child.stderr]) out.on('data', (piece) => { said += piece; });
  child.on('close', (code) => {
    console.log(`--- ${part}\n${said.trimEnd()}`);
    done(code);
  });
}));
process.exit((await Promise.all(runs)).some(Boolean) ? 1 : 0);
