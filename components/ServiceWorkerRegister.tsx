'use client';

import { useEffect } from 'react';

// 更新检测随刷新进行，但每天最多触发一次，避免每次刷新都请求 sw.js
const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const LAST_UPDATE_CHECK_KEY = 'kvideo:sw-last-update-check';

export function ServiceWorkerRegister() {
    useEffect(() => {
        if (!('serviceWorker' in navigator)) return;

        // 开发环境不启用缓存，避免本地调试时命中旧的线上资源
        if (process.env.NODE_ENV !== 'production') {
            navigator.serviceWorker
                .getRegistrations()
                .then((registrations) => Promise.all(registrations.map((registration) => registration.unregister())))
                .catch(() => {
                    // Ignore unregister failures.
                });
            return;
        }

        let disposed = false;

        const setupServiceWorker = async () => {
            try {
                const existingRegistration = await navigator.serviceWorker.getRegistration();
                if (disposed) return;

                // 已注册过就不再重复 register，避免每次刷新都触脚本更新检查
                if (!existingRegistration) {
                    await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
                    markUpdateChecked();
                    return;
                }

                if (!shouldCheckForUpdate()) return;
                markUpdateChecked();
                await existingRegistration.update();
            } catch {
                // Ignore registration/update failures.
            }
        };

        if (document.readyState === 'complete') {
            void setupServiceWorker();
            return () => {
                disposed = true;
            };
        }

        window.addEventListener('load', setupServiceWorker, { once: true });
        return () => {
            disposed = true;
            window.removeEventListener('load', setupServiceWorker);
        };
    }, []);

    return null;
}

function shouldCheckForUpdate() {
    try {
        const lastCheckedAt = Number(window.localStorage.getItem(LAST_UPDATE_CHECK_KEY) || 0);
        return Date.now() - lastCheckedAt >= UPDATE_CHECK_INTERVAL_MS;
    } catch {
        return true;
    }
}

function markUpdateChecked() {
    try {
        window.localStorage.setItem(LAST_UPDATE_CHECK_KEY, String(Date.now()));
    } catch {
        // Ignore storage failures.
    }
}
