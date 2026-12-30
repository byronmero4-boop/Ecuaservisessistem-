import { and, eq } from 'drizzle-orm';
import { db } from './index.ts';
import { comprobanteRetenciones, comprobantes, recibidos } from './schema.ts';
import { isValidCedulaEcuador, onlyDigits, validateRucEcuador } from '../lib/sriValidators.ts';

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export interface FiscalValidationIssue {
  severidad: 'ERROR' | 'ADVERTENCIA';
  modulo: 'ATS' | 'F103' | 'F104' | 'CONCILIACION';
  documento: string;
  campo: string;
  mensaje: string;
}

const VALID_SUSTENTOS = new Set(['00', '01', '02', '03', '04', '05', '06', '07', '08', '09', '10']);

/**
 * Validates ATS, F103 (Retenciones en la fuente IR), and F104 (IVA) readiness
 * for a given tenant & period (YYYY-MM), plus reconciles XML SRI vs. retenciones table.
 */
export async function validateFiscalComplianceForPeriod(
  rucAccountId: number,
  periodoClave: string // YYYY-MM
) {
  const cleanPeriodo = /^\d{4}-(0[1-9]|1[0-2])$/.test(periodoClave)
    ? periodoClave
    : new Date().toISOString().slice(0, 7);
  const periodoFiscalSlash = `${cleanPeriodo.slice(5, 7)}/${cleanPeriodo.slice(0, 4)}`; // MM/YYYY

  const [compRows, recRows, retRows] = await Promise.all([
    db.select().from(comprobantes).where(eq(comprobantes.rucAccountId, rucAccountId)),
    db.select().from(recibidos).where(eq(recibidos.rucAccountId, rucAccountId)),
    db
      .select()
      .from(comprobanteRetenciones)
      .where(and(eq(comprobanteRetenciones.rucAccountId, rucAccountId))),
  ]);

  const issues: FiscalValidationIssue[] = [];

  const ventasMes = compRows.filter((c) => {
    const f = c.fechaEmisionDt || c.fechaEmision.slice(0, 10);
    return f.startsWith(cleanPeriodo) && c.estadoSri !== 'ANULADA';
  });

  const comprasMes = recRows.filter((r) => {
    const f = r.fechaEmisionDt || r.fechaEmision.slice(0, 10);
    return f.startsWith(cleanPeriodo) && r.estadoSri !== 'ANULADA';
  });

  const retsMes = retRows.filter((rt) => rt.periodoFiscal === periodoFiscalSlash);

  // 1) Validar compras para ATS
  for (const rc of comprasMes) {
    if (['01', '02', '03', '04', '05'].includes(rc.tipo)) {
      const idNum = onlyDigits(rc.rucEmisor || '');
      if (idNum.length === 13) {
        if (!validateRucEcuador(idNum).valid) {
          issues.push({
            severidad: 'ADVERTENCIA',
            modulo: 'ATS',
            documento: rc.numeroComprobante,
            campo: 'rucEmisor',
            mensaje: `RUC emisor ${idNum} no supera validación módulo 11.`,
          });
        }
      } else if (idNum.length === 10) {
        if (!isValidCedulaEcuador(idNum)) {
          issues.push({
            severidad: 'ERROR',
            modulo: 'ATS',
            documento: rc.numeroComprobante,
            campo: 'rucEmisor',
            mensaje: `Cédula ${idNum} inválida (módulo 10).`,
          });
        }
      } else {
        issues.push({
          severidad: 'ERROR',
          modulo: 'ATS',
          documento: rc.numeroComprobante,
          campo: 'rucEmisor',
          mensaje: 'Identificación de emisor ausente o longitud inválida para ATS.',
        });
      }

      const sustento = (rc.sustentoTributario || rc.payload?.sustentoTributario || '').trim();
      if (!sustento || !VALID_SUSTENTOS.has(sustento)) {
        issues.push({
          severidad: 'ERROR',
          modulo: 'ATS',
          documento: rc.numeroComprobante,
          campo: 'sustentoTributario',
          mensaje: `Sustento tributario "${sustento || 'vacío'}" inválido. Debe estar entre 01-10 (o 00).`,
        });
      }

      if ((rc.tipo === '04' || rc.tipo === '05') && !rc.numDocModificado) {
        issues.push({
          severidad: 'ERROR',
          modulo: 'ATS',
          documento: rc.numeroComprobante,
          campo: 'doc_modificado_num',
          mensaje: `Nota de ${rc.tipo === '04' ? 'crédito' : 'débito'} sin número de documento modificado (001-001-000000001).`,
        });
      }
    }
  }

  // 2) Validar ventas para ATS / F104
  for (const v of ventasMes) {
    const idComp = onlyDigits(v.payload?.comprador?.identificacion || '');
    if (idComp && idComp !== '9999999999999') {
      if (idComp.length === 10 && !isValidCedulaEcuador(idComp)) {
        issues.push({
          severidad: 'ERROR',
          modulo: 'ATS',
          documento: v.numeroCompleto,
          campo: 'comprador.identificacion',
          mensaje: `Cédula de cliente ${idComp} inválida (módulo 10).`,
        });
      } else if (idComp.length === 13 && !validateRucEcuador(idComp).valid) {
        issues.push({
          severidad: 'ADVERTENCIA',
          modulo: 'ATS',
          documento: v.numeroCompleto,
          campo: 'comprador.identificacion',
          mensaje: `RUC de cliente ${idComp} no supera módulo 11.`,
        });
      }
    }
    if (v.tipoDocumento === '04' && !v.docModificadoNum) {
      issues.push({
        severidad: 'ERROR',
        modulo: 'ATS',
        documento: v.numeroCompleto,
        campo: 'doc_modificado_num',
        mensaje: 'Nota de crédito emitida sin documento modificado.',
      });
    }
  }

  // 3) Resumen F103 (Retenciones emitidas en la fuente IR) y F104 (IVA)
  const f103Map = new Map<string, { codigoRetencion: string; baseImponible: number; valorRetenido: number; cantidad: number }>();
  let totalRetRentaEmitida = 0;
  let totalRetIvaEmitida = 0;
  let totalRetRentaRecibida = 0;
  let totalRetIvaRecibida = 0;

  for (const rt of retsMes) {
    if (rt.periodoFiscal && !/^(0[1-9]|1[0-2])\/\d{4}$/.test(rt.periodoFiscal)) {
      issues.push({
        severidad: 'ERROR',
        modulo: 'F103',
        documento: rt.numDocSustento || String(rt.id),
        campo: 'periodo_fiscal',
        mensaje: `Periodo fiscal "${rt.periodoFiscal}" inválido.`,
      });
    }
    const base = Number(rt.baseImponible || 0);
    const val = Number(rt.valorRetenido || 0);
    if (rt.direccion === 'EMITIDA') {
      if (rt.codigoImpuesto === '1') {
        totalRetRentaEmitida = round2(totalRetRentaEmitida + val);
        const cur = f103Map.get(rt.codigoRetencion) || {
          codigoRetencion: rt.codigoRetencion,
          baseImponible: 0,
          valorRetenido: 0,
          cantidad: 0,
        };
        cur.baseImponible = round2(cur.baseImponible + base);
        cur.valorRetenido = round2(cur.valorRetenido + val);
        cur.cantidad += 1;
        f103Map.set(rt.codigoRetencion, cur);
      } else if (rt.codigoImpuesto === '2') {
        totalRetIvaEmitida = round2(totalRetIvaEmitida + val);
      }
    } else {
      if (rt.codigoImpuesto === '1') totalRetRentaRecibida = round2(totalRetRentaRecibida + val);
      else if (rt.codigoImpuesto === '2') totalRetIvaRecibida = round2(totalRetIvaRecibida + val);
    }
  }

  // Conciliación XML SRI recibidos vs. tabla estructurada comprobante_retenciones
  const retXmlRenta = round2(
    comprasMes
      .filter((r) => r.tipo === '07')
      .reduce((s, r) => s + Number(r.payload?.valorRetencionRenta || 0), 0)
  );
  const retXmlIva = round2(
    comprasMes
      .filter((r) => r.tipo === '07')
      .reduce((s, r) => s + Number(r.payload?.valorRetencionIva || 0), 0)
  );
  const diffRetRenta = round2(retXmlRenta - totalRetRentaRecibida);
  const diffRetIva = round2(retXmlIva - totalRetIvaRecibida);

  if (Math.abs(diffRetRenta) > 0.02 || Math.abs(diffRetIva) > 0.02) {
    issues.push({
      severidad: 'ADVERTENCIA',
      modulo: 'CONCILIACION',
      documento: `PERIODO ${cleanPeriodo}`,
      campo: 'retenciones_xml_vs_tabla',
      mensaje: `Diferencia entre XML SRI y tabla retenciones: Renta=${diffRetRenta.toFixed(2)}, IVA=${diffRetIva.toFixed(2)}.`,
    });
  }

  // F104 quick summary
  const ventasBaseIva = round2(ventasMes.filter((v) => v.tipoDocumento === '01').reduce((s, v) => s + Number(v.subtotalIva), 0));
  const ventasBase0 = round2(ventasMes.filter((v) => v.tipoDocumento === '01').reduce((s, v) => s + Number(v.subtotalNoIva), 0));
  const ivaVentas = round2(ventasMes.filter((v) => v.tipoDocumento === '01').reduce((s, v) => s + Number(v.montoIva), 0));
  const ncIva = round2(ventasMes.filter((v) => v.tipoDocumento === '04').reduce((s, v) => s + Number(v.montoIva), 0));
  const comprasBaseIva = round2(comprasMes.filter((r) => ['01', '03'].includes(r.tipo)).reduce((s, r) => s + Number(r.subtotalIva), 0));
  const comprasBase0 = round2(comprasMes.filter((r) => ['01', '02', '03'].includes(r.tipo)).reduce((s, r) => s + Number(r.subtotalNoIva), 0));
  const ivaCompras = round2(comprasMes.filter((r) => ['01', '03'].includes(r.tipo)).reduce((s, r) => s + Number(r.montoIva), 0));

  const errores = issues.filter((i) => i.severidad === 'ERROR').length;
  const advertencias = issues.filter((i) => i.severidad === 'ADVERTENCIA').length;

  return {
    periodoClave: cleanPeriodo,
    periodoFiscalSlash,
    aptoParaExportarAts: errores === 0,
    errores,
    advertencias,
    issues,
    f103: {
      totalRetRentaEmitida,
      totalRetIvaEmitida,
      casilleros: Array.from(f103Map.values()).sort((a, b) => a.codigoRetencion.localeCompare(b.codigoRetencion)),
    },
    f104Resumen: {
      ventasBaseIva,
      ventasBase0,
      ivaVentasNeto: round2(ivaVentas - ncIva),
      comprasBaseIva,
      comprasBase0,
      ivaCompras,
      retencionesIvaRecibidas: totalRetIvaRecibida,
      retencionesRentaRecibidas: totalRetRentaRecibida,
      ivaAPagarEstimado: round2(Math.max(ivaVentas - ncIva - ivaCompras - totalRetIvaRecibida, 0)),
    },
    conciliacionXmlVsLibros: {
      retXmlRenta,
      retTablaRenta: totalRetRentaRecibida,
      diffRetRenta,
      retXmlIva,
      retTablaIva: totalRetIvaRecibida,
      diffRetIva,
      cuadrado: Math.abs(diffRetRenta) <= 0.02 && Math.abs(diffRetIva) <= 0.02,
    },
  };
}
