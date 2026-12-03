let celdas = [];
let celdasOcupadas = new Set(); // Códigos de celda que actualmente tienen material
let columnas = 15;
let filas = 10;
let herramienta = 'Estante';
let dibujando = false;

const colores = {
    'Estante': '#4ade80',
    'Pasillo': '#e2e8f0',
    'Pared': '#475569',
    'Puerta': '#8b5cf6',
    'Zona': '#93c5fd',
    'Borrar': '#fca5a5'
};

fetch('/api/sesion-actual')
    .then(res => res.json())
    .then(data => {
        if (!data.logueado) {
            window.location.href = '/index.html';
        } else {
            verificarDesbloqueo();
        }
    })
    .catch(() => {
        window.location.href = '/index.html';
    });

async function verificarDesbloqueo() {
    try {
        const res = await fetch('/api/estado-desbloqueo');
        const data = await res.json();
        if (data.desbloqueado) {
            mostrarContenido();
            cargarCeldas();
        } else {
            mostrarBloqueo();
        }
    } catch (err) {
        console.error(err);
        mostrarBloqueo();
    }
}

function mostrarBloqueo() {
    const bloqueo = document.getElementById('bloqueoPantalla');
    bloqueo.classList.add('visible');
    bloqueo.classList.remove('oculto');
    document.getElementById('contenidoEditor').classList.add('oculto');
    const badge = document.getElementById('badgeAdmin');
    const btnSalir = document.getElementById('btnSalirAdmin');
    if (badge) badge.style.display = 'none';
    if (btnSalir) btnSalir.style.display = 'none';
    const input = document.getElementById('inputPassword');
    if (input) {
        input.value = '';
        setTimeout(() => input.focus(), 50);
    }
}

function mostrarContenido() {
    const bloqueo = document.getElementById('bloqueoPantalla');
    bloqueo.classList.remove('visible');
    bloqueo.classList.add('oculto');
    document.getElementById('contenidoEditor').classList.remove('oculto');
    const badge = document.getElementById('badgeAdmin');
    const btnSalir = document.getElementById('btnSalirAdmin');
    if (badge) badge.style.display = 'inline-block';
    if (btnSalir) btnSalir.style.display = 'inline-block';
}

document.getElementById('btnDesbloquear').addEventListener('click', desbloquear);
document.getElementById('inputPassword').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') desbloquear();
});

document.getElementById('btnSalirAdmin')?.addEventListener('click', async () => {
    try {
        await fetch('/api/bloquear-area', { method: 'POST' });
    } catch (e) { /* ignore */ }
    window.location.href = '/inicio.html';
});

async function desbloquear() {
    const password = document.getElementById('inputPassword').value;
    const errorEl = document.getElementById('errorPassword');
    errorEl.textContent = '';

    if (!password) {
        errorEl.textContent = 'Ingresa la contraseña.';
        return;
    }

    try {
        const res = await fetch('/api/verificar-password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password })
        });
        const data = await res.json();
        if (!res.ok) {
            errorEl.textContent = data.error || 'Contraseña incorrecta.';
            return;
        }
        mostrarContenido();
        cargarCeldas();
    } catch (err) {
        console.error(err);
        errorEl.textContent = 'Error de conexión.';
    }
}

function cargarCeldas() {
    Promise.all([
        fetch('/api/celdas').then(res => res.json()),
        fetch('/api/inventario').then(res => res.json())
    ])
        .then(([dataCeldas, dataInventario]) => {
            celdas = dataCeldas || [];
            celdasOcupadas = new Set((dataInventario || []).map(i => i.Celda));
            if (celdas.length > 0) {
                columnas = Math.max(...celdas.map(c => c.PosX), 15);
                filas = Math.max(...celdas.map(c => c.PosY), 10);
                document.getElementById('columnas').value = columnas;
                document.getElementById('filas').value = filas;
            }
            crearBotonesHerramientas();
            renderizar();
        })
        .catch(err => {
            console.error('Error cargando celdas o inventario:', err);
            crearBotonesHerramientas();
            renderizar();
        });
}

