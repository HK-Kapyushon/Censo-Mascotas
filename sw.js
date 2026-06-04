const CACHE_VERSION   = 'censo-v3';
const CACHE_INMUTABLE = CACHE_VERSION + '-inmutable';
const CACHE_STATIC    = CACHE_VERSION + '-static';
const CACHE_DYNAMIC   = CACHE_VERSION + '-dynamic';

const BASE = new URL('./', self.location).href;

function asset(path) {
    return new URL(path.replace(/^\//, ''), BASE).href;
}

function limpiarCache(cacheName, maxItems) {
    caches.open(cacheName).then(cache => {
        cache.keys().then(keys => {
            if (keys.length > maxItems) {
                cache.delete(keys[0]).then(() => limpiarCache(cacheName, maxItems));
            }
        });
    });
}

self.addEventListener('install', e => {
    const estaticos = [
        'index.html',
        'login.html',
        'not-found.html',
        'views/censo.html',
        'views/mapa.html',
        'views/mis-censos.html',
        'views/personas.html',
        'views/mascotas.html',
        'js/db.js',
        'js/sync.js',
        'js/auth.js',
        'js/photo.js',
        'js/geo.js',
        'css/styles.css',
        'manifest.json',
        'img/login.png',
        'img/imgBackground.png'
    ].map(asset);

    e.waitUntil(
        Promise.all([
            caches.open(CACHE_STATIC).then(cache =>
                Promise.allSettled(estaticos.map(url => cache.add(url)))
            ),
            caches.open(CACHE_INMUTABLE).then(cache =>
                Promise.allSettled([
                    'https://cdn.jsdelivr.net/npm/bootstrap@5.3.8/dist/css/bootstrap.min.css',
                    'https://cdn.jsdelivr.net/npm/bootstrap@5.3.8/dist/js/bootstrap.bundle.min.js',
                    'https://cdn.jsdelivr.net/npm/pouchdb@9.0.0/dist/pouchdb.min.js',
                    'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
                    'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'
                ].map(url => cache.add(url)))
            )
        ]).then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', e => {
    const permitidos = [CACHE_INMUTABLE, CACHE_STATIC, CACHE_DYNAMIC];
    e.waitUntil(
        caches.keys()
            .then(keys => Promise.all(keys.filter(k => !permitidos.includes(k)).map(k => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('message', e => {
    if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', e => {
    if (e.request.method !== 'GET') return;

    const url = new URL(e.request.url);

    if (url.pathname.includes('/api/v1/') || url.pathname.includes('/notificaciones/')) {
        e.respondWith(
            fetch(e.request).catch(() => new Response(
                JSON.stringify({ error: 'Sin conexión' }),
                { status: 503, headers: { 'Content-Type': 'application/json' } }
            ))
        );
        return;
    }

    if (url.origin !== self.location.origin) {
        e.respondWith(
            fetch(e.request).catch(() => caches.match(e.request))
        );
        return;
    }

    e.respondWith(
        fetch(e.request)
            .then(response => {
                if (response && response.status === 200) {
                    const dest = e.request.destination;
                    if (dest === 'script' || dest === 'style' || e.request.mode === 'navigate') {
                        const clone = response.clone();
                        caches.open(CACHE_DYNAMIC).then(cache => {
                            cache.put(e.request, clone);
                            limpiarCache(CACHE_DYNAMIC, 80);
                        });
                    }
                }
                return response;
            })
            .catch(async () => {
                const cached = await caches.match(e.request);
                if (cached) return cached;
                if (e.request.mode === 'navigate') {
                    return (await caches.match(asset('index.html')))
                        || (await caches.match(asset('not-found.html')))
                        || new Response('Sin conexión', { status: 503, headers: { 'Content-Type': 'text/plain' } });
                }
                return new Response('', { status: 503 });
            })
    );
});

self.addEventListener('push', e => {
    let payload = {};
    try {
        payload = e.data ? JSON.parse(e.data.text()) : {};
    } catch {
        payload = { titulo: '¡Nuevo Censo!', cuerpo: e.data ? e.data.text() : '' };
    }

    const notif  = payload.notification || {};
    const title  = payload.titulo  || notif.title || '🐾 ¡Nuevo Censo Registrado!';
    const body   = payload.cuerpo  || notif.body  || 'Se registró una nueva mascota en el sistema.';
    const icon   = payload.icon    || notif.icon  || asset('manifest.json');
    const urlDst = (notif.data && notif.data.url) || payload.url || asset('views/mapa.html');
    const idCenso = (notif.data && notif.data.idCenso) || payload.idCenso || '';

    e.waitUntil(self.registration.showNotification(title, {
        body,
        icon,
        badge: icon,
        vibrate: [100, 50, 100],
        tag: 'nuevo-censo-' + idCenso,
        renotify: true,
        data: { url: urlDst },
        actions: [
            { action: 'ver-mapa', title: '🗺️ Ver mapa' },
            { action: 'cerrar',   title: 'Cerrar' }
        ]
    }));
});

self.addEventListener('notificationclick', e => {
    e.notification.close();
    if (e.action === 'cerrar') return;

    const urlDestino = e.notification.data?.url || asset('views/mapa.html');

    e.waitUntil(
        clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clientList => {
            for (const client of clientList) {
                if ('focus' in client) {
                    client.navigate(urlDestino);
                    return client.focus();
                }
            }
            if (clients.openWindow) return clients.openWindow(urlDestino);
        })
    );
});
