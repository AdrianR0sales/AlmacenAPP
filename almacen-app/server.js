require('dotenv').config();

const express = require('express');
const session = require('express-session');
const pgSession = require('connect-pg-simple')(session);
const bcrypt = require('bcrypt');
const path = require('path');
const { pool, query, withTransaction } = require('./conexion');

const app = express();
const PORT = process.env.PORT || 3000;
const SESSION_SECRET = process.env.SESSION_SECRET;

if (process.env.NODE_ENV === 'production' && (!SESSION_SECRET || SESSION_SECRET.length < 32)) {
    throw new Error('En producción SESSION_SECRET debe estar configurada y tener al menos 32 caracteres.');
}

app.set('trust proxy', 1);

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

app.use(session({
    store: new pgSession({
        pool,
        tableName: 'session',
        createTableIfMissing: true
    }),
    secret: SESSION_SECRET || 'solo-desarrollo-cambiar-esta-clave-local',
    resave: false,
    saveUninitialized: false,
    cookie: {
        maxAge: 7 * 24 * 60 * 60 * 1000,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        httpOnly: true
    }
}));

function requireLogin(req, res, next) {
    if (!req.session.usuarioId) {
        return res.status(401).json({ error: 'No autorizado' });
    }
    next();
}

function requireRole(...roles) {
    return (req, res, next) => {
        if (!req.session.usuarioId) return res.status(401).json({ error: 'No autorizado' });
        if (roles.length && !roles.includes(req.session.rol || 'Consultor')) {
            return res.status(403).json({ error: 'No tienes permisos para realizar esta operación.' });
        }
        next();
    };
}

const ROLES = ['Administrador', 'Gerente', 'Supervisor de almacén', 'Almacenista', 'Consultor'];
const PERMISOS = {
    lectura: ROLES,
    movimiento: ['Administrador', 'Gerente', 'Supervisor de almacén', 'Almacenista'],
    gestion: ['Administrador', 'Gerente', 'Supervisor de almacén'],
    administracion: ['Administrador']
};

function paginacion(req, max = 100) {
    const pagina = Math.max(1, Number.parseInt(req.query.pagina, 10) || 1);
    const limite = Math.min(max, Math.max(1, Number.parseInt(req.query.limite, 10) || 50));
    return { pagina, limite, offset: (pagina - 1) * limite };
}

