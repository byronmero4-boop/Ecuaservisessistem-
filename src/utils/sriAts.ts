import { Comprobante, ComprobanteRecibido, IssuerConfig } from '../types/sri';
import { downloadTextFile, isoToSriDate, normalizeEcuadorId, padLeft, round2 } from './sri';

export interface AtsCompraRow {
  codSustento: string;
  tpIdProv: '01' | '02' | '03';
  idProv: string;
  razonSocial: string;
  tipoComprobante: string;
  parteRel: 'NO';
  fechaRegistro: string; // DD/MM/YYYY
  establecimiento: string;
  puntoEmision: string;
  secuencial: string;
  fechaEmision: string; // DD/MM/YYYY
  autorizacion: string;
  baseNoGraIva: number;
  baseImponible: number; // 0%
  baseImpGrav: number; // 15% / 12% / 5%
  baseImpExe: number;
  montoIce: number;
  montoIva: number;
  formaPago: string;
  docModificado?: {
    tipo: '01';
    estab: string;
    ptoEmi: string;
    secuencial: string;
    autorizacion: string;
  };
}

export interface AtsVentaRow {
  tpIdCliente: '04' | '05' | '06' | '07' | '08';
  idCliente: string;
  razonSocial: string;
  parteRelVtas: 'NO' | null;
  tipoComprobante: '18' | '04'; // 18 = Factura electrónica, 04 = Nota de crédito
  tipoEmision: 'E';
  numeroComprobantes: number;
  baseNoGraIva: number;
  baseImponible: number; // 0%
  baseImpGrav: number; // 15% / 12% / 5%
  montoIva: number;
  montoIce: number;
  valorRetIva: number;
  valorRetRenta: number;
  formaPago: string;
}

export interface AtsAnuladoRow {
  tipoComprobante: '01' | '04';
  establecimiento: string;
  puntoEmision: string;
  secuencialInicio: string;
  secuencialFin: string;
  autorizacion: string;
}

export interface AtsData {
  year: number;
  month: number;
  monthStr: string;
  rucInformante: string;
  razonSocial: string;
  numEstabRuc: string;
  totalVentas: number;
  compras: AtsCompraRow[];
  ventas: AtsVentaRow[];
  anulados: AtsAnuladoRow[];
  xml: string;
  warnings: string[];
}

function escapeXml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Strips accents and disallowed symbols for strict SRI DIMM ATS header compatibility */
export function sanitizeAtsText(value: string): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9\s.,-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

function parseSerieParts(serie: string): { estab: string; ptoEmi: string; sec: string } {
  const m = String(serie || '').match(/^(\d{3})-(\d{3})-(\d{1,9})$/);
  if (m) {
    return { estab: m[1], ptoEmi: m[2], sec: m[3].padStart(9, '0') };
  }
  const digits = String(serie || '').replace(/\D/g, '');
  if (digits.length >= 15) {
    return {
      estab: digits.slice(0, 3),
      ptoEmi: digits.slice(3, 6),
      sec: digits.slice(6, 15).padStart(9, '0'),
    };
  }
  return { estab: '001', ptoEmi: '001', sec: padLeft(digits || '1', 9) };
}

function detectTpIdProv(ruc: string): '01' | '02' | '03' {
  const clean = ruc.replace(/\D/g, '');
  if (clean.length === 13) return '01';
  if (clean.length === 10) return '02';
  return '03';
}

