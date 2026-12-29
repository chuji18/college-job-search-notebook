// 我的记事本 · 本地服务（零依赖，只用 Node 内置模块）
// 安全模型：
//   · 密码不进磁盘，只用来派生密钥（scrypt）
//   · 数据用随机 dataKey 做 AES-256-GCM 加密；dataKey 分别被「密码」和「二级问题答案」各包一层
//   · 登录后 dataKey 只在内存里，进程退出即消失
//   · 电脑休眠/挂起后自动退出，避免密钥长期驻留
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, unlink, rename, appendFile, readdir, copyFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { randomUUID, randomBytes, scryptSync, createCipheriv, createDecipheriv } from 'node:crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const PHOTO_DIR = path.join(DATA_DIR, 'photos');
const FILE_DIR = path.join(DATA_DIR, 'files');
const AUTH_FILE = path.join(DATA_DIR, 'auth.json');
const ENTRIES_FILE = path.join(DATA_DIR, 'entries.enc');
const SECRETS_FILE = path.join(DATA_DIR, 'secrets.enc');
const LIFE_FILE = path.join(DATA_DIR, 'life.enc');
const LEGACY_ENTRIES = path.join(DATA_DIR, 'entries.json');
const LEGACY_SECRETS = path.join(DATA_DIR, 'secrets.json');
const LOG_FILE = path.join(DATA_DIR, '运行日志.txt');

const PORT_BASE = Number(process.env.NOTE_PORT || 7788);
const OPEN_BROWSER = process.argv.includes('--open');

const SECTIONS = ['project', 'intern', 'award', 'skill', 'campus', 'other'];

/* ---------------------------------- 日志 ---------------------------------- */

function log(...parts) {
  const line = `[${new Date().toLocaleString('zh-CN')}] ${parts.join(' ')}\n`;
  appendFile(LOG_FILE, line, 'utf8').catch(() => {});
  process.stdout.write(line);
}

/* -------------------------------- 加密工具 -------------------------------- */

const SCRYPT = { N: 16384, r: 8, p: 1 };
const KDF_OPTS = { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: 96 * 1024 * 1024 };

function deriveKey(secret, saltB64) {
  return scryptSync(String(secret), Buffer.from(saltB64, 'base64'), 32, KDF_OPTS);
}

function normalizeAnswer(a) {
  return String(a || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

// 用 KEK 包裹/解开 32 字节 dataKey
function wrapKey(key, kek) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', kek, iv);
  const ct = Buffer.concat([c.update(key), c.final()]);
  return { iv: iv.toString('base64'), ct: ct.toString('base64'), tag: c.getAuthTag().toString('base64') };
}

function unwrapKey(env, kek) {
  try {
    const d = createDecipheriv('aes-256-gcm', kek, Buffer.from(env.iv, 'base64'));
    d.setAuthTag(Buffer.from(env.tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(env.ct, 'base64')), d.final()]);
  } catch {
    return null;
  }
}

function encryptPayload(obj, key) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(Buffer.from(JSON.stringify(obj), 'utf8')), c.final()]);
  return { v: 1, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') };
}

function decryptPayload(env, key) {
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(env.iv, 'base64'));
  d.setAuthTag(Buffer.from(env.tag, 'base64'));
  const out = Buffer.concat([d.update(Buffer.from(env.data, 'base64')), d.final()]);
  return JSON.parse(out.toString('utf8'));
}

// 附件：整段二进制直接加密（iv | tag | 密文）
function sealBuffer(buf, key) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]);
}

function openBuffer(sealed, key) {
  const iv = sealed.subarray(0, 12);
  const tag = sealed.subarray(12, 28);
  const ct = sealed.subarray(28);
  const d = createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]);
}

/* -------------------------------- 运行时状态 -------------------------------- */

let authMeta = null; // data/auth.json 的元数据（不含任何明文密钥）
let dataKey = null; // 只有解锁后才存在
let entries = [];
let secrets = [];
let lifeCategories = []; // 生活记录的分类，用户自建
const sessions = new Map(); // token -> 过期时间戳

const SESSION_TTL = 8 * 60 * 60 * 1000;
let loginFails = 0;
let loginLockUntil = 0;

/* -------------------------------- 数据读写 -------------------------------- */

let writeChain = Promise.resolve();
function enqueueWrite(fn) {
  const task = writeChain.then(fn);
  writeChain = task.catch(() => {});
  return task;
}

async function writeEncrypted(file, obj) {
  if (!dataKey) throw new Error('未解锁，无法写入');
  const payload = encryptPayload(obj, dataKey);
  const tmp = file + '.tmp';
  await writeFile(tmp, JSON.stringify(payload), 'utf8');
  await rename(tmp, file);
}

function saveEntries() {
  return enqueueWrite(() => writeEncrypted(ENTRIES_FILE, entries));
}
function saveSecrets() {
  return enqueueWrite(() => writeEncrypted(SECRETS_FILE, secrets));
}
function saveLife() {
  return enqueueWrite(() => writeEncrypted(LIFE_FILE, lifeCategories));
}