function crearBotonesHerramientas() {
    const cont = document.getElementById('herramientas');
    cont.innerHTML = '';

    Object.keys(colores).forEach(h => {
        const btn = document.createElement('button');
        btn.textContent = h;
        btn.style.background = colores[h];
        btn.style.color = (h === 'Pared') ? 'white' : 'black';

        if (h === herramienta) {
            btn.classList.add('activa');
        }

        btn.addEventListener('click', () => {
            herramienta = h;
            document.querySelectorAll('#herramientas button').forEach(b => b.classList.remove('activa'));
            btn.classList.add('activa');
        });

        cont.appendChild(btn);
    });
}

// Cambiar tamaño de la cuadrícula
document.getElementById('columnas').addEventListener('change', (e) => {
    columnas = Number(e.target.value) || 15;
    renderizar();
});

document.getElementById('filas').addEventListener('change', (e) => {
    filas = Number(e.target.value) || 10;
    renderizar();
});

// Mapa rápido PosX,PosY → índice en celdas (evita find en cada pintada)
let mapaCeldas = new Map();

function claveXY(x, y) {
    return x + ',' + y;
}

function reconstruirMapa() {
    mapaCeldas = new Map();
    celdas.forEach((c, i) => mapaCeldas.set(claveXY(c.PosX, c.PosY), i));
}

function pintarCeldaDOM(x, y) {
    const div = document.querySelector(`#gridEditor .celda-editor[data-x="${x}"][data-y="${y}"]`);
    if (!div) return;
    const idx = mapaCeldas.get(claveXY(x, y));
    const celda = idx !== undefined ? celdas[idx] : null;
    div.style.background = celda ? fondoParaCelda(celda.Tipo) : 'white';
    if (celda) {
        if (celda.Tipo === 'Estante') {
            div.textContent = (celda.CodigoCelda && celda.CodigoCelda !== 'Estante')
                ? celda.CodigoCelda
                : '';
        } else if (celda.Tipo === 'Pared' || celda.Tipo === 'Pasillo' || celda.Tipo === 'Puerta' || celda.Tipo === 'Zona') {
            div.textContent = '';
        } else {
            div.textContent = celda.Tipo.charAt(0);
        }
    } else {
        div.textContent = '';
    }
}

function aplicarHerramienta(x, y) {
    const key = claveXY(x, y);
    const idx = mapaCeldas.has(key) ? mapaCeldas.get(key) : -1;

    if (herramienta === 'Borrar') {
        if (idx >= 0) {
            celdas.splice(idx, 1);
            reconstruirMapa();
        }
    } else {
        const nuevaCelda = {
            PosX: x,
            PosY: y,
            Tipo: herramienta,
            CodigoCelda: herramienta
        };
        if (idx >= 0) {
            celdas[idx] = nuevaCelda;
        } else {
            celdas.push(nuevaCelda);
            mapaCeldas.set(key, celdas.length - 1);
        }
    }
    // Solo repinta esa celda (antes se redibujaba TODO el plano → se trababa)
    pintarCeldaDOM(x, y);
}

