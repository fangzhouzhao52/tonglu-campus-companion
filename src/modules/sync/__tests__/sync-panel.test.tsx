// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { SyncPanel } from '../SyncPanel';
import { createMemoryStorage, installStorage } from '../../../lib/__tests__/memoryStorage';
import { clearSession } from '../../../lib/remote/token';

describe('账号与云端同步面板（RTL 主路径）', () => {
  beforeEach(() => {
    installStorage(createMemoryStorage());
    clearSession();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('未登录时：状态徽章显示「未连接」，展示服务器地址与各登录方式入口', () => {
    render(<SyncPanel onToast={() => undefined} />);

    expect(screen.getByText('未连接')).toBeTruthy();
    expect(screen.getByRole('textbox', { name: /服务器地址/ })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '手机验证码' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '邮箱密码' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '用户名' })).toBeTruthy();
  });

  it('未登录仍保留整库备份与恢复入口，但不展示已同步账号信息', () => {
    render(<SyncPanel onToast={() => undefined} />);

    expect(screen.getByRole('button', { name: /导出云端备份/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /从备份恢复/ })).toBeTruthy();
    expect(screen.queryByText('立即同步')).toBeNull();
  });
});
