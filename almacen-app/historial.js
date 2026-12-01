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
            cargarHistorial();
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
    document.getElementById('contenidoHistorial').classList.add('oculto');
    document.getElementById('badgeAdmin').style.display = 'none';
    document.getElementById('btnSalirAdmin').style.display = 'none';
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
    document.getElementById('contenidoHistorial').classList.remove('oculto');
    document.getElementById('badgeAdmin').style.display = 'inline-block';
    document.getElementById('btnSalirAdmin').style.display = 'inline-block';
}

document.getElementById('btnDesbloquear').addEventListener('click', desbloquear);
document.getElementById('inputPassword').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') desbloquear();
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
        cargarHistorial();
    } catch (err) {
        console.error(err);
        errorEl.textContent = 'Error de conexión.';
    }
}

document.getElementById('btnSalirAdmin').addEventListener('click', async () => {
    try {
        await fetch('/api/bloquear-area', { method: 'POST' });
    } catch (e) { /* ignore */ }
    window.location.href = '/inicio.html';
});

async function cargarHistorial() {
    try {
        const res = await fetch('/api/movimientos');
        if (res.status === 403) {
            mostrarBloqueo();
            return;
        }
        const movimientos = await res.json();
        const tbody = document.getElementById('tablaMovimientos');

        if (!movimientos.length) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="9" class="vacio">No hay movimientos registrados.</td>
                </tr>`;
            return;
        }

        tbody.innerHTML = movimientos.map(mov => `
            <tr>
                <td>${mov.FechaMovimiento ? new Date(mov.FechaMovimiento).toLocaleString() : '—'}</td>
                <td>
                    <span class="badge ${mov.TipoMovimiento === 'Entrada' ? 'badge-entrada' : 'badge-salida'}">
                        ${mov.TipoMovimiento || '—'}
                    </span>
                </td>
                <td>${mov.NumeroParte || '—'}</td>
                <td>${mov.Descripcion || '—'}</td>
                <td>${mov.Cantidad ?? '—'}</td>
                <td>${mov.Celda || '—'}</td>
                <td>${mov.NumeroEmpleado || '—'}</td>
                <td>${mov.NombreEmpleado || '—'}</td>
                <td>${mov.Usuario || '—'}</td>
            </tr>
        `).join('');
    } catch (err) {
        console.error(err);
        document.getElementById('tablaMovimientos').innerHTML = `
            <tr>
                <td colspan="9" class="vacio">Error al cargar el historial.</td>
            </tr>`;
    }
}

document.getElementById('btnReportePdf').addEventListener('click', generarReportePdf);

async function generarReportePdf() {
    const btn = document.getElementById('btnReportePdf');
    const textoOriginal = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Generando PDF…';

    try {
        const res = await fetch('/api/reporte-existencias');
        const data = await res.json();
        if (!res.ok) {
            alert(data.error || 'No se pudo obtener el reporte.');
            return;
        }

        const { jsPDF } = window.jspdf;
        const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });

        const pageW = doc.internal.pageSize.getWidth();
        const margin = 14;
        let y = 16;

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(16);
        doc.text('REPORTE DE EXISTENCIAS', margin, y);
        y += 7;

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(10);
        doc.setTextColor(80);
        doc.text('Empresa: ' + (data.empresa || '—'), margin, y);
        doc.text('Generado: ' + (data.generada ? new Date(data.generada).toLocaleString('es-MX') : '—'), pageW - margin, y, { align: 'right' });
        y += 6;

        doc.setDrawColor(30);
        doc.setLineWidth(0.3);
        doc.line(margin, y, pageW - margin, y);
        y += 8;

        const r = data.resumen || {};
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(11);
        doc.setTextColor(0);
        doc.text('Resumen', margin, y);
        y += 6;

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(10);
        doc.text('Total de referencias: ' + (r.totalReferencias ?? 0), margin, y);
        doc.text('Total de piezas: ' + (r.totalPiezas ?? 0), margin + 70, y);
        doc.text('Baja existencia (<= 5): ' + (r.itemsBajaExistencia ?? 0), margin + 140, y);
        y += 8;

        doc.setFontSize(9);
        doc.setTextColor(100);
        doc.text('Materiales ordenados de menor a mayor existencia. La columna Celda/Rack indica la ubicacion fisica.', margin, y);
        y += 6;

        const items = data.items || [];
        const body = items.map(item => [
            item.NumeroParte || '—',
            item.Descripcion || '—',
            String(item.Cantidad ?? 0),
            item.Celda || '—',
            item.Serial || '—',
            item.Lote || '—',
            item.Fecha ? new Date(item.Fecha).toLocaleDateString('es-MX') : '—'
        ]);

        doc.autoTable({
            startY: y,
            head: [['N° Parte', 'Descripcion', 'Cant.', 'Celda / Rack', 'Serial', 'Lote', 'Fecha ingreso']],
            body: body,
            theme: 'grid',
            styles: {
                fontSize: 8,
                cellPadding: 2.2,
                overflow: 'linebreak',
                valign: 'middle'
            },
            headStyles: {
                fillColor: [17, 17, 17],
                textColor: 255,
                fontStyle: 'bold',
                fontSize: 8
            },
            alternateRowStyles: {
                fillColor: [248, 248, 248]
            },
            columnStyles: {
                0: { cellWidth: 32 },
                1: { cellWidth: 70 },
                2: { cellWidth: 18, halign: 'right' },
                3: { cellWidth: 28 },
                4: { cellWidth: 28 },
                5: { cellWidth: 28 },
                6: { cellWidth: 28 }
            },
            didParseCell: function (hookData) {
                if (hookData.section === 'body' && hookData.column.index === 2) {
                    const cant = Number(hookData.cell.raw);
                    if (Number.isFinite(cant) && cant <= 5) {
                        hookData.cell.styles.fillColor = [255, 243, 224];
                        hookData.cell.styles.fontStyle = 'bold';
                        hookData.cell.styles.textColor = [154, 52, 18];
                    }
                }
            },
            margin: { left: margin, right: margin },
            didDrawPage: function (hookData) {
                const pageCount = doc.internal.getNumberOfPages();
                const pageCurrent = hookData.pageNumber;
                doc.setFontSize(8);
                doc.setTextColor(120);
                doc.text(
                    'Pagina ' + pageCurrent + ' de ' + pageCount + '  ·  Sistema de Almacen',
                    pageW / 2,
                    doc.internal.pageSize.getHeight() - 8,
                    { align: 'center' }
                );
            }
        });

        const nombreArchivo = 'reporte-existencias_' + (data.empresa || 'almacen').replace(/\s+/g, '_') + '_' + new Date().toISOString().slice(0, 10) + '.pdf';
        doc.save(nombreArchivo);
    } catch (err) {
        console.error(err);
        alert('Error al generar el PDF. Revisa la conexion o la consola.');
    } finally {
        btn.disabled = false;
        btn.textContent = textoOriginal;
    }
}
