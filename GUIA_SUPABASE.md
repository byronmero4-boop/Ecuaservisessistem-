# Guía para migrar Ecuaservises Sistem a Supabase + hosting externo

> **Importante:** Supabase aloja la **base de datos PostgreSQL** (con SQL Editor completo), no el servidor Express/React. Para tener todo funcionando en línea debes:
> 1. Crear la base de datos en **Supabase**.
> 2. Exportar este proyecto a **GitHub**.
> 3. Desplegar el servidor Node.js (`server.ts`) en **Render**, **Railway** o **Fly.io** conectado a tu repo de GitHub y a Supabase.

---

## Paso 1: Crear las 21 tablas en Supabase
1. Crea un proyecto nuevo en [https://supabase.com](https://supabase.com) y guarda la contraseña de la base de datos.
2. En el menú izquierdo abre **SQL Editor → New query**.
3. Abre el archivo **`drizzle/supabase_full_schema.sql`** de este proyecto, copia todo su contenido, pégalo en el editor y pulsa **Run**.
4. Verifica en **Table Editor** que aparezcan las 21 tablas, incluyendo:
   - `platform_config`
   - `platform_support_tickets`
   - `bodegas`
   - `users`, `ruc_accounts`, `comprobantes`, `recibidos`, `p12_vault`, etc.

---

## Paso 2: Obtener los datos de conexión de Supabase
En Supabase ve a **Project Settings → Database → Connection string (Transaction/Session Pooler o Direct)** y anota:
- `SQL_HOST` (ej. `aws-0-us-east-1.pooler.supabase.com` o `db.<ref>.supabase.co`)
- `SQL_PORT` (`5432` para Session Pooler / Direct, o `6543` para Transaction Pooler)
- `SQL_DB_NAME` (`postgres`)
- `SQL_USER` (ej. `postgres.<ref>` en pooler o `postgres` en directo)
- `SQL_PASSWORD` (tu contraseña de Supabase)
- `SQL_SSL` (`true` — **obligatorio** en Supabase)

*(Nota: no uses `DATABASE_URL`; el servidor lee las variables `SQL_*` individuales.)*

---

## Paso 3: Subir el código a GitHub y desplegar el servidor
1. Usa el botón de **GitHub** en AI Studio para sincronizar este proyecto en un repositorio tuyo.
2. Crea un **Web Service** en **Render** o **Railway** conectado a ese repositorio:
   - **Build Command:** `npm install && npm run build`
   - **Start Command:** `NODE_ENV=production npm start`
   - **Variables de entorno:**
     - `SQL_HOST`, `SQL_PORT`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD`, `SQL_SSL=true`
     - `APP_URL` (la URL pública de tu servicio)
     - `P12_ENCRYPTION_KEY` (una clave secreta larga y segura — **guarda copia**, sirve para cifrar las firmas `.p12`)
     - `P12_KEY_VERSION=v1`
     - *(Opcional)* `PLATFORM_ADMIN_EMAIL`, `PLATFORM_ADMIN_PASSCODE`, `RESEND_API_KEY`, `MAIL_FROM`

---

## Nota sobre tus datos actuales (6 usuarios, 4 RUCs, 82 comprobantes)
- El archivo `drizzle/supabase_full_schema.sql` crea la **estructura completa vacía** (las 21 tablas).
- Las firmas `.p12` cifradas dependen de la clave `P12_ENCRYPTION_KEY` del servidor original; si migras datos a un servidor nuevo, cada contribuyente deberá volver a cargar su archivo `.p12` (o mantener la misma clave).