export function buildAtsData(params: {
  issuer: IssuerConfig;
  comprobantes: Comprobante[];
  recibidos: ComprobanteRecibido[];
  year: number;
  month: number;
}): AtsData {
  const monthStr = String(params.month).padStart(2, '0');
  const lastDay = new Date(params.year, params.month, 0).getDate();
  const dateFrom = `${params.year}-${monthStr}-01`;
  const dateTo = `${params.year}-${monthStr}-${String(lastDay).padStart(2, '0')}`;
  const inMonth = (iso: string) => iso >= dateFrom && iso <= dateTo;

  const warnings: string[] = [];
  const rucInformante = params.issuer.ruc.replace(/\D/g, '').padStart(13, '0').slice(0, 13);
  const razonSocial = sanitizeAtsText(params.issuer.razonSocial);
  const numEstabRuc = padLeft(params.issuer.establecimiento || '001', 3);

  if (!/^\d{13}$/.test(params.issuer.ruc.trim())) {
    warnings.push('El RUC del emisor debe tener exactamente 13 dígitos en Configuración.');
  }

  // --- COMPRAS (01, 02, 03, 04, 05) ---
  const recCompras = params.recibidos
    .filter((r) => inMonth(r.fechaEmision))
    .filter(
      (r) =>
        r.tipo === '01' ||
        r.tipo === '02' ||
        r.tipo === '03' ||
        r.tipo === '04' ||
        r.tipo === '05'
    );

  let shortAuthCount = 0;
  const compras: AtsCompraRow[] = recCompras.map((r) => {
    const parts = parseSerieParts(r.numeroComprobante);
    const hasSplit = r.baseIva0 !== undefined || r.baseIvaGravada !== undefined;
    const isGrav = r.iva > 0;
    const baseImponible = hasSplit
      ? round2(r.baseIva0 || 0)
      : isGrav
        ? 0
        : round2(r.valorSinImpuestos);
    const baseImpGrav = hasSplit
      ? round2(r.baseIvaGravada || 0)
      : isGrav
        ? round2(r.valorSinImpuestos)
        : 0;
    const rawAuth = (r.numeroAutorizacion || r.claveAcceso || '').replace(/\D/g, '');
    const autorizacion = rawAuth.length >= 10 ? rawAuth.slice(0, 49) : '0000000000';
    if (rawAuth.length < 10) shortAuthCount++;

    const modRow =
      (r.tipo === '04' || r.tipo === '05') && r.numDocModificado
        ? (() => {
            const mp = parseSerieParts(r.numDocModificado);
            return {
              tipo: '01' as const,
              estab: mp.estab,
              ptoEmi: mp.ptoEmi,
              secuencial: mp.sec,
              autorizacion: autorizacion,
            };
          })()
        : undefined;

    return {
      codSustento: r.sustentoTributario || (r.tipo === '02' ? '02' : '01'),
      tpIdProv: detectTpIdProv(r.rucEmisor),
      idProv: r.rucEmisor.replace(/\D/g, '') || '9999999999999',
      razonSocial: r.razonSocialEmisor,
      tipoComprobante: r.tipo,
      parteRel: 'NO',
      fechaRegistro: isoToSriDate(r.fechaEmision),
      establecimiento: parts.estab,
      puntoEmision: parts.ptoEmi,
      secuencial: parts.sec,
      fechaEmision: isoToSriDate(r.fechaEmision),
      autorizacion,
      baseNoGraIva: 0,
      baseImponible,
      baseImpGrav,
      baseImpExe: 0,
      montoIce: 0,
      montoIva: round2(r.iva),
      formaPago: r.formaPago || '20',
      docModificado: modRow,
    };
  });

  if (shortAuthCount > 0) {
    warnings.push(
      `${shortAuthCount} ${shortAuthCount === 1 ? 'compra/nota no tiene' : 'compras/notas no tienen'} número de autorización de 10–49 dígitos (importa el XML o TXT oficial del SRI para completarlas).`
    );
  }

  // --- RETENCIONES RECIBIDAS DEL MES (para sumar en ventas por cliente) ---
  const retsMonth = params.recibidos.filter((r) => inMonth(r.fechaEmision) && r.tipo === '07');
  const retByClientRuc = new Map<string, { retIva: number; retRenta: number }>();
  for (const ret of retsMonth) {
    const key = ret.rucEmisor.replace(/\D/g, '');
    const cur = retByClientRuc.get(key) || { retIva: 0, retRenta: 0 };
    cur.retIva = round2(cur.retIva + ret.valorRetencionIva);
    cur.retRenta = round2(cur.retRenta + ret.valorRetencionRenta);
    retByClientRuc.set(key, cur);
  }

  // --- VENTAS AGRUPADAS POR CLIENTE Y TIPO DE COMPROBANTE ---
  const activeSales = params.comprobantes
    .filter((c) => c.estado !== 'ANULADO')
    .filter((c) => inMonth(c.fechaEmision));

  const salesGrouped = new Map<string, AtsVentaRow>();
  for (const c of activeSales) {
    const atsTipo: '18' | '04' = c.tipoDocumento === '01' ? '18' : '04';
    const normalizedId = normalizeEcuadorId(c.comprador.identificacion);
    const normalizedTipo =
      normalizedId === '9999999999999'
        ? '07'
        : /^\d{13}$/.test(normalizedId)
        ? '04'
        : /^\d{10}$/.test(normalizedId)
        ? '05'
        : c.comprador.tipoIdentificacion;
    const key = `${normalizedTipo}|${normalizedId}|${atsTipo}`;
    const existing = salesGrouped.get(key);
    const baseImpGrav = round2(
      c.totales.subtotalIva15 + c.totales.subtotalIva12 + c.totales.subtotalIva5
    );
    const baseImponible = round2(c.totales.subtotalIva0 + c.totales.subtotalExento);
    const baseNoGraIva = round2(c.totales.subtotalNoObjeto);
    const formaPago = c.pagos[0]?.formaPago || '20';

    if (existing) {
      existing.numeroComprobantes += 1;
      existing.baseNoGraIva = round2(existing.baseNoGraIva + baseNoGraIva);
      existing.baseImponible = round2(existing.baseImponible + baseImponible);
      existing.baseImpGrav = round2(existing.baseImpGrav + baseImpGrav);
      existing.montoIva = round2(existing.montoIva + c.totales.totalIva);
      existing.montoIce = round2(existing.montoIce + c.totales.totalIce);
    } else {
      salesGrouped.set(key, {
        tpIdCliente: normalizedTipo,
        idCliente: normalizedId,
        razonSocial: c.comprador.razonSocial,
        parteRelVtas: normalizedTipo === '07' ? null : 'NO',
        tipoComprobante: atsTipo,
        tipoEmision: 'E',
        numeroComprobantes: 1,
        baseNoGraIva,
        baseImponible,
        baseImpGrav,
        montoIva: round2(c.totales.totalIva),
        montoIce: round2(c.totales.totalIce),
        valorRetIva: 0,
        valorRetRenta: 0,
        formaPago,
      });
    }
  }

  // Attach withholdings to each client's sales invoice group (tipoComprobante === '18')
  const ventas = Array.from(salesGrouped.values()).map((v) => {
    if (v.tipoComprobante === '18') {
      const cleanId = v.idCliente.replace(/\D/g, '');
      const ret = retByClientRuc.get(cleanId);
      if (ret) {
        return {
          ...v,
          valorRetIva: ret.retIva,
          valorRetRenta: ret.retRenta,
        };
      }
    }
    return v;
  });

  // SRI totalVentas = sum of facturas minus notas de crédito (bases sin impuestos)
  const totalVentas = round2(
    ventas.reduce((s, v) => {
      const sumBase = v.baseNoGraIva + v.baseImponible + v.baseImpGrav;
      return v.tipoComprobante === '04' ? s - sumBase : s + sumBase;
    }, 0)
  );

  // --- ANULADOS ---
  const anulados: AtsAnuladoRow[] = params.comprobantes
    .filter((c) => c.estado === 'ANULADO')
    .filter((c) => inMonth(c.fechaEmision))
    .map((c) => ({
      tipoComprobante: c.tipoDocumento,
      establecimiento: c.estab,
      puntoEmision: c.ptoEmi,
      secuencialInicio: String(parseInt(c.secuencial, 10) || 1),
      secuencialFin: String(parseInt(c.secuencial, 10) || 1),
      autorizacion: c.numeroAutorizacion || c.claveAcceso,
    }));

  // --- BUILD OFFICIAL SRI ATS XML ---
  const comprasXml = compras
    .map((c) => {
      const lines = [
        '    <detalleCompras>',
        `      <codSustento>${c.codSustento}</codSustento>`,
        `      <tpIdProv>${c.tpIdProv}</tpIdProv>`,
        `      <idProv>${escapeXml(c.idProv)}</idProv>`,
        `      <tipoComprobante>${c.tipoComprobante}</tipoComprobante>`,
        `      <parteRel>${c.parteRel}</parteRel>`,
        `      <fechaRegistro>${c.fechaRegistro}</fechaRegistro>`,
        `      <establecimiento>${c.establecimiento}</establecimiento>`,
        `      <puntoEmision>${c.puntoEmision}</puntoEmision>`,
        `      <secuencial>${c.secuencial}</secuencial>`,
        `      <fechaEmision>${c.fechaEmision}</fechaEmision>`,
        `      <autorizacion>${escapeXml(c.autorizacion)}</autorizacion>`,
        `      <baseNoGraIva>${c.baseNoGraIva.toFixed(2)}</baseNoGraIva>`,
        `      <baseImponible>${c.baseImponible.toFixed(2)}</baseImponible>`,
        `      <baseImpGrav>${c.baseImpGrav.toFixed(2)}</baseImpGrav>`,
        `      <baseImpExe>${c.baseImpExe.toFixed(2)}</baseImpExe>`,
        `      <montoIce>${c.montoIce.toFixed(2)}</montoIce>`,
        `      <montoIva>${c.montoIva.toFixed(2)}</montoIva>`,
        '      <valRetBien10>0.00</valRetBien10>',
        '      <valRetServ20>0.00</valRetServ20>',
        '      <valorRetBienes>0.00</valorRetBienes>',
        '      <valRetServ50>0.00</valRetServ50>',
        '      <valorRetServicios>0.00</valorRetServicios>',
        '      <valRetServ100>0.00</valRetServ100>',
        '      <totbasesImpReemb>0.00</totbasesImpReemb>',
        '      <pagoExterior>',
        '        <pagoLocExt>01</pagoLocExt>',
        '        <paisEfecPago>NA</paisEfecPago>',
        '        <aplicConvDobTrib>NA</aplicConvDobTrib>',
        '        <pagExtSujRetNorLeg>NA</pagExtSujRetNorLeg>',
        '      </pagoExterior>',
      ];
      if (c.baseImpGrav + c.baseImponible + c.montoIva >= 500) {
        lines.push(
          '      <formasDePago>',
          `        <formaPago>${c.formaPago}</formaPago>`,
          '      </formasDePago>'
        );
      }
      if (c.docModificado) {
        lines.push(
          `      <docModificado>${c.docModificado.tipo}</docModificado>`,
          `      <estabModificado>${c.docModificado.estab}</estabModificado>`,
          `      <ptoEmiModificado>${c.docModificado.ptoEmi}</ptoEmiModificado>`,
          `      <secModificado>${c.docModificado.secuencial}</secModificado>`,
          `      <autModificado>${escapeXml(c.docModificado.autorizacion)}</autModificado>`
        );
      }
      lines.push('    </detalleCompras>');
      return lines.join('\n');
    })
    .join('\n');

  const ventasXml = ventas
    .map((v) => {
      const lines = [
        '    <detalleVentas>',
        `      <tpIdCliente>${v.tpIdCliente}</tpIdCliente>`,
        `      <idCliente>${escapeXml(v.idCliente)}</idCliente>`,
      ];
      if (v.parteRelVtas) {
        lines.push(`      <parteRelVtas>${v.parteRelVtas}</parteRelVtas>`);
      }
      lines.push(
        `      <tipoComprobante>${v.tipoComprobante}</tipoComprobante>`,
        `      <tipoEmision>${v.tipoEmision}</tipoEmision>`,
        `      <numeroComprobantes>${v.numeroComprobantes}</numeroComprobantes>`,
        `      <baseNoGraIva>${v.baseNoGraIva.toFixed(2)}</baseNoGraIva>`,
        `      <baseImponible>${v.baseImponible.toFixed(2)}</baseImponible>`,
        `      <baseImpGrav>${v.baseImpGrav.toFixed(2)}</baseImpGrav>`,
        `      <montoIva>${v.montoIva.toFixed(2)}</montoIva>`,
        `      <montoIce>${v.montoIce.toFixed(2)}</montoIce>`,
        `      <valorRetIva>${v.valorRetIva.toFixed(2)}</valorRetIva>`,
        `      <valorRetRenta>${v.valorRetRenta.toFixed(2)}</valorRetRenta>`
      );
      if (v.tipoComprobante === '18') {
        lines.push(
          '      <formasDePago>',
          `        <formaPago>${v.formaPago}</formaPago>`,
          '      </formasDePago>'
        );
      }
      lines.push('    </detalleVentas>');
      return lines.join('\n');
    })
    .join('\n');

  const anuladosXml = anulados
    .map((a) =>
      [
        '    <detalleAnulados>',
        `      <tipoComprobante>${a.tipoComprobante}</tipoComprobante>`,
        `      <establecimiento>${a.establecimiento}</establecimiento>`,
        `      <puntoEmision>${a.puntoEmision}</puntoEmision>`,
        `      <secuencialInicio>${a.secuencialInicio}</secuencialInicio>`,
        `      <secuencialFin>${a.secuencialFin}</secuencialFin>`,
        `      <autorizacion>${escapeXml(a.autorizacion)}</autorizacion>`,
        '    </detalleAnulados>',
      ].join('\n')
    )
    .join('\n');

  const xmlParts: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<iva>',
    '  <TipoIDInformante>R</TipoIDInformante>',
    `  <IdInformante>${rucInformante}</IdInformante>`,
    `  <razonSocial>${escapeXml(razonSocial)}</razonSocial>`,
    `  <Anio>${params.year}</Anio>`,
    `  <Mes>${monthStr}</Mes>`,
    `  <numEstabRuc>${numEstabRuc}</numEstabRuc>`,
    `  <totalVentas>${Math.max(0, totalVentas).toFixed(2)}</totalVentas>`,
    '  <codigoOperativo>IVA</codigoOperativo>',
    compras.length > 0 ? `  <compras>\n${comprasXml}\n  </compras>` : '  <compras/>',
    ventas.length > 0 ? `  <ventas>\n${ventasXml}\n  </ventas>` : '  <ventas/>',
    '  <ventasEstablecimiento>',
    '    <ventaEst>',
    `      <codEstab>${numEstabRuc}</codEstab>`,
    `      <ventasEstab>${Math.max(0, totalVentas).toFixed(2)}</ventasEstab>`,
    '      <ivaComp>0.00</ivaComp>',
    '    </ventaEst>',
    '  </ventasEstablecimiento>',
    ...(anulados.length > 0 ? [`  <anulados>\n${anuladosXml}\n  </anulados>`] : []),
    '</iva>',
  ];

  return {
    year: params.year,
    month: params.month,
    monthStr,
    rucInformante,
    razonSocial,
    numEstabRuc,
    totalVentas: Math.max(0, totalVentas),
    compras,
    ventas,
    anulados,
    xml: xmlParts.join('\n'),
    warnings,
  };
}

