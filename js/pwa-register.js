// PWA 注册与 iOS 主屏幕独立模式适配
(function () {
    'use strict';

    if ('serviceWorker' in navigator) {
        window.addEventListener('load', function () {
            navigator.serviceWorker.register('/service-worker.js').catch(function () {});
        });
    }

    var isStandalone =
        window.navigator.standalone === true ||
        (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);

    if (isStandalone) {
        document.documentElement.classList.add('pwa-standalone');
    }
})();
