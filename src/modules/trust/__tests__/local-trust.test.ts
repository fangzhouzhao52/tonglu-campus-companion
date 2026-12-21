import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LOCAL_DATA_PREFIX,
  TRUST_KEY,
  clearLocalData,
  collectLocalData,
  emptyTrust,
  loadTrust,
  resetTrust,
  saveTrust,
} from '../storage';
import { addReport, blockTarget, filterBlocked, isBlocked, listBlocked, listReports, unblockTarget } from '../report';
import { DEMO_INVITE_SAMPLES, maskCode, normalizeInviteCode, verifyInviteCode } from '../invite';
import { createMemoryStorage } from '../../../lib/__tests__/memoryStorage';

/**
 * 本机信任与合规数据：邀请码校验、举报记录、拉黑过滤、数据导出与清理。
 * 这一层全部只落在当前浏览器，测试要锁住两件事：
 * 1. 脏数据/隐私模式不会让调用方抛错（一律回退空结构）；
 * 2. 「我的数据」只动 tonglu- 前缀，不碰其它站点数据；完整邀请码不留存在本机。
 *
 * trust/storage.ts 走的是 window.localStorage，所以要 stub 一个 window。
 */
let storage: Storage;

beforeEach(() => {
  storage = createMemoryStorage();
  vi.stubGlobal('window', { localStorage: storage });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function writeRaw(value: unknown): void {
  storage.setItem(TRUST_KEY, typeof value === 'string' ? value : JSON.stringify(value));
}

describe('loadTrust / saveTrust：脏数据与不可用存储一律安全回退', () => {
  it('没有数据时返回空结构', () => {
    expect(loadTrust()).toEqual(emptyTrust());
  });

  it('存的不是 JSON、或顶层不是对象时回退空结构，不抛错', () => {
    writeRaw('这不是 JSON');
    expect(loadTrust()).toEqual(emptyTrust());

    writeRaw('[1,2,3]');
    expect(loadTrust()).toEqual(emptyTrust());

    writeRaw('null');
    expect(loadTrust()).toEqual(emptyTrust());
  });

  it('字段类型不对时逐项丢弃，合法的部分保留', () => {
    writeRaw({
      state: { verified: 'yes', school: 1, code: 'X', at: 'now' },
      reports: [{ id: 'r1' }, 'not-an-object', null],
      blocked: [{ id: 'b1' }, { id: 'b2', title: '广告卡' }, 42],
    });
    const snapshot = loadTrust();
    // state 缺字段/类型不对 → 整个丢弃
    expect(snapshot.state).toBeNull();
    // reason 不在白名单里 → 丢弃
    expect(snapshot.reports).toEqual([]);
    // 只保留同时有 id 与 title 的条目
    expect(snapshot.blocked).toEqual([{ id: 'b2', title: '广告卡' }]);
  });

  it('举报 reason 只接受白名单内的五个值', () => {
    writeRaw({
      reports: [
        { id: 'ok', target: 't', targetTitle: 'T', reason: 'fraud', detail: '', at: '2026-12-21T10:00:00.000Z' },
        { id: 'bad', target: 't', targetTitle: 'T', reason: 'unknown-reason', detail: '', at: '2026-12-21T10:00:00.000Z' },
      ],
    });
    expect(loadTrust().reports.map((item) => item.id)).toEqual(['ok']);
  });

  it('saveTrust 是合并写入，不会覆盖掉未提到的字段', () => {
    saveTrust({ state: { verified: true, school: '示范大学·东校区', code: 'TONG****', at: '2026-12-21T10:00:00.000Z' } });
    saveTrust({ blocked: [{ id: 'b1', title: '广告卡' }] });

    const snapshot = loadTrust();
    expect(snapshot.state?.school).toBe('示范大学·东校区');
    expect(snapshot.blocked).toHaveLength(1);
    expect(snapshot.version).toBe(1);
  });

  it('存储不可用（隐私模式抛错）时读写都不崩', () => {
    // 每个方法都抛错，模拟隐私模式下 localStorage 被完全禁用
    const denied = () => {
      throw new Error('SecurityError');
    };
    vi.stubGlobal('window', {
      localStorage: { length: 1, key: denied, getItem: denied, setItem: denied, removeItem: denied, clear: denied } as unknown as Storage,
    });

    expect(loadTrust()).toEqual(emptyTrust());
    // 写不进去时至少要把本次合并结果返回给界面，不能抛错
    expect(saveTrust({ blocked: [{ id: 'b1', title: 'x' }] })).toEqual({
      ...emptyTrust(),
      blocked: [{ id: 'b1', title: 'x' }],
    });
    expect(resetTrust()).toEqual(emptyTrust());
    expect(collectLocalData()).toEqual({});
    expect(clearLocalData()).toBe(0);
  });

  it('resetTrust 清空后回到初始状态', () => {
    saveTrust({ blocked: [{ id: 'b1', title: 'x' }] });
    expect(loadTrust().blocked).toHaveLength(1);
    resetTrust();
    expect(loadTrust()).toEqual(emptyTrust());
  });
});

describe('举报与拉黑：只留在本机，列表可过滤', () => {
  it('addReport 落盘，detail 去空白并截断到 200 字', () => {
    const record = addReport({
      target: 'act_1',
      targetTitle: '代取快递',
      reason: 'fraud',
      detail: `  ${'很长的说明'.repeat(60)}  `,
    });

    expect(record.id).toMatch(/^report-/);
    expect(record.detail).toHaveLength(200);
    expect(record.detail.startsWith('很长的说明')).toBe(true);
    expect(record.detail.endsWith(' ')).toBe(false);

    const stored = loadTrust().reports;
    expect(stored).toHaveLength(1);
    expect(stored[0].id).toBe(record.id);
  });

  it('每条举报 id 唯一，listReports 按时间倒序', async () => {
    const first = addReport({ target: 'a1', targetTitle: 'A', reason: 'spam', detail: '第一条' });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = addReport({ target: 'a2', targetTitle: 'B', reason: 'other', detail: '第二条' });

    expect(first.id).not.toBe(second.id);
    expect(listReports().map((item) => item.id)).toEqual([second.id, first.id]);
  });

  it('blockTarget 幂等，unblockTarget / isBlocked / listBlocked 一致', () => {
    blockTarget({ id: 'b1', title: '广告卡' });
    blockTarget({ id: 'b1', title: '广告卡（重复）' });
    expect(listBlocked()).toHaveLength(1);
    expect(isBlocked('b1')).toBe(true);
    expect(isBlocked('b2')).toBe(false);

    blockTarget({ id: 'b2', title: '骚扰卡' });
    // 新拉黑的排在前面，方便界面把最近处理的放在顶部
    expect(listBlocked().map((item) => item.id)).toEqual(['b2', 'b1']);

    expect(unblockTarget('b1').map((item) => item.id)).toEqual(['b2']);
    expect(isBlocked('b1')).toBe(false);
    // 拉黑一个不存在的 id 不应该报错，也不应该多出一条
    expect(unblockTarget('nobody')).toHaveLength(1);
  });

  it('filterBlocked 只剔除被拉黑的条目，其它原样保留', () => {
    blockTarget({ id: 'a2', title: 'B' });
    const items = [{ id: 'a1', title: 'A' }, { id: 'a2', title: 'B' }, { id: 'a3', title: 'C' }];
    expect(filterBlocked(items).map((item) => item.id)).toEqual(['a1', 'a3']);
    // 没有拉黑任何内容时不过滤
    resetTrust();
    expect(filterBlocked(items)).toHaveLength(3);
  });
});

describe('邀请码：本地校验，不留完整码', () => {
  it('normalizeInviteCode 去空白并转大写', () => {
    expect(normalizeInviteCode('  tong-lu-2026 ')).toBe('TONG-LU-2026');
    expect(normalizeInviteCode('to\tng\nlu')).toBe('TONGLU');
    expect(normalizeInviteCode('')).toBe('');
  });

  it('maskCode 只留前 4 位，短码全遮', () => {
    expect(maskCode('tong-lu-2026')).toBe('TONG****');
    expect(maskCode('LIBRARY-7F')).toBe('LIBR****');
    expect(maskCode('AB')).toBe('****');
    expect(maskCode('')).toBe('****');
  });

  it('内置演示码能通过校验，大小写与空格不影响', async () => {
    const result = await verifyInviteCode(' tong-lu-2026 ');
    expect(result).toEqual({ ok: true, school: '示范大学·东校区' });
  });

  it('每个内置演示码的摘要都对得上（防止词表与摘要脱节）', async () => {
    for (const sample of DEMO_INVITE_SAMPLES) {
      const result = await verifyInviteCode(sample.code);
      expect(result.ok, `${sample.code} 应该校验通过`).toBe(true);
      expect(result.school).toBe(sample.school);
    }
  });

  it('校验通过后本机只存掩码，不存完整邀请码', async () => {
    await verifyInviteCode('TONG-LU-2026');
    const state = loadTrust().state;
    expect(state?.verified).toBe(true);
    expect(state?.code).toBe('TONG****');
    expect(storage.getItem(TRUST_KEY)).not.toContain('TONG-LU-2026');
  });

  it('错误码、空值、长度与字符集不合法都给出明确原因', async () => {
    expect(await verifyInviteCode('')).toEqual({ ok: false, error: '请输入邀请码。' });
    expect((await verifyInviteCode('ABC')).error).toContain('6 到 20');
    expect((await verifyInviteCode('A'.repeat(21))).error).toContain('6 到 20');
    expect((await verifyInviteCode('TONG LU!')).error).toContain('只能包含字母、数字和短横线');
    expect((await verifyInviteCode('中文邀请码测试')).error).toContain('只能包含字母、数字和短横线');

    const wrong = await verifyInviteCode('NOT-A-REAL-CODE');
    expect(wrong.ok).toBe(false);
    expect(wrong.error).toContain('未通过本地校验');
    // 校验失败不应该写入任何已认证状态
    expect(loadTrust().state).toBeNull();
  });

  it('环境不支持 crypto.subtle 时明确说明原因，不会静默通过', async () => {
    vi.stubGlobal('crypto', undefined);
    const result = await verifyInviteCode('TONG-LU-2026');
    expect(result.ok).toBe(false);
    expect(result.error).toContain('不支持安全摘要校验');
    expect(loadTrust().state).toBeNull();
  });
});

describe('我的数据：只处理 tonglu- 前缀', () => {
  it('导出包含全部本站键，JSON 会被解析回对象', () => {
    storage.setItem(`${LOCAL_DATA_PREFIX}fulfillment-v1`, JSON.stringify({ version: 1, events: [] }));
    storage.setItem(`${LOCAL_DATA_PREFIX}plain`, 'raw-string');
    storage.setItem('other-site-key', JSON.stringify({ secret: 'not-mine' }));
    saveTrust({ blocked: [{ id: 'b1', title: 'x' }] });

    const exported = collectLocalData();
    expect(Object.keys(exported).sort()).toEqual([
      'tonglu-fulfillment-v1',
      'tonglu-plain',
      'tonglu-trust-v1',
    ]);
    expect(exported['tonglu-fulfillment-v1']).toEqual({ version: 1, events: [] });
    // 解析不出 JSON 的原样返回字符串
    expect(exported['tonglu-plain']).toBe('raw-string');
    expect(exported).not.toHaveProperty('other-site-key');
  });

  it('清理只删本站键，其它站点数据不动', () => {
    storage.setItem(`${LOCAL_DATA_PREFIX}a`, '1');
    storage.setItem(`${LOCAL_DATA_PREFIX}b`, '2');
    storage.setItem('other-site-key', 'keep-me');

    expect(clearLocalData()).toBe(2);
    expect(storage.getItem('other-site-key')).toBe('keep-me');
    expect(storage.getItem(`${LOCAL_DATA_PREFIX}a`)).toBeNull();
    expect(collectLocalData()).toEqual({});
    // 再清一次是 0，不报错
    expect(clearLocalData()).toBe(0);
  });
});
