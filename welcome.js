// Friends Reader — the guide: opened once, on a first install (background.js), and from the settings page.
// Its sample text is translated by content.js, loaded here as on any web page; this script ticks
// a step when it has been done, checks that Google can be reached, takes an engine's key, and
// shows the keys as they are bound.

const $ = (id) => document.getElementById(id);
const DEFAULTS = { engine: 'google', hover: true, hoverKey: 'Alt', deepseekKey: '', googleKey: '' };
const KEYS = { deepseek: { name: 'DeepSeek', key: 'deepseekKey', test: 'testKey', like: 'sk-…' }, google: { name: 'Google', key: 'googleKey', test: 'testGoogle', like: 'AIza…' } };
const mac = /Mac/.test(navigator.platform);
const ask = (type) => chrome.runtime.sendMessage({ type }).catch(() => null).then((reply) => reply || { error: '扩展未响应，请刷新页面后重试' });

// --- The steps ---

function done(step) {
  $(`step-${step}`).classList.add('done');
  $('all-done').hidden = !!document.querySelector('.steps li:not(.done)');
}
// A translation standing in the sample: the hover key's, or side by side's.
new MutationObserver(() => {
  if (document.querySelector('#sample dz-tr.dz-block')) done(window.duizhao.state().on ? 'toggle' : 'hover');
}).observe($('sample'), { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
window.duizhao.onSelect(() => done('select'));

// --- The engine ---

let builtin = true; // this copy carries a Google key: nothing to fill in for it
let shown = 'google'; // the engine whose part is open
let reached = null; // Google answered; null while that is not known

async function checkGoogle() {
  const { googleKey } = await chrome.storage.local.get(DEFAULTS);
  reached = null;
  render();
  if (!builtin && !googleKey) return;
  reached = !!(await ask('testGoogle')).ok;
  render();
}

// An engine that needs a key is made the engine only once there is one: chosen without, it opens the field.
async function choose(engine) {
  shown = engine;
  const stored = await chrome.storage.local.get(DEFAULTS);
  const asks = engine === 'deepseek' || !builtin;
  $('google').hidden = asks && !stored.googleKey || engine !== 'google';
  $('own-key').hidden = !asks;
  $('key').value = '';
  $('key').placeholder = stored[KEYS[engine].key] ? '已保存，输入新的 API Key 可替换' : KEYS[engine].like;
  note('');
  if (!asks || stored[KEYS[engine].key]) await chrome.storage.local.set({ engine });
}
for (const input of document.querySelectorAll('input[name="engine"]')) input.addEventListener('change', () => choose(input.value));
$('google-again').addEventListener('click', checkGoogle);

function note(text, kind = '') {
  $('key-note').textContent = text;
  $('key-note').className = `note ${kind}`;
}
$('save-key').addEventListener('click', async () => {
  const engine = shown;
  const { name, key, test } = KEYS[engine];
  const value = $('key').value.trim();
  if (!value) return note('请先输入 API Key', 'bad');
  const before = (await chrome.storage.local.get(DEFAULTS))[key];
  note('正在验证…');
  await chrome.storage.local.set({ [key]: value });
  const reply = await ask(test);
  // (deleted or replaced on the settings page in the meantime: that stands)
  const kept = (await chrome.storage.local.get(DEFAULTS))[key] === value;
  if (!reply.ok) {
    if (kept) await chrome.storage.local.set({ [key]: before });
    return note(reply.error, 'bad');
  }
  if (!kept) return shown === engine && choose(engine);
  await chrome.storage.local.set({ engine });
  if (shown !== engine) return;
  await choose(engine);
  note(`API Key 有效，已启用 ${name}`, 'good');
  if (engine === 'google') checkGoogle();
});

// --- What is shown ---

async function render() {
  const { engine, hover, hoverKey, deepseekKey, googleKey } = await chrome.storage.local.get(DEFAULTS);
  $('google-note').textContent = reached == null ? '正在检测能否连接 Google 翻译…' : reached ? 'Google 翻译连接正常' : '无法连接 Google 翻译，请检查网络，或改用 DeepSeek';
  $('google-note').className = `note ${reached == null ? '' : reached ? 'good' : 'bad'}`;
  $('google-again').hidden = reached !== false;
  // What keeps the steps from working, said over them.
  const without = engine === 'google' ? !builtin && !googleKey : !deepseekKey;
  $('offline').hidden = !without && (engine !== 'google' || reached !== false);
  $('offline').textContent = without ? '请先在下方「翻译引擎」中选择引擎并填写 API Key，再进行试用。' : '当前网络无法连接 Google 翻译。请先在下方「翻译引擎」中改用 DeepSeek，再进行试用。';
  $('hover-key').textContent = !hover ? '已在设置中关闭' : hoverKey === 'Alt' ? (mac ? 'Option' : 'Alt') : hoverKey;

  const commands = await chrome.commands.getAll();
  const key = (name) => commands.find((command) => command.name === name)?.shortcut;
  for (const el of [$('toggle-key'), ...document.querySelectorAll('.toggle-key')]) el.textContent = key('toggle') || '未设置';
  $('full-key').textContent = key('full') || '未设置';
  $('unbound').hidden = !!key('toggle') && !!key('full');
}

$('change-shortcut').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));
$('settings').addEventListener('click', () => chrome.runtime.openOptionsPage());
chrome.storage.onChanged.addListener(render);
document.addEventListener('visibilitychange', () => document.hidden || render()); // (back from setting a key)

(async () => {
  builtin = (await ask('about')).builtin ?? true;
  if (!builtin) $('google-about').textContent = 'Google 使用官方翻译接口，需填写自己的 API Key，每月免费额度以 Google 的说明为准';
  const { engine } = await chrome.storage.local.get(DEFAULTS);
  document.querySelector(`input[name="engine"][value="${engine}"]`).checked = true;
  await choose(engine);
  checkGoogle();
})();