async function readEncrypted(file) {
  try {
    const payload = JSON.parse(await readFile(file, 'utf8'));
    const arr = decryptPayload(payload, dataKey);
    return Array.isArray(arr) ? arr : [];
  } catch (err) {
    if (existsSync(file)) log('读取加密数据失败：', file, String(err && err.message));
    return [];
  }
}

async function unlockWith(key) {
  dataKey = key;
  entries = await readEncrypted(ENTRIES_FILE);
  secrets = await readEncrypted(SECRETS_FILE);
  const life = await readEncrypted(LIFE_FILE);
  lifeCategories = Array.isArray(life) ? life : [];
  log('已解锁：经历', String(entries.length), '条，密钥/网址', String(secrets.length), '条');
}

// 加密完成后如果还留着旧的明文文件（比如上次设置密码时中途退出），把它们清掉
async function cleanupLegacyPlaintext() {
  if (!authMeta || !existsSync(ENTRIES_FILE)) return;
  for (const f of [LEGACY_ENTRIES, LEGACY_SECRETS]) {
    if (existsSync(f)) {
      await unlink(f).catch(() => {});
      log('已清理残留的明文文件：', path.basename(f));
    }
  }
}

function lock() {
  dataKey = null;
  entries = [];
  secrets = [];
  sessions.clear();
}

/* --------------------------------- 工具 ---------------------------------- */

function isSafeName(name) {
  if (typeof name !== 'string' || !name || name.length > 160) return false;
  if (/[\\/:*?"<>|\u0000-\u001f]/.test(name)) return false;
  if (name === '.' || name === '..' || name.includes('..') || name.startsWith('.')) return false;
  return true;
}

function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function json(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function str(v, max = 100000) {
  return typeof v === 'string' ? v.slice(0, max) : '';
}

function readBody(req, limit = 60 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('请求内容太大'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('JSON 解析失败'));
      }
    });
    req.on('error', reject);
  });
}

function pickEntry(input, base = {}) {
  const photos = Array.isArray(input.photos)
    ? input.photos
        .filter((p) => p && isSafeName(p.file))
        .slice(0, 60)
        .map((p) => ({ file: p.file, name: str(p.name, 120), caption: str(p.caption, 200) }))
    : [];
  const files = Array.isArray(input.files)
    ? input.files
        .filter((f) => f && isSafeName(f.file))
        .slice(0, 40)
        .map((f) => ({ file: f.file, name: str(f.name, 200), size: Number(f.size) || 0 }))
    : [];
  const ALLOWED = SECTIONS.concat('life');
  const section = ALLOWED.includes(input.section) ? input.section : base.section || 'project';
  const now = new Date().toISOString();
  return {
    id: base.id || (typeof input.id === 'string' && input.id) || randomUUID(),
    title: str(input.title, 300),
    section,
    categoryId: section === 'life' ? str(input.categoryId, 60) : '',
    role: str(input.role, 200),
    startDate: str(input.startDate, 20),
    endDate: str(input.endDate, 20),
    tags: Array.isArray(input.tags) ? input.tags.map((t) => str(t, 40)).filter(Boolean).slice(0, 20) : [],
    resumeLine: str(input.resumeLine, 1000),
    content: str(input.content, 200000),
    photos,
    files,
    starred: !!input.starred,
    createdAt: base.createdAt || now,
    updatedAt: now,
  };
}

function pickSecret(input, base = {}) {
  const now = new Date().toISOString();
  const kind = ['key', 'url'].includes(input.kind) ? input.kind : base.kind || 'key';
  return {
    id: base.id || (typeof input.id === 'string' && input.id) || randomUUID(),
    name: str(input.name, 200),
    kind,
    value: str(input.value, 20000),
    note: str(input.note, 20000),
    createdAt: base.createdAt || now,
    updatedAt: now,
  };
}

/* ------------------------------ 回收站 / 文件清理 ------------------------------ */

const TRASH_DAYS = 30;
let lastPurge = 0;

async function removeEntryFiles(entry) {
  for (const ph of entry.photos || []) unlink(path.join(PHOTO_DIR, ph.file)).catch(() => {});
  for (const f of entry.files || []) unlink(path.join(FILE_DIR, f.file)).catch(() => {});
}

// 超过 30 天的回收站内容自动彻底删除（连同照片、附件）
async function purgeOldTrash() {
  const now = Date.now();
  if (now - lastPurge < 60 * 60 * 1000) return;
  lastPurge = now;
  const cutoff = now - TRASH_DAYS * 86400 * 1000;

  const oldE = entries.filter((e) => e.deletedAt && new Date(e.deletedAt).getTime() < cutoff);
  if (oldE.length) {
    for (const e of oldE) await removeEntryFiles(e);
    const ids = new Set(oldE.map((e) => e.id));
    entries = entries.filter((e) => !ids.has(e.id));
    await saveEntries();
    log('自动清理过期回收站条目', String(oldE.length), '条');
  }

  const oldS = secrets.filter((s) => s.deletedAt && new Date(s.deletedAt).getTime() < cutoff);
  if (oldS.length) {
    const ids = new Set(oldS.map((s) => s.id));
    secrets = secrets.filter((s) => !ids.has(s.id));
    await saveSecrets();
    log('自动清理过期回收站密钥', String(oldS.length), '条');
  }
}

