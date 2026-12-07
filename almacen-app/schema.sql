
CREATE TABLE IF NOT EXISTS "Usuarios" (
  "IdUsuario" SERIAL PRIMARY KEY,
  "Empresa" VARCHAR(255) NOT NULL,
  "Correo" VARCHAR(255) NOT NULL UNIQUE,
	"PasswordHash" VARCHAR(255) NOT NULL,
  "Rol" VARCHAR(40) NOT NULL DEFAULT 'Administrador',
  "Activo" BOOLEAN NOT NULL DEFAULT TRUE,
	"FechaCreacion" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "IdPropietario" INT REFERENCES "Usuarios"("IdUsuario") ON DELETE CASCADE
);

ALTER TABLE "Usuarios" ADD COLUMN IF NOT EXISTS "Rol" VARCHAR(40) NOT NULL DEFAULT 'Administrador';
ALTER TABLE "Usuarios" ADD COLUMN IF NOT EXISTS "Activo" BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE "Usuarios" ADD COLUMN IF NOT EXISTS "FechaCreacion" TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE "Usuarios" ADD COLUMN IF NOT EXISTS "IdPropietario" INT REFERENCES "Usuarios"("IdUsuario") ON DELETE CASCADE;
UPDATE "Usuarios" SET "IdPropietario" = "IdUsuario" WHERE "IdPropietario" IS NULL;
ALTER TABLE "Usuarios" DROP CONSTRAINT IF EXISTS ck_usuarios_rol;
ALTER TABLE "Usuarios" ADD CONSTRAINT ck_usuarios_rol CHECK ("Rol" IN ('Administrador', 'Gerente', 'Supervisor de almacén', 'Almacenista', 'Consultor'));

CREATE TABLE IF NOT EXISTS "Celdas" (
  "IdCelda" SERIAL PRIMARY KEY,
  "IdUsuario" INT NOT NULL REFERENCES "Usuarios"("IdUsuario") ON DELETE CASCADE,
  "PosX" INT NOT NULL,
  "PosY" INT NOT NULL,
  "Tipo" VARCHAR(50) NOT NULL,
  "CodigoCelda" VARCHAR(100)
);

CREATE TABLE IF NOT EXISTS "Inventario" (
  "IdInventario" SERIAL PRIMARY KEY,
  "IdUsuario" INT NOT NULL REFERENCES "Usuarios"("IdUsuario") ON DELETE CASCADE,
  "NumeroParte" VARCHAR(100) NOT NULL,
  "Descripcion" TEXT,
  "Cantidad" INT NOT NULL DEFAULT 0,
  "Serial" VARCHAR(100),
  "Lote" VARCHAR(100),
  "Celda" VARCHAR(100),
  "Fecha" DATE
);

