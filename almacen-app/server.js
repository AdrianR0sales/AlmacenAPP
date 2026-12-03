require('dotenv').config();

const express = require('express');
const session = require('express-session');
const pgSession = require('connect-pg-simple')(session);
const bcrypt = require('bcrypt');
const path = require('path');
const { pool, query, withTransaction } = require('./conexion');

const app = express();
const PORT = process.env.PORT || 3000;

app.set('trust proxy', 1);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

app.use(session({
    store: new pgSession({
        pool,
        tableName: 'session',
        createTableIfMissing: true
    }),
    secret: process.env.SESSION_SECRET || 'cambiar_esta_clave_en_produccion',
    resave: false,
    saveUninitialized: false,
    cookie: {
        maxAge: 7 * 24 * 60 * 60 * 1000,
        secure: process.env.NODE_ENV === 'production',
        sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
        httpOnly: true
    }
}));

function requireLogin(req, res, next) {
    if (!req.session.usuarioId) {
        return res.status(401).json({ error: 'No autorizado' });
    }
    next();
}

// ==========================================
// AUTH
// ==========================================

app.post('/api/registro', async (req, res) => {
    const { empresa, correo, password } = req.body;

    if (!empresa || !correo || !password) {
        return res.status(400).json({ error: 'Empresa, correo y contraseña son obligatorios.' });
    }

    try {
        const existe = await query('SELECT "IdUsuario" FROM "Usuarios" WHERE "Correo" = $1', [correo]);
        if (existe.rows.length > 0) {
            return res.status(400).json({ error: 'El correo ya está registrado.' });
        }

        const hash = await bcrypt.hash(password, 10);
        await query(
            'INSERT INTO "Usuarios" ("Empresa", "Correo", "PasswordHash") VALUES ($1, $2, $3)',
            [empresa, correo, hash]
        );

        res.json({ success: true, message: 'Registro exitoso.' });
    } catch (error) {
        console.error('DETALLE DEL ERROR DE REGISTRO:', error);
        if (error.code === '23505') {
            return res.status(400).json({ error: 'El correo ya está registrado.' });
        }
        res.status(500).json({ error: 'Error al registrar.' });
    }
});

app.post('/api/login', async (req, res) => {
    const { empresa, correo, password } = req.body;

    if (!empresa || !correo || !password) {
        return res.status(400).json({ error: 'Empresa, correo y contraseña son obligatorios.' });
    }

    try {
        const result = await query(
            'SELECT "IdUsuario", "Empresa", "PasswordHash" FROM "Usuarios" WHERE "Correo" = $1',
            [correo]
        );

        if (result.rows.length === 0) {
            return res.status(401).json({ error: 'Correo o contraseña incorrectos.' });
        }

        const usuario = result.rows[0];
        const passwordCorrecta = await bcrypt.compare(password, usuario.PasswordHash);
        if (!passwordCorrecta) {
            return res.status(401).json({ error: 'Correo o contraseña incorrectos.' });
        }

        const empresaIngresada = empresa.trim().toLowerCase();
        const empresaReal = String(usuario.Empresa).trim().toLowerCase();

        if (empresaIngresada !== empresaReal) {
            return res.status(401).json({ error: 'La empresa no coincide con esta cuenta.' });
        }

        req.session.regenerate((err) => {
            if (err) {
                console.error('Error regenerando sesión:', err);
                return res.status(500).json({ error: 'Error en el servidor.' });
            }
            req.session.usuarioId = usuario.IdUsuario;
            req.session.empresa = usuario.Empresa;
            res.json({ success: true, redirect: '/inicio.html' });
        });
    } catch (error) {
        console.error('DETALLE DEL ERROR DE LOGIN:', error);
        res.status(500).json({ error: 'Error en el servidor.' });
    }
});

app.get('/api/sesion-actual', (req, res) => {
    if (req.session.usuarioId) {
        res.json({
            logueado: true,
            empresa: req.session.empresa,
            usuarioId: req.session.usuarioId
        });
    } else {
        res.status(401).json({ logueado: false });
    }
});

app.post('/api/logout', (req, res) => {
    req.session.destroy(() => {
        res.json({ success: true });
    });
});

// ==========================================
// CELDAS
// ==========================================

app.get('/api/celdas', requireLogin, async (req, res) => {
    try {
        const result = await query(
            'SELECT "IdCelda", "PosX", "PosY", "Tipo", "CodigoCelda" FROM "Celdas" WHERE "IdUsuario" = $1 ORDER BY "PosY", "PosX"',
            [req.session.usuarioId]
        );
        res.json(result.rows);
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Error al obtener celdas' });
    }
});

