/**
 * Service Worker: Excalidraw PWA用
 * キャッシュ戦略:
 *   - 静的アセット（JS, CSS, フォント）: キャッシュファースト
 *   - APIリクエスト: ネットワークのみ
 *   - HTMLページ: ネットワークファースト（フォールバックでキャッシュ）
 */

const CACHE_NAME = 'excalidraw-pwa-v5';
const APP_SHELL_CACHE = 'excalidraw-shell-v5';

// プリキャッシュ対象のURL（インストール時にキャッシュ）
const PRECACHE_URLS = [
    '/manifest.json',
];

// キャッシュ対象の静的アセットパターン
const STATIC_ASSET_PATTERNS = [
    /\/assets\/.+-[0-9A-Za-z_-]{6,}\.js$/,
    /\/assets\/.+-[0-9A-Za-z_-]{6,}\.css$/,
    /\/assets\/.+-[0-9A-Za-z_-]{6,}\.mjs$/,
];

// APIリクエストのパターン
const API_PATTERN = /\/api\//;
const LIBRARY_FILE_PATTERN = /\.excalidrawlib$/;

// インストールイベント: プリキャッシュを実行
self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then((cache) => cache.addAll(PRECACHE_URLS))
            .then(() => self.skipWaiting())
    );
});

// アクティベーションイベント: 古いキャッシュを削除
self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((cacheNames) => {
                return Promise.all(
                    cacheNames
                        .filter((name) => ![CACHE_NAME, APP_SHELL_CACHE].includes(name))
                        .map((name) => caches.delete(name))
                );
            })
            .then(() => self.clients.claim())
    );
});

// フェッチイベント: リクエストの種類に応じてキャッシュ戦略を切り替え
self.addEventListener('fetch', (event) => {
    const { request } = event;
    const url = new URL(request.url);

    // 同一オリジン以外はスキップ
    if (url.origin !== location.origin) {
        return;
    }

    // APIリクエスト: 毎回バックエンドへ到達させる
    if (API_PATTERN.test(url.pathname)) {
        event.respondWith(networkOnly(request));
        return;
    }

    // ライブラリファイルは破損したレスポンスを再利用しないよう常にネットワークへ到達させる
    if (LIBRARY_FILE_PATTERN.test(url.pathname)) {
        event.respondWith(networkOnly(request));
        return;
    }

    // 静的アセット: キャッシュファースト
    if (STATIC_ASSET_PATTERNS.some((pattern) => pattern.test(url.pathname))) {
        event.respondWith(cacheFirst(request));
        return;
    }

    // その他（HTMLなど）: ネットワークファースト
    event.respondWith(networkFirst(request));
});

/**
 * キャッシュファースト戦略
 * キャッシュにあればそれを返し、なければネットワークから取得してキャッシュに保存
 */
async function cacheFirst(request) {
    const cachedResponse = await caches.match(request);
    if (cachedResponse) {
        return cachedResponse;
    }

    try {
        const networkResponse = await fetch(request);
        if (networkResponse.ok && request.method === 'GET') {
            const cache = await caches.open(CACHE_NAME);
            cache.put(request, networkResponse.clone());
        }
        return networkResponse;
    } catch (error) {
        // オフライン時にキャッシュもない場合
        return new Response('オフラインです', { status: 503 });
    }
}

/**
 * ネットワークファースト戦略
 * ネットワークから取得を試み、失敗時にキャッシュから返す
 */
async function networkFirst(request) {
    try {
        const networkResponse = await fetch(request);
        if (networkResponse.ok && request.method === 'GET') {
            const cache = await caches.open(APP_SHELL_CACHE);
            // ナビゲーションだけはSPAのシェルとして / に保存する。
            // 画像やmanifestを / に保存すると、オフライン起動時に誤レスポンスになる。
            const cacheKey = request.mode === 'navigate' ? '/' : request;
            cache.put(cacheKey, networkResponse.clone());
        }
        return networkResponse;
    } catch (error) {
        const cachedResponse = await caches.match(request) || await caches.match("/");
        if (cachedResponse) {
            return cachedResponse;
        }
        return new Response('オフラインです', { status: 503 });
    }
}

/**
 * ネットワークのみ戦略
 * APIはOS連携やローカルファイルI/Oを含むため、キャッシュを介さず常にバックエンドへ送る
 */
async function networkOnly(request) {
    try {
        return await fetch(request);
    } catch (error) {
        return new Response('オフラインです', { status: 503 });
    }
}
