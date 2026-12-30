import assert from 'node:assert/strict';
import 'dotenv/config';
import { pool, db } from '../src/db/index.ts';
import {
  parametrosLaboralesEcuador,
  rucAccounts,
  rucMemberships,
  sessions,
  suscripcionesRuc,
  users,
} from '../src/db/schema.ts';
import type { IssuerConfig } from '../src/types/sri.ts';
import { eq, sql } from 'drizzle-orm';
import { generateSessionToken } from '../src/lib/authCrypto.ts';
import { listAuditLogs, listGlobalAuditLogs } from '../src/db/erpRepository.ts';
import { getLaborParamsForYear, upsertParametroLaboral } from '../src/db/nominaRepository.ts';

const BASE_URL = 'http://127.0.0.1:3000';

type CreatedTenant = {
  planId: 'FACTURACION' | 'NEGOCIO' | 'CORPORATIVO' | 'CONTADOR';
  rucAccountId: number;
  userId: number;
  token: string;
};

async function getBaselineCounts() {
  const res = await pool.query(`
    SELECT
      (SELECT COUNT(*)::int FROM users) AS users,
      (SELECT COUNT(*)::int FROM ruc_accounts) AS ruc_accounts,
      (SELECT COUNT(*)::int FROM clients) AS clients,
      (SELECT COUNT(*)::int FROM products) AS products,
      (SELECT COUNT(*)::int FROM comprobantes) AS comprobantes,
      (SELECT COUNT(*)::int FROM recibidos) AS recibidos,
      (SELECT COUNT(*)::int FROM comprobante_retenciones) AS retenciones
  `);
  return res.rows[0];
}

async function createTempTenant(
  planId: 'FACTURACION' | 'NEGOCIO' | 'CORPORATIVO' | 'CONTADOR',
  ruc: string,
  suffix: string
): Promise<CreatedTenant> {
  const isAccountant = planId === 'CONTADOR';
  const uid = isAccountant ? `acct:qa_${suffix}@local.test` : `ruc:${ruc}`;
  const email = `qa_${suffix}@local.test`;

  const [u] = await db
    .insert(users)
    .values({
      uid,
      email,
      displayName: `QA ${planId}`,
      passwordHash: 'qa-not-used-for-login',
    })
    .returning({ id: users.id });

  const [acc] = await db
    .insert(rucAccounts)
    .values({
      userId: u.id,
      ruc,
      razonSocial: `QA EMPRESA ${planId} S.A.`,
      nombreComercial: `QA ${planId}`,
      email,
      isDemo: false,
      issuerConfig: {
        ruc,
        razonSocial: `QA EMPRESA ${planId} S.A.`,
        nombreComercial: `QA ${planId}`,
        direccionMatriz: 'Quito',
        ambiente: '1',
        obligadoContabilidad: 'NO',
        regimen: 'GENERAL',
        emailNotificacion: email,
        establecimiento: '001',
        puntoEmision: '001',
        direccionEstablecimiento: 'Quito',
        planConfig: {
          planId,
          cicloFacturacion: 'MENSUAL',
          estadoSuscripcion: 'ACTIVO',
          addonInventarios: false,
          addonContabilidad: planId === 'CORPORATIVO' || planId === 'CONTADOR',
          maxRucsPermitidos: planId === 'CONTADOR' ? 5 : 1,
        },
      } as unknown as IssuerConfig,
    })
    .returning({ id: rucAccounts.id });

  await db.insert(rucMemberships).values({
    rucAccountId: acc.id,
    userId: u.id,
    role: 'OWNER',
    estado: 'ACTIVO',
  });

  await db.insert(suscripcionesRuc).values({
    rucAccountId: acc.id,
    planId,
    estado: 'ACTIVO',
    ciclo: 'MENSUAL',
    maxRucs: planId === 'CONTADOR' ? 5 : 1,
    cuotaTicketsMes: planId === 'CONTADOR' ? 10 : 5,
    tarifaMensual: '0.00',
    fechaInicio: '2026-12-01',
    fechaVencimiento: '2027-01-31',
    updatedBy: 'qa-script',
  });

  const { token, tokenHash } = generateSessionToken();
  await db.insert(sessions).values({
    tokenHash,
    rucAccountId: acc.id,
    userId: u.id,
    expiresAt: new Date(Date.now() + 10 * 60 * 1000),
  });

  return { planId, rucAccountId: acc.id, userId: u.id, token };
}

