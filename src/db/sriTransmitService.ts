import { and, eq } from 'drizzle-orm';
import { db } from './index.ts';
import { comprobantes, p12Vault, sriJobs, type SriJobEntidad } from './schema.ts';
import { decryptVaultSecret } from '../lib/authCrypto.ts';
import { signSriXmlXadesBes } from '../lib/sriXadesSigner.ts';
import {
  buildAutorizacionEnvelopeXml,
  queryAutorizacionSri,
  transmitAndAuthorizeSri,
  type SriSoapMessage,
} from '../lib/sriSoapClient.ts';
import { generateComprobanteInnerXml } from '../utils/sriXml.ts';
import { enqueueSriJob, recordAuditEvent } from './erpRepository.ts';
import type { Comprobante } from '../types/sri.ts';
import { parseSafeTimestamp } from '../lib/sriValidators.ts';

export interface TransmitComprobanteResult {
  ok: true;
  comprobante: Comprobante;
  estadoSri: 'AUTORIZADA' | 'NO_AUTORIZADA' | 'DEVUELTA' | 'RECIBIDA';
  mensajes: SriSoapMessage[];
  signerSubject?: string;
}

export interface TransmitComprobanteError {
  ok: false;
  status: number;
  error: string;
}

async function loadDecryptedP12ForAccount(
  rucAccountId: number
): Promise<
  | { ok: true; p12Base64: string; p12Password: string; expiresSoonDays: number | null }
  | TransmitComprobanteError
