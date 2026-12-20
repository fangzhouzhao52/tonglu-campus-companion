import { describe, expect, it } from 'vitest';
import { maskCode, normalizeInviteCode, verifyInviteCode } from '../invite';

describe('normalizeInviteCode', () => {
  it('去除所有空白并转为大写', () => {
    expect(normalizeInviteCode('  tong - lu - 2026 ')).toBe('TONG-LU-2026');
  });
});

describe('maskCode', () => {
  it('超过 4 位时只保留前 4 位', () => {
    expect(maskCode('TONG-LU-2026')).toBe('TONG****');
  });

  it('不足 4 位时全部遮蔽', () => {
    expect(maskCode('ABC')).toBe('****');
  });

  it('先规范化再遮蔽', () => {
    expect(maskCode(' campus-north ')).toBe('CAMP****');
  });
});

describe('verifyInviteCode', () => {
  it('空输入给出提示', async () => {
    const result = await verifyInviteCode('   ');
    expect(result.ok).toBe(false);
    expect(result.error).toBe('请输入邀请码。');
  });

  it('过短给出长度提示', async () => {
    const result = await verifyInviteCode('AB1');
    expect(result.ok).toBe(false);
    expect(result.error).toContain('6 到 20');
  });

  it('过长给出长度提示', async () => {
    const result = await verifyInviteCode('A'.repeat(21));
    expect(result.ok).toBe(false);
    expect(result.error).toContain('6 到 20');
  });

  it('含非法字符时提示字符范围', async () => {
    const result = await verifyInviteCode('AB@CDE');
    expect(result.ok).toBe(false);
    expect(result.error).toContain('只能包含字母、数字和短横线');
  });
});