export function exportAtsSummaryCsv(ats: AtsData): void {
  const lines: string[] = [
    'Sección,Tipo Doc,ID / RUC,Razón Social,Nro Comprobante / Cant,Base 0%,Base Gravada,IVA,Ret. IVA,Ret. Renta',
  ];
  for (const c of ats.compras) {
    lines.push(
      `COMPRA,${c.tipoComprobante},'${c.idProv},"${c.razonSocial.replace(/"/g, '""')}",${c.establecimiento}-${c.puntoEmision}-${c.secuencial},${c.baseImponible.toFixed(2)},${c.baseImpGrav.toFixed(2)},${c.montoIva.toFixed(2)},0.00,0.00`
    );
  }
  for (const v of ats.ventas) {
    lines.push(
      `VENTA,${v.tipoComprobante},'${v.idCliente},"${v.razonSocial.replace(/"/g, '""')}",${v.numeroComprobantes},${v.baseImponible.toFixed(2)},${v.baseImpGrav.toFixed(2)},${v.montoIva.toFixed(2)},${v.valorRetIva.toFixed(2)},${v.valorRetRenta.toFixed(2)}`
    );
  }
  downloadTextFile(
    `ATS_Resumen_${ats.monthStr}${ats.year}.csv`,
    '\uFEFF' + lines.join('\r\n'),
    'text/csv;charset=utf-8'
  );
}
