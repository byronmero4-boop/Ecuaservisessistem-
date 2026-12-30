import 'dotenv/config';
import assert from 'node:assert/strict';
import { and, eq } from 'drizzle-orm';
import { db, pool } from '../src/db/index.ts';
import {
  comprobanteRetenciones,
  comprobantes,
  movimientosBancarios,
  recibidos,
  rucAccounts,
  sriJobs,
  users,
} from '../src/db/schema.ts';
import {
  createAsientoContable,
  ensurePlanCuentasSeeded,
  getAccountingReports,
  listAsientosContables,
  listPeriodosContables,
  postBorradorAsiento,
  provisionTenantAccountingDefaults,
  setPeriodoEstado,
} from '../src/db/accountingRepository.ts';
import { previewAndCommitXmlAccountingBatch } from '../src/db/xmlAccountingService.ts';
import { validateFiscalComplianceForPeriod } from '../src/db/fiscalComplianceService.ts';
import {
  applyPagoToDocumento,
  createManualCuentaDocumento,
  getCarteraAgingReport,
  listCuentasDocumentos,
} from '../src/db/carteraRepository.ts';
import {
  generateRolPago,
  getLaborParamsForYear,
  upsertEmpleado,
} from '../src/db/nominaRepository.ts';
import {
  closeConciliacionBancaria,
  createCuentaBancaria,
  importExtractoBancario,
  listMovimientosBancarios,
  parseOfxStatementText,
  runAutoConciliacionBancaria,
} from '../src/db/bankingRepository.ts';
import { claimPendingSriJobs, retrySriJobById } from '../src/db/erpRepository.ts';
import { getMonthlyTicketQuotaStatus } from '../src/db/saasPlansRepository.ts';

interface TestResult {
  name: string;
  ok: boolean;
  detail: string;
}

const results: TestResult[] = [];

