let inventario = [];
let celdas = [];
let celdaResaltada = null;
let itemRetiro = null;
let mostrarAlta = false;

// ---------- Ticket imprimible / PDF (estilo ticket de supermercado) ----------
function generarTicket(t) {
    const w = window.open('', '_blank', 'width=360,height=720');
    if (!w) {
        alert('Permite ventanas emergentes para imprimir el ticket');
        return;
    }
    const fecha = new Date(t.fechaHora || Date.now()).toLocaleString();

    const fila = (label, valor) => `
        <div class="fila">
            <span class="label">${label}</span>
            <span class="valor">${(valor === undefined || valor === null || valor === '') ? '—' : valor}</span>
        </div>`;

    w.document.write(`<!DOCTYPE html>
<html>
<head>
  <title>Ticket ${t.tipo}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: 'Courier New', Courier, monospace;
      width: 300px;
      margin: 0 auto;
      padding: 18px 14px;
      color: #000;
      font-size: 12px;
      line-height: 1.5;
    }
    .centro { text-align: center; }
    h1 {
      font-size: 15px;
      letter-spacing: 3px;
      margin: 0 0 2px;
      text-transform: uppercase;
    }
    .sub { font-size: 10px; }
    .linea {
      border-top: 1px dashed #000;
      margin: 10px 0;
    }
    .tipo {
      font-size: 13px;
      font-weight: bold;
      text-align: center;
      margin: 4px 0 10px;
      letter-spacing: 1px;
    }
    .fila {
      display: flex;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 4px;
    }
    .fila .label { color: #333; white-space: nowrap; }
    .fila .valor { font-weight: bold; text-align: right; }
    .firma { margin-top: 18px; }
    .firma .renglon {
      border-top: 1px solid #000;
      margin-top: 34px;
      padding-top: 3px;
      font-size: 10px;
      text-align: center;
    }
    .pie {
      margin-top: 16px;
      font-size: 9px;
      text-align: center;
      color: #444;
    }
  </style>
</head>
<body>
  <div class="centro">
    <h1>Almacén</h1>
    <div class="sub">${t.empresa || ''}<br>${fecha}</div>
  </div>
  <div class="linea"></div>
  <div class="tipo">${t.tipo === 'Entrada' ? '*** ENTRADA DE MATERIAL ***' : '*** SALIDA DE MATERIAL ***'}</div>

  ${fila('N° Parte', t.numeroParte)}
  ${fila('Descripción', t.descripcion)}
  ${fila('Cantidad', t.cantidad)}
  ${fila('Celda', t.celda)}
  ${fila('Lote', t.lote)}
  ${fila('Serial', t.serial)}

  <div class="linea"></div>

  ${fila('N° Empleado', t.numeroEmpleado)}
  ${fila('Nombre', t.nombreEmpleado)}

  <div class="linea"></div>

  <div class="firma">
    <div class="renglon">Nombre y firma del empleado</div>
    <div class="renglon">Validó (Supervisor / Jefe de almacén)</div>
  </div>

  <div class="linea"></div>
  <div class="pie">Documento generado automáticamente<br>${fecha}</div>
  <script>window.onload = function () { window.print(); }<\/script>
</body>
</html>`);
    w.document.close();
}

// ---------- Colores de existencia ----------
// Niveles de stock: color, texto de la leyenda y color de letra legible sobre ese fondo.
const NIVELES_STOCK = [
    { id: 'vacio', color: '#d1d5db', texto: '#111827', label: 'Vacío' },
    { id: 'bajo', color: '#f59e0b', texto: '#111827', label: 'Stock bajo (menos de 5)' },
    { id: 'medio', color: '#3b82f6', texto: '#ffffff', label: 'Stock medio (5 a 19)' },
    { id: 'ok', color: '#16a34a', texto: '#ffffff', label: 'Stock OK (20 o más)' }
];

function nivelPorStock(total, tiene) {
    if (!tiene || total <= 0) return NIVELES_STOCK[0];
    if (total < 5) return NIVELES_STOCK[1];
    if (total < 20) return NIVELES_STOCK[2];
    return NIVELES_STOCK[3];
}

function colorPorStock(total, tiene) {
    return nivelPorStock(total, tiene).color;
}

// ---------- Leyenda de colores ----------
function crearLeyenda() {
    if (document.getElementById('leyendaStock')) return; // ya existe, no duplicar

    const cont = document.createElement('div');
    cont.id = 'leyendaStock';
    cont.style.display = 'flex';
    cont.style.flexWrap = 'wrap';
    cont.style.gap = '18px';
    cont.style.margin = '10px 0 18px';
    cont.style.fontSize = '12px';
    cont.style.color = '#444';
    cont.style.fontFamily = 'inherit';

    NIVELES_STOCK.forEach(n => {
        const item = document.createElement('div');
        item.style.display = 'flex';
        item.style.alignItems = 'center';
        item.style.gap = '6px';

        const bolita = document.createElement('span');
        bolita.style.width = '12px';
        bolita.style.height = '12px';
        bolita.style.borderRadius = '50%';
        bolita.style.background = n.color;
        bolita.style.display = 'inline-block';
        bolita.style.border = '1px solid rgba(0,0,0,0.2)';
        bolita.style.flex = '0 0 auto';

        const texto = document.createElement('span');
        texto.textContent = n.label;

        item.appendChild(bolita);
        item.appendChild(texto);
        cont.appendChild(item);
    });

    const grid = document.getElementById('gridCroquis');
    if (grid) grid.insertAdjacentElement('beforebegin', cont);
}

