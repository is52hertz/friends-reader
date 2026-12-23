// The translation engines' stand-in for the end-to-end check (FAKE=1): a local HTTPS server that
// answers as Google and DeepSeek do, so the check needs no network, no key and
// no quota, and gives the same answer every time. It shows that the extension works, not that a
// translation is good: each English word becomes a few Chinese characters chosen by the word.
//
// Chromium is told to look for the engines' hosts here (args). Needs `openssl`, for a certificate that lives
// as long as the run.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import path from 'node:path';

const HOSTS = ['translation.googleapis.com', 'api.deepseek.com'];
export const KEY = 'fake-key'; // the one key the stand-in takes
const HAN = [...'的一是在不了有和人这中大为上个国我以要他时来用们生到作地于出就分对成会可主发年动同工也能下过子说产种面而方后多定行学法所民得经'];

function word(text) {
  let hash = 7;
  for (const char of text.toLowerCase()) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  let out = '';
  for (let i = 0; i < Math.max(1, Math.round(text.length / 4)); i++, hash = Math.floor(hash / 7) + 13 * (i + 1)) out += HAN[hash % HAN.length];
  return out;
}
// Tags and entities stay, and so does a word with a digit in it (252k, GPT-4).
const translate = (html) => html.replace(/<[^>]*>|&[#\w]+;|[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu, (bit) => (/^[<&]|\d|\p{Script=Han}/u.test(bit) ? bit : word(bit))).replace(/(\p{Script=Han}) (?=\p{Script=Han})/gu, '$1');

function deepseek(body) {
  const said = body.messages.at(-1).content;
  if (!said.includes('待译：')) return 'model => 模型'; // the glossary, a review
  return said.slice(said.indexOf('待译：')).split('\n').slice(1).map((line) => line.replace(/^(\[\d+\] )(.*)$/, (_, number, text) => number + translate(text))).join('\n');
}

export async function fakeEngines() {
  const folder = mkdtempSync(path.join(tmpdir(), 'dz-cert-'));
  const [key, cert] = [path.join(folder, 'key.pem'), path.join(folder, 'cert.pem')];
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-keyout', key, '-out', cert], { stdio: 'ignore' });
  const server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, async (request, response) => {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
    const send = (status, value) => response.writeHead(status, { 'Content-Type': 'application/json', ...cors }).end(JSON.stringify(value));
    if (request.method === 'OPTIONS' || request.method === 'HEAD') return response.writeHead(204, cors).end();
    let text = '';
    for await (const piece of request) text += piece;
    const body = text ? JSON.parse(text) : null;
    await new Promise((done) => setTimeout(done, 700)); // (as an engine takes its time: what the page shows meanwhile is checked too)
    const host = request.headers.host.split(':')[0];
    if (host === 'translation.googleapis.com') {
      if (request.headers['x-goog-api-key'] !== KEY) return send(400, { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', details: [{ reason: 'API_KEY_INVALID' }] } });
      return send(200, { data: { translations: body.q.map((one) => ({ translatedText: translate(one) })) } });
    }
    if (request.headers.authorization !== `Bearer ${KEY}`) return response.writeHead(401, cors).end('Authentication Fails');
    if (request.url === '/models') return send(200, { data: [] });
    const content = deepseek(body);
    if (!body.stream) return send(200, { choices: [{ message: { content }, finish_reason: 'stop' }] });
    response.writeHead(200, { 'Content-Type': 'text/event-stream', ...cors });
    for (const line of content.split(/(?<=\n)/)) response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: line } }] })}\n\n`);
    response.end(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address();
  return {
    args: [`--host-resolver-rules=${HOSTS.map((host) => `MAP ${host} 127.0.0.1:${port}`).join(', ')}`, '--ignore-certificate-errors', '--no-proxy-server'],
    close() {
      server.closeAllConnections();
      server.close();
      rmSync(folder, { recursive: true, force: true });
    },
  };
}