> {
  const rows = await db
    .select({
      p12Ciphertext: p12Vault.p12Ciphertext,
      p12Iv: p12Vault.p12Iv,
      p12Tag: p12Vault.p12Tag,
      passwordCiphertext: p12Vault.passwordCiphertext,
      passwordIv: p12Vault.passwordIv,
      passwordTag: p12Vault.passwordTag,
      certNotAfter: p12Vault.certNotAfter,
    })
    .from(p12Vault)
    .where(eq(p12Vault.rucAccountId, rucAccountId))
    .limit(1);

  if (rows.length === 0) {
    return {
      ok: false,
      status: 400,
      error:
        'Aún no has subido tu firma electrónica (.p12) con contraseña. Ve a Configuración → Firma electrónica (.p12) para cargarla.',
    };
  }

  const row = rows[0];
  let expiresSoonDays: number | null = null;
  if (row.certNotAfter) {
    const daysLeft = Math.ceil((row.certNotAfter.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
    if (daysLeft <= 0) {
      return {
        ok: false,
        status: 400,
        error: `Tu firma electrónica (.p12) caducó el ${row.certNotAfter.toISOString().slice(0, 10)}. Renuévala en Configuración → Firma electrónica (.p12).`,
      };
    }
    if (daysLeft <= 30) expiresSoonDays = daysLeft;
  }
  try {
    const p12Base64 = decryptVaultSecret({
      ciphertext: row.p12Ciphertext,
      iv: row.p12Iv,
      tag: row.p12Tag,
    });
    const p12Password = decryptVaultSecret({
      ciphertext: row.passwordCiphertext,
      iv: row.passwordIv,
      tag: row.passwordTag,
    });
    return { ok: true, p12Base64, p12Password, expiresSoonDays };
  } catch {
    return {
      ok: false,
      status: 400,
      error:
        'No se pudo descifrar tu firma .p12 guardada. Por seguridad, vuelve a subir tu archivo .p12 y su contraseña en Configuración.',
    };
  }
}

async function findComprobanteRow(rucAccountId: number, externalId: string) {
  const [row] = await db
    .select()
    .from(comprobantes)
    .where(
      and(eq(comprobantes.rucAccountId, rucAccountId), eq(comprobantes.externalId, externalId))
    )
    .limit(1);
  return row ?? null;
}

async function upsertSriJobStatus(params: {
  rucAccountId: number;
  entidadTipo: SriJobEntidad;
  entidadId: number;
  claveAcceso: string;
  ambiente: '1' | '2';
  estadoSri: 'AUTORIZADA' | 'NO_AUTORIZADA' | 'DEVUELTA' | 'RECIBIDA';
  mensajes: SriSoapMessage[];
}) {
  const job = await enqueueSriJob({
    rucAccountId: params.rucAccountId,
    entidadTipo: params.entidadTipo,
    entidadId: params.entidadId,
    claveAcceso: params.claveAcceso,
    ambiente: params.ambiente,
    accion:
      params.estadoSri === 'AUTORIZADA' || params.estadoSri === 'NO_AUTORIZADA'
        ? 'AUTORIZACION'
        : 'RECEPCION',
    idempotencyKey: `${params.entidadTipo}:${params.claveAcceso}:${params.ambiente}`,
  });
  if (!job) return;
  if (job.estado === 'COMPLETED') return;

  const jobEstado =
    params.estadoSri === 'AUTORIZADA'
      ? 'COMPLETED'
      : params.estadoSri === 'NO_AUTORIZADA' || params.estadoSri === 'DEVUELTA'
      ? 'DEAD_LETTER'
      : 'RETRYING';
  const errCode = params.mensajes[0]?.identificador
    ? String(params.mensajes[0].identificador).slice(0, 64)
    : null;
  const errSummary =
    params.mensajes
      .map((m) => [m.identificador, m.mensaje, m.informacionAdicional].filter(Boolean).join(': '))
      .join(' | ')
      .slice(0, 1000) || null;

  await db
    .update(sriJobs)
    .set({
      estado: jobEstado,
      intentos: Math.min((job.intentos || 0) + 1, job.maxIntentos || 8),
      lockedAt: null,
      lockedBy: null,
      ultimoCodigoError: params.estadoSri === 'AUTORIZADA' ? null : errCode,
      ultimoMensajeError: params.estadoSri === 'AUTORIZADA' ? null : errSummary,
      deadLetterAt: jobEstado === 'DEAD_LETTER' ? new Date() : null,
      deadLetterReason: jobEstado === 'DEAD_LETTER' ? errSummary || params.estadoSri : null,
      resolvedAt: jobEstado === 'COMPLETED' ? new Date() : job.resolvedAt,
      nextRetryAt:
        jobEstado === 'RETRYING' ? new Date(Date.now() + 2 * 60 * 1000) : new Date(),
      updatedAt: new Date(),
    })
    .where(and(eq(sriJobs.id, job.id), eq(sriJobs.rucAccountId, params.rucAccountId)));
}

/**
 * Signs a stored comprobante (Factura 01 / Nota de Crédito 04) with the account's .p12 certificate
 * strictly in server memory, sends it to the official SRI Ecuador SOAP web service (Pruebas or
 * Producción according to doc.ambiente), and persists the real authorization status & messages.
 */
export async function transmitComprobanteToSri(params: {
  rucAccountId: number;
  externalId: string;
}): Promise<TransmitComprobanteResult | TransmitComprobanteError> {
  const row = await findComprobanteRow(params.rucAccountId, params.externalId);
  if (!row || !row.payload) {
    return {
      ok: false,
      status: 404,
      error: 'No se encontró el comprobante en el servidor. Espera unos segundos a que se sincronice e intenta nuevamente.',
    };
  }

  const doc = row.payload;
  if (doc.estado === 'ANULADO') {
    return {
      ok: false,
      status: 400,
      error: 'Este comprobante está anulado localmente y no puede enviarse al SRI.',
    };
  }
  if (doc.estado === 'AUTORIZADO' && doc.sriEstado === 'AUTORIZADA') {
    return {
      ok: true,
      comprobante: doc,
      estadoSri: 'AUTORIZADA',
      mensajes: doc.sriMensajes || [],
    };
  }

  const p12 = await loadDecryptedP12ForAccount(params.rucAccountId);
  if (!p12.ok) return p12;

  const unsignedXml = generateComprobanteInnerXml(doc);
  const signed = signSriXmlXadesBes({
    xml: unsignedXml,
    p12Base64: p12.p12Base64,
    p12Password: p12.p12Password,
  });
  if (!signed.ok) {
    return { ok: false, status: 400, error: signed.error };
  }

  const ambiente: '1' | '2' = doc.ambiente === '2' ? '2' : '1';
  const outcome = await transmitAndAuthorizeSri({
    ambiente,
    claveAcceso: doc.claveAcceso,
    signedXml: signed.signedXml,
  });

  const nowIso = new Date().toISOString();
  const updatedDoc: Comprobante = {
    ...doc,
    estado: outcome.estadoLocal === 'AUTORIZADO' ? 'AUTORIZADO' : doc.estado,
    numeroAutorizacion: outcome.numeroAutorizacion || doc.numeroAutorizacion,
    fechaAutorizacionISO: outcome.fechaAutorizacion || doc.fechaAutorizacionISO,
    sriEstado: outcome.estadoSri,
    sriMensajes: outcome.mensajes,
    sriUltimoIntentoISO: nowIso,
    sriXmlFirmado: outcome.xmlFirmado,
    ...(outcome.xmlAutorizado ? { sriXmlAutorizado: outcome.xmlAutorizado } : {}),
  };

  await db
    .update(comprobantes)
    .set({
      estado: updatedDoc.estado,
      estadoSri: outcome.estadoSri,
      numeroAutorizacion: updatedDoc.numeroAutorizacion
        ? updatedDoc.numeroAutorizacion.slice(0, 49)
        : null,
      fechaAutorizacion: parseSafeTimestamp(updatedDoc.fechaAutorizacionISO),
      payload: updatedDoc,
      updatedAt: new Date(),
    })
    .where(and(eq(comprobantes.id, row.id), eq(comprobantes.rucAccountId, params.rucAccountId)));

  await recordAuditEvent({
    rucAccountId: params.rucAccountId,
    tabla: 'comprobantes',
    registroId: row.externalId,
    accion: 'SIGN',
    despues: {
      estadoSri: outcome.estadoSri,
      claveAcceso: doc.claveAcceso,
      ambiente,
      certExpiringSoonDays: p12.expiresSoonDays,
    },
  });

  await upsertSriJobStatus({
    rucAccountId: params.rucAccountId,
    entidadTipo: 'COMPROBANTE',
    entidadId: row.id,
    claveAcceso: doc.claveAcceso,
    ambiente,
    estadoSri: outcome.estadoSri,
    mensajes: outcome.mensajes,
  });

  return {
    ok: true,
    comprobante: updatedDoc,
    estadoSri: outcome.estadoSri,
    mensajes: outcome.mensajes,
    signerSubject: signed.signerSubject,
  };
}

/**
 * Checks an existing comprobante's authorization directly in SRI Ecuador without re-sending XML.
 */
export async function refreshComprobanteAuthorizationFromSri(params: {
  rucAccountId: number;
  externalId: string;
}): Promise<TransmitComprobanteResult | TransmitComprobanteError> {
  const row = await findComprobanteRow(params.rucAccountId, params.externalId);
  if (!row || !row.payload) {
    return { ok: false, status: 404, error: 'No se encontró el comprobante en el servidor.' };
  }

  const doc = row.payload;
  const ambiente: '1' | '2' = doc.ambiente === '2' ? '2' : '1';
  const ambienteLabel: 'PRUEBAS' | 'PRODUCCION' = ambiente === '2' ? 'PRODUCCION' : 'PRUEBAS';

  const aut = await queryAutorizacionSri(ambiente, doc.claveAcceso);
  if (aut.estado === 'ERROR_CONEXION') {
    return {
      ok: false,
      status: 502,
      error:
        aut.mensajes[0]?.mensaje || 'No se pudo conectar con el servicio de autorización del SRI.',
    };
  }

  const nextEstadoSri: 'AUTORIZADA' | 'NO_AUTORIZADA' | 'RECIBIDA' =
    aut.estado === 'AUTORIZADO'
      ? 'AUTORIZADA'
      : aut.estado === 'NO AUTORIZADO'
      ? 'NO_AUTORIZADA'
      : 'RECIBIDA';

  const updatedDoc: Comprobante = {
    ...doc,
    estado: aut.estado === 'AUTORIZADO' ? 'AUTORIZADO' : doc.estado,
    numeroAutorizacion: aut.numeroAutorizacion || doc.numeroAutorizacion,
    fechaAutorizacionISO: aut.fechaAutorizacion || doc.fechaAutorizacionISO,
    sriEstado: nextEstadoSri,
    sriMensajes: aut.mensajes,
    sriUltimoIntentoISO: new Date().toISOString(),
    ...(aut.estado === 'AUTORIZADO'
      ? {
          sriXmlAutorizado: buildAutorizacionEnvelopeXml({
            estado: 'AUTORIZADO',
            numeroAutorizacion: aut.numeroAutorizacion || doc.claveAcceso,
            fechaAutorizacion: aut.fechaAutorizacion || new Date().toISOString(),
            ambiente: ambienteLabel,
            signedXml: aut.comprobanteXml || doc.sriXmlFirmado || generateComprobanteInnerXml(doc),
            mensajes: aut.mensajes,
          }),
        }
      : {}),
  };

  await db
    .update(comprobantes)
    .set({
      estado: updatedDoc.estado,
      estadoSri: nextEstadoSri,
      numeroAutorizacion: updatedDoc.numeroAutorizacion
        ? updatedDoc.numeroAutorizacion.slice(0, 49)
        : null,
      fechaAutorizacion: parseSafeTimestamp(updatedDoc.fechaAutorizacionISO),
      payload: updatedDoc,
      updatedAt: new Date(),
    })
    .where(and(eq(comprobantes.id, row.id), eq(comprobantes.rucAccountId, params.rucAccountId)));

  await upsertSriJobStatus({
    rucAccountId: params.rucAccountId,
    entidadTipo: 'COMPROBANTE',
    entidadId: row.id,
    claveAcceso: doc.claveAcceso,
    ambiente,
    estadoSri: nextEstadoSri,
    mensajes: aut.mensajes,
  });

  return {
    ok: true,
    comprobante: updatedDoc,
    estadoSri: nextEstadoSri,
    mensajes: aut.mensajes,
  };
}
