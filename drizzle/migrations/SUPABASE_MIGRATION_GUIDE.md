# Guía de Migración a Supabase (Plan Gratuito)

Tu sistema **ya está listo para conectarse a Supabase PostgreSQL** (`src/db/index.ts` y `src/db/drizzle.config.ts` ya soportan `SQL_SSL=true`). Sigue estos pasos en orden:

---

## Paso 1 — Crear el proyecto gratuito en Supabase
1. Entra a https://supabase.com/dashboard y crea un **New project** (plan **Free**).
2. Elige una región cercana (ej. `us-east-1` / Virginia).
3. Guarda bien la contraseña de la base de datos que configures.

---

## Paso 2 — Crear las 41 tablas, índices, 7 triggers y seeds en 1 solo paso
1. En tu proyecto de Supabase, abre **SQL Editor → New query**.
2. Copia **todo** el contenido del archivo **`drizzle/supabase_full_schema.sql`** de este proyecto.
3. Pégalo en el editor y pulsa **Run**.
4. Verifica al final ejecutando:
   ```sql
   SELECT COUNT(*)::int AS tablas
   FROM information_schema.tables
   WHERE table_schema = 'public';

   SELECT COUNT(*)::int AS triggers
   FROM information_schema.triggers
   WHERE trigger_schema = 'public';

   SELECT id, nombre, modulos_default_json->>'nomina' AS nomina, modulos_default_json->>'cartera' AS cartera
   FROM planes
   ORDER BY precio_mensual;
   ```
   Debe devolver **`41` tablas**, **`7` triggers** y los **`4` planes** (`FACTURACION`, `NEGOCIO`, `CORPORATIVO`, `CONTADOR`).

---

## Paso 3 — Obtener credenciales (¡Usa Session pooler, puerto 5432!)
En Supabase pulsa el botón **Connect** (arriba) y selecciona **Session pooler** (NO Transaction pooler `6543`, porque los triggers diferidos de partida doble `DEFERRABLE INITIALLY DEFERRED` requieren sesión fija):

Copia estos valores exactos:
- **Host:** `aws-0-xxxx.pooler.supabase.com`
- **Port:** `5432`
- **Database:** `postgres`
- **User:** `postgres.<project-ref>`
- **Password:** la contraseña que elegiste en el Paso 1

---

## Paso 4 — Configurar los Secrets en AI Studio (o en tu hosting externo)
Si publicas en AI Studio o en un hosting gratuito (Render, Railway, Koyeb, etc.), configura estas variables de entorno:

```env
SQL_HOST=aws-0-xxxx.pooler.supabase.com
SQL_PORT=5432
SQL_DB_NAME=postgres
SQL_USER=postgres.<project-ref>
SQL_PASSWORD=TU_PASSWORD_DE_SUPABASE
SQL_SSL=true
SQL_ADMIN_USER=postgres.<project-ref>
SQL_ADMIN_PASSWORD=TU_PASSWORD_DE_SUPABASE
```

Además define una clave segura para certificados `.p12`:
```env
P12_ENCRYPTION_KEY=<clave-larga-aleatoria-32+-caracteres>
```

*(Nota: Al desplegar en AI Studio, las variables `SQL_*` de Cloud SQL pueden sobrescribirse automáticamente si la instancia Cloud SQL sigue vinculada. Si AI Studio no te deja reemplazar `SQL_HOST` por el de Supabase, puedes desplegar el mismo repositorio conectado a GitHub en Render/Railway/Fly.io gratis usando esas mismas variables `SQL_*` + `SQL_SSL=true`).*

---

## Paso 5 — Datos existentes (opcional)
La base de datos de desarrollo actual tiene solo datos mínimos (`4` usuarios, `2` empresas, `4` facturas emitidas, `5` recibidos, `4` clientes, `11` productos).
- Si quieres **empezar limpio**: no necesitas importar nada; al crear tu usuario y RUC en la app ya queda todo funcionando en Supabase con **Cartera, Contabilidad, Nómina, Conciliación Bancaria y ATS**.
- Si quieres **respaldar/copiar tus datos actuales** desde Cloud SQL hacia Supabase usando terminal:
  ```bash
  pg_dump --data-only --no-owner --no-privileges \
    --exclude-table=planes \
    --exclude-table=parametros_laborales_ecuador \
    --exclude-table=platform_config \
    "$CLOUD_SQL_URL" > datos_respaldo.sql

  psql "$SUPABASE_SESSION_POOLER_URL" -f datos_respaldo.sql
  ```

---

## Seguridad (importante en Supabase)
- Nunca uses ni expongas `SUPABASE_SERVICE_ROLE_KEY` en el frontend.
- Tu backend Express ya filtra **toda consulta por `ruc_account_id`** de la sesión autenticada.
- Si además deseas bloquear el acceso por PostgREST/API pública de Supabase (anon key), revisa `drizzle/security_rls_reference.sql` y habilita RLS en el SQL Editor (el usuario dueño `postgres.<project-ref>` que usa tu backend sigue funcionando con normalidad).
