const API_URL = 'https://elprofehugo.online';

const CLOUDINARY_CLOUD_NAME  = 'djqdqiix7';
const CLOUDINARY_UPLOAD_PRESET = 'mascotas_pwa';

async function subirFotoCloudinary(base64) {
    const base64Limpio = base64.split(',')[1] || base64;
    const formData = new FormData();
    formData.append('file',           'data:image/jpeg;base64,' + base64Limpio);
    formData.append('upload_preset',  CLOUDINARY_UPLOAD_PRESET);
    formData.append('folder',         'mascotas_pwa');

    const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/image/upload`, {
        method: 'POST',
        body: formData
    });
    if (!res.ok) {
        const err = await res.text();
        throw new Error('Cloudinary error: ' + err);
    }
    const data = await res.json();
    return data.secure_url;
}

function prefetchImagen(url) {
    if (!url || !url.startsWith('http')) return;
    fetch(url, { mode: 'no-cors' })
        .then(() => console.log('[Sync] Prefetched image:', url))
        .catch(err => console.warn('[Sync] Prefetch failed:', url, err.message));
}

function getHeaders(conAuth = true) {
    const h = { 'Content-Type': 'application/json' };
    if (conAuth) {
        const token = localStorage.getItem('token');
        if (token) h['Authorization'] = 'Bearer ' + token;
    }
    return h;
}

async function obtenerListaRemota(recurso, conAuth = false) {
    const res = await fetch(`${API_URL}/api/v1/${recurso}`, { headers: getHeaders(conAuth) });
    if (!res.ok) return null;
    return res.json();
}

function coincidePersona(local, remota) {
    const docL = String(local.documento || '').trim();
    const docR = String(remota.documento || '').trim();
    if (docL && docR && docL === docR) return true;
    const usrL = String(local.usuario || '').trim();
    const usrR = String(remota.usuario || '').trim();
    return !!(usrL && usrR && usrL === usrR);
}

async function vincularPersonaExistente(doc) {
    const remotas = await obtenerListaRemota('personas', false);
    if (!remotas || !Array.isArray(remotas)) return false;
    const match = remotas.find(r => coincidePersona(doc, r));
    if (!match) return false;
    const limpio = { ...doc };
    delete limpio.contrasenaHash;
    await DB_PERSONAS.put({ ...limpio, remoteId: match.id, syncStatus: 'synced' });
    console.log('[Sync Personas] ✓ Vinculada (ya existía):', match.id);
    return true;
}

function resolverRemoteId(refId, filas) {
    if (!refId) return null;
    const row = filas.find(r =>
        r.doc && (r.doc._id === refId || r.doc.remoteId === refId)
    );
    return row?.doc?.remoteId || null;
}

window._estaOnline = false;
window._verificandoConexion = false;

async function verificarConexionReal() {
    if (window._verificandoConexion) return window._estaOnline;
    window._verificandoConexion = true;

    const badge = document.getElementById('syncStatus');
    if (badge && badge.textContent === 'Comprobando...') {
    }

    let online = false;
    try {
        const controller = new AbortController();
        const tid = setTimeout(() => controller.abort(), 3000);

        const res = await fetch('https://elprofehugo.online/api/v1/personas', {
            method: 'GET',
            headers: { 'Accept': 'application/json' },
            signal: controller.signal
        });
        clearTimeout(tid);

        const text = await res.text().catch(() => '');
        online = !(text.includes('"error"') && text.includes('Sin cone'));
    } catch (_) {
        online = false;
    }

    window._estaOnline = online;
    window._verificandoConexion = false;

    if (typeof actualizarBadgeEstado === 'function') {
        actualizarBadgeEstado(online); // pasar resultado ya calculado
    } else {
        const b = document.getElementById('syncStatus');
        if (b) {
            b.textContent = online ? 'En línea' : 'Sin conexión';
            b.className   = 'badge ms-2 ' + (online ? 'bg-success' : 'bg-warning text-dark');
        }
    }
    return online;
}

class SyncManager {
    constructor() {
        this.syncing = false;
        this._setupListeners();
    }

    _setupListeners() {
        window.addEventListener('online',  () => verificarConexionReal().then(ok => { if (ok) this.sync(); }));
        window.addEventListener('offline', () => verificarConexionReal());
        verificarConexionReal();
    }

    _setSyncingUI(syncing) {
        const btn = document.getElementById('btnSync');
        if (!btn) return;
        btn.disabled    = syncing;
        btn.textContent = syncing ? 'Sincronizando...' : 'Sincronizar';
    }

    async sync() {
        const online = await verificarConexionReal();
        if (this.syncing || !online) return;
        this.syncing = true;
        this._setSyncingUI(true);
        try {
            await this.syncPersonas();
            await this.syncMascotas();
            await this.syncCensos();
            if (typeof cargarMascotas  === 'function') cargarMascotas();
            if (typeof cargarPersonas  === 'function') cargarPersonas();
            if (typeof cargarMisCensos === 'function') cargarMisCensos();
        } catch (err) {
            console.error('[Sync] Error general:', err);
        } finally {
            this.syncing = false;
            this._setSyncingUI(false);
        }
    }

    // ---- PERSONAS ----
    async syncPersonas() {
        const result  = await DB_PERSONAS.allDocs({ include_docs: true });
        const pending = result.rows.filter(r =>
            r.doc.syncStatus === 'pending_create' && !r.doc._id.startsWith('_design')
        );
        for (const row of pending) {
            const doc = row.doc;
            try {
                const payload = {
                    nombres:       doc.nombres,
                    apellidos:     doc.apellidos,
                    tipoDocumento: doc.tipoDocumento,
                    documento:     doc.documento,
                    direccion:     doc.direccion,
                    telefono:      doc.telefono,
                    ciudad:        doc.ciudad,
                    usuario:       doc.usuario,
                    contrasena:    doc.contrasenaHash || ''
                };
                const res = await fetch(`${API_URL}/api/v1/personas`, {
                    method: 'POST', headers: getHeaders(false),
                    body: JSON.stringify(payload)
                });
                if (!res.ok) {
                    if (res.status === 409 && await vincularPersonaExistente(doc)) continue;
                    const det = await res.text().catch(() => '');
                    throw new Error(`HTTP ${res.status}: ${det}`);
                }
                const created = await res.json();
                const docLimpio = { ...doc };
                delete docLimpio.contrasenaHash;
                await DB_PERSONAS.put({ ...docLimpio, remoteId: created.id, syncStatus: 'synced' });
                console.log('[Sync Personas] ✓', created.id);
            } catch (err) {
                console.error('[Sync Personas]', doc._id, err.message);
                await vincularPersonaExistente(doc).catch(() => {});
            }
        }

        const aunPendientes = (await DB_PERSONAS.allDocs({ include_docs: true })).rows
            .map(r => r.doc)
            .filter(d => d && d.syncStatus === 'pending_create' && !d._id.startsWith('_design'));
        for (const doc of aunPendientes) {
            await vincularPersonaExistente(doc);
        }

        try {
            const remotas = await obtenerListaRemota('personas', false);
            if (!remotas) return;
            const local = await DB_PERSONAS.allDocs({ include_docs: true });
            const map = {};
            local.rows.forEach(r => { if (r.doc.remoteId) map[r.doc.remoteId] = true; });
            for (const r of remotas) {
                const localMatch = local.rows.find(row =>
                    row.doc.syncStatus === 'pending_create' && coincidePersona(row.doc, r)
                );
                if (localMatch) {
                    const limpio = { ...localMatch.doc };
                    delete limpio.contrasenaHash;
                    await DB_PERSONAS.put({ ...limpio, remoteId: r.id, syncStatus: 'synced' });
                    continue;
                }
                if (!map[r.id]) {
                    await DB_PERSONAS.put({
                        _id: 'remote-' + r.id,
                        nombres: r.nombres, apellidos: r.apellidos,
                        tipoDocumento: r.tipoDocumento, documento: r.documento,
                        direccion: r.direccion, telefono: r.telefono,
                        ciudad: r.ciudad, usuario: r.usuario,
                        remoteId: r.id, syncStatus: 'synced'
                    });
                }
            }
        } catch (err) { console.warn('[Sync Personas down]', err.message); }
    }

    // ---- MASCOTAS ----
    async syncMascotas() {
        const result  = await DB_MASCOTAS.allDocs({ include_docs: true });
        const pending = result.rows.filter(r =>
            r.doc.syncStatus && r.doc.syncStatus !== 'synced' && !r.doc._id.startsWith('_design')
        );
        for (const row of pending) {
            const doc = row.doc;
            try {
                if (doc.syncStatus === 'pending_create') {

                    // Subir foto a Cloudinary si es Base64
                    let fotoUrl = doc.fotografia || '';
                    if (fotoUrl.startsWith('data:')) {
                        fotoUrl = await subirFotoCloudinary(fotoUrl);
                    } else if (!fotoUrl.startsWith('http')) {
                        fotoUrl = `https://placehold.co/150x150/C5C2FF/7A75C9?text=${encodeURIComponent(doc.nombre)}`;
                    }

                    const payload = {
                        nombre:     doc.nombre,
                        tipo:       doc.tipo,
                        genero:     doc.genero || '',
                        edad:       doc.edad,
                        fotografia: fotoUrl
                    };
                    const res = await fetch(`${API_URL}/api/v1/mascotas`, {
                        method: 'POST', headers: getHeaders(true),
                        body: JSON.stringify(payload)
                    });
                    if (!res.ok) {
                        const det = await res.text().catch(() => '');
                        throw new Error(`HTTP ${res.status}: ${det}`);
                    }
                    const created = await res.json();
                    await DB_MASCOTAS.put({ ...doc, fotografia: fotoUrl, remoteId: created.id, syncStatus: 'synced' });
                    prefetchImagen(fotoUrl);
                    console.log('[Sync Mascotas] ✓', created.id);

                } else if (doc.syncStatus === 'pending_update' && doc.remoteId) {
                    const res = await fetch(`${API_URL}/api/v1/mascotas/${doc.remoteId}`, {
                        method: 'PATCH', headers: getHeaders(true),
                        body: JSON.stringify({ nombre: doc.nombre, tipo: doc.tipo, genero: doc.genero, edad: doc.edad })
                    });
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                    await DB_MASCOTAS.put({ ...doc, syncStatus: 'synced' });

                } else if (doc.syncStatus === 'pending_delete') {
                    if (doc.remoteId) {
                        const res = await fetch(`${API_URL}/api/v1/mascotas/${doc.remoteId}`, {
                            method: 'DELETE', headers: getHeaders(true)
                        });
                        if (!res.ok && res.status !== 404) throw new Error(`HTTP ${res.status}`);
                    }
                    await DB_MASCOTAS.remove(doc);
                }
            } catch (err) {
                console.error('[Sync Mascotas]', doc._id, err.message);
            }
        }

        try {
            const res = await fetch(`${API_URL}/api/v1/mascotas`, { headers: getHeaders(false) });
            if (!res.ok) return;
            const remotas = await res.json();
            const local   = await DB_MASCOTAS.allDocs({ include_docs: true });
            const map     = {};
            local.rows.forEach(r => { if (r.doc.remoteId) map[r.doc.remoteId] = true; });
            for (const r of remotas) {
                if (!map[r.id]) {
                    await DB_MASCOTAS.put({
                        _id: 'remote-' + r.id,
                        nombre: r.nombre, tipo: r.tipo, genero: r.genero || '',
                        edad: r.edad, fotografia: r.fotografia || '',
                        remoteId: r.id, syncStatus: 'synced'
                    });
                    if (r.fotografia) prefetchImagen(r.fotografia);
                }
            }
        } catch (err) { console.warn('[Sync Mascotas down]', err.message); }
    }

    // ---- CENSOS ----
    async syncCensos() {
        const result  = await DB_CENSOS.allDocs({ include_docs: true });
        const pending = result.rows.filter(r =>
            r.doc.syncStatus === 'pending_create' && !r.doc._id.startsWith('_design')
        );
        const filasMascotas = (await DB_MASCOTAS.allDocs({ include_docs: true })).rows;
        const filasPersonas = (await DB_PERSONAS.allDocs({ include_docs: true })).rows;

        for (const row of pending) {
            const doc = row.doc;
            try {
                const idMascota = resolverRemoteId(doc.idMascota, filasMascotas);
                const idDueno   = resolverRemoteId(doc.idDueno, filasPersonas);

                if (!idMascota) {
                    console.warn('[Sync Censos] Mascota sin remoteId — sincroniza de nuevo:', doc._id);
                    continue;
                }
                if (!idDueno) {
                    console.warn('[Sync Censos] Dueño sin remoteId — sincroniza de nuevo:', doc._id);
                    continue;
                }

                const payload = {
                    idMascota: idMascota,
                    idDueno:    idDueno,
                    fotografia: doc.fotografia,
                    lat:        doc.lat,
                    lon:        doc.lon,
                    idProyecto: doc.idProyecto,
                    color:      doc.color
                };
                const res = await fetch(`${API_URL}/api/v1/censos`, {
                    method: 'POST', headers: getHeaders(true),
                    body: JSON.stringify(payload)
                });
                if (!res.ok) {
                    const det = await res.text().catch(() => '');
                    throw new Error(`HTTP ${res.status}: ${det}`);
                }
                const created = await res.json();
                await DB_CENSOS.put({
                    ...doc,
                    idMascota: idMascota,
                    idDueno: idDueno,
                    remoteId: created.id,
                    syncStatus: 'synced'
                });
                console.log('[Sync Censos] ✓', created.id);
            } catch (err) {
                console.error('[Sync Censos]', doc._id, err.message);
            }
        }

        try {
        const res = await fetch(`${API_URL}/api/v1/censos`, {
            headers: getHeaders(true)
        });

        if (!res.ok) return;

        let remotos = await res.json();

        remotos = remotos.filter(r =>
            r.idProyecto === 'PWA_GRUPO_08'
        );

        for (const r of remotos) {

            let existente = null;

            try {
                existente = await DB_CENSOS.get('remote-' + r.id);
            } catch(e) {}

            await DB_CENSOS.put({
                _id: 'remote-' + r.id,
                _rev: existente?._rev,

                remoteId: r.id,

                idMascota: r.idMascota,
                idDueno: r.idDueno,

                mascota: r.mascota,
                dueno: r.dueno,

                fotografia: r.fotografia,
                lat: r.lat,
                lon: r.lon,

                idProyecto: r.idProyecto,
                color: r.color,

                syncStatus: 'synced'
            });

            if (r.fotografia) prefetchImagen(r.fotografia);
            if (r.fotografiaCenso) prefetchImagen(r.fotografiaCenso);
            if (r.mascota?.fotografia) prefetchImagen(r.mascota.fotografia);

            console.log('[Sync Censos DOWN] ✓', r.id);
        }

    } catch(err) {
        console.warn('[Sync Censos down]', err.message);
    }
    }
}

const syncManager = new SyncManager();
function sincronizarTodo() { return syncManager.sync(); }