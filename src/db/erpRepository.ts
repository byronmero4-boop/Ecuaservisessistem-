import { and, desc, eq, inArray, isNotNull, isNull, lte, ne, sql } from 'drizzle-orm';
import { db, pool } from './index.ts';
import { getSchemaCapabilities } from './schemaCompat.ts';
import {
  AuditAccion,
  RucMembershipRole,
  RucMembershipStatus,
  SriJobAccion,
  SriJobEntidad,
  auditLog,
  comprobanteRetenciones,
  comprobantes,
  guiaRemisionDetalles,
  guiasRemision,
  p12Vault,
  rucAccounts,
  rucMemberships,
  sessions,
  sriJobs,
  sriSecuenciales,
  users,
} from './schema.ts';
import { hashServerPassword } from '../lib/authCrypto.ts';
import {
  generateClaveAcceso49,
  normalizeClave49OrNull,
  normalizePeriodoFiscalFromDate,
  onlyDigits,
  parseSafeDateISO,
  sanitizeAuditPayload,
  toNumericString,
} from '../lib/sriValidators.ts';

export async function recordAuditEvent(input: {
  actorUserId?: number | null;
  rucAccountId?: number | null;
  tabla: string;
  registroId: string | number;
  accion: AuditAccion;
  antes?: unknown;
  despues?: unknown;
  ipAddress?: string | null;
  userAgent?: string | null;
}): Promise<void> {
  try {
    await db.insert(auditLog).values({
      actorUserId: input.actorUserId ?? null,
      rucAccountId: input.rucAccountId ?? null,
      tabla: input.tabla,
      registroId: String(input.registroId),
      accion: input.accion,
      antesJson: input.antes !== undefined ? sanitizeAuditPayload(input.antes) : null,
      despuesJson: input.despues !== undefined ? sanitizeAuditPayload(input.despues) : null,
      ipAddress: input.ipAddress ? input.ipAddress.slice(0, 64) : null,
      userAgent: input.userAgent ? input.userAgent.slice(0, 300) : null,
    });
  } catch (error) {
    console.error('Error recording audit log:', error);
  }
}