async function apiGet(path: string, token?: string) {
  const res = await fetch(`${BASE_URL}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  let body: Record<string, unknown> = {};
  try {
    body = (await res.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }
  return { status: res.status, body };
}

async function run() {
  const results: string[] = [];
  const created: CreatedTenant[] = [];
  const stamp = String(Date.now()).slice(-6);
  const before = await getBaselineCounts();
  console.log('Baseline real DB counts:', JSON.stringify(before));

  try {
    const tFact = await createTempTenant('FACTURACION', `179001${stamp}1`, `fact_${stamp}`);
    created.push(tFact);
    const tNeg = await createTempTenant('NEGOCIO', `179002${stamp}2`, `neg_${stamp}`);
    created.push(tNeg);
    const tCorp = await createTempTenant('CORPORATIVO', `179003${stamp}3`, `corp_${stamp}`);
    created.push(tCorp);
    const tCont = await createTempTenant('CONTADOR', `179004${stamp}4`, `cont_${stamp}`);
    created.push(tCont);

    // 1. Negative tests: FACTURACION & NEGOCIO blocked from Nómina and Portal de Cuentas
    const fNom = await apiGet('/api/erp/nomina/empleados', tFact.token);
    assert.equal(fNom.status, 403, `FACTURACION nomina expected 403, got ${fNom.status}`);
    assert.equal(fNom.body.code, 'PLAN_MODULE_REQUIRED');
    assert.equal(fNom.body.module, 'nomina');

    const fPar = await apiGet('/api/erp/nomina/parametros?anio=2026', tFact.token);
    assert.equal(fPar.status, 403, `FACTURACION nomina/parametros expected 403, got ${fPar.status}`);

    const fPort = await apiGet('/api/portfolio/companies', tFact.token);
    assert.equal(fPort.status, 403, `FACTURACION portfolio expected 403, got ${fPort.status}`);
    assert.equal(fPort.body.code, 'PLAN_MODULE_REQUIRED');
    assert.equal(fPort.body.module, 'portalMultiempresa');

    const nNom = await apiGet('/api/erp/nomina/empleados', tNeg.token);
    assert.equal(nNom.status, 403, `NEGOCIO nomina expected 403, got ${nNom.status}`);
    assert.equal(nNom.body.code, 'PLAN_MODULE_REQUIRED');
    assert.equal(nNom.body.module, 'nomina');

    const nPort = await apiGet('/api/portfolio/companies', tNeg.token);
    assert.equal(nPort.status, 403, `NEGOCIO portfolio expected 403, got ${nPort.status}`);
    assert.equal(nPort.body.code, 'PLAN_MODULE_REQUIRED');
    assert.equal(nPort.body.module, 'portalMultiempresa');

    results.push(
      `PASS | 1. Guards negativos HTTP 403 (FACTURACION y NEGOCIO) | FACT nom=${fNom.status}, param=${fPar.status}, port=${fPort.status}; NEG nom=${nNom.status}, port=${nPort.status} (code=PLAN_MODULE_REQUIRED)`
    );

    // 2. Positive tests: CORPORATIVO accesses Nómina (not Portal), CONTADOR accesses both
    const cNom = await apiGet('/api/erp/nomina/empleados', tCorp.token);
    assert.equal(cNom.status, 200, `CORPORATIVO nomina expected 200, got ${cNom.status}`);

    const cPar = await apiGet('/api/erp/nomina/parametros?anio=2026', tCorp.token);
    assert.equal(cPar.status, 200, `CORPORATIVO nomina/parametros expected 200, got ${cPar.status}`);
    const cParObj = cPar.body as { item?: { sbu?: number } };
    const sbu2026 = cParObj.item?.sbu;
    assert.equal(sbu2026, 470, `Expected SBU 2026 = 470, got ${sbu2026}`);

    const cPort = await apiGet('/api/portfolio/companies', tCorp.token);
    assert.equal(cPort.status, 403, `CORPORATIVO portfolio expected 403, got ${cPort.status}`);
    assert.equal(cPort.body.module, 'portalMultiempresa');

    const aNom = await apiGet('/api/erp/nomina/empleados', tCont.token);
    assert.equal(aNom.status, 200, `CONTADOR nomina expected 200, got ${aNom.status}`);

    const aPort = await apiGet('/api/portfolio/companies', tCont.token);
    assert.equal(aPort.status, 200, `CONTADOR portfolio expected 200, got ${aPort.status}`);

    results.push(
      `PASS | 2. Guards positivos HTTP 200 (CORPORATIVO y CONTADOR) | CORP nom=${cNom.status}, sbu2026=$${sbu2026}, port=${cPort.status}; CONT nom=${aNom.status}, port=${aPort.status}`
    );

    // 3. Unauthenticated Platform Admin endpoints blocked
    const admPar = await apiGet('/api/platform-admin/parametros-laborales');
    const admAud = await apiGet('/api/platform-admin/audit-logs');
    assert.equal(admPar.status, 401, `Expected 401 on platform-admin/parametros-laborales, got ${admPar.status}`);
    assert.equal(admAud.status, 401, `Expected 401 on platform-admin/audit-logs, got ${admAud.status}`);
    results.push(
      `PASS | 3. Endpoints platform-admin protegidos sin sesión | parametros-laborales=${admPar.status}, audit-logs=${admAud.status}`
    );

    // 4. Tenant audit isolation (excludes ruc_account_id IS NULL) + Global audit filter
    const tenant1Logs = await listAuditLogs(1);
    const tenant23Logs = await listAuditLogs(23);
    assert.equal(
      tenant1Logs.filter((r) => (r as unknown as { rucAccountId?: number | null }).rucAccountId === null).length,
      0,
      'Tenant 1 leaked NULL audit rows'
    );
    assert.equal(
      tenant23Logs.filter((r) => (r as unknown as { rucAccountId?: number | null }).rucAccountId === null).length,
      0,
      'Tenant 23 leaked NULL audit rows'
    );

    const sqlCountsRes = await pool.query<{ total: number; operativos: number; huerfanos: number }>(`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE ruc_account_id IS NOT NULL)::int AS operativos,
        COUNT(*) FILTER (WHERE ruc_account_id IS NULL)::int AS huerfanos
      FROM audit_log
    `);
    const sqlCounts = sqlCountsRes.rows[0];
    const gAll = await listGlobalAuditLogs({ filter: 'ALL', limit: 300 });
    const gOp = await listGlobalAuditLogs({ filter: 'OPERATIVOS', limit: 300 });
    const gOrph = await listGlobalAuditLogs({ filter: 'HUERFANOS', limit: 300 });

    assert.equal(gAll.counts.total, sqlCounts.total);
    assert.equal(gAll.counts.operativos, sqlCounts.operativos);
    assert.equal(gAll.counts.huerfanos, sqlCounts.huerfanos);
    assert.ok(gOp.items.every((i) => i.rucAccountId !== null && !i.esHuerfanoSistema));
    assert.ok(gOrph.items.every((i) => i.rucAccountId === null && i.esHuerfanoSistema));
    results.push(
      `PASS | 4. Aislamiento audit_log por tenant y filtro global | tenant1=${tenant1Logs.length}, tenant23=${tenant23Logs.length} (0 NULL); global total=${gAll.counts.total}, operativos=${gAll.counts.operativos}, huerfanos=${gAll.counts.huerfanos}`
    );

    // 5. SBU/IESS validation, persistence and immutable audit_log trail (using synthetic year 2027)
    let negErr = '';
    try {
      await upsertParametroLaboral({
        anio: 2027,
        sbu: -10,
        pctIessPersonal: 9.45,
        pctIessPatronal: 12.15,
        pctFondoReserva: 8.333,
      });
    } catch (e) {
      negErr = e instanceof Error ? e.message : String(e);
    }
    assert.equal(negErr, 'PARAMETROS_LABORALES_INVALIDOS');

    let pctErr = '';
    try {
      await upsertParametroLaboral({
        anio: 2027,
        sbu: 485,
        pctIessPersonal: 150,
        pctIessPatronal: 12.15,
        pctFondoReserva: 8.333,
      });
    } catch (e) {
      pctErr = e instanceof Error ? e.message : String(e);
    }
    assert.equal(pctErr, 'PARAMETROS_LABORALES_INVALIDOS');

    const saved2027 = await upsertParametroLaboral(
      {
        anio: 2027,
        sbu: 485,
        pctIessPersonal: 9.45,
        pctIessPatronal: 12.15,
        pctFondoReserva: 8.333,
        vigenteDesde: '2027-01-01',
        fuenteOficial: 'Prueba QA automatizada',
      },
      { adminEmail: 'qa-verifier@local', ipAddress: '127.0.0.1', userAgent: 'verify-script' }
    );
    assert.equal(saved2027.sbu, 485);
    const loaded2027 = await getLaborParamsForYear(2027);
    assert.equal(loaded2027.sbu, 485);
    assert.equal(loaded2027.source, 'parametros_laborales_ecuador');

    const auditCheck = await pool.query<{ id: number; tabla: string; accion: string; registro_id: string; actualizado_por: string }>(
      `
        SELECT id, tabla, accion, registro_id, despues_json->>'actualizadoPor' AS actualizado_por
        FROM audit_log
        WHERE tabla = 'parametros_laborales_ecuador' AND registro_id = '2027'
        ORDER BY id DESC
        LIMIT 1
      `
    );
    assert.equal(auditCheck.rowCount, 1, 'Expected audit_log row for parametros_laborales_ecuador 2027');
    assert.equal(auditCheck.rows[0].actualizado_por, 'qa-verifier@local');

    results.push(
      `PASS | 5. SBU validación + persistencia + audit_log inmutable | SBU<0 rechazado, IESS>100% rechazado; 2027=$485 persistido y auditado (audit_log #${auditCheck.rows[0].id})`
    );
  } finally {
    // Cleanup synthetic year 2027 (leaving audit_log untouched per trg_audit_immutable)
    await db.delete(parametrosLaboralesEcuador).where(eq(parametrosLaboralesEcuador.anio, 2027));
    await db.execute(sql`
      UPDATE platform_config
      SET value = COALESCE(value, '{}'::jsonb) - '2027'
      WHERE key = 'ecuador_labor_params'
    `);
    for (const t of created) {
      await db.delete(sessions).where(eq(sessions.rucAccountId, t.rucAccountId));
      await db.delete(suscripcionesRuc).where(eq(suscripcionesRuc.rucAccountId, t.rucAccountId));
      await db.delete(rucMemberships).where(eq(rucMemberships.rucAccountId, t.rucAccountId));
      await db.delete(rucAccounts).where(eq(rucAccounts.id, t.rucAccountId));
      await db.delete(users).where(eq(users.id, t.userId));
    }
  }

  const after = await getBaselineCounts();
  assert.deepEqual(after, before, `Baseline counts changed! before=${JSON.stringify(before)} after=${JSON.stringify(after)}`);
  console.log(results.join('\n'));
  console.log('Post-cleanup real DB counts:', JSON.stringify(after));
  console.log(`SUMMARY: ${results.length}/${results.length} PASSED, 0 FAILED`);
  await pool.end();
}

run().catch(async (err) => {
  console.error('VERIFICATION FAILED:', err);
  await pool.end();
  process.exit(1);
});
