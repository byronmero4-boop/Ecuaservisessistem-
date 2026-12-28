import { Comprobante } from '../types/sri';
import {
  calculateItemLine,
  cleanNombreComercial,
  formatDecimal,
  getTarifaInfo,
  isoToSriDate,
  normalizeEcuadorId,
  round2,
} from './sri';

function escapeXml(value: string | number | undefined | null): string {
  const str = String(value ?? '');
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildInfoTributaria(comp: Comprobante): string {
  const lines: string[] = [
    '  <infoTributaria>',
    `    <ambiente>${escapeXml(comp.ambiente)}</ambiente>`,
    `    <tipoEmision>${escapeXml(comp.tipoEmision)}</tipoEmision>`,
    `    <razonSocial>${escapeXml(comp.emisor.razonSocial)}</razonSocial>`,
  ];
  const cleanComercial = cleanNombreComercial(comp.emisor.nombreComercial);
  if (cleanComercial) {
    lines.push(`    <nombreComercial>${escapeXml(cleanComercial)}</nombreComercial>`);
  }
  lines.push(
    `    <ruc>${escapeXml(comp.emisor.ruc)}</ruc>`,
    `    <claveAcceso>${escapeXml(comp.claveAcceso)}</claveAcceso>`,
    `    <codDoc>${escapeXml(comp.tipoDocumento)}</codDoc>`,
    `    <estab>${escapeXml(comp.estab)}</estab>`,
    `    <ptoEmi>${escapeXml(comp.ptoEmi)}</ptoEmi>`,
    `    <secuencial>${escapeXml(comp.secuencial)}</secuencial>`,
    `    <dirMatriz>${escapeXml(comp.emisor.dirMatriz)}</dirMatriz>`
  );
  if (comp.emisor.agenteRetencion?.trim()) {
    lines.push(`    <agenteRetencion>${escapeXml(comp.emisor.agenteRetencion.trim())}</agenteRetencion>`);
  }
  if (comp.emisor.contribuyenteRimpe?.trim()) {
    lines.push(`    <contribuyenteRimpe>${escapeXml(comp.emisor.contribuyenteRimpe.trim())}</contribuyenteRimpe>`);
  }
  lines.push('  </infoTributaria>');
  return lines.join('\n');
}

function buildInfoAdicional(comp: Comprobante): string {
  const validFields = comp.camposAdicionales.filter((f) => f.nombre.trim() && f.valor.trim());
  if (validFields.length === 0) return '';
  const items = validFields
    .map(
      (f) =>
        `    <campoAdicional nombre="${escapeXml(f.nombre.trim())}">${escapeXml(f.valor.trim())}</campoAdicional>`
    )
    .join('\n');
  return `  <infoAdicional>\n${items}\n  </infoAdicional>`;
}

/** Generates the inner <factura> or <notaCredito> SRI XML v1.1.0 */
export function generateComprobanteInnerXml(comp: Comprobante): string {
  const infoTributaria = buildInfoTributaria(comp);
  const infoAdicional = buildInfoAdicional(comp);

  const totalConImpuestosLines = comp.totales.impuestosAgrupados
    .map(
      (imp) => [
        '      <totalImpuesto>',
        `        <codigo>${imp.codigo}</codigo>`,
        `        <codigoPorcentaje>${imp.codigoPorcentaje}</codigoPorcentaje>`,
        `        <baseImponible>${formatDecimal(imp.baseImponible, 2)}</baseImponible>`,
        `        <valor>${formatDecimal(imp.valor, 2)}</valor>`,
        '      </totalImpuesto>',
      ].join('\n')
    )
    .join('\n');

  if (comp.tipoDocumento === '01') {
    const infoFacturaLines: string[] = [
      '  <infoFactura>',
      `    <fechaEmision>${escapeXml(isoToSriDate(comp.fechaEmision))}</fechaEmision>`,
      `    <dirEstablecimiento>${escapeXml(comp.emisor.dirEstablecimiento)}</dirEstablecimiento>`,
    ];
    if (
      comp.emisor.contribuyenteEspecial?.trim() &&
      comp.emisor.contribuyenteEspecial.trim().toUpperCase() !== 'NO ESPECIAL'
    ) {
      infoFacturaLines.push(
        `    <contribuyenteEspecial>${escapeXml(comp.emisor.contribuyenteEspecial.trim())}</contribuyenteEspecial>`
      );
    }
    const buyerId = normalizeEcuadorId(comp.comprador.identificacion);
    const buyerTipo =
      buyerId === '9999999999999'
        ? '07'
        : /^\d{13}$/.test(buyerId)
        ? '04'
        : /^\d{10}$/.test(buyerId)
        ? '05'
        : comp.comprador.tipoIdentificacion;
    infoFacturaLines.push(
      `    <obligadoContabilidad>${escapeXml(comp.emisor.obligadoContabilidad)}</obligadoContabilidad>`,
      `    <tipoIdentificacionComprador>${escapeXml(buyerTipo)}</tipoIdentificacionComprador>`,
      `    <razonSocialComprador>${escapeXml(comp.comprador.razonSocial)}</razonSocialComprador>`,
      `    <identificacionComprador>${escapeXml(buyerId)}</identificacionComprador>`
    );
    if (comp.comprador.direccion?.trim()) {
      infoFacturaLines.push(
        `    <direccionComprador>${escapeXml(comp.comprador.direccion.trim())}</direccionComprador>`
      );
    }
    infoFacturaLines.push(
      `    <totalSinImpuestos>${formatDecimal(comp.totales.totalSinImpuestos, 2)}</totalSinImpuestos>`,
      `    <totalDescuento>${formatDecimal(comp.totales.totalDescuento, 2)}</totalDescuento>`,
      '    <totalConImpuestos>',
      totalConImpuestosLines,
      '    </totalConImpuestos>',
      `    <propina>${formatDecimal(comp.totales.propina, 2)}</propina>`,
      `    <importeTotal>${formatDecimal(comp.totales.importeTotal, 2)}</importeTotal>`,
      '    <moneda>DOLAR</moneda>',
      '    <pagos>',
      ...comp.pagos.map((p) =>
        [
          '      <pago>',
          `        <formaPago>${escapeXml(p.formaPago)}</formaPago>`,
          `        <total>${formatDecimal(p.total, 2)}</total>`,
          `        <plazo>${escapeXml(p.plazo)}</plazo>`,
          `        <unidadTiempo>${escapeXml(p.unidadTiempo)}</unidadTiempo>`,
          '      </pago>',
        ].join('\n')
      ),
      '    </pagos>',
      '  </infoFactura>'
    );

    const detallesLines = comp.items
      .map((item) => {
        const line = calculateItemLine(item);
        const tarifaInfo = getTarifaInfo(item.ivaCodigo);
        const iceBlock =
          item.iceValor > 0
            ? [
                '        <impuesto>',
                '          <codigo>3</codigo>',
                '          <codigoPorcentaje>3023</codigoPorcentaje>',
                '          <tarifa>0.00</tarifa>',
                `          <baseImponible>${formatDecimal(line.baseImponible, 2)}</baseImponible>`,
                `          <valor>${formatDecimal(round2(item.iceValor), 2)}</valor>`,
                '        </impuesto>',
              ].join('\n')
            : '';

        return [
          '    <detalle>',
          `      <codigoPrincipal>${escapeXml(item.codigoPrincipal)}</codigoPrincipal>`,
          `      <codigoAuxiliar>${escapeXml(item.codigoAuxiliar || item.codigoPrincipal)}</codigoAuxiliar>`,
          `      <descripcion>${escapeXml(item.descripcion)}</descripcion>`,
          `      <cantidad>${formatDecimal(item.cantidad, 6)}</cantidad>`,
          `      <precioUnitario>${formatDecimal(item.precioUnitario, 6)}</precioUnitario>`,
          `      <descuento>${formatDecimal(line.descuentoAplicado, 2)}</descuento>`,
          `      <precioTotalSinImpuesto>${formatDecimal(line.baseImponible, 2)}</precioTotalSinImpuesto>`,
          '      <impuestos>',
          '        <impuesto>',
          '          <codigo>2</codigo>',
          `          <codigoPorcentaje>${item.ivaCodigo}</codigoPorcentaje>`,
          `          <tarifa>${formatDecimal(tarifaInfo.porcentaje, 2)}</tarifa>`,
          `          <baseImponible>${formatDecimal(line.baseImponible, 2)}</baseImponible>`,
          `          <valor>${formatDecimal(line.ivaValor, 2)}</valor>`,
          '        </impuesto>',
          ...(iceBlock ? [iceBlock] : []),
          '      </impuestos>',
          '    </detalle>',
        ].join('\n');
      })
      .join('\n');

    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<factura id="comprobante" version="1.1.0">',
      infoTributaria,
      infoFacturaLines.join('\n'),
      '  <detalles>',
      detallesLines,
      '  </detalles>',
      ...(infoAdicional ? [infoAdicional] : []),
      '</factura>',
    ].join('\n');
  }

  // Nota de Crédito v1.1.0 (codDoc 04)
  const mod = comp.docModificado || {
    codDocModificado: '01' as const,
    numDocModificado: '001-001-000000001',
    fechaEmisionDocSustento: comp.fechaEmision,
    motivo: 'Anulación o devolución',
  };

  const ncBuyerId = normalizeEcuadorId(comp.comprador.identificacion);
  const ncBuyerTipo =
    ncBuyerId === '9999999999999'
      ? '07'
      : /^\d{13}$/.test(ncBuyerId)
      ? '04'
      : /^\d{10}$/.test(ncBuyerId)
      ? '05'
      : comp.comprador.tipoIdentificacion;
  const infoNotaCreditoLines: string[] = [
    '  <infoNotaCredito>',
    `    <fechaEmision>${escapeXml(isoToSriDate(comp.fechaEmision))}</fechaEmision>`,
    `    <dirEstablecimiento>${escapeXml(comp.emisor.dirEstablecimiento)}</dirEstablecimiento>`,
    `    <tipoIdentificacionComprador>${escapeXml(ncBuyerTipo)}</tipoIdentificacionComprador>`,
    `    <razonSocialComprador>${escapeXml(comp.comprador.razonSocial)}</razonSocialComprador>`,
    `    <identificacionComprador>${escapeXml(ncBuyerId)}</identificacionComprador>`,
  ];
  if (
    comp.emisor.contribuyenteEspecial?.trim() &&
    comp.emisor.contribuyenteEspecial.trim().toUpperCase() !== 'NO ESPECIAL'
  ) {
    infoNotaCreditoLines.push(
      `    <contribuyenteEspecial>${escapeXml(comp.emisor.contribuyenteEspecial.trim())}</contribuyenteEspecial>`
    );
  }
  infoNotaCreditoLines.push(
    `    <obligadoContabilidad>${escapeXml(comp.emisor.obligadoContabilidad)}</obligadoContabilidad>`,
    `    <codDocModificado>${escapeXml(mod.codDocModificado)}</codDocModificado>`,
    `    <numDocModificado>${escapeXml(mod.numDocModificado)}</numDocModificado>`,
    `    <fechaEmisionDocSustento>${escapeXml(isoToSriDate(mod.fechaEmisionDocSustento))}</fechaEmisionDocSustento>`,
    `    <totalSinImpuestos>${formatDecimal(comp.totales.totalSinImpuestos, 2)}</totalSinImpuestos>`,
    `    <valorModificacion>${formatDecimal(comp.totales.importeTotal, 2)}</valorModificacion>`,
    '    <moneda>DOLAR</moneda>',
    '    <totalConImpuestos>',
    totalConImpuestosLines,
    '    </totalConImpuestos>',
    `    <motivo>${escapeXml(mod.motivo)}</motivo>`,
    '  </infoNotaCredito>'
  );

  const detallesNcLines = comp.items
    .map((item) => {
      const line = calculateItemLine(item);
      const tarifaInfo = getTarifaInfo(item.ivaCodigo);
      return [
        '    <detalle>',
        `      <codigoInterno>${escapeXml(item.codigoPrincipal)}</codigoInterno>`,
        `      <codigoAdicional>${escapeXml(item.codigoAuxiliar || item.codigoPrincipal)}</codigoAdicional>`,
        `      <descripcion>${escapeXml(item.descripcion)}</descripcion>`,
        `      <cantidad>${formatDecimal(item.cantidad, 6)}</cantidad>`,
        `      <precioUnitario>${formatDecimal(item.precioUnitario, 6)}</precioUnitario>`,
        `      <descuento>${formatDecimal(line.descuentoAplicado, 2)}</descuento>`,
        `      <precioTotalSinImpuesto>${formatDecimal(line.baseImponible, 2)}</precioTotalSinImpuesto>`,
        '      <impuestos>',
        '        <impuesto>',
        '          <codigo>2</codigo>',
        `          <codigoPorcentaje>${item.ivaCodigo}</codigoPorcentaje>`,
        `          <tarifa>${formatDecimal(tarifaInfo.porcentaje, 2)}</tarifa>`,
        `          <baseImponible>${formatDecimal(line.baseImponible, 2)}</baseImponible>`,
        `          <valor>${formatDecimal(line.ivaValor, 2)}</valor>`,
        '        </impuesto>',
        '      </impuestos>',
        '    </detalle>',
      ].join('\n');
    })
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<notaCredito id="comprobante" version="1.1.0">',
    infoTributaria,
    infoNotaCreditoLines.join('\n'),
    '  <detalles>',
    detallesNcLines,
    '  </detalles>',
    ...(infoAdicional ? [infoAdicional] : []),
    '</notaCredito>',
  ].join('\n');
}