async function registrarAuditoria(req, accion, entidad, idEntidad, detalles = {}) {
    await query(
        `INSERT INTO "Auditoria" ("IdUsuario", "ActorId", "ActorCorreo", "DireccionIP", "Accion", "Entidad", "IdEntidad", "Detalles")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [req.session.usuarioId, req.session.actorId || req.session.usuarioId, req.session.correo || null, req.ip, accion, entidad, idEntidad == null ? null : String(idEntidad), detalles]
    );
}

// ==========================================
// AUTH
// ==========================================

app.post('/api/registro', async (req, res) => {
    const { empresa, correo, password } = req.body;

    if (!empresa || !correo || !password || password.length < 8) {
        return res.status(400).json({ error: 'Empresa, correo y contraseña son obligatorios.' });
    }

    try {
        const correoNormalizado = String(correo).trim().toLowerCase();
        const existe = await query('SELECT "IdUsuario" FROM "Usuarios" WHERE LOWER("Correo") = $1', [correoNormalizado]);
        if (existe.rows.length > 0) {
            return res.status(400).json({ error: 'El correo ya está registrado.' });
        }

        const hash = await bcrypt.hash(password, 10);
        const registro = await query(
            'INSERT INTO "Usuarios" ("Empresa", "Correo", "PasswordHash", "Rol") VALUES ($1, $2, $3, $4) RETURNING "IdUsuario"',
            [String(empresa).trim(), correoNormalizado, hash, 'Administrador']
        );
        await query('UPDATE "Usuarios" SET "IdPropietario" = "IdUsuario" WHERE "IdUsuario" = $1', [registro.rows[0].IdUsuario]);

        res.json({ success: true, message: 'Registro exitoso.' });
    } catch (error) {
        console.error('DETALLE DEL ERROR DE REGISTRO:', error);
        if (error.code === '23505') {
            return res.status(400).json({ error: 'El correo ya está registrado.' });
        }
        res.status(500).json({ error: 'Error al registrar.' });
    }
});

app.get('/api/productos/codigo/:codigo', requireLogin, async (req, res) => {
    try {
        const codigo = String(req.params.codigo).trim();
        const r = await query(`SELECT p.*,pr."Nombre" AS "ProveedorNombre" FROM "Productos" p LEFT JOIN "Proveedores" pr ON pr."IdProveedor"=p."IdProveedor" AND pr."IdUsuario"=p."IdUsuario" WHERE p."IdUsuario"=$1 AND p."Activo"=TRUE AND (LOWER(p."Codigo")=LOWER($2) OR p."CodigoBarras"=$2) LIMIT 1`, [req.session.usuarioId, codigo]);
        if (!r.rows.length) return res.status(404).json({ error: 'No se encontró un producto con ese código.' });
        res.json(r.rows[0]);
    } catch (error) { res.status(500).json({ error: 'Error al buscar el código.' }); }
});

app.get('/api/salud', async (req, res) => {
    try {
        await query('SELECT 1');
        res.json({ estado: 'ok', baseDatos: 'conectada', fecha: new Date().toISOString() });
    } catch (error) {
        console.error('Health check de base de datos fallido:', error.message);
        res.status(503).json({ estado: 'degradado', baseDatos: 'no disponible' });
    }
});

app.get('/api/ordenes-compra/:id', requireLogin, async (req, res) => {
    try {
        const order = await query(`SELECT o.*,pr."Nombre" AS "ProveedorNombre" FROM "OrdenesCompra" o LEFT JOIN "Proveedores" pr USING ("IdProveedor") WHERE o."IdOrden"=$1 AND o."IdUsuario"=$2`, [req.params.id, req.session.usuarioId]);
        if (!order.rows.length) return res.status(404).json({ error: 'Orden no encontrada.' });
        const details = await query(`SELECT d.*,p."Codigo",p."Nombre" FROM "OrdenesCompraDetalle" d JOIN "Productos" p USING ("IdProducto") WHERE d."IdOrden"=$1 ORDER BY p."Nombre"`, [req.params.id]);
        res.json({ ...order.rows[0], detalles: details.rows });
    } catch (error) { res.status(500).json({ error: 'Error al consultar el detalle de la orden.' }); }
});

app.post('/api/ordenes-compra/:id/cancelar', requireRole('Administrador', 'Gerente', 'Supervisor de almacén'), async (req, res) => {
    try {
        const r = await query(`UPDATE "OrdenesCompra" SET "Estado"='Cancelado',"ActualizadoEn"=NOW() WHERE "IdOrden"=$1 AND "IdUsuario"=$2 AND "Estado" IN ('Pendiente','Parcial') RETURNING *`, [req.params.id, req.session.usuarioId]);
        if (!r.rows.length) return res.status(409).json({ error: 'No se encontró la orden o ya no se puede cancelar.' });
        await registrarAuditoria(req, 'CANCELAR', 'OrdenCompra', req.params.id, { motivo: req.body.motivo || null });
        res.json(r.rows[0]);
    } catch (error) { res.status(500).json({ error: 'No se pudo cancelar la orden.' }); }
});

app.get('/api/ready', async (req, res) => {
    try {
        await query('SELECT 1');
        res.status(200).json({ ready: true });
    } catch (_) {
        res.status(503).json({ ready: false });
    }
});

app.post('/api/login', async (req, res) => {
    const { empresa, correo, password } = req.body;

    if (!empresa || !correo || !password) {
        return res.status(400).json({ error: 'Empresa, correo y contraseña son obligatorios.' });
    }

    try {
        const result = await query(
            'SELECT "IdUsuario", "IdPropietario", "Empresa", "Correo", "PasswordHash", "Rol" FROM "Usuarios" WHERE LOWER("Correo") = $1 AND "Activo" = TRUE',
            [String(correo).trim().toLowerCase()]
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
            req.session.usuarioId = usuario.IdPropietario || usuario.IdUsuario;
            req.session.actorId = usuario.IdUsuario;
            req.session.correo = usuario.Correo;
            req.session.empresa = usuario.Empresa;
            req.session.rol = ROLES.includes(usuario.Rol) ? usuario.Rol : 'Consultor';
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
            usuarioId: req.session.actorId || req.session.usuarioId,
            propietarioId: req.session.usuarioId,
            correo: req.session.correo,
            rol: req.session.rol || 'Consultor'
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

app.put('/api/celdas', requireRole('Administrador'), async (req, res) => {
    if (!req.session.areaSensibleDesbloqueada) {
        return res.status(403).json({ error: 'Área bloqueada. Ingresa la contraseña de la cuenta para continuar.', requierePassword: true });
    }

    const idUsuario = req.session.usuarioId;
    const lista = Array.isArray(req.body.celdas) ? req.body.celdas : [];

    try {
        const actuales = await query(
            'SELECT "CodigoCelda" FROM "Celdas" WHERE "IdUsuario" = $1 AND "Tipo" = $2',
            [idUsuario, 'Estante']
        );

        const codigosNuevos = lista.filter(c => c.Tipo === 'Estante').map(c => c.CodigoCelda);
        const codigosActuales = actuales.rows.map(c => c.CodigoCelda);
        const eliminados = codigosActuales.filter(c => !codigosNuevos.includes(c));

        if (eliminados.length > 0) {
            for (const codigo of eliminados) {
                const check = await query(
                    'SELECT "Celda" FROM "Inventario" WHERE "IdUsuario" = $1 AND "Celda" = $2 LIMIT 1',
                    [idUsuario, codigo]
                );
                if (check.rows.length > 0) {
                    return res.status(400).json({ error: 'No puedes borrar celdas que tienen material.' });
                }
            }
        }

        await withTransaction(async (client) => {
            await client.query('DELETE FROM "Celdas" WHERE "IdUsuario" = $1', [idUsuario]);
            for (const celda of lista) {
                await client.query(
                    `INSERT INTO "Celdas" ("IdUsuario", "PosX", "PosY", "Tipo", "CodigoCelda")
                     VALUES ($1, $2, $3, $4, $5)`,
                    [idUsuario, celda.PosX, celda.PosY, celda.Tipo, celda.CodigoCelda]
                );
            }
        });
        res.json({ success: true });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Error al guardar distribución' });
    }
});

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

app.post('/api/inventario', requireRole('Administrador', 'Gerente', 'Supervisor de almacén', 'Almacenista'), async (req, res) => {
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

        const idInventario = await withTransaction(async client => {
            const producto = await client.query('SELECT "IdProducto","Costo" FROM "Productos" WHERE "IdUsuario"=$1 AND "Codigo"=$2 AND "Activo"=TRUE FOR UPDATE', [idUsuario, numeroParte]);
            const idProducto = producto.rows[0]?.IdProducto || null;
            let idLote = null;
            if (idProducto) {
                await client.query('UPDATE "Productos" SET "Stock"="Stock"+$1,"FechaActualizacion"=NOW() WHERE "IdProducto"=$2', [cantidadNum, idProducto]);
                if (loteNorm) {
                    const lr = await client.query(`INSERT INTO "Lotes" ("IdUsuario","IdProducto","Codigo","Cantidad","CostoUnitario","FechaEntrada") VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT ("IdUsuario","IdProducto","Codigo") DO UPDATE SET "Cantidad"="Lotes"."Cantidad"+EXCLUDED."Cantidad" RETURNING "IdLote"`, [idUsuario, idProducto, loteNorm, cantidadNum, producto.rows[0].Costo, fecha]);
                    idLote = lr.rows[0].IdLote;
                }
            }
            const existente = await client.query(`SELECT "IdInventario" FROM "Inventario" WHERE "IdUsuario"=$1 AND "NumeroParte"=$2 AND "Celda"=$3 AND COALESCE("Lote",'')=$4 AND (($5::text IS NULL AND ("Serial" IS NULL OR "Serial"='')) OR "Serial"=$5) LIMIT 1 FOR UPDATE`, [idUsuario, numeroParte, celda, loteNorm, serialNorm]);
            let id;
            if (existente.rows.length) {
                id = existente.rows[0].IdInventario;
                await client.query(`UPDATE "Inventario" SET "Cantidad"="Cantidad"+$1,"Descripcion"=$2,"IdProducto"=COALESCE("IdProducto",$3),"CostoUnitario"=COALESCE($4,"CostoUnitario") WHERE "IdInventario"=$5`, [cantidadNum, descripcion, idProducto, producto.rows[0]?.Costo || null, id]);
            } else {
                const added = await client.query(`INSERT INTO "Inventario" ("IdUsuario","NumeroParte","Descripcion","Cantidad","Serial","Lote","Celda","Fecha","IdProducto","CostoUnitario") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING "IdInventario"`, [idUsuario, numeroParte, descripcion, cantidadNum, serialNorm, loteNorm, celda, fecha, idProducto, producto.rows[0]?.Costo || 0]);
                id = added.rows[0].IdInventario;
            }
            await client.query(`INSERT INTO "Movimientos" ("IdUsuario","ActorId","IdInventario","IdProducto","IdLote","TipoMovimiento","Direccion","Cantidad","Usuario","NumeroEmpleado","NombreEmpleado","NumeroParte","Descripcion","Celda","Motivo") VALUES ($1,$2,$3,$4,$5,'Entrada','IN',$6,$7,$8,$9,$10,$11,$12,'Entrada de mercancía')`, [idUsuario, req.session.actorId, id, idProducto, idLote, cantidadNum, req.session.correo, numeroEmpleado || null, nombreEmpleado || null, numeroParte, descripcion, celda]);
            return id;
        });
        await registrarAuditoria(req, 'ENTRADA', 'Inventario', idInventario, { numeroParte, cantidad: cantidadNum, lote: loteNorm });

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
            'SELECT "PasswordHash" FROM "Usuarios" WHERE "IdUsuario" = $1 AND "Activo" = TRUE',
            [req.session.actorId || req.session.usuarioId]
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

app.post('/api/inventario/:id/retirar', requireRole('Administrador', 'Gerente', 'Supervisor de almacén', 'Almacenista'), async (req, res) => {
    const { cantidad, numeroEmpleado, nombreEmpleado, motivo } = req.body;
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

        const item = await withTransaction(async client => {
            const itemRes = await client.query(`SELECT "IdInventario","IdProducto","NumeroParte","Descripcion","Cantidad","Serial","Lote","Celda" FROM "Inventario" WHERE "IdInventario"=$1 AND "IdUsuario"=$2 FOR UPDATE`, [idInventario, idUsuario]);
            if (!itemRes.rows.length) throw Object.assign(new Error('Material no encontrado.'), { status: 404 });
            const current = itemRes.rows[0];
            if (cantRetirar > Number(current.Cantidad)) throw Object.assign(new Error('No hay suficiente stock en esta ubicación.'), { status: 409 });
            let idProducto = current.IdProducto;
            let producto = idProducto
                ? await client.query('SELECT "IdProducto","Stock" FROM "Productos" WHERE "IdProducto"=$1 AND "IdUsuario"=$2 FOR UPDATE', [idProducto, idUsuario])
                : await client.query('SELECT "IdProducto","Stock" FROM "Productos" WHERE "IdUsuario"=$1 AND "Codigo"=$2 AND "Activo"=TRUE FOR UPDATE', [idUsuario, current.NumeroParte]);
            if (producto.rows.length) {
                idProducto = producto.rows[0].IdProducto;
                if (Number(producto.rows[0].Stock) < cantRetirar) throw Object.assign(new Error('El catálogo no tiene suficiente stock para esta salida.'), { status: 409 });
                await client.query('UPDATE "Productos" SET "Stock"="Stock"-$1,"FechaActualizacion"=NOW() WHERE "IdProducto"=$2', [cantRetirar, idProducto]);
            } else {
                idProducto = null;
            }
            const restante = Number(current.Cantidad) - cantRetirar;
            if (restante === 0) await client.query('DELETE FROM "Inventario" WHERE "IdInventario"=$1', [idInventario]);
            else await client.query('UPDATE "Inventario" SET "Cantidad"=$1,"IdProducto"=COALESCE("IdProducto",$2) WHERE "IdInventario"=$3', [restante, idProducto, idInventario]);
            const motivoNormalizado = String(motivo || 'Salida').trim();
            await client.query(`INSERT INTO "Movimientos" ("IdUsuario","ActorId","IdInventario","IdProducto","TipoMovimiento","Direccion","Cantidad","Usuario","NumeroEmpleado","NombreEmpleado","NumeroParte","Descripcion","Celda","Motivo") VALUES ($1,$2,$3,$4,$5,'OUT',$6,$7,$8,$9,$10,$11,$12,$13)`, [idUsuario, req.session.actorId, idInventario, idProducto, motivoNormalizado, cantRetirar, req.session.correo, numeroEmpleado || null, nombreEmpleado || null, current.NumeroParte, current.Descripcion, current.Celda, motivoNormalizado]);
            return current;
        });
        await registrarAuditoria(req, 'SALIDA', 'Inventario', idInventario, { cantidad: cantRetirar, motivo: motivo || 'Salida' });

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

// ==========================================
// CATÁLOGO, COMPRAS, ALERTAS Y DASHBOARD
// ==========================================

app.get('/api/productos', requireLogin, async (req, res) => {
    try {
        const q = (req.query.q || '').trim();
        const { pagina, limite, offset } = paginacion(req);
        const params = [req.session.usuarioId];
        let where = 'WHERE p."IdUsuario" = $1 AND p."Activo" = TRUE';
        if (q) {
            params.push(`%${q}%`);
            where += ` AND (p."Codigo" ILIKE $2 OR p."Nombre" ILIKE $2 OR COALESCE(p."Categoria", '') ILIKE $2 OR COALESCE(p."Ubicacion", '') ILIKE $2 OR COALESCE(p."CodigoBarras", '') ILIKE $2 OR COALESCE(pr."Nombre", '') ILIKE $2 OR COALESCE(u."Codigo", '') ILIKE $2)`;
        }
        for (const [queryKey, column] of [['categoria', 'p."Categoria"'], ['idProveedor', 'p."IdProveedor"'], ['ubicacion', 'u."Codigo"']]) {
            if (req.query[queryKey]) { params.push(queryKey === 'idProveedor' ? Number(req.query[queryKey]) : `%${req.query[queryKey]}%`); where += ` AND ${column} ${queryKey === 'idProveedor' ? '=' : 'ILIKE'} $${params.length}`; }
        }
        const result = await query(
            `SELECT p.*, pr."Nombre" AS "ProveedorNombre", u."Codigo" AS "UbicacionCodigo"
             FROM "Productos" p LEFT JOIN "Proveedores" pr ON pr."IdProveedor" = p."IdProveedor" AND pr."IdUsuario"=p."IdUsuario"
             LEFT JOIN "Ubicaciones" u ON u."IdUbicacion"=p."IdUbicacion" AND u."IdUsuario"=p."IdUsuario"
             ${where} ORDER BY p."Nombre" LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, limite, offset]);
        const total = await query(`SELECT COUNT(*)::int AS total FROM "Productos" p LEFT JOIN "Proveedores" pr ON pr."IdProveedor"=p."IdProveedor" AND pr."IdUsuario"=p."IdUsuario" LEFT JOIN "Ubicaciones" u ON u."IdUbicacion"=p."IdUbicacion" AND u."IdUsuario"=p."IdUsuario" ${where}`, params);
        res.json({ items: result.rows, total: total.rows[0].total, pagina, limite });
    } catch (error) { console.error(error); res.status(500).json({ error: 'Error al obtener productos.' }); }
});

