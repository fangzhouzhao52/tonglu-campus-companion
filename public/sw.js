/*
 * 同路 PWA Service Worker（原生实现，不依赖 Workbox）
 *
 * 缓存策略概览：
 * 1. 导航请求（打开页面）：network-first，但只等 3 秒，超时立刻回退缓存，避免弱网时长时间白屏。
 * 2. 静态资源（脚本、样式、图片等）：stale-while-revalidate，先给缓存并在后台静默更新。
 * 3. 带 hash 的 /assets/ 产物：cache-first 长期缓存（文件名带 hash，内容不会变）。
 *
 * 版本与更新：
 * - 缓存名带构建版本号（由页面注册时通过 ?v=<构建号> 传入），每次发版都是新缓存，
 *   activate 时删除所有非当前版本的缓存，避免继续返回上一次的入口 HTML。
 * - install 立即 skipWaiting，activate 立即 clients.claim；页面主动发 SKIP_WAITING 也会立即激活。
 *
 * 另外处理 Web Push：push 事件展示系统通知（载荷只有标题与时间），notificationclick 聚焦已有窗口或新开行动卡地址。
 *
 * 明确不拦截：非 GET 请求、跨域请求（高德地图 restapi.amap.com / webapi.amap.com 等）、以及 /sw.js 自身。
 * 所有路径都使用同源相对路径，不写死域名，适配根路径静态托管。
 */

// 从注册地址读取构建版本号；读不到（例如手动访问 /sw.js）时退化为 tonglu-dev
const SW_VERSION = new URL(self.location.href).searchParams.get('v') || 'dev';
const CACHE = 'tonglu-' + SW_VERSION;

// 与当前版本配套的缓存清单前缀（用于清理旧版本缓存）
const CACHE_PREFIX = 'tonglu-';

// 导航请求的网络等待上限：超时后立刻回退缓存，避免白屏
const NAVIGATION_TIMEOUT_MS = 3000;

// 预缓存的核心资源：应用壳、清单文件
const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icons/pwa-192x192.png',
  '/icons/pwa-512x512.png',
  '/icons/maskable-icon-512x512.png',
  '/icons/apple-touch-icon-180x180.png',
];

// 离线兜底页面（构建产物中的入口 HTML）
const OFFLINE_FALLBACK = '/index.html';

/**
 * install：预缓存核心资源。
 * 逐个写入，单个资源失败不影响整体安装流程（弱网或个别资源 404 时不阻塞）。
 */
self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(CACHE);
        await Promise.all(
          PRECACHE_URLS.map(async (url) => {
            try {
              await cache.add(new Request(url, { cache: 'reload' }));
            } catch (error) {
              console.warn('[同路] 预缓存资源失败，稍后按需缓存：', url, error);
            }
          })
        );
      } catch (error) {
        console.warn('[同路] 预缓存阶段异常，跳过并继续安装：', error);
      }
      // 新版本立即进入等待队列，激活后接管现有页面
      await self.skipWaiting();
    })()
  );
});

/**
 * activate：清理非当前版本的缓存，并立即接管所有页面。
 */
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const keys = await caches.keys();
        await Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE)
            .map((key) => caches.delete(key))
        );
      } catch (error) {
        console.warn('[同路] 清理旧缓存失败：', error);
      }
      await self.clients.claim();
    })()
  );
});

/**
 * message：页面主动要求新版本立即接管（配合 pwa.ts 的 applyUpdate）。
 * 收到后跳过等待，页面会在 controllerchange 后自行刷新一次。
 */
self.addEventListener('message', (event) => {
  const data = event.data;
  if (data && data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

/**
 * push：接收服务端推送并展示系统通知。
 * 载荷由 server/push.js 的 buildPayload 生成，只有 { title, body, url, tag }，不含聊天内容、地址或用户名。
 * 载荷缺失或不是合法 JSON 时用固定文案兜底，绝不让通知空着出现。
 */
self.addEventListener('push', (event) => {
  let payload = {};
  try {
    const data = event.data ? event.data.json() : null;
    if (data && typeof data === 'object') payload = data;
  } catch (error) {
    payload = {};
  }

  const title = typeof payload.title === 'string' && payload.title.trim() ? payload.title : '同路提醒';
  const body = typeof payload.body === 'string' && payload.body.trim() ? payload.body : '有一张行动卡即将开始。';
  const url = typeof payload.url === 'string' && payload.url.trim() ? payload.url : '/';
  const tag = typeof payload.tag === 'string' && payload.tag.trim() ? payload.tag : 'tonglu-reminder';

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag,
      lang: 'zh-CN',
      icon: '/icons/pwa-192x192.png',
      badge: '/icons/pwa-64x64.png',
      data: { url },
    })
  );
});

