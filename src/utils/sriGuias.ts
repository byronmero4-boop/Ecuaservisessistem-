import type { IssuerConfig } from '../types/sri';
import { formatDecimal, isoToSriDate, padLeft, resolveIssuerDisplayName } from './sri';

export const MOTIVOS_TRASLADO_SUGERIDOS: string[] = [
  'Venta de mercadería',
  'Traslado entre establecimientos de la misma empresa',
  'Devolución de mercadería',
  'Traslado por consignación',
  'Traslado para reparación o mantenimiento',
  'Importación / Exportación',
  'Compra de bienes',
];

export interface GuiaRemisionDetalleInput {
  codigoInterno: string;
  codigoAdicional?: string;
  descripcion: string;
  cantidad: number;
}

export interface GuiaRemisionXmlParams {
  issuer: IssuerConfig;
  estab: string;
  ptoEmi: string;
  secuencial: string;
  claveAcceso: string;
  dirPartida: string;
  razonSocialTransp: string;
  tipoIdTransp: string;
  idTransportista: string;
  placa: string;
  fechaIniTransporteISO: string;
  fechaFinTransporteISO: string;
  identificacionDest: string;
  razonSocialDest: string;
  dirDestinatario: string;
  motivoTraslado: string;
  codDocSustento?: string;
  numDocSustento?: string;
  fechaEmisionSustentoISO?: string;
  ruta?: string;
  detalles: GuiaRemisionDetalleInput[];
}

function escapeXml(val: string): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Generates SRI Guía de Remisión XML v1.1.0 (strictly dot-decimal, no thousands separators). */
export function buildGuiaRemisionXml(params: GuiaRemisionXmlParams): string {
  const estab = padLeft(params.estab, 3);
  const ptoEmi = padLeft(params.ptoEmi, 3);
  const sec = padLeft(params.secuencial, 9);
  const fechaIni = isoToSriDate(params.fechaIniTransporteISO);
  const fechaFin = isoToSriDate(params.fechaFinTransporteISO || params.fechaIniTransporteISO);
  const tipoIdTransp = padLeft(params.tipoIdTransp || '04', 2);

  const numDocSustClean = (params.numDocSustento || '').trim();
  const hasDocSustento = numDocSustClean.replace(/\D/g, '').length >= 9;
  const docSustentoFmt = (() => {
    const digits = numDocSustClean.replace(/\D/g, '');
    if (digits.length === 15) {
      return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
    }
    return numDocSustClean;
  })();

  const detallesXml = params.detalles
    .map(
      (d) => `        <detalle>
          <codigoInterno>${escapeXml(d.codigoInterno || 'ITEM')}</codigoInterno>${
            d.codigoAdicional?.trim()
              ? `\n          <codigoAdicional>${escapeXml(d.codigoAdicional.trim())}</codigoAdicional>`
              : ''
          }
          <descripcion>${escapeXml(d.descripcion || 'MERCADERIA')}</descripcion>
          <cantidad>${formatDecimal(Math.max(Number(d.cantidad) || 0, 0.0001), 2)}</cantidad>
        </detalle>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<guiaRemision id="comprobante" version="1.1.0">
  <infoTributaria>
    <ambiente>${params.issuer.ambiente === '2' ? '2' : '1'}</ambiente>
    <tipoEmision>1</tipoEmision>
    <razonSocial>${escapeXml(params.issuer.razonSocial)}</razonSocial>
    <nombreComercial>${escapeXml(resolveIssuerDisplayName(params.issuer.nombreComercial, params.issuer.razonSocial))}</nombreComercial>
    <ruc>${escapeXml(params.issuer.ruc)}</ruc>
    <claveAcceso>${escapeXml(params.claveAcceso)}</claveAcceso>
    <codDoc>06</codDoc>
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
  <infoGuiaRemision>
    <dirEstablecimiento>${escapeXml(params.issuer.dirEstablecimiento || params.issuer.dirMatriz)}</dirEstablecimiento>
    <dirPartida>${escapeXml(params.dirPartida)}</dirPartida>
    <razonSocialTransportista>${escapeXml(params.razonSocialTransp.toUpperCase())}</razonSocialTransportista>
    <tipoIdentificacionTransportista>${tipoIdTransp}</tipoIdentificacionTransportista>
    <rucTransportista>${escapeXml(params.idTransportista.trim())}</rucTransportista>
    <obligadoContabilidad>${params.issuer.obligadoContabilidad}</obligadoContabilidad>
    <fechaIniTransporte>${fechaIni}</fechaIniTransporte>
    <fechaFinTransporte>${fechaFin}</fechaFinTransporte>
    <placa>${escapeXml(params.placa.trim().toUpperCase())}</placa>
  </infoGuiaRemision>
  <destinatarios>
    <destinatario>
      <identificacionDestinatario>${escapeXml(params.identificacionDest.trim())}</identificacionDestinatario>
      <razonSocialDestinatario>${escapeXml(params.razonSocialDest.toUpperCase())}</razonSocialDestinatario>
      <dirDestinatario>${escapeXml(params.dirDestinatario)}</dirDestinatario>
      <motivoTraslado>${escapeXml(params.motivoTraslado)}</motivoTraslado>${
        params.ruta?.trim() ? `\n      <ruta>${escapeXml(params.ruta.trim())}</ruta>` : ''
      }${
        hasDocSustento
          ? `\n      <codDocSustento>${padLeft(params.codDocSustento || '01', 2)}</codDocSustento>\n      <numDocSustento>${escapeXml(docSustentoFmt)}</numDocSustento>${
              params.fechaEmisionSustentoISO
                ? `\n      <fechaEmisionDocSustento>${isoToSriDate(params.fechaEmisionSustentoISO)}</fechaEmisionDocSustento>`
                : ''
            }`
          : ''
      }
      <detalles>
${detallesXml}
      </detalles>
    </destinatario>
  </destinatarios>
</guiaRemision>`;
}