/**
 * Generates the outer <autorizacion> envelope matching the exact structure
 * of the attached SRI sample XML (FACTURA_001-020-79057_cc55fdbc.txt).
 */
export function generateAutorizacionXml(comp: Comprobante): string {
  if (comp.sriXmlAutorizado) {
    return comp.sriXmlAutorizado;
  }
  const innerXml = comp.sriXmlFirmado || generateComprobanteInnerXml(comp);
  const ambienteLabel = comp.ambiente === '2' ? 'PRODUCCION' : 'PRUEBAS';
  const estadoXml =
    comp.estado === 'AUTORIZADO'
      ? 'AUTORIZADO'
      : comp.estado === 'ANULADO'
      ? 'ANULADO'
      : comp.sriEstado || 'REGISTRADO';
  const mensajeNode =
    comp.sriMensajes && comp.sriMensajes.length > 0
      ? `<mensajes>${comp.sriMensajes
          .map(
            (m) =>
              `<mensaje><identificador>${escapeXml(m.identificador)}</identificador><mensaje>${escapeXml(
                m.mensaje
              )}</mensaje>${
                m.informacionAdicional
                  ? `<informacionAdicional>${escapeXml(m.informacionAdicional)}</informacionAdicional>`
                  : ''
              }<tipo>${escapeXml(m.tipo)}</tipo></mensaje>`
          )
          .join('')}</mensajes>`
      : comp.estado === 'AUTORIZADO'
      ? '<mensajes/>'
      : `<mensajes><mensaje><identificador>LOCAL</identificador><mensaje>Comprobante registrado localmente conforme al esquema XML v1.1.0 del SRI.</mensaje><tipo>INFORMATIVO</tipo></mensaje></mensajes>`;

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<autorizacion>',
    `  <estado>${estadoXml}</estado>`,
    `  <numeroAutorizacion>${escapeXml(comp.numeroAutorizacion || comp.claveAcceso)}</numeroAutorizacion>`,
    `  <fechaAutorizacion>${escapeXml(comp.fechaAutorizacionISO)}</fechaAutorizacion>`,
    `  <ambiente>${ambienteLabel}</ambiente>`,
    `  <comprobante><![CDATA[${innerXml}]]></comprobante>`,
    `  ${mensajeNode}`,
    '</autorizacion>',
  ].join('\n');
}