app.post('/api/productos', requireRole('Administrador', 'Gerente', 'Supervisor de almacén'), async (req, res) => {
    const { codigo, nombre, descripcion, categoria, idProveedor, precio, costo, stock, stockMinimo, stockMaximo, unidad, ubicacion, idUbicacion, codigoBarras } = req.body;
    if (!codigo || !nombre) return res.status(400).json({ error: 'Código y nombre son obligatorios.' });
    const numeros = [precio, costo, stock, stockMinimo, stockMaximo].filter(v => v != null && v !== '');
    if (numeros.some(v => !Number.isFinite(Number(v)) || Number(v) < 0) || !Number.isInteger(Number(stock || 0)) || !Number.isInteger(Number(stockMinimo || 0))) return res.status(400).json({ error: 'Precios y existencias deben ser valores válidos no negativos.' });
    try {
        if (idProveedor && !(await query('SELECT 1 FROM "Proveedores" WHERE "IdProveedor"=$1 AND "IdUsuario"=$2 AND "Activo"=TRUE', [idProveedor, req.session.usuarioId])).rows.length) return res.status(400).json({ error: 'Proveedor no válido.' });
        if (idUbicacion && !(await query('SELECT 1 FROM "Ubicaciones" WHERE "IdUbicacion"=$1 AND "IdUsuario"=$2 AND "Activa"=TRUE', [idUbicacion, req.session.usuarioId])).rows.length) return res.status(400).json({ error: 'Ubicación no válida.' });
        const result = await withTransaction(async client => {
            const r = await client.query(
                `INSERT INTO "Productos" ("IdUsuario", "Codigo", "Nombre", "Descripcion", "Categoria", "IdProveedor", "Precio", "Costo", "Stock", "StockMinimo", "StockMaximo", "Unidad", "Ubicacion", "IdUbicacion", "CodigoBarras")
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
                [req.session.usuarioId, codigo.trim(), nombre.trim(), descripcion || null, categoria || null, idProveedor || null, Number(precio) || 0, Number(costo) || 0, Math.max(0, Number(stock) || 0), Math.max(0, Number(stockMinimo) || 0), stockMaximo ? Number(stockMaximo) : null, unidad || 'pieza', ubicacion || null, idUbicacion || null, codigoBarras || null]);
            if (Number(stock) > 0) await client.query(`INSERT INTO "Movimientos" ("IdUsuario","ActorId","IdProducto","TipoMovimiento","Direccion","Cantidad","Usuario","NumeroParte","Descripcion","Motivo","PrecioUnitario") VALUES ($1,$2,$3,'Entrada','IN',$4,$5,$6,$7,'Stock inicial',$8)`, [req.session.usuarioId, req.session.actorId, r.rows[0].IdProducto, Number(stock), req.session.correo, codigo, nombre, Number(costo) || 0]);
            return r;
        });
        await registrarAuditoria(req, 'CREAR', 'Producto', result.rows[0].IdProducto, { codigo });
        res.status(201).json(result.rows[0]);
    } catch (error) { console.error(error); res.status(error.code === '23505' ? 409 : 500).json({ error: 'No se pudo crear el producto.' }); }
});

app.put('/api/productos/:id', requireRole('Administrador', 'Gerente', 'Supervisor de almacén'), async (req, res) => {
    const { codigo, nombre, descripcion, categoria, idProveedor, precio, costo, stockMinimo, stockMaximo, unidad, ubicacion, idUbicacion, codigoBarras } = req.body;
    try {
        if (idProveedor && !(await query('SELECT 1 FROM "Proveedores" WHERE "IdProveedor"=$1 AND "IdUsuario"=$2 AND "Activo"=TRUE', [idProveedor, req.session.usuarioId])).rows.length) return res.status(400).json({ error: 'Proveedor no válido.' });
        if (idUbicacion && !(await query('SELECT 1 FROM "Ubicaciones" WHERE "IdUbicacion"=$1 AND "IdUsuario"=$2 AND "Activa"=TRUE', [idUbicacion, req.session.usuarioId])).rows.length) return res.status(400).json({ error: 'Ubicación no válida.' });
        const result = await query(
            `UPDATE "Productos" SET "Codigo"=COALESCE($1,"Codigo"), "Nombre"=COALESCE($2,"Nombre"), "Descripcion"=COALESCE($3,"Descripcion"), "Categoria"=COALESCE($4,"Categoria"), "IdProveedor"=COALESCE($5,"IdProveedor"), "Precio"=COALESCE($6,"Precio"), "Costo"=COALESCE($7,"Costo"), "StockMinimo"=COALESCE($8,"StockMinimo"), "StockMaximo"=$9, "Unidad"=COALESCE($10,"Unidad"), "Ubicacion"=COALESCE($11,"Ubicacion"), "IdUbicacion"=$12, "CodigoBarras"=COALESCE($13,"CodigoBarras"), "FechaActualizacion"=NOW()
             WHERE "IdProducto"=$14 AND "IdUsuario"=$15 AND "Activo"=TRUE RETURNING *`,
            [codigo || null, nombre || null, descripcion ?? null, categoria ?? null, idProveedor ?? null, precio == null ? null : Number(precio), costo == null ? null : Number(costo), stockMinimo == null ? null : Number(stockMinimo), stockMaximo ? Number(stockMaximo) : null, unidad || null, ubicacion ?? null, idUbicacion ?? null, codigoBarras || null, req.params.id, req.session.usuarioId]);
        if (!result.rows.length) return res.status(404).json({ error: 'Producto no encontrado.' });
        await registrarAuditoria(req, 'MODIFICAR', 'Producto', req.params.id, req.body);
        res.json(result.rows[0]);
    } catch (error) { console.error(error); res.status(500).json({ error: 'No se pudo modificar el producto.' }); }
});

app.delete('/api/productos/:id', requireRole('Administrador', 'Gerente'), async (req, res) => {
    try {
        const result = await query('UPDATE "Productos" SET "Activo"=FALSE, "FechaActualizacion"=NOW() WHERE "IdProducto"=$1 AND "IdUsuario"=$2 RETURNING "IdProducto"', [req.params.id, req.session.usuarioId]);
        if (!result.rows.length) return res.status(404).json({ error: 'Producto no encontrado.' });
        await registrarAuditoria(req, 'ELIMINAR', 'Producto', req.params.id);
        res.json({ success: true });
    } catch (error) { res.status(500).json({ error: 'No se pudo eliminar el producto.' }); }
});

async function crudTercero(req, res, tabla, idCol, campos) {
    const values = campos.map(c => req.body[c] || null);
    if (!req.body.nombre) return res.status(400).json({ error: 'El nombre es obligatorio.' });
    try {
        const columnas = tabla === 'Proveedores' ? '"IdUsuario", "Nombre", "Contacto", "Correo", "Telefono", "Direccion"' : '"IdUsuario", "Nombre", "Correo", "Telefono", "Direccion"';
        const placeholders = tabla === 'Proveedores' ? '$1,$2,$3,$4,$5,$6' : '$1,$2,$3,$4,$5';
        const result = await query(`INSERT INTO "${tabla}" (${columnas}) VALUES (${placeholders}) RETURNING *`, [req.session.usuarioId, ...values]);
        await registrarAuditoria(req, 'CREAR', tabla, result.rows[0][idCol]);
        res.status(201).json(result.rows[0]);
    } catch (error) { res.status(500).json({ error: `No se pudo crear el registro de ${tabla.toLowerCase()}.` }); }
}
for (const [ruta, tabla, idCol, campos] of [
    ['proveedores', 'Proveedores', 'IdProveedor', ['nombre', 'contacto', 'correo', 'telefono', 'direccion']],
    ['clientes', 'Clientes', 'IdCliente', ['nombre', 'correo', 'telefono', 'direccion']]
]) {
    app.get(`/api/${ruta}`, requireLogin, async (req, res) => {
        try { const r = await query(`SELECT * FROM "${tabla}" WHERE "IdUsuario"=$1 ORDER BY "Nombre"`, [req.session.usuarioId]); res.json(r.rows); }
        catch (error) { res.status(500).json({ error: `Error al consultar ${ruta}.` }); }
    });
    app.post(`/api/${ruta}`, requireRole('Administrador', 'Gerente', 'Supervisor de almacén'), (req, res) => crudTercero(req, res, tabla, idCol, campos));
}

app.put('/api/proveedores/:id', requireRole('Administrador', 'Gerente', 'Supervisor de almacén'), async (req, res) => {
    try {
        const r = await query(`UPDATE "Proveedores" SET "Nombre"=COALESCE($1,"Nombre"),"Contacto"=$2,"Correo"=$3,"Telefono"=$4,"Direccion"=$5 WHERE "IdProveedor"=$6 AND "IdUsuario"=$7 AND "Activo"=TRUE RETURNING *`, [req.body.nombre || null, req.body.contacto || null, req.body.correo || null, req.body.telefono || null, req.body.direccion || null, req.params.id, req.session.usuarioId]);
        if (!r.rows.length) return res.status(404).json({ error: 'Proveedor no encontrado.' });
        await registrarAuditoria(req, 'MODIFICAR', 'Proveedor', req.params.id, req.body);
        res.json(r.rows[0]);
    } catch (error) { res.status(500).json({ error: 'No se pudo modificar el proveedor.' }); }
});

app.delete('/api/proveedores/:id', requireRole('Administrador', 'Gerente'), async (req, res) => {
    try {
        const r = await query('UPDATE "Proveedores" SET "Activo"=FALSE WHERE "IdProveedor"=$1 AND "IdUsuario"=$2 RETURNING "IdProveedor"', [req.params.id, req.session.usuarioId]);
        if (!r.rows.length) return res.status(404).json({ error: 'Proveedor no encontrado.' });
        await registrarAuditoria(req, 'ELIMINAR', 'Proveedor', req.params.id);
        res.json({ success: true });
    } catch (error) { res.status(500).json({ error: 'No se pudo eliminar el proveedor.' }); }
});

app.get('/api/proveedores/:id/compras', requireLogin, async (req, res) => {
    try {
        const r = await query(`SELECT o."IdOrden",o."Estado",o."FechaPedido",o."FechaRecepcion",o."Total",d."IdProducto",p."Codigo",p."Nombre",d."Cantidad",d."CantidadRecibida",d."Costo" FROM "OrdenesCompra" o JOIN "OrdenesCompraDetalle" d USING ("IdOrden") JOIN "Productos" p USING ("IdProducto") WHERE o."IdUsuario"=$1 AND o."IdProveedor"=$2 ORDER BY o."FechaPedido" DESC`, [req.session.usuarioId, req.params.id]);
        res.json(r.rows);
    } catch (error) { res.status(500).json({ error: 'Error al consultar compras del proveedor.' }); }
});

app.put('/api/clientes/:id', requireRole('Administrador', 'Gerente', 'Supervisor de almacén'), async (req, res) => {
    try {
        const r = await query(`UPDATE "Clientes" SET "Nombre"=COALESCE($1,"Nombre"),"Correo"=$2,"Telefono"=$3,"Direccion"=$4,"Notas"=$5 WHERE "IdCliente"=$6 AND "IdUsuario"=$7 RETURNING *`, [req.body.nombre || null, req.body.correo || null, req.body.telefono || null, req.body.direccion || null, req.body.notas || null, req.params.id, req.session.usuarioId]);
        if (!r.rows.length) return res.status(404).json({ error: 'Cliente no encontrado.' });
        await registrarAuditoria(req, 'MODIFICAR', 'Cliente', req.params.id, req.body);
        res.json(r.rows[0]);
    } catch (error) { res.status(500).json({ error: 'No se pudo modificar el cliente.' }); }
});

app.delete('/api/clientes/:id', requireRole('Administrador', 'Gerente'), async (req, res) => {
    try {
        const r = await query('DELETE FROM "Clientes" WHERE "IdCliente"=$1 AND "IdUsuario"=$2 RETURNING "IdCliente"', [req.params.id, req.session.usuarioId]);
        if (!r.rows.length) return res.status(404).json({ error: 'Cliente no encontrado.' });
        await registrarAuditoria(req, 'ELIMINAR', 'Cliente', req.params.id);
        res.json({ success: true });
    } catch (error) { res.status(500).json({ error: 'No se pudo eliminar el cliente; puede tener pedidos asociados.' }); }
});

app.get('/api/clientes/:id/historial', requireLogin, async (req, res) => {
    try {
        const r = await query(`SELECT p."IdPedido",p."Estado",p."FechaPedido",p."FechaEntrega",p."Total",d."IdProducto",pr."Codigo",pr."Nombre",d."Cantidad",d."PrecioUnitario" FROM "PedidosCliente" p JOIN "PedidosClienteDetalle" d USING ("IdPedido") JOIN "Productos" pr USING ("IdProducto") WHERE p."IdUsuario"=$1 AND p."IdCliente"=$2 ORDER BY p."FechaPedido" DESC`, [req.session.usuarioId, req.params.id]);
        res.json(r.rows);
    } catch (error) { res.status(500).json({ error: 'Error al consultar el historial del cliente.' }); }
});

app.get('/api/ubicaciones', requireLogin, async (req, res) => {
    try { const r = await query('SELECT * FROM "Ubicaciones" WHERE "IdUsuario"=$1 AND "Activa"=TRUE ORDER BY "Zona","Pasillo","Estante","Nivel"', [req.session.usuarioId]); res.json(r.rows); }
    catch (error) { res.status(500).json({ error: 'Error al consultar ubicaciones.' }); }
});

app.post('/api/ubicaciones', requireRole('Administrador', 'Gerente', 'Supervisor de almacén'), async (req, res) => {
    const { zona, pasillo, estante, nivel } = req.body;
    if (![zona, pasillo, estante, nivel].every(v => String(v || '').trim())) return res.status(400).json({ error: 'Zona, pasillo, estante y nivel son obligatorios.' });
    const codigo = [zona, pasillo, estante, nivel].map(v => String(v).trim()).join('-');
    try {
        const r = await query(`INSERT INTO "Ubicaciones" ("IdUsuario","Zona","Pasillo","Estante","Nivel","Codigo") VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [req.session.usuarioId, zona.trim(), pasillo.trim(), estante.trim(), nivel.trim(), codigo]);
        await registrarAuditoria(req, 'CREAR', 'Ubicacion', r.rows[0].IdUbicacion, r.rows[0]);
        res.status(201).json(r.rows[0]);
    } catch (error) { res.status(error.code === '23505' ? 409 : 500).json({ error: 'No se pudo crear la ubicación.' }); }
});

app.delete('/api/ubicaciones/:id', requireRole('Administrador', 'Gerente', 'Supervisor de almacén'), async (req, res) => {
    try {
        const r = await query('UPDATE "Ubicaciones" SET "Activa"=FALSE WHERE "IdUbicacion"=$1 AND "IdUsuario"=$2 RETURNING "IdUbicacion"', [req.params.id, req.session.usuarioId]);
        if (!r.rows.length) return res.status(404).json({ error: 'Ubicación no encontrada.' });
        await registrarAuditoria(req, 'DESACTIVAR', 'Ubicacion', req.params.id);
        res.json({ success: true });
    } catch (error) { res.status(500).json({ error: 'No se pudo desactivar la ubicación.' }); }
});

app.get('/api/ordenes-compra', requireLogin, async (req, res) => {
    try {
        const { pagina, limite, offset } = paginacion(req);
        const result = await query(`SELECT o.*,pr."Nombre" AS "ProveedorNombre",(SELECT COUNT(*)::int FROM "OrdenesCompraDetalle" d WHERE d."IdOrden"=o."IdOrden") AS "Lineas" FROM "OrdenesCompra" o LEFT JOIN "Proveedores" pr USING ("IdProveedor") WHERE o."IdUsuario"=$1 ORDER BY o."FechaPedido" DESC LIMIT $2 OFFSET $3`, [req.session.usuarioId, limite, offset]);
        res.json({ items: result.rows, pagina, limite });
    } catch (error) { res.status(500).json({ error: 'Error al consultar órdenes.' }); }
});

app.post('/api/ordenes-compra/:id/recibir', requireRole('Administrador', 'Gerente', 'Supervisor de almacén', 'Almacenista'), async (req, res) => {
    const recepciones = Array.isArray(req.body.detalles) ? req.body.detalles : [];
    if (!recepciones.length) return res.status(400).json({ error: 'Indica al menos una línea recibida.' });
    try {
        const result = await withTransaction(async client => {
            const orden = await client.query('SELECT * FROM "OrdenesCompra" WHERE "IdOrden"=$1 AND "IdUsuario"=$2 FOR UPDATE', [req.params.id, req.session.usuarioId]);
            if (!orden.rows.length) throw Object.assign(new Error('Orden no encontrada.'), { status: 404 });
            if (['Recibido', 'Cancelado'].includes(orden.rows[0].Estado)) throw Object.assign(new Error('La orden ya no acepta recepciones.'), { status: 409 });
            for (const item of recepciones) {
                const cantidad = Number(item.cantidad);
                if (!Number.isInteger(cantidad) || cantidad <= 0) throw Object.assign(new Error('Cantidad recibida inválida.'), { status: 400 });
                const line = await client.query(`SELECT d.*,p."Codigo",p."Nombre",p."Stock" FROM "OrdenesCompraDetalle" d JOIN "Productos" p USING ("IdProducto") WHERE d."IdDetalle"=$1 AND d."IdOrden"=$2 AND p."IdUsuario"=$3 FOR UPDATE OF d,p`, [item.idDetalle, req.params.id, req.session.usuarioId]);
                if (!line.rows.length) throw Object.assign(new Error('Línea de producto no válida para esta orden.'), { status: 400 });
                const d = line.rows[0];
                if (Number(d.CantidadRecibida) + cantidad > Number(d.Cantidad)) throw Object.assign(new Error('La recepción supera lo pendiente.'), { status: 400 });
                await client.query('UPDATE "OrdenesCompraDetalle" SET "CantidadRecibida"="CantidadRecibida"+$1 WHERE "IdDetalle"=$2', [cantidad, d.IdDetalle]);
                await client.query('UPDATE "Productos" SET "Stock"="Stock"+$1,"Costo"=$2,"FechaActualizacion"=NOW() WHERE "IdProducto"=$3', [cantidad, d.Costo, d.IdProducto]);
                const loteCodigo = String(item.lote || `OC-${req.params.id}-${d.IdProducto}`).trim();
                const lote = await client.query(`INSERT INTO "Lotes" ("IdUsuario","IdProducto","Codigo","Cantidad","CostoUnitario","FechaEntrada") VALUES ($1,$2,$3,$4,$5,CURRENT_DATE) ON CONFLICT ("IdUsuario","IdProducto","Codigo") DO UPDATE SET "Cantidad"="Lotes"."Cantidad"+EXCLUDED."Cantidad" RETURNING "IdLote"`, [req.session.usuarioId, d.IdProducto, loteCodigo, cantidad, d.Costo]);
                await client.query(`INSERT INTO "Movimientos" ("IdUsuario","ActorId","IdProducto","IdLote","IdOrden","TipoMovimiento","Direccion","Cantidad","Usuario","NumeroParte","Descripcion","Motivo","PrecioUnitario","FechaMovimiento") VALUES ($1,$2,$3,$4,$5,'Entrada','IN',$6,$7,$8,$9,'Recepción de compra',$10,NOW())`, [req.session.usuarioId, req.session.actorId, d.IdProducto, lote.rows[0].IdLote, req.params.id, cantidad, req.session.correo, d.Codigo, d.Nombre, d.Costo]);
            }
            const pendientes = await client.query('SELECT COUNT(*)::int AS n FROM "OrdenesCompraDetalle" WHERE "IdOrden"=$1 AND "CantidadRecibida"<"Cantidad"', [req.params.id]);
            const estado = pendientes.rows[0].n === 0 ? 'Recibido' : 'Parcial';
            return (await client.query('UPDATE "OrdenesCompra" SET "Estado"=$1,"FechaRecepcion"=CASE WHEN $1=\'Recibido\' THEN CURRENT_DATE ELSE "FechaRecepcion" END,"ActualizadoEn"=NOW() WHERE "IdOrden"=$2 RETURNING *', [estado, req.params.id])).rows[0];
        });
        await registrarAuditoria(req, 'RECEPCION', 'OrdenCompra', req.params.id, { lineas: recepciones.length });
        res.json(result);
    } catch (error) { res.status(error.status || 500).json({ error: error.message || 'No se pudo registrar la recepción.' }); }
});

app.post('/api/pedidos-clientes', requireRole('Administrador', 'Gerente', 'Supervisor de almacén', 'Almacenista'), async (req, res) => {
    const { idCliente, notas, detalles } = req.body;
    if (!Array.isArray(detalles) || !detalles.length) return res.status(400).json({ error: 'El pedido debe incluir productos.' });
    try {
        const pedido = await withTransaction(async client => {
            if (idCliente) {
                const cliente = await client.query('SELECT 1 FROM "Clientes" WHERE "IdCliente"=$1 AND "IdUsuario"=$2', [idCliente, req.session.usuarioId]);
                if (!cliente.rows.length) throw Object.assign(new Error('Cliente no válido.'), { status: 400 });
            }
            const cab = await client.query(`INSERT INTO "PedidosCliente" ("IdUsuario","IdCliente","Notas","CreadoPor") VALUES ($1,$2,$3,$4) RETURNING *`, [req.session.usuarioId, idCliente || null, notas || null, req.session.actorId]);
            let total = 0;
            for (const item of detalles) {
                const cantidad = Number(item.cantidad);
                if (!Number.isInteger(cantidad) || cantidad <= 0) throw Object.assign(new Error('Cantidad de pedido inválida.'), { status: 400 });
                const p = await client.query('SELECT "IdProducto","Precio" FROM "Productos" WHERE "IdProducto"=$1 AND "IdUsuario"=$2 AND "Activo"=TRUE', [item.idProducto, req.session.usuarioId]);
                if (!p.rows.length) throw Object.assign(new Error('Producto de pedido no válido.'), { status: 400 });
                const precio = item.precio == null ? Number(p.rows[0].Precio) : Number(item.precio);
                await client.query('INSERT INTO "PedidosClienteDetalle" ("IdPedido","IdProducto","Cantidad","PrecioUnitario") VALUES ($1,$2,$3,$4)', [cab.rows[0].IdPedido, item.idProducto, cantidad, precio]);
                total += cantidad * precio;
            }
            return (await client.query('UPDATE "PedidosCliente" SET "Total"=$1 WHERE "IdPedido"=$2 RETURNING *', [total, cab.rows[0].IdPedido])).rows[0];
        });
        await registrarAuditoria(req, 'CREAR', 'PedidoCliente', pedido.IdPedido, { idCliente });
        res.status(201).json(pedido);
    } catch (error) { res.status(error.status || 500).json({ error: error.message || 'No se pudo crear el pedido.' }); }
});

app.get('/api/pedidos-clientes', requireLogin, async (req, res) => {
    try {
        const { pagina, limite, offset } = paginacion(req);
        const r = await query(`SELECT p.*,c."Nombre" AS "ClienteNombre" FROM "PedidosCliente" p LEFT JOIN "Clientes" c USING ("IdCliente") WHERE p."IdUsuario"=$1 ORDER BY p."FechaPedido" DESC LIMIT $2 OFFSET $3`, [req.session.usuarioId, limite, offset]);
        res.json({ items: r.rows, pagina, limite });
    } catch (error) { res.status(500).json({ error: 'Error al consultar pedidos.' }); }
});

app.post('/api/pedidos-clientes/:id/completar', requireRole('Administrador', 'Gerente', 'Supervisor de almacén', 'Almacenista'), async (req, res) => {
    try {
        const pedido = await withTransaction(async client => {
            const cab = await client.query('SELECT * FROM "PedidosCliente" WHERE "IdPedido"=$1 AND "IdUsuario"=$2 FOR UPDATE', [req.params.id, req.session.usuarioId]);
            if (!cab.rows.length) throw Object.assign(new Error('Pedido no encontrado.'), { status: 404 });
            if (cab.rows[0].Estado !== 'Pendiente' && cab.rows[0].Estado !== 'Preparando') throw Object.assign(new Error('El pedido no está pendiente.'), { status: 409 });
            const detalles = await client.query(`SELECT d.*,p."Codigo",p."Nombre",p."Stock" FROM "PedidosClienteDetalle" d JOIN "Productos" p USING ("IdProducto") WHERE d."IdPedido"=$1 FOR UPDATE OF p`, [req.params.id]);
            for (const d of detalles.rows) {
                if (Number(d.Stock) < Number(d.Cantidad)) throw Object.assign(new Error(`Stock insuficiente para ${d.Codigo}.`), { status: 409 });
                await client.query('UPDATE "Productos" SET "Stock"="Stock"-$1,"FechaActualizacion"=NOW() WHERE "IdProducto"=$2', [d.Cantidad, d.IdProducto]);
                await client.query(`INSERT INTO "Movimientos" ("IdUsuario","ActorId","IdProducto","IdPedido","TipoMovimiento","Direccion","Cantidad","Usuario","NumeroParte","Descripcion","Motivo","PrecioUnitario") VALUES ($1,$2,$3,$4,'Venta','OUT',$5,$6,$7,$8,'Pedido de cliente',$9)`, [req.session.usuarioId, req.session.actorId, d.IdProducto, req.params.id, d.Cantidad, req.session.correo, d.Codigo, d.Nombre, d.PrecioUnitario]);
            }
            return (await client.query(`UPDATE "PedidosCliente" SET "Estado"='Completado',"FechaEntrega"=NOW() WHERE "IdPedido"=$1 RETURNING *`, [req.params.id])).rows[0];
        });
        await registrarAuditoria(req, 'COMPLETAR', 'PedidoCliente', pedido.IdPedido);
        res.json(pedido);
    } catch (error) { res.status(error.status || 500).json({ error: error.message || 'No se pudo completar el pedido.' }); }
});

app.post('/api/devoluciones', requireRole('Administrador', 'Gerente', 'Supervisor de almacén', 'Almacenista'), async (req, res) => {
    const { idProducto, cantidad, tipo, idCliente, idProveedor, motivo, lote } = req.body;
    const unidades = Number(cantidad);
    const tipoValido = ['cliente', 'proveedor'].includes(tipo);
    if (!tipoValido || !Number.isInteger(unidades) || unidades <= 0) return res.status(400).json({ error: 'Tipo o cantidad de devolución inválidos.' });
    const esEntrada = tipo === 'cliente';
    try {
        const result = await withTransaction(async client => {
            const p = await client.query('SELECT * FROM "Productos" WHERE "IdProducto"=$1 AND "IdUsuario"=$2 AND "Activo"=TRUE FOR UPDATE', [idProducto, req.session.usuarioId]);
            if (!p.rows.length) throw Object.assign(new Error('Producto no encontrado.'), { status: 404 });
            if (!esEntrada && Number(p.rows[0].Stock) < unidades) throw Object.assign(new Error('Stock insuficiente para devolver al proveedor.'), { status: 409 });
            for (const [tabla, id] of [['Clientes', idCliente], ['Proveedores', idProveedor]]) {
                if (id) {
                    const check = await client.query(`SELECT 1 FROM "${tabla}" WHERE "${tabla === 'Clientes' ? 'IdCliente' : 'IdProveedor'}"=$1 AND "IdUsuario"=$2`, [id, req.session.usuarioId]);
                    if (!check.rows.length) throw Object.assign(new Error(`${tabla === 'Clientes' ? 'Cliente' : 'Proveedor'} no válido.`), { status: 400 });
                }
            }
            const nuevoStock = Number(p.rows[0].Stock) + (esEntrada ? unidades : -unidades);
            await client.query('UPDATE "Productos" SET "Stock"=$1,"FechaActualizacion"=NOW() WHERE "IdProducto"=$2', [nuevoStock, idProducto]);
            let idLote = null;
            if (esEntrada && lote) {
                const lr = await client.query(`INSERT INTO "Lotes" ("IdUsuario","IdProducto","Codigo","Cantidad","CostoUnitario") VALUES ($1,$2,$3,$4,$5) ON CONFLICT ("IdUsuario","IdProducto","Codigo") DO UPDATE SET "Cantidad"="Lotes"."Cantidad"+EXCLUDED."Cantidad" RETURNING "IdLote"`, [req.session.usuarioId, idProducto, lote, unidades, p.rows[0].Costo]);
                idLote = lr.rows[0].IdLote;
            }
            const m = await client.query(`INSERT INTO "Movimientos" ("IdUsuario","ActorId","IdProducto","IdCliente","IdProveedor","IdLote","TipoMovimiento","Direccion","Cantidad","Usuario","NumeroParte","Descripcion","Motivo","PrecioUnitario") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`, [req.session.usuarioId, req.session.actorId, idProducto, idCliente || null, idProveedor || null, idLote, esEntrada ? 'Devolución cliente' : 'Devolución proveedor', esEntrada ? 'IN' : 'OUT', unidades, req.session.correo, p.rows[0].Codigo, p.rows[0].Nombre, motivo || `Devolución de ${tipo}`, p.rows[0].Costo]);
            return m.rows[0];
        });
        await registrarAuditoria(req, 'DEVOLUCION', 'Producto', idProducto, { tipo, cantidad: unidades, motivo });
        res.status(201).json(result);
    } catch (error) { res.status(error.status || 500).json({ error: error.message || 'No se pudo registrar la devolución.' }); }
});

app.get('/api/usuarios', requireRole('Administrador'), async (req, res) => {
    try { const r = await query('SELECT "IdUsuario","Empresa","Correo","Rol","Activo","FechaCreacion" FROM "Usuarios" WHERE "IdPropietario"=$1 ORDER BY "FechaCreacion"', [req.session.usuarioId]); res.json(r.rows); }
    catch (error) { res.status(500).json({ error: 'Error al consultar usuarios.' }); }
});

app.post('/api/usuarios', requireRole('Administrador'), async (req, res) => {
    const { correo, password, rol } = req.body;
    if (!correo || !password || password.length < 8 || !ROLES.includes(rol)) return res.status(400).json({ error: 'Correo, contraseña de al menos 8 caracteres y rol válido son obligatorios.' });
    try {
        const hash = await bcrypt.hash(password, 12);
        const r = await query(`INSERT INTO "Usuarios" ("Empresa","Correo","PasswordHash","Rol","IdPropietario") VALUES ($1,$2,$3,$4,$5) RETURNING "IdUsuario","Correo","Rol","Activo"`, [req.session.empresa, String(correo).trim().toLowerCase(), hash, rol, req.session.usuarioId]);
        await registrarAuditoria(req, 'CREAR', 'Usuario', r.rows[0].IdUsuario, { correo: r.rows[0].Correo, rol });
        res.status(201).json(r.rows[0]);
    } catch (error) { res.status(error.code === '23505' ? 409 : 500).json({ error: 'No se pudo crear el usuario; verifica que el correo no esté registrado.' }); }
});

app.put('/api/usuarios/:id', requireRole('Administrador'), async (req, res) => {
    const { rol, activo } = req.body;
    if (rol != null && !ROLES.includes(rol)) return res.status(400).json({ error: 'Rol inválido.' });
    if (Number(req.params.id) === Number(req.session.actorId)) return res.status(400).json({ error: 'No puedes modificar tu propia cuenta desde esta pantalla.' });
    try {
        const r = await query(`UPDATE "Usuarios" SET "Rol"=COALESCE($1,"Rol"),"Activo"=COALESCE($2,"Activo") WHERE "IdUsuario"=$3 AND "IdPropietario"=$4 RETURNING "IdUsuario","Correo","Rol","Activo"`, [rol || null, typeof activo === 'boolean' ? activo : null, req.params.id, req.session.usuarioId]);
        if (!r.rows.length) return res.status(404).json({ error: 'Usuario no encontrado.' });
        await registrarAuditoria(req, 'MODIFICAR', 'Usuario', req.params.id, { rol, activo });
        res.json(r.rows[0]);
    } catch (error) { res.status(500).json({ error: 'No se pudo actualizar el usuario.' }); }
});

app.get('/api/movimientos/producto/:id', requireLogin, async (req, res) => {
    try {
        const { pagina, limite, offset } = paginacion(req);
        const r = await query(`SELECT m."IdMovimiento",m."TipoMovimiento",m."Direccion",m."Cantidad",m."Motivo",m."PrecioUnitario",m."Referencia",m."FechaMovimiento",m."Usuario",m."NumeroParte",m."Descripcion",m."IdLote",m."IdPedido",m."IdOrden",m."IdCliente",m."IdProveedor" FROM "Movimientos" m WHERE m."IdUsuario"=$1 AND m."IdProducto"=$2 ORDER BY m."FechaMovimiento" DESC LIMIT $3 OFFSET $4`, [req.session.usuarioId, req.params.id, limite, offset]);
        res.json({ items: r.rows, pagina, limite });
    } catch (error) { res.status(500).json({ error: 'Error al consultar movimientos del producto.' }); }
});

app.put('/api/pedidos-clientes/:id/estado', requireRole('Administrador', 'Gerente', 'Supervisor de almacén'), async (req, res) => {
    const estados = ['Pendiente', 'Preparando', 'Cancelado'];
    if (!estados.includes(req.body.estado)) return res.status(400).json({ error: 'Estado no válido para esta operación.' });
    try {
        const r = await query(`UPDATE "PedidosCliente" SET "Estado"=$1 WHERE "IdPedido"=$2 AND "IdUsuario"=$3 AND "Estado"='Pendiente' RETURNING *`, [req.body.estado, req.params.id, req.session.usuarioId]);
        if (!r.rows.length) return res.status(409).json({ error: 'No se encontró el pedido o ya fue procesado.' });
        await registrarAuditoria(req, 'CAMBIAR_ESTADO', 'PedidoCliente', req.params.id, { estado: req.body.estado });
        res.json(r.rows[0]);
    } catch (error) { res.status(500).json({ error: 'No se pudo actualizar el pedido.' }); }
});

app.post('/api/productos/:id/movimientos', requireRole('Administrador', 'Gerente', 'Supervisor de almacén', 'Almacenista'), async (req, res) => {
    const cantidad = Number(req.body.cantidad);
    const tipo = String(req.body.tipo || '').toLowerCase();
    const entradas = ['entrada', 'devolucion_cliente', 'devolución_cliente'];
    const tipos = [...entradas, 'salida', 'venta', 'merma', 'daño', 'transferencia', 'devolucion_proveedor', 'devolución_proveedor'];
    const esEntrada = entradas.includes(tipo);
    if (!Number.isInteger(cantidad) || cantidad <= 0 || !tipos.includes(tipo)) return res.status(400).json({ error: 'Tipo o cantidad inválida.' });
    try {
        const movimiento = await withTransaction(async (client) => {
            const producto = await client.query('SELECT * FROM "Productos" WHERE "IdProducto"=$1 AND "IdUsuario"=$2 AND "Activo"=TRUE FOR UPDATE', [req.params.id, req.session.usuarioId]);
            if (!producto.rows.length) throw Object.assign(new Error('Producto no encontrado.'), { status: 404 });
            const p = producto.rows[0];
            for (const [tabla, id, col] of [['Clientes', req.body.idCliente, 'IdCliente'], ['Proveedores', req.body.idProveedor, 'IdProveedor']]) {
                if (id && !(await client.query(`SELECT 1 FROM "${tabla}" WHERE "${col}"=$1 AND "IdUsuario"=$2`, [id, req.session.usuarioId])).rows.length) throw Object.assign(new Error('Cliente o proveedor no válido.'), { status: 400 });
            }
            const nuevoStock = Number(p.Stock) + (esEntrada ? cantidad : -cantidad);
            if (nuevoStock < 0) throw Object.assign(new Error('Stock insuficiente.'), { status: 400 });
            await client.query('UPDATE "Productos" SET "Stock"=$1, "FechaActualizacion"=NOW() WHERE "IdProducto"=$2', [nuevoStock, req.params.id]);
            let idLote = null;
            if (esEntrada && req.body.lote) {
                const lr = await client.query(`INSERT INTO "Lotes" ("IdUsuario","IdProducto","Codigo","Cantidad","CostoUnitario","FechaEntrada") VALUES ($1,$2,$3,$4,$5,COALESCE($6::date,CURRENT_DATE)) ON CONFLICT ("IdUsuario","IdProducto","Codigo") DO UPDATE SET "Cantidad"="Lotes"."Cantidad"+EXCLUDED."Cantidad" RETURNING "IdLote"`, [req.session.usuarioId, req.params.id, String(req.body.lote).trim(), cantidad, Number(req.body.costo) || Number(p.Costo), req.body.fecha || null]);
                idLote = lr.rows[0].IdLote;
            }
            const direccion = esEntrada ? 'IN' : 'OUT';
            const movimientoTipo = tipo.includes('devolucion') || tipo.includes('devolución') ? 'Devolución' : tipo === 'venta' ? 'Venta' : esEntrada ? 'Entrada' : 'Salida';
            const r = await client.query(`INSERT INTO "Movimientos" ("IdUsuario","ActorId","IdProducto","IdCliente","IdProveedor","IdLote","TipoMovimiento","Direccion","Cantidad","Usuario","NumeroParte","Descripcion","Motivo","PrecioUnitario","Referencia","FechaMovimiento") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,COALESCE($16::timestamptz,NOW())) RETURNING *`, [req.session.usuarioId, req.session.actorId, req.params.id, req.body.idCliente || null, req.body.idProveedor || null, idLote, movimientoTipo, direccion, cantidad, req.session.correo, p.Codigo, p.Nombre, req.body.motivo || tipo, req.body.costo == null ? p.Costo : Number(req.body.costo), req.body.referencia || null, req.body.fecha || null]);
            return r.rows[0];
        });
        await registrarAuditoria(req, 'MOVIMIENTO', 'Producto', req.params.id, { tipo, cantidad });
        res.status(201).json(movimiento);
    } catch (error) { res.status(error.status || 500).json({ error: error.message || 'No se pudo registrar el movimiento.' }); }
});

app.get('/api/ordenes-compra/sugerencias', requireLogin, async (req, res) => {
    try {
        const r = await query(`SELECT p."IdProducto", p."Codigo", p."Nombre", p."Stock", p."StockMinimo", p."StockMaximo", GREATEST(COALESCE(p."StockMaximo", p."StockMinimo" * 2), p."StockMinimo") - p."Stock" AS "CantidadSugerida" FROM "Productos" p WHERE p."IdUsuario"=$1 AND p."Activo"=TRUE AND p."Stock" <= p."StockMinimo" ORDER BY p."Stock"`, [req.session.usuarioId]);
        res.json(r.rows);
    } catch (error) { res.status(500).json({ error: 'Error al generar sugerencias de compra.' }); }
});

app.get('/api/pronostico-demanda', requireLogin, async (req, res) => {
    try {
        const r = await query(`SELECT p."IdProducto", p."Codigo", p."Nombre", p."Stock", COALESCE(SUM(m."Cantidad") FILTER (WHERE m."FechaMovimiento" >= CURRENT_DATE - INTERVAL '30 days' AND m."TipoMovimiento" IN ('Salida','Venta')),0)::int AS "Demanda30Dias" FROM "Productos" p LEFT JOIN "Movimientos" m ON m."IdProducto"=p."IdProducto" WHERE p."IdUsuario"=$1 AND p."Activo"=TRUE GROUP BY p."IdProducto" ORDER BY "Demanda30Dias" DESC`, [req.session.usuarioId]);
        res.json(r.rows.map(p => ({ ...p, demandaDiaria: Number(p.Demanda30Dias) / 30, stockSugerido: Math.ceil(Number(p.Demanda30Dias) / 30 * 14) })));
    } catch (error) { res.status(500).json({ error: 'Error al calcular pronóstico.' }); }
});

app.post('/api/ordenes-compra', requireRole('Administrador', 'Gerente', 'Supervisor de almacén'), async (req, res) => {
    const { idProveedor, notas, detalles } = req.body;
    if (!Array.isArray(detalles) || !detalles.length) return res.status(400).json({ error: 'La orden debe incluir productos.' });
    try {
        const orden = await withTransaction(async client => {
            if (idProveedor && !(await client.query('SELECT 1 FROM "Proveedores" WHERE "IdProveedor"=$1 AND "IdUsuario"=$2 AND "Activo"=TRUE', [idProveedor, req.session.usuarioId])).rows.length) throw Object.assign(new Error('Proveedor no válido.'), { status: 400 });
            const cabecera = await client.query('INSERT INTO "OrdenesCompra" ("IdUsuario", "IdProveedor", "Notas", "CreadoPor") VALUES ($1,$2,$3,$4) RETURNING *', [req.session.usuarioId, idProveedor || null, notas || null, req.session.actorId]);
            let total = 0;
            for (const detalle of detalles) {
                const cantidad = Number(detalle.cantidad); const costo = Number(detalle.costo) || 0;
                if (!Number.isInteger(cantidad) || cantidad <= 0 || !Number.isFinite(costo) || costo < 0) throw Object.assign(new Error('Cantidad o costo inválidos en la orden.'), { status: 400 });
                const p = await client.query('SELECT 1 FROM "Productos" WHERE "IdProducto"=$1 AND "IdUsuario"=$2 AND "Activo"=TRUE', [detalle.idProducto, req.session.usuarioId]);
                if (!p.rows.length) throw Object.assign(new Error('Producto no válido para esta cuenta.'), { status: 400 });
                await client.query('INSERT INTO "OrdenesCompraDetalle" ("IdOrden", "IdProducto", "Cantidad", "Costo") VALUES ($1,$2,$3,$4)', [cabecera.rows[0].IdOrden, detalle.idProducto, cantidad, costo]);
                total += cantidad * costo;
            }
            const actualizada = await client.query('UPDATE "OrdenesCompra" SET "Total"=$1 WHERE "IdOrden"=$2 RETURNING *', [total, cabecera.rows[0].IdOrden]);
            return actualizada.rows[0];
        });

app.post('/api/ordenes-compra/automaticas', requireRole('Administrador', 'Gerente', 'Supervisor de almacén'), async (req, res) => {
    const productoIds = Array.isArray(req.body.productos) ? req.body.productos.map(Number).filter(Number.isInteger) : [];
    try {
        const sugerencias = await query(`SELECT p."IdProducto",p."IdProveedor",p."Stock",p."StockMinimo",p."StockMaximo",p."Costo" FROM "Productos" p WHERE p."IdUsuario"=$1 AND p."Activo"=TRUE AND p."Stock"<=p."StockMinimo" AND (CARDINALITY($2::int[])=0 OR p."IdProducto"=ANY($2::int[]))`, [req.session.usuarioId, productoIds]);
        const agrupadas = new Map();
        for (const p of sugerencias.rows) {
            const clave = p.IdProveedor || 'sin-proveedor';
            if (!agrupadas.has(clave)) agrupadas.set(clave, []);
            agrupadas.get(clave).push({ idProducto: p.IdProducto, cantidad: Math.max(1, Number(p.StockMaximo || p.StockMinimo * 2) - Number(p.Stock)), costo: Number(p.Costo) });
        }
        const creadas = [];
        for (const [proveedor, detalles] of agrupadas) {
            const orden = await withTransaction(async client => {
                const cab = await client.query(`INSERT INTO "OrdenesCompra" ("IdUsuario","IdProveedor","Estado","Notas","CreadoPor") VALUES ($1,$2,'Pendiente','Generada automáticamente por stock mínimo',$3) RETURNING *`, [req.session.usuarioId, proveedor === 'sin-proveedor' ? null : proveedor, req.session.actorId]);
                let total = 0;
                for (const d of detalles) {
                    await client.query('INSERT INTO "OrdenesCompraDetalle" ("IdOrden","IdProducto","Cantidad","Costo") VALUES ($1,$2,$3,$4)', [cab.rows[0].IdOrden,d.idProducto,d.cantidad,d.costo]);
                    total += d.cantidad * d.costo;
                }
                return (await client.query('UPDATE "OrdenesCompra" SET "Total"=$1 WHERE "IdOrden"=$2 RETURNING *', [total,cab.rows[0].IdOrden])).rows[0];
            });
            creadas.push(orden);
        }
        for (const orden of creadas) await registrarAuditoria(req, 'GENERAR_AUTOMATICA', 'OrdenCompra', orden.IdOrden);
        res.status(201).json({ ordenes: creadas });
    } catch (error) { res.status(500).json({ error: 'No se pudieron generar las órdenes automáticas.' }); }
});
        await registrarAuditoria(req, 'CREAR', 'OrdenCompra', orden.IdOrden, { idProveedor, detalles: detalles.length });
        res.status(201).json(orden);
    } catch (error) { res.status(error.status || 500).json({ error: error.message || 'No se pudo crear la orden.' }); }
});

app.get('/api/dashboard', requireLogin, async (req, res) => {
    try {
        const id = req.session.usuarioId;
        const [resumen, criticos, movimientos, rotacion] = await Promise.all([
            query(`SELECT COUNT(*)::int AS "totalProductos", COALESCE(SUM("Stock" * "Costo"),0)::numeric AS "valorInventario", COUNT(*) FILTER (WHERE "Stock"=0)::int AS "agotados", COUNT(*) FILTER (WHERE "Stock" <= "StockMinimo" AND "Stock" > 0)::int AS "criticos" FROM "Productos" WHERE "IdUsuario"=$1 AND "Activo"=TRUE`, [id]),
            query(`SELECT "IdProducto","Codigo","Nombre","Stock","StockMinimo","Ubicacion" FROM "Productos" WHERE "IdUsuario"=$1 AND "Activo"=TRUE AND "Stock" <= "StockMinimo" ORDER BY "Stock" ASC, "Nombre" LIMIT 20`, [id]),
            query(`SELECT "TipoMovimiento", COALESCE(SUM("Cantidad"),0)::int AS "cantidad" FROM "Movimientos" WHERE "IdUsuario"=$1 AND "FechaMovimiento" >= CURRENT_DATE GROUP BY "TipoMovimiento"`, [id]),
            query(`SELECT "NumeroParte" AS "codigo", "Descripcion" AS "nombre", SUM("Cantidad")::int AS "cantidad" FROM "Movimientos" WHERE "IdUsuario"=$1 AND "TipoMovimiento" IN ('Salida','Venta') GROUP BY "NumeroParte","Descripcion" ORDER BY "cantidad" DESC LIMIT 5`, [id])
        ]);
        res.json({ resumen: resumen.rows[0], criticos: criticos.rows, movimientosHoy: movimientos.rows, masVendidos: rotacion.rows });
    } catch (error) { console.error(error); res.status(500).json({ error: 'Error al cargar dashboard.' }); }
});

app.get('/api/alertas', requireLogin, async (req, res) => {
    try {
        const r = await query(`SELECT "IdProducto","Codigo","Nombre","Stock","StockMinimo","StockMaximo", CASE WHEN "Stock"=0 THEN 'Agotado' WHEN "Stock" <= "StockMinimo" THEN 'Stock crítico' WHEN "StockMaximo" IS NOT NULL AND "Stock" > "StockMaximo" THEN 'Exceso' END AS "Tipo" FROM "Productos" WHERE "IdUsuario"=$1 AND "Activo"=TRUE AND ("Stock" <= "StockMinimo" OR ("StockMaximo" IS NOT NULL AND "Stock" > "StockMaximo")) ORDER BY "Stock" ASC`, [req.session.usuarioId]);
        res.json(r.rows);
    } catch (error) { res.status(500).json({ error: 'Error al consultar alertas.' }); }
});

app.get('/api/auditoria', requireRole('Administrador', 'Gerente'), async (req, res) => {
    try { const r = await query('SELECT * FROM "Auditoria" WHERE "IdUsuario"=$1 ORDER BY "Fecha" DESC LIMIT 200', [req.session.usuarioId]); res.json(r.rows); }
    catch (error) { res.status(500).json({ error: 'Error al consultar auditoría.' }); }
});

app.get('/api/reporte-productos.csv', requireLogin, async (req, res) => {
    try {
        const r = await query('SELECT "Codigo", "Nombre", "Categoria", "Stock", "StockMinimo", "Precio", "Costo", "Ubicacion" FROM "Productos" WHERE "IdUsuario"=$1 AND "Activo"=TRUE ORDER BY "Nombre"', [req.session.usuarioId]);
        const escape = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
        const csv = ['Código,Nombre,Categoría,Stock,Stock mínimo,Precio,Costo,Ubicación', ...r.rows.map(p => [p.Codigo,p.Nombre,p.Categoria,p.Stock,p.StockMinimo,p.Precio,p.Costo,p.Ubicacion].map(escape).join(','))].join('\n');
        res.type('text/csv').set('Content-Disposition', 'attachment; filename="reporte-productos.csv"').send('\ufeff' + csv);
    } catch (error) { res.status(500).json({ error: 'Error al exportar reporte.' }); }
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Endpoint no encontrado.' }));
app.use((error, req, res, next) => {
    console.error('Error no controlado:', error);
    if (res.headersSent) return next(error);
    res.status(500).json({ error: 'Error interno del servidor.' });
});

app.listen(PORT, () => {
    console.log('Servidor corriendo en puerto ' + PORT);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
        pool.end().finally(() => process.exit(0));
    });
}
