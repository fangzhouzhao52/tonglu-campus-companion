import type { View } from './types';

export function localDateString(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function dateAfter(days: number) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return localDateString(date);
}

export function tomorrow() {
  return dateAfter(1);
}

export function formatDate(date: string) {
  const parsed = new Date(`${date}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return '日期待确认';
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'long',
    day: 'numeric',
    weekday: 'short',
  }).format(parsed);
}

export function routeFromHash(): { view: View; id?: string } {
  const hash = window.location.hash.replace('#', '');
  if (hash === 'publish') return { view: 'publish' };
  if (hash === 'me') return { view: 'me' };
  if (hash === 'events') return { view: 'events' };
  if (hash === 'inbox') return { view: 'inbox' };
  if (hash === 'trust') return { view: 'trust' };
  if (hash === 'about') return { view: 'about' };
  if (hash.startsWith('event/')) return { view: 'event', id: hash.split('/')[1] };
  if (hash.startsWith('action/')) return { view: 'detail', id: hash.split('/')[1] };
  return { view: 'home' };
}
