# Sistema de Almacén

Inventario, editor de distribución, historial protegido por contraseña y reporte PDF.

## Stack

- Node.js + Express
- PostgreSQL (Neon)
- Sesiones en Postgres (`connect-pg-simple`)
- Front estático en `/public`

## 1. Base de datos (Neon)

1. Entra a [console.neon.tech](https://console.neon.tech)
2. Crea un proyecto (o usa el que ya tengas)
3. Copia la **connection string** (URI) con `sslmode=require`
4. Abre el **SQL Editor** y pega el contenido de `schema.sql` → Run

## 2. Variables de entorno

| Variable | Dónde | Descripción |
|---|---|---|
| `DATABASE_URL` | Neon + Render | URI de PostgreSQL |
| `SESSION_SECRET` | Render | Cadena secreta larga |
| `NODE_ENV` | Render | `production` |
| `PORT` | Render (auto) | Puerto del servidor |

## 3. Subir a GitHub

```bash
git init
git add .
git commit -m "Sistema de almacén listo para Neon y Render"
git branch -M main
git remote add origin https://github.com/TU_USUARIO/TU_REPO.git
git push -u origin main
```

No subas el archivo `.env` (ya está en `.gitignore`).

## 4. Desplegar en Render

1. [dashboard.render.com](https://dashboard.render.com) → **New** → **Web Service**
2. Conecta el repositorio de GitHub
3. Configuración:
   - **Runtime:** Node
   - **Build Command:** `npm install`
   - **Start Command:** `node server.js`
4. **Environment** → Add:
   - `DATABASE_URL` = tu URI de Neon
   - `SESSION_SECRET` = una clave larga aleatoria
   - `NODE_ENV` = `production`
5. **Create Web Service** y espera el deploy

La URL será `https://tu-servicio.onrender.com`

## 5. Probar en local (opcional)

```bash
cp .env.example .env
# Edita .env con tu DATABASE_URL de Neon
npm install
npm start
```

Abre http://localhost:3000

## Funciones principales

- Registro / login por empresa + correo
- Inventario con plano de estantes
- Entradas y salidas con ticket imprimible
- **Historial y Editor** protegidos con contraseña de la cuenta
- Botón **Salir modo admin** → regresa al inventario
- **Reporte PDF** de existencias (menor a mayor stock) en Historial

## Módulos ampliados

La versión actual incluye además catálogo de productos con stock mínimo/máximo, proveedores,
clientes, movimientos transaccionales (entrada, salida, venta y devolución), alertas de stock,
dashboard ejecutivo, roles, auditoría y exportación CSV compatible con Excel.

Después de actualizar el código, vuelve a ejecutar `schema.sql` en el SQL Editor de Neon para
crear las tablas nuevas y aplicar las columnas compatibles sobre una instalación existente.
El dashboard está disponible en `/dashboard.html`.
