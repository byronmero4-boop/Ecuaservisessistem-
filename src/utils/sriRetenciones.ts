import type { IssuerConfig } from '../types/sri';
import { formatDecimal, isoToSriDate, padLeft, resolveIssuerDisplayName } from './sri';

export interface SriRetencionCode {
  impuesto: '1' | '2' | '6'; // 1: Renta, 2: IVA, 6: ISD
  codigo: string;
  label: string;
  porcentajeSugerido: number;
}

export const SRI_RETENCION_CODES: SriRetencionCode[] = [
  // Impuesto a la Renta (codigo = '1')
  { impuesto: '1', codigo: '303', label: 'Honorarios profesionales y demás pagos por servicios (10%)', porcentajeSugerido: 10 },
  { impuesto: '1', codigo: '304', label: 'Servicios predomina el intelecto (8%)', porcentajeSugerido: 8 },
  { impuesto: '1', codigo: '307', label: 'Servicios predomina mano de obra (2%)', porcentajeSugerido: 2 },
  { impuesto: '1', codigo: '309', label: 'Servicios prestados por medios de comunicación y agencias (1%)', porcentajeSugerido: 1 },
  { impuesto: '1', codigo: '310', label: 'Transporte privado de pasajeros o público de carga (1%)', porcentajeSugerido: 1 },
  { impuesto: '1', codigo: '312', label: 'Transferencia de bienes muebles de naturaleza corporal (1.75%)', porcentajeSugerido: 1.75 },
  { impuesto: '1', codigo: '314', label: 'Regalías por concepto de franquicias (8%)', porcentajeSugerido: 8 },
  { impuesto: '1', codigo: '320', label: 'Arrendamiento bienes inmuebles (8%)', porcentajeSugerido: 8 },
  { impuesto: '1', codigo: '322', label: 'Seguros y reaseguros (primas y cesiones) (1%)', porcentajeSugerido: 1 },
  { impuesto: '1', codigo: '343', label: 'Otras retenciones aplicables el 1% (RIMPE emprendedor)', porcentajeSugerido: 1 },
  { impuesto: '1', codigo: '3440', label: 'Otras retenciones aplicables el 2.75%', porcentajeSugerido: 2.75 },
  { impuesto: '1', codigo: '332', label: 'Pagos de bienes/servicios no sujetos a retención (0%)', porcentajeSugerido: 0 },
  // IVA (codigo = '2')
  { impuesto: '2', codigo: '9', label: 'IVA 10% (bienes entre contribuyentes especiales)', porcentajeSugerido: 10 },
  { impuesto: '2', codigo: '10', label: 'IVA 20% (servicios entre contribuyentes especiales)', porcentajeSugerido: 20 },
  { impuesto: '2', codigo: '1', label: 'IVA 30% (bienes)', porcentajeSugerido: 30 },
  { impuesto: '2', codigo: '2', label: 'IVA 70% (servicios)', porcentajeSugerido: 70 },
  { impuesto: '2', codigo: '3', label: 'IVA 100% (honorarios / liquidación de compra)', porcentajeSugerido: 100 },
  { impuesto: '2', codigo: '11', label: 'IVA 50% (construcción)', porcentajeSugerido: 50 },
  // ISD (codigo = '6')
  { impuesto: '6', codigo: '4580', label: 'ISD tarifa general (5%)', porcentajeSugerido: 5 },
];

export function getImpuestoRetencionLabel(codigo: string): string {
  if (codigo === '1') return 'Renta';
  if (codigo === '2') return 'IVA';
  if (codigo === '6') return 'ISD';
  return codigo;
}

/** Detects whether the company is configured as Agente de Retención via resolution # or RUC PDF obligations. */
export function isAgenteRetencion(issuer: IssuerConfig): boolean {
  const res = (issuer.agenteRetencion || '').trim();
  if (res && res !== '0' && res.toUpperCase() !== 'NO') return true;
  const obs = issuer.obligacionesTributarias || [];
  return obs.some((o) => /AGENTE\s+DE\s+RETENCI|RETENCION.*FUENTE/i.test(o));
}