/* -------------------------------- 会话 / 鉴权 ------------------------------- */

function issueToken() {
  const token = randomBytes(24).toString('hex');
  sessions.set(token, Date.now() + SESSION_TTL);
  if (sessions.size > 200) {
    for (const [t, exp] of sessions) if (exp < Date.now()) sessions.delete(t);
  }
  return token;
}

function tokenOf(req) {
  const h = req.headers['x-auth-token'];
  return typeof h === 'string' ? h : '';
}

function isAuthed(req) {
  const t = tokenOf(req);
  if (!t) return false;
  const exp = sessions.get(t);
  if (!exp) return false;
  if (exp < Date.now()) {
    sessions.delete(t);
    return false;
  }
  return !!dataKey;
}

/* -------------------------------- 认证接口 -------------------------------- */

async function handleAuth(req, res, p) {
  if (p === '/api/auth/status') {
    return json(res, 200, { setup: !!authMeta, authed: isAuthed(req) });
  }

  if (p === '/api/auth/question') {
    if (!authMeta) return json(res, 400, { error: '还没有设置密码' });
    return json(res, 200, { question: authMeta.question });
  }

  if (p === '/api/auth/setup' && req.method === 'POST') {
    if (authMeta) return json(res, 400, { error: '已经设置过密码了' });
    const b = await readBody(req);
    const password = String(b.password || '');
    const question = String(b.question || '').trim();
    const answer = normalizeAnswer(b.answer);
    if (password.length < 6) return json(res, 400, { error: '密码至少 6 位' });
    if (!question) return json(res, 400, { error: '请填写找回密码的问题' });
    if (answer.length < 2) return json(res, 400, { error: '答案至少 2 个字' });

    // 把旧的明文数据迁进来（如果有）
    let legacyEntries = [];
    let legacySecrets = [];
    try {
      if (existsSync(LEGACY_ENTRIES)) {
        const v = JSON.parse(await readFile(LEGACY_ENTRIES, 'utf8'));
        if (Array.isArray(v)) legacyEntries = v;
      }
    } catch {}
    try {
      if (existsSync(LEGACY_SECRETS)) {
        const v = JSON.parse(await readFile(LEGACY_SECRETS, 'utf8'));
        if (Array.isArray(v)) legacySecrets = v;
      }
    } catch {}

    const key = randomBytes(32);
    const salt = randomBytes(16).toString('base64');
    const answerSalt = randomBytes(16).toString('base64');
    const meta = {
      version: 1,
      scrypt: SCRYPT,
      salt,
      pwWrap: wrapKey(key, deriveKey(password, salt)),
      question,
      answerSalt,
      ansWrap: wrapKey(key, deriveKey(answer, answerSalt)),
      createdAt: new Date().toISOString(),
    };

    // 先写出密文，再验证能解回来，最后才删明文
    const encEntries = encryptPayload(legacyEntries, key);
    const encSecrets = encryptPayload(legacySecrets, key);
    const rtE = JSON.stringify(decryptPayload(encEntries, key));
    const rtS = JSON.stringify(decryptPayload(encSecrets, key));
    if (rtE !== JSON.stringify(legacyEntries) || rtS !== JSON.stringify(legacySecrets)) {
      return json(res, 500, { error: '数据加密自检失败，已中止（原文件没有删除）' });
    }
    const tmpE = ENTRIES_FILE + '.tmp';
    const tmpS = SECRETS_FILE + '.tmp';
    await writeFile(tmpE, JSON.stringify(encEntries), 'utf8');
    await writeFile(tmpS, JSON.stringify(encSecrets), 'utf8');
    await rename(tmpE, ENTRIES_FILE);
    await rename(tmpS, SECRETS_FILE);
    await writeFile(AUTH_FILE, JSON.stringify(meta, null, 2), 'utf8');
    await unlink(LEGACY_ENTRIES).catch(() => {});
    await unlink(LEGACY_SECRETS).catch(() => {});

    authMeta = meta;
    dataKey = key;
    entries = legacyEntries;
    secrets = legacySecrets;
    const token = issueToken();
    log('已设置密码，数据已加密；迁移经历', String(entries.length), '条、密钥/网址', String(secrets.length), '条');
    return json(res, 200, { token, migrated: entries.length + secrets.length });
  }

  if (p === '/api/auth/login' && req.method === 'POST') {
    if (!authMeta) return json(res, 400, { error: '还没有设置密码' });
    if (Date.now() < loginLockUntil) {
      const wait = Math.ceil((loginLockUntil - Date.now()) / 1000);
      return json(res, 429, { error: `尝试次数太多，请 ${wait} 秒后再试` });
    }
    const b = await readBody(req);
    const password = String(b.password || '');
    let key = null;
    try {
      key = unwrapKey(authMeta.pwWrap, deriveKey(password, authMeta.salt));
    } catch {
      key = null;
    }
    if (!key) {
      loginFails += 1;
      if (loginFails >= 5) {
        loginLockUntil = Date.now() + 30 * 1000;
        loginFails = 0;
        log('密码连续错误，锁定 30 秒');
      }
      return json(res, 401, { error: '密码不对' });
    }
    loginFails = 0;
    await unlockWith(key);
    const token = issueToken();
    return json(res, 200, { token });
  }

  if (p === '/api/auth/recover' && req.method === 'POST') {
    if (!authMeta) return json(res, 400, { error: '还没有设置密码' });
    const b = await readBody(req);
    const answer = normalizeAnswer(b.answer);
    const newPassword = String(b.newPassword || '');
    if (newPassword.length < 6) return json(res, 400, { error: '新密码至少 6 位' });
    let key = null;
    try {
      key = unwrapKey(authMeta.ansWrap, deriveKey(answer, authMeta.answerSalt));
    } catch {
      key = null;
    }
    if (!key) {
      loginFails += 1;
      if (loginFails >= 5) {
        loginLockUntil = Date.now() + 60 * 1000;
        loginFails = 0;
      }
      return json(res, 401, { error: '答案不对' });
    }
    loginFails = 0;
    const salt = randomBytes(16).toString('base64');
    const pwWrap = wrapKey(key, deriveKey(newPassword, salt));
    // 用新密码重新包一层（答案那一层保持不变）
    authMeta = { ...authMeta, salt, pwWrap, passwordChangedAt: new Date().toISOString() };
    await writeFile(AUTH_FILE, JSON.stringify(authMeta, null, 2), 'utf8');
    await unlockWith(key);
    const token = issueToken();
    log('已通过二级问题重设密码');
    return json(res, 200, { token });
  }

  if (p === '/api/auth/logout' && req.method === 'POST') {
    sessions.delete(tokenOf(req));
    return json(res, 200, { ok: true });
  }

  if (p === '/api/auth/change-password' && req.method === 'POST') {
    if (!isAuthed(req)) return json(res, 401, { error: '需要先登录', needAuth: true });
    const b = await readBody(req);
    const oldPw = String(b.oldPassword || '');
    const newPw = String(b.newPassword || '');
    if (newPw.length < 6) return json(res, 400, { error: '新密码至少 6 位' });
    let key = null;
    try {
      key = unwrapKey(authMeta.pwWrap, deriveKey(oldPw, authMeta.salt));
    } catch {
      key = null;
    }
    if (!key) return json(res, 400, { error: '当前密码不对' });
    const salt = randomBytes(16).toString('base64');
    authMeta = {
      ...authMeta,
      salt,
      pwWrap: wrapKey(key, deriveKey(newPw, salt)),
      passwordChangedAt: new Date().toISOString(),
    };
    await writeFile(AUTH_FILE, JSON.stringify(authMeta, null, 2), 'utf8');
    log('密码已修改');
    return json(res, 200, { ok: true });
  }

  return json(res, 404, { error: '接口不存在' });
}

