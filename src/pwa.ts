/// <reference types="vite/client" />

/*
 * 同路 PWA 客户端能力封装。
 *
 * 说明与限制：
 * - 注册 Service Worker 只影响「离线打开 / 静态资源缓存」，不改变业务逻辑。
 * - 注册地址带构建版本号（?v=<构建号>），配合 sw.js 的版本化缓存名，发版后新缓存会立刻接管，
 *   已安装用户不会再长时间停留在旧入口 HTML 上。
 * - 安装提示（beforeinstallprompt）只在满足浏览器条件的 Chromium 系浏览器中出现；
 *   Safari / iOS 不支持该事件，只能由用户手动「分享 → 添加到主屏幕」，本模块无法主动触发。
 * - 所有失败都只做中文 console.warn，不影响主流程渲染。
 */

/** 构建版本号，由 vite.config.ts 的 define 注入；非构建环境（如单测）下不存在 */
declare const __BUILD_ID__: string;

/** 更新检查间隔：30 分钟 */
const UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000;

/** 读取构建版本号，取不到时返回 'dev'，保证注册地址始终带版本参数 */
function buildId(): string {
  return typeof __BUILD_ID__ === 'string' && __BUILD_ID__ ? __BUILD_ID__ : 'dev';
}

/** 当前页面的 Service Worker 注册对象（注册成功后可用） */
let swRegistration: ServiceWorkerRegistration | null = null;

/** 已绑定更新事件的注册对象，避免重复绑定 */
let boundRegistration: ServiceWorkerRegistration | null = null;

/** 更新检查定时器句柄 */
let updateTimerId: number | null = null;

/** 已在等待用户确认的更新回调集合 */
const updateCallbacks = new Set<() => void>();

/** 是否已经因为切换新版本而刷新过，防止 controllerchange 造成刷新死循环 */
let reloading = false;

/**
 * 注册 Service Worker（仅生产环境）。
 * 限制：开发环境直接返回，避免 Vite HMR 与缓存互相干扰；不支持 SW 的浏览器静默跳过。
 */
export function registerPWA(): void {
  if (!import.meta.env.PROD) return;
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;

  const register = () => {
    navigator.serviceWorker
      .register(`/sw.js?v=${buildId()}`)
      .then((registration) => {
        bindRegistration(registration);
        startUpdateLoop();
      })
      .catch((error: unknown) => {
        console.warn('[同路] Service Worker 注册失败，离线能力暂不可用（不影响正常使用）：', error);
      });
  };

  // window load 之后注册，避免与首屏关键资源竞争
  if (document.readyState === 'complete') {
    register();
  } else {
    window.addEventListener('load', register, { once: true });
  }
}

/**
 * 取当前已经注册好的 Service Worker 注册对象（推送订阅要用它的 pushManager）。
 *
 * 注意不能用 navigator.serviceWorker.ready：开发环境不注册 SW，await 它会永远挂起。
 * 这里只返回「已经存在的注册」，没有就返回 null，由调用方给出中文提示。
 */
export async function getActiveServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  if (swRegistration) return swRegistration;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    if (registration) bindRegistration(registration);
    return registration ?? null;
  } catch {
    return null;
  }
}

/**
 * 每 30 分钟检查一次是否有新版本，且只在页面可见时检查，避免后台空耗流量。
 */
function startUpdateLoop(): void {
  if (updateTimerId !== null) return;
  updateTimerId = window.setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    swRegistration?.update().catch(() => {
      // 离线或网络异常时检查失败属于正常情况，静默忽略
    });
  }, UPDATE_CHECK_INTERVAL_MS);
}

/**
 * 绑定更新事件：只有「新 SW 安装完成且页面本来就有 controller」才算更新，
 * 首次安装时 controller 为空，不应提示用户刷新。
 */
function bindRegistration(registration: ServiceWorkerRegistration): void {
  swRegistration = registration;
  if (boundRegistration === registration) return;
  boundRegistration = registration;

  registration.addEventListener('updatefound', () => {
    const worker = registration.installing;
    if (!worker) return;
    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed' && navigator.serviceWorker.controller) {
        notifyUpdateAvailable();
      }
    });
  });
}

/** 逐个通知订阅者，单个回调抛错不影响其它回调 */
function notifyUpdateAvailable(): void {
  updateCallbacks.forEach((callback) => {
    try {
      callback();
    } catch (error) {
      console.warn('[同路] 新版本回调执行失败：', error);
    }
  });
}