function escapeXml(val: string): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Generates SRI Comprobante de Retención XML v2.0.0 (always dot-decimal, zero thousands separators). */
export function buildRetencionXml(params: {
  issuer: IssuerConfig;
  estab: string;
  ptoEmi: string;
  secuencial: string;
  claveAcceso: string;
  fechaEmisionISO: string;
  identificacionSujeto: string;
  razonSocialSujeto: string;
  codDocSustento: string;
  numDocSustento: string;
  fechaEmisionSustentoISO: string;
  baseImponibleDoc: number;
  ivaDoc: number;
  detalles: {
    codigoImpuesto: '1' | '2' | '6';
    codigoRetencion: string;
    baseImponible: number;
    porcentajeRetener: number;
    valorRetenido: number;
  }[];
}): string {
  const estab = padLeft(params.estab, 3);
  const ptoEmi = padLeft(params.ptoEmi, 3);
  const sec = padLeft(params.secuencial, 9);
  const fechaEm = isoToSriDate(params.fechaEmisionISO);
  const fechaSust = isoToSriDate(params.fechaEmisionSustentoISO || params.fechaEmisionISO);
  const periodoFiscal = `${params.fechaEmisionISO.slice(5, 7)}/${params.fechaEmisionISO.slice(0, 4)}`;
  const tipoIdSujeto =
    params.identificacionSujeto.length === 13
      ? '04'
      : params.identificacionSujeto.length === 10
      ? '05'
      : '06';
  const numSustClean = params.numDocSustento.replace(/\D/g, '').padStart(15, '0').slice(-15);
  const totalDoc = params.baseImponibleDoc + params.ivaDoc;
  const ivaRate = params.baseImponibleDoc > 0 && params.ivaDoc > 0 ? 15 : 0;
  const ivaCode = ivaRate === 15 ? '4' : '0';

  const retLines = params.detalles
    .map(
      (d) => `        <retencion>
          <codigo>${escapeXml(d.codigoImpuesto)}</codigo>
          <codigoRetencion>${escapeXml(d.codigoRetencion)}</codigoRetencion>
          <baseImponible>${formatDecimal(d.baseImponible, 2)}</baseImponible>
          <porcentajeRetener>${formatDecimal(d.porcentajeRetener, 2)}</porcentajeRetener>
          <valorRetenido>${formatDecimal(d.valorRetenido, 2)}</valorRetenido>
        </retencion>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<comprobanteRetencion id="comprobante" version="2.0.0">
  <infoTributaria>
    <ambiente>${params.issuer.ambiente === '2' ? '2' : '1'}</ambiente>
    <tipoEmision>1</tipoEmision>
    <razonSocial>${escapeXml(params.issuer.razonSocial)}</razonSocial>
    <nombreComercial>${escapeXml(resolveIssuerDisplayName(params.issuer.nombreComercial, params.issuer.razonSocial))}</nombreComercial>
    <ruc>${escapeXml(params.issuer.ruc)}</ruc>
    <claveAcceso>${escapeXml(params.claveAcceso)}</claveAcceso>
    <codDoc>07</codDoc>
    <estab>${estab}</estab>
    <ptoEmi>${ptoEmi}</ptoEmi>
    <secuencial>${sec}</secuencial>
    <dirMatriz>${escapeXml(params.issuer.dirMatriz)}</dirMatriz>${
      params.issuer.agenteRetencion?.trim()
        ? `\n    <agenteRetencion>${escapeXml(params.issuer.agenteRetencion.trim())}</agenteRetencion>`
        : ''
    }${
      params.issuer.contribuyenteRimpe
        ? `\n    <contribuyenteRimpe>${escapeXml(params.issuer.contribuyenteRimpe)}</contribuyenteRimpe>`
        : ''
    }
  </infoTributaria>
  <infoCompRetencion>
    <fechaEmision>${fechaEm}</fechaEmision>
    <dirEstablecimiento>${escapeXml(params.issuer.dirEstablecimiento || params.issuer.dirMatriz)}</dirEstablecimiento>
    <obligadoContabilidad>${params.issuer.obligadoContabilidad}</obligadoContabilidad>
    <tipoIdentificacionSujetoRetenido>${tipoIdSujeto}</tipoIdentificacionSujetoRetenido>
    <parteRel>NO</parteRel>
    <razonSocialSujetoRetenido>${escapeXml(params.razonSocialSujeto)}</razonSocialSujetoRetenido>
    <identificacionSujetoRetenido>${escapeXml(params.identificacionSujeto)}</identificacionSujetoRetenido>
    <periodoFiscal>${periodoFiscal}</periodoFiscal>
  </infoCompRetencion>
  <docsSustento>
    <docSustento>
      <codSustento>01</codSustento>
      <codDocSustento>${padLeft(params.codDocSustento || '01', 2)}</codDocSustento>
      <numDocSustento>${numSustClean}</numDocSustento>
      <fechaEmisionDocSustento>${fechaSust}</fechaEmisionDocSustento>
      <pagoLocExt>01</pagoLocExt>
      <totalSinImpuestos>${formatDecimal(params.baseImponibleDoc, 2)}</totalSinImpuestos>
      <importeTotal>${formatDecimal(totalDoc, 2)}</importeTotal>
      <impuestosDocSustento>
        <impuestoDocSustento>
          <codImpuestoDocSustento>2</codImpuestoDocSustento>
          <codigoPorcentaje>${ivaCode}</codigoPorcentaje>
          <baseImponible>${formatDecimal(params.baseImponibleDoc, 2)}</baseImponible>
          <tarifa>${ivaRate}</tarifa>
          <valorImpuesto>${formatDecimal(params.ivaDoc, 2)}</valorImpuesto>
        </impuestoDocSustento>
      </impuestosDocSustento>
      <retenciones>
${retLines}
      </retenciones>
    </docSustento>
  </docsSustento>
</comprobanteRetencion>`;
}
