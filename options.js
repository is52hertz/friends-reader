// Friends Reader — settings page: engine and keys, the translation's look (previewed with
// content.css), the selection button, the hover key, the two lists of sites, the shortcuts and the cache. Settings go to
// chrome.storage.local; background.js passes engine and look on to open pages. The keys are written
// here and read only by background.js.

const $ = (id) => document.getElementById(id);
const DEFAULTS = { engine: 'google', style: 'muted', sites: [], fullSites: [], select: true, hover: true, hoverKey: 'Alt', hoverText: 'after', hoverButton: 'float', deepseekKey: '', googleKey: '' };
// The two keys: where each is typed, saved, tested and deleted.
const KEYS = { deepseekKey: { id: 'key', test: 'testKey', like: 'sk-…' }, googleKey: { id: 'google-key', test: 'testGoogle', like: 'AIza…' } };

// Each look's preview: a sentence with a link and code, and its translation built the way
// content.js builds one.
function preview(paper) {
  const el = (tag, text, className) => {
    const made = document.createElement(tag);
    made.textContent = text;
    if (className) made.className = className;
    return made;
  };
  const p = document.createElement('p');
  p.append('Call ', el('code', 'fetch()'), ' first, then read the ', el('a', 'response body'), ' as a stream.');
  const out = el('dz-tr', '', 'dz-block');
  out.append('先调用 ', el('code', 'fetch()'), '，再以流的方式读取', el('a', '响应体'), '。');
  p.append(out);
  paper.append(p);
}

function note(id, text, kind) {
  $(`${id}-note`).hidden = !text;
  $(`${id}-note`).textContent = text;
  $(`${id}-note`).className = `note ${kind || ''}`;
}

async function render() {
  const { engine, style, sites, fullSites, select, hover, hoverKey, hoverText, hoverButton, ...rest } = await chrome.storage.local.get(DEFAULTS);
  $('select').checked = select;
  $('hover').checked = hover;
  $('hover-keys').hidden = !hover;
  for (const [name, value] of Object.entries({ hoverKey, hoverText, hoverButton })) {
    for (const input of document.querySelectorAll(`input[name="${name}"]`)) input.checked = input.value === value;
  }
  for (const input of document.querySelectorAll('input[name="engine"]')) input.checked = input.value === engine;
  for (const input of document.querySelectorAll('input[name="style"]')) input.checked = input.value === style;
  for (const [name, { id, like }] of Object.entries(KEYS)) {
    $(id).placeholder = rest[name] ? '已保存，输入新的 API Key 可替换' : like;
    $(`test-${id}`).disabled = $(`delete-${id}`).disabled = !rest[name];
  }

  // The two lists of sites: translated side by side on opening, and opened in whole-page mode.
  const list = (id, key, all, what) => {
    $(id).textContent = '';
    for (const site of all) {
      const item = document.createElement('li');
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = '×';
      remove.setAttribute('aria-label', `${what} ${site}`);
      remove.addEventListener('click', async () => {
        const now = (await chrome.storage.local.get(DEFAULTS))[key];
        await chrome.storage.local.set({ [key]: now.filter((other) => other !== site) });
      });
      item.append(site, remove);
      $(id).append(item);
    }
    $(`no-${id}`).hidden = all.length > 0;
  };
  list('sites', 'sites', sites, '取消自动翻译');
  list('full-sites', 'fullSites', fullSites, '取消整页中文');
  words();
}

// The words each site has been given in whole-page mode: how many, the reader's own apart, and
// a button that forgets the learned ones.
async function words() {
  const info = await chrome.runtime.sendMessage({ type: 'termsInfo' }).catch(() => null);
  const sites = Object.entries(info?.sites || {}).sort(([a], [b]) => a.localeCompare(b));
  $('site-terms').textContent = '';
  for (const [host, { learned, fixed, asks }] of sites) {
    const item = document.createElement('li');
    const again = document.createElement('button');
    again.type = 'button';
    again.className = 'text';
    again.textContent = '重置译法';
    again.disabled = !learned;
    again.addEventListener('click', async () => {
      await chrome.runtime.sendMessage({ type: 'termsClear', host });
      words();
    });
    // 核查: DeepSeek reads the site's learned words now (about a minute); what it would change is asked on the site's pages.
    const check = document.createElement('button');
    check.type = 'button';
    check.className = 'text';
    check.textContent = '核查';
    check.disabled = !learned;
    check.addEventListener('click', async () => {
      check.disabled = true;
      check.textContent = '核查中…';
      const reply = await chrome.runtime.sendMessage({ type: 'reviewNow', host }).catch(() => ({ error: '核查请求失败' }));
      $('terms-note').hidden = false;
      $('terms-note').className = `note ${reply?.error ? 'bad' : 'good'}`;
      $('terms-note').textContent = reply?.error ? reply.error
        : reply?.busy ? `${host} 正在核查中，请稍候`
          : !reply?.read ? `${host} 暂无待核查的新译法`
            : reply.found ? `${host}：已核查 ${reply.read} 条，建议修改 ${reply.found} 处。打开该网站页面即可在角落查看并处理` : `${host}：已核查 ${reply.read} 条，未发现问题`;
      words();
    });
    item.append(`${host} · 已记录 ${learned} 条译法${fixed ? `，另有 ${fixed} 个是你改的` : ''}${asks ? `，${asks} 处等你定` : ''}`, check, again);
    $('site-terms').append(item);
  }
  $('no-site-terms').hidden = sites.length > 0;
}