function claseBadge(cantidad) {
    if (cantidad < 5) return 'badge badge-bajo';
    if (cantidad < 20) return 'badge badge-medio';
    return 'badge badge-ok';
}

// ---------- Sesión ----------
fetch('/api/sesion-actual')
    .then(res => res.json())
    .then(data => {
        if (!data.logueado) {
            window.location.href = '/index.html';
        } else {
            const el = document.getElementById('empresaNombre');
            if (el) el.textContent = data.empresa;
            cargarDatos();
        }
    });

document.getElementById('logoutBtn').addEventListener('click', () => {
    fetch('/api/logout', { method: 'POST' }).then(() => {
        window.location.href = '/index.html';
    });
});

// ---------- Cargar datos ----------
async function cargarDatos() {
    const busqueda = document.getElementById('busqueda').value;
    try {
        const [resInv, resCeldas] = await Promise.all([
            fetch(`/api/inventario?q=${encodeURIComponent(busqueda)}`),
            fetch('/api/celdas')
        ]);
        inventario = await resInv.json();
        celdas = await resCeldas.json();
        renderizarCroquis();
        renderizarTabla();
    } catch (err) {
        console.error(err);
    }
}

// Búsqueda con debounce
let timeoutBusqueda;
document.getElementById('busqueda').addEventListener('input', () => {
    clearTimeout(timeoutBusqueda);
    timeoutBusqueda = setTimeout(cargarDatos, 300);
});

// ---------- Croquis ----------
function renderizarCroquis() {
    const maxX = celdas.length ? Math.max(...celdas.map(c => c.PosX)) : 10;
    const maxY = celdas.length ? Math.max(...celdas.map(c => c.PosY)) : 10;
    const grid = document.getElementById('gridCroquis');
    grid.style.gridTemplateColumns = `repeat(${maxX}, 40px)`;
    grid.style.gridTemplateRows = `repeat(${maxY}, 40px)`;
    grid.innerHTML = '';

    celdas.forEach(celda => {
        const div = document.createElement('div');
        div.className = 'celda';
        div.style.gridColumn = celda.PosX;
        div.style.gridRow = celda.PosY;

        if (celda.Tipo === 'Estante') {
            const items = inventario.filter(i => i.Celda === celda.CodigoCelda);
            const total = items.reduce((a, i) => a + i.Cantidad, 0);
            const colorStock = colorPorStock(total, items.length > 0);
            // Ícono de estantería por encima del color según nivel de stock
            div.style.background = `url('/images/estante.svg') center/94% no-repeat, ${colorStock}`;
            div.textContent = celda.CodigoCelda;
            div.title = `Celda: ${celda.CodigoCelda} · Stock: ${total}`;
            div.style.cursor = mostrarAlta ? 'crosshair' : 'default';

            if (celdaResaltada === celda.CodigoCelda) {
                div.classList.add('resaltada');
                if (mostrarAlta) div.classList.add('seleccionada');
            }

            div.addEventListener('click', () => {
                if (mostrarAlta) {
                    document.getElementById('altaCelda').value = celda.CodigoCelda;
                    celdaResaltada = celda.CodigoCelda;
                    renderizarCroquis();
                }
            });
        } else if (celda.Tipo === 'Pasillo') {
            div.style.background = "url('/images/pasillo.svg') center/cover";
            div.textContent = '';
            div.title = 'Pasillo';
        } else if (celda.Tipo === 'Pared') {
            div.style.background = "url('/images/pared.svg') center/cover";
            div.textContent = '';
            div.title = 'Pared';
        } else if (celda.Tipo === 'Puerta') {
            div.style.background = "url('/images/puerta.svg') center/65% no-repeat, #c4a574";
            div.textContent = '';
            div.title = 'Puerta';
        } else if (celda.Tipo === 'Zona') {
            div.style.background = "url('/images/zona.svg') center/60% no-repeat, #f0e6d2";
            div.textContent = '';
            div.title = 'Zona de trabajo';
        } else {
            div.style.background = '#d1d5db';
            div.textContent = celda.Tipo ? celda.Tipo.charAt(0) : '';
        }

        grid.appendChild(div);
    });
}

