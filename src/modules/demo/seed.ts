/**
 * 评委演示数据：生成两张明确标注「示例」的行动卡。
 *
 * 这里只负责构造数据，不触碰网络与本机存储；写入服务器由 DemoPanel 调 saveAction 完成。
 * 卡片字段与 src/lib/types.ts 的 ActionItem 严格对齐，数值范围遵守 src/lib/validation.ts 的
 * sanitizeAction（total 2—5、current 1—total），避免服务端或本机清洗时被改写。
 */

import type { ActionItem } from '../../lib/types';

/** 单调递增序号：同一毫秒（更不用说同一秒）内连续调用也能拿到不同 id。 */
let sequence = 0;

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** 本地日期 YYYY-MM-DD，与 src/lib/utils.ts 的 localDateString 一致。 */
function localDate(now: Date, offsetDays: number): string {
  const date = new Date(now.getTime());
  date.setDate(date.getDate() + offsetDays);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function nextId(kind: string, now: Date): string {
  sequence += 1;
  return `demo-${kind}-${now.getTime()}-${sequence}`;
}

/**
 * 构造两张示例行动卡：
 * - 学习成长：图书馆自习，明天 19:00；
 * - 运动游戏：操场夜跑，后天 20:30。
 * 地点只写中性描述（图书馆南门 / 东操场），坐标取武汉市洪山区 114.364514/30.536243 附近的真实点位。
 */
export function buildDemoActions(now: Date = new Date()): ActionItem[] {
  return [
    {
      id: nextId('study', now),
      title: '示例｜图书馆自习，一起专注 90 分钟',
      description:
        '这是一张给评委演示用的示例行动卡：明天 19:00 在图书馆南门碰头，各自带上今晚要完成的一件事，安静专注 90 分钟，结束时报一句进度。不组团讨论，也不强制搭话。',
      category: '学习成长',
      date: localDate(now, 1),
      time: '19:00',
      location: '图书馆南门',
      locationPoint: { lng: 114.364512, lat: 30.536248, address: '武汉市洪山区 · 图书馆南门附近（示例坐标）' },
      meetingPoint: '图书馆南门闸机内侧，到了发一条消息',
      current: 1,
      total: 3,
      host: { name: '示例发起人', initials: '示', meta: '演示账号 · 示例数据' },
      mode: '一起学习',
      tags: ['示例数据', '安静专注', '90 分钟'],
      steps: [
        '18:55 在图书馆南门碰头，各自写下今晚要完成的一件事',
        '19:00—20:30 同一张桌子安静专注，不强制交流',
        '20:30 用一句话交换完成情况，然后各自离开',
      ],
      checklist: ['今晚要完成的一项任务', '电脑或纸笔', '校园卡与水杯'],
      accent: 'blue',
      joinStatus: 'host',
      userCreated: true,
    },
    {
      id: nextId('sport', now),
      title: '示例｜操场夜跑 3 公里，不拼配速',
      description:
        '这是一张给评委演示用的示例行动卡：后天 20:30 在东操场集合，以能聊天的速度跑 3 公里，可以走可以停，结束一起拉伸十分钟。仅用于演示，不是真实活动。',
      category: '运动游戏',
      date: localDate(now, 2),
      time: '20:30',
      location: '东操场',
      locationPoint: { lng: 114.365913, lat: 30.535147, address: '武汉市洪山区 · 东操场附近（示例坐标）' },
      meetingPoint: '东操场看台第一排灯柱下，穿一件亮色上衣',
      current: 2,
      total: 4,
      host: { name: '示例发起人', initials: '示', meta: '演示账号 · 示例数据' },
      mode: '互相提醒',
      tags: ['示例数据', '舒适配速', '可走可停'],
      steps: [
        '20:25 在看台灯柱下碰头，确认身体状态与退出方式',
        '20:30 热身后出发，以能聊天的速度完成 3 公里',
        '21:00 自愿拉伸，报平安后解散',
      ],
      checklist: ['舒适的运动鞋', '饮用水', '如有不适立即停止运动'],
      accent: 'lavender',
      joinStatus: 'host',
      userCreated: true,
    },
  ];
}
