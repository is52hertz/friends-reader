// Friends Reader — popup: switches the page in front on in either mode (side by side, or the whole page
// in Chinese, which is remembered by site), picks the engine, keeps the list of sites that are
// always translated side by side, and opens the PDF reader (with the tab's file when the tab
// shows a PDF). It talks to that page's content.js; settings go to storage and
// background.js passes them on.

const $ = (id) => document.getElementById(id);
const DEFAULTS = { engine: 'google', sites: [], deepseekKey: '', googleKey: '' };
let builtin = true; // this copy carries a Google key

let tabId;
let tabIndex;
let host = '';
let pdf = null; // the tab shows a PDF: its title
let shortcut = ''; // the toggle command's key; '' when Chrome bound none
let fullShortcut = ''; // the whole-page command's

const ask = (type) => chrome.tabs.sendMessage(tabId, { type }).catch(() => null);

function show(state) {
  document.querySelector('.page').hidden = !state;
  document.querySelector('.idle').hidden = !!state;
  if (!state) return;
  host = state.host;
  pdf = state.pdf ? state.title || 'PDF' : null;
  document.body.classList.toggle('is-pdf', !!pdf);
  $('pdf-note').hidden = !pdf;
  $('key').hidden = !shortcut || !!pdf;
  $('key').textContent = shortcut;
  // The manifest only suggests a key: Chrome leaves a command unbound when another extension
  // holds its key, and may leave one unbound that an update added. Then the popup says so, since
  // nothing else would.
  $('unbound').hidden = (!!shortcut && !!fullShortcut) || !!pdf || state.on || state.full;
  $('unbound-what').textContent = shortcut ? '「整页中文」未设置快捷键' : fullShortcut ? '「对照翻译」未设置快捷键' : '未设置快捷键';
  $('toggle').classList.toggle('is-on', state.on);
  $('toggle-text').textContent = pdf ? '在阅读器中打开' : state.on ? '显示原文' : '对照翻译';
  $('full').classList.toggle('is-on', state.full);
  $('full-text').textContent = state.full ? '显示原文' : '整页中文';
  $('full-key').hidden = !fullShortcut;
  $('full-key').textContent = fullShortcut;
  // Said before it is switched on and after: what it does, and that the site's pages are sent to the engine by themselves from then on.
  $('full-note').textContent = state.full
    ? `已记住 ${host || '这个网站'}：今后打开该站页面将自动替换为中文，页面文字会发送至翻译引擎`
    : '将菜单、按钮和正文替换为中文，并记住此网站';
  const unit = state.full ? '处' : '段';
  const parts = [`已译 ${state.done} ${unit}`, state.waiting && `${state.waiting} ${unit}翻译中`, state.failed && `${state.failed} ${unit}失败`].filter(Boolean);
  $('status').hidden = !state.on && !state.full;
  $('status').textContent = parts.join(' · ');
  $('host').textContent = host || '当前网站';
}

async function settings() {
  const { engine, sites, deepseekKey, googleKey } = await chrome.storage.local.get(DEFAULTS);
  chrome.runtime.sendMessage({ type: 'warm', engine }).catch(() => {}); // made by the time the button is clicked
  for (const input of document.querySelectorAll('input[name="engine"]')) input.checked = input.value === engine;
  $('nokey').hidden = engine === 'deepseek' ? !!deepseekKey : builtin || !!googleKey;
  $('nokey-of').textContent = engine === 'deepseek' ? 'DeepSeek' : 'Google';
  $('always').checked = sites.includes(host);
}

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = tab?.id;
  tabIndex = tab?.index;
  builtin = (await chrome.runtime.sendMessage({ type: 'about' }).catch(() => null))?.builtin ?? true;
  const commands = await chrome.commands.getAll();
  shortcut = commands.find((command) => command.name === 'toggle')?.shortcut || '';
  fullShortcut = commands.find((command) => command.name === 'full')?.shortcut || '';
  show(tabId == null ? null : await ask('state'));
  await settings();
  // The counts move while the page is being translated.
  setInterval(async () => {
    const state = await ask('state');
    if (state) show(state);
  }, 700);
}

const reader = (search = '') => chrome.tabs.create({ url: chrome.runtime.getURL(`reader.html${search}`), index: tabIndex == null ? undefined : tabIndex + 1 });

$('toggle').addEventListener('click', async () => {
  if (pdf) return reader(`?tab=${tabId}&name=${encodeURIComponent(pdf.replace(/\.pdf$/i, ''))}`);
  show(await ask('toggle'));
});
$('full').addEventListener('click', async () => show(await ask('full')));
$('open-reader').addEventListener('click', () => reader());

for (const input of document.querySelectorAll('input[name="engine"]')) {
  input.addEventListener('change', async () => {
    await chrome.storage.local.set({ engine: input.value });
    settings();
  });
}

$('always').addEventListener('change', async () => {
  if (!host) return;
  const { sites } = await chrome.storage.local.get(DEFAULTS);
  const rest = sites.filter((site) => site !== host);
  await chrome.storage.local.set({ sites: $('always').checked ? [...rest, host] : rest });
});

const openSettings = (event) => {
  event.preventDefault();
  chrome.runtime.openOptionsPage();
};
$('open-settings').addEventListener('click', openSettings);
$('set-key').addEventListener('click', (event) => {
  event.preventDefault();
  chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
});
$('fill-key').addEventListener('click', openSettings);

init();