CREATE TABLE IF NOT EXISTS "Movimientos" (
  "IdMovimiento" SERIAL PRIMARY KEY,
  "IdUsuario" INT NOT NULL REFERENCES "Usuarios"("IdUsuario") ON DELETE CASCADE,
  "IdInventario" INT,
  "TipoMovimiento" VARCHAR(50),
  "Cantidad" INT,
  "Usuario" VARCHAR(255),
  "NumeroEmpleado" VARCHAR(100),
  "NombreEmpleado" VARCHAR(255),
  "NumeroParte" VARCHAR(100),
  "Descripcion" TEXT,
  "Celda" VARCHAR(100),
  "FechaMovimiento" TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS "Proveedores" (
  "IdProveedor" SERIAL PRIMARY KEY,
  "IdUsuario" INT NOT NULL REFERENCES "Usuarios"("IdUsuario") ON DELETE CASCADE,
  "Nombre" VARCHAR(255) NOT NULL,
  "Contacto" VARCHAR(255),
  "Correo" VARCHAR(255),
  "Telefono" VARCHAR(80),
  "Direccion" TEXT,
	"IdentificacionFiscal" VARCHAR(80),
  "Notas" TEXT,
  "Activo" BOOLEAN NOT NULL DEFAULT TRUE,
  "FechaCreacion" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE ("IdUsuario", "Nombre")
);

CREATE TABLE IF NOT EXISTS "Clientes" (
  "IdCliente" SERIAL PRIMARY KEY,
  "IdUsuario" INT NOT NULL REFERENCES "Usuarios"("IdUsuario") ON DELETE CASCADE,
  "Nombre" VARCHAR(255) NOT NULL,
  "Correo" VARCHAR(255),
  "Telefono" VARCHAR(80),
  "Direccion" TEXT,
	"IdentificacionFiscal" VARCHAR(80),
  "Notas" TEXT,
  "FechaCreacion" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS "Productos" (
  "IdProducto" SERIAL PRIMARY KEY,
  "IdUsuario" INT NOT NULL REFERENCES "Usuarios"("IdUsuario") ON DELETE CASCADE,
  "Codigo" VARCHAR(100) NOT NULL,
  "Nombre" VARCHAR(255) NOT NULL,
  "Descripcion" TEXT,
  "Categoria" VARCHAR(150),
  "IdProveedor" INT REFERENCES "Proveedores"("IdProveedor") ON DELETE SET NULL,
  "Precio" NUMERIC(12,2) NOT NULL DEFAULT 0,
  "Costo" NUMERIC(12,2) NOT NULL DEFAULT 0,
  "Stock" INT NOT NULL DEFAULT 0 CHECK ("Stock" >= 0),
  "StockMinimo" INT NOT NULL DEFAULT 0 CHECK ("StockMinimo" >= 0),
  "StockMaximo" INT CHECK ("StockMaximo" IS NULL OR "StockMaximo" >= "StockMinimo"),
  "Unidad" VARCHAR(40) NOT NULL DEFAULT 'pieza',
  "Ubicacion" VARCHAR(100),
	"IdUbicacion" INT,
  "CodigoBarras" VARCHAR(150),
  "Activo" BOOLEAN NOT NULL DEFAULT TRUE,
  "FechaCreacion" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "FechaActualizacion" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE ("IdUsuario", "Codigo")
);

CREATE TABLE IF NOT EXISTS "OrdenesCompra" (
  "IdOrden" SERIAL PRIMARY KEY,
  "IdUsuario" INT NOT NULL REFERENCES "Usuarios"("IdUsuario") ON DELETE CASCADE,
  "IdProveedor" INT REFERENCES "Proveedores"("IdProveedor") ON DELETE SET NULL,
  "Estado" VARCHAR(30) NOT NULL DEFAULT 'Pendiente',
  "FechaPedido" DATE NOT NULL DEFAULT CURRENT_DATE,
  "FechaRecepcion" DATE,
  "Total" NUMERIC(12,2) NOT NULL DEFAULT 0,
  "Notas" TEXT
);

CREATE TABLE IF NOT EXISTS "OrdenesCompraDetalle" (
  "IdDetalle" SERIAL PRIMARY KEY,
  "IdOrden" INT NOT NULL REFERENCES "OrdenesCompra"("IdOrden") ON DELETE CASCADE,
  "IdProducto" INT NOT NULL REFERENCES "Productos"("IdProducto") ON DELETE RESTRICT,
  "Cantidad" INT NOT NULL CHECK ("Cantidad" > 0),
	"Costo" NUMERIC(12,2) NOT NULL DEFAULT 0,
  "CantidadRecibida" INT NOT NULL DEFAULT 0 CHECK ("CantidadRecibida" >= 0)
);

ALTER TABLE "OrdenesCompra" ADD COLUMN IF NOT EXISTS "CreadoPor" INT REFERENCES "Usuarios"("IdUsuario") ON DELETE SET NULL;
ALTER TABLE "OrdenesCompra" ADD COLUMN IF NOT EXISTS "ActualizadoEn" TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE "OrdenesCompraDetalle" ADD COLUMN IF NOT EXISTS "CantidadRecibida" INT NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS "Ubicaciones" (
  "IdUbicacion" SERIAL PRIMARY KEY,
  "IdUsuario" INT NOT NULL REFERENCES "Usuarios"("IdUsuario") ON DELETE CASCADE,
  "Zona" VARCHAR(80) NOT NULL,
  "Pasillo" VARCHAR(80) NOT NULL,
  "Estante" VARCHAR(80) NOT NULL,
  "Nivel" VARCHAR(80) NOT NULL,
  "Codigo" VARCHAR(180) NOT NULL,
  "Activa" BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE ("IdUsuario", "Codigo")
);

ALTER TABLE "Productos" ADD COLUMN IF NOT EXISTS "IdUbicacion" INT REFERENCES "Ubicaciones"("IdUbicacion") ON DELETE SET NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_productos_ubicacion') THEN
	ALTER TABLE "Productos" ADD CONSTRAINT fk_productos_ubicacion FOREIGN KEY ("IdUbicacion") REFERENCES "Ubicaciones"("IdUbicacion") ON DELETE SET NULL;
  END IF;
END $$;
ALTER TABLE "Inventario" ADD COLUMN IF NOT EXISTS "CostoUnitario" NUMERIC(12,2) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS "PedidosCliente" (
  "IdPedido" SERIAL PRIMARY KEY,
  "IdUsuario" INT NOT NULL REFERENCES "Usuarios"("IdUsuario") ON DELETE CASCADE,
  "IdCliente" INT REFERENCES "Clientes"("IdCliente") ON DELETE SET NULL,
  "Estado" VARCHAR(30) NOT NULL DEFAULT 'Pendiente',
  "FechaPedido" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "FechaEntrega" TIMESTAMPTZ,
  "Total" NUMERIC(12,2) NOT NULL DEFAULT 0,
  "Notas" TEXT,
  "CreadoPor" INT REFERENCES "Usuarios"("IdUsuario") ON DELETE SET NULL,
  CHECK ("Estado" IN ('Pendiente', 'Preparando', 'Completado', 'Cancelado'))
);

CREATE TABLE IF NOT EXISTS "PedidosClienteDetalle" (
  "IdDetalle" SERIAL PRIMARY KEY,
  "IdPedido" INT NOT NULL REFERENCES "PedidosCliente"("IdPedido") ON DELETE CASCADE,
  "IdProducto" INT NOT NULL REFERENCES "Productos"("IdProducto") ON DELETE RESTRICT,
  "Cantidad" INT NOT NULL CHECK ("Cantidad" > 0),
  "PrecioUnitario" NUMERIC(12,2) NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS "Lotes" (
  "IdLote" BIGSERIAL PRIMARY KEY,
  "IdUsuario" INT NOT NULL REFERENCES "Usuarios"("IdUsuario") ON DELETE CASCADE,
  "IdProducto" INT NOT NULL REFERENCES "Productos"("IdProducto") ON DELETE CASCADE,
  "Codigo" VARCHAR(120) NOT NULL,
  "Cantidad" INT NOT NULL CHECK ("Cantidad" >= 0),
  "CostoUnitario" NUMERIC(12,2) NOT NULL DEFAULT 0,
  "FechaEntrada" DATE NOT NULL DEFAULT CURRENT_DATE,
  "FechaCaducidad" DATE,
  UNIQUE ("IdUsuario", "IdProducto", "Codigo")
);

ALTER TABLE "Movimientos" ADD COLUMN IF NOT EXISTS "ActorId" INT REFERENCES "Usuarios"("IdUsuario") ON DELETE SET NULL;
ALTER TABLE "Movimientos" ADD COLUMN IF NOT EXISTS "IdLote" BIGINT REFERENCES "Lotes"("IdLote") ON DELETE SET NULL;
ALTER TABLE "Movimientos" ADD COLUMN IF NOT EXISTS "Referencia" VARCHAR(120);
ALTER TABLE "Movimientos" ADD COLUMN IF NOT EXISTS "Direccion" VARCHAR(10);
ALTER TABLE "Movimientos" ADD COLUMN IF NOT EXISTS "IdPedido" INT REFERENCES "PedidosCliente"("IdPedido") ON DELETE SET NULL;
ALTER TABLE "Movimientos" ADD COLUMN IF NOT EXISTS "IdOrden" INT REFERENCES "OrdenesCompra"("IdOrden") ON DELETE SET NULL;

ALTER TABLE "Inventario" ADD COLUMN IF NOT EXISTS "IdProducto" INT REFERENCES "Productos"("IdProducto") ON DELETE SET NULL;
ALTER TABLE "Movimientos" ADD COLUMN IF NOT EXISTS "IdProducto" INT REFERENCES "Productos"("IdProducto") ON DELETE SET NULL;
ALTER TABLE "Movimientos" ADD COLUMN IF NOT EXISTS "IdProveedor" INT REFERENCES "Proveedores"("IdProveedor") ON DELETE SET NULL;
ALTER TABLE "Movimientos" ADD COLUMN IF NOT EXISTS "IdCliente" INT REFERENCES "Clientes"("IdCliente") ON DELETE SET NULL;
ALTER TABLE "Movimientos" ADD COLUMN IF NOT EXISTS "Motivo" VARCHAR(80);
ALTER TABLE "Movimientos" ADD COLUMN IF NOT EXISTS "PrecioUnitario" NUMERIC(12,2) DEFAULT 0;

CREATE TABLE IF NOT EXISTS "Auditoria" (
  "IdAuditoria" BIGSERIAL PRIMARY KEY,
  "IdUsuario" INT REFERENCES "Usuarios"("IdUsuario") ON DELETE SET NULL,
	"ActorId" INT REFERENCES "Usuarios"("IdUsuario") ON DELETE SET NULL,
  "ActorCorreo" VARCHAR(255),
  "DireccionIP" VARCHAR(80),
  "Accion" VARCHAR(80) NOT NULL,
  "Entidad" VARCHAR(80) NOT NULL,
  "IdEntidad" VARCHAR(100),
  "Detalles" JSONB,
  "Fecha" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE "Auditoria" ADD COLUMN IF NOT EXISTS "ActorId" INT REFERENCES "Usuarios"("IdUsuario") ON DELETE SET NULL;
ALTER TABLE "Auditoria" ADD COLUMN IF NOT EXISTS "ActorCorreo" VARCHAR(255);
ALTER TABLE "Auditoria" ADD COLUMN IF NOT EXISTS "DireccionIP" VARCHAR(80);

CREATE TABLE IF NOT EXISTS "ConfiguracionInteligencia" (
  "IdUsuario" INT PRIMARY KEY REFERENCES "Usuarios"("IdUsuario") ON DELETE CASCADE,
  "DiasVentana" INT NOT NULL DEFAULT 90 CHECK ("DiasVentana" BETWEEN 30 AND 730),
  "DiasObsoleto" INT NOT NULL DEFAULT 180 CHECK ("DiasObsoleto" BETWEEN 30 AND 3650),
  "SalidasAlta" INT NOT NULL DEFAULT 20 CHECK ("SalidasAlta" > 0),
  "SalidasMedia" INT NOT NULL DEFAULT 5 CHECK ("SalidasMedia" >= 0),
  "ActualizadoEn" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS "Partes" (
  "NumeroParte" VARCHAR(100) PRIMARY KEY,
  "Descripcion" TEXT
);

CREATE INDEX IF NOT EXISTS idx_inventario_usuario ON "Inventario"("IdUsuario");
CREATE INDEX IF NOT EXISTS idx_movimientos_usuario ON "Movimientos"("IdUsuario");
CREATE INDEX IF NOT EXISTS idx_celdas_usuario ON "Celdas"("IdUsuario");
CREATE INDEX IF NOT EXISTS idx_productos_usuario ON "Productos"("IdUsuario");
CREATE INDEX IF NOT EXISTS idx_productos_stock ON "Productos"("IdUsuario", "Stock", "StockMinimo");
CREATE INDEX IF NOT EXISTS idx_productos_busqueda ON "Productos" USING GIN (to_tsvector('spanish', COALESCE("Nombre", '') || ' ' || COALESCE("Codigo", '') || ' ' || COALESCE("Categoria", '')));
CREATE INDEX IF NOT EXISTS idx_proveedores_usuario ON "Proveedores"("IdUsuario");
CREATE INDEX IF NOT EXISTS idx_clientes_usuario ON "Clientes"("IdUsuario");
CREATE INDEX IF NOT EXISTS idx_ordenes_usuario ON "OrdenesCompra"("IdUsuario", "Estado");
CREATE INDEX IF NOT EXISTS idx_auditoria_usuario ON "Auditoria"("IdUsuario", "Fecha");
CREATE INDEX IF NOT EXISTS idx_usuarios_propietario ON "Usuarios"("IdPropietario");
CREATE INDEX IF NOT EXISTS idx_movimientos_producto_fecha ON "Movimientos"("IdUsuario", "IdProducto", "FechaMovimiento" DESC);
CREATE INDEX IF NOT EXISTS idx_movimientos_tipo_fecha ON "Movimientos"("IdUsuario", "TipoMovimiento", "FechaMovimiento" DESC);
CREATE INDEX IF NOT EXISTS idx_ordenes_estado_fecha ON "OrdenesCompra"("IdUsuario", "Estado", "FechaPedido");
CREATE INDEX IF NOT EXISTS idx_pedidos_cliente_fecha ON "PedidosCliente"("IdUsuario", "IdCliente", "FechaPedido" DESC);
CREATE INDEX IF NOT EXISTS idx_ubicaciones_busqueda ON "Ubicaciones"("IdUsuario", "Zona", "Pasillo", "Estante", "Nivel");
CREATE INDEX IF NOT EXISTS idx_lotes_producto ON "Lotes"("IdUsuario", "IdProducto", "FechaCaducidad");