async function runTest(name: string, fn: () => Promise<string>) {
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail });
    console.log(`PASS | ${name} | ${detail}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    results.push({ name, ok: false, detail: msg });
    console.error(`FAIL | ${name} | ${msg}`);
  }
}

async function main() {
  const baselineCounts = await pool.query(`
    SELECT
      (SELECT count(*)::int FROM users) AS users,
      (SELECT count(*)::int FROM ruc_accounts) AS ruc_accounts,
      (SELECT count(*)::int FROM clients) AS clients,
      (SELECT count(*)::int FROM products) AS products,
      (SELECT count(*)::int FROM comprobantes) AS comprobantes,
      (SELECT count(*)::int FROM recibidos) AS recibidos,
      (SELECT count(*)::int FROM comprobante_retenciones) AS retenciones
  `);
  console.log('Baseline real DB counts:', baselineCounts.rows[0]);

  const ts = Date.now().toString().slice(-6);
  const rucA = `9999${ts}001`;
  const rucB = `9998${ts}001`;
  const clave49A = `2912202601${rucA}1001001000000777${ts}121`.padEnd(49, '1').slice(0, 49);
  const clave49B = `2912202601${rucA}2001002000000888${ts}122`.padEnd(49, '2').slice(0, 49);
  const clave49Job = `2912202601${rucA}1001001000000999${ts}123`.padEnd(49, '3').slice(0, 49);

  let tenantA = 0;
  let tenantB = 0;
  let userA = 0;
  let userB = 0;

  try {
    // Seed synthetic isolated tenants A and B
    const [uA] = await db
      .insert(users)
      .values({
        uid: `qa-uid-a-${ts}`,
        email: `qa_a_${ts}@ecuaservises.test`,
        displayName: 'QA A',
        ruc: rucA,
        passwordHash: 'qa_hash',
      })
      .returning({ id: users.id });
    const [uB] = await db
      .insert(users)
      .values({
        uid: `qa-uid-b-${ts}`,
        email: `qa_b_${ts}@ecuaservises.test`,
        displayName: 'QA B',
        ruc: rucB,
        passwordHash: 'qa_hash',
      })
      .returning({ id: users.id });
    userA = uA.id;
    userB = uB.id;

    const [tA] = await db
      .insert(rucAccounts)
      .values({
        userId: userA,
        ruc: rucA,
        razonSocial: 'QA EMPRESA A',
        nombreComercial: 'QA EMPRESA A',
        email: `qa_a_${ts}@ecuaservises.test`,
        issuerConfig: { ruc: rucA, razonSocial: 'QA EMPRESA A' } as never,
      })
      .returning({ id: rucAccounts.id });
    const [tB] = await db
      .insert(rucAccounts)
      .values({
        userId: userB,
        ruc: rucB,
        razonSocial: 'QA EMPRESA B',
        nombreComercial: 'QA EMPRESA B',
        email: `qa_b_${ts}@ecuaservises.test`,
        issuerConfig: { ruc: rucB, razonSocial: 'QA EMPRESA B' } as never,
      })
      .returning({ id: rucAccounts.id });
    tenantA = tA.id;
    tenantB = tB.id;

    const prov = await provisionTenantAccountingDefaults(tenantA);
    await ensurePlanCuentasSeeded(tenantB);
    assert.ok(prov.cuentasInserted > 0 && prov.periodosOpened.length >= 2 && prov.rubrosInserted > 0);
    // Re-running must be strictly idempotent (0 new inserts)
    const prov2 = await provisionTenantAccountingDefaults(tenantA);
    assert.equal(prov2.cuentasInserted, 0);
    assert.equal(prov2.rubrosInserted, 0);
    const periodsA = await listPeriodosContables(tenantA);
    assert.ok(periodsA.length >= 2, 'Expected current and next month periodos_contables opened');
    console.log(
      `PASS | 1. Provisioning base Ecuador (idempotente) | cuentas=${prov.cuentasInserted}->${prov2.cuentasInserted}, rubros=${prov.rubrosInserted}->${prov2.rubrosInserted}, periodos=${prov.periodosOpened.join(',')}`
    );

    // --- TEST 2: Concurrency on sri_jobs (2 workers competing) ---
    await runTest('2. Concurrencia sri_jobs (2 workers, SKIP LOCKED)', async () => {
      const [job] = await db
        .insert(sriJobs)
        .values({
          rucAccountId: tenantA,
          entidadTipo: 'COMPROBANTE',
          entidadId: 999999,
          ambiente: '1',
          claveAcceso: clave49Job,
          accion: 'RECEPCION',
          estado: 'PENDING',
          intentos: 0,
          maxIntentos: 2,
          nextRetryAt: new Date(Date.now() - 10_000),
          idempotencyKey: `QA_JOB_${ts}`,
        })
        .returning({ id: sriJobs.id });

      const [w1, w2] = await Promise.all([
        claimPendingSriJobs(`qa-w1-${ts}`, 20),
        claimPendingSriJobs(`qa-w2-${ts}`, 20),
      ]);
      const claimedA = w1.filter((j) => j.id === job.id);
      const claimedB = w2.filter((j) => j.id === job.id);
      assert.equal(claimedA.length + claimedB.length, 1, 'Job was claimed twice or not at all!');

      // Also test dead-letter retry resets intentos=0
      await db
        .update(sriJobs)
        .set({
          estado: 'DEAD_LETTER',
          intentos: 2,
          lockedBy: null,
          lockedAt: null,
          deadLetterAt: new Date(),
          deadLetterReason: 'QA timeout',
        })
        .where(eq(sriJobs.id, job.id));
      const retried = await retrySriJobById(tenantA, job.id, userA);
      assert.ok(retried && retried.estado === 'PENDING' && retried.intentos === 0, 'Retry did not reset intentos=0');

      // Cross-tenant retry attempt MUST return null
      const crossRetry = await retrySriJobById(tenantB, job.id, userB);
      assert.equal(crossRetry, null, 'Cross-tenant retry succeeded!');

      return `1 worker ganó el job (w1=${claimedA.length}, w2=${claimedB.length}); DEAD_LETTER retry reseteó intentos=0; tenant B bloqueado`;
    });

    // --- TEST 3: Idempotency on comprobante_retenciones ---
    await runTest('3. Idempotencia en comprobante_retenciones', async () => {
      const [recParent] = await db
        .insert(recibidos)
        .values({
          rucAccountId: tenantA,
          externalId: `qa-rec-ret-${ts}`,
          claveAcceso: `2912202607${rucA}2001001000009999${ts}12`.padEnd(49, '7').slice(0, 49),
          tipo: '07',
          rucEmisor: '1790012345001',
          numeroComprobante: '001-001-000099999',
          fechaEmision: '10/12/2026',
          ambiente: '2',
          fechaEmisionDt: '2026-12-10',
          estadoSri: 'AUTORIZADA',
          subtotalIva: '0.00',
          subtotalNoIva: '0.00',
          montoIva: '0.00',
          total: '0.00',
          payload: { razonSocialEmisor: 'RETENEDOR QA' } as never,
        })
        .returning({ id: recibidos.id });

      const baseRow = {
        rucAccountId: tenantA,
        direccion: 'RECIBIDA' as const,
        comprobanteId: null,
        recibidoId: recParent.id,
        periodoFiscal: '12/2026',
        codDocSustento: '01',
        numDocSustento: '001-001-000099999',
        codigoImpuesto: '1',
        codigoRetencion: '312',
        baseImponible: '100.00',
        porcentajeRetener: '1.75',
        valorRetenido: '1.75',
      };
      await db.insert(comprobanteRetenciones).values(baseRow).onConflictDoNothing();
      await db.insert(comprobanteRetenciones).values(baseRow).onConflictDoNothing();
      const rows = await db
        .select()
        .from(comprobanteRetenciones)
        .where(
          and(
            eq(comprobanteRetenciones.rucAccountId, tenantA),
            eq(comprobanteRetenciones.recibidoId, recParent.id)
          )
        );
      assert.equal(rows.length, 1, `Expected 1 retención row, got ${rows.length}`);
      return `Re-inserción idéntica -> ${rows.length} fila (0 duplicados por uq_ret_idempotency)`;
    });

    // --- TEST 4: Accounting double-entry & hard period lock ---
    await runTest('4. Partida doble y bloqueo duro de período CERRADO (servicio + trigger BD)', async () => {
      // Unbalanced rejected by service
      await assert.rejects(
        () =>
          createAsientoContable(tenantA, {
            fecha: '2026-11-10',
            glosa: 'QA descuadrado',
            lineas: [
              { cuentaCodigo: '1.01.01.03', debe: 100, haber: 0 },
              { cuentaCodigo: '4.01.01.01', debe: 0, haber: 80 },
            ],
          }),
        /ASIENTO_DESBALANCEADO|ASIENTO_DESCUADRADO/
      );

      // Balanced succeeds
      const okEntry = await createAsientoContable(tenantA, {
        fecha: '2026-11-10',
        glosa: 'QA asiento cuadrado',
        idempotencyKey: `QA_BAL_${ts}`,
        lineas: [
          { cuentaCodigo: '1.01.01.03', debe: 100, haber: 0 },
          { cuentaCodigo: '4.01.01.01', debe: 0, haber: 100 },
        ],
      });
      assert.equal(okEntry.duplicated, false);

      // (a) BORRADOR -> CONTABILIZADO lifecycle (insert 0/0 draft then post atomically)
      const draftRes = await createAsientoContable(tenantA, {
        fecha: '2026-12-10',
        glosa: 'QA borrador->contabilizado',
        estado: 'BORRADOR',
        idempotencyKey: `QA_DRAFT_${ts}`,
        lineas: [
          { cuentaCodigo: '1.01.01.03', debe: 125, haber: 0 },
          { cuentaCodigo: '4.01.01.01', debe: 0, haber: 125 },
        ],
      });
      assert.equal(draftRes.asiento.estado, 'BORRADOR');
      const posted = await postBorradorAsiento(tenantA, draftRes.asiento.id, userA);
      assert.equal(posted.estado, 'CONTABILIZADO');
      assert.equal(posted.totalDebe, 125);
      assert.equal(posted.totalHaber, 125);

      // (b) Header-vs-detail divergence MUST fail deferred trigger even if header itself looks balanced
      await assert.rejects(
        () =>
          pool.query(
            `UPDATE asientos_contables SET total_debe = 999.00, total_haber = 999.00 WHERE id = $1`,
            [posted.id]
          ),
        /PARTIDA_DOBLE_CABECERA_DIVERGENTE/
      );

      // (c) Raw DB trigger test: modifying detail to unbalance MUST fail
      await assert.rejects(
        () =>
          pool.query(`UPDATE asientos_detalle SET debe = 150 WHERE asiento_id = $1 AND debe = 100`, [
            okEntry.asiento.id,
          ]),
        /PARTIDA_DOBLE_DESBALANCEADA|ASIENTO_DESCUADRADO/
      );

      // Close period 2026-11
      await setPeriodoEstado({
        rucAccountId: tenantA,
        periodoClave: '2026-11',
        estado: 'CERRADO',
        actorUserId: userA,
        motivo: 'Cierre QA',
      });

      // Inserting into closed period rejected
      await assert.rejects(
        () =>
          createAsientoContable(tenantA, {
            fecha: '2026-11-15',
            glosa: 'QA periodo cerrado',
            lineas: [
              { cuentaCodigo: '1.01.01.03', debe: 50, haber: 0 },
              { cuentaCodigo: '4.01.01.01', debe: 0, haber: 50 },
            ],
          }),
        /PERIODO_CERRADO/
      );

      // Re-run reports verify Balance General equation
      const rep = await getAccountingReports(tenantA, { desde: '2026-01-01', hasta: '2026-12-31' });
      assert.equal(rep.balanceGeneral.ecuacionCuadrada, true, 'Balance general equation not balanced');

      return `BORRADOR->CONTABILIZADO OK ($125); descuadre y divergencia cabecera!=detalle rechazados; período 2026-11 bloqueado; dif=${rep.balanceGeneral.diferencia}`;
    });

    // --- TEST 5: XML/ZIP -> Asientos idempotency ---
    await runTest('5. Motor XML -> Asientos idempotente', async () => {
      await db.insert(comprobantes).values({
        rucAccountId: tenantA,
        externalId: `qa-comp-${ts}`,
        tipoDocumento: '01',
        numeroCompleto: '001-001-000000777',
        fechaEmision: '10/12/2026',
        estado: 'AUTORIZADA',
        ambiente: '1',
        claveAcceso: clave49A,
        fechaEmisionDt: '2026-12-10',
        estadoSri: 'AUTORIZADA',
        subtotalIva: '100.00',
        subtotalNoIva: '0.00',
        montoIva: '15.00',
        total: '115.00',
        payload: { comprador: { identificacion: '0999999999001', razonSocial: 'CLIENTE QA' } } as never,
      });
      await db.insert(recibidos).values({
        rucAccountId: tenantA,
        externalId: `qa-rec-${ts}`,
        claveAcceso: clave49B,
        tipo: '01',
        rucEmisor: '1790012345001',
        numeroComprobante: '001-002-000000888',
        fechaEmision: '10/12/2026',
        ambiente: '2',
        fechaEmisionDt: '2026-12-10',
        estadoSri: 'AUTORIZADA',
        sustentoTributario: '01',
        subtotalIva: '50.00',
        subtotalNoIva: '0.00',
        montoIva: '7.50',
        total: '57.50',
        payload: { razonSocialEmisor: 'PROVEEDOR QA', sustentoTributario: '01' } as never,
      });

      const run1 = await previewAndCommitXmlAccountingBatch({
        rucAccountId: tenantA,
        tipo: 'ZIP_SRI',
        nombreArchivo: `qa_lote_${ts}.zip`,
        periodoClave: '2026-12',
        commit: true,
        actorUserId: userA,
      });
      const run2 = await previewAndCommitXmlAccountingBatch({
        rucAccountId: tenantA,
        tipo: 'ZIP_SRI',
        nombreArchivo: `qa_lote_${ts}.zip`,
        periodoClave: '2026-12',
        commit: true,
        actorUserId: userA,
      });

      assert.equal(run1.summary.procesados, 2, `Expected 2 processed on run1, got ${run1.summary.procesados}`);
      assert.equal(run2.summary.procesados, 0, 'Run2 created duplicate entries!');
      assert.equal(run2.summary.duplicados, 2, 'Run2 did not detect 2 duplicates!');

      // Also verify fiscal compliance validator
      const fiscal = await validateFiscalComplianceForPeriod(tenantA, '2026-12');
      assert.equal(fiscal.f104Resumen.ivaVentasNeto, 15, 'F104 IVA ventas mismatch');
      return `Run1=${run1.summary.procesados} asientos; Run2=${run2.summary.procesados} nuevos / ${run2.summary.duplicados} duplicados; F104 IVA=${fiscal.f104Resumen.ivaVentasNeto}`;
    });

    // --- TEST 6: Cartera (overpayment rejection + retención/NC cross + tenant isolation) ---
    await runTest('6. Cartera: sobrepago rechazado, cruce retención/NC y aislamiento tenant', async () => {
      const docRes = await createManualCuentaDocumento(tenantA, {
        tipoCartera: 'CXC',
        numeroDocumento: `001-001-QA${ts}`,
        terceroIdentificacion: '0999999999001',
        terceroNombre: 'CLIENTE QA CARTERA',
        fechaEmision: '2026-12-01',
        fechaVencimiento: '2026-12-31',
        montoOriginal: 100,
      });
      const docId = docRes.documento.id;

      // Overpayment without flag MUST reject
      await assert.rejects(
        () =>
          applyPagoToDocumento({
            rucAccountId: tenantA,
            cuentaDocId: docId,
            fechaPago: '2026-12-12',
            tipoPago: 'TRANSFERENCIA',
            montoAplicado: 120,
            referencia: 'OVERPAY-QA',
          }),
        /SOBREPAGO_RECHAZADO/
      );

      // Tenant B attempting to pay Tenant A's doc MUST reject
      await assert.rejects(
        () =>
          applyPagoToDocumento({
            rucAccountId: tenantB,
            cuentaDocId: docId,
            fechaPago: '2026-12-12',
            tipoPago: 'EFECTIVO',
            montoAplicado: 10,
            referencia: 'CROSS-QA',
          }),
        /DOCUMENTO_CARTERA_NO_ENCONTRADO/
      );

      // Cross retention reduces balance and creates accounting entry
      const retCross = await applyPagoToDocumento({
        rucAccountId: tenantA,
        cuentaDocId: docId,
        fechaPago: '2026-12-12',
        tipoPago: 'RETENCION_CRUCE',
        montoAplicado: 25,
        referencia: `RET-${ts}`,
        actorUserId: userA,
      });
      assert.equal(retCross.documento?.saldoPendiente, 75);
      assert.ok(retCross.pago.asientoId, 'Retention cross missing accounting entry!');

      const aging = await getCarteraAgingReport(tenantA, 'CXC', '2026-12-15');
      assert.equal(aging.buckets.totalPendiente, 75);
      const bDocs = await listCuentasDocumentos(tenantB, 'CXC');
      assert.equal(bDocs.length, 0, 'Tenant B saw Tenant A documents!');
      return `Sobrepago rechazado; cruce retención redujo saldo 100->75 (asiento #${retCross.pago.asientoId}); Tenant B=0 filas`;
    });

    // --- TEST 7: Nómina Ecuador + balanced journal entry ---
    await runTest('7. Nómina Ecuador: IESS 9.45%/12.15% + provisiones + asiento cuadrado', async () => {
      await upsertEmpleado(tenantA, {
        identificacion: '0912345678',
        nombres: 'MARIA',
        apellidos: 'QA',
        fechaIngreso: '2024-01-10',
        sueldoBase: 1000,
        acumulaXiii: true,
        acumulaXiv: true,
        aplicaFondoReserva: true,
        acumulaFondoReserva: true,
      });

      const p2024 = await getLaborParamsForYear(2024);
      const p2026 = await getLaborParamsForYear(2026);
      assert.equal(p2024.source, 'parametros_laborales_ecuador');
      assert.equal(p2024.sbu, 460);
      assert.equal(p2026.source, 'parametros_laborales_ecuador');
      assert.equal(p2026.sbu, 470);

      // Omit sbuVigente so generateRolPago loads directly from DB table
      const rol1 = await generateRolPago({
        rucAccountId: tenantA,
        periodoClave: '2026-12',
        contabilizar: true,
        actorUserId: userA,
      });
      const rol2 = await generateRolPago({
        rucAccountId: tenantA,
        periodoClave: '2026-12',
        contabilizar: true,
        actorUserId: userA,
      });
      assert.equal(rol1.duplicated, false);
      assert.equal(rol2.duplicated, true, 'Rol duplicate not prevented!');
      assert.equal(rol1.rol?.sbuVigente, p2026.sbu);
      assert.equal(rol1.rol?.totalIessPersonal, 94.5);
      assert.equal(rol1.rol?.totalIessPatronal, 121.5);
      assert.ok(rol1.rol?.asientoId, 'Rol missing accounting entry!');
      return `BD params(2024=$${p2024.sbu}, 2026=$${p2026.sbu}); IESS pers=$${rol1.rol?.totalIessPersonal}, pat=$${rol1.rol?.totalIessPatronal}, neto=$${rol1.rol?.totalNetoPagar}, asiento=#${rol1.rol?.asientoId}`;
    });

    // --- TEST 8: Bancos OFX idempotency + closed reconciliation hard DB lock ---
    await runTest('8. Bancos OFX idempotente y bloqueo duro de conciliación cerrada', async () => {
      const cta = await createCuentaBancaria(tenantA, {
        banco: 'PICHINCHA_QA',
        numeroCuenta: `2200${ts}`,
        cuentaContableCodigo: '1.01.01.03',
        saldoInicial: 0,
      });

      const ofx = `
        <OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
          <STMTTRN><DTPOSTED>20261210<TRNAMT>100.00<FITID>FIT-${ts}-1<MEMO>DEPOSITO QA</STMTTRN>
          <STMTTRN><DTPOSTED>20261211<TRNAMT>-25.00<FITID>FIT-${ts}-2<MEMO>COMISION QA</STMTTRN>
        </BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>
      `;
      const parsed = parseOfxStatementText(ofx);
      assert.equal(parsed.length, 2);

      const imp1 = await importExtractoBancario({
        rucAccountId: tenantA,
        cuentaBancariaId: cta.id,
        periodoClave: '2026-12',
        formato: 'OFX',
        nombreArchivo: `qa_${ts}.ofx`,
        rawContentForHash: ofx,
        movimientos: parsed,
        actorUserId: userA,
      });
      const imp2 = await importExtractoBancario({
        rucAccountId: tenantA,
        cuentaBancariaId: cta.id,
        periodoClave: '2026-12',
        formato: 'OFX',
        nombreArchivo: `qa_${ts}.ofx`,
        rawContentForHash: ofx,
        movimientos: parsed,
        actorUserId: userA,
      });
      assert.equal(imp1.insertados, 2);
      assert.equal(imp2.duplicatedExtracto, true);
      assert.equal(imp2.insertados, 0);

      // Tenant B reading Tenant A's bank movements -> 0 rows
      const crossMovs = await listMovimientosBancarios(tenantB, cta.id, '2026-12');
      assert.equal(crossMovs.length, 0);

      const conc = await runAutoConciliacionBancaria({
        rucAccountId: tenantA,
        cuentaBancariaId: cta.id,
        periodoClave: '2026-12',
        saldoBancoReportado: 75,
        actorUserId: userA,
      });

      await closeConciliacionBancaria({
        rucAccountId: tenantA,
        conciliacionId: conc.conciliacion.id,
        actorUserId: userA,
      });

      // Attempting UPDATE / DELETE on movement inside closed reconciliation MUST fail by trigger!
      const [mov] = await db
        .select()
        .from(movimientosBancarios)
        .where(eq(movimientosBancarios.rucAccountId, tenantA))
        .limit(1);
      await assert.rejects(
        () => pool.query(`UPDATE movimientos_bancarios SET monto = 999 WHERE id = $1`, [mov.id]),
        /CONCILIACION_CERRADA/
      );
      await assert.rejects(
        () => pool.query(`DELETE FROM movimientos_bancarios WHERE id = $1`, [mov.id]),
        /CONCILIACION_CERRADA/
      );

      // Insert a movement in open period 2027-01, test UPDATE moving INTO closed 2026-12 (must reject!)
      // and DELETE while linked to a BORRADOR conciliacion_items (must reject with MOVIMIENTO_CONCILIADO_EN_USO!)
      const openImp = await importExtractoBancario({
        rucAccountId: tenantA,
        cuentaBancariaId: cta.id,
        periodoClave: '2027-01',
        formato: 'CSV',
        nombreArchivo: `qa_open_${ts}.csv`,
        rawContentForHash: `2027-01-10,50.00,FIT-OPEN-${ts},OPEN MOV`,
        movimientos: [{ fecha: '2027-01-10', tipo: 'CREDITO', monto: 50, referencia: `FIT-OPEN-${ts}`, descripcion: 'OPEN MOV' }],
        actorUserId: userA,
      });
      assert.equal(openImp.insertados, 1);
      const [openMov] = await db
        .select()
        .from(movimientosBancarios)
        .where(eq(movimientosBancarios.referencia, `FIT-OPEN-${ts}`))
        .limit(1);
      await assert.rejects(
        () => pool.query(`UPDATE movimientos_bancarios SET fecha = '2026-12-15' WHERE id = $1`, [openMov.id]),
        /CONCILIACION_CERRADA/
      );

      const draftConc = await pool.query(
        `INSERT INTO conciliaciones_bancarias (ruc_account_id, cuenta_bancaria_id, periodo_clave, fecha_corte, saldo_banco, saldo_libros, estado)
         VALUES ($1, $2, '2027-01', '2027-01-31', 50, 50, 'BORRADOR') RETURNING id`,
        [tenantA, cta.id]
      );
      await pool.query(
        `INSERT INTO conciliacion_items (ruc_account_id, conciliacion_id, movimiento_bancario_id, tipo_match, monto)
         VALUES ($1, $2, $3, 'MANUAL', 50.00)`,
        [tenantA, draftConc.rows[0].id, openMov.id]
      );
      await assert.rejects(
        () => pool.query(`DELETE FROM movimientos_bancarios WHERE id = $1`, [openMov.id]),
        /MOVIMIENTO_CONCILIADO_EN_USO/
      );

      // Cross-tenant close fails
      await assert.rejects(
        () => closeConciliacionBancaria({ rucAccountId: tenantB, conciliacionId: conc.conciliacion.id }),
        /CONCILIACION_NO_ENCONTRADA/
      );

      return `OFX import1=2, import2=duplicado(0); UPDATE hacia período cerrado bloqueado; DELETE en uso->MOVIMIENTO_CONCILIADO_EN_USO`;
    });

    // --- TEST 9: Multi-tenant isolation on Asientos & SaaS Quota ---
    await runTest('9. Aislamiento cross-tenant en asientos y cuota mensual SaaS', async () => {
      const aList = await listAsientosContables(tenantA);
      const bList = await listAsientosContables(tenantB);
      assert.ok(aList.length > 0, 'Tenant A should have entries');
      assert.equal(bList.length, 0, 'Tenant B saw Tenant A journal entries!');

      const quota = await getMonthlyTicketQuotaStatus(tenantA);
      assert.ok(quota.limiteMes >= 0 && quota.usadosMes === 0);
      return `Asientos A=${aList.length}, B=${bList.length}; cuota plan=${quota.planId} (${quota.usadosMes}/${quota.limiteMes})`;
    });

    // --- TEST 10: audit_log immutability trigger (direct UPDATE/DELETE/NULL blocked) ---
    let auditTestId = 0;
    await runTest('10. Inmutabilidad de audit_log (UPDATE/DELETE/NULL manual bloqueados)', async () => {
      const someLog = await pool.query(`SELECT id FROM audit_log WHERE ruc_account_id = $1 LIMIT 1`, [tenantA]);
      assert.ok(someLog.rows.length > 0, 'Expected at least 1 audit log row for tenant A');
      auditTestId = Number(someLog.rows[0].id);
      await assert.rejects(
        () => pool.query(`UPDATE audit_log SET accion = 'DELETE' WHERE id = $1`, [auditTestId]),
        /AUDIT_LOG_INMUTABLE/
      );
      await assert.rejects(
        () => pool.query(`UPDATE audit_log SET ruc_account_id = NULL WHERE id = $1`, [auditTestId]),
        /AUDIT_LOG_INMUTABLE/
      );
      await assert.rejects(
        () => pool.query(`DELETE FROM audit_log WHERE id = $1`, [auditTestId]),
        /AUDIT_LOG_INMUTABLE/
      );
      return `UPDATE, UPDATE ruc_account_id=NULL y DELETE sobre audit_log #${auditTestId} rechazados`;
    });
  } finally {
    const ids = [tenantA, tenantB].filter((n) => n > 0);
    if (ids.length > 0) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(`UPDATE periodos_contables SET estado = 'ABIERTO' WHERE ruc_account_id = ANY($1::int[])`, [ids]);
        await client.query(`UPDATE conciliaciones_bancarias SET estado = 'BORRADOR' WHERE ruc_account_id = ANY($1::int[])`, [ids]);
        await client.query(`DELETE FROM conciliacion_items WHERE ruc_account_id = ANY($1::int[])`, [ids]);
        await client.query(`DELETE FROM movimientos_bancarios WHERE ruc_account_id = ANY($1::int[])`, [ids]);
        const beforeAudit = await client.query(
          `SELECT COUNT(*)::int AS cnt FROM audit_log WHERE ruc_account_id = $1`,
          [tenantA]
        );
        await client.query(`DELETE FROM ruc_accounts WHERE id = ANY($1::int[])`, [ids]);
        await client.query(`DELETE FROM users WHERE id = ANY($1::int[])`, [[userA, userB].filter((n) => n > 0)]);
        const afterAudit = await client.query(
          `SELECT COUNT(*)::int AS cnt FROM audit_log WHERE ruc_account_id = $1`,
          [tenantA]
        );
        await client.query('COMMIT');
        assert.ok(beforeAudit.rows[0].cnt > 0, 'Expected audit_log rows before FK delete');
        assert.equal(afterAudit.rows[0].cnt, 0, 'Expected ON DELETE SET NULL to clear ruc_account_id');
        console.log(
          `PASS | 11. Borrado FK de ruc_account y user con audit_log (ON DELETE SET NULL) | ${beforeAudit.rows[0].cnt} filas preservadas con ruc_account_id=NULL`
        );
      } catch (cleanupErr) {
        await client.query('ROLLBACK');
        console.error('Cleanup error:', cleanupErr);
        results.push({ name: '11. Borrado FK ON DELETE SET NULL', ok: false, detail: String(cleanupErr) });
      } finally {
        client.release();
      }
    }
  }

  const afterCounts = await pool.query(`
    SELECT
      (SELECT count(*)::int FROM users) AS users,
      (SELECT count(*)::int FROM ruc_accounts) AS ruc_accounts,
      (SELECT count(*)::int FROM clients) AS clients,
      (SELECT count(*)::int FROM products) AS products,
      (SELECT count(*)::int FROM comprobantes) AS comprobantes,
      (SELECT count(*)::int FROM recibidos) AS recibidos,
      (SELECT count(*)::int FROM comprobante_retenciones) AS retenciones
  `);
  console.log('Post-cleanup real DB counts:', afterCounts.rows[0]);

  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\nSUMMARY: ${passed}/${results.length} PASSED, ${failed} FAILED`);

  assert.deepEqual(afterCounts.rows[0], baselineCounts.rows[0], 'Baseline DB row counts changed!');
  await pool.end();
  if (failed > 0) process.exit(1);
}

main().catch(async (err) => {
  console.error('FATAL:', err);
  await pool.end().catch(() => {});
  process.exit(1);
});
