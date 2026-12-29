/* ============ 我的记事本 · 前端逻辑 ============ */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const SECTIONS = [
  { id: 'project', label: '项目经历', icon: '▣' },
  { id: 'intern', label: '实习 / 工作', icon: '▤' },
  { id: 'award', label: '竞赛获奖', icon: '★' },
  { id: 'skill', label: '技能 / 证书', icon: '◆' },
  { id: 'campus', label: '校园活动', icon: '✿' },
  { id: 'other', label: '其他记录', icon: '✎' },
];
const SEC_NAMES = Object.fromEntries(SECTIONS.map((s) => [s.id, s.label]));
const SEC_ICONS = Object.fromEntries(SECTIONS.map((s) => [s.id, s.icon]));

// 左侧导航：大学记录（可展开子分类）、密钥、网址
const ENTRY_SECTION_IDS = SECTIONS.map((s) => s.id);
const isEntrySection = (id) => ENTRY_SECTION_IDS.includes(id);
const isSecretSection = (id) => id === 'keys' || id === 'urls';
const SECTION_KIND = { keys: 'key', urls: 'url' };
const SECRET_VIEW_NAMES = { keys: '密钥', urls: '网址' };

const S = {
  entries: [],
  secrets: [],
  section: 'university',
  tag: null,
  q: '',
  sort: 'updated',
  navExpanded: false,
  lifeCategories: [],
  lifeExpanded: false,
  lifeCat: null,
  selectedType: null, // 'entry' | 'secret'
  selectedId: null,
  draft: null,
  saveTimer: null,
  listTimer: null,
  saving: false,
  pendingSave: false,
  saveState: 'saved',
  lastSavedAt: null,
};

/* ------------------------------- 基础工具 ------------------------------- */

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const clone = (o) => JSON.parse(JSON.stringify(o));

function fmtMonth(m) {
  if (!m) return '';
  return String(m).replace('-', '.');
}

function periodText(e) {
  if (!e.startDate && !e.endDate) return '时间未填';
  return `${fmtMonth(e.startDate) || '—'} – ${fmtMonth(e.endDate) || '至今'}`;
}

function relTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 60) return '刚刚';
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`;
  if (diff < 86400 * 30) return `${Math.floor(diff / 86400)} 天前`;
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

let toastTimer = null;
function toast(msg, ms = 2200) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  requestAnimationFrame(() => el.classList.add('show'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => (el.hidden = true), 220);
  }, ms);
}

/* --------------------------- 会话 / 密码状态 --------------------------- */

const AUTH = {
  token: (() => {
    try {
      return sessionStorage.getItem('nb-token') || '';
    } catch {
      return '';
    }
  })(),
  setToken(t) {
    AUTH.token = t || '';
    try {
      if (t) sessionStorage.setItem('nb-token', t);
      else sessionStorage.removeItem('nb-token');
    } catch {}
  },
};

// 不走鉴权封装的原始请求（登录/设置密码等）
async function authCall(path, { method = 'GET', body } = {}) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (AUTH.token) headers['x-auth-token'] = AUTH.token;
  const res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text.slice(0, 200) };
  }
  if (!res.ok) {
    const err = new Error(data.error || `请求失败（${res.status}）`);
    err.status = res.status;
    throw err;
  }
  return data;
}

async function api(path, { method = 'GET', body } = {}) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (AUTH.token) headers['x-auth-token'] = AUTH.token;
  const res = await fetch(path, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text.slice(0, 200) };
  }
  if (!res.ok) {
    if (res.status === 401) {
      AUTH.setToken('');
      showAuth('login', data.error || '会话已失效，请重新输入密码');
      const err = new Error(data.error || '需要先输入密码');
      err.needAuth = true;
      throw err;
    }
    throw new Error(data.error || `请求失败（${res.status}）`);
  }
  return data;
}

async function copyText(text, label = '已复制') {
  if (!text) return toast('这里是空的，没有可复制的内容');
  try {
    await navigator.clipboard.writeText(text);
    toast(label);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      toast(label);
    } catch {
      toast('复制失败，请手动选中复制');
    }
    ta.remove();
  }
}

function isUrlLike(v) {
  const s = String(v || '').trim();
  if (!s) return false;
  if (/^(mailto|tel):/i.test(s)) return false;
  return (
    /^(https?|ftp):\/\/\S+$/i.test(s) ||
    /^www\.\S+$/i.test(s) ||
    /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(s)
  );
}

function openUrl(url) {
  let u = String(url || '').trim();
  if (!u) return toast('没有填写网址');
  if (/^(mailto|tel):/i.test(u)) {
    window.location.href = u;
    return;
  }
  if (!isUrlLike(u)) return toast('这一条不是网址，可以点「复制值」');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) u = 'https://' + u.replace(/^\/+/, '');
  window.open(u, '_blank', 'noopener,noreferrer');
}

function autoGrow(el) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = Math.max(el.scrollHeight + 2, 38) + 'px';
}

/* ------------------------------- 数据加载 ------------------------------- */

async function load() {
  const data = await api('/api/state');
  S.entries = data.entries || [];
  S.secrets = data.secrets || [];
  S.lifeCategories = Array.isArray(data.lifeCategories) ? data.lifeCategories : [];
}

/* -------------------------------- 过滤 -------------------------------- */

function allTags() {
  const map = new Map();
  for (const e of S.entries) {
    if (e.deletedAt) continue;
    for (const t of e.tags || []) map.set(t, (map.get(t) || 0) + 1);
  }
  return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh'));
}

function visibleEntries() {
  const q = S.q.trim().toLowerCase();
  let list = S.entries.filter((e) => !e.deletedAt);
  if (q) {
    // 有搜索词：全库搜索（生活记录栏里则只在生活记录中搜）
    list = list.filter((e) =>
      [e.title, e.role, e.content, e.resumeLine, (e.tags || []).join(' '), periodText(e)]
        .join('\n')
        .toLowerCase()
        .includes(q)
    );
    if (S.section === 'life') list = list.filter((e) => e.section === 'life');
  } else if (S.section === 'life') {
    list = list.filter((e) => {
      if (e.section !== 'life') return false;
      if (!S.lifeCat) return true;
      if (S.lifeCat === '__none') return !e.categoryId;
      return e.categoryId === S.lifeCat;
    });
  } else if (S.tag) {
    // 标签是全局的：点了标签就不限分区
    list = list.filter((e) => (e.tags || []).includes(S.tag));
  } else if (isEntrySection(S.section)) {
    list = list.filter((e) => e.section === S.section);
  } else if (S.section === 'university') {
    list = list.filter((e) => e.section !== 'life');
  }
  if (S.sort === 'time') {
    list.sort((a, b) => (b.startDate || '').localeCompare(a.startDate || '') || (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  } else if (S.sort === 'title') {
    list.sort((a, b) => (a.title || '').localeCompare(b.title || '', 'zh'));
  } else {
    list.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  }
  return list;
}

function visibleSecrets() {
  const q = S.q.trim().toLowerCase();
  const kind = SECTION_KIND[S.section] || 'key';
  let list = S.secrets.filter((s) => (s.kind === 'url' ? 'url' : 'key') === kind && !s.deletedAt);
  if (q) {
    list = list.filter((s) => [s.name, s.value, s.note].join('\n').toLowerCase().includes(q));
  }
  return list.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'zh'));
}

/* -------------------------------- 渲染 -------------------------------- */

function renderNav() {
  const nav = $('#nav-sections');
  const liveEntries = S.entries.filter((e) => !e.deletedAt);
  const liveSecrets = S.secrets.filter((s) => !s.deletedAt);
  const studyEntries = liveEntries.filter((e) => e.section !== 'life');
  const lifeEntries = liveEntries.filter((e) => e.section === 'life');
  const countOf = (id) => studyEntries.filter((e) => e.section === id).length;
  const countCat = (id) =>
    lifeEntries.filter((e) => (id === '__none' ? !e.categoryId : e.categoryId === id)).length;
  const keyCount = liveSecrets.filter((s) => s.kind !== 'url').length;
  const urlCount = liveSecrets.filter((s) => s.kind === 'url').length;
  const trashCount = S.entries.length - liveEntries.length + (S.secrets.length - liveSecrets.length);
  const expanded = !!S.navExpanded;

  const row = (id, label, icon, count, extraClass = '') =>
    `<li class="nav-item ${extraClass} ${S.section === id ? 'active' : ''}" data-section="${id}" title="${esc(label)}">
      <span class="nav-icon">${icon}</span>
      <span class="nav-label">${esc(label)}</span>
      <span class="nav-count">${count || ''}</span>
    </li>`;

  const toggleRow = (id, isOpen, openText, closeText) =>
    `<li class="nav-toggle" id="${id}" role="button" tabindex="0" title="${isOpen ? closeText : openText}"
         aria-expanded="${isOpen}">
       <span class="chev">${isOpen ? '︽' : '︾'}</span>
       <span class="toggle-text">${isOpen ? closeText : openText}</span>
     </li>`;

  const parts = [
    row('university', '大学记录', '✦', studyEntries.length),
    toggleRow('nav-toggle', expanded, `展开 ${SECTIONS.length} 个分类`, '收起分类'),
  ];
  if (expanded) parts.push(...SECTIONS.map((s) => row(s.id, s.label, s.icon, countOf(s.id), 'sub')));

  // 生活记录：分类由用户自建，同样可折叠
  const lifeActive = S.section === 'life' && !S.lifeCat;
  parts.push(`<li class="nav-item ${lifeActive ? 'active' : ''}" data-section="life" title="生活记录">
      <span class="nav-icon">📔</span>
      <span class="nav-label">生活记录</span>
      <span class="nav-count">${lifeEntries.length || ''}</span>
    </li>`);
  parts.push(toggleRow('life-toggle', S.lifeExpanded, S.lifeCategories.length ? '展开分类' : '展开 / 新建分类', '收起分类'));
  if (S.lifeExpanded) {
    parts.push(
      ...S.lifeCategories.map(
        (c) => `<li class="nav-item sub ${S.section === 'life' && S.lifeCat === c.id ? 'active' : ''}"
                    data-cat="${c.id}" title="${esc(c.name)}">
          <span class="nav-icon">📁</span>
          <span class="nav-label">${esc(c.name)}</span>
          <span class="nav-count">${countCat(c.id) || ''}</span>
        </li>`
      )
    );
    const noneCount = countCat('__none');
    if (noneCount) {
      parts.push(`<li class="nav-item sub ${S.section === 'life' && S.lifeCat === '__none' ? 'active' : ''}"
                      data-cat="__none" title="未分类">
        <span class="nav-icon">📄</span>
        <span class="nav-label">未分类</span>
        <span class="nav-count">${noneCount}</span>
      </li>`);
    }
    parts.push(`<li class="nav-toggle" id="life-manage" role="button" tabindex="0" title="管理分类">
      <span class="chev">＋</span><span class="toggle-text">管理分类</span>
    </li>`);
  }

  parts.push(row('keys', '密钥', '🔑', keyCount), row('urls', '网址', '🔗', urlCount), row('trash', '最近删除', '🗑', trashCount));
  nav.innerHTML = parts.join('');

  $$('.nav-item', nav).forEach((el) =>
    el.addEventListener('click', () => {
      if (el.dataset.cat) selectLifeCat(el.dataset.cat);
      else if (el.dataset.section === 'life') selectLifeCat(null);
      else setSection(el.dataset.section);
    })
  );
  const tg = $('#nav-toggle');
  if (tg) {
    tg.addEventListener('click', toggleNavGroup);
    tg.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        toggleNavGroup();
      }
    });
  }
  const lifeTg = $('#life-toggle');
  if (lifeTg) lifeTg.addEventListener('click', toggleLifeGroup);
  const manage = $('#life-manage');
  if (manage) manage.addEventListener('click', openCatDialog);
}

function toggleLifeGroup() {
  S.lifeExpanded = !S.lifeExpanded;
  try {
    localStorage.setItem('life-expanded', S.lifeExpanded ? '1' : '0');
  } catch {}
  if (!S.lifeExpanded && S.section === 'life' && S.lifeCat) {
    S.lifeCat = null;
    renderList();
  }
  renderNav();
}

function selectLifeCat(cat) {
  S.section = 'life';
  S.lifeCat = cat;
  S.tag = null;
  renderNav();
  renderTags();
  renderList();
}

function toggleNavGroup() {
  S.navExpanded = !S.navExpanded;
  try {
    localStorage.setItem('nav-expanded', S.navExpanded ? '1' : '0');
  } catch {}
  // 收起时如果正停在某个子分类上，就回到「大学记录」总览，避免选中项看不见
  if (!S.navExpanded && isEntrySection(S.section)) {
    S.section = 'university';
    S.tag = null;
    renderNav();
    renderTags();
    renderList();
    return;
  }
  renderNav();
}

function renderTags() {
  const cloud = $('#tag-cloud');
  const tags = allTags();
  if (!tags.length) {
    cloud.innerHTML = '<span style="font-size:12px;color:var(--faint);padding:0 6px">还没有标签，在记录里回车添加</span>';
    return;
  }
  cloud.innerHTML = tags
    .slice(0, 40)
    .map(
      ([t, n]) =>
        `<button class="tag-chip ${S.tag === t ? 'active' : ''}" data-tag="${esc(t)}">${esc(t)}<span class="n">${n}</span></button>`
    )
    .join('');
  $$('.tag-chip', cloud).forEach((el) =>
    el.addEventListener('click', () => {
      const t = el.dataset.tag;
      S.tag = S.tag === t ? null : t;
      if (S.tag) {
        S.section = 'university';
        const box = $('#search');
        if (box.value) {
          box.value = '';
          S.q = '';
        }
      }
      renderTags();
      renderNav();
      renderList();
    })
  );
}

function cardHTML(e) {
  const thumbs = (e.photos || []).slice(0, 3);
  const thumbHTML = thumbs.length
    ? `<div class="thumb-strip">${thumbs
        .map((p) => `<img src="/photos/${esc(p.file)}" alt="" loading="lazy">`)
        .join('')}${(e.photos || []).length > 3 ? `<span class="thumb-more">+${e.photos.length - 3}</span>` : ''}</div>`
    : '';
  const tags = (e.tags || []).slice(0, 3).map((t) => `<span class="mini-tag">${esc(t)}</span>`).join('');
  const snippet = (e.resumeLine || e.content || '').replace(/\s+/g, ' ').trim().slice(0, 90);
  return `<div class="card ${S.selectedType === 'entry' && S.selectedId === e.id ? 'active' : ''}" data-id="${e.id}">
    <div class="card-top">
      <span class="card-sec">${SEC_ICONS[e.section] || '·'} ${esc(SEC_NAMES[e.section] || '未分类')}</span>
      <button class="card-star ${e.starred ? 'on' : ''}" data-star="${e.id}" title="标记为重点">★</button>
      <span class="card-time">${esc(periodText(e))}</span>
    </div>
    <div class="card-title">${esc(e.title || '（未命名记录）')}</div>
    ${e.role ? `<div class="card-sub">${esc(e.role)}</div>` : ''}
    ${snippet ? `<div class="card-snippet">${esc(snippet)}</div>` : ''}
    <div class="card-foot">${tags}${thumbHTML}</div>
  </div>`;
}

function secretRowHTML(s) {
  // 密钥和网址一律只显示名字，具体内容（含网址地址）都遮住
  const preview = s.value ? '•'.repeat(14) : '（空）';
  const nameHTML = s.name
    ? esc(s.name)
    : `<span class="unnamed">（未命名，点开补个名字）</span>`;
  return `<div class="secret-row ${S.selectedType === 'secret' && S.selectedId === s.id ? 'active' : ''}" data-id="${s.id}">
    <div class="secret-main">
      <div class="secret-name">${nameHTML}</div>
      <div class="secret-val">${esc(preview)}</div>
    </div>
    <div class="secret-acts">
      <button class="mini-btn" data-copy="${s.id}">复制</button>
      ${s.kind === 'url' || /^https?:\/\//i.test(s.value || '') ? `<button class="mini-btn" data-open="${s.id}">打开</button>` : ''}
    </div>
  </div>`;
}

function lifeCardHTML(e) {
  const cat = S.lifeCategories.find((c) => c.id === e.categoryId);
  const thumbs = (e.photos || []).slice(0, 3);
  const thumbHTML = thumbs.length
    ? `<div class="thumb-strip">${thumbs
        .map((p) => `<img src="/photos/${esc(p.file)}" alt="" loading="lazy">`)
        .join('')}${(e.photos || []).length > 3 ? `<span class="thumb-more">+${e.photos.length - 3}</span>` : ''}</div>`
    : '';
  const tags = (e.tags || []).slice(0, 3).map((t) => `<span class="mini-tag">${esc(t)}</span>`).join('');
  const snippet = (e.content || '').replace(/\s+/g, ' ').trim().slice(0, 90);
  return `<div class="card ${S.selectedType === 'entry' && S.selectedId === e.id ? 'active' : ''}" data-id="${e.id}">
    <div class="card-top">
      <span class="card-sec">📁 ${esc(cat ? cat.name : '未分类')}</span>
      <span class="card-time">${esc(e.startDate || '')}</span>
    </div>
    <div class="card-title">${esc(e.title || '（未命名）')}</div>
    ${snippet ? `<div class="card-snippet">${esc(snippet)}</div>` : ''}
    <div class="card-foot">${tags}${thumbHTML}</div>
  </div>`;
}

function trashItems() {
  const list = [];
  for (const e of S.entries) if (e.deletedAt) list.push({ type: 'entry', item: e });
  for (const s of S.secrets) if (s.deletedAt) list.push({ type: 'secret', item: s });
  return list.sort((a, b) => (b.item.deletedAt || '').localeCompare(a.item.deletedAt || ''));
}

function trashRowHTML(t) {
  const it = t.item;
  const label = t.type === 'entry' ? it.title || '（未命名记录）' : it.name || '（未命名）';
  const kind = t.type === 'entry' ? SEC_NAMES[it.section] || '记录' : it.kind === 'url' ? '网址' : '密钥';
  const when = new Date(it.deletedAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  return `<div class="trash-row" data-type="${t.type}" data-id="${it.id}">
    <div class="trash-main">
      <div class="trash-name">${esc(label)}</div>
      <div class="trash-meta">${kind} · 删除于 ${when}</div>
    </div>
    <div class="trash-acts">
      <button class="mini-btn" data-restore="${t.type}:${it.id}">恢复</button>
      <button class="mini-btn danger" data-purge="${t.type}:${it.id}">彻底删除</button>
    </div>
  </div>`;
}

function renderList() {
  const listEl = $('#list');
  const isTrash = S.section === 'trash';
  const isSecret = isSecretSection(S.section);
  const items = isTrash ? trashItems() : isSecret ? visibleSecrets() : visibleEntries();
  const scrollTop = listEl.scrollTop;
  const lifeCatName = S.lifeCat ? (S.lifeCategories.find((c) => c.id === S.lifeCat) || {}).name || (S.lifeCat === '__none' ? '未分类' : '分类') : '';
  const viewName = isTrash
    ? '最近删除'
    : isSecret
    ? SECRET_VIEW_NAMES[S.section]
    : S.section === 'life'
    ? lifeCatName || '生活记录'
    : S.section === 'university'
    ? '大学记录'
    : SEC_NAMES[S.section] || '记录';

  $('#list-name').textContent = S.q.trim() ? `搜索「${S.q.trim()}」` : S.tag ? `#${S.tag}` : viewName;
  $('#list-count').textContent = items.length;
  $('#btn-new').textContent = isSecret ? `＋ 新建${viewName}` : '＋ 新建';
  $('#btn-new').hidden = isTrash;

  if (isTrash) {
    if (!items.length) {
      listEl.innerHTML = `<div class="list-empty"><span class="big">🗑</span>回收站是空的<br><span style="font-size:12px;opacity:.8">删除的记录会在这里保留 30 天，之后自动彻底删除</span></div>`;
    } else {
      listEl.innerHTML = items.map(trashRowHTML).join('');
      $$('[data-restore]', listEl).forEach((b) =>
        b.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const [type, id] = b.dataset.restore.split(':');
          restoreItem(type, id);
        })
      );
      $$('[data-purge]', listEl).forEach((b) =>
        b.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const [type, id] = b.dataset.purge.split(':');
          purgeItem(type, id);
        })
      );
    }
    listEl.scrollTop = scrollTop;
    return;
  }

  if (!items.length) {
    listEl.innerHTML = isSecret
      ? `<div class="list-empty"><span class="big">${S.section === 'urls' ? '🔗' : '🔑'}</span>还没有${viewName}<br>点右上角「＋ 新建」，先起个名字再保存<br><span style="font-size:12px;opacity:.8">${S.section === 'urls' ? '常用网站放这里，点一下就打开' : 'API key / Token 放这里，一键复制'}</span></div>`
      : S.q
      ? `<div class="list-empty"><span class="big">⌕</span>没有匹配「${esc(S.q)}」的记录</div>`
      : `<div class="list-empty"><span class="big">✎</span>这一栏还是空的<br>点右上角「＋ 新建」写下第一件事<br><span style="font-size:12px;opacity:.8">项目、实习、比赛、证书都值得记</span></div>`;
  } else {
    listEl.innerHTML = items.map(isSecret ? secretRowHTML : (e) => (e.section === 'life' ? lifeCardHTML(e) : cardHTML(e))).join('');
    if (isSecret) {
      $$('.secret-row', listEl).forEach((el) => {
        el.addEventListener('click', (ev) => {
          if (ev.target.closest('[data-copy]') || ev.target.closest('[data-open]')) return;
          selectSecret(el.dataset.id);
        });
      });
      $$('[data-copy]', listEl).forEach((el) =>
        el.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const s = S.secrets.find((x) => x.id === el.dataset.copy);
          if (s) copyText(s.value, `已复制「${s.name || '密钥'}」`);
        })
      );
      $$('[data-open]', listEl).forEach((el) =>
        el.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const s = S.secrets.find((x) => x.id === el.dataset.open);
          if (s) openUrl(s.value);
        })
      );
    } else {
      $$('.card', listEl).forEach((el) => {
        el.addEventListener('click', (ev) => {
          if (ev.target.closest('[data-star]')) return;
          selectEntry(el.dataset.id);
        });
      });
      $$('[data-star]', listEl).forEach((el) =>
        el.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          const e = S.entries.find((x) => x.id === el.dataset.star);
          if (!e) return;
          e.starred = !e.starred;
          e.updatedAt = new Date().toISOString();
          try {
            await api('/api/entries/' + e.id, { method: 'PUT', body: e });
            renderList();
            toast(e.starred ? '已标为重点' : '已取消重点');
          } catch (err) {
            toast('操作失败：' + err.message);
          }
        })
      );
    }
  }
  listEl.scrollTop = scrollTop;
}

