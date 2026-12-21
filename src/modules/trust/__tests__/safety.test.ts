import { describe, expect, it } from 'vitest';
import { BLOCKED_TERMS, describeScan, maskContact, scanText } from '../safety';

/**
 * 发布前的本地内容安全扫描。这一层是「提示 + 建议阻止」，不是审核系统，
 * 用例要锁住的是：高危词真的拦得住、联系方式真的提示得出来、脱敏不会把号码原样留下。
 */
describe('scanText：高危词', () => {
  it('命中高危词即列入 blocked', () => {
    expect(scanText('有没有人代考英语').blocked).toContain('代考');
    expect(scanText('刷单兼职日结').blocked).toContain('刷单');
    expect(scanText('校园贷免抵押').blocked).toContain('校园贷');
    expect(scanText('出售答案，考前联系').blocked).toContain('出售答案');
  });

  it('每个内置高危词都能被自己命中（防止词表写错或被误删）', () => {
    BLOCKED_TERMS.forEach((term) => {
      expect(scanText(`这是一条包含${term}的测试文本`).blocked).toContain(term);
    });
  });

  it('同一段文本命中多个词时全部列出，且同一个词不重复', () => {
    const result = scanText('代考替考代考，顺便刷单');
    expect(result.blocked).toEqual(['代考', '替考', '刷单']);
  });

  it('正常互助内容不误伤', () => {
    const result = scanText('周三下午一起去图书馆自习，帮忙占个座');
    expect(result.blocked).toEqual([]);
    expect(result.warns).toEqual([]);
  });

  it('非字符串输入按空文本处理，不抛错', () => {
    // @ts-expect-error 故意传非法类型，验证界面拿到脏数据时不会崩
    expect(scanText(undefined)).toEqual({ blocked: [], warns: [] });
    // @ts-expect-error 同上
    expect(scanText(null).blocked).toEqual([]);
  });
});

describe('scanText：联系方式与金额提示', () => {
  it('手机号与 QQ 号都会被提示', () => {
    expect(scanText('有意者联系 13812341234').warns).toContain('手机号');
    expect(scanText('加我 123456 详聊').warns).toContain('QQ 号');
  });

  it('微信号的多种写法都能识别，大小写不敏感', () => {
    expect(scanText('加微信详聊').warns).toContain('微信号');
    expect(scanText('加 V X：abc').warns).toContain('微信号');
    expect(scanText('WEIXIN 同号').warns).toContain('微信号');
    expect(scanText('薇信联系').warns).toContain('微信号');
  });

  it('二维码、转账类要求、红包与押金分别提示', () => {
    expect(scanText('扫图中二维码报名').warns).toContain('二维码');
    expect(scanText('先转账 50 元占位').warns).toContain('转账要求');
    expect(scanText('可以汇款').warns).toContain('转账要求');
    expect(scanText('支持代付').warns).toContain('转账要求');
    expect(scanText('发红包答谢').warns).toContain('红包诱导');
    expect(scanText('需要交押金').warns).toContain('押金要求');
  });

  it('同类提示只出现一次', () => {
    const warns = scanText('先转账再汇款，转账确认').warns;
    expect(warns.filter((item) => item === '转账要求')).toHaveLength(1);
  });

  it('纯文字描述金额不会触发联系方式提示', () => {
    expect(scanText('帮忙取快递，报酬十元').warns).toEqual([]);
  });
});

describe('maskContact：联系方式脱敏', () => {
  it('手机号脱敏为前 3 后 4', () => {
    expect(maskContact('13812341234')).toBe('138****1234');
    expect(maskContact('联系 13812341234 谢谢')).toBe('联系 138****1234 谢谢');
  });

  it('多个手机号一并脱敏', () => {
    expect(maskContact('13812341234 或 15987654321')).toBe('138****1234 或 159****4321');
  });

  it('QQ 号只保留首尾各两位', () => {
    expect(maskContact('123456')).toBe('12**56');
    expect(maskContact('12345')).toBe('12*45');
    expect(maskContact('1234567890')).toBe('12******90');
  });

  it('四位以内的数字不动（不是联系方式）', () => {
    expect(maskContact('三楼 1234 教室')).toBe('三楼 1234 教室');
  });

  it('空值与非字符串返回空串', () => {
    expect(maskContact('')).toBe('');
    // @ts-expect-error 故意传非法类型
    expect(maskContact(undefined)).toBe('');
    // @ts-expect-error 同上
    expect(maskContact(13812341234)).toBe('');
  });

  it('脱敏后不再被扫描出完整手机号', () => {
    const masked = maskContact('联系 13812341234');
    expect(masked).not.toContain('13812341234');
  });
});

describe('describeScan：面向用户的结论', () => {
  it('有高危词时明确说不能发布，最多列 3 个', () => {
    const text = describeScan(['代考', '替考'], []);
    expect(text).toContain('检测到高危内容');
    expect(text).toContain('代考、替考');
    expect(text).toContain('不能发布');
  });

  it('超过 3 个高危词时补「等 N 项」', () => {
    const text = describeScan(['代考', '替考', '刷单', '校园贷', '网贷'], []);
    expect(text).toContain('代考、替考、刷单');
    expect(text).toContain('等 5 项');
  });

  it('只有联系方式提示时说明未发现高危词', () => {
    const text = describeScan([], ['手机号', '微信号']);
    expect(text).toContain('未发现高危词');
    expect(text).toContain('手机号、微信号');
    expect(text).toContain('建议删去联系方式');
  });

  it('高危词优先于联系方式提示', () => {
    const text = describeScan(['代考'], ['手机号']);
    expect(text).toContain('检测到高危内容');
    expect(text).not.toContain('未发现高危词');
  });

  it('都干净时给出放行结论', () => {
    expect(describeScan([], [])).toBe('未发现高危词与联系方式风险，可以继续发布。');
  });
});