function generarCodigos() {
    const RE_CODIGO = /^([A-Z])(\d+)$/;
    const estantes = celdas.filter(c => c.Tipo === 'Estante');

    // Una celda "conserva" su código si ya tiene uno con formato válido
    // (letra+número) de una vez anterior — tenga o no material. Solo las
    // celdas NUEVAS (recién pintadas con la herramienta "Estante", que
    // todavía traen CodigoCelda === 'Estante') necesitan un código nuevo.
    // Esto evita que borrar o agregar un estante le cambie el número a
    // los demás estantes de la fila, que antes se recalculaban TODOS en
    // cada guardado.
    const tieneCodigoValido = c => c.CodigoCelda && RE_CODIGO.test(c.CodigoCelda);
    const conservar = estantes.filter(tieneCodigoValido);
    const nuevas = estantes.filter(c => !tieneCodigoValido(c));

    // Letra por fila: toda fila que ya tenga alguna celda con código válido
    // conserva esa letra para siempre. Las filas totalmente nuevas reciben
    // la siguiente letra libre, en orden visual (de arriba hacia abajo).
    const letraPorFila = {};
    const letrasUsadas = new Set();
    conservar.forEach(c => {
        const m = c.CodigoCelda.match(RE_CODIGO);
        if (m && !(c.PosY in letraPorFila)) {
            letraPorFila[c.PosY] = m[1];
            letrasUsadas.add(m[1]);
        }
    });
    [...new Set(estantes.map(c => c.PosY))]
        .sort((a, b) => a - b)
        .forEach(y => {
            if (y in letraPorFila) return;
            let letra, i = 0;
            do {
                letra = String.fromCharCode(65 + (i % 26));
                i++;
            } while (letrasUsadas.has(letra));
            letraPorFila[y] = letra;
            letrasUsadas.add(letra);
        });

    // Números ya ocupados por fila (por las celdas que conservan su código)
    const numerosPorFila = {};
    conservar.forEach(c => {
        const m = c.CodigoCelda.match(RE_CODIGO);
        if (m) (numerosPorFila[c.PosY] ??= new Set()).add(Number(m[2]));
    });

    // A las celdas NUEVAS se les asigna, en orden visual (izquierda a
    // derecha dentro de su fila), el siguiente número que no esté tomado
    // ya en esa fila (reutiliza huecos dejados por celdas borradas, en vez
    // de correr la numeración de las demás).
    const nuevoCodigo = new Map();
    const nuevasPorFila = {};
    nuevas.forEach(c => (nuevasPorFila[c.PosY] ??= []).push(c));

    Object.keys(nuevasPorFila).forEach(y => {
        nuevasPorFila[y]
            .sort((a, b) => a.PosX - b.PosX)
            .forEach(c => {
                const usados = (numerosPorFila[y] ??= new Set());
                let numero = 1;
                while (usados.has(numero)) numero++;
                usados.add(numero);
                nuevoCodigo.set(c, `${letraPorFila[y]}${numero}`);
            });
    });

    celdas = celdas.map(celda => {
        if (celda.Tipo !== 'Estante') {
            return { ...celda, CodigoCelda: celda.Tipo };
        }
        if (tieneCodigoValido(celda)) {
            return celda; // ya tiene código asignado: no se toca
        }
        return { ...celda, CodigoCelda: nuevoCodigo.get(celda) };
    });

    return celdas;
}

async function guardarCeldasEnServidor(lista) {
    const res = await fetch('/api/celdas', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ celdas: lista })
    });

    let data = null;
    const texto = await res.text();
    try {
        data = texto ? JSON.parse(texto) : null;
    } catch (_) {
        data = null;
    }

    if (!res.ok) {
        const msg = (data && data.error)
            || (res.status === 401 ? 'Sesión expirada. Vuelve a iniciar sesión.' : null)
            || (res.status === 403 ? 'Área bloqueada. Vuelve a desbloquear con la contraseña.' : null)
            || `Error del servidor (${res.status})`;
        throw new Error(msg);
    }
    return data;
}

document.getElementById('btnGuardar').addEventListener('click', async () => {
    const btn = document.getElementById('btnGuardar');
    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Guardando…';
    }

    try {
        try {
            const resInv = await fetch('/api/inventario', { credentials: 'same-origin' });
            if (resInv.ok) {
                const inv = await resInv.json();
                celdasOcupadas = new Set((inv || []).map(i => i.Celda));
            }
        } catch (err) {
            console.warn('No se pudo refrescar inventario antes de guardar:', err);
        }

        const finales = generarCodigos();
        await guardarCeldasEnServidor(finales);

        alert('Distribución guardada correctamente.');
        celdas = finales;
        reconstruirMapa();
        renderizar();
    } catch (err) {
        console.error(err);
        alert(err.message || 'Error de conexión con el servidor');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.textContent = 'Guardar';
        }
    }
});

document.getElementById('btnReiniciar').addEventListener('click', async () => {
    if (!confirm('¿Borrar todas las celdas? No se puede si hay material en algún estante.')) return;
    try {
        await guardarCeldasEnServidor([]);
        celdas = [];
        reconstruirMapa();
        renderizar();
        alert('Plano reiniciado.');
    } catch (e) {
        alert(e.message || 'Error de conexión');
    }
});

