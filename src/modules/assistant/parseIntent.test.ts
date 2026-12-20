import { describe, expect, it } from 'vitest';
import { parseIntent } from './parseIntent';

const NOW = new Date(2026, 11, 13, 10, 0, 0);
const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
const dayOffset = (n: number) => {
  const d = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + n);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

describe('parseIntent 一句话生成草稿', () => {
  it('空输入返回 null', () => {
    expect(parseIntent('   ', NOW)).toBeNull();
  });

  it('识别明天下午三点、图书馆、自习', () => {
    const r = parseIntent('明天下午三点去图书馆自习两小时', NOW)!;
    expect(r.date).toBe(dayOffset(1));
    expect(r.time).toBe('15:00');
    expect(r.category).toBe('学习成长');
    expect(r.location).toContain('图书馆');
    expect(r.notes.join()).toContain('明天');
  });

  it('识别今晚七点半与运动分类', () => {
    const r = parseIntent('今晚七点半去操场跑步', NOW)!;
    expect(r.date).toBe(dayOffset(0));
    expect(r.time).toBe('19:30');
    expect(r.category).toBe('运动游戏');
  });

  it('上午九点不倒扣 12 小时', () => {
    const r = parseIntent('明天上午九点去食堂吃饭', NOW)!;
    expect(r.time).toBe('09:00');
    expect(r.category).toBe('办事同行');
  });

  it('识别人数：三个人', () => {
    expect(parseIntent('后天下午两点去打球，三个人', NOW)!.total).toBe(3);
  });

  it('识别人数：3个人', () => {
    expect(parseIntent('今晚8:15去健身房 3个人', NOW)!.total).toBe(3);
    expect(parseIntent('今晚8:15去健身房 3个人', NOW)!.time).toBe('20:15');
  });

  it('无时间时用默认值并在备注说明', () => {
    const r = parseIntent('去菜市场买菜', NOW)!;
    expect(r.time).toBe('16:30');
    expect(r.notes.join()).toContain('默认值');
  });

  it('无地点时提示需要地图选点', () => {
    const r = parseIntent('明天下午去打球', NOW)!;
    expect(r.notes.join()).toContain('地图');
  });

  it('兼职关键词归入兼职协作', () => {
    expect(parseIntent('周末去做家教兼职', NOW)!.category).toBe('兼职协作');
  });

  it('帮我取快递归入跑腿互助', () => {
    const r = parseIntent('帮我取快递，送到宿舍楼下', NOW)!;
    expect(r.category).toBe('跑腿互助');
    expect(r.mode).toBe('帮个忙');
  });

  it('带饭、代取等说法也归入跑腿互助', () => {
    expect(parseIntent('中午帮我带饭到桂六', NOW)!.category).toBe('跑腿互助');
    expect(parseIntent('帮我代取一下外卖', NOW)!.category).toBe('跑腿互助');
  });

  it('一起办事的快递场景仍是办事同行', () => {
    expect(parseIntent('一起去快递站取件', NOW)!.category).toBe('办事同行');
  });

  it('标题去掉时间与人数词', () => {
    const r = parseIntent('明天下午三点去图书馆自习，两个人', NOW)!;
    expect(r.title).not.toContain('明天');
    expect(r.title).not.toContain('三点');
    expect(r.title.length).toBeLessThanOrEqual(24);
  });

  it('保留原话便于校对', () => {
    const text = '明天下午三点去图书馆自习两小时';
    expect(parseIntent(text, NOW)!.description).toContain(text);
  });
});
