// What can be told without a browser: npm run check. Scripts parse, every file the extension names is there, the
// package and the Safari project list the same files, and no key has come along.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => readFileSync(path.join(root, file), 'utf8');
const problems = [];

const tracked = execFileSync('git', ['-C', root, 'ls-files', '-co', '--exclude-standard'], { encoding: 'utf8' }).split('\n').filter((file) => file && existsSync(path.join(root, file)));
const ours = tracked.filter((file) => !/^(pdfjs|pdflib)\//.test(file));
for (const file of ours.filter((name) => /\.m?js$/.test(name))) {
  try {
    execFileSync(process.execPath, ['--check', path.join(root, file)], { stdio: 'pipe' });
  } catch (e) {
    problems.push(`${file} does not parse:\n${e.stderr}`);
  }
}

const manifest = JSON.parse(read('manifest.json'));
const named = [manifest.background.service_worker, manifest.action.default_popup, manifest.options_ui.page, ...Object.values(manifest.icons), ...manifest.content_scripts.flatMap(({ js, css }) => [...js, ...css])];
for (const page of readdirSync(root).filter((file) => file.endsWith('.html'))) named.push(...[...read(page).matchAll(/(?:src|href)="([^"#:]+)"/g)].map((found) => found[1]));
for (const file of new Set(named)) if (!existsSync(path.join(root, file))) problems.push(`${file} is named but not there`);

const packed = read('tools/pack.py').match(/FILES = '''([^']+)'''/)[1].split(/\s+/).filter(Boolean);
const top = [...new Set(tracked.filter((file) => /^[^/]+\.(js|css|html)$/.test(file) || /^(fonts|icons|pdfjs|pdflib)\//.test(file) || file === 'manifest.json').map((file) => file.split('/')[0]))];
const safari = read('safari/Friends Reader/Friends Reader.xcodeproj/project.xcproj');
for (const file of top) {
  if (!packed.includes(file)) problems.push(`${file} is not in tools/pack.py`);
  if (!safari.includes(`"path": "${file}"`)) problems.push(`${file} is not in the Safari project`);
}
for (const file of packed) if (!top.includes(file)) problems.push(`tools/pack.py lists ${file}, which is not there`);

if (!read('CHANGELOG.md').includes(`## ${manifest.version}\n`)) problems.push(`CHANGELOG.md has no entry for ${manifest.version}`);
if (!/BUILTIN = \{\}/.test(read('builtin.js'))) problems.push('builtin.js brings something along: leave it empty');
for (const file of tracked.filter((name) => !/\.(png|ttf|wasm|bcmap|pfb|icc)$/.test(name))) {
  if (/AIza[\w-]{35}|\bsk-[A-Za-z0-9]{24,}/.test(read(file))) problems.push(`${file} seems to hold a key`);
}

console.log(problems.length ? problems.join('\n') : `ok: ${manifest.name} ${manifest.version}, ${tracked.length} files`);
process.exit(problems.length ? 1 : 0);