/* ------------------------------ 编辑器渲染 ------------------------------ */

function emptyHTML() {
  return `<div class="editor-empty">
    <div class="glyph">✦</div>
    <h3>从这里开始记录</h3>
    <p>左边选一栏，中间点一条，右边就是它的详细内容。<br>照片可以直接 Ctrl+V 粘贴截图。</p>
    <button class="btn primary" id="empty-new" style="margin-top:4px">＋ 新建第一条记录</button>
    <div class="kbd-hint">
      <span><kbd>Ctrl</kbd>+<kbd>N</kbd> 新建</span>
      <span><kbd>Ctrl</kbd>+<kbd>K</kbd> 搜索</span>
      <span><kbd>Ctrl</kbd>+<kbd>S</kbd> 保存</span>
    </div>
  </div>`;
}

function entryEditorHTML(e) {
  return `<div class="editor-head">
    <span class="editor-sec">${SEC_ICONS[e.section] || '·'} ${esc(SEC_NAMES[e.section] || '未分类')}</span>
    <button class="card-star ${e.starred ? 'on' : ''}" id="f-star" title="标记为重点（简历里优先用）" style="font-size:15px">★</button>
    <span class="save-state" id="save-state"><span class="dot"></span>已保存</span>
    <button class="mini-btn editor-back" id="btn-back">‹ 列表</button>
  </div>

  <input class="title-input" id="f-title" placeholder="这件事叫什么？（如：全国大学生电子设计竞赛）" value="${esc(e.title)}">

  <div class="meta-grid">
    <div class="field">
      <label class="field-label">分区</label>
      <select class="txt" id="f-section">
        ${SECTIONS.map((s) => `<option value="${s.id}" ${s.id === e.section ? 'selected' : ''}>${s.icon} ${s.label}</option>`).join('')}
      </select>
    </div>
    <div class="field">
      <label class="field-label">单位 / 角色</label>
      <input class="txt" id="f-role" placeholder="校实验室 · 负责人" value="${esc(e.role)}">
    </div>
    <div class="field span-2">
      <label class="field-label">时间 <span class="hint">只填月份即可</span></label>
      <div class="period-row">
        ${monthInput('f-start', e.startDate)}
        <span class="dash">–</span>
        ${monthInput('f-end', e.endDate)}
        <button class="now-btn ${e.endDate ? '' : 'on'}" id="f-now" title="结束时间留空表示至今">至今</button>
      </div>
    </div>
    <div class="field span-2">
      <label class="field-label">标签 <span class="hint">回车添加，用来快速筛选</span></label>
      <div class="tags-input-wrap" id="tags-wrap">
        <span id="tagpills"></span>
        <input id="f-tags" placeholder="如：Java、国奖、论文、可写进简历">
      </div>
    </div>
  </div>

  <div class="divider" data-label="简历一句话"></div>
  <textarea class="txt" id="f-resume" rows="2" placeholder="面试时怎么用一句话说清这件事的价值？例如：独立完成 3 万行后端代码，支撑 2000 人并发答辩评分。">${esc(e.resumeLine)}</textarea>

  <div class="divider" data-label="详细记录"></div>
  <textarea class="txt" id="f-content" rows="9" placeholder="做了什么、遇到什么问题、怎么解决的、最后结果如何。写给自己看，越具体越好。">${esc(e.content)}</textarea>

  <div class="divider" data-label="照片 / 截图"></div>
  <div id="photo-area"></div>

  <div class="divider" data-label="附件"></div>
  <div id="file-area"></div>

  <div class="editor-actions">
    <button class="btn-soft" id="btn-copy-resume">复制简历一句话</button>
    <button class="btn-soft" id="btn-copy-all">复制全文</button>
    <span class="spacer"></span>
    <button class="btn-danger" id="btn-del">删除这条</button>
  </div>`;
}

function secretEditorHTML(s) {
  const isUrl = s.kind === 'url';
  return `<div class="editor-head">
    <span class="editor-sec">${isUrl ? '🔗 网址' : '🔑 密钥'}</span>
    <span class="save-state" id="save-state"><span class="dot"></span>已保存</span>
  </div>

  <input class="title-input" id="s-name" placeholder="${isUrl ? '名称，如：学信网 / GitHub / 学校教务系统' : '名称，如：DSH API Key / 阿里云 AccessKey'}" value="${esc(s.name)}">

  <div class="meta-grid">
    <div class="field">
      <label class="field-label">类型 <span class="hint">决定它出现在「密钥」还是「网址」里</span></label>
      <select class="txt" id="s-kind">
        <option value="key" ${s.kind === 'key' ? 'selected' : ''}>🔑 密钥 / Token</option>
        <option value="url" ${s.kind === 'url' ? 'selected' : ''}>🔗 网址</option>
      </select>
    </div>
    <div class="field">
      <label class="field-label">更新于</label>
      <input class="txt" value="${esc(new Date(s.updatedAt).toLocaleString('zh-CN'))}" readonly style="color:var(--muted)">
    </div>
  </div>

  <div class="divider" data-label="值"></div>
  <div class="secret-value-box">
    <div class="secret-masked" id="s-masked">
      <span class="dots" id="s-dots">••••••••••••</span>
      <span class="masked-hint">已隐藏</span>
    </div>
    <textarea class="txt mono value-hidden" id="s-value" rows="3" placeholder="${isUrl ? '粘贴网址，如 https://www.chsi.com.cn' : '粘贴密钥，如 sk-xxxxxxxx'}">${esc(s.value)}</textarea>
  </div>
  <div class="copy-row">
    <button class="btn-soft" id="s-copy">复制值</button>
    <button class="btn-soft" id="s-toggle">显示</button>
    <button class="btn-soft" id="s-open">在浏览器打开</button>
  </div>

  <div class="divider" data-label="备注"></div>
  <textarea class="txt" id="s-note" rows="4" placeholder="用在哪、额度多少、什么时候过期、在哪申请的…">${esc(s.note)}</textarea>

  <div class="editor-actions">
    <span class="spacer"></span>
    <button class="btn-danger" id="s-del">删除这条</button>
  </div>`;
}

function noteEditorHTML(e) {
  const opts = [
    `<option value="" ${!e.categoryId ? 'selected' : ''}>未分类</option>`,
    ...S.lifeCategories.map(
      (c) => `<option value="${c.id}" ${e.categoryId === c.id ? 'selected' : ''}>${esc(c.name)}</option>`
    ),
  ].join('');
  return `<div class="editor-head">
    <span class="editor-sec">📔 生活记录</span>
    <span class="save-state" id="save-state"><span class="dot"></span>已保存</span>
    <button class="mini-btn editor-back" id="btn-back">‹ 列表</button>
  </div>

  <input class="title-input" id="f-title" placeholder="记点什么？" value="${esc(e.title)}">

  <div class="meta-grid">
    <div class="field">
      <label class="field-label">分类 <span class="hint">自己可以加</span></label>
      <select class="txt" id="f-cat">${opts}</select>
    </div>
    <div class="field">
      <label class="field-label">日期</label>
      <input type="date" class="txt" id="f-date" value="${esc(e.startDate)}">
    </div>
    <div class="field span-2">
      <label class="field-label">标签 <span class="hint">回车添加</span></label>
      <div class="tags-input-wrap" id="tags-wrap">
        <span id="tagpills"></span>
        <input id="f-tags" placeholder="如：待办、灵感、买什么">
      </div>
    </div>
  </div>

  <div class="divider" data-label="内容"></div>
  <textarea class="txt" id="f-content" rows="10" placeholder="随便写：要办的事、临时的灵感、今天发生的事…">${esc(e.content)}</textarea>

  <div class="divider" data-label="照片 / 截图"></div>
  <div id="photo-area"></div>

  <div class="divider" data-label="附件"></div>
  <div id="file-area"></div>

  <div class="editor-actions">
    <button class="btn-soft" id="btn-copy-all">复制全文</button>
    <span class="spacer"></span>
    <button class="btn-danger" id="btn-del">删除这条</button>
  </div>`;
}

function bindNoteEditor() {
  const d = S.draft;
  const title = $('#f-title');
  const cat = $('#f-cat');
  const date = $('#f-date');
  const content = $('#f-content');

  title.addEventListener('input', () => {
    d.title = title.value;
    queueSave();
    queueListRefresh();
  });
  cat.addEventListener('change', () => {
    d.categoryId = cat.value;
    queueSave();
    renderList();
  });
  date.addEventListener('change', () => {
    d.startDate = date.value;
    queueSave();
    queueListRefresh();
  });
  content.addEventListener('input', () => {
    d.content = content.value;
    autoGrow(content);
    queueSave();
    queueListRefresh();
  });

  setupTagInput(d);

  $('#btn-copy-all').addEventListener('click', () => {
    const catName = (S.lifeCategories.find((c) => c.id === d.categoryId) || {}).name || '未分类';
    const text = [d.title || '（未命名）', `日期：${d.startDate || '未填'}`, `分类：${catName}`,
      d.tags.length ? `标签：${d.tags.join(' / ')}` : '', '', d.content || ''].filter((x) => x !== '').join('\n');
    copyText(text, '这条便签已复制');
  });
  $('#btn-del').addEventListener('click', () => deleteEntry(d.id));
  const back = $('#btn-back');
  if (back) back.addEventListener('click', () => document.body.classList.remove('editing'));
}