async function guardarCeldasHandler(req, res) {
    if (!req.session.areaSensibleDesbloqueada) {
        return res.status(403).json({ error: 'Área bloqueada. Ingresa la contraseña de la cuenta para continuar.', requierePassword: true });
    }

    const idUsuario = req.session.usuarioId;
    const lista = Array.isArray(req.body?.celdas) ? req.body.celdas : [];

    try {
        // Una sola consulta: estantes actuales vs material (más rápido y fiable)
        const ocupadas = await query(
            `SELECT DISTINCT c."CodigoCelda"
             FROM "Celdas" c
             INNER JOIN "Inventario" i
               ON i."IdUsuario" = c."IdUsuario" AND i."Celda" = c."CodigoCelda"
             WHERE c."IdUsuario" = $1 AND c."Tipo" = 'Estante'`,
            [idUsuario]
        );
        const codigosConMaterial = new Set(ocupadas.rows.map(r => r.CodigoCelda));
        const codigosNuevos = new Set(
            lista.filter(c => c && c.Tipo === 'Estante' && c.CodigoCelda).map(c => c.CodigoCelda)
        );

        for (const codigo of codigosConMaterial) {
            if (!codigosNuevos.has(codigo)) {
                return res.status(400).json({
                    error: `No puedes borrar o renombrar la celda "${codigo}" porque tiene material.`
                });
            }
        }

        await withTransaction(async (client) => {
            await client.query('DELETE FROM "Celdas" WHERE "IdUsuario" = $1', [idUsuario]);

            if (lista.length === 0) return;

            // Inserción por lotes (evita cientos de round-trips que en Render fallan/timeout)
            const BATCH = 80;
            for (let i = 0; i < lista.length; i += BATCH) {
                const chunk = lista.slice(i, i + BATCH);
                const values = [];
                const params = [];
                let p = 1;
                for (const celda of chunk) {
                    values.push(`($${p++}, $${p++}, $${p++}, $${p++}, $${p++})`);
                    params.push(
                        idUsuario,
                        Number(celda.PosX) || 0,
                        Number(celda.PosY) || 0,
                        String(celda.Tipo || 'Estante'),
                        celda.CodigoCelda != null ? String(celda.CodigoCelda) : null
                    );
                }
                await client.query(
                    `INSERT INTO "Celdas" ("IdUsuario", "PosX", "PosY", "Tipo", "CodigoCelda")
                     VALUES ${values.join(',')}`,
                    params
                );
            }
        });

        res.json({ success: true, total: lista.length });
    } catch (error) {
        console.error('Error al guardar celdas:', error);
        res.status(500).json({ error: 'Error al guardar distribución', detalle: error.message });
    }
}

app.put('/api/celdas', requireLogin, guardarCeldasHandler);
app.post('/api/celdas', requireLogin, guardarCeldasHandler);

// ==========================================
// INVENTARIO
// ==========================================

app.get('/api/inventario', requireLogin, async (req, res) => {
    try {
        const q = (req.query.q || '').trim();
        let sqlText = `
            SELECT "IdInventario", "NumeroParte", "Descripcion", "Cantidad", "Serial", "Lote", "Celda", "Fecha"
            FROM "Inventario"
            WHERE "IdUsuario" = $1
        `;
        const params = [req.session.usuarioId];

        if (q) {
            sqlText += ` AND (
                CAST("IdInventario" AS TEXT) ILIKE $2 OR
                CAST("Cantidad" AS TEXT) ILIKE $2 OR
                "NumeroParte" ILIKE $2 OR
                "Descripcion" ILIKE $2 OR
                COALESCE("Serial", '') ILIKE $2 OR
                COALESCE("Lote", '') ILIKE $2 OR
                COALESCE("Celda", '') ILIKE $2
            )`;
            params.push('%' + q + '%');
        }
        sqlText += ' ORDER BY "IdInventario" DESC';

        const result = await query(sqlText, params);
        res.json(result.rows);
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Error al obtener inventario' });
    }
});