/* -------------------------------- 静态文件 -------------------------------- */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

async function serveFile(res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  try {
    const data = await readFile(filePath);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' || ext === '.js' || ext === '.css' ? 'no-store' : 'public, max-age=3600',
      'Content-Length': data.length,
    });
    res.end(data);
    return true;
  } catch {
    return false;
  }
}

/* ------------------------------- 导出 Markdown ------------------------------ */

const SECTION_NAMES = {
  project: '项目经历',
  intern: '实习 / 工作',
  award: '竞赛获奖',
  skill: '技能 / 证书',
  campus: '校园活动',
  other: '其他记录',
};

function periodText(e) {
  const fmt = (d) => (d ? d.replace('-', '.') : '');
  if (!e.startDate && !e.endDate) return '时间未填';
  return `${fmt(e.startDate) || '—'} – ${fmt(e.endDate) || '至今'}`;
}

function sortForExport(list) {
  return [...list].sort((a, b) => {
    const si = SECTIONS.indexOf(a.section) - SECTIONS.indexOf(b.section);
    if (si !== 0) return si;
    return (b.startDate || '').localeCompare(a.startDate || '') || (b.updatedAt || '').localeCompare(a.updatedAt || '');
  });
}

function exportMarkdown() {
  const list = sortForExport(entries.filter((e) => !e.deletedAt));
  const out = [];
  out.push('# 我的大学经历');
  out.push('');
  out.push(`> 导出于 ${new Date().toLocaleString('zh-CN')} · 共 ${list.length} 条`);
  out.push('> 照片原件在 我的记事本/data/photos/ 目录下，下面的图片路径相对于记事本文件夹。');
  out.push('');
  for (const sec of SECTIONS) {
    const group = list.filter((e) => e.section === sec);
    if (!group.length) continue;
    out.push(`## ${SECTION_NAMES[sec]}`);
    out.push('');
    for (const e of group) {
      out.push(`### ${e.starred ? '★ ' : ''}${e.title || '（未命名）'}`);
      out.push('');
      out.push(`- 时间：${periodText(e)}`);
      if (e.role) out.push(`- 单位 / 角色：${e.role}`);
      if (e.tags.length) out.push(`- 标签：${e.tags.join(' / ')}`);
      if (e.resumeLine) out.push(`- 简历一句话：${e.resumeLine}`);
      if (e.files && e.files.length) out.push(`- 附件：${e.files.map((f) => f.name).join(' / ')}`);
      out.push('');
      if (e.content) {
        out.push(e.content);
        out.push('');
      }
      if (e.photos.length) {
        for (const p of e.photos) out.push(`![](photos/${p.file})`);
        out.push('');
      }
    }
  }

  // 生活记录单独一节（不进简历素材）
  const life = list.filter((e) => e.section === 'life');
  if (life.length) {
    out.push('## 生活记录');
    out.push('');
    for (const e of life) {
      const cat = lifeCategories.find((c) => c.id === e.categoryId);
      out.push(`### ${e.title || '（未命名）'}`);
      out.push('');
      out.push(`- 日期：${(e.startDate || '').replace('-', '.') || '未填'}`);
      if (cat) out.push(`- 分类：${cat.name}`);
      if (e.tags.length) out.push(`- 标签：${e.tags.join(' / ')}`);
      if (e.files && e.files.length) out.push(`- 附件：${e.files.map((f) => f.name).join(' / ')}`);
      out.push('');
      if (e.content) {
        out.push(e.content);
        out.push('');
      }
      for (const p of e.photos || []) out.push(`![](photos/${p.file})`);
      if (e.photos && e.photos.length) out.push('');
    }
  }
  return out.join('\n');
}

