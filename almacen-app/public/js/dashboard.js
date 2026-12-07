const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

async function api(url, options) {
    const response = await fetch(url, options);
    if (response.status === 401) { location.href = '/index.html'; throw new Error('Sesión expirada'); }
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Error de comunicación');
    return data;
}

function render(data, alertas) {
    const resumen = data.resumen || {};
    $('totalProductos').textContent = Number(resumen.totalProductos || 0).toLocaleString('es-MX');
    $('valorInventario').textContent = Number(resumen.valorInventario || 0).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
    $('productosCriticos').textContent = Number(resumen.criticos || 0).toLocaleString('es-MX');
    $('productosAgotados').textContent = Number(resumen.agotados || 0).toLocaleString('es-MX');
    $('listaAlertas').innerHTML = alertas.length ? alertas.map(a => `<div class="alert-item"><strong>${esc(a.Tipo)}</strong><span>${esc(a.Codigo)} · ${esc(a.Nombre)}</span><b>${a.Stock} uds.</b></div>`).join('') : '<p class="tip">No hay alertas activas.</p>';
    $('movimientosHoy').innerHTML = (data.movimientosHoy || []).length ? data.movimientosHoy.map(m => `<div class="metric-row"><span>${esc(m.TipoMovimiento)}</span><strong>${Number(m.cantidad).toLocaleString('es-MX')}</strong></div>`).join('') : '<p class="tip">Sin movimientos hoy.</p>';
    $('tablaRotacion').innerHTML = (data.masVendidos || []).length ? data.masVendidos.map(p => `<tr><td>${esc(p.codigo)}</td><td>${esc(p.nombre)}</td><td>${Number(p.cantidad).toLocaleString('es-MX')}</td></tr>`).join('') : '<tr><td colspan="3" class="tip">Aún no hay ventas registradas.</td></tr>';
}

async function cargar() {
    try { render(await api('/api/dashboard'), await api('/api/alertas')); }
    catch (error) { $('listaAlertas').innerHTML = `<p class="error">${esc(error.message)}</p>`; }
}

(async function init() {
    try { const sesion = await api('/api/sesion-actual'); $('empresaNombre').textContent = sesion.empresa || ''; }
    catch (error) { return; }
    $('btnActualizar').addEventListener('click', cargar);
    $('btnExportar').addEventListener('click', () => { window.location.href = '/api/reporte-productos.csv'; });
    $('logoutBtn').addEventListener('click', async () => { await fetch('/api/logout', { method: 'POST' }); location.href = '/index.html'; });
    await cargar();
    setInterval(cargar, 60000);
})();