/* ---------------------------- 生活记录：分类管理 ---------------------------- */

function catError(msg) {
  const el = $('#cat-error');
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
}

function openCatDialog() {
  renderCatList();
  $('#cat-name').value = '';
  $('#cat-error').hidden = true;
  $('#cat-dialog').hidden = false;
  setTimeout(() => $('#cat-name').focus(), 40);
}

function closeCatDialog() {
  $('#cat-dialog').hidden = true;
}

function renderCatList() {
  const box = $('#cat-list');
  if (!S.lifeCategories.length) {
    box.innerHTML = '<div class="cat-empty">还没有分类，在下面输入一个名字添加。</div>';
    return;
  }
  box.innerHTML = S.lifeCategories
    .map(
      (c) => `<div class="cat-row" data-id="${c.id}">
        <input class="txt" value="${esc(c.name)}" maxlength="30">
        <button class="mini-btn" data-rename="${c.id}">改名</button>
        <button class="mini-btn danger" data-delcat="${c.id}">删除</button>
      </div>`
    )
    .join('');
  $$('[data-rename]', box).forEach((b) =>
    b.addEventListener('click', async () => {
      const row = b.closest('.cat-row');
      const name = row.querySelector('input').value.trim();
      if (!name) return catError('分类名不能为空');
      try {
        const r = await api('/api/life/categories/' + b.dataset.rename, { method: 'PUT', body: { name } });
        S.lifeCategories = r.lifeCategories || S.lifeCategories;
        $('#cat-error').hidden = true;
        renderCatList();
        renderNav();
        renderList();
        toast('分类已改名');
      } catch (e) {
        catError(e.message);
      }
    })
  );
  $$('[data-delcat]', box).forEach((b) =>
    b.addEventListener('click', async () => {
      if (!confirm('删除这个分类？里面的记录不会被删，会变成「未分类」。')) return;
      try {
        const r = await api('/api/life/categories/' + b.dataset.delcat, { method: 'DELETE' });
        S.lifeCategories = r.lifeCategories || S.lifeCategories;
        // 本地记录同步清掉失效的分类
        for (const e of S.entries) if (e.categoryId === b.dataset.delcat) e.categoryId = '';
        if (S.lifeCat === b.dataset.delcat) S.lifeCat = null;
        renderCatList();
        renderNav();
        renderList();
        toast('分类已删除，记录变成未分类');
      } catch (e) {
        catError(e.message);
      }
    })
  );
}

async function addCategory() {
  const name = $('#cat-name').value.trim();
  if (!name) return catError('先输入分类名');
  try {
    const r = await api('/api/life/categories', { method: 'POST', body: { name } });
    S.lifeCategories = r.lifeCategories || S.lifeCategories;
    S.lifeExpanded = true;
    try {
      localStorage.setItem('life-expanded', '1');
    } catch {}
    $('#cat-name').value = '';
    $('#cat-error').hidden = true;
    renderCatList();
    renderNav();
    toast(`已添加分类「${name}」`);
  } catch (e) {
    catError(e.message);
  }
}

// Safari 不支持 <input type="month">，退化成文本框并给出格式提示
const SUPPORTS_MONTH = (() => {
  try {
    const i = document.createElement('input');
    i.type = 'month';
    return i.type === 'month';
  } catch {
    return false;
  }
})();

function monthInput(id, value) {
  return SUPPORTS_MONTH
    ? `<input type="month" class="txt" id="${id}" value="${esc(value)}">`
    : `<input type="text" class="txt" id="${id}" placeholder="2024-03" maxlength="7" value="${esc(value)}">`;
}

// Safari 16 以下没有 AbortSignal.timeout
function timeoutSignal(ms) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(ms);
  const ctrl = new AbortController();
  setTimeout(() => ctrl.abort(), ms);
  return ctrl.signal;
}

function renderEditor() {
  const pane = $('#editor');
  if (S.selectedType === 'entry' && S.draft) {
    if (S.draft.section === 'life') {
      pane.innerHTML = noteEditorHTML(S.draft);
      bindNoteEditor();
      renderPhotos();
      renderFiles();
      autoGrow($('#f-content'));
      setSaveState(S.saveState);
      return;
    }
    pane.innerHTML = entryEditorHTML(S.draft);
    bindEntryEditor();
    renderPhotos();
    renderFiles();
    autoGrow($('#f-resume'));
    autoGrow($('#f-content'));
    setSaveState(S.saveState);
  } else if (S.selectedType === 'secret' && S.draft) {
    pane.innerHTML = secretEditorHTML(S.draft);
    bindSecretEditor();
    autoGrow($('#s-value'));
    autoGrow($('#s-note'));
    setSaveState(S.saveState);
  } else {
    if (S.section === 'trash') {
      pane.innerHTML = `<div class="editor-empty">
        <div class="glyph">🗑</div>
        <h3>最近删除</h3>
        <p>这里放着你删掉的记录，保留 30 天。<br>点左边的「恢复」放回去，或「彻底删除」立刻删掉（含照片和附件）。</p>
      </div>`;
      return;
    }
    pane.innerHTML = emptyHTML();
    const b = $('#empty-new');
    if (b) b.addEventListener('click', () => (isSecretSection(S.section) ? newSecret() : newEntry()));
  }
}

function setSaveState(state) {
  S.saveState = state;
  const el = $('#save-state');
  if (!el) return;
  el.classList.toggle('saving', state === 'saving');
  if (state === 'saving') el.innerHTML = '<span class="dot"></span>保存中…';
  else if (state === 'error') el.innerHTML = '<span class="dot"></span>保存失败，改动还在页面上';
  else el.innerHTML = `<span class="dot"></span>已保存${S.lastSavedAt ? ' · ' + relTime(S.lastSavedAt.toISOString()) : ''}`;
}

/* ------------------------------ 编辑器绑定 ------------------------------ */

function bindEntryEditor() {
  const d = S.draft;
  const title = $('#f-title');
  const role = $('#f-role');
  const start = $('#f-start');
  const end = $('#f-end');
  const resume = $('#f-resume');
  const content = $('#f-content');
  const tagInput = $('#f-tags');

  title.addEventListener('input', () => {
    d.title = title.value;
    queueSave();
    queueListRefresh();
  });
  role.addEventListener('input', () => {
    d.role = role.value;
    queueSave();
    queueListRefresh();
  });
  start.addEventListener('change', () => {
    d.startDate = start.value;
    queueSave();
    queueListRefresh();
  });
  end.addEventListener('change', () => {
    d.endDate = end.value;
    $('#f-now').classList.toggle('on', !end.value);
    queueSave();
    queueListRefresh();
  });
  $('#f-now').addEventListener('click', () => {
    d.endDate = '';
    end.value = '';
    $('#f-now').classList.add('on');
    queueSave();
    queueListRefresh();
  });
  resume.addEventListener('input', () => {
    d.resumeLine = resume.value;
    autoGrow(resume);
    queueSave();
    queueListRefresh();
  });
  content.addEventListener('input', () => {
    d.content = content.value;
    autoGrow(content);
    queueSave();
    queueListRefresh();
  });

  $('#f-section').addEventListener('change', (ev) => {
    d.section = ev.target.value;
    $('.editor-sec').textContent = `${SEC_ICONS[d.section]} ${SEC_NAMES[d.section]}`;
    queueSave();
    // 分区变了就跟着切过去，避免这条在当前栏里"消失"
    if (isEntrySection(S.section) && S.section !== d.section) {
      S.section = d.section;
      renderTags();
    }
    renderNav();
    renderList();
  });

  $('#f-star').addEventListener('click', (ev) => {
    d.starred = !d.starred;
    ev.currentTarget.classList.toggle('on', d.starred);
    queueSave();
    renderList();
  });

  // 标签
  setupTagInput(d);

  $('#btn-copy-resume').addEventListener('click', () => copyText(d.resumeLine, '简历一句话已复制'));
  $('#btn-copy-all').addEventListener('click', () => {
    const text = [
      d.title || '（未命名）',
      `时间：${periodText(d)}`,
      d.role ? `单位 / 角色：${d.role}` : '',
      d.tags.length ? `标签：${d.tags.join(' / ')}` : '',
      d.resumeLine ? `简历一句话：${d.resumeLine}` : '',
      '',
      d.content || '',
    ]
      .filter((x) => x !== '')
      .join('\n');
    copyText(text, '这条记录已复制');
  });
  $('#btn-del').addEventListener('click', () => deleteEntry(d.id));
  const back = $('#btn-back');
  if (back) back.addEventListener('click', () => document.body.classList.remove('editing'));
}

function setupTagInput(d) {
  renderTagPills();
  const tagInput = $('#f-tags');
  if (!tagInput) return;
  const commit = (v) => {
    if (!v || d.tags.includes(v)) return;
    d.tags.push(v);
    renderTagPills();
    queueSave();
    renderTags();
    renderList();
  };
  tagInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' || ev.key === ',' || ev.key === '，') {
      ev.preventDefault();
      commit(tagInput.value.trim().replace(/[,，]/g, ''));
      tagInput.value = '';
    } else if (ev.key === 'Backspace' && !tagInput.value && d.tags.length) {
      d.tags.pop();
      renderTagPills();
      queueSave();
      renderTags();
      renderList();
    }
  });
  tagInput.addEventListener('blur', () => {
    commit(tagInput.value.trim().replace(/[,，]/g, ''));
    tagInput.value = '';
  });
}

function renderTagPills() {
  const wrap = $('#tagpills');
  if (!wrap) return;
  wrap.innerHTML = S.draft.tags
    .map(
      (t, i) =>
        `<span class="tag-pill">${esc(t)}<button data-i="${i}" title="移除">×</button></span>`
    )
    .join('');
  $$('button', wrap).forEach((b) =>
    b.addEventListener('click', () => {
      S.draft.tags.splice(Number(b.dataset.i), 1);
      renderTagPills();
      queueSave();
      renderTags();
      renderList();
    })
  );
}