/**
 * 订阅「有新版本可用」事件，返回取消订阅的函数。
 * 限制：只在这次页面存活期间生效；浏览器完全关闭后不会有任何提示。
 */
export function onUpdateAvailable(callback: () => void): () => void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return () => {};

  updateCallbacks.add(callback);

  if (swRegistration) {
    bindRegistration(swRegistration);
  } else {
    // 注册可能尚未完成，拿到现有注册后再补绑
    navigator.serviceWorker
      .getRegistration()
      .then((registration) => {
        if (registration) bindRegistration(registration);
      })
      .catch(() => {
        // 没有注册记录时无需处理
      });
  }

  return () => {
    updateCallbacks.delete(callback);
  };
}

/**
 * 让等待中的新版本立即接管，并在接管后刷新一次页面。
 * 限制：没有等待中的 worker 时直接刷新当前页面；刷新只做一次，避免死循环。
 */
export function applyUpdate(): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  if (typeof window === 'undefined') return;

  const reloadOnce = () => {
    if (reloading) return;
    reloading = true;
    window.location.reload();
  };

  // 新版本激活后会触发 controllerchange，此时刷新才能拿到新资源
  navigator.serviceWorker.addEventListener('controllerchange', reloadOnce, { once: true });

  const waiting = swRegistration?.waiting ?? null;
  if (waiting) {
    waiting.postMessage({ type: 'SKIP_WAITING' });
    return;
  }

  // 没有等待中的新版本，等于没有可切换的内容，直接刷新一次即可
  reloadOnce();
}

/** 浏览器安装提示事件（Chrome / Edge 等 Chromium 系浏览器专有，TS 标准库未内置） */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>;
}

/** 保存被拦截下来的安装事件，供 UI 按钮主动调用 */
let deferredPrompt: BeforeInstallPromptEvent | null = null;

/** 是否已经绑定过全局安装事件监听，避免重复注册 */
let installPromptBound = false;

/**
 * 绑定安装提示相关事件。
 * 限制：只有满足 PWA 条件的 Chromium 浏览器才会触发 beforeinstallprompt；
 * iOS Safari 不会触发，用户需通过「添加到主屏幕」手动安装。
 */
export function setupInstallPrompt(): void {
  if (typeof window === 'undefined') return;
  if (installPromptBound) return;
  installPromptBound = true;

  window.addEventListener('beforeinstallprompt', (event: Event) => {
    // 阻止浏览器自带的迷你提示条，改为由页面内按钮触发
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    // 通知 UI：现在可以展示「安装到桌面」入口
    window.dispatchEvent(new CustomEvent('tonglu-install-available'));
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
  });

  if (isStandalone()) {
    deferredPrompt = null;
  }
}

/**
 * 主动弹出安装提示。
 * 限制：只在拿到 beforeinstallprompt 事件后可用；已在独立窗口运行或浏览器不支持时返回 'unavailable'。
 * 每次调用后事件即被消费，需等待下一次 beforeinstallprompt 才能再次提示。
 */
export async function promptInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  if (isStandalone()) return 'unavailable';
  if (!deferredPrompt) return 'unavailable';

  const promptEvent = deferredPrompt;
  deferredPrompt = null;

  try {
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    return choice.outcome === 'accepted' ? 'accepted' : 'dismissed';
  } catch (error) {
    console.warn('[同路] 安装提示调用失败，请手动添加到主屏幕：', error);
    return 'unavailable';
  }
}

/**
 * 是否以「已安装应用」形态运行。
 * 限制：iOS Safari 使用 navigator.standalone，其它浏览器使用 display-mode 媒体查询。
 */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;

  const displayModeStandalone =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;

  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;

  return displayModeStandalone || iosStandalone;
}

/**
 * 监听网络在线状态变化，返回取消监听的清理函数。
 * 限制：仅反映浏览器的 online/offline 事件，不代表接口一定可达。
 */
export function watchOnline(onChange: (online: boolean) => void): () => void {
  if (typeof window === 'undefined') return () => {};

  const handleOnline = () => onChange(true);
  const handleOffline = () => onChange(false);

  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);

  return () => {
    window.removeEventListener('online', handleOnline);
    window.removeEventListener('offline', handleOffline);
  };
}
