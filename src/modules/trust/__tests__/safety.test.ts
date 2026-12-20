import { describe, expect, it } from 'vitest';
import { describeScan, maskContact, scanText } from '../safety';

describe('scanText', () => {
  it('命中高危词时进入 blocked', () => {
    const { blocked } = scanText('提供代考与出售答案服务');
    expect(blocked).toContain('代考');
    expect(blocked).toContain('出售答案');
  });

  it('识别手机号与微信号，但不拦截', () => {
    const { blocked, warns } = scanText('加我微信聊，手机 13812345678');
    expect(blocked).toEqual([]);
    expect(warns).toContain('手机号');
    expect(warns).toContain('微信号');
  });

  it('识别转账/押金类风险提示', () => {
    const { warns } = scanText('先转账 50 元押金，扫码进群');
    expect(warns).toContain('转账要求');
    expect(warns).toContain('押金要求');
  });

  it('正常内容无任何提示', () => {
    const { blocked, warns } = scanText('明天下课去图书馆占两个座位');
    expect(blocked).toEqual([]);
    expect(warns).toEqual([]);
  });

  it('非字符串输入按空串处理', () => {
    const { blocked, warns } = scanText(undefined as unknown as string);
    expect(blocked).toEqual([]);
    expect(warns).toEqual([]);
  });
});

describe('maskContact', () => {
  it('手机号保留前 3 后 4', () => {
    expect(maskContact('电话 13812345678')).toBe('电话 138****5678');
  });

  it('QQ 号保留首尾各两位', () => {
    expect(maskContact('QQ 123456789')).toBe('QQ 12*****89');
  });

  it('空值安全返回空串', () => {
    expect(maskContact('')).toBe('');
    expect(maskContact(undefined as unknown as string)).toBe('');
  });
});

describe('describeScan', () => {
  it('有高危词时给出阻止文案并列出前 3 项', () => {
    expect(describeScan(['代考', '刷单', '网贷', '私彩'], [])).toContain('检测到高危内容：代考、刷单、网贷 等 4 项');
  });

  it('仅有联系方式风险时给出建议文案', () => {
    expect(describeScan([], ['手机号', '微信号'])).toContain('未发现高危词，但检测到手机号、微信号');
  });

  it('全部干净时给出可以发布文案', () => {
    expect(describeScan([], [])).toBe('未发现高危词与联系方式风险，可以继续发布。');
  });
});
