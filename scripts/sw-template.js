/**
 * KVideo Service Worker 模板
 *
 * 构建时由 scripts/build-sw.mjs 注入 BUILD_VERSION 并生成 public/sw.js，不要直接修改生成产物。
 *
 * 更新机制：每次部署 BUILD_VERSION 都会变化，sw.js 内容随之变化，浏览器发现脚本更新后
 * 安装新 SW；缓存名带版本号，新 SW 在 activate 时清理旧版本缓存。之后刷新即回源取新版并重新缓存。
 *
 * 缓存策略：
 * - 页面文档（HTML）：缓存优先，按路径缓存，命中后不发网络请求
 * - Next.js RSC 导航数据：缓存优先（预取请求不拦截，交给浏览器和 Next 自己处理）
 * - /_next/static、字体、图片等静态文件：缓存优先，构建产物带哈希，天然不可变
 * - /api/*、视频/音频、Range 请求：完全不拦截，避免影响播放和业务接口
 */

const BUILD_VERSION = '__KVIDEO_BUILD_VERSION__';

const CACHE_PREFIX = 'kvideo-';
const LEGACY_CACHE_PREFIX = 'video-cache-';

const DOC_CACHE = `${CACHE_PREFIX}documents-${BUILD_VERSION}`;
const RSC_CACHE = `${CACHE_PREFIX}rsc-${BUILD_VERSION}`;
const STATIC_CACHE = `${CACHE_PREFIX}static-${BUILD_VERSION}`;

const KEEP_CACHES = new Set([DOC_CACHE, RSC_CACHE, STATIC_CACHE]);

const MAX_DOC_ENTRIES = 60;
const MAX_RSC_ENTRIES = 80;
const MAX_STATIC_ENTRIES = 240;

const STATIC_FILE_PATTERN =
  /\.(?:js|mjs|css|map|woff2?|ttf|otf|eot|png|jpe?g|gif|webp|avif|svg|ico|json|txt|xml|webmanifest)$/i;

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const cacheNames = await caches.keys();
      await Promise.all(
        cacheNames.map((name) => {
          if (KEEP_CACHES.has(name)) return null;
          // 清理旧版本缓存（含历史遗留前缀）
          if (name.startsWith(CACHE_PREFIX) || name.startsWith(LEGACY_CACHE_PREFIX)) {
            return caches.delete(name);
          }
          return null;
        }),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/sw.js') return;
  if (url.pathname.startsWith('/api/')) return;
  if (request.headers.has('range')) return;

  if (request.mode === 'navigate') {
    event.respondWith(handleDocumentRequest(request));
    return;
  }

  if (request.destination === 'video' || request.destination === 'audio') return;

  if (isRscRequest(request)) {
    // 预取由 Next.js 自己调度，交给网络，避免缓存命中不完整的分段数据
    if (isPrefetchRequest(request)) return;
    event.respondWith(handleRscRequest(request));
    return;
  }

  if (isStaticAsset(url.pathname)) {
    event.respondWith(handleStaticRequest(request));
  }
});

async function handleDocumentRequest(request) {
  const cache = await caches.open(DOC_CACHE);
  const key = documentCacheKey(request);
  const cached = await cache.match(key, { ignoreVary: true });
  if (cached) return cached;

  const response = await fetch(request);
  await storeDocument(cache, key, response);
  return response;
}

async function handleRscRequest(request) {
  const cache = await caches.open(RSC_CACHE);
  const key = documentCacheKey(request);
  const cached = await cache.match(key, { ignoreVary: true });
  if (cached) return cached;

  const response = await fetch(request);
  if (response && response.ok && response.status === 200) {
    try {
      await cache.put(key, response.clone());
      await trimCache(RSC_CACHE, MAX_RSC_ENTRIES);
    } catch {
      // 忽略缓存写入失败
    }
  }

  return response;
}

async function handleStaticRequest(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request, { ignoreVary: true });
  if (cached) return cached;

  const response = await fetch(request);
  if (response && response.ok && response.status === 200 && response.type !== 'opaque') {
    try {
      await cache.put(request, response.clone());
      await trimCache(STATIC_CACHE, MAX_STATIC_ENTRIES);
    } catch {
      // 忽略缓存写入失败
    }
  }

  return response;
}

async function storeDocument(cache, key, response) {
  if (!response || !response.ok || response.status !== 200) return;

  try {
    await cache.put(key, response.clone());
    await trimCache(DOC_CACHE, MAX_DOC_ENTRIES);
  } catch {
    // 缓存写入失败（例如配额不足）不影响页面返回
  }
}

function documentCacheKey(request) {
  const url = new URL(request.url);
  let pathname = url.pathname;
  if (pathname.length > 1 && pathname.endsWith('/')) {
    pathname = pathname.slice(0, -1);
  }
  // 页面 HTML 与查询参数无关（数据由客户端读取），按路径复用同一份缓存
  return `${url.origin}${pathname}`;
}

function isRscRequest(request) {
  if (request.headers.get('RSC') === '1') return true;
  try {
    return new URL(request.url).searchParams.has('_rsc');
  } catch {
    return false;
  }
}

function isPrefetchRequest(request) {
  return (
    request.headers.get('Next-Router-Prefetch') === '1' ||
    request.headers.get('Next-Router-Segment-Prefetch') !== null
  );
}

function isStaticAsset(pathname) {
  if (pathname.startsWith('/_next/static/')) return true;
  if (pathname === '/manifest.json') return true;
  return STATIC_FILE_PATTERN.test(pathname);
}

async function trimCache(cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  const excess = keys.length - maxEntries;
  if (excess <= 0) return;
  await Promise.all(keys.slice(0, excess).map((key) => cache.delete(key)));
}
