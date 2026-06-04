
let mapaLeaflet = null;

function initMap() {
    if (mapaLeaflet) { mapaLeaflet.remove(); mapaLeaflet = null; }

    mapaLeaflet = L.map('map').setView([5.535, -73.367], 13);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '© OpenStreetMap contributors'
    }).addTo(mapaLeaflet);

    cargarMarcadores();
}

async function cargarMarcadores() {
    const loader = document.getElementById('mapLoader');
    if (loader) loader.style.display = 'flex';

    try {
        const res = await fetch(`${API_URL}/api/v1/censos`);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const censos = await res.json();

        const censosFiltrados = censos.filter(
            c => c.idProyecto === 'PWA_GRUPO_08'
        );

        if (!censosFiltrados || censosFiltrados.length === 0) {
            mostrarToast('No hay censos registrados aún.', 'info');
            return;
        }

        let i = 0;
        function procesarLote() {
            const fin = Math.min(i + 20, censosFiltrados.length);
            for (; i < fin; i++) dibujarMarcador(censosFiltrados[i]);
            if (i < censosFiltrados.length) {
                requestAnimationFrame(procesarLote);
            } else {
                if (loader) loader.style.display = 'none';
            }
        }
        requestAnimationFrame(procesarLote);

    } catch (err) {
        console.error('[Mapa] Error:', err);
        if (loader) loader.style.display = 'none';
        mostrarToast('No se pudieron cargar los censos.', 'warning');
    }
}

function dibujarMarcador(censo) {
    if (!censo.lat || !censo.lon || !mapaLeaflet) return;

    const color = censo.color || '#534AB7';
    const m = censo.mascota || {};
    const d = censo.dueno   || {};

    const customIcon = L.divIcon({
        className: '',
        html: `
        <svg width="32" height="40" viewBox="0 0 32 40" xmlns="http://www.w3.org/2000/svg">
          <path d="M16 0 C7.16 0 0 7.16 0 16 C0 27 16 40 16 40 C16 40 32 27 32 16 C32 7.16 24.84 0 16 0Z"
            fill="${color}" stroke="white" stroke-width="2"/>
          <text x="16" y="22" text-anchor="middle" font-size="14" fill="white">🐾</text>
        </svg>`,
        iconSize:    [32, 40],
        iconAnchor:  [16, 40],
        popupAnchor: [0, -40]
    });

    const marker = L.marker([censo.lat, censo.lon], { icon: customIcon });
    marker.bindPopup(construirPopup(censo), { maxWidth: 260 });
    marker.addTo(mapaLeaflet);
}

async function construirPopup(c) {

    let mascota = c.mascota || null;
    let dueno   = c.dueno   || null;

    if (!mascota && c.idMascota) {

        try {

            const mResult = await DB_MASCOTAS.allDocs({
                include_docs: true
            });

            mascota = mResult.rows
                .map(r => r.doc)
                .find(d =>
                    d.remoteId === c.idMascota ||
                    d._id === c.idMascota
                );

        } catch(e) {}
    }

    if (!dueno && c.idDueno) {

        try {

            const pResult = await DB_PERSONAS.allDocs({
                include_docs: true
            });

            dueno = pResult.rows
                .map(r => r.doc)
                .find(d =>
                    d.remoteId === c.idDueno ||
                    d._id === c.idDueno
                );

        } catch(e) {}
    }

    mascota = mascota || {};
    dueno   = dueno   || {};

    const color = c.color || '#534AB7';

    const fotoHTML = c.fotografiaCenso
        ? `<img src="${c.fotografiaCenso}"
            style="width:100%;max-height:110px;object-fit:cover;border-radius:6px;margin-top:6px;">`
        : '';

    return `
    <div style="font-family:sans-serif;font-size:13px;min-width:200px;">

      <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">

        <div style="
            width:38px;
            height:38px;
            border-radius:50%;
            background:${color};
            display:flex;
            align-items:center;
            justify-content:center;
            color:white;
            font-size:18px;
        ">
            🐾
        </div>

        <div>
          <strong style="font-size:14px;">
            ${mascota.nombre || 'Sin nombre'}
          </strong><br>

          <span style="color:#666;">
            ${mascota.tipo || 'Mascota'}
            ${mascota.edad != null ? ' · ' + mascota.edad + ' años' : ''}
          </span>
        </div>

      </div>

      <hr style="margin:5px 0;">

      <p style="margin:3px 0;">
        <strong>👤</strong>
        ${dueno.nombres || ''} ${dueno.apellidos || ''}
      </p>

      <p style="margin:3px 0;">
        <strong>📞</strong>
        ${dueno.telefono || 'N/A'}
      </p>

      <p style="margin:3px 0;">
        <span style="
            background:${color};
            color:white;
            padding:1px 6px;
            border-radius:4px;
            font-size:11px;
        ">
            ${c.idProyecto || ''}
        </span>
      </p>

      ${fotoHTML}

    </div>`;
}

function mostrarToast(msg, tipo) {
    const t = document.getElementById('mapToast');
    if (!t) return;
    t.textContent = msg;
    t.className = `map-toast alert-${tipo}`;
    t.style.display = 'block';
    setTimeout(() => t.style.display = 'none', 4000);
}