function bindSecretEditor() {
  const d = S.draft;
  const name = $('#s-name');
  const kind = $('#s-kind');
  const value = $('#s-value');
  const note = $('#s-note');

  name.addEventListener('input', () => {
    d.name = name.value;
    queueSave();
    queueListRefresh();
  });
  kind.addEventListener('change', () => {
    d.kind = kind.value;
    const target = d.kind === 'url' ? 'urls' : 'keys';
    const sec = $('.editor-sec');
    if (sec) sec.textContent = d.kind === 'url' ? '🔗 网址' : '🔑 密钥';
    const val = $('#s-value');
    if (val) {
      val.placeholder = d.kind === 'url' ? '粘贴网址，如 https://www.chsi.com.cn' : '粘贴密钥，如 sk-xxxxxxxx';
    }
    syncOpen();
    queueSave();
    // 类型变了就跟着换到对应那一栏，避免这条突然"消失"
    if (isSecretSection(S.section) && S.section !== target) {
      S.section = target;
      renderNav();
      renderList();
    }
  });
  value.addEventListener('input', () => {
    d.value = value.value;
    autoGrow(value);
    syncOpen();
    queueSave();
    queueListRefresh();
  });
  note.addEventListener('input', () => {
    d.note = note.value;
    autoGrow(note);
    queueSave();
  });

  // ---- 值默认遮住，点「显示」才揭开，30 秒后自动收回 ----
  const masked = $('#s-masked');
  const dots = $('#s-dots');
  const toggle = $('#s-toggle');
  let hideTimer = null;

  function paintMasked() {
    if (!dots) return;
    if (!d.value) {
      dots.innerHTML = '<span class="empty">（还没填）</span>';
    } else {
      dots.textContent = '••••••••••••';
    }
  }

  function hideValue() {
    clearTimeout(hideTimer);
    hideTimer = null;
    if (value) value.classList.add('value-hidden');
    if (masked) masked.hidden = false;
    if (toggle) toggle.textContent = '显示';
    paintMasked();
  }

  function showValue() {
    if (value) {
      value.classList.remove('value-hidden');
      autoGrow(value);
      value.focus();
      const end = value.value.length;
      try {
        value.setSelectionRange(end, end);
      } catch {}
    }
    if (masked) masked.hidden = true;
    if (toggle) toggle.textContent = '隐藏';
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hideValue, 30000);
  }

  hideSecretValue = hideValue;
  paintMasked();

  if (toggle) {
    toggle.addEventListener('click', () => {
      if (value && value.classList.contains('value-hidden')) showValue();
      else hideValue();
    });
  }
  if (value) {
    value.addEventListener('input', () => {
      clearTimeout(hideTimer);
      hideTimer = setTimeout(hideValue, 30000);
    });
  }

  function syncOpen() {
    const b = $('#s-open');
    if (!b) return;
    b.hidden = !(d.kind === 'url' || isUrlLike(d.value));
  }
  syncOpen();

  $('#s-copy').addEventListener('click', () => copyText(d.value, `已复制「${d.name || '值'}」`));
  $('#s-open').addEventListener('click', () => openUrl(d.value));
  $('#s-del').addEventListener('click', () => deleteSecret(d.id));
}

// 切换窗口 / 切到别的记录时，把明文收起来
let hideSecretValue = () => {};

/* ------------------------------ 保存逻辑 ------------------------------ */

function queueSave() {
  setSaveState('saving');
  clearTimeout(S.saveTimer);
  S.saveTimer = setTimeout(() => saveNow(), 600);
}

function queueListRefresh() {
  clearTimeout(S.listTimer);
  S.listTimer = setTimeout(() => {
    renderList();
    renderTags();
    renderNav();
  }, 400);
}

async function saveNow() {
  if (!S.draft || !S.selectedType) return;
  clearTimeout(S.saveTimer);
  S.saveTimer = null;
  if (S.saving) {
    S.pendingSave = true;
    return;
  }
  S.saving = true;
  const type = S.selectedType;
  const id = S.draft.id;
  const payload = clone(S.draft);
  setSaveState('saving');
  try {
    const url = (type === 'entry' ? '/api/entries/' : '/api/secrets/') + id;
    const res = await api(url, { method: 'PUT', body: payload });
    const saved = res.entry || res.secret;
    const arr = type === 'entry' ? S.entries : S.secrets;
    const i = arr.findIndex((x) => x.id === id);
    if (i >= 0) arr[i] = saved;
    S.lastSavedAt = new Date();
    setSaveState('saved');
  } catch (err) {
    setSaveState('error');
    toast('保存失败：' + err.message);
  } finally {
    S.saving = false;
    if (S.pendingSave) {
      S.pendingSave = false;
      setTimeout(() => saveNow(), 30);
    }
  }
}

async function flush() {
  if (S.saveTimer) {
    clearTimeout(S.saveTimer);
    S.saveTimer = null;
    await saveNow();
  }
}

async function cleanupIfEmpty() {
  if (S.selectedType !== 'entry' || !S.draft) return;
  const d = S.draft;
  const hasSomething =
    (d.title || '').trim() ||
    (d.content || '').trim() ||
    (d.resumeLine || '').trim() ||
    (d.role || '').trim() ||
    (d.startDate || '').trim() ||
    (d.endDate || '').trim() ||
    (d.photos || []).length ||
    (d.tags || []).length ||
    d.starred;
  if (hasSomething) return;
  try {
    // 空草稿直接彻底删除，不占回收站
    await api('/api/entries/' + d.id + '?purge=1', { method: 'DELETE' });
  } catch {}
  S.entries = S.entries.filter((e) => e.id !== d.id);
  S.draft = null;
  S.selectedType = null;
  S.selectedId = null;
}

/* ------------------------------ 选中 / 新建 ------------------------------ */

async function selectEntry(id, { openEditor = true } = {}) {
  if (S.selectedType === 'entry' && S.selectedId === id) {
    // 已经选中：窄屏下可能是列表里的同一条，点它应该是"打开编辑区"
    if (openEditor && S.draft) document.body.classList.add('editing');
    return;
  }
  await flush();
  await cleanupIfEmpty();
  const e = S.entries.find((x) => x.id === id);
  if (!e) {
    S.selectedType = null;
    S.selectedId = null;
    S.draft = null;
    renderEditor();
    return;
  }
  S.selectedType = 'entry';
  S.selectedId = id;
  S.draft = clone(e);
  S.saveState = 'saved';
  if (openEditor) document.body.classList.add('editing');
  renderNav();
  renderList();
  renderEditor();
}

async function selectSecret(id, { openEditor = true } = {}) {
  if (S.selectedType === 'secret' && S.selectedId === id) {
    if (openEditor && S.draft) document.body.classList.add('editing');
    return;
  }
  await flush();
  const s = S.secrets.find((x) => x.id === id);
  if (!s) return;
  S.selectedType = 'secret';
  S.selectedId = id;
  S.draft = clone(s);
  S.saveState = 'saved';
  if (openEditor) document.body.classList.add('editing');
  renderList();
  renderEditor();
  if (openEditor) $('#s-name') && $('#s-name').focus();
}

async function newEntry() {
  await flush();
  await cleanupIfEmpty();
  await createEntryViaDialog();
}

/* ------------------- 新建：先问名字（经历 / 便签 / 密钥） ------------------- */

function fillSectionOptions(selected) {
  const sel = $('#nd-section');
  if (!sel) return;
  sel.innerHTML = SECTIONS.map(
    (s) => `<option value="${s.id}" ${s.id === selected ? 'selected' : ''}>${s.icon} ${s.label}</option>`
  ).join('');
}

function fillCatOptions(selected) {
  const sel = $('#nd-cat');
  if (!sel) return;
  sel.innerHTML = [
    `<option value="" ${!selected ? 'selected' : ''}>未分类</option>`,
    ...S.lifeCategories.map(
      (c) => `<option value="${c.id}" ${c.id === selected ? 'selected' : ''}>${esc(c.name)}</option>`
    ),
  ].join('');
}

function createNoteViaDialog() {
  nameDialogMode = 'note';
  fillCatOptions(S.lifeCat && S.lifeCat !== '__none' ? S.lifeCat : '');
  $('#nd-title').textContent = '新建一条生活记录';
  $('#nd-name').placeholder = '写个标题，如：周末要买的东西 / 突然想到的点子';
  $('#nd-name').value = '';
  $('#nd-error').hidden = true;
  $('#nd-section-wrap').hidden = true;
  $('#nd-value-wrap').hidden = true;
  $('#nd-cat-wrap').hidden = false;
  $('#name-dialog').hidden = false;
  setTimeout(() => $('#nd-name').focus(), 40);
}

async function createNote(title, categoryId) {
  const { entry } = await api('/api/entries', {
    method: 'POST',
    body: { section: 'life', categoryId, title, tags: [] },
  });
  S.entries.push(entry);
  S.section = 'life';
  S.lifeCat = categoryId || null;
  S.lifeExpanded = true;
  try {
    localStorage.setItem('life-expanded', '1');
  } catch {}
  S.tag = null;
  S.selectedType = 'entry';
  S.selectedId = entry.id;
  S.draft = clone(entry);
  S.saveState = 'saved';
  renderNav();
  renderTags();
  renderList();
  renderEditor();
  document.body.classList.add('editing');
  setTimeout(() => $('#f-content') && $('#f-content').focus(), 30);
  return entry;
}

async function createEntryViaDialog() {
  if (S.section === 'life') {
    createNoteViaDialog();
    return;
  }
  const section = isEntrySection(S.section) ? S.section : 'project';
  nameDialogMode = 'entry';
  fillSectionOptions(section);
  $('#nd-title').textContent = '新建一条大学记录';
  $('#nd-name').placeholder = '给这件事起个名字，如：全国大学生电子设计竞赛';
  $('#nd-name').value = '';
  $('#nd-error').hidden = true;
  $('#nd-section-wrap').hidden = false;
  $('#nd-cat-wrap').hidden = true;
  $('#nd-value-wrap').hidden = true;
  $('#name-dialog').hidden = false;
  setTimeout(() => $('#nd-name').focus(), 40);
}

async function createEntry(title, section) {
  const { entry } = await api('/api/entries', { method: 'POST', body: { section, title, tags: [] } });
  S.entries.push(entry);
  S.section = section;
  S.navExpanded = true;
  try {
    localStorage.setItem('nav-expanded', '1');
  } catch {}
  S.tag = null;
  S.selectedType = 'entry';
  S.selectedId = entry.id;
  S.draft = clone(entry);
  S.saveState = 'saved';
  renderNav();
  renderTags();
  renderList();
  renderEditor();
  document.body.classList.add('editing');
  setTimeout(() => $('#f-content') && $('#f-content').focus(), 30);
  return entry;
}

/* ---------------------- 新建密钥 / 网址：先命名再保存 ---------------------- */

let nameDialogResolve = null;
let nameDialogKind = 'key';
let nameDialogMode = 'secret';