// Íconos de fondo por tipo de celda (guarda los .svg en public/images/)
function fondoParaCelda(tipo) {
    switch (tipo) {
        case 'Pared':
            return "url('/images/pared.svg') center/cover";
        case 'Pasillo':
            return "url('/images/pasillo.svg') center/cover";
        case 'Estante':
            return `url('/images/estante.svg') center/94% no-repeat, ${colores.Estante}`;
        case 'Zona':
            return `url('/images/zona.svg') center/60% no-repeat, ${colores.Zona}`;
        case 'Puerta':
            return `url('/images/puerta.svg') center/65% no-repeat, ${colores.Puerta}`;
        default:
            return colores[tipo] || 'white';
    }
}

function renderizar() {
    const grid = document.getElementById('gridEditor');
    if (!grid) {
        console.error('No se encontró el elemento #gridEditor');
        return;
    }

    reconstruirMapa();

    const cellPx = window.innerWidth < 480 ? 38 : 42;
    grid.style.gridTemplateColumns = `repeat(${columnas}, ${cellPx}px)`;
    grid.style.gridTemplateRows = `repeat(${filas}, ${cellPx}px)`;
    grid.innerHTML = '';

    // Un solo listener en el grid (delegation) — mucho más ligero
    const frag = document.createDocumentFragment();

    for (let y = 1; y <= filas; y++) {
        for (let x = 1; x <= columnas; x++) {
            const idx = mapaCeldas.get(claveXY(x, y));
            const celda = idx !== undefined ? celdas[idx] : null;
            const div = document.createElement('div');
            div.className = 'celda-editor';
            div.dataset.x = String(x);
            div.dataset.y = String(y);
            div.style.gridColumn = x;
            div.style.gridRow = y;
            div.style.background = celda ? fondoParaCelda(celda.Tipo) : 'white';

            if (celda) {
                if (celda.Tipo === 'Estante') {
                    div.textContent = (celda.CodigoCelda && celda.CodigoCelda !== 'Estante')
                        ? celda.CodigoCelda
                        : '';
                } else if (celda.Tipo === 'Pared' || celda.Tipo === 'Pasillo' || celda.Tipo === 'Puerta' || celda.Tipo === 'Zona') {
                    div.textContent = '';
                } else {
                    div.textContent = celda.Tipo.charAt(0);
                }
            }

            frag.appendChild(div);
        }
    }

    grid.appendChild(frag);

    if (!grid.dataset.listenersBound) {
        grid.dataset.listenersBound = '1';

        grid.addEventListener('mousedown', (e) => {
            const cel = e.target.closest('.celda-editor');
            if (!cel || !grid.contains(cel)) return;
            e.preventDefault();
            dibujando = true;
            aplicarHerramienta(Number(cel.dataset.x), Number(cel.dataset.y));
        });

        grid.addEventListener('mouseover', (e) => {
            if (!dibujando) return;
            const cel = e.target.closest('.celda-editor');
            if (!cel || !grid.contains(cel)) return;
            aplicarHerramienta(Number(cel.dataset.x), Number(cel.dataset.y));
        });

        // Táctil (tablets / pantallas de almacén)
        grid.addEventListener('touchstart', (e) => {
            const t = e.touches[0];
            if (!t) return;
            const el = document.elementFromPoint(t.clientX, t.clientY);
            const cel = el && el.closest ? el.closest('.celda-editor') : null;
            if (!cel || !grid.contains(cel)) return;
            e.preventDefault();
            dibujando = true;
            aplicarHerramienta(Number(cel.dataset.x), Number(cel.dataset.y));
        }, { passive: false });

        grid.addEventListener('touchmove', (e) => {
            if (!dibujando) return;
            const t = e.touches[0];
            if (!t) return;
            const el = document.elementFromPoint(t.clientX, t.clientY);
            const cel = el && el.closest ? el.closest('.celda-editor') : null;
            if (!cel || !grid.contains(cel)) return;
            e.preventDefault();
            aplicarHerramienta(Number(cel.dataset.x), Number(cel.dataset.y));
        }, { passive: false });
    }
}

document.addEventListener('mouseup', () => {
    dibujando = false;
});
document.addEventListener('touchend', () => {
    dibujando = false;
});
document.addEventListener('touchcancel', () => {
    dibujando = false;
});
