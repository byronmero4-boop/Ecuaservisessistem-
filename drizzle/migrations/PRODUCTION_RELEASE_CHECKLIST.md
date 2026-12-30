# Checklist y Script de Release — `cloud_sql_production_database`

Ejecuta estos pasos **en orden estricto** sobre producción.

---

## Paso 1 — Backup lógico / snapshot previo (obligatorio)

Desde Cloud SQL / Console o `pg_dump` (no omitir):
```bash
# Opción A (recomendada): crear Snapshot bajo demanda en Google Cloud Console -> Cloud SQL -> Backups
# Opción B (backup lógico adicional):
pg_dump "$DATABASE_URL_PROD" \
  --format=custom \
  --no-owner --no-privileges \
  --file="backup_ecuaservises_prod_$(date +%Y%m%d_%H%M%S).dump"
```

---

## Paso 2 — Ejecutar migraciones en orden estricto

Ejecutar en Cloud SQL Studio (o `psql -v ON_ERROR_STOP=1 "$DATABASE_URL_PROD"`):

1. `drizzle/migrations/20261229_phase1_phase2_erp_up.sql`
   - Crea tablas Fase 1 + Fase 2 (incluye `platform_config`, `platform_support_tickets`, contabilidad, cartera, nómina, bancos, `planes`, `suscripciones_ruc`, triggers y auditoría).
2. `drizzle/migrations/20261229_phase1_phase2_erp_fix_up.sql`
   - Aplica remediación de `chk_asiento_balanceado`, triggers diferidos cabecera=detalle, bloqueo `OLD`+`NEW` de conciliación bancaria, `fn_block_audit_mutation()` compatible con `ON DELETE SET NULL`, `parametros_laborales_ecuador` (2024–2026) y apertura idempotente de `periodos_contables`.
3. `drizzle/migrations/20261229_planes_nomina_portal_sync.sql`
   - Sincroniza `planes.modulos_default_json` como única fuente de verdad (`nomina` en `CORPORATIVO`/`CONTADOR`; `portalMultiempresa` solo en `CONTADOR`) y asegura filas en `suscripciones_ruc`.

```bash
psql -v ON_ERROR_STOP=1 "$DATABASE_URL_PROD" -f drizzle/migrations/20261229_phase1_phase2_erp_up.sql
psql -v ON_ERROR_STOP=1 "$DATABASE_URL_PROD" -f drizzle/migrations/20261229_phase1_phase2_erp_fix_up.sql
psql -v ON_ERROR_STOP=1 "$DATABASE_URL_PROD" -f drizzle/migrations/20261229_planes_nomina_portal_sync.sql
```

---

## Paso 3 — Verificación SQL rápida post-migración

Ejecutar en Cloud SQL Studio y confirmar que no falte ningún objeto:

```sql
-- 1) Tablas críticas (deben existir todas)
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN (
    'platform_config',
    'platform_support_tickets',
    'plan_cuentas',
    'periodos_contables',
    'asientos_contables',
    'asientos_detalle',
    'cuentas_documentos',
    'pagos_aplicados',
    'empleados',
    'roles_pago',
    'parametros_laborales_ecuador',
    'cuentas_bancarias',
    'movimientos_bancarios',
    'conciliaciones_bancarias',
    'conciliacion_items',
    'planes',
    'suscripciones_ruc'
  )
ORDER BY table_name;

-- 2) Índices únicos críticos
SELECT indexname, tablename
FROM pg_indexes
WHERE schemaname = 'public'
  AND indexname IN ('uq_ret_idempotency', 'uq_ruc_membership_single_owner')
ORDER BY indexname;

-- 3) Triggers activos (los 7 triggers / 5 familias obligatorias)
SELECT event_object_table, trigger_name, action_timing,
       string_agg(event_manipulation, ',' ORDER BY event_manipulation) AS eventos
FROM information_schema.triggers
WHERE trigger_schema = 'public'
  AND trigger_name IN (
    'trg_asiento_doble_partida_hdr',
    'trg_asiento_doble_partida_det',
    'trg_periodo_abierto_asiento',
    'trg_conciliacion_cerrada_mov',
    'trg_conciliacion_cerrada_item',
    'trg_conciliacion_cerrada_asiento_det',
    'trg_audit_immutable'
  )
GROUP BY event_object_table, trigger_name, action_timing
ORDER BY event_object_table, trigger_name;

-- 4) Matriz de planes (única fuente de verdad)
SELECT id,
       modulos_default_json->>'nomina' AS nomina,
       modulos_default_json->>'cartera' AS cartera,
       modulos_default_json->>'portalMultiempresa' AS portal_multiempresa
FROM planes
ORDER BY precio_mensual;

-- 5) Parámetros laborales / SBU 2026 y tabla de soporte
SELECT anio, sbu, pct_iess_personal, pct_iess_patronal, vigente_desde
FROM parametros_laborales_ecuador
ORDER BY anio;

SELECT COUNT(*)::int AS total_tickets_soporte FROM platform_support_tickets;
```

Resultado esperado:
- 17 tablas críticas presentes.
- 2 índices únicos críticos (`uq_ret_idempotency`, `uq_ruc_membership_single_owner`).
- 7 triggers activos.
- `FACTURACION`: `nomina=false`, `cartera=false`, `portal_multiempresa=false`.
- `NEGOCIO`: `nomina=false`, `cartera=true`, `portal_multiempresa=false`.
- `CORPORATIVO`: `nomina=true`, `cartera=true`, `portal_multiempresa=false`.
- `CONTADOR`: `nomina=true`, `cartera=true`, `portal_multiempresa=true`.
- `platform_support_tickets` responde sin error `42P01`.

---

## Paso 4 — Despliegue y Smoke Test en producción

1. Publicar la última versión de la aplicación en AI Studio (`ecuaservisessistem27.ai.studio`).
2. **Soporte técnico (`platform_support_tickets`)**: abrir modal de Soporte en producción, crear un ticket de prueba, verificar que aparece en la bandeja del cliente y en `Platform Admin -> Servicio Técnico`.
3. **Empresas -> Nómina IESS / Portal de Cuentas**:
   - Con un RUC `NEGOCIO` o `FACTURACION`, confirmar estado bloqueado con botón de upgrade en UI y HTTP `403` en `GET /api/erp/nomina/empleados`.
   - Con un RUC `CORPORATIVO`, confirmar acceso normal a Nómina IESS.
   - Con cuenta `CONTADOR`, confirmar acceso a Portal de Cuentas y cambio de RUC.
4. **SBU 2026 y Auditoría Global**: en `Platform Admin -> Auditoría y SBU`, confirmar o ajustar el SBU 2026 oficial del MDT y verificar el filtro operativo vs. `ruc_account_id IS NULL`.

---

## Rollback de emergencia

Si algún paso SQL falla (cada migración está envuelta en `BEGIN; ... COMMIT;`), Postgres revierte automáticamente. Para revertir manualmente:
```bash
psql -v ON_ERROR_STOP=1 "$DATABASE_URL_PROD" -f drizzle/migrations/20261229_planes_nomina_portal_sync_down.sql
psql -v ON_ERROR_STOP=1 "$DATABASE_URL_PROD" -f drizzle/migrations/20261229_phase1_phase2_erp_fix_down.sql
```
*(No ejecutar `20261229_phase1_phase2_erp_down.sql` en producción con datos activos salvo restauración desde el snapshot del Paso 1).*