function openNameDialog(kind) {
  const dlg = $('#name-dialog');
  const isUrl = kind === 'url';
  nameDialogMode = 'secret';
  nameDialogKind = kind;
  $('#nd-title').textContent = isUrl ? '新建网址' : '新建密钥';
  $('#nd-value-label').textContent = isUrl ? '网址' : '值';
  $('#nd-name').placeholder = isUrl ? '如：学信网 / GitHub / 教务系统' : '如：DSH API Key / 阿里云 AccessKey';
  $('#nd-value').placeholder = isUrl ? 'https://…（可以先空着，稍后填）' : 'sk-…（可以先空着，稍后填）';
  $('#nd-name').value = '';
  $('#nd-value').value = '';
  $('#nd-error').hidden = true;
  $('#nd-section-wrap').hidden = true;
  $('#nd-cat-wrap').hidden = true;
  $('#nd-value-wrap').hidden = false;
  dlg.hidden = false;
  setTimeout(() => $('#nd-name').focus(), 40);
}

function closeNameDialog() {
  $('#name-dialog').hidden = true;
  nameDialogResolve = null;
}

function askSecretName(kind) {
  return new Promise((resolve) => {
    openNameDialog(kind);
    nameDialogResolve = resolve;
  });
}

async function submitNameDialog() {
  const kind = nameDialogKind;
  const name = $('#nd-name').value.trim();
  const value = $('#nd-value').value.trim();
  if (!name) {
    $('#nd-error').textContent =
      nameDialogMode === 'secret' ? '请先给它起个名字，之后才好找' : '请先起个名字，之后才好找';
    $('#nd-error').hidden = false;
    const inp = $('#nd-name');
    inp.classList.remove('shake');
    void inp.offsetWidth;
    inp.classList.add('shake');
    inp.focus();
    return;
  }
  const resolve = nameDialogResolve;
  const mode = nameDialogMode;

  if (mode === 'note') {
    const categoryId = $('#nd-cat').value || '';
    closeNameDialog();
    try {
      await createNote(name, categoryId);
      toast(`已新建「${name}」`);
    } catch (err) {
      toast('新建失败：' + err.message);
    }
    if (resolve) resolve(true);
    return;
  }

  if (mode === 'entry') {
    const section = $('#nd-section').value || 'project';
    closeNameDialog();
    try {
      await createEntry(name, section);
      toast(`已新建「${name}」`);
    } catch (err) {
      toast('新建失败：' + err.message);
    }
    if (resolve) resolve(true);
    return;
  }

  closeNameDialog();
  await flush();
  try {
    const { secret } = await api('/api/secrets', { method: 'POST', body: { name, kind, value, note: '' } });
    S.secrets.push(secret);
    S.section = kind === 'url' ? 'urls' : 'keys';
    S.tag = null;
    S.selectedType = 'secret';
    S.selectedId = secret.id;
    S.draft = clone(secret);
    S.saveState = 'saved';
    renderNav();
    renderList();
    renderEditor();
    document.body.classList.add('editing');
    toast(`已保存「${name}」`);
  } catch (err) {
    toast('保存失败：' + err.message);
  }
  if (resolve) resolve(true);
}

async function newSecret() {
  const kind = S.section === 'urls' ? 'url' : 'key';
  await askSecretName(kind);
}

async function deleteEntry(id) {
  const e = S.entries.find((x) => x.id === id);
  if (!e) return;
  if (!confirm(`把「${e.title || '未命名记录'}」移到最近删除？\n30 天内可以在「最近删除」里恢复。`)) return;
  try {
    const r = await api('/api/entries/' + id, { method: 'DELETE' });
    const i = S.entries.findIndex((x) => x.id === id);
    if (i >= 0) S.entries[i] = r.entry || { ...e, deletedAt: new Date().toISOString() };
    S.selectedType = null;
    S.selectedId = null;
    S.draft = null;
    renderNav();
    renderTags();
    renderList();
    renderEditor();
    const next = visibleEntries()[0];
    if (next) selectEntry(next.id, { openEditor: false });
    toast('已移到最近删除，30 天内可恢复');
  } catch (err) {
    toast('删除失败：' + err.message);
  }
}

async function deleteSecret(id) {
  const s = S.secrets.find((x) => x.id === id);
  if (!s) return;
  if (!confirm(`把「${s.name || '未命名'}」移到最近删除？\n30 天内可以恢复。`)) return;
  try {
    const r = await api('/api/secrets/' + id, { method: 'DELETE' });
    const i = S.secrets.findIndex((x) => x.id === id);
    if (i >= 0) S.secrets[i] = r.secret || { ...s, deletedAt: new Date().toISOString() };
    S.selectedType = null;
    S.selectedId = null;
    S.draft = null;
    renderNav();
    renderList();
    renderEditor();
    const next = visibleSecrets()[0];
    if (next) selectSecret(next.id, { openEditor: false });
    toast('已移到最近删除，30 天内可恢复');
  } catch (err) {
    toast('删除失败：' + err.message);
  }
}

/* -------------------------------- 最近删除 -------------------------------- */

async function restoreItem(type, id) {
  try {
    const r = await api('/api/trash/restore', { method: 'POST', body: { type, id } });
    const arr = type === 'entry' ? S.entries : S.secrets;
    const i = arr.findIndex((x) => x.id === id);
    if (i >= 0) arr[i] = r.item;
    renderNav();
    renderTags();
    renderList();
    toast('已恢复');
  } catch (err) {
    toast('恢复失败：' + err.message);
  }
}

async function purgeItem(type, id) {
  const ok = confirm(
    type === 'entry'
      ? '彻底删除这条记录？\n照片和附件会一起删除，无法恢复。'
      : '彻底删除这条密钥/网址？无法恢复。'
  );
  if (!ok) return;
  try {
    await api('/api/trash/purge', { method: 'POST', body: { type, id } });
    const arr = type === 'entry' ? S.entries : S.secrets;
    const i = arr.findIndex((x) => x.id === id);
    if (i >= 0) arr.splice(i, 1);
    renderNav();
    renderList();
    toast('已彻底删除');
  } catch (err) {
    toast('删除失败：' + err.message);
  }
}

/* -------------------------------- 分区切换 -------------------------------- */

async function setSection(id) {
  if (S.section === id) return;
  await flush();
  await cleanupIfEmpty();
  document.body.classList.remove('editing');
  if (id !== 'life') S.lifeCat = null;
  S.section = id;
  S.tag = null;
  renderNav();
  renderTags();
  renderList();
  const isSecret = isSecretSection(id);
  if (id === 'trash') {
    S.selectedType = null;
    S.selectedId = null;
    S.draft = null;
    renderEditor();
    return;
  }
  const items = isSecret ? visibleSecrets() : visibleEntries();
  const stillVisible = isSecret
    ? S.selectedType === 'secret' && items.some((x) => x.id === S.selectedId)
    : S.selectedType === 'entry' && items.some((x) => x.id === S.selectedId);
  if (!stillVisible) {
    S.selectedType = null;
    S.selectedId = null;
    S.draft = null;
    if (items.length) {
      if (isSecret) await selectSecret(items[0].id, { openEditor: false });
      else await selectEntry(items[0].id, { openEditor: false });
    } else {
      renderEditor();
      document.body.classList.remove('editing');
    }
  }
}

/* -------------------------------- 照片 -------------------------------- */

function renderPhotos() {
  const area = $('#photo-area');
  if (!area || !S.draft) return;
  const photos = S.draft.photos || [];
  const grid = photos.length
    ? `<div class="photo-grid">${photos
        .map(
          (p, i) =>
            `<div class="photo-item" data-i="${i}" title="${esc(p.name || '')}">
              <img src="/photos/${esc(p.file)}" alt="" loading="lazy">
              <button class="photo-del" data-del="${i}" title="移除这张">×</button>
            </div>`
        )
        .join('')}</div>`
    : '';
  area.innerHTML = `${grid}
    <div class="dropzone" id="dz">
      <span class="dz-icon">＋</span>
      点这里选图片，或把图片拖进来，也可以直接 <b>Ctrl+V</b> 粘贴截图
    </div>
    <input type="file" id="photo-file" accept="image/*" multiple hidden>`;

  const dz = $('#dz');
  const fileInput = $('#photo-file');
  dz.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    if (fileInput.files && fileInput.files.length) uploadFiles(fileInput.files);
    fileInput.value = '';
  });

  ['dragenter', 'dragover'].forEach((evt) =>
    dz.addEventListener(evt, (ev) => {
      ev.preventDefault();
      dz.classList.add('over');
    })
  );
  ['dragleave', 'drop'].forEach((evt) =>
    dz.addEventListener(evt, (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      dz.classList.remove('over');
    })
  );
  dz.addEventListener('drop', (ev) => {
    ev.stopPropagation();
    if (ev.dataTransfer && ev.dataTransfer.files.length) uploadFiles(ev.dataTransfer.files);
  });

  $$('.photo-item', area).forEach((item) => {
    item.addEventListener('click', (ev) => {
      if (ev.target.closest('[data-del]')) return;
      const p = photos[Number(item.dataset.i)];
      if (p) showLightbox('/photos/' + p.file);
    });
  });
  $$('[data-del]', area).forEach((b) =>
    b.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      const i = Number(b.dataset.del);
      const p = S.draft.photos[i];
      if (!p) return;
      if (!confirm('移除这张照片？（文件会一并删除）')) return;
      S.draft.photos.splice(i, 1);
      renderPhotos();
      await saveNow();
      try {
        await api('/api/photos/' + encodeURIComponent(p.file), { method: 'DELETE' });
      } catch {}
      renderList();
    })
  );
}

function fileToDataURL(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = () => reject(new Error('读取图片失败'));
    fr.readAsDataURL(file);
  });
}

async function uploadFiles(files) {
  if (!S.draft || S.selectedType !== 'entry') return;
  const images = Array.from(files).filter((f) => f.type && f.type.startsWith('image/'));
  if (!images.length) return toast('只能添加图片文件（png / jpg / webp / gif）');
  const dz = $('#dz');
  if (dz) {
    dz.classList.add('uploading');
    dz.innerHTML = `<span class="dz-icon">⏳</span>正在保存 ${images.length} 张图片…`;
  }
  let ok = 0;
  for (const f of images) {
    if (f.size > 35 * 1024 * 1024) {
      toast(`${f.name} 超过 35MB，已跳过`);
      continue;
    }
    try {
      const dataUrl = await fileToDataURL(f);
      const r = await api('/api/photos', { method: 'POST', body: { name: f.name, dataUrl } });
      S.draft.photos.push({ file: r.file, name: r.name, caption: '' });
      ok += 1;
    } catch (err) {
      toast('上传失败：' + err.message);
    }
  }
  renderPhotos();
  if (ok) {
    await saveNow();
    renderList();
    toast(`已添加 ${ok} 张照片`);
  }
}