// ---------- Tabla ----------
function renderizarTabla() {
    const tbody = document.getElementById('tablaInventario');

    if (inventario.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="7" class="vacio">No se encontraron materiales</td>
            </tr>`;
        return;
    }

    tbody.innerHTML = inventario.map(item => `
        <tr>
            <td>${item.NumeroParte}</td>
            <td>${item.Descripcion}</td>
            <td><span class="${claseBadge(item.Cantidad)}">${item.Cantidad}</span></td>
            <td>${item.Serial || '—'}</td>
            <td>${item.Lote || '—'}</td>
            <td><strong>${item.Celda}</strong></td>
            <td>
                <button class="btn btn-ghost" onclick="abrirRetiro(${item.IdInventario})">
                    Retirar
                </button>
            </td>
        </tr>
    `).join('');
}

function resaltar(codigo) {
    if (!mostrarAlta) {
        celdaResaltada = codigo;
        renderizarCroquis();
    }
}

// ---------- Modal Alta ----------
document.getElementById('btnAgregar').addEventListener('click', () => {
    mostrarAlta = true;
    document.getElementById('hintAlta').style.display = 'inline';
    document.getElementById('modalAlta').classList.add('activo');
    document.getElementById('altaFecha').value = new Date().toISOString().split('T')[0];
    document.getElementById('altaCelda').value = '';
    celdaResaltada = null;
    renderizarCroquis();
});

document.getElementById('cancelarAlta').addEventListener('click', () => {
    mostrarAlta = false;
    document.getElementById('hintAlta').style.display = 'none';
    document.getElementById('modalAlta').classList.remove('activo');
    document.getElementById('formAlta').reset();
    celdaResaltada = null;
    renderizarCroquis();
});

document.getElementById('altaNumeroParte').addEventListener('blur', async (e) => {
    const numero = e.target.value;
    if (!numero) return;
    try {
        const res = await fetch(`/api/partes/${encodeURIComponent(numero)}`);
        const data = await res.json();
        if (data.existe) {
            document.getElementById('altaDescripcion').value = data.descripcion;
        }
    } catch (err) {}
});

document.getElementById('formAlta').addEventListener('submit', async (e) => {
    e.preventDefault();
    const celda = document.getElementById('altaCelda').value;
    if (!celda) return alert('Debes seleccionar una celda en el croquis.');

    const body = {
        numeroParte: document.getElementById('altaNumeroParte').value,
        descripcion: document.getElementById('altaDescripcion').value,
        cantidad: Number(document.getElementById('altaCantidad').value),
        serial: document.getElementById('altaSerial').value,
        lote: document.getElementById('altaLote').value,
        celda: celda,
        fecha: document.getElementById('altaFecha').value,
        numeroEmpleado: document.getElementById('altaNumeroEmpleado').value,
        nombreEmpleado: document.getElementById('altaNombreEmpleado').value
    };

    try {
        const res = await fetch('/api/inventario', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        const data = await res.json();
        if (res.ok) {
            document.getElementById('cancelarAlta').click();
            if (data.ticket) generarTicket(data.ticket);
            else alert('Material agregado con éxito');
            await cargarDatos();
        } else {
            alert(data.error || 'Error al guardar');
        }
    } catch (err) {
        alert('Error de conexión');
    }
});

// ---------- Retiro ----------
window.abrirRetiro = function (id) {
    itemRetiro = inventario.find(i => i.IdInventario === id);
    if (!itemRetiro) return;

    document.getElementById('retiroInfo').innerHTML =
        `<strong>${itemRetiro.NumeroParte}</strong> — ${itemRetiro.Descripcion}<br>
         Existencia actual: <strong>${itemRetiro.Cantidad}</strong>`;

    document.getElementById('retiroCantidad').value = 1;
    document.getElementById('retiroCantidad').max = itemRetiro.Cantidad;

    // limpiar campos de empleado si existen
    const ne = document.getElementById('retiroNumeroEmpleado');
    const no = document.getElementById('retiroNombreEmpleado');
    if (ne) ne.value = '';
    if (no) no.value = '';

    document.getElementById('modalRetiro').classList.add('activo');
};

document.getElementById('cancelarRetiro').addEventListener('click', () => {
    document.getElementById('modalRetiro').classList.remove('activo');
    itemRetiro = null;
});

document.getElementById('formRetiro').addEventListener('submit', async (e) => {
    e.preventDefault();

    if (!itemRetiro) {
        alert('No hay material seleccionado');
        return;
    }

    const cantidad = Number(document.getElementById('retiroCantidad').value);
    const numeroEmpleado = document.getElementById('retiroNumeroEmpleado')?.value || '';
    const nombreEmpleado = document.getElementById('retiroNombreEmpleado')?.value || '';

    if (!numeroEmpleado || !nombreEmpleado) {
        alert('Debes indicar número y nombre del empleado');
        return;
    }

    if (cantidad > itemRetiro.Cantidad) {
        alert('No puedes retirar más de lo que hay en existencia');
        return;
    }

    try {
        const res = await fetch(`/api/inventario/${itemRetiro.IdInventario}/retirar`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ cantidad, numeroEmpleado, nombreEmpleado })
        });

        const data = await res.json();

        if (res.ok) {
            document.getElementById('modalRetiro').classList.remove('activo');
            itemRetiro = null;
            if (data.ticket) generarTicket(data.ticket);
            else alert('Material retirado correctamente');
            await cargarDatos();
        } else {
            alert(data.error || 'Error al retirar el material');
        }
    } catch (err) {
        console.error(err);
        alert('Error de conexión con el servidor');
    }
});

