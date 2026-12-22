// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PublishPage } from '../PublishPage';
import { createMemoryStorage, installStorage } from '../../lib/__tests__/memoryStorage';

// 高德选点器按需加载：组件测试不加载地图 chunk，避免依赖浏览器地图全局对象。
vi.mock('../../Amap', () => ({
  LocationPicker: () => null,
  ActionLocationMap: () => null,
  ErrandRouteMap: () => null,
}));

function stubSessionStorage(): void {
  const data = new Map<string, string>();
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    writable: true,
    value: {
      getItem: (key: string) => (data.has(key) ? data.get(key) : null),
      setItem: (key: string, value: string) => data.set(key, String(value)),
      removeItem: (key: string) => data.delete(key),
    },
  });
}

describe('发布表单校验（RTL 主路径）', () => {
  beforeEach(() => {
    installStorage(createMemoryStorage());
    stubSessionStorage();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('空表单直接提交：先拦下标题不足 4 个字，不调用发布回调', () => {
    const onPublish = vi.fn();
    render(<PublishPage initialInput="" onCancel={() => undefined} onPublish={onPublish} />);

    fireEvent.click(screen.getByRole('button', { name: /发布到我的广场/ }));

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('至少写 4 个字');
    expect(onPublish).not.toHaveBeenCalled();
  });

  it('标题补足后仍缺说明：提示补充同行方式或注意事项', () => {
    render(<PublishPage initialInput="" onCancel={() => undefined} onPublish={() => undefined} />);

    const titleInput = screen.getByPlaceholderText(/周六下午/);
    fireEvent.change(titleInput, { target: { value: '周六下午一起去自习' } });
    fireEvent.click(screen.getByRole('button', { name: /发布到我的广场/ }));

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('补充一句同行方式');
  });
});
