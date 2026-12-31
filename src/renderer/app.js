'use strict';

const $ = (selector) => document.querySelector(selector);
const bridge = window.api;
const isMac = bridge.platform === 'darwin';
const MOD = isMac ? '⌘' : 'Ctrl';
const AUTO_LOCK_MS = 5 * 60 * 1000;
const CLIPBOARD_CLEAR_MS = 30 * 1000;

const CATEGORIES = [
  { name: '登录', icon: 'key' },
  { name: '银行卡', icon: 'card' },
  { name: '笔记', icon: 'note' },
  { name: '其他', icon: 'box' }
];

const UNLOCK_SUBTITLES = {
  default: '密码库已加密，请输入主密码解锁。',
  manual: '密码库已锁定，请输入主密码解锁。',
  idle: '因长时间无操作已自动锁定，请重新输入主密码。',
  system: '系统已锁定或进入休眠，请重新输入主密码。'
};

const state = {
  unlocked: false,
  entries: [],
  tabs: [],
  activeTab: null,
  activeActivity: 'vault',
  filter: '',
  collapsed: new Set(),
  dirty: false,
  editVersion: 0,
  saveTimer: null,
  locking: false,
  lastActivity: Date.now(),
  generator: { length: 16, upper: true, lower: true, digit: true, symbol: true, value: '' }
};

let appInfo = { version: '1.0.0', platform: bridge.platform };
let gateMode = 'unlock';
let gateBusy = false;
let confirmResolver = null;
let toastTimer = null;

/* ---------- DOM 辅助 ---------- */

function icon(name, cls = '') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', `icon ${cls}`.trim());
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

function h(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key === 'value') node.value = value;
    else if (key === 'checked') node.checked = Boolean(value);
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, value);
  }
  for (const child of [].concat(children)) {
    if (child == null || child === false) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}

function uid() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/* ---------- 密码工具 ---------- */

const CHARSETS = {
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  lower: 'abcdefghijklmnopqrstuvwxyz',
  digit: '0123456789',
  symbol: '!@#$%^&*()-_=+[]{};:,.?/~'
};

function randomInt(max) {
  const limit = Math.floor(0x100000000 / max) * max;
  const buf = new Uint32Array(1);
  let x = 0;
  do {
    crypto.getRandomValues(buf);
    x = buf[0];
  } while (x >= limit);
  return x % max;
}

