// PWA 网络优先 Service Worker：不缓存动态 HTML、API 与视频流，确保密码注入与播放代理稳定
self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});