async function cache() {
  const info = await chrome.runtime.sendMessage({ type: 'cacheInfo' }).catch(() => null);
  if (info?.count != null) $('cache-count').textContent = `已缓存 ${info.count} 段译文，再次打开时无需重新请求。`;
}

for (const paper of document.querySelectorAll('.paper')) preview(paper);

for (const name of ['engine', 'style', 'hoverKey', 'hoverText', 'hoverButton']) {
  for (const input of document.querySelectorAll(`input[name="${name}"]`)) {
    input.addEventListener('change', () => chrome.storage.local.set({ [name]: input.value }));
  }
}

for (const name of ['select', 'hover']) $(name).addEventListener('change', () => chrome.storage.local.set({ [name]: $(name).checked }));

// What cannot be taken back asks once more: the second click within a few seconds does it.
function twice(button, sure, act) {
  const says = button.textContent;
  let armed = 0;
  const rest = () => {
    clearTimeout(armed);
    armed = 0;
    button.textContent = says;
  };
  button.addEventListener('click', () => {
    if (armed) {
      rest();
      act();
    } else {
      button.textContent = sure;
      armed = setTimeout(rest, 4000);
    }
  });
}

for (const [name, { id, test }] of Object.entries(KEYS)) {
  let turn = 0; // bumped when the key is saved, tested or deleted: the answer to an older test is not shown
  $(`save-${id}`).addEventListener('click', async () => {
    const value = $(id).value.trim();
    if (!value) return note(id, '请先输入 API Key', 'bad');
    turn++;
    await chrome.storage.local.set({ [name]: value });
    $(id).value = '';
    note(id, '已保存', 'good');
  });
  $(`test-${id}`).addEventListener('click', async () => {
    const mine = ++turn;
    note(id, '测试中…');
    const reply = await chrome.runtime.sendMessage({ type: test }).catch(() => null) || { error: '扩展未响应，请刷新页面后重试' };
    if (mine !== turn) return;
    note(id, reply.ok ? 'API Key 有效' : reply.error, reply.ok ? 'good' : 'bad');
  });
  twice($(`delete-${id}`), '确认删除', async () => {
    turn++;
    await chrome.storage.local.remove(name);
    note(id, '已删除', 'good');
  });
}

// Option is what a Mac calls it.
if (!/Mac/.test(navigator.platform)) {
  const walker = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode());) if (node.nodeValue.includes('Option')) node.nodeValue = node.nodeValue.replaceAll('Option', 'Alt');
}

// A copy that carries a Google key does not ask for one.
chrome.runtime.sendMessage({ type: 'about' }).then(({ builtin }) => {
  if (builtin) return;
  $('google-own').hidden = false;
  $('google-about').textContent = 'Google 使用官方翻译接口，需填写自己的 API Key，每月免费额度以 Google 的说明为准';
}, () => {});

$('guide').addEventListener('click', () => chrome.tabs.create({ url: 'welcome.html' }));

$('change-shortcut').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));

twice($('clear-cache'), '确认清空', async () => {
  await chrome.runtime.sendMessage({ type: 'cacheClear' });
  cache();
});

chrome.storage.onChanged.addListener(render);
chrome.commands.getAll().then((commands) => {
  const shortcut = commands.find((command) => command.name === 'toggle')?.shortcut;
  if (shortcut) $('shortcut').textContent = shortcut;
  const fullShortcut = commands.find((command) => command.name === 'full')?.shortcut;
  if (fullShortcut) $('full-shortcut').textContent = fullShortcut;
});
render();
cache();