function exportResume() {
  const list = sortForExport(entries.filter((e) => !e.deletedAt));
  const out = ['# 简历素材（可直接取用）', '', `> 导出于 ${new Date().toLocaleString('zh-CN')}`, ''];
  for (const sec of SECTIONS) {
    const group = list.filter((e) => e.section === sec);
    if (!group.length) continue;
    out.push(`## ${SECTION_NAMES[sec]}`);
    for (const e of group) {
      const line = (e.resumeLine || e.title || '').replace(/\s+/g, ' ').trim();
      if (!line) continue;
      out.push(`- ${line}（${periodText(e)}${e.role ? '，' + e.role : ''}）`);
    }
    out.push('');
  }
  return out.join('\n');
}

function download(res, filename, text, mime = 'text/markdown; charset=utf-8') {
  const buf = Buffer.from(text, 'utf8');
  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Disposition': `attachment; filename="export.md"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    'Content-Length': buf.length,
    'Cache-Control': 'no-store',
  });
  res.end(buf);
}

/* -------------------------------- 图片上传 -------------------------------- */

const IMG_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/;

async function handlePhotoUpload(req, res) {
  const body = await readBody(req, 40 * 1024 * 1024);
  const m = IMG_RE.exec(String(body.dataUrl || ''));
  if (!m) return json(res, 400, { error: '只支持 png / jpg / webp / gif 图片' });
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
  const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
  if (buf.length > 35 * 1024 * 1024) return json(res, 413, { error: '单张图片不能超过 35MB' });
  const file = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
  await writeFile(path.join(PHOTO_DIR, file), buf);
  log('图片已保存', file, `${(buf.length / 1024).toFixed(0)}KB`);
  return json(res, 200, { file, name: body.name || file, url: `/photos/${file}` });
}

/* --------------------------------- 路由 ---------------------------------- */

const PUBLIC_ROUTES = new Set([
  '/api/ping',
  '/api/auth/status',
  '/api/auth/setup',
  '/api/auth/login',
  '/api/auth/recover',
  '/api/auth/question',
  '/api/auth/logout',
]);

