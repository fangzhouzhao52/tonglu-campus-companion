/**
 * db.json 持久化层（带快照兜底与实例标识）。
 *
 * 设计：
 * - 全量数据放内存（db），每次变更后整体落盘；校园级数据量足够。
 * - 原子写：先写 <file>.<pid>.<ts>.tmp，再 rename 覆盖，避免写一半被读到。
 * - 多个写请求串行排队，避免同时写同一个 tmp 文件。
 * - 每次成功写 db.json 后，顺带写一份 db.snapshot.json（同样的原子写）。
 * - 启动时 db.json 缺失 / 损坏：优先用 db.snapshot.json 恢复，再写回 db.json；
 *   坏文件改名备份，实在救不回来才重建空库，进程不退出。
 * - 磁盘不可写（例如只读实例）时只警告一次，降级为纯内存运行，不崩进程。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

/** 数据目录（绝对路径）：平台产物目录每版重建，指向持久卷才真不丢 */
export const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
export const DB_FILE = path.join(DATA_DIR, 'db.json');
export const SNAPSHOT_FILE = path.join(DATA_DIR, 'db.snapshot.json');

const DB_VERSION = 1;

function nowIso() {
  return new Date().toISOString();
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function keepObjects(list) {
  return Array.isArray(list) ? list.filter(isPlainObject) : [];
}

/**
 * meta 归一化：instanceId 只在没有时生成（已有库沿用），createdAt 同理。
 * 客户端可以用 instanceId 变化来判断「服务端数据被重置过」。
 */
export function normalizeMeta(raw) {
  const meta = isPlainObject(raw) ? raw : {};
  return {
    instanceId:
      typeof meta.instanceId === 'string' && meta.instanceId ? meta.instanceId : crypto.randomUUID(),
    createdAt: typeof meta.createdAt === 'string' && meta.createdAt ? meta.createdAt : nowIso(),
    bootedAt: typeof meta.bootedAt === 'string' && meta.bootedAt ? meta.bootedAt : nowIso(),
    // token 是否已迁移为 SHA-256 摘要（见 auth.js migrateLegacyTokens）
    tokensHashed: meta.tokensHashed === true,
  };
}

function emptyDb() {
  return {
    version: DB_VERSION,
    meta: normalizeMeta(null),
    users: [],
    tokens: {},
    phoneChallenges: {},
    actions: [],
    threads: {},
    reports: [],
    // 信用扣分申诉：用户自助提交，处理在审计侧（见 handlers/appeals.js）
    appeals: [],
    credit: {},
    // Web Push 订阅（endpoint + keys + reminders），见 server/handlers/push.js
    pushSubscriptions: [],
  };
}

/** 把任意读到的内容矫正成合法结构，缺字段就补默认值 */
function normalizeDb(raw) {
  const db = emptyDb();
  if (!isPlainObject(raw)) return db;
  db.meta = normalizeMeta(raw.meta);
  db.users = keepObjects(raw.users);
  db.actions = keepObjects(raw.actions);
  db.reports = keepObjects(raw.reports);
  db.appeals = keepObjects(raw.appeals);
  db.pushSubscriptions = keepObjects(raw.pushSubscriptions);
  if (isPlainObject(raw.tokens)) db.tokens = raw.tokens;
  if (isPlainObject(raw.phoneChallenges)) db.phoneChallenges = raw.phoneChallenges;
  if (isPlainObject(raw.credit)) db.credit = raw.credit;
  if (isPlainObject(raw.threads)) {
    for (const [actionId, messages] of Object.entries(raw.threads)) {
      if (Array.isArray(messages)) db.threads[actionId] = keepObjects(messages);
    }
  }
  return db;
}

let db = emptyDb();
let saveChain = Promise.resolve();
const warnedMessages = new Set();

/** 当前数据（直接引用，改动后请调用 save()） */
export function data() {
  return db;
}

function warnOnce(message) {
  if (warnedMessages.has(message)) return;
  warnedMessages.add(message);
  console.warn(`[store] ${message}`);
}

async function writeAtomic(file, payload) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fsp.writeFile(tmp, payload, 'utf8');
    await fsp.rename(tmp, file);
  } catch (err) {
    try {
      await fsp.rm(tmp, { force: true });
    } catch {
      /* ignore */
    }
    throw err;
  }
}

async function persistNow() {
  const payload = JSON.stringify(db);
  await fsp.mkdir(DATA_DIR, { recursive: true });
  await writeAtomic(DB_FILE, payload);
  // 快照只是兜底，写失败不影响主流程
  try {
    await writeAtomic(SNAPSHOT_FILE, payload);
  } catch (err) {
    warnOnce(`写入快照 ${SNAPSHOT_FILE} 失败：${err.message}`);
  }
}

/**
 * 排队落盘。返回的 Promise 在本次写完成后 resolve，便于测试里等待。
 */
export function save() {
  saveChain = saveChain.then(() => persistNow()).catch((err) => {
    warnOnce(`写入 ${DB_FILE} 失败：${err.message}；数据暂时只保存在内存中`);
  });
  return saveChain;
}

/** 等待所有排队的写入完成 */
export function flush() {
  return saveChain;
}

/** 快照文件最后修改时间（ISO），没有快照则 null */
export function snapshotAt() {
  try {
    return fs.statSync(SNAPSHOT_FILE).mtime.toISOString();
  } catch {
    return null;
  }
}

function backupCorruptFile(reason) {
  const backupPath = `${DB_FILE}.corrupt-${Date.now()}`;
  try {
    fs.renameSync(DB_FILE, backupPath);
    console.warn(`[store] ${DB_FILE} 读取失败（${reason}），已备份为 ${path.basename(backupPath)}`);
  } catch (err) {
    console.warn(`[store] ${DB_FILE} 读取失败（${reason}），备份失败：${err.message}`);
  }
}

/**
 * 读一个库文件：成功返回 { db }，失败返回 { reason: 'missing' | 'error' | 'corrupt' }。
 */
function loadFrom(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    return { reason: err.code === 'ENOENT' ? 'missing' : 'error', message: err.message };
  }
  try {
    if (!raw.trim()) throw new Error('文件内容为空');
    return { db: normalizeDb(JSON.parse(raw)) };
  } catch (err) {
    return { reason: 'corrupt', message: err.message };
  }
}

/**
 * 启动时加载数据。同步读取，保证在开始监听之前内存状态就绪。
 * 顺序：db.json → db.snapshot.json → 空库；每次启动刷新 meta.bootedAt。
 */
export function init() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  } catch (err) {
    console.warn(`[store] 创建数据目录 ${DATA_DIR} 失败：${err.message}`);
  }

  const primary = loadFrom(DB_FILE);
  if (primary.db) {
    db = primary.db;
  } else {
    if (primary.reason === 'corrupt' || primary.reason === 'error') {
      console.warn(`[store] ${DB_FILE} 不可用（${primary.message}）`);
      backupCorruptFile(primary.message);
    }

    const snapshot = loadFrom(SNAPSHOT_FILE);
    if (snapshot.db) {
      db = snapshot.db;
      console.warn(`[store] 已从快照 ${path.basename(SNAPSHOT_FILE)} 恢复数据并写回 db.json`);
    } else {
      db = emptyDb();
    }
  }

  // 每次进程启动都刷新 bootedAt：这是「服务重启过」的信号，与 instanceId（数据身份）区分
  db.meta.bootedAt = nowIso();
  save();
  return db;
}
