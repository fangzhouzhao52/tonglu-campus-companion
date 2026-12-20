import type { Category } from '../../lib/types';

export type AssistantDraft = {
  title: string;
  description: string;
  category: Category;
  mode: string;
  date: string;
  time: string;
  total: number;
  location: string;
  notes: string[];
};

const CATEGORY_RULES: { category: Category; mode: string; words: string[] }[] = [
  { category: '学习成长', mode: '一起学', words: ['自习', '图书馆', '复习', '考研', '刷题', '作业', '背书', '上课', '听力', '实验'] },
  { category: '运动游戏', mode: '一起动', words: ['打球', '篮球', '足球', '羽毛球', '乒乓', '跑步', '夜跑', '健身', '游泳', '运动', '操场'] },
  { category: '兼职协作', mode: '一起干', words: ['兼职', '家教', '发传单', '搬东西', '实习', '宣讲', '招聘'] },
  { category: '安静陪伴', mode: '一起待着', words: ['散步', '遛弯', '喝咖啡', '聊天', '陪', '发呆', '晒太阳'] },
  { category: '跑腿互助', mode: '帮个忙', words: ['跑腿', '取快递', '帮我取', '帮取', '帮拿', '帮带', '代取', '代拿', '带饭', '取外卖', '送东西', '帮买'] },
  { category: '办事同行', mode: '一起办', words: ['买菜', '超市', '采购', '快递', '打印', '办证', '取件', '食堂', '吃饭', '医院', '体检'] },
];

function pad(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

export function formatDay(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function resolveDate(text: string, now: Date): { date: string; label: string; hit: boolean } {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (/后天/.test(text)) {
    day.setDate(day.getDate() + 2);
    return { date: formatDay(day), label: '后天', hit: true };
  }
  if (/明天|明早|明晚/.test(text)) {
    day.setDate(day.getDate() + 1);
    return { date: formatDay(day), label: '明天', hit: true };
  }
  if (/今天|今晚|今早|待会|一会儿|马上/.test(text)) {
    return { date: formatDay(day), label: '今天', hit: true };
  }
  day.setDate(day.getDate() + 1);
  return { date: formatDay(day), label: '明天（默认）', hit: false };
}

const CN_DIGIT: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

function cnHour(raw: string): number | null {
  if (/^\d{1,2}$/.test(raw)) return Number(raw);
  if (raw === '十') return 10;
  if (raw.length === 2 && raw[0] === '十') return 10 + (CN_DIGIT[raw[1]] ?? 0);
  if (raw.length === 2 && raw[1] === '十') return (CN_DIGIT[raw[0]] ?? 0) * 10;
  if (raw.length === 3 && raw[1] === '十') return (CN_DIGIT[raw[0]] ?? 0) * 10 + (CN_DIGIT[raw[2]] ?? 0);
  return CN_DIGIT[raw] ?? null;
}

function resolveTime(text: string): { time: string; label: string; hit: boolean } {
  const afternoon = /下午|晚上|傍晚|夜|今晚|明晚/.test(text);
  const fallback = { time: '16:30', label: '16:30（默认）', hit: false };

  const colon = text.match(/(\d{1,2})[:：](\d{2})/);
  if (colon) {
    let h = Number(colon[1]);
    const m = Number(colon[2]);
    if (afternoon && h < 12) h += 12;
    if (h <= 23 && m <= 59) return { time: `${pad(h)}:${pad(m)}`, label: `${pad(h)}:${pad(m)}`, hit: true };
    return fallback;
  }

  const pointMatch = text.match(/(十[一二]?|[一二三四五六七八九十两]|\d{1,2})\s*点(半)?/);
  if (!pointMatch) return fallback;
  let h = cnHour(pointMatch[1]);
  if (h === null) return fallback;
  if (afternoon && h < 12) h += 12;
  if (h > 23) return fallback;
  const minutes = pointMatch[2] ? '30' : '00';
  return { time: `${pad(h)}:${minutes}`, label: `${pad(h)}:${minutes}`, hit: true };
}

function resolveTotal(text: string): number {
  const digits = text.match(/(\d)\s*个?人/);
  if (digits) {
    const n = Number(digits[1]);
    if (n >= 2 && n <= 9) return n;
  }
  const cn: Record<string, number> = { 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };
  const match = text.match(/([两二三四五六])\s*个?人/);
  if (match && cn[match[1]]) return cn[match[1]];
  return 2;
}

function resolveCategory(text: string): { category: Category; mode: string } {
  for (const rule of CATEGORY_RULES) {
    if (rule.words.some((w) => text.includes(w))) return { category: rule.category, mode: rule.mode };
  }
  return { category: '办事同行', mode: '一起办' };
}

function resolvePlace(text: string): string {
  const go = text.match(/(?:去|到|在)([\u4e00-\u9fa5A-Za-z0-9]{2,12}?)(?=[，。,.、\s]|自习|学习|打球|跑步|健身|买|取|办|吃|散步|一起|和)/);
  if (go) return go[1];
  const spot = text.match(/(图书馆|食堂|操场|体育馆|超市|快递站|驿站|菜鸟|菜市场|教室|自习室|游泳馆)([\u4e00-\u9fa5]{0,4})/);
  if (spot) return `${spot[1]}${spot[2]}`;
  return '';
}

function buildTitle(text: string, category: Category, place: string): string {
  const cleaned = text
    .replace(/今天|明天|后天|今晚|明早|明晚|今早|待会|一会儿|马上/g, '')
    .replace(/上午|中午|下午|晚上|傍晚/g, '')
    .replace(/(\d{1,2})\s*[:：]\s*\d{0,2}\s*分?/g, '')
    .replace(/(十[一二]?|[一二三四五六七八九十两]|\d{1,2})\s*点\s*(半)?/g, '')
    .replace(/(\d|[两二三四五六])\s*个?人/g, '')
    .replace(/[，。,.、！!？?]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (place && cleaned) return cleaned.slice(0, 24);
  if (cleaned) return cleaned.slice(0, 24);
  return `${category}·一起出发`;
}

export function parseIntent(raw: string, now: Date = new Date()): AssistantDraft | null {
  const text = raw.trim();
  if (!text) return null;
  const { date, label: dateLabel, hit: dateHit } = resolveDate(text, now);
  const { time, label: timeLabel, hit: timeHit } = resolveTime(text);
  const total = resolveTotal(text);
  const { category, mode } = resolveCategory(text);
  const location = resolvePlace(text);
  const title = buildTitle(text, category, location);

  const notes = [
    `时间：${dateLabel} ${timeLabel}${dateHit || timeHit ? '' : '（没识别到，用了默认值，可以手动改）'}`,
    `分类：${category}（按关键词判断，可以手动改）`,
    location ? `地点：已识别「${location}」，发布时还要在地图上点一次确认` : '地点：没识别到，发布时请在地图上选点',
  ];

  return {
    title,
    description: `一句话原话：${text}`,
    category,
    mode,
    date,
    time,
    total,
    location,
    notes,
  };
}