async function handleApi(req, res, url) {
  const p = url.pathname;

  if (p.startsWith('/api/auth/')) return handleAuth(req, res, p);

  if (p === '/api/ping') return json(res, 200, { app: 'dx-notepad', ok: true, locked: !dataKey });

  // 附件下载：<a>/地址栏发不了自定义头，所以允许用 ?token= 传会话
  const dlMatch = /^\/api\/files\/(.+)$/.exec(p);
  if (dlMatch && req.method === 'GET') {
    const qt = url.searchParams.get('token') || '';
    const ok = !!dataKey && (isAuthed(req) || (qt && sessions.has(qt) && sessions.get(qt) > Date.now()));
    if (!ok) return json(res, 401, { error: '需要先输入密码', needAuth: true });
    const name = safeDecode(dlMatch[1]);
    if (!isSafeName(name)) return json(res, 400, { error: '非法文件名' });
    const fp = path.join(FILE_DIR, name);
    if (!existsSync(fp)) return json(res, 404, { error: '附件不存在' });
    try {
      const plain = openBuffer(await readFile(fp), dataKey);
      const owner = entries.find((e) => (e.files || []).some((f) => f.file === name));
      const meta = owner ? owner.files.find((f) => f.file === name) : null;
      const dlName = (meta && meta.name) || name.replace(/\.bin$/, '');
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="download"; filename*=UTF-8''${encodeURIComponent(dlName)}`,
        'Content-Length': plain.length,
        'Cache-Control': 'no-store',
      });
      res.end(plain);
    } catch (e) {
      log('附件解密失败：', name.slice(0, 10), String((e && e.message) || e));
      return json(res, 500, { error: '附件解密失败' });
    }
    return;
  }

  if (!PUBLIC_ROUTES.has(p) && !isAuthed(req)) {
    return json(res, 401, { error: '需要先输入密码', needAuth: true });
  }

  if (p === '/api/state' && req.method === 'GET') {
    await purgeOldTrash();
    return json(res, 200, { entries, secrets, lifeCategories, now: new Date().toISOString() });
  }

  if (p === '/api/entries' && req.method === 'POST') {
    const body = await readBody(req);
    const entry = pickEntry(body);
    entries.push(entry);
    await saveEntries();
    log('新建条目', entry.id.slice(0, 8), entry.section);
    return json(res, 200, { entry });
  }

  const entryMatch = /^\/api\/entries\/([\w-]+)$/.exec(p);
  if (entryMatch) {
    const id = entryMatch[1];
    const idx = entries.findIndex((e) => e.id === id);
    if (req.method === 'PUT') {
      if (idx < 0) return json(res, 404, { error: '条目不存在' });
      const body = await readBody(req);
      const merged = pickEntry(body, entries[idx]);
      entries[idx] = merged;
      await saveEntries();
      return json(res, 200, { entry: merged });
    }
    if (req.method === 'DELETE') {
      // 空草稿之类需要直接彻底删除的，用 ?purge=1
      if (url.searchParams.get('purge') === '1') {
        if (idx >= 0) {
          const removed = entries.splice(idx, 1)[0];
          await saveEntries();
          await removeEntryFiles(removed);
        }
        return json(res, 200, { ok: true });
      }
      // 软删除：先放进「最近删除」，30 天内可恢复
      if (idx >= 0 && !entries[idx].deletedAt) {
        entries[idx] = { ...entries[idx], deletedAt: new Date().toISOString() };
        await saveEntries();
        log('条目移入最近删除', entries[idx].id.slice(0, 8));
        return json(res, 200, { entry: entries[idx], trashed: true });
      }
      return json(res, 200, { ok: true });
    }
  }

  // 最近删除：恢复 / 彻底删除
  if (p === '/api/trash/restore' && req.method === 'POST') {
    const b = await readBody(req);
    const kind = b.type === 'secret' ? 'secret' : 'entry';
    const list = kind === 'secret' ? secrets : entries;
    const i = list.findIndex((x) => x.id === b.id);
    if (i < 0) return json(res, 404, { error: '记录不存在' });
    const { deletedAt, ...rest } = list[i];
    list[i] = { ...rest, updatedAt: new Date().toISOString() };
    if (kind === 'secret') await saveSecrets();
    else await saveEntries();
    log('从最近删除恢复', kind, String(b.id).slice(0, 8));
    return json(res, 200, { ok: true, item: list[i] });
  }

  if (p === '/api/trash/purge' && req.method === 'POST') {
    const b = await readBody(req);
    const kind = b.type === 'secret' ? 'secret' : 'entry';
    const list = kind === 'secret' ? secrets : entries;
    const i = list.findIndex((x) => x.id === b.id);
    if (i < 0) return json(res, 404, { error: '记录不存在' });
    const removed = list.splice(i, 1)[0];
    if (kind === 'secret') await saveSecrets();
    else await saveEntries();
    if (kind === 'entry') await removeEntryFiles(removed);
    log('彻底删除', kind, String(b.id).slice(0, 8));
    return json(res, 200, { ok: true });
  }

  if (p === '/api/secrets' && req.method === 'POST') {
    const body = await readBody(req);
    const secret = pickSecret(body);
    secrets.push(secret);
    await saveSecrets();
    log('新建密钥/网址', secret.id.slice(0, 8), secret.kind);
    return json(res, 200, { secret });
  }

  const secretMatch = /^\/api\/secrets\/([\w-]+)$/.exec(p);
  if (secretMatch) {
    const id = secretMatch[1];
    const idx = secrets.findIndex((s) => s.id === id);
    if (req.method === 'PUT') {
      if (idx < 0) return json(res, 404, { error: '记录不存在' });
      const body = await readBody(req);
      const merged = pickSecret(body, secrets[idx]);
      secrets[idx] = merged;
      await saveSecrets();
      return json(res, 200, { secret: merged });
    }
    if (req.method === 'DELETE') {
      // 软删除：密钥也进「最近删除」
      if (idx >= 0 && !secrets[idx].deletedAt) {
        secrets[idx] = { ...secrets[idx], deletedAt: new Date().toISOString() };
        await saveSecrets();
        log('密钥移入最近删除', secrets[idx].id.slice(0, 8));
        return json(res, 200, { secret: secrets[idx], trashed: true });
      }
      return json(res, 200, { ok: true });
    }
  }

  // 生活记录的分类：用户自建
  if (p === '/api/life/categories' && req.method === 'POST') {
    const b = await readBody(req);
    const name = str(b.name, 30).trim();
    if (!name) return json(res, 400, { error: '分类名不能为空' });
    if (lifeCategories.some((c) => c.name === name)) return json(res, 400, { error: '已经有同名分类了' });
    if (lifeCategories.length >= 40) return json(res, 400, { error: '分类太多了（最多 40 个）' });
    const cat = { id: randomUUID(), name };
    lifeCategories.push(cat);
    await saveLife();
    log('新建生活分类', String(lifeCategories.length));
    return json(res, 200, { category: cat, lifeCategories });
  }

  const catMatch = /^\/api\/life\/categories\/([\w-]+)$/.exec(p);
  if (catMatch) {
    const id = catMatch[1];
    const idx = lifeCategories.findIndex((c) => c.id === id);
    if (idx < 0) return json(res, 404, { error: '分类不存在' });
    if (req.method === 'PUT') {
      const b = await readBody(req);
      const name = str(b.name, 30).trim();
      if (!name) return json(res, 400, { error: '分类名不能为空' });
      if (lifeCategories.some((c) => c.name === name && c.id !== id)) return json(res, 400, { error: '已经有同名分类了' });
      lifeCategories[idx] = { ...lifeCategories[idx], name };
      await saveLife();
      return json(res, 200, { lifeCategories });
    }
    if (req.method === 'DELETE') {
      lifeCategories.splice(idx, 1);
      await saveLife();
      // 这个分类下的记录变成「未分类」，不连带删除
      let changed = false;
      for (const e of entries) {
        if (e.categoryId === id) {
          e.categoryId = '';
          changed = true;
        }
      }
      if (changed) await saveEntries();
      log('删除生活分类', String(lifeCategories.length));
      return json(res, 200, { ok: true, lifeCategories });
    }
  }

  if (p === '/api/files' && req.method === 'POST') {
    const body = await readBody(req, 45 * 1024 * 1024);
    const buf = Buffer.from(String(body.data || ''), 'base64');
    if (!buf.length) return json(res, 400, { error: '文件是空的' });
    if (buf.length > 30 * 1024 * 1024) return json(res, 413, { error: '单个附件不能超过 30MB' });
    const file = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}.bin`;
    await writeFile(path.join(FILE_DIR, file), sealBuffer(buf, dataKey));
    log('附件已保存', `${(buf.length / 1024).toFixed(0)}KB`);
    return json(res, 200, { file, name: String(body.name || '附件').slice(0, 200), size: buf.length });
  }

  const fileMatch = /^\/api\/files\/(.+)$/.exec(p);
  if (fileMatch && req.method === 'DELETE') {
    const name = safeDecode(fileMatch[1]);
    if (!isSafeName(name)) return json(res, 400, { error: '非法文件名' });
    await unlink(path.join(FILE_DIR, name)).catch(() => {});
    return json(res, 200, { ok: true });
  }

  if (p === '/api/photos' && req.method === 'POST') return handlePhotoUpload(req, res);

  const photoMatch = /^\/api\/photos\/(.+)$/.exec(p);
  if (photoMatch && req.method === 'DELETE') {
    const name = safeDecode(photoMatch[1]);
    if (!isSafeName(name)) return json(res, 400, { error: '非法文件名' });
    await unlink(path.join(PHOTO_DIR, name)).catch(() => {});
    return json(res, 200, { ok: true });
  }

  if (p === '/api/export') {
    const kind = url.searchParams.get('kind') || 'md';
    const stamp = new Date().toISOString().slice(0, 10);
    if (kind === 'resume') return download(res, `简历素材_${stamp}.md`, exportResume());
    if (kind === 'backup') {
      const payload = JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), entries, secrets }, null, 2);
      return download(res, `记事本备份_${stamp}.json`, payload, 'application/json; charset=utf-8');
    }
    return download(res, `我的大学经历_${stamp}.md`, exportMarkdown());
  }

  if (p === '/api/shutdown' && req.method === 'POST') {
    json(res, 200, { ok: true });
    log('收到退出请求，服务停止');
    setTimeout(() => process.exit(0), 150);
    return;
  }

  return json(res, 404, { error: '接口不存在' });
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);

    if (url.pathname.startsWith('/photos/')) {
      // 照片不加密，但只在服务运行期间可访问
      const name = safeDecode(url.pathname.slice('/photos/'.length));
      if (!isSafeName(name)) return json(res, 400, { error: '非法文件名' });
      if (await serveFile(res, path.join(PHOTO_DIR, name))) return;
      return json(res, 404, { error: '照片不存在' });
    }

    const rel = url.pathname === '/' ? 'index.html' : safeDecode(url.pathname).replace(/^\/+/, '');
    const target = path.resolve(PUBLIC_DIR, rel);
    if (!target.startsWith(PUBLIC_DIR)) return json(res, 403, { error: '禁止访问' });
    if (!existsSync(target)) {
      if (await serveFile(res, path.join(PUBLIC_DIR, 'index.html'))) return;
      return json(res, 404, { error: '页面不存在' });
    }
    if (await serveFile(res, target)) return;
    return json(res, 404, { error: '读取失败' });
  } catch (err) {
    log('请求出错', req.method, url.pathname, String(err && err.message));
    json(res, 500, { error: String((err && err.message) || err) });
  }
});