app.post('/api/inventario', requireLogin, async (req, res) => {
    const {
        numeroParte, descripcion, cantidad, serial, lote, celda, fecha,
        numeroEmpleado, nombreEmpleado
    } = req.body;

    const cantidadNum = Number(cantidad);
    if (!numeroParte || !descripcion || !celda || !fecha) {
        return res.status(400).json({ error: 'Faltan datos obligatorios del material.' });
    }
    if (!Number.isFinite(cantidadNum) || cantidadNum <= 0) {
        return res.status(400).json({ error: 'Cantidad inválida.' });
    }

    try {
        const idUsuario = req.session.usuarioId;
        const serialNorm = (serial && String(serial).trim()) ? String(serial).trim() : null;
        const loteNorm = lote != null ? String(lote) : '';

        const existente = await query(
            `SELECT "IdInventario", "Cantidad"
             FROM "Inventario"
             WHERE "IdUsuario" = $1
               AND "NumeroParte" = $2
               AND "Celda" = $3
               AND COALESCE("Lote", '') = $4
               AND (
                     ($5::text IS NULL AND ("Serial" IS NULL OR "Serial" = ''))
                  OR ("Serial" = $5)
               )
             LIMIT 1`,
            [idUsuario, numeroParte, celda, loteNorm, serialNorm]
        );

        let idInventario;

        if (existente.rows.length > 0) {
            idInventario = existente.rows[0].IdInventario;
            await query(
                `UPDATE "Inventario"
                 SET "Cantidad" = "Cantidad" + $1,
                     "Descripcion" = $2
                 WHERE "IdInventario" = $3`,
                [cantidadNum, descripcion, idInventario]
            );
        } else {
            const result = await query(
                `INSERT INTO "Inventario"
                 ("IdUsuario", "NumeroParte", "Descripcion", "Cantidad", "Serial", "Lote", "Celda", "Fecha")
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
                 RETURNING "IdInventario"`,
                [idUsuario, numeroParte, descripcion, cantidadNum, serialNorm, loteNorm, celda, fecha]
            );
            idInventario = result.rows[0].IdInventario;
        }

        await query(
            `INSERT INTO "Movimientos"
             ("IdUsuario", "IdInventario", "TipoMovimiento", "Cantidad", "Usuario",
              "NumeroEmpleado", "NombreEmpleado", "NumeroParte", "Descripcion", "Celda")
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [
                idUsuario, idInventario, 'Entrada', cantidadNum, req.session.empresa,
                numeroEmpleado || null, nombreEmpleado || null, numeroParte, descripcion, celda
            ]
        );

        try {
            await query(
                `INSERT INTO "Partes" ("NumeroParte", "Descripcion")
                 VALUES ($1, $2)
                 ON CONFLICT ("NumeroParte") DO NOTHING`,
                [numeroParte, descripcion]
            );
        } catch (e) {
            console.warn('Tabla Partes omitida:', e.message);
        }

        res.json({
            success: true,
            ticket: {
                tipo: 'Entrada',
                numeroParte,
                descripcion,
                cantidad: cantidadNum,
                serial: serialNorm,
                lote: loteNorm,
                celda,
                fecha,
                numeroEmpleado,
                nombreEmpleado,
                empresa: req.session.empresa,
                fechaHora: new Date().toISOString()
            }
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Error al guardar material' });
    }
});

// ==========================================
// PARTES
// ==========================================

app.get('/api/partes/:numero', requireLogin, async (req, res) => {
    try {
        const result = await query(
            'SELECT "Descripcion" FROM "Partes" WHERE "NumeroParte" = $1',
            [req.params.numero]
        );
        if (result.rows.length > 0) {
            res.json({ existe: true, descripcion: result.rows[0].Descripcion });
        } else {
            res.json({ existe: false });
        }
    } catch (error) {
        console.error(error);
        res.status(500).json({ existe: false, error: 'Error al consultar la parte' });
    }
});

// ==========================================
// HISTORIAL
// ==========================================

app.get('/api/movimientos', requireLogin, async (req, res) => {
    if (!req.session.areaSensibleDesbloqueada) {
        return res.status(403).json({ error: 'Área bloqueada. Ingresa la contraseña de la cuenta para continuar.', requierePassword: true });
    }
    try {
        const result = await query(
            `SELECT "IdMovimiento", "TipoMovimiento", "Cantidad", "FechaMovimiento", "Usuario",
                    "NumeroEmpleado", "NombreEmpleado", "NumeroParte", "Descripcion", "Celda"
             FROM "Movimientos"
             WHERE "IdUsuario" = $1
             ORDER BY "FechaMovimiento" DESC`,
            [req.session.usuarioId]
        );
        res.json(result.rows);
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Error al obtener historial' });
    }
});

// ==========================================
// VERIFICAR CONTRASEÑA (desbloquear Historial / Editor)
// ==========================================

app.post('/api/verificar-password', requireLogin, async (req, res) => {
    const { password } = req.body;
    if (!password) {
        return res.status(400).json({ error: 'Contraseña requerida.' });
    }

    try {
        const result = await query(
            'SELECT "PasswordHash" FROM "Usuarios" WHERE "IdUsuario" = $1',
            [req.session.usuarioId]
        );

        if (result.rows.length === 0) {
            return res.status(401).json({ error: 'Usuario no encontrado.' });
        }

        const hash = result.rows[0].PasswordHash;
        const correcta = await bcrypt.compare(password, hash);
        if (!correcta) {
            return res.status(401).json({ error: 'Contraseña incorrecta.' });
        }

        req.session.areaSensibleDesbloqueada = true;
        res.json({ success: true, message: 'Área desbloqueada.' });
    } catch (error) {
        console.error('Error verificando contraseña:', error);
        res.status(500).json({ error: 'Error al verificar la contraseña.' });
    }
});

app.get('/api/estado-desbloqueo', requireLogin, (req, res) => {
    res.json({ desbloqueado: !!req.session.areaSensibleDesbloqueada });
});

app.post('/api/bloquear-area', requireLogin, (req, res) => {
    req.session.areaSensibleDesbloqueada = false;
    res.json({ success: true, message: 'Modo admin cerrado. Se pedirá la contraseña de nuevo.' });
});

// ==========================================
// REPORTE DE EXISTENCIAS (menor a mayor stock)
// ==========================================

app.get('/api/reporte-existencias', requireLogin, async (req, res) => {
    try {
        const result = await query(
            `SELECT
                "IdInventario",
                "NumeroParte",
                "Descripcion",
                "Cantidad",
                "Serial",
                "Lote",
                "Celda",
                "Fecha"
             FROM "Inventario"
             WHERE "IdUsuario" = $1
             ORDER BY "Cantidad" ASC, "NumeroParte" ASC, "Celda" ASC`,
            [req.session.usuarioId]
        );

        const items = result.rows || [];
        const totalPiezas = items.reduce((sum, i) => sum + (Number(i.Cantidad) || 0), 0);
        const totalReferencias = items.length;
        const bajaExistencia = items.filter(i => (Number(i.Cantidad) || 0) <= 5).length;

        res.json({
            generada: new Date().toISOString(),
            empresa: req.session.empresa,
            resumen: {
                totalReferencias,
                totalPiezas,
                itemsBajaExistencia: bajaExistencia
            },
            items
        });
    } catch (error) {
        console.error('Error generando reporte de existencias:', error);
        res.status(500).json({ error: 'Error al generar el reporte de existencias.' });
    }
});

// ==========================================
// RETIRAR
// ==========================================

app.post('/api/inventario/:id/retirar', requireLogin, async (req, res) => {
    const { cantidad, numeroEmpleado, nombreEmpleado } = req.body;
    const idInventario = Number(req.params.id);
    const cantRetirar = Number(cantidad);
    if (!Number.isFinite(idInventario) || idInventario <= 0) {
        return res.status(400).json({ error: 'Id de inventario inválido.' });
    }
    if (!Number.isFinite(cantRetirar) || cantRetirar <= 0) {
        return res.status(400).json({ error: 'Cantidad inválida.' });
    }

    try {
        const idUsuario = req.session.usuarioId;

        const itemRes = await query(
            `SELECT "IdInventario", "NumeroParte", "Descripcion", "Cantidad", "Serial", "Lote", "Celda"
             FROM "Inventario"
             WHERE "IdInventario" = $1 AND "IdUsuario" = $2`,
            [idInventario, idUsuario]
        );

        if (itemRes.rows.length === 0) {
            return res.status(404).json({ error: 'Material no encontrado' });
        }

        const item = itemRes.rows[0];
        if (cantRetirar > item.Cantidad) {
            return res.status(400).json({ error: 'No hay suficiente stock' });
        }

        const nuevaCantidad = item.Cantidad - cantRetirar;

        if (nuevaCantidad === 0) {
            await query('DELETE FROM "Inventario" WHERE "IdInventario" = $1', [idInventario]);
        } else {
            await query(
                'UPDATE "Inventario" SET "Cantidad" = $1 WHERE "IdInventario" = $2',
                [nuevaCantidad, idInventario]
            );
        }

        await query(
            `INSERT INTO "Movimientos"
             ("IdUsuario", "IdInventario", "TipoMovimiento", "Cantidad", "Usuario",
              "NumeroEmpleado", "NombreEmpleado", "NumeroParte", "Descripcion", "Celda")
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [
                idUsuario, idInventario, 'Salida', cantRetirar, req.session.empresa,
                numeroEmpleado || null, nombreEmpleado || null,
                item.NumeroParte, item.Descripcion, item.Celda
            ]
        );

        res.json({
            success: true,
            ticket: {
                tipo: 'Salida',
                numeroParte: item.NumeroParte,
                descripcion: item.Descripcion,
                cantidad: cantRetirar,
                serial: item.Serial,
                lote: item.Lote,
                celda: item.Celda,
                numeroEmpleado,
                nombreEmpleado,
                empresa: req.session.empresa,
                fechaHora: new Date().toISOString()
            }
        });
    } catch (error) {
        console.error('ERROR AL RETIRAR MATERIAL:', error);
        res.status(500).json({ error: 'Error al retirar material' });
    }
});

app.listen(PORT, () => {
    console.log('Servidor corriendo en puerto ' + PORT);
});