export async function listAuditLogs(rucAccountId: number, limit = 80) {
  const safeLimit = Math.min(Math.max(Number(limit) || 80, 1), 200);
  const rows = await db
    .select({
      id: auditLog.id,
      tabla: auditLog.tabla,
      registroId: auditLog.registroId,
      accion: auditLog.accion,
      antesJson: auditLog.antesJson,
      despuesJson: auditLog.despuesJson,
      ipAddress: auditLog.ipAddress,
      createdAt: auditLog.createdAt,
      actorEmail: users.email,
      actorName: users.displayName,
    })
    .from(auditLog)
    .leftJoin(users, eq(auditLog.actorUserId, users.id))
    .where(and(eq(auditLog.rucAccountId, rucAccountId), isNotNull(auditLog.rucAccountId)))
    .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
    .limit(safeLimit);

  return rows.map((r) => ({
    ...r,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function listGlobalAuditLogs(options?: {
  filter?: 'ALL' | 'OPERATIVOS' | 'HUERFANOS';
  limit?: number;
}) {
  const filter =
    options?.filter === 'OPERATIVOS' || options?.filter === 'HUERFANOS'
      ? options.filter
      : 'ALL';
  const safeLimit = Math.min(Math.max(Number(options?.limit) || 100, 1), 300);

  const whereCond =
    filter === 'OPERATIVOS'
      ? isNotNull(auditLog.rucAccountId)
      : filter === 'HUERFANOS'
        ? isNull(auditLog.rucAccountId)
        : undefined;

  const baseQuery = db
    .select({
      id: auditLog.id,
      rucAccountId: auditLog.rucAccountId,
      ruc: rucAccounts.ruc,
      razonSocial: rucAccounts.razonSocial,
      tabla: auditLog.tabla,
      registroId: auditLog.registroId,
      accion: auditLog.accion,
      antesJson: auditLog.antesJson,
      despuesJson: auditLog.despuesJson,
      ipAddress: auditLog.ipAddress,
      createdAt: auditLog.createdAt,
      actorEmail: users.email,
      actorName: users.displayName,
    })
    .from(auditLog)
    .leftJoin(rucAccounts, eq(auditLog.rucAccountId, rucAccounts.id))
    .leftJoin(users, eq(auditLog.actorUserId, users.id));

  const rows = whereCond
    ? await baseQuery
        .where(whereCond)
        .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
        .limit(safeLimit)
    : await baseQuery.orderBy(desc(auditLog.createdAt), desc(auditLog.id)).limit(safeLimit);

  const countsRes = await pool.query<{
    total: number;
    operativos: number;
    huerfanos: number;
  }>(`
    SELECT
      COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE ruc_account_id IS NOT NULL)::int AS operativos,
      COUNT(*) FILTER (WHERE ruc_account_id IS NULL)::int AS huerfanos
    FROM audit_log
  `);
  const counts = countsRes.rows[0] || { total: 0, operativos: 0, huerfanos: 0 };

  return {
    filter,
    counts,
    items: rows.map((r) => ({
      ...r,
      esHuerfanoSistema: r.rucAccountId === null,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

/** Exposes only non-sensitive .p12 certificate metadata (never ciphertext, IV, or tags). */
export async function getP12PublicMetadata(rucAccountId: number) {
  const caps = await getSchemaCapabilities();

  if (!caps.hasP12MetadataCols) {
    const res = await pool.query<{
      file_name: string;
      cert_serial: string | null;
      cert_not_after: Date | null;
      kms_key_version: string;
      rotated_at: Date | null;
      updated_at: Date;
    }>(
      `SELECT file_name, cert_serial, cert_not_after, kms_key_version, rotated_at, updated_at
       FROM p12_vault
       WHERE ruc_account_id = $1
       LIMIT 1`,
      [rucAccountId]
    );
    const r = res.rows[0];
    if (!r) return null;
    const certNotAfter = r.cert_not_after ? new Date(r.cert_not_after) : null;
    const daysRemaining = certNotAfter
      ? Math.ceil((certNotAfter.getTime() - Date.now()) / (1000 * 60 * 60 * 24))
      : null;
    const updatedIso = r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString();
    return {
      fileName: r.file_name,
      subjectName: r.file_name,
      issuerName: null,
      rucDetected: null,
      certSerial: r.cert_serial,
      validFrom: null,
      certNotAfter: certNotAfter ? certNotAfter.toISOString() : null,
      uploadedAt: updatedIso,
      kmsKeyVersion: r.kms_key_version,
      rotatedAt: r.rotated_at ? new Date(r.rotated_at).toISOString() : null,
      updatedAt: updatedIso,
      daysRemaining,
      expiringSoon: daysRemaining !== null && daysRemaining <= 30,
    };
  }

  const rows = await db
    .select({
      id: p12Vault.id,
      fileName: p12Vault.fileName,
      subjectName: p12Vault.subjectName,
      issuerName: p12Vault.issuerName,
      rucDetected: p12Vault.rucDetected,
      certSerial: p12Vault.certSerial,
      validFrom: p12Vault.validFrom,
      certNotAfter: p12Vault.certNotAfter,
      uploadedAt: p12Vault.uploadedAt,
      kmsKeyVersion: p12Vault.kmsKeyVersion,
      rotatedAt: p12Vault.rotatedAt,
      updatedAt: p12Vault.updatedAt,
    })
    .from(p12Vault)
    .where(eq(p12Vault.rucAccountId, rucAccountId))
    .limit(1);

  const row = rows[0];
  if (!row) return null;
  const daysRemaining = row.certNotAfter
    ? Math.ceil((row.certNotAfter.getTime() - Date.now()) / (1000 * 60 * 60 * 24))
    : null;
  return {
    fileName: row.fileName,
    subjectName: row.subjectName,
    issuerName: row.issuerName,
    rucDetected: row.rucDetected,
    certSerial: row.certSerial,
    validFrom: row.validFrom ? row.validFrom.toISOString() : null,
    certNotAfter: row.certNotAfter ? row.certNotAfter.toISOString() : null,
    uploadedAt: row.uploadedAt.toISOString(),
    kmsKeyVersion: row.kmsKeyVersion,
    rotatedAt: row.rotatedAt ? row.rotatedAt.toISOString() : null,
    updatedAt: row.updatedAt.toISOString(),
    daysRemaining,
    expiringSoon: daysRemaining !== null && daysRemaining <= 30,
  };
}

type DbExecutor = Pick<typeof db, 'execute' | 'insert' | 'select' | 'update'>;

/** Atomic SRI sequential lock per (ruc_account_id, estab, pto_emi, tipo_documento, ambiente). */
export async function allocateNextSequential(
  rucAccountId: number,
  params: {
    estab: string;
    ptoEmi: string;
    tipoDocumento: '01' | '03' | '04' | '05' | '06' | '07';
    ambiente: '1' | '2';
    minStart?: number;
  },
  executor: DbExecutor = db
): Promise<{
  estab: string;
  ptoEmi: string;
  tipoDocumento: string;
  ambiente: '1' | '2';
  secuencialNumber: number;
  secuencial: string;
  numeroCompleto: string;
}> {
  const estab = onlyDigits(params.estab).padStart(3, '0').slice(-3);
  const ptoEmi = onlyDigits(params.ptoEmi).padStart(3, '0').slice(-3);
  const tipo = params.tipoDocumento;
  const ambiente: '1' | '2' = params.ambiente === '2' ? '2' : '1';
  const startVal = Math.max(1, Math.floor(Number(params.minStart) || 1));

  const result = await executor.execute<{ ultimo_secuencial: string | number }>(sql`
    INSERT INTO sri_secuenciales (ruc_account_id, estab, pto_emi, tipo_documento, ambiente, ultimo_secuencial, updated_at)
    VALUES (${rucAccountId}, ${estab}, ${ptoEmi}, ${tipo}, ${ambiente}, ${startVal}, NOW())
    ON CONFLICT (ruc_account_id, estab, pto_emi, tipo_documento, ambiente)
    DO UPDATE SET
      ultimo_secuencial = GREATEST(sri_secuenciales.ultimo_secuencial + 1, ${startVal}),
      updated_at = NOW()
    RETURNING ultimo_secuencial;
  `);

  const nextNum = Number(result.rows[0]?.ultimo_secuencial ?? startVal);
  const sec9 = String(nextNum).padStart(9, '0');
  return {
    estab,
    ptoEmi,
    tipoDocumento: tipo,
    ambiente,
    secuencialNumber: nextNum,
    secuencial: sec9,
    numeroCompleto: `${estab}-${ptoEmi}-${sec9}`,
  };
}

export async function listSriSecuenciales(rucAccountId: number) {
  const rows = await db
    .select()
    .from(sriSecuenciales)
    .where(eq(sriSecuenciales.rucAccountId, rucAccountId))
    .orderBy(sriSecuenciales.ambiente, sriSecuenciales.estab, sriSecuenciales.ptoEmi, sriSecuenciales.tipoDocumento);

  return rows.map((r) => ({
    ...r,
    updatedAt: r.updatedAt.toISOString(),
  }));
}

/** Idempotent SRI retry queue enqueue. */
export async function enqueueSriJob(
  input: {
    rucAccountId: number;
    entidadTipo: SriJobEntidad;
    entidadId: number;
    ambiente: '1' | '2';
    claveAcceso: string;
    accion: SriJobAccion;
    idempotencyKey?: string;
  },
  executor: DbExecutor = db
) {
  const key = input.idempotencyKey || `${input.entidadTipo}:${input.entidadId}:${input.accion}`;
  const [inserted] = await executor
    .insert(sriJobs)
    .values({
      rucAccountId: input.rucAccountId,
      entidadTipo: input.entidadTipo,
      entidadId: input.entidadId,
      ambiente: input.ambiente,
      claveAcceso: input.claveAcceso,
      accion: input.accion,
      estado: 'PENDING',
      intentos: 0,
      maxIntentos: 8,
      idempotencyKey: key,
    })
    .onConflictDoNothing()
    .returning();

  if (inserted) return inserted;
  const existing = await executor
    .select()
    .from(sriJobs)
    .where(and(eq(sriJobs.rucAccountId, input.rucAccountId), eq(sriJobs.idempotencyKey, key)))
    .limit(1);
  if (existing[0]) return existing[0];

  const active = await executor
    .select()
    .from(sriJobs)
    .where(
      and(
        eq(sriJobs.rucAccountId, input.rucAccountId),
        eq(sriJobs.entidadTipo, input.entidadTipo),
        eq(sriJobs.entidadId, input.entidadId),
        eq(sriJobs.accion, input.accion),
        inArray(sriJobs.estado, ['PENDING', 'PROCESSING', 'RETRYING'])
      )
    )
    .limit(1);
  return active[0] ?? null;
}

export async function listSriJobs(rucAccountId: number, limit = 60) {
  const rows = await db
    .select()
    .from(sriJobs)
    .where(eq(sriJobs.rucAccountId, rucAccountId))
    .orderBy(desc(sriJobs.createdAt), desc(sriJobs.id))
    .limit(Math.min(Math.max(limit, 1), 200));

  return rows.map((r) => ({
    ...r,
    nextRetryAt: r.nextRetryAt.toISOString(),
    lockedAt: r.lockedAt ? r.lockedAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }));
}

export async function retrySriJobById(
  rucAccountId: number,
  jobId: number,
  actorUserId?: number | null
) {
  const [target] = await db
    .select()
    .from(sriJobs)
    .where(
      and(
        eq(sriJobs.id, jobId),
        eq(sriJobs.rucAccountId, rucAccountId),
        inArray(sriJobs.estado, ['RETRYING', 'DEAD_LETTER', 'PENDING'])
      )
    )
    .limit(1);
  if (!target) return null;

  // Respect uq_sri_jobs_active when retrying a DEAD_LETTER job
  if (target.estado === 'DEAD_LETTER') {
    const [activeOther] = await db
      .select()
      .from(sriJobs)
      .where(
        and(
          eq(sriJobs.rucAccountId, rucAccountId),
          eq(sriJobs.entidadTipo, target.entidadTipo),
          eq(sriJobs.entidadId, target.entidadId),
          eq(sriJobs.accion, target.accion),
          ne(sriJobs.id, target.id),
          inArray(sriJobs.estado, ['PENDING', 'PROCESSING', 'RETRYING'])
        )
      )
      .limit(1);
    if (activeOther) return activeOther;
  }

  const nextIntentos =
    target.estado === 'DEAD_LETTER' || target.intentos >= target.maxIntentos
      ? 0
      : target.intentos;

  const [updated] = await db
    .update(sriJobs)
    .set({
      estado: 'PENDING',
      intentos: nextIntentos,
      nextRetryAt: new Date(),
      lockedAt: null,
      lockedBy: null,
      ultimoMensajeError: null,
      deadLetterAt: null,
      deadLetterReason: null,
      resolvedAt: target.estado === 'DEAD_LETTER' ? new Date() : target.resolvedAt,
      resolvedByUserId:
        target.estado === 'DEAD_LETTER' ? actorUserId ?? target.resolvedByUserId : target.resolvedByUserId,
      updatedAt: new Date(),
    })
    .where(and(eq(sriJobs.id, target.id), eq(sriJobs.rucAccountId, rucAccountId)))
    .returning();
  return updated ?? null;
}

export async function listDeadLetterSriJobs(rucAccountId?: number, limit = 100) {
  const safeLimit = Math.min(Math.max(limit, 1), 200);
  const condition = rucAccountId
    ? and(eq(sriJobs.rucAccountId, rucAccountId), eq(sriJobs.estado, 'DEAD_LETTER'))
    : eq(sriJobs.estado, 'DEAD_LETTER');

  const rows = await db
    .select()
    .from(sriJobs)
    .where(condition)
    .orderBy(desc(sriJobs.deadLetterAt), desc(sriJobs.updatedAt))
    .limit(safeLimit);

  return rows.map((r) => ({
    ...r,
    deadLetterAt: r.deadLetterAt ? r.deadLetterAt.toISOString() : null,
    resolvedAt: r.resolvedAt ? r.resolvedAt.toISOString() : null,
    nextRetryAt: r.nextRetryAt.toISOString(),
    lockedAt: r.lockedAt ? r.lockedAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }));
}

export async function cancelSriJobsForEntity(
  rucAccountId: number,
  entidadTipo: SriJobEntidad,
  entidadId: number,
  reason = 'ENTIDAD_ANULADA',
  actorUserId?: number | null
): Promise<number> {
  const cancelled = await db
    .update(sriJobs)
    .set({
      estado: 'DEAD_LETTER',
      lockedAt: null,
      lockedBy: null,
      deadLetterAt: new Date(),
      deadLetterReason: reason,
      ultimoMensajeError: reason,
      resolvedAt: new Date(),
      resolvedByUserId: actorUserId ?? null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(sriJobs.rucAccountId, rucAccountId),
        eq(sriJobs.entidadTipo, entidadTipo),
        eq(sriJobs.entidadId, entidadId),
        inArray(sriJobs.estado, ['PENDING', 'RETRYING'])
      )
    )
    .returning({ id: sriJobs.id });
  return cancelled.length;
}

/**
 * Atomic single-OWNER reassignment respecting uq_ruc_membership_single_owner
 * and checking ruc_accounts(user_id, ruc) uniqueness.
 */
export async function transferRucOwnership(params: {
  rucAccountId: number;
  newOwnerUserId: number;
  actorUserId: number;
}) {
  return db.transaction(async (tx) => {
    const [account] = await tx
      .select()
      .from(rucAccounts)
      .where(eq(rucAccounts.id, params.rucAccountId))
      .limit(1);
    if (!account) throw new Error('ACCOUNT_NOT_FOUND');

    const [clash] = await tx
      .select({ id: rucAccounts.id })
      .from(rucAccounts)
      .where(
        and(
          eq(rucAccounts.userId, params.newOwnerUserId),
          eq(rucAccounts.ruc, account.ruc),
          ne(rucAccounts.id, account.id)
        )
      )
      .limit(1);
    if (clash) throw new Error('OWNERSHIP_RUC_COLLISION');

    // Demote previous active OWNER(s) to ADMIN first to satisfy uq_ruc_membership_single_owner
    await tx
      .update(rucMemberships)
      .set({ role: 'ADMIN', updatedAt: new Date() })
      .where(
        and(
          eq(rucMemberships.rucAccountId, account.id),
          eq(rucMemberships.role, 'OWNER'),
          eq(rucMemberships.estado, 'ACTIVO')
        )
      );

    await tx
      .insert(rucMemberships)
      .values({
        userId: params.newOwnerUserId,
        rucAccountId: account.id,
        role: 'OWNER',
        estado: 'ACTIVO',
        invitedByUserId: params.actorUserId,
      })
      .onConflictDoUpdate({
        target: [rucMemberships.userId, rucMemberships.rucAccountId],
        set: { role: 'OWNER', estado: 'ACTIVO', updatedAt: new Date() },
      });

    await tx
      .update(rucAccounts)
      .set({ userId: params.newOwnerUserId, updatedAt: new Date() })
      .where(eq(rucAccounts.id, account.id));

    return { ok: true, previousOwnerId: account.userId, newOwnerId: params.newOwnerUserId };
  });
}

/** Multi-user worker-safe poll helper using FOR UPDATE SKIP LOCKED (ready for external SRI WS worker). */
export async function claimPendingSriJobs(workerId: string, batchSize = 10) {
  const safeBatch = Math.min(Math.max(batchSize, 1), 50);
  const result = await db.execute(sql`
    WITH cte AS (
      SELECT id FROM sri_jobs
      WHERE estado IN ('PENDING', 'RETRYING')
        AND next_retry_at <= NOW()
        AND intentos < max_intentos
      ORDER BY next_retry_at ASC, id ASC
      FOR UPDATE SKIP LOCKED
      LIMIT ${safeBatch}
    )
    UPDATE sri_jobs j
    SET estado = 'PROCESSING',
        intentos = j.intentos + 1,
        locked_at = NOW(),
        locked_by = ${workerId},
        updated_at = NOW()
    FROM cte
    WHERE j.id = cte.id
    RETURNING j.*;
  `);
  return (result.rows as Array<Record<string, unknown>>).map((r) => ({
    ...r,
    id: Number(r.id),
    ruc_account_id: Number(r.ruc_account_id),
    entidad_id: Number(r.entidad_id),
    intentos: Number(r.intentos),
    max_intentos: Number(r.max_intentos),
  }));
}

// --- Multi-user / Accountant Memberships (RBAC) ---

export async function listRucMemberships(rucAccountId: number) {
  const rows = await db
    .select({
      id: rucMemberships.id,
      userId: rucMemberships.userId,
      role: rucMemberships.role,
      estado: rucMemberships.estado,
      createdAt: rucMemberships.createdAt,
      updatedAt: rucMemberships.updatedAt,
      email: users.email,
      displayName: users.displayName,
    })
    .from(rucMemberships)
    .innerJoin(users, eq(rucMemberships.userId, users.id))
    .where(eq(rucMemberships.rucAccountId, rucAccountId))
    .orderBy(rucMemberships.id);

  return rows.map((r) => ({
    ...r,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }));
}

export async function inviteOrCreateRucMember(input: {
  rucAccountId: number;
  invitedByUserId: number;
  email: string;
  displayName: string;
  role: Exclude<RucMembershipRole, 'OWNER'>;
  password: string;
}) {
  const cleanEmail = input.email.trim().toLowerCase();
  const cleanName = input.displayName.trim() || cleanEmail.split('@')[0];
  const uid = `member:${cleanEmail}`;
  const { hashHex, saltHex } = await hashServerPassword(input.password);

  return db.transaction(async (tx) => {
    const existingU = await tx
      .select({
        id: users.id,
        email: users.email,
        displayName: users.displayName,
        passwordHash: users.passwordHash,
      })
      .from(users)
      .where(eq(users.email, cleanEmail))
      .limit(1);
    let targetUser = existingU[0];
    if (!targetUser) {
      const [inserted] = await tx
        .insert(users)
        .values({
          uid,
          email: cleanEmail,
          displayName: cleanName,
          passwordHash: hashHex,
          passwordSalt: saltHex,
        })
        .returning({
          id: users.id,
          email: users.email,
          displayName: users.displayName,
          passwordHash: users.passwordHash,
        });
      targetUser = inserted;
    } else if (!targetUser.passwordHash) {
      const [updated] = await tx
        .update(users)
        .set({ passwordHash: hashHex, passwordSalt: saltHex, displayName: cleanName })
        .where(eq(users.id, targetUser.id))
        .returning({
          id: users.id,
          email: users.email,
          displayName: users.displayName,
          passwordHash: users.passwordHash,
        });
      targetUser = updated;
    }

    const existingM = await tx
      .select()
      .from(rucMemberships)
      .where(
        and(
          eq(rucMemberships.userId, targetUser.id),
          eq(rucMemberships.rucAccountId, input.rucAccountId)
        )
      )
      .limit(1);

    if (existingM.length > 0) {
      throw new Error('MEMBER_EXISTS');
    }

    const [membership] = await tx
      .insert(rucMemberships)
      .values({
        userId: targetUser.id,
        rucAccountId: input.rucAccountId,
        role: input.role,
        estado: 'ACTIVO',
        invitedByUserId: input.invitedByUserId,
      })
      .returning();

    return {
      id: membership.id,
      userId: targetUser.id,
      email: targetUser.email,
      displayName: targetUser.displayName,
      role: membership.role,
      estado: membership.estado,
      createdAt: membership.createdAt.toISOString(),
      updatedAt: membership.updatedAt.toISOString(),
    };
  });
}

export async function updateRucMember(input: {
  rucAccountId: number;
  memberId: number;
  role?: Exclude<RucMembershipRole, 'OWNER'>;
  estado?: RucMembershipStatus;
}) {
  const existing = await db
    .select()
    .from(rucMemberships)
    .where(
      and(
        eq(rucMemberships.id, input.memberId),
        eq(rucMemberships.rucAccountId, input.rucAccountId)
      )
    )
    .limit(1);
  if (existing.length === 0) return null;
  if (existing[0].role === 'OWNER') {
    throw new Error('CANNOT_MODIFY_OWNER');
  }

  const [updated] = await db
    .update(rucMemberships)
    .set({
      role: input.role ?? existing[0].role,
      estado: input.estado ?? existing[0].estado,
      updatedAt: new Date(),
    })
    .where(eq(rucMemberships.id, existing[0].id))
    .returning();

  // Revoke active sessions if member is suspended
  if (updated.estado === 'SUSPENDIDO') {
    await db
      .update(sessions)
      .set({ revokedAt: new Date(), revokeReason: 'MEMBER_SUSPENDED' })
      .where(
        and(
          eq(sessions.rucAccountId, input.rucAccountId),
          eq(sessions.userId, updated.userId),
          isNull(sessions.revokedAt)
        )
      );
  }
  return updated;
}

export async function removeRucMember(rucAccountId: number, memberId: number) {
  const existing = await db
    .select()
    .from(rucMemberships)
    .where(and(eq(rucMemberships.id, memberId), eq(rucMemberships.rucAccountId, rucAccountId)))
    .limit(1);
  if (existing.length === 0) return null;
  if (existing[0].role === 'OWNER') {
    throw new Error('CANNOT_REMOVE_OWNER');
  }

  await db.transaction(async (tx) => {
    await tx
      .update(sessions)
      .set({ revokedAt: new Date(), revokeReason: 'MEMBER_REMOVED' })
      .where(
        and(
          eq(sessions.rucAccountId, rucAccountId),
          eq(sessions.userId, existing[0].userId),
          isNull(sessions.revokedAt)
        )
      );
    await tx
      .delete(rucMemberships)
      .where(and(eq(rucMemberships.id, memberId), eq(rucMemberships.rucAccountId, rucAccountId)));
  });
  return existing[0];
}

export async function listActiveSessionsCount(rucAccountId: number): Promise<number> {
  const rows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(sessions)
    .where(
      and(
        eq(sessions.rucAccountId, rucAccountId),
        isNull(sessions.revokedAt),
        ne(sessions.tokenHash, ''),
        sql`${sessions.expiresAt} > NOW()`
      )
    );
  return rows[0]?.count ?? 0;
}

export async function revokeAllAccountSessions(
  rucAccountId: number,
  reason = 'MANUAL_REVOKE_ALL'
): Promise<void> {
  await db
    .update(sessions)
    .set({ revokedAt: new Date(), revokeReason: reason })
    .where(and(eq(sessions.rucAccountId, rucAccountId), isNull(sessions.revokedAt)));
}

// --- Structured Retenciones (07) ---

export async function listRetencionesByAccount(rucAccountId: number, direccion?: 'EMITIDA' | 'RECIBIDA') {
  const condition = direccion
    ? and(eq(comprobanteRetenciones.rucAccountId, rucAccountId), eq(comprobanteRetenciones.direccion, direccion))
    : eq(comprobanteRetenciones.rucAccountId, rucAccountId);

  const rows = await db
    .select()
    .from(comprobanteRetenciones)
    .where(condition)
    .orderBy(desc(comprobanteRetenciones.createdAt), desc(comprobanteRetenciones.id))
    .limit(200);

  return rows.map((r) => ({
    ...r,
    baseImponible: Number(r.baseImponible),
    porcentajeRetener: Number(r.porcentajeRetener),
    valorRetenido: Number(r.valorRetenido),
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function createRetencionEmitida(
  rucAccountId: number,
  input: {
    estab: string;
    ptoEmi: string;
    ambiente: '1' | '2';
    fechaEmision: string;
    identificacionSujeto: string;
    razonSocialSujeto: string;
    codDocSustento: string;
    numDocSustento: string;
    fechaEmisionSustento: string;
    detalles: {
      codigoImpuesto: '1' | '2' | '6';
      codigoRetencion: string;
      baseImponible: number;
      porcentajeRetener: number;
    }[];
  }
) {
  const [account] = await db
    .select()
    .from(rucAccounts)
    .where(eq(rucAccounts.id, rucAccountId))
    .limit(1);
  if (!account) throw new Error('ACCOUNT_NOT_FOUND');

  const fechaIso = parseSafeDateISO(input.fechaEmision) || new Date().toISOString().slice(0, 10);
  const sustIso = parseSafeDateISO(input.fechaEmisionSustento) || fechaIso;
  const periodoFiscal = normalizePeriodoFiscalFromDate(fechaIso) || `${fechaIso.slice(5, 7)}/${fechaIso.slice(0, 4)}`;

  return db.transaction(async (tx) => {
    const seq = await allocateNextSequential(
      rucAccountId,
      {
        estab: input.estab,
        ptoEmi: input.ptoEmi,
        tipoDocumento: '07',
        ambiente: input.ambiente,
      },
      tx
    );
    const claveAcceso = generateClaveAcceso49({
      fechaEmisionISO: fechaIso,
      tipoDocumento: '07',
      ruc: account.ruc,
      ambiente: input.ambiente,
      estab: seq.estab,
      ptoEmi: seq.ptoEmi,
      secuencial: seq.secuencialNumber,
    });
    const totalRetenido = input.detalles.reduce(
      (sum, d) => sum + Number(((d.baseImponible * d.porcentajeRetener) / 100).toFixed(2)),
      0
    );

    const extId = `ret-${seq.ambiente}-${seq.numeroCompleto}`;
    const [comp] = await tx
      .insert(comprobantes)
      .values({
        rucAccountId,
        externalId: extId,
        tipoDocumento: '07',
        numeroCompleto: seq.numeroCompleto,
        fechaEmision: fechaIso,
        estado: 'RECIBIDA',
        ambiente: seq.ambiente,
        estab: seq.estab,
        ptoEmi: seq.ptoEmi,
        secuencial: seq.secuencial,
        claveAcceso,
        fechaEmisionDt: fechaIso,
        estadoSri: 'RECIBIDA',
        subtotalNoIva: '0.00',
        subtotalIva: '0.00',
        montoIva: '0.00',
        total: toNumericString(totalRetenido, 2),
        estadoPago: 'PENDIENTE',
        docModificadoNum: input.numDocSustento.slice(0, 17),
        payload: {
          id: extId,
          tipoDocumento: '01',
          estado: 'REGISTRADO',
          ambiente: seq.ambiente,
          tipoEmision: '1',
          estab: seq.estab,
          ptoEmi: seq.ptoEmi,
          secuencial: seq.secuencial,
          numeroCompleto: seq.numeroCompleto,
          claveAcceso,
          numeroAutorizacion: '',
          fechaEmision: fechaIso,
          fechaVencimiento: fechaIso,
          fechaAutorizacionISO: '',
          emisor: {
            razonSocial: account.razonSocial,
            nombreComercial: account.nombreComercial,
            ruc: account.ruc,
            dirMatriz: account.issuerConfig.dirMatriz,
            dirEstablecimiento: account.issuerConfig.dirEstablecimiento,
            obligadoContabilidad: account.issuerConfig.obligadoContabilidad,
            contribuyenteEspecial: account.issuerConfig.contribuyenteEspecial,
            agenteRetencion: account.issuerConfig.agenteRetencion,
            contribuyenteRimpe: account.issuerConfig.contribuyenteRimpe,
            sitioWeb: account.issuerConfig.sitioWeb,
            logoDataUrl: '',
          },
          comprador: {
            tipoIdentificacion: input.identificacionSujeto.length === 13 ? '04' : '05',
            identificacion: input.identificacionSujeto,
            razonSocial: input.razonSocialSujeto,
            direccion: '',
            telefono: '',
            celular: '',
            email: '',
            provincia: '',
            ciudad: '',
            plaza: '',
            lugar: '',
          },
          formaPagoEtiqueta: 'RETENCIÓN',
          pagos: [],
          items: [],
          propina: 0,
          totales: {
            subtotalIva15: 0,
            subtotalIva12: 0,
            subtotalIva5: 0,
            subtotalIva0: 0,
            subtotalNoObjeto: 0,
            subtotalExento: 0,
            totalSinImpuestos: 0,
            totalDescuento: 0,
            totalIce: 0,
            iva15: 0,
            iva12: 0,
            iva5: 0,
            totalIva: 0,
            propina: 0,
            importeTotal: totalRetenido,
            impuestosAgrupados: [],
          },
          camposAdicionales: [{ nombre: 'TIPO_REAL', valor: 'RETENCION_07' }],
          createdAt: new Date().toISOString(),
        },
      })
      .returning();

    const sustCodDoc = onlyDigits(input.codDocSustento).padStart(2, '0').slice(-2) || '01';
    const sustNumDoc = input.numDocSustento.slice(0, 17);
    const seenRetKeys = new Set<string>();
    const retInsertValues: (typeof comprobanteRetenciones.$inferInsert)[] = [];
    for (const d of input.detalles) {
      const codRet = d.codigoRetencion.slice(0, 10);
      const baseStr = toNumericString(d.baseImponible, 2);
      const pctStr = toNumericString(d.porcentajeRetener, 2);
      const valStr = toNumericString((d.baseImponible * d.porcentajeRetener) / 100, 2);
      const dedupeKey = [
        rucAccountId,
        'EMITIDA',
        claveAcceso,
        d.codigoImpuesto,
        codRet,
        sustNumDoc,
        baseStr,
        valStr,
      ].join('|');
      if (seenRetKeys.has(dedupeKey)) continue;
      seenRetKeys.add(dedupeKey);
      retInsertValues.push({
        rucAccountId,
        direccion: 'EMITIDA' as const,
        comprobanteId: comp.id,
        recibidoId: null,
        claveAcceso,
        codigoImpuesto: d.codigoImpuesto,
        codigoRetencion: codRet,
        baseImponible: baseStr,
        porcentajeRetener: pctStr,
        valorRetenido: valStr,
        codDocSustento: sustCodDoc,
        numDocSustento: sustNumDoc,
        fechaEmisionSustento: sustIso,
        periodoFiscal,
      });
    }

    const rows =
      retInsertValues.length > 0
        ? await tx
            .insert(comprobanteRetenciones)
            .values(retInsertValues)
            .onConflictDoNothing()
            .returning()
        : [];

    await enqueueSriJob(
      {
        rucAccountId,
        entidadTipo: 'RETENCION',
        entidadId: comp.id,
        ambiente: seq.ambiente,
        claveAcceso,
        accion: 'RECEPCION',
      },
      tx
    );

    return {
      comprobanteId: comp.id,
      numeroCompleto: seq.numeroCompleto,
      claveAcceso,
      totalRetenido,
      detalles: rows.map((r) => ({
        ...r,
        baseImponible: Number(r.baseImponible),
        porcentajeRetener: Number(r.porcentajeRetener),
        valorRetenido: Number(r.valorRetenido),
      })),
    };
  });
}

// --- Structured Guías de Remisión (06) ---

export async function listGuiasRemision(rucAccountId: number) {
  const guias = await db
    .select()
    .from(guiasRemision)
    .where(eq(guiasRemision.rucAccountId, rucAccountId))
    .orderBy(desc(guiasRemision.createdAt), desc(guiasRemision.id))
    .limit(100);

  if (guias.length === 0) return [];
  const ids = guias.map((g) => g.id);
  const detalles = await db
    .select()
    .from(guiaRemisionDetalles)
    .where(
      and(
        eq(guiaRemisionDetalles.rucAccountId, rucAccountId),
        inArray(guiaRemisionDetalles.guiaId, ids)
      )
    );

  const detByGuia = new Map<number, typeof detalles>();
  for (const d of detalles) {
    const arr = detByGuia.get(d.guiaId) || [];
    arr.push(d);
    detByGuia.set(d.guiaId, arr);
  }

  return guias.map((g) => ({
    ...g,
    numeroCompleto: `${g.estab}-${g.ptoEmi}-${g.secuencial}`,
    createdAt: g.createdAt.toISOString(),
    fechaAutorizacion: g.fechaAutorizacion ? g.fechaAutorizacion.toISOString() : null,
    detalles: (detByGuia.get(g.id) || []).map((d) => ({
      ...d,
      cantidad: Number(d.cantidad),
    })),
  }));
}

export async function createGuiaRemision(
  rucAccountId: number,
  input: {
    estab: string;
    ptoEmi: string;
    ambiente: '1' | '2';
    dirPartida: string;
    razonSocialTransp: string;
    tipoIdTransp: string;
    idTransportista: string;
    placa: string;
    fechaIniTransporte: string;
    fechaFinTransporte: string;
    identificacionDest: string;
    razonSocialDest: string;
    dirDestinatario: string;
    motivoTraslado: string;
    codDocSustento?: string;
    numDocSustento?: string;
    fechaEmisionSustento?: string;
    ruta?: string;
    detalles: {
      codigoInterno: string;
      codigoAdicional?: string;
      descripcion: string;
      cantidad: number;
    }[];
  }
) {
  const [account] = await db
    .select()
    .from(rucAccounts)
    .where(eq(rucAccounts.id, rucAccountId))
    .limit(1);
  if (!account) throw new Error('ACCOUNT_NOT_FOUND');

  const iniIso = parseSafeDateISO(input.fechaIniTransporte) || new Date().toISOString().slice(0, 10);
  const finIso = parseSafeDateISO(input.fechaFinTransporte) || iniIso;
  if (finIso < iniIso) {
    throw new Error('INVALID_DATES');
  }

  return db.transaction(async (tx) => {
    const seq = await allocateNextSequential(
      rucAccountId,
      {
        estab: input.estab,
        ptoEmi: input.ptoEmi,
        tipoDocumento: '06',
        ambiente: input.ambiente,
      },
      tx
    );
    const claveAcceso = generateClaveAcceso49({
      fechaEmisionISO: iniIso,
      tipoDocumento: '06',
      ruc: account.ruc,
      ambiente: input.ambiente,
      estab: seq.estab,
      ptoEmi: seq.ptoEmi,
      secuencial: seq.secuencialNumber,
    });

    const [guia] = await tx
      .insert(guiasRemision)
      .values({
        rucAccountId,
        ambiente: seq.ambiente,
        estab: seq.estab,
        ptoEmi: seq.ptoEmi,
        secuencial: seq.secuencial,
        claveAcceso: normalizeClave49OrNull(claveAcceso),
        estadoSri: 'RECIBIDA',
        dirPartida: input.dirPartida.trim(),
        razonSocialTransp: input.razonSocialTransp.trim().toUpperCase(),
        tipoIdTransp: onlyDigits(input.tipoIdTransp).padStart(2, '0').slice(-2) || '04',
        idTransportista: input.idTransportista.trim(),
        placa: input.placa.trim().toUpperCase(),
        fechaIniTransporte: iniIso,
        fechaFinTransporte: finIso,
        identificacionDest: input.identificacionDest.trim(),
        razonSocialDest: input.razonSocialDest.trim().toUpperCase(),
        dirDestinatario: input.dirDestinatario.trim(),
        motivoTraslado: input.motivoTraslado.trim(),
        codDocSustento: input.codDocSustento
          ? onlyDigits(input.codDocSustento).padStart(2, '0').slice(-2)
          : null,
        numDocSustento: input.numDocSustento ? input.numDocSustento.slice(0, 17) : null,
        fechaEmisionSustento: parseSafeDateISO(input.fechaEmisionSustento),
        ruta: input.ruta ? input.ruta.trim() : null,
      })
      .returning();

    const dets = await tx
      .insert(guiaRemisionDetalles)
      .values(
        input.detalles.map((d) => ({
          rucAccountId,
          guiaId: guia.id,
          codigoInterno: d.codigoInterno.trim(),
          codigoAdicional: d.codigoAdicional?.trim() || null,
          descripcion: d.descripcion.trim(),
          cantidad: toNumericString(Math.max(d.cantidad, 0.0001), 4),
        }))
      )
      .returning();

    await enqueueSriJob(
      {
        rucAccountId,
        entidadTipo: 'GUIA_REMISION',
        entidadId: guia.id,
        ambiente: seq.ambiente,
        claveAcceso,
        accion: 'RECEPCION',
      },
      tx
    );

    return {
      ...guia,
      numeroCompleto: seq.numeroCompleto,
      createdAt: guia.createdAt.toISOString(),
      detalles: dets.map((d) => ({ ...d, cantidad: Number(d.cantidad) })),
    };
  });
}

// Keep TypeScript happy about lte import if needed for cleanup utilities
export async function pruneExpiredSessions(): Promise<void> {
  await db
    .delete(sessions)
    .where(and(lte(sessions.expiresAt, new Date(Date.now() - 1000 * 60 * 60 * 24 * 7))));
}