/* ---------------------------- 每日快照（密文） ---------------------------- */

async function dailySnapshot() {
  try {
    if (!existsSync(ENTRIES_FILE)) return;
    const dir = path.join(DATA_DIR, 'backups');
    await mkdir(dir, { recursive: true });
    const stamp = new Date().toISOString().slice(0, 10);
    const copied = [];

    for (const name of ['entries', 'secrets', 'life']) {
      const src = path.join(DATA_DIR, `${name}.enc`);
      if (!existsSync(src)) continue;
      const dst = path.join(dir, `${name}-${stamp}.enc`);
      if (!existsSync(dst)) await copyFile(src, dst);
      copied.push(dst);
    }
    // auth.json 里存着被密码包裹的密钥，没有它快照就成了无法解密的乱码，必须一起备份
    if (existsSync(AUTH_FILE)) {
      const dst = path.join(dir, `auth-${stamp}.json`);
      if (!existsSync(dst)) await copyFile(AUTH_FILE, dst);
      copied.push(dst);
    }

    // 结构自检：确认每个副本都还是完整的 JSON 信封
    for (const f of copied) {
      try {
        const obj = JSON.parse(await readFile(f, 'utf8'));
        const base = path.basename(f);
        const ok =
          /^auth-/.test(base)
            ? !!(obj && obj.pwWrap && obj.ansWrap && obj.salt)
            : !!(obj && obj.v === 1 && obj.iv && obj.tag && obj.data);
        if (!ok) log('快照自检异常（结构不完整）：', base);
      } catch {
        log('快照自检异常（无法读取）：', path.basename(f));
      }
    }

    const all = (await readdir(dir)).filter((n) => /^(entries|secrets|auth)-\d{4}-\d{2}-\d{2}\.(enc|json)$/.test(n)).sort();
    const days = [...new Set(all.map((n) => n.slice(n.length - 15, n.length - 5)))].sort();
    for (const d of days.slice(0, Math.max(0, days.length - 10))) {
      for (const n of all.filter((x) => x.includes(d))) await unlink(path.join(dir, n)).catch(() => {});
    }
  } catch (err) {
    log('快照失败：', String((err && err.message) || err));
  }
}