/**
 * notificationclick：点击通知时优先聚焦已打开的同路窗口并跳到目标地址，没有窗口再新开一个。
 * 目标地址来自通知 data.url（形如 /?action=<id>），并统一按同源解析，避免打开外站。
 */
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const data = event.notification.data;
  const rawUrl = data && typeof data.url === 'string' ? data.url : '/';
  let target;
  try {
    target = new URL(rawUrl, self.location.origin).href;
  } catch (error) {
    target = new URL('/', self.location.origin).href;
  }

  event.waitUntil(
    (async () => {
      try {
        const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (const client of windows) {
          if (!client.url.startsWith(self.location.origin)) continue;
          await client.focus();
          if (client.url !== target && typeof client.navigate === 'function') {
            try {
              await client.navigate(target);
            } catch (error) {
              // 个别浏览器不支持 navigate：至少已经聚焦到同路页面
            }
          }
          return;
        }
        await self.clients.openWindow(target);
      } catch (error) {
        try {
          await self.clients.openWindow('/');
        } catch (fallbackError) {
          // 完全无法打开窗口时放弃，不抛未处理异常
        }
      }
    })()
  );
});

/**
 * fetch：只接管同源 GET 请求，其余全部交回浏览器默认处理。
 */
self.addEventListener('fetch', (event) => {
  const { request } = event;

  // 只处理 GET
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch (error) {
    return;
  }

  // 只处理同源请求：跨域（含高德地图接口与 SDK）一律不拦截
  if (url.origin !== self.location.origin) return;

  // 不拦截 Service Worker 自身，避免更新被缓存卡住
  if (url.pathname === '/sw.js') return;

  // 页面导航：network-first
  if (request.mode === 'navigate') {
    event.respondWith(handleNavigate(request));
    return;
  }

  // 带 hash 的构建产物：cache-first（内容不可变，长期缓存）
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(handleImmutableAsset(request));
    return;
  }

  // 其它同源静态资源：stale-while-revalidate
  event.respondWith(handleStaticAsset(request));
});

/**
 * 导航请求：网络优先，最多等 3 秒；超时或失败立即回退缓存中的 /index.html。
 */
async function handleNavigate(request) {
  const cache = await caches.open(CACHE);
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), NAVIGATION_TIMEOUT_MS);
  try {
    // 导航请求绕过 HTTP 缓存，确保拿到最新部署的入口
    const response = await fetch(request, { cache: 'no-cache', signal: controller.signal });
    if (response && response.ok) {
      // 始终把最新入口 HTML 写到兜底路径，避免 hash 路由污染缓存键
      cache.put(OFFLINE_FALLBACK, response.clone()).catch(() => {});
      return response;
    }
    // 网络有响应但不是 2xx：优先用缓存，避免把错误页当成入口
    const fallback = await matchNavigationFallback(cache, request);
    return fallback || response;
  } catch (error) {
    // 超时（AbortError）或断网都走这里
    const fallback = await matchNavigationFallback(cache, request);
    if (fallback) return fallback;
    return offlineShellResponse();
  } finally {
    clearTimeout(timeoutId);
  }
}

/** 依次尝试：当前导航请求 → /index.html → 根路径。 */
async function matchNavigationFallback(cache, request) {
  try {
    const cached =
      (await cache.match(request)) ||
      (await cache.match(OFFLINE_FALLBACK)) ||
      (await cache.match('/'));
    return cached || undefined;
  } catch (error) {
    return undefined;
  }
}

/**
 * 带 hash 的 /assets/ 资源：cache-first，未命中再走网络并写入缓存。
 */
async function handleImmutableAsset(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (response && response.ok && response.type === 'basic') {
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch (error) {
    const fallback = await cache.match(request);
    if (fallback) return fallback;
    return new Response('', { status: 504, statusText: '离线且无缓存' });
  }
}

/**
 * 其它同源静态资源：stale-while-revalidate。
 * 命中缓存立即返回，同时在后台拉取最新版本更新缓存；未命中则等待网络。
 */
async function handleStaticAsset(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);

  const networkUpdate = fetch(request)
    .then((response) => {
      if (response && response.ok && response.type === 'basic') {
        cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    })
    .catch(() => undefined);

  if (cached) {
    // 后台更新，不阻塞当前响应
    networkUpdate.catch(() => {});
    return cached;
  }

  const fresh = await networkUpdate;
  if (fresh) return fresh;
  return new Response('', { status: 504, statusText: '离线且无缓存' });
}

/**
 * 完全离线且没有任何缓存时返回的最小提示页（不依赖任何外部资源）。
 */
function offlineShellResponse() {
  const html = [
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />',
    '<title>同路｜暂时离线</title>',
    '<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;',
    'background:#f6f4ee;color:#173f32;font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;',
    'text-align:center;padding:24px}strong{display:block;font-size:20px;margin-bottom:12px}',
    'p{margin:0;line-height:1.7;color:#3f5a4f;font-size:14px}</style></head><body><div>',
    '<strong>当前处于离线状态</strong>',
    '<p>同路还没有缓存到这一页，请连接网络后重新打开。</p>',
    '</div></body></html>',
  ].join('');

  return new Response(html, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}
