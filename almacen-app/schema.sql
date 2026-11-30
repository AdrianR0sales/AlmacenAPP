-- Ejecutar en el SQL Editor de Neon (una sola vez)

CREATE TABLE IF NOT EXISTS "Usuarios" (
  "IdUsuario" SERIAL PRIMARY KEY,
  "Empresa" VARCHAR(255) NOT NULL,
  "Correo" VARCHAR(255) NOT NULL UNIQUE,
  "PasswordHash" VARCHAR(255) NOT NULL
);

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

CREATE TABLE IF NOT EXISTS "Partes" (
  "NumeroParte" VARCHAR(100) PRIMARY KEY,
  "Descripcion" TEXT
);

-- Índices útiles
CREATE INDEX IF NOT EXISTS idx_inventario_usuario ON "Inventario"("IdUsuario");
CREATE INDEX IF NOT EXISTS idx_movimientos_usuario ON "Movimientos"("IdUsuario");
CREATE INDEX IF NOT EXISTS idx_celdas_usuario ON "Celdas"("IdUsuario");

-- La tabla "session" la crea automáticamente connect-pg-simple al arrancar