function showLightbox(src) {
  $('#lightbox-img').src = src;
  $('#lightbox').hidden = false;
}

function hideLightbox() {
  $('#lightbox').hidden = true;
  $('#lightbox-img').src = '';
}

/* -------------------------------- 附件 -------------------------------- */

function fmtSize(n) {
  const v = Number(n) || 0;
  if (v < 1024) return v + ' B';
  if (v < 1024 * 1024) return (v / 1024).toFixed(0) + ' KB';
  return (v / 1024 / 1024).toFixed(1) + ' MB';
}

function fileIcon(name) {
  const ext = String(name || '').split('.').pop().toLowerCase();
  if (ext === 'pdf') return '📕';
  if (['doc', 'docx'].includes(ext)) return '📝';
  if (['xls', 'xlsx', 'csv'].includes(ext)) return '📊';
  if (['ppt', 'pptx'].includes(ext)) return '📽';
  if (['zip', 'rar', '7z'].includes(ext)) return '🗜';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext)) return '🖼';
  if (['txt', 'md'].includes(ext)) return '📄';
  return '📎';
}

function downloadAttachment(f) {
  const url = `/api/files/${encodeURIComponent(f.file)}?token=${encodeURIComponent(AUTH.token)}`;
  const a = document.createElement('a');
  a.href = url;
  a.download = f.name || '附件';
  document.body.appendChild(a);
  a.click();
  a.remove();
  toast(`正在下载「${f.name || '附件'}」`);
}

function renderFiles() {
  const area = $('#file-area');
  if (!area || !S.draft) return;
  if (!Array.isArray(S.draft.files)) S.draft.files = [];
  const files = S.draft.files;
  const list = files.length
    ? `<div class="file-list">${files
        .map(
          (f, i) => `<div class="file-row">
            <span class="file-icon">${fileIcon(f.name)}</span>
            <div class="file-main">
              <div class="file-name" title="${esc(f.name)}">${esc(f.name)}</div>
              <div class="file-size">${fmtSize(f.size)}</div>
            </div>
            <button class="mini-btn" data-dl="${i}">下载</button>
            <button class="mini-btn" data-del="${i}" title="移除附件">×</button>
          </div>`
        )
        .join('')}</div>`
    : '';

  area.innerHTML = `${list}
    <div class="dropzone" id="fz">
      <span class="dz-icon">＋</span>
      点这里选文件，或把文件拖进来（pdf、docx、zip…任意类型，单个 ≤30MB）
    </div>
    <input type="file" id="file-input" multiple hidden>`;

  const dz = $('#fz');
  const input = $('#file-input');
  dz.addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    if (input.files && input.files.length) uploadAttachments(input.files);
    input.value = '';
  });
  ['dragenter', 'dragover'].forEach((evt) =>
    dz.addEventListener(evt, (ev) => {
      ev.preventDefault();
      dz.classList.add('over');
    })
  );
  ['dragleave', 'drop'].forEach((evt) =>
    dz.addEventListener(evt, (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      dz.classList.remove('over');
    })
  );
  dz.addEventListener('drop', (ev) => {
    ev.stopPropagation();
    if (ev.dataTransfer && ev.dataTransfer.files.length) uploadAttachments(ev.dataTransfer.files);
  });

  $$('[data-dl]', area).forEach((b) =>
    b.addEventListener('click', () => {
      const f = files[Number(b.dataset.dl)];
      if (f) downloadAttachment(f);
    })
  );
  $$('[data-del]', area).forEach((b) =>
    b.addEventListener('click', async () => {
      const i = Number(b.dataset.del);
      const f = files[i];
      if (!f) return;
      if (!confirm(`移除附件「${f.name}」？（文件会一起删除）`)) return;
      S.draft.files.splice(i, 1);
      renderFiles();
      await saveNow();
      try {
        await api('/api/files/' + encodeURIComponent(f.file), { method: 'DELETE' });
      } catch {}
    })
  );
}

async function uploadAttachments(files) {
  if (!S.draft || S.selectedType !== 'entry') return;
  if (!Array.isArray(S.draft.files)) S.draft.files = [];
  const list = Array.from(files);
  if (!list.length) return;
  const dz = $('#fz');
  if (dz) {
    dz.classList.add('uploading');
    dz.innerHTML = `<span class="dz-icon">⏳</span>正在保存 ${list.length} 个文件…`;
  }
  let ok = 0;
  for (const f of list) {
    if (f.size > 30 * 1024 * 1024) {
      toast(`${f.name} 超过 30MB，已跳过`);
      continue;
    }
    try {
      const dataUrl = await fileToDataURL(f);
      const base64 = String(dataUrl).split(',')[1] || '';
      const r = await api('/api/files', { method: 'POST', body: { name: f.name, data: base64 } });
      S.draft.files.push({ file: r.file, name: r.name, size: r.size });
      ok += 1;
    } catch (err) {
      toast(`${f.name}：${err.message}`);
    }
  }
  renderFiles();
  if (ok) {
    await saveNow();
    renderList();
    toast(`已添加 ${ok} 个附件`);
  }
}

/* -------------------------------- 主题 -------------------------------- */

function applyTheme() {
  const t = localStorage.getItem('notebook-theme') || 'light';
  document.documentElement.dataset.theme = t;
  const btn = $('#btn-theme');
  if (btn) btn.textContent = t === 'dark' ? '☀' : '☾';
}

function toggleTheme() {
  const cur = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  const next = cur === 'dark' ? 'light' : 'dark';
  localStorage.setItem('notebook-theme', next);
  applyTheme();
}

/* -------------------------------- 全局绑定 -------------------------------- */

function bindGlobal() {
  $('#btn-new').addEventListener('click', () => (isSecretSection(S.section) ? newSecret() : newEntry()));
  $('#btn-theme').addEventListener('click', toggleTheme);

  const drop = $('#export-dropdown');
  $('#btn-export').addEventListener('click', (ev) => {
    ev.stopPropagation();
    const menu = $('.dropdown-menu', drop);
    menu.hidden = !menu.hidden;
  });
  document.addEventListener('click', (ev) => {
    if (!drop.contains(ev.target)) $('.dropdown-menu', drop).hidden = true;
  });
  $$('[data-export]', drop).forEach((b) =>
    b.addEventListener('click', () => {
      $('.dropdown-menu', drop).hidden = true;
      const kind = b.dataset.export;
      window.location.href = '/api/export?kind=' + kind;
      toast(kind === 'backup' ? '正在导出备份…' : '正在导出 Markdown…');
    })
  );

  $('#btn-quit').addEventListener('click', async () => {
    if (!confirm('退出会停止本地服务（网页将无法再保存）。\n之后再双击桌面快捷方式即可重新打开。确定退出吗？')) return;
    try {
      await api('/api/shutdown', { method: 'POST' });
    } catch {}
    document.body.innerHTML = `<div class="editor-empty" style="height:100vh">
      <div class="glyph">✦</div>
      <h3>记事本已关闭</h3>
      <p>数据都已保存好，可以关闭这个标签页了。<br>下次双击桌面上的「我的记事本」就能继续。</p>
    </div>`;
  });

  const search = $('#search');
  let searchTimer = null;
  search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      S.q = search.value;
      if (S.q.trim()) {
        // 搜索是全库搜索：退出分区 / 标签筛选，避免"搜不到"的困惑
        S.tag = null;
        if (!isSecretSection(S.section) && S.section !== 'university') S.section = 'university';
      }
      renderNav();
      renderTags();
      renderList();
    }, 120);
  });

  $('#sort').addEventListener('change', (ev) => {
    S.sort = ev.target.value;
    renderList();
  });

  $('#lightbox').addEventListener('click', hideLightbox);

  // 命名弹窗
  $('#nd-save').addEventListener('click', submitNameDialog);
  $('#nd-cancel').addEventListener('click', closeNameDialog);
  $('#nd-close').addEventListener('click', closeNameDialog);
  $('#name-dialog').addEventListener('click', (ev) => {
    if (ev.target.id === 'name-dialog') closeNameDialog();
  });
  $('#nd-name').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      submitNameDialog();
    }
  });
  $('#nd-value').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
      ev.preventDefault();
      submitNameDialog();
    }
  });

  // 窗口拉宽后取消窄屏的编辑浮层状态
  window.addEventListener('resize', () => {
    if (window.innerWidth > 900) document.body.classList.remove('editing');
  });

  document.addEventListener('keydown', (ev) => {
    const mod = ev.ctrlKey || ev.metaKey;
    if (mod && ev.key.toLowerCase() === 'k') {
      ev.preventDefault();
      search.focus();
      search.select();
    } else if (mod && ev.key.toLowerCase() === 'n') {
      ev.preventDefault();
      isSecretSection(S.section) ? newSecret() : newEntry();
    } else if (mod && ev.key.toLowerCase() === 's') {
      ev.preventDefault();
      saveNow().then(() => toast('已保存'));
    } else if (ev.key === 'Escape') {
      if (!$('#name-dialog').hidden) closeNameDialog();
      else if (!$('#lightbox').hidden) hideLightbox();
      else if (document.activeElement === search) {
        search.value = '';
        S.q = '';
        search.blur();
        renderList();
      }
    }
  });

  // 粘贴截图
  document.addEventListener('paste', (ev) => {
    if (S.selectedType !== 'entry' || !S.draft) return;
    const items = (ev.clipboardData && ev.clipboardData.files) || [];
    const images = Array.from(items).filter((f) => f.type && f.type.startsWith('image/'));
    if (images.length) {
      ev.preventDefault();
      uploadFiles(images);
    }
  });

  // 拖拽整页到编辑器：图片进照片区，其它文件进附件区
  const pane = $('#editor-pane');
  ['dragover', 'drop'].forEach((evt) =>
    pane.addEventListener(evt, (ev) => {
      if (evt === 'dragover') ev.preventDefault();
    })
  );
  pane.addEventListener('drop', (ev) => {
    if (S.selectedType !== 'entry') return;
    // 落在照片/附件拖放框里的，交给它们自己处理，别重复上传
    if (ev.target && ev.target.closest && ev.target.closest('.dropzone')) return;
    const dropped = Array.from((ev.dataTransfer && ev.dataTransfer.files) || []);
    if (!dropped.length) return;
    ev.preventDefault();
    const images = dropped.filter((f) => f.type && f.type.startsWith('image/'));
    const others = dropped.filter((f) => !(f.type && f.type.startsWith('image/')));
    if (images.length) uploadFiles(images);
    if (others.length) uploadAttachments(others);
  });

  // 自动保存补充：离开页面 / 失焦
  window.addEventListener('beforeunload', () => {
    if (S.saveTimer || S.pendingSave) {
      try {
        const url = (S.selectedType === 'entry' ? '/api/entries/' : '/api/secrets/') + (S.draft ? S.draft.id : '');
        fetch(url, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'x-auth-token': AUTH.token },
          body: JSON.stringify(S.draft),
          keepalive: true,
        });
      } catch {}
    }
  });
  window.addEventListener('blur', () => {
    if (S.saveTimer) flush();
    hideSecretValue(); // 切到别的窗口时把明文收起来
  });
}