/* ------------------------------ 休眠自动退出 ------------------------------ */

// 纯墙钟判断：定时器每 5 秒跑一次，如果某次发现"距上次已经过去 20 秒以上"，
// 说明进程在这段时间里没被调度（电脑休眠/挂起），立刻退出并清掉内存中的密钥。
function startSleepWatch() {
  let lastTick = Date.now();
  setInterval(() => {
    const now = Date.now();
    const gap = now - lastTick;
    lastTick = now;
    if (gap > 20000 || gap < -10000) {
      log('检测到电脑休眠/时钟跳变，自动退出（内存中的密钥一并清除）');
      lock();
      process.exit(0);
    }
  }, 5000).unref();
}

/* ------------------------------ 启动 / 单实例 ------------------------------ */

async function isOurServer(port) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/ping`, { signal: AbortSignal.timeout(900) });
    const j = await r.json();
    return j && j.app === 'dx-notepad';
  } catch {
    return false;
  }
}

function openBrowser(port) {
  const url = `http://127.0.0.1:${port}/`;
  log('请求打开浏览器：', url);
  const fallback = () => {
    try {
      const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer.exe' : 'xdg-open';
      spawn(cmd, [url], { detached: true, stdio: 'ignore' }).unref();
      log('已改用系统默认方式打开');
    } catch (e) {
      log('打开浏览器失败：', String(e && e.message));
    }
  };
  try {
    if (process.platform === 'win32') {
      const child = spawn('cmd', ['/c', 'start', '""', url], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        windowsVerbatimArguments: true,
      });
      child.on('error', (e) => {
        log('用 cmd 打开浏览器失败：', String(e && e.message));
        fallback();
      });
      child.unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).on('error', fallback).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).on('error', fallback).unref();
    }
  } catch (e) {
    log('spawn 失败：', String(e && e.message));
    fallback();
  }
}

function listen(port) {
  return new Promise((resolve, reject) => {
    const onError = (e) => {
      server.removeListener('error', onError);
      reject(e);
    };
    server.once('error', onError);
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', onError);
      resolve();
    });
  });
}

async function main() {
  await mkdir(DATA_DIR, { recursive: true });
  await mkdir(PHOTO_DIR, { recursive: true });
  await mkdir(FILE_DIR, { recursive: true });
  try {
    authMeta = JSON.parse(await readFile(AUTH_FILE, 'utf8'));
  } catch {
    authMeta = null;
  }
  log('启动记事本服务，数据目录：', DATA_DIR, authMeta ? '（已加密，等待解锁）' : '（尚未设置密码）');
  await cleanupLegacyPlaintext();

  let port = PORT_BASE;
  for (let i = 0; i < 12; i++) {
    try {
      await listen(port);
      break;
    } catch (err) {
      if (err.code === 'EADDRINUSE') {
        if (await isOurServer(port)) {
          log('已有实例在运行，端口', String(port));
          if (OPEN_BROWSER) openBrowser(port);
          process.exit(0);
        }
        port += 1;
        continue;
      }
      throw err;
    }
  }

  log('已就绪：', `http://127.0.0.1:${port}/`);
  try {
    await writeFile(path.join(DATA_DIR, '.port'), String(port), 'utf8');
  } catch (e) {
    log('写端口文件失败：', String(e && e.message));
  }
  startSleepWatch();
  await dailySnapshot();
  if (OPEN_BROWSER) openBrowser(port);
}

main().catch((err) => {
  log('启动失败：', String((err && err.stack) || err));
  console.error(err);
  process.exit(1);
});