function generatePassword({ length, upper, lower, digit, symbol }) {
  const sets = [];
  if (upper) sets.push(CHARSETS.upper);
  if (lower) sets.push(CHARSETS.lower);
  if (digit) sets.push(CHARSETS.digit);
  if (symbol) sets.push(CHARSETS.symbol);
  if (!sets.length) sets.push(CHARSETS.lower);
  const all = sets.join('');
  const chars = [];
  for (const set of sets) {
    if (chars.length < length) chars.push(set[randomInt(set.length)]);
  }
  while (chars.length < length) chars.push(all[randomInt(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.slice(0, length).join('');
}

function scorePassword(password) {
  if (!password) return { score: 0, label: '' };
  let pool = 0;
  if (/[a-z]/.test(password)) pool += 26;
  if (/[A-Z]/.test(password)) pool += 26;
  if (/[0-9]/.test(password)) pool += 10;
  if (/[^a-zA-Z0-9]/.test(password)) pool += 32;
  const entropy = password.length * Math.log2(pool || 1);
  if (entropy < 36) return { score: 1, label: '弱' };
  if (entropy < 56) return { score: 2, label: '中' };
  if (entropy < 80) return { score: 3, label: '强' };
  return { score: 4, label: '很强' };
}

function renderStrength(password, container, fillEl, textEl) {
  const { score, label } = scorePassword(password);
  container.classList.remove('s1', 's2', 's3', 's4');
  if (score > 0) container.classList.add(`s${score}`);
  fillEl.style.width = `${score * 25}%`;
  textEl.textContent = label;
}

/* ---------- 通用交互 ---------- */

function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
}

async function copyText(text, label) {
  if (!text) {
    toast(`没有可复制的${label}`);
    return;
  }
  const res = await bridge.copy(text, CLIPBOARD_CLEAR_MS);
  if (res.ok && res.data.copied) {
    toast(`已复制${label}，${CLIPBOARD_CLEAR_MS / 1000} 秒后自动清除剪贴板`);
  }
}

function confirmDialog({ title, text, okLabel = '确定', danger = false }) {
  $('#confirm-title').textContent = title;
  $('#confirm-text').textContent = text;
  const ok = $('#confirm-ok');
  ok.textContent = okLabel;
  ok.className = danger ? 'danger-btn' : 'primary-btn';
  $('#modal-confirm').classList.remove('hidden');
  ok.focus();
  return new Promise((resolve) => {
    confirmResolver = resolve;
  });
}

function closeConfirm(result) {
  $('#modal-confirm').classList.add('hidden');
  if (confirmResolver) {
    const resolve = confirmResolver;
    confirmResolver = null;
    resolve(result);
  }
}

function formatTime(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('zh-CN', {
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

/* ---------- 锁屏 / 初始化 ---------- */

function showSetupMode() {
  gateMode = 'setup';
  $('#gate-title').textContent = '创建主密码';
  $('#gate-subtitle').textContent = '首次使用，请设置一个主密码，用于加密你的密码库。';
  $('#gate-confirm-wrap').classList.remove('hidden');
  $('#gate-strength').classList.remove('hidden');
  $('#gate-submit').textContent = '创建密码库';
  $('#gate-hint').textContent = '主密码只保存在你的记忆中，不会上传或写入磁盘；一旦遗失将无法恢复密码库数据。';
  $('#gate-password').placeholder = '设置主密码（至少 8 位）';
  $('#gate-password').type = 'password';
  $('#gate-password').value = '';
  $('#gate-confirm').value = '';
  $('#gate-error').textContent = '';
  $('#gate-toggle').replaceChildren(icon('eye'));
  renderStrength('', $('#gate-strength'), $('#gate-strength-fill'), $('#gate-strength-text'));
  $('#gate-password').focus();
}

function showUnlockMode(reason = 'default') {
  gateMode = 'unlock';
  $('#gate-title').textContent = '输入主密码';
  $('#gate-subtitle').textContent = UNLOCK_SUBTITLES[reason] || UNLOCK_SUBTITLES.default;
  $('#gate-confirm-wrap').classList.add('hidden');
  $('#gate-strength').classList.add('hidden');
  $('#gate-submit').textContent = '解锁';
  $('#gate-hint').textContent = '';
  $('#gate-password').placeholder = '请输入主密码';
  $('#gate-password').type = 'password';
  $('#gate-password').value = '';
  $('#gate-confirm').value = '';
  $('#gate-error').textContent = '';
  $('#gate-toggle').replaceChildren(icon('eye'));
  $('#gate-password').focus();
}

function shakeGate() {
  const gate = $('#gate');
  gate.classList.remove('shake');
  void gate.offsetWidth;
  gate.classList.add('shake');
  setTimeout(() => gate.classList.remove('shake'), 400);
}

async function handleGateSubmit(event) {
  event.preventDefault();
  if (gateBusy) return;
  const password = $('#gate-password').value;
  const errorEl = $('#gate-error');
  errorEl.textContent = '';

  if (gateMode === 'setup') {
    if (password.length < 8) {
      errorEl.textContent = '主密码至少需要 8 位';
      return;
    }
    if (password !== $('#gate-confirm').value) {
      errorEl.textContent = '两次输入的主密码不一致';
      return;
    }
    gateBusy = true;
    const res = await bridge.createVault(password);
    gateBusy = false;
    if (!res.ok) {
      errorEl.textContent = '创建密码库失败，请重试';
      return;
    }
    enterApp(res.data.entries);
    toast('密码库已创建');
  } else {
    if (!password) {
      errorEl.textContent = '请输入主密码';
      return;
    }
    gateBusy = true;
    const res = await bridge.unlock(password);
    gateBusy = false;
    if (!res.ok) {
      errorEl.textContent = res.error === 'WRONG_PASSWORD' ? '主密码错误，请重试' : '解锁失败，请重试';
      shakeGate();
      $('#gate-password').select();
      return;
    }
    enterApp(res.data.entries);
  }
}

function enterApp(entries) {
  state.unlocked = true;
  state.locking = false;
  state.entries = Array.isArray(entries) ? entries : [];
  state.tabs = [];
  state.activeTab = null;
  state.filter = '';
  state.dirty = false;
  state.editVersion = 0;
  state.lastActivity = Date.now();
  $('#gate').classList.add('hidden');
  $('#app').classList.remove('hidden');
  $('#gate-password').value = '';
  $('#gate-confirm').value = '';
  $('#search-input').value = '';
  setActivity('vault');
  updateSaveIndicators();
  updateAutoLockText();
}

async function lockApp(reason = 'manual') {
  if (!state.unlocked || state.locking) return;
  state.locking = true;
  if (state.saveTimer) {
    clearTimeout(state.saveTimer);
    state.saveTimer = null;
  }
  if (state.dirty) await saveNow();
  await bridge.lock();
  state.locking = false;
  resetToGate(reason);
}

function resetToGate(reason) {
  if (confirmResolver) closeConfirm(false);
  closePasswordModal();
  state.unlocked = false;
  state.entries = [];
  state.tabs = [];
  state.activeTab = null;
  state.filter = '';
  state.dirty = false;
  state.generator.value = '';
  $('#app').classList.add('hidden');
  $('#gate').classList.remove('hidden');
  $('#search-input').value = '';
  $('#tab-bar').replaceChildren();
  $('#tab-content').replaceChildren();
  $('#entry-list').replaceChildren();
  $('#gen-output').textContent = '';
  showUnlockMode(reason);
}

/* ---------- 自动锁定 ---------- */

function updateAutoLockText() {
  const remaining = AUTO_LOCK_MS - (Date.now() - state.lastActivity);
  const totalSec = Math.max(0, Math.ceil(remaining / 1000));
  const mm = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const ss = String(totalSec % 60).padStart(2, '0');
  const el = $('#sb-autolock');
  el.textContent = `自动锁定 ${mm}:${ss}`;
  el.classList.toggle('sb-warn', remaining < 60000);
}

function tick() {
  if (!state.unlocked) return;
  if (Date.now() - state.lastActivity >= AUTO_LOCK_MS) {
    lockApp('idle');
    return;
  }
  updateAutoLockText();
}

/* ---------- 活动栏 / 侧边栏 ---------- */

function categoryOf(entry) {
  return CATEGORIES.find((c) => c.name === entry.category) || CATEGORIES[CATEGORIES.length - 1];
}

function getEntry(id) {
  return state.entries.find((e) => e.id === id);
}

function matchesQuery(entry, query) {
  return [entry.title, entry.username, entry.url, entry.notes, entry.category]
    .some((value) => (value || '').toLowerCase().includes(query));
}

function setActivity(activity) {
  state.activeActivity = activity;
  document.querySelectorAll('.activity-btn[data-activity]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.activity === activity);
  });
  const isGenerator = activity === 'generator';
  $('#sidebar-vault').classList.toggle('hidden', isGenerator);
  $('#sidebar-generator').classList.toggle('hidden', !isGenerator);
  $('#editor-vault').classList.toggle('hidden', isGenerator);
  $('#editor-generator').classList.toggle('hidden', !isGenerator);
  $('#sidebar-title').textContent = activity === 'favorites' ? '收藏' : '密码库';
  if (isGenerator) {
    if (!state.generator.value) regenerate();
    renderGenerator();
  } else {
    renderTabs();
    renderSidebar();
    renderEditor();
  }
}

function renderSidebar() {
  const list = $('#entry-list');
  const scrollTop = list.scrollTop;
  list.replaceChildren();

  const query = state.filter.trim().toLowerCase();
  const source = state.activeActivity === 'favorites' ? state.entries.filter((e) => e.favorite) : state.entries;
  const filtered = query ? source.filter((e) => matchesQuery(e, query)) : source;

  if (!filtered.length) {
    let hint = '密码库为空，点击右上角“新建”添加第一条记录';
    if (query) hint = '没有匹配的条目';
    else if (state.activeActivity === 'favorites') hint = '还没有收藏的条目';
    list.append(h('div', { class: 'empty-hint', text: hint }));
    return;
  }

  for (const cat of CATEGORIES) {
    const items = filtered.filter((e) => categoryOf(e).name === cat.name);
    if (!items.length) continue;
    const collapsed = state.collapsed.has(cat.name);
    const group = h('div', { class: 'entry-group' });
    group.append(
      h('button', {
        class: 'group-header',
        type: 'button',
        onclick: () => {
          if (state.collapsed.has(cat.name)) state.collapsed.delete(cat.name);
          else state.collapsed.add(cat.name);
          renderSidebar();
        }
      }, [
        icon('chevron', `group-chevron ${collapsed ? 'collapsed' : ''}`),
        h('span', { class: 'group-name', text: cat.name }),
        h('span', { class: 'group-count', text: String(items.length) })
      ])
    );
    if (!collapsed) {
      for (const entry of items) {
        const active = state.activeTab === entry.id;
        const title = entry.title || '未命名条目';
        const item = h('button', {
          class: `entry-item ${active ? 'active' : ''}`,
          type: 'button',
          dataset: { id: entry.id },
          onclick: () => openEntry(entry.id)
        }, [
          icon(cat.icon, 'entry-icon'),
          h('span', { class: 'entry-name', text: title }),
          entry.favorite ? icon('star-filled', 'entry-fav') : null
        ]);
        item.title = entry.username ? `${title} — ${entry.username}` : title;
        group.append(item);
      }
    }
    list.append(group);
  }
  list.scrollTop = scrollTop;
}

/* ---------- 标签页 / 编辑器 ---------- */

function renderTabs() {
  const bar = $('#tab-bar');
  bar.replaceChildren();
  bar.classList.toggle('hidden', state.tabs.length === 0);
  for (const id of state.tabs) {
    const entry = getEntry(id);
    if (!entry) continue;
    const cat = categoryOf(entry);
    const active = state.activeTab === id;
    const tab = h('div', {
      class: `tab ${active ? 'active' : ''}`,
      dataset: { id },
      role: 'tab',
      onclick: () => activateTab(id)
    }, [
      icon(cat.icon, 'tab-icon'),
      h('span', { class: 'tab-title', text: entry.title || '未命名条目' }),
      active && state.dirty ? h('span', { class: 'tab-dirty', title: '保存中…' }) : null,
      h('button', {
        class: 'tab-close',
        type: 'button',
        title: '关闭标签页',
        onclick: (event) => {
          event.stopPropagation();
          closeTab(id);
        }
      }, [icon('x')])
    ]);
    bar.append(tab);
  }
}

function renderEditor() {
  const container = $('#tab-content');
  container.replaceChildren();
  const entry = state.activeTab ? getEntry(state.activeTab) : null;
  if (!entry) {
    state.activeTab = null;
    container.append(buildWelcome());
    return;
  }
  container.append(buildEntryForm(entry));
}

function buildWelcome() {
  const favoriteCount = state.entries.filter((e) => e.favorite).length;
  const statCard = (num, label) => h('div', { class: 'stat-card' }, [
    h('div', { class: 'stat-num', text: String(num) }),
    h('div', { class: 'stat-label', text: label })
  ]);
  const shortcutRow = (label, keys) => h('div', { class: 'shortcut-row' }, [
    h('span', { text: label }),
    h('span', { class: 'kbd', text: keys })
  ]);

  return h('div', { class: 'welcome' }, [
    h('div', { class: 'welcome-logo' }, [icon('shield')]),
    h('h1', { text: 'SecretKeyHelper' }),
    h('p', { class: 'welcome-sub', text: '本地加密的密码信息存储器，所有数据仅保存在这台电脑上。' }),
    h('div', { class: 'welcome-stats' }, [
      statCard(state.entries.length, '条目总数'),
      statCard(favoriteCount, '收藏条目'),
      statCard(CATEGORIES.length, '分类')
    ]),
    h('div', { class: 'welcome-actions' }, [
      h('button', { class: 'primary-btn', type: 'button', onclick: () => createEntry() }, [icon('plus'), '新建条目']),
      h('button', { class: 'ghost-btn', type: 'button', onclick: () => setActivity('generator') }, [icon('sliders'), '密码生成器'])
    ]),
    h('div', { class: 'shortcuts' }, [
      shortcutRow('新建条目', `${MOD} + N`),
      shortcutRow('搜索条目', `${MOD} + F`),
      shortcutRow('立即保存', `${MOD} + S`),
      shortcutRow('锁定密码库', `${MOD} + L`),
      shortcutRow('切换密码库 / 收藏 / 生成器', `${MOD} + 1 / 2 / 3`),
      shortcutRow('关闭当前标签页', '点击标签 ×')
    ])
  ]);
}

function formRow(label, controls, top = false) {
  return h('div', { class: `form-row ${top ? 'align-top' : ''}` }, [
    h('label', { class: `form-label ${top ? 'top' : ''}`, text: label }),
    h('div', { class: 'form-control' }, [].concat(controls))
  ]);
}

function buildEntryForm(entry) {
  const cat = categoryOf(entry);
  const wrap = h('div', { class: 'entry-editor' });

  const titleInput = h('input', {
    id: 'f-title',
    class: 'title-input',
    type: 'text',
    value: entry.title,
    placeholder: '条目名称',
    maxlength: '120',
    spellcheck: 'false',
    autocomplete: 'off'
  });
  titleInput.addEventListener('input', () => {
    entry.title = titleInput.value;
    touchEntry(entry);
  });

  const starBtn = h('button', {
    class: `star-btn ${entry.favorite ? 'active' : ''}`,
    type: 'button',
    title: entry.favorite ? '取消收藏' : '收藏'
  }, [icon(entry.favorite ? 'star-filled' : 'star')]);
  starBtn.addEventListener('click', () => {
    entry.favorite = !entry.favorite;
    starBtn.classList.toggle('active', entry.favorite);
    starBtn.title = entry.favorite ? '取消收藏' : '收藏';
    starBtn.replaceChildren(icon(entry.favorite ? 'star-filled' : 'star'));
    touchEntry(entry);
  });

  const head = h('div', { class: 'editor-head' }, [
    h('span', { class: 'editor-head-icon' }, [icon(cat.icon)]),
    titleInput,
    starBtn
  ]);

  const meta = h('div', { class: 'editor-meta' }, [
    h('span', { id: 'save-state', class: `save-state ${state.dirty ? 'pending' : ''}` }, [
      h('span', { class: 'save-dot' }),
      h('span', { id: 'save-state-text', text: state.dirty ? '保存中…' : '已保存' })
    ]),
    h('div', { class: 'editor-meta-right' }, [
      h('span', { class: 'updated-at', text: `更新于 ${formatTime(entry.updatedAt)}` }),
      h('button', {
        class: 'danger-btn sm',
        type: 'button',
        onclick: () => deleteActiveEntry()
      }, [icon('trash'), '删除条目'])
    ])
  ]);

  const categorySelect = h('select', {});
  for (const item of CATEGORIES) {
    const option = h('option', { value: item.name, text: item.name });
    if (item.name === cat.name) option.selected = true;
    categorySelect.append(option);
  }
  categorySelect.addEventListener('change', () => {
    entry.category = categorySelect.value;
    touchEntry(entry);
    renderEditor();
  });

  const usernameInput = h('input', {
    type: 'text',
    value: entry.username,
    placeholder: '用户名 / 邮箱 / 账号',
    spellcheck: 'false',
    autocomplete: 'off'
  });
  usernameInput.addEventListener('input', () => {
    entry.username = usernameInput.value;
    touchEntry(entry);
  });
  const copyUserBtn = h('button', {
    class: 'control-btn',
    type: 'button',
    title: '复制用户名',
    onclick: () => copyText(entry.username, '用户名')
  }, [icon('copy'), '复制']);

  const passwordInput = h('input', {
    type: 'password',
    class: 'mono-input',
    value: entry.password,
    placeholder: '密码',
    spellcheck: 'false',
    autocomplete: 'off'
  });
  passwordInput.addEventListener('input', () => {
    entry.password = passwordInput.value;
    touchEntry(entry);
  });
  const revealBtn = h('button', {
    class: 'control-btn',
    type: 'button',
    title: '显示 / 隐藏密码'
  }, [icon('eye')]);
  revealBtn.addEventListener('click', () => {
    const show = passwordInput.type === 'password';
    passwordInput.type = show ? 'text' : 'password';
    revealBtn.replaceChildren(icon(show ? 'eye-off' : 'eye'));
  });
  const copyPwBtn = h('button', {
    class: 'control-btn',
    type: 'button',
    title: '复制密码',
    onclick: () => copyText(entry.password, '密码')
  }, [icon('copy'), '复制']);
  const fillPwBtn = h('button', {
    class: 'control-btn',
    type: 'button',
    title: '生成随机密码',
    onclick: () => {
      entry.password = generatePassword(generatorOptions());
      passwordInput.value = entry.password;
      passwordInput.type = 'text';
      revealBtn.replaceChildren(icon('eye-off'));
      touchEntry(entry);
      toast('已生成随机密码');
    }
  }, [icon('refresh'), '生成']);

  const urlInput = h('input', {
    type: 'text',
    value: entry.url,
    placeholder: 'https://example.com',
    spellcheck: 'false',
    autocomplete: 'off'
  });
  urlInput.addEventListener('input', () => {
    entry.url = urlInput.value;
    touchEntry(entry);
  });

  const notesInput = h('textarea', {
    placeholder: '备注信息（如安全问题、绑定手机号等）',
    spellcheck: 'false',
    rows: '6'
  });
  notesInput.value = entry.notes || '';
  notesInput.addEventListener('input', () => {
    entry.notes = notesInput.value;
    touchEntry(entry);
  });

  wrap.append(
    head,
    meta,
    formRow('分类', [categorySelect]),
    formRow('用户名', [usernameInput, copyUserBtn]),
    formRow('密码', [passwordInput, revealBtn, copyPwBtn, fillPwBtn]),
    formRow('网址', [urlInput]),
    formRow('备注', [notesInput], true),
    h('p', { class: 'editor-footnote', text: `创建于 ${formatTime(entry.createdAt)} · 所有内容加密后保存到本地 vault.json` })
  );
  return wrap;
}

function touchEntry(entry) {
  entry.updatedAt = new Date().toISOString();
  renderSidebar();
  scheduleSave();
  const updatedEl = document.querySelector('.updated-at');
  if (updatedEl) updatedEl.textContent = `更新于 ${formatTime(entry.updatedAt)}`;
}

function openEntry(id) {
  if (!getEntry(id)) return;
  if (state.activeActivity === 'generator') setActivity('vault');
  if (!state.tabs.includes(id)) state.tabs.push(id);
  state.activeTab = id;
  renderTabs();
  renderSidebar();
  renderEditor();
}

function activateTab(id) {
  if (state.activeTab === id) return;
  state.activeTab = id;
  renderTabs();
  renderSidebar();
  renderEditor();
}

function closeTab(id) {
  const index = state.tabs.indexOf(id);
  if (index === -1) return;
  state.tabs.splice(index, 1);
  if (state.activeTab === id) {
    state.activeTab = state.tabs[index] ?? state.tabs[index - 1] ?? null;
  }
  renderTabs();
  renderSidebar();
  renderEditor();
}

function createEntry() {
  const now = new Date().toISOString();
  const entry = {
    id: uid(),
    title: '',
    username: '',
    password: '',
    url: '',
    category: '登录',
    notes: '',
    favorite: false,
    createdAt: now,
    updatedAt: now
  };
  state.entries.unshift(entry);
  if (state.activeActivity !== 'vault') setActivity('vault');
  if (!state.tabs.includes(entry.id)) state.tabs.push(entry.id);
  state.activeTab = entry.id;
  renderTabs();
  renderSidebar();
  renderEditor();
  scheduleSave();
  const titleInput = $('#f-title');
  if (titleInput) {
    titleInput.focus();
    titleInput.select();
  }
}

async function deleteActiveEntry() {
  const entry = state.activeTab ? getEntry(state.activeTab) : null;
  if (!entry) return;
  const confirmed = await confirmDialog({
    title: '删除条目',
    text: `确定要删除“${entry.title || '未命名条目'}”吗？此操作无法撤销。`,
    okLabel: '删除',
    danger: true
  });
  if (!confirmed) return;
  const index = state.tabs.indexOf(entry.id);
  state.entries = state.entries.filter((e) => e.id !== entry.id);
  state.tabs = state.tabs.filter((id) => id !== entry.id);
  if (state.activeTab === entry.id) {
    state.activeTab = state.tabs[Math.min(index, state.tabs.length - 1)] ?? null;
  }
  renderTabs();
  renderSidebar();
  renderEditor();
  scheduleSave();
  toast('条目已删除');
}

/* ---------- 保存 ---------- */

function scheduleSave() {
  state.dirty = true;
  state.editVersion += 1;
  if (state.saveTimer) clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(() => {
    state.saveTimer = null;
    saveNow();
  }, 300);
  updateSaveIndicators();
}

async function saveNow() {
  if (!state.unlocked) return;
  if (state.saveTimer) {
    clearTimeout(state.saveTimer);
    state.saveTimer = null;
  }
  const version = state.editVersion;
  const res = await bridge.save(state.entries);
  if (res && res.ok && version === state.editVersion) {
    state.dirty = false;
    state.savedAt = res.data.updatedAt;
  }
  updateSaveIndicators();
  if (!res || !res.ok) toast('保存失败，请重试');
}

function updateSaveIndicators() {
  const text = $('#save-state-text');
  const box = $('#save-state');
  if (text) text.textContent = state.dirty ? '保存中…' : '已保存';
  if (box) box.classList.toggle('pending', state.dirty);
  if (state.unlocked) {
    renderTabs();
    $('#sb-count').textContent = `共 ${state.entries.length} 条`;
  }
}

/* ---------- 密码生成器 ---------- */

function generatorOptions() {
  const g = state.generator;
  return { length: g.length, upper: g.upper, lower: g.lower, digit: g.digit, symbol: g.symbol };
}

function regenerate() {
  state.generator.value = generatePassword(generatorOptions());
  renderGenerator();
}

function renderGenerator() {
  const value = state.generator.value;
  $('#gen-output').textContent = value;
  const { score, label } = scorePassword(value);
  const badge = $('#gen-strength');
  badge.className = `gen-strength ${score ? `s${score}` : ''}`.trim();
  badge.textContent = label ? `强度：${label}` : '';
}

function syncGeneratorControls() {
  const g = state.generator;
  $('#gen-length').value = String(g.length);
  $('#gen-length-val').textContent = String(g.length);
  $('#gen-upper').checked = g.upper;
  $('#gen-lower').checked = g.lower;
  $('#gen-digit').checked = g.digit;
  $('#gen-symbol').checked = g.symbol;
}

function initGenerator() {
  syncGeneratorControls();
  $('#gen-length').addEventListener('input', () => {
    state.generator.length = Number($('#gen-length').value);
    $('#gen-length-val').textContent = String(state.generator.length);
    regenerate();
  });
  const bindCheck = (id, key) => {
    $(id).addEventListener('change', () => {
      const g = state.generator;
      g[key] = $(id).checked;
      if (!g.upper && !g.lower && !g.digit && !g.symbol) {
        g[key] = true;
        $(id).checked = true;
        toast('至少需要选择一种字符类型');
      }
      regenerate();
    });
  };
  bindCheck('#gen-upper', 'upper');
  bindCheck('#gen-lower', 'lower');
  bindCheck('#gen-digit', 'digit');
  bindCheck('#gen-symbol', 'symbol');
  $('#gen-generate').addEventListener('click', regenerate);
  $('#gen-regenerate').addEventListener('click', regenerate);
  $('#gen-copy').addEventListener('click', () => copyText(state.generator.value, '密码'));
}

/* ---------- 修改主密码弹窗 ---------- */

function openPasswordModal() {
  $('#cp-old').value = '';
  $('#cp-new').value = '';
  $('#cp-confirm').value = '';
  $('#cp-error').textContent = '';
  renderStrength('', $('#cp-strength'), $('#cp-strength-fill'), $('#cp-strength-text'));
  $('#modal-password').classList.remove('hidden');
  $('#cp-old').focus();
}

function closePasswordModal() {
  const modal = $('#modal-password');
  if (!modal || modal.classList.contains('hidden')) return;
  modal.classList.add('hidden');
  $('#cp-old').value = '';
  $('#cp-new').value = '';
  $('#cp-confirm').value = '';
  $('#cp-error').textContent = '';
}

async function handleChangePassword(event) {
  event.preventDefault();
  const oldPassword = $('#cp-old').value;
  const newPassword = $('#cp-new').value;
  const confirmPassword = $('#cp-confirm').value;
  const errorEl = $('#cp-error');
  errorEl.textContent = '';

  if (!oldPassword) {
    errorEl.textContent = '请输入当前主密码';
    return;
  }
  if (newPassword.length < 8) {
    errorEl.textContent = '新主密码至少需要 8 位';
    return;
  }
  if (newPassword !== confirmPassword) {
    errorEl.textContent = '两次输入的新主密码不一致';
    return;
  }
  if (newPassword === oldPassword) {
    errorEl.textContent = '新主密码不能与当前主密码相同';
    return;
  }
  const res = await bridge.changePassword(oldPassword, newPassword);
  if (!res.ok) {
    errorEl.textContent = res.error === 'WRONG_PASSWORD' ? '当前主密码不正确' : '修改失败，请重试';
    return;
  }
  closePasswordModal();
  toast('主密码已修改');
}

/* ---------- 事件绑定与启动 ---------- */

function bindEvents() {
  $('#gate-form').addEventListener('submit', handleGateSubmit);
  $('#gate-password').addEventListener('input', () => {
    $('#gate-error').textContent = '';
    if (gateMode === 'setup') {
      renderStrength($('#gate-password').value, $('#gate-strength'), $('#gate-strength-fill'), $('#gate-strength-text'));
    }
  });
  $('#gate-toggle').addEventListener('click', () => {
    const input = $('#gate-password');
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    $('#gate-toggle').replaceChildren(icon(show ? 'eye-off' : 'eye'));
    input.focus();
  });

  document.querySelectorAll('.activity-btn[data-activity]').forEach((btn) => {
    btn.addEventListener('click', () => setActivity(btn.dataset.activity));
  });
  $('#activity-lock').addEventListener('click', () => lockApp('manual'));
  $('#btn-lock').addEventListener('click', () => lockApp('manual'));
  $('#btn-change-password').addEventListener('click', openPasswordModal);
  $('#btn-new-entry').addEventListener('click', createEntry);

  $('#search-input').addEventListener('input', () => {
    state.filter = $('#search-input').value;
    renderSidebar();
  });

  $('#change-password-form').addEventListener('submit', handleChangePassword);
  $('#cp-new').addEventListener('input', () => {
    renderStrength($('#cp-new').value, $('#cp-strength'), $('#cp-strength-fill'), $('#cp-strength-text'));
    $('#cp-error').textContent = '';
  });
  document.querySelectorAll('[data-close="modal-password"]').forEach((btn) => {
    btn.addEventListener('click', closePasswordModal);
  });
  $('#modal-password').addEventListener('mousedown', (event) => {
    if (event.target === $('#modal-password')) closePasswordModal();
  });

  $('#confirm-ok').addEventListener('click', () => closeConfirm(true));
  $('#confirm-cancel').addEventListener('click', () => closeConfirm(false));
  $('#modal-confirm').addEventListener('mousedown', (event) => {
    if (event.target === $('#modal-confirm')) closeConfirm(false);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (!$('#modal-confirm').classList.contains('hidden')) {
        closeConfirm(false);
        return;
      }
      if (!$('#modal-password').classList.contains('hidden')) {
        closePasswordModal();
        return;
      }
      return;
    }
    if (!state.unlocked) return;
    const mod = event.metaKey || event.ctrlKey;
    if (!mod || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === 'l') {
      event.preventDefault();
      lockApp('manual');
    } else if (key === 'n') {
      event.preventDefault();
      createEntry();
    } else if (key === 's') {
      event.preventDefault();
      saveNow().then(() => {
        if (!state.dirty) toast('已保存');
      });
    } else if (key === 'f') {
      event.preventDefault();
      if (state.activeActivity === 'generator') setActivity('vault');
      $('#search-input').focus();
      $('#search-input').select();
    } else if (key === '1') {
      event.preventDefault();
      setActivity('vault');
    } else if (key === '2') {
      event.preventDefault();
      setActivity('favorites');
    } else if (key === '3') {
      event.preventDefault();
      setActivity('generator');
    }
  });

  const markActivity = () => {
    if (state.unlocked) state.lastActivity = Date.now();
  };
  for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
    window.addEventListener(type, markActivity, { capture: true, passive: true });
  }

  window.addEventListener('blur', () => {
    if (state.unlocked && state.dirty) saveNow();
  });

  bridge.onLocked(() => {
    if (!state.unlocked) return;
    if (state.saveTimer) {
      clearTimeout(state.saveTimer);
      state.saveTimer = null;
    }
    resetToGate('system');
  });
}

async function init() {
  document.body.classList.add(`platform-${bridge.platform}`);
  const info = await bridge.appInfo();
  if (info.ok) {
    appInfo = info.data;
    $('#sb-version').textContent = `v${appInfo.version}`;
  }
  syncGeneratorControls();
  initGenerator();
  bindEvents();
  const status = await bridge.status();
  if (status.ok && status.data.exists) showUnlockMode('default');
  else showSetupMode();
  setInterval(tick, 1000);
}

init();