/* --------------------------------- 锁屏 ---------------------------------- */

function showAuth(panel, message = '') {
  const layer = $('#auth-layer');
  if (!layer) return;
  layer.hidden = false;
  ['setup', 'login', 'recover'].forEach((n) => {
    const el = $('#panel-' + n);
    if (el) el.hidden = n !== panel;
    const err = $('#' + n + '-err');
    if (err) {
      err.hidden = true;
      err.textContent = '';
    }
  });
  if (message) {
    const err = $('#' + panel + '-err');
    if (err) {
      err.textContent = message;
      err.hidden = false;
    }
  }
  const focusId = { setup: 'setup-pw', login: 'login-pw', recover: 'recover-a' }[panel];
  setTimeout(() => {
    const el = $('#' + focusId);
    if (el) el.focus();
  }, 60);
  if (panel === 'recover') loadRecoverQuestion();
}

function hideAuth() {
  const layer = $('#auth-layer');
  if (layer) layer.hidden = true;
}

function authError(panel, msg) {
  const el = $('#' + panel + '-err');
  if (el) {
    el.textContent = msg;
    el.hidden = false;
  }
}

async function loadRecoverQuestion() {
  const q = $('#recover-q');
  if (!q) return;
  try {
    const r = await authCall('/api/auth/question');
    q.textContent = r.question || '（没有设置找回问题）';
  } catch (e) {
    q.textContent = '读取问题失败：' + e.message;
  }
}

async function doSetup(ev) {
  ev.preventDefault();
  const pw = $('#setup-pw').value;
  const pw2 = $('#setup-pw2').value;
  const question = $('#setup-q').value.trim();
  const answer = $('#setup-a').value.trim();
  if (pw.length < 6) return authError('setup', '密码至少 6 位');
  if (pw !== pw2) return authError('setup', '两次输入的密码不一样');
  if (!question) return authError('setup', '请写一个只有你知道答案的问题');
  if (answer.length < 2) return authError('setup', '答案至少 2 个字');
  try {
    const r = await authCall('/api/auth/setup', { method: 'POST', body: { password: pw, question, answer } });
    AUTH.setToken(r.token);
    $('#setup-pw').value = $('#setup-pw2').value = $('#setup-a').value = '';
    await enterApp();
    toast('密码已设置，数据已加密保存在本机');
  } catch (e) {
    authError('setup', e.message);
  }
}

async function doLogin(ev) {
  ev.preventDefault();
  const pw = $('#login-pw').value;
  if (!pw) return authError('login', '请输入密码');
  try {
    const r = await authCall('/api/auth/login', { method: 'POST', body: { password: pw } });
    AUTH.setToken(r.token);
    $('#login-pw').value = '';
    await enterApp();
  } catch (e) {
    if (e.message && /fetch|网络|Failed/i.test(e.message)) {
      authError('login', '连不上本地服务，请重新双击桌面上的「我的记事本」');
    } else {
      authError('login', e.message || '密码不对');
    }
  }
}

async function doRecover(ev) {
  ev.preventDefault();
  const answer = $('#recover-a').value.trim();
  const p1 = $('#recover-pw').value;
  const p2 = $('#recover-pw2').value;
  if (!answer) return authError('recover', '请填写答案');
  if (p1.length < 6) return authError('recover', '新密码至少 6 位');
  if (p1 !== p2) return authError('recover', '两次输入的新密码不一样');
  try {
    const r = await authCall('/api/auth/recover', { method: 'POST', body: { answer, newPassword: p1 } });
    AUTH.setToken(r.token);
    $('#recover-a').value = $('#recover-pw').value = $('#recover-pw2').value = '';
    await enterApp();
    toast('密码已重设，数据已解锁');
  } catch (e) {
    authError('recover', e.message);
  }
}

function bindAuth() {
  $('#panel-setup').addEventListener('submit', doSetup);
  $('#panel-login').addEventListener('submit', doLogin);
  $('#panel-recover').addEventListener('submit', doRecover);
  $('#to-recover').addEventListener('click', () => showAuth('recover'));
  $('#back-login').addEventListener('click', () => showAuth('login'));

  // 修改密码 / 立即锁定
  $('#btn-change-pw').addEventListener('click', openPwDialog);
  $('#btn-lock').addEventListener('click', () => lockNow('已锁定，请输入密码继续'));
  $('#pw-save').addEventListener('click', submitPwChange);
  $('#pw-cancel').addEventListener('click', closePwDialog);
  $('#pw-close').addEventListener('click', closePwDialog);
  $('#pw-dialog').addEventListener('click', (ev) => {
    if (ev.target.id === 'pw-dialog') closePwDialog();
  });
  ['pw-old', 'pw-new', 'pw-new2'].forEach((id) => {
    $('#' + id).addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        submitPwChange();
      }
    });
  });

  // 生活记录分类管理弹窗
  $('#cat-close').addEventListener('click', closeCatDialog);
  $('#cat-add').addEventListener('click', addCategory);
  $('#cat-name').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      addCategory();
    }
  });
  $('#cat-dialog').addEventListener('click', (ev) => {
    if (ev.target.id === 'cat-dialog') closeCatDialog();
  });
}

/* ------------------------------- 锁定 / 闲置 ------------------------------- */

const IDLE_MS = 10 * 60 * 1000; // 10 分钟无操作自动锁定
let lastActivity = Date.now();
let idleWarned = false;

function markActivity() {
  lastActivity = Date.now();
  idleWarned = false;
}

async function lockNow(reason) {
  if (S.saveTimer) {
    clearTimeout(S.saveTimer);
    S.saveTimer = null;
    try {
      await saveNow();
    } catch {}
  }
  try {
    await authCall('/api/auth/logout', { method: 'POST' });
  } catch {}
  AUTH.setToken('');
  S.draft = null;
  S.selectedType = null;
  S.selectedId = null;
  showAuth('login', reason);
}

function startIdleWatch() {
  ['mousemove', 'mousedown', 'keydown', 'wheel', 'touchstart', 'scroll'].forEach((evt) =>
    document.addEventListener(evt, markActivity, { passive: true, capture: true })
  );
  setInterval(() => {
    if (!AUTH.token || !$('#auth-layer').hidden) return;
    const idle = Date.now() - lastActivity;
    if (idle > IDLE_MS) {
      lockNow('闲置超过 10 分钟，已自动锁定');
    } else if (idle > IDLE_MS - 60000 && !idleWarned) {
      idleWarned = true;
      toast('还有 1 分钟会自动锁定', 3000);
    }
  }, 15000);
}

/* -------------------------------- 修改密码 -------------------------------- */

function openPwDialog() {
  $('#pw-old').value = '';
  $('#pw-new').value = '';
  $('#pw-new2').value = '';
  $('#pw-error').hidden = true;
  $('#pw-dialog').hidden = false;
  setTimeout(() => $('#pw-old').focus(), 40);
}

function closePwDialog() {
  $('#pw-dialog').hidden = true;
}

function pwError(msg) {
  const el = $('#pw-error');
  el.textContent = msg;
  el.hidden = false;
}

async function submitPwChange() {
  const oldPassword = $('#pw-old').value;
  const p1 = $('#pw-new').value;
  const p2 = $('#pw-new2').value;
  if (!oldPassword) return pwError('请输入当前密码');
  if (p1.length < 6) return pwError('新密码至少 6 位');
  if (p1 !== p2) return pwError('两次输入的新密码不一样');
  try {
    await api('/api/auth/change-password', { method: 'POST', body: { oldPassword, newPassword: p1 } });
    closePwDialog();
    toast('密码已修改，下次打开用新密码');
  } catch (err) {
    pwError(err.message || '修改失败');
  }
}

/* ---------------------------- 休眠 / 服务失联 ---------------------------- */

function startSleepWatch() {
  let lastCheck = Date.now();
  setInterval(() => {
    const now = Date.now();
    const gap = now - lastCheck;
    lastCheck = now;
    // 5 秒一次的检查，若某次间隔超过 20 秒，说明电脑中间睡过 / 页面被挂起
    if (gap > 20000 && AUTH.token) {
      AUTH.setToken('');
      showAuth('login', '电脑刚刚休眠过，为安全起见需要重新输入密码');
    }
  }, 5000);

  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible') return;
    if (!$('#auth-layer').hidden) return;
    try {
      const r = await fetch('/api/ping', { signal: timeoutSignal(1500) });
      if (!r.ok) throw new Error('bad');
    } catch {
      AUTH.setToken('');
      showAuth('login', '本地服务已退出（电脑休眠或已关闭），请重新双击桌面上的「我的记事本」');
    }
  });
}

/* --------------------------------- 启动 --------------------------------- */

let appStarted = false;

async function enterApp() {
  hideAuth();
  try {
    await load();
  } catch (err) {
    if (err.needAuth) return;
    showAuth('login', '读取数据失败：' + err.message);
    return;
  }
  if (!appStarted) appStarted = true;
  document.body.classList.remove('editing');
  renderNav();
  renderTags();
  renderList();

  const stillThere = S.selectedType === 'entry' && S.entries.some((e) => e.id === S.selectedId);
  if (stillThere) {
    await selectEntry(S.selectedId, { openEditor: false });
    return;
  }
  if (S.entries.length) {
    const first = visibleEntries()[0];
    if (first) await selectEntry(first.id, { openEditor: false });
    return;
  }
  if (S.secrets.length && isSecretSection(S.section)) {
    const first = visibleSecrets()[0];
    if (first) await selectSecret(first.id, { openEditor: false });
    return;
  }
  renderEditor();
}

async function boot() {
  applyTheme();
  try {
    S.navExpanded = localStorage.getItem('nav-expanded') === '1';
    S.lifeExpanded = localStorage.getItem('life-expanded') === '1';
  } catch {}
  bindGlobal();
  bindAuth();
  startSleepWatch();
  startIdleWatch();
  let st = null;
  try {
    st = await authCall('/api/auth/status');
  } catch (e) {
    document.body.innerHTML = `<div class="editor-empty" style="height:100vh"><h3>连接不上本地服务</h3><p>${esc(
      e.message
    )}<br>请关掉这个页面，重新双击桌面上的「我的记事本」。</p></div>`;
    return;
  }
  if (!st.setup) return showAuth('setup');
  if (!st.authed) return showAuth('login');
  await enterApp();
}

boot();
