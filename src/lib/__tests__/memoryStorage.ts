import type { ActionItem } from '../types';

export function createMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key: string) {
      return data.has(key) ? (data.get(key) as string) : null;
    },
    key(index: number) {
      return Array.from(data.keys())[index] ?? null;
    },
    removeItem(key: string) {
      data.delete(key);
    },
    setItem(key: string, value: string) {
      data.set(key, String(value));
    },
  } as Storage;
}

export function installStorage(storage: Storage | undefined): void {
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
}

export const seedActions: ActionItem[] = [
  {
    id: 'seed-1',
    title: '一起去自习',
    description: '带上电脑，两小时安静专注。',
    category: '学习成长',
    date: '2026-12-20',
    time: '19:00',
    location: '图书馆三楼',
    meetingPoint: '电梯口',
    current: 1,
    total: 3,
    host: { name: '林同学', initials: '林', meta: '本机演示身份' },
    mode: '互相督促',
    tags: ['期末复习'],
    steps: [],
    checklist: [],
    accent: 'blue',
    joinStatus: 'host',
  },
];
