
const DB_MASCOTAS = new PouchDB('pwa_mascotas');
const DB_PERSONAS = new PouchDB('pwa_personas');
const DB_CENSOS   = new PouchDB('pwa_censos');

async function dbObtenerTodos(db) {
    const result = await db.allDocs({ include_docs: true });
    return result.rows
        .map(r => r.doc)
        .filter(d => d.syncStatus !== 'pending_delete' && !d._id.startsWith('_design'));
}

// ============================================================
// SERVICE WORKER
// ============================================================
var swRegistration = null;

function obtenerRutasServiceWorker() {
    const enViews = window.location.pathname.includes('/views/');
    const swUrl   = new URL(enViews ? '../sw.js' : 'sw.js', window.location.href).href;
    const scope   = new URL(enViews ? '../' : './', window.location.href).href;
    return { swUrl, scope };
}

async function registrarServiceWorker() {
    if (!('serviceWorker' in navigator)) return;

    const { swUrl, scope } = obtenerRutasServiceWorker();

    try {
        const reg = await navigator.serviceWorker.register(swUrl, { scope });
        swRegistration = reg;
        console.log('[SW] Registrado:', reg.scope);

        if (reg.waiting) {
            reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }

        reg.addEventListener('updatefound', () => {
            const nuevo = reg.installing;
            if (!nuevo) return;
            nuevo.addEventListener('statechange', () => {
                if (nuevo.state === 'installed' && navigator.serviceWorker.controller) {
                    console.log('[SW] Nueva versión lista — recarga la página (Ctrl+F5).');
                }
            });
        });

        const sub = await reg.pushManager.getSubscription();
        actualizarBotonesPush(!!sub);
    } catch (err) {
        console.warn('[SW] No se pudo registrar:', err.message, '| URL:', swUrl);
    }
}

registrarServiceWorker();

function actualizarBotonesPush(suscrito) {
    const btnOn  = document.getElementById('btnActivada');
    const btnOff = document.getElementById('btnDesactivada');
    if (!btnOn || !btnOff) return;
    if (suscrito) {
        btnOn.classList.remove('d-none');
        btnOff.classList.add('d-none');
    } else {
        btnOn.classList.add('d-none');
        btnOff.classList.remove('d-none');
    }
}

function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - base64String.length % 4) % 4);
    const base64  = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = window.atob(base64);
    const output  = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; ++i) output[i] = rawData.charCodeAt(i);
    return output;
}

async function suscribirPush() {
    // 1. Verificar soporte
    if (!('Notification' in window) || !('PushManager' in window)) {
        alert('Tu navegador no soporta notificaciones push.');
        return;
    }

    const permiso = await Notification.requestPermission();
    if (permiso !== 'granted') {
        alert('Permiso de notificaciones denegado. Actívalo en la configuración del navegador.');
        return;
    }

    let reg = swRegistration;
    if (!reg) {
        try {
            reg = await navigator.serviceWorker.ready;
            swRegistration = reg;
        } catch(e) {
            alert('El Service Worker no está disponible. Recarga la página.');
            return;
        }
    }

    const btnOff = document.getElementById('btnDesactivada');
    if (btnOff) { btnOff.disabled = true; btnOff.textContent = '⏳ Activando...'; }

    try {
        const resKey = await fetch(`${API_URL}/api/v1/push/key`);
        if (!resKey.ok) throw new Error(`El servidor no entregó la clave VAPID (HTTP ${resKey.status})`);
        const keyData = await resKey.json();
        const vapidKey = keyData.publicKey || await resKey.text();

        const subscription = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(vapidKey.trim())
        });

        const resSub = await fetch(`${API_URL}/api/v1/push/subscriptions`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': 'Bearer ' + token
            },
            body: JSON.stringify(subscription.toJSON())
        });
        if (!resSub.ok) throw new Error(`Error al registrar suscripción (HTTP ${resSub.status})`);

        actualizarBotonesPush(true);
        console.log('[Push] Suscripción activa:', subscription.endpoint);

    } catch(err) {
        console.error('[Push] Error:', err);
        alert('No se pudo activar las notificaciones:\n' + err.message);
        actualizarBotonesPush(false);
    } finally {
        if (btnOff) { btnOff.disabled = false; btnOff.textContent = '🔕 Activar notif.'; }
    }
}

async function cancelarSuscripcion() {
    if (!swRegistration) return;
    try {
        const sub = await swRegistration.pushManager.getSubscription();
        if (sub) {
            await sub.unsubscribe();
            console.log('[Push] Suscripción cancelada');
        }
        actualizarBotonesPush(false);
    } catch(err) {
        console.error('[Push] Error al cancelar:', err);
    }
}


function actualizarBadgeEstado(resultadoOnline) {
    const badge = document.getElementById('syncStatus');
    if (!badge) return;

    if (typeof resultadoOnline === 'boolean') {
        badge.textContent = resultadoOnline ? 'En línea' : 'Sin conexión';
        badge.className   = 'badge ms-2 ' + (resultadoOnline ? 'bg-success' : 'bg-warning text-dark');
    } else {
        if (typeof verificarConexionReal === 'function') {
            verificarConexionReal();
        }
    }
}

window.addEventListener('online',  () => { if (typeof verificarConexionReal === 'function') verificarConexionReal(); });
window.addEventListener('offline', () => { if (typeof verificarConexionReal === 'function') verificarConexionReal(); });

setInterval(() => { if (typeof verificarConexionReal === 'function') verificarConexionReal(); }, 8000);

