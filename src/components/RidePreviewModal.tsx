import { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileCode2,
  FileMinus2,
  FileText,
  Loader2,
  Printer,
  RefreshCw,
  Send,
  X,
} from 'lucide-react';
import { Comprobante } from '../types/sri';
import {
  calculateItemLine,
  downloadTextFile,
  formatDisplayDecimal,
  getFormaPagoLabel,
  getTarifaInfo,
  isoToSriDate,
  normalizeEcuadorId,
  resolveIssuerDisplayName,
} from '../utils/sri';
import { generateAutorizacionXml, generateComprobanteInnerXml } from '../utils/sriXml';
import { generateRidePdf } from '../utils/sriPdf';
import { checkComprobanteSriApi, transmitComprobanteSriApi } from '../utils/cloudApi';
import { BarcodeSvg } from './BarcodeSvg';

interface RidePreviewModalProps {
  comprobante: Comprobante;
  activeRuc?: string;
  onClose: () => void;
  onIssueCreditNote?: (factura: Comprobante) => void;
  onReplaceComprobante?: (updated: Comprobante) => void;
}

export function RidePreviewModal({
  comprobante,
  activeRuc,
  onClose,
  onIssueCreditNote,
  onReplaceComprobante,
}: RidePreviewModalProps) {
  const [tab, setTab] = useState<'ride' | 'xml-auto' | 'xml-raw'>('ride');
  const [copied, setCopied] = useState(false);
  const [sriBusy, setSriBusy] = useState(false);
  const [sriFeedback, setSriFeedback] = useState<{
    tone: 'ok' | 'warn' | 'err';
    text: string;
  } | null>(null);

  const xmlAutorizacion = useMemo(() => generateAutorizacionXml(comprobante), [comprobante]);
  const xmlComprobante = useMemo(
    () => comprobante.sriXmlFirmado || generateComprobanteInnerXml(comprobante),
    [comprobante]
  );
  const activeXml = tab === 'xml-auto' ? xmlAutorizacion : xmlComprobante;

  const handleTransmitSri = async (checkOnly = false) => {
    if (!activeRuc) return;
    setSriBusy(true);
    setSriFeedback(null);
    try {
      const res = checkOnly
        ? await checkComprobanteSriApi(activeRuc, comprobante.id)
        : await transmitComprobanteSriApi(activeRuc, comprobante.id);
      onReplaceComprobante?.(res.comprobante);
      const detail = res.mensajes
        .map((m) => [m.identificador, m.mensaje, m.informacionAdicional].filter(Boolean).join(': '))
        .join(' · ');
      if (res.estadoSri === 'AUTORIZADA') {
        setSriFeedback({
          tone: 'ok',
          text: `Comprobante AUTORIZADO por el SRI (${res.comprobante.numeroAutorizacion}).`,
        });
      } else if (res.estadoSri === 'RECIBIDA') {
        setSriFeedback({
          tone: 'warn',
          text: `Recibido por el SRI, aún en proceso de autorización.${detail ? ` ${detail}` : ''}`,
        });
      } else {
        setSriFeedback({
          tone: 'err',
          text: `Respuesta SRI (${res.estadoSri}): ${detail || 'Revisa los datos y la firma .p12.'}`,
        });
      }
    } catch (err) {
      setSriFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : 'No se pudo enviar el comprobante al SRI.',
      });
    } finally {
      setSriBusy(false);
    }
  };

  const prefix = comprobante.tipoDocumento === '01' ? 'FACTURA' : 'NOTA_CREDITO';

  const handleDownloadXml = (mode: 'auto' | 'raw') => {
    const content = mode === 'auto' ? xmlAutorizacion : xmlComprobante;
    const suffix = mode === 'auto' ? '' : '_COMPROBANTE';
    downloadTextFile(`${prefix}_${comprobante.numeroCompleto}${suffix}.xml`, content);
  };

  const handleCopyXml = async () => {
    try {
      await navigator.clipboard.writeText(activeXml);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback silently ignored
    }
  };

  const infoFields = comprobante.camposAdicionales.filter((f) => f.nombre.trim() && f.valor.trim());

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 sm:p-6 no-print"
      role="dialog"
      aria-modal="true"
      aria-label={`Vista previa ${comprobante.numeroCompleto}`}
    >
      <div className="flex h-full max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-lg border border-slate-200 bg-white">
        {/* Modal Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-slate-900">
              {comprobante.tipoDocumento === '01' ? 'Factura' : 'Nota de Crédito'}{' '}
              <span className="font-mono tabular-nums">{comprobante.numeroCompleto}</span>
            </h2>
            <p className="text-xs text-slate-500">
              {comprobante.comprador.razonSocial} · {isoToSriDate(comprobante.fechaEmision)} ·{' '}
              {comprobante.estado === 'AUTORIZADO'
                ? comprobante.sriEstado === 'AUTORIZADA'
                  ? 'Autorizado por el SRI'
                  : 'Autorizado'
                : comprobante.estado === 'ANULADO'
                ? 'Anulado'
                : comprobante.sriEstado === 'DEVUELTA'
                ? 'Devuelto por el SRI'
                : comprobante.sriEstado === 'NO_AUTORIZADA'
                ? 'No autorizado por el SRI'
                : comprobante.sriEstado === 'RECIBIDA'
                ? 'Recibido por el SRI (pendiente)'
                : 'Registrado localmente'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {activeRuc && comprobante.estado !== 'AUTORIZADO' && comprobante.estado !== 'ANULADO' && (
              <>
                <button
                  type="button"
                  disabled={sriBusy}
                  onClick={() => handleTransmitSri(false)}
                  className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap"
                >
                  {sriBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  Firmar y enviar al SRI
                </button>
                {comprobante.sriEstado === 'RECIBIDA' && (
                  <button
                    type="button"
                    disabled={sriBusy}
                    onClick={() => handleTransmitSri(true)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50 whitespace-nowrap"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Consultar estado
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              onClick={() => generateRidePdf(comprobante, true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Printer className="h-3.5 w-3.5" />
              Imprimir
            </button>
            <button
              type="button"
              onClick={() => generateRidePdf(comprobante, false)}
              className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-fiscal-800 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Descargar PDF
            </button>
            <button
              type="button"
              onClick={() => handleDownloadXml('auto')}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <FileCode2 className="h-3.5 w-3.5" />
              Descargar XML
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              aria-label="Cerrar vista previa"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {(sriFeedback || (comprobante.sriMensajes && comprobante.sriMensajes.length > 0)) && (
          <div
            className={`border-b px-5 py-2.5 text-xs ${
              sriFeedback?.tone === 'ok' || comprobante.sriEstado === 'AUTORIZADA'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : sriFeedback?.tone === 'warn' || comprobante.sriEstado === 'RECIBIDA'
                ? 'border-amber-200 bg-amber-50 text-amber-900'
                : 'border-red-200 bg-red-50 text-red-900'
            }`}
          >
            {sriFeedback ? (
              <p className="font-medium">{sriFeedback.text}</p>
            ) : (
              <div className="space-y-0.5">
                <p className="font-semibold">
                  Estado SRI: {comprobante.sriEstado || comprobante.estado}
                </p>
                {comprobante.sriMensajes?.map((m, idx) => (
                  <p key={idx}>
                    {m.identificador ? `[${m.identificador}] ` : ''}
                    {m.mensaje}
                    {m.informacionAdicional ? ` — ${m.informacionAdicional}` : ''}
                  </p>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Sub-toolbar tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-2">
          <div className="flex items-center gap-1 rounded-md bg-slate-200/70 p-0.5">
            <button
              type="button"
              onClick={() => setTab('ride')}
              className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                tab === 'ride' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              RIDE (PDF)
            </button>
            <button
              type="button"
              onClick={() => setTab('xml-auto')}
              className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                tab === 'xml-auto' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileCode2 className="h-3.5 w-3.5" />
              XML Autorización
            </button>
            <button
              type="button"
              onClick={() => setTab('xml-raw')}
              className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                tab === 'xml-raw' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileCode2 className="h-3.5 w-3.5" />
              XML Comprobante
            </button>
          </div>

          <div className="flex items-center gap-2">
            {comprobante.tipoDocumento === '01' && onIssueCreditNote && comprobante.estado !== 'ANULADO' && (
              <button
                type="button"
                onClick={() => onIssueCreditNote(comprobante)}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
              >
                <FileMinus2 className="h-3.5 w-3.5" />
                Emitir Nota de Crédito
              </button>
            )}
            {tab !== 'ride' && (
              <button
                type="button"
                onClick={handleCopyXml}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-700" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Copiado' : 'Copiar XML'}
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto bg-slate-100 p-4 sm:p-6">
          {tab === 'ride' ? (
            <div className="mx-auto max-w-[210mm] border border-slate-300 bg-white p-6 text-slate-900 print-only-ride">
              {comprobante.emisor.sitioWeb && (
                <div className="mb-2 text-right text-[11px] text-slate-500">
                  {comprobante.emisor.sitioWeb}
                </div>
              )}

              {/* Header Two Columns */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
                {/* Left: Logo (if uploaded) + Issuer box */}
                <div className="flex flex-col justify-end gap-4 md:col-span-6">
                  {comprobante.emisor.logoDataUrl && (
                    <div className="flex min-h-[76px] items-center px-2 py-1">
                      <img
                        src={comprobante.emisor.logoDataUrl}
                        alt={resolveIssuerDisplayName(
                          comprobante.emisor.nombreComercial,
                          comprobante.emisor.razonSocial
                        )}
                        className="max-h-20 max-w-[220px] object-contain"
                      />
                    </div>
                  )}

                  <div className="rounded border border-slate-900 p-3 text-[11px] leading-relaxed">
                    <div className="mb-1.5 text-xs font-bold">{comprobante.emisor.razonSocial}</div>
                    <div>
                      <span className="font-semibold">DIRECCIÓN MATRIZ:</span> {comprobante.emisor.dirMatriz}
                    </div>
                    <div>
                      <span className="font-semibold">DIRECCIÓN SUCURSAL:</span>{' '}
                      {comprobante.emisor.dirEstablecimiento || comprobante.emisor.dirMatriz}
                    </div>
                    {comprobante.emisor.contribuyenteEspecial && (
                      <div>
                        <span className="font-semibold">Contribuyente Especial Nro:</span>{' '}
                        {comprobante.emisor.contribuyenteEspecial}
                      </div>
                    )}
                    <div className="font-semibold">
                      OBLIGADO A LLEVAR CONTABILIDAD: {comprobante.emisor.obligadoContabilidad}
                    </div>
                    {comprobante.emisor.agenteRetencion && (
                      <div>
                        Agente de Retención Resolución No. {comprobante.emisor.agenteRetencion}
                      </div>
                    )}
                    {comprobante.emisor.contribuyenteRimpe && (
                      <div className="font-semibold">{comprobante.emisor.contribuyenteRimpe}</div>
                    )}
                  </div>
                </div>

                {/* Right: RUC + Authorization + Barcode */}
                <div className="rounded border border-slate-900 p-3.5 text-[11px] leading-snug md:col-span-6">
                  <div className="mb-2 text-sm font-bold tracking-tight">
                    RUC: <span className="font-mono tabular-nums">{comprobante.emisor.ruc}</span>
                  </div>
                  <div className="text-base font-bold">
                    {comprobante.tipoDocumento === '01' ? 'FACTURA' : 'NOTA DE CRÉDITO'}
                  </div>
                  <div className="mb-3 font-mono text-xs tabular-nums">
                    NO. {comprobante.numeroCompleto}
                  </div>

                  <div className="mb-0.5 text-[10px] font-bold">NÚMERO DE AUTORIZACIÓN</div>
                  <div className="mb-2.5 break-all font-mono text-[10px] tabular-nums">
                    {comprobante.numeroAutorizacion || comprobante.claveAcceso}
                  </div>

                  <div className="mb-0.5 text-[10px] font-bold">FECHA Y HORA DE AUTORIZACIÓN</div>
                  <div className="mb-2.5 font-mono text-[11px] tabular-nums">
                    {comprobante.fechaAutorizacionISO}
                  </div>

                  <div className="mb-1">
                    <span className="font-bold">AMBIENTE:</span>{' '}
                    {comprobante.ambiente === '2' ? 'PRODUCCIÓN' : 'PRUEBAS'}
                  </div>
                  <div className="mb-3">
                    <span className="font-bold">EMISIÓN:</span> NORMAL
                  </div>

                  <div className="mb-1 text-[10px] font-bold">CLAVE DE ACCESO</div>
                  <div className="py-1">
                    <BarcodeSvg value={comprobante.claveAcceso} height={42} />
                  </div>
                  <div className="mt-1 break-all text-center font-mono text-[10px] tabular-nums">
                    {comprobante.claveAcceso}
                  </div>
                  {comprobante.estado !== 'AUTORIZADO' && (
                    <div
                      className={`mt-2 text-center text-[10px] font-semibold ${
                        comprobante.estado === 'ANULADO' ? 'text-red-700' : 'text-slate-500'
                      }`}
                    >
                      {comprobante.estado === 'ANULADO'
                        ? 'DOCUMENTO ANULADO EN REGISTRO LOCAL'
                        : 'REPRESENTACIÓN IMPRESA (RIDE) — REGISTRO LOCAL'}
                    </div>
                  )}
                </div>
              </div>

              {/* Buyer Info Grid */}
              <div className="mt-4 overflow-x-auto">
                {comprobante.tipoDocumento === '01' ? (
                  <table className="w-full border-collapse border border-slate-900 text-[11px]">
                    <tbody>
                      <tr>
                        <td className="border border-slate-900 px-2 py-1 font-bold">Cliente</td>
                        <td className="border border-slate-900 px-2 py-1" colSpan={3}>
                          {comprobante.comprador.razonSocial}
                        </td>
                        <td className="border border-slate-900 px-2 py-1 font-bold whitespace-nowrap">
                          Fecha Emisión
                        </td>
                        <td className="border border-slate-900 px-2 py-1 font-mono tabular-nums whitespace-nowrap">
                          {isoToSriDate(comprobante.fechaEmision)}
                        </td>
                      </tr>
                      <tr>
                        <td className="border border-slate-900 px-2 py-1 font-bold">CI / RUC</td>
                        <td className="border border-slate-900 px-2 py-1 font-mono tabular-nums">
                          {normalizeEcuadorId(comprobante.comprador.identificacion)}
                        </td>
                        <td className="border border-slate-900 px-2 py-1 font-bold">Celular</td>
                        <td className="border border-slate-900 px-2 py-1">
                          {comprobante.comprador.celular || ''}
                        </td>
                        <td className="border border-slate-900 px-2 py-1 font-bold whitespace-nowrap">
                          Fecha Vencimiento
                        </td>
                        <td className="border border-slate-900 px-2 py-1 font-mono tabular-nums whitespace-nowrap">
                          {isoToSriDate(comprobante.fechaVencimiento || comprobante.fechaEmision)}
                        </td>
                      </tr>
                      <tr>
                        <td className="border border-slate-900 px-2 py-1 font-bold">Teléfono</td>
                        <td className="border border-slate-900 px-2 py-1">
                          {comprobante.comprador.telefono || ''}
                        </td>
                        <td className="border border-slate-900 px-2 py-1 font-bold whitespace-nowrap">
                          Forma Pago
                        </td>
                        <td className="border border-slate-900 px-2 py-1">
                          {comprobante.formaPagoEtiqueta}
                        </td>
                        <td className="border border-slate-900 px-2 py-1 font-bold">Provincia</td>
                        <td className="border border-slate-900 px-2 py-1">
                          {comprobante.comprador.provincia || ''}
                        </td>
                      </tr>
                      <tr>
                        <td className="border border-slate-900 px-2 py-1 font-bold">Dirección</td>
                        <td className="border border-slate-900 px-2 py-1" colSpan={3}>
                          {comprobante.comprador.direccion || '-'}
                        </td>
                        <td className="border border-slate-900 px-2 py-1 font-bold">Plaza</td>
                        <td className="border border-slate-900 px-2 py-1">
                          {comprobante.comprador.plaza || ''}
                        </td>
                      </tr>
                      <tr>
                        <td className="border border-slate-900 px-2 py-1 font-bold">Lugar</td>
                        <td className="border border-slate-900 px-2 py-1" colSpan={3}>
                          {comprobante.comprador.lugar || comprobante.comprador.ciudad || ''}
                        </td>
                        <td className="border border-slate-900 px-2 py-1 font-bold">Ciudad</td>
                        <td className="border border-slate-900 px-2 py-1">
                          {comprobante.comprador.ciudad || ''}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                ) : (
                  <table className="w-full border-collapse border border-slate-900 text-[11px]">
                    <tbody>
                      <tr>
                        <td className="border border-slate-900 px-2 py-1 font-bold">
                          Razón Social / Nombres
                        </td>
                        <td className="border border-slate-900 px-2 py-1" colSpan={2}>
                          {comprobante.comprador.razonSocial}
                        </td>
                        <td className="border border-slate-900 px-2 py-1 font-bold">Identificación</td>
                        <td className="border border-slate-900 px-2 py-1 font-mono tabular-nums">
                          {normalizeEcuadorId(comprobante.comprador.identificacion)}
                        </td>
                      </tr>
                      <tr>
                        <td className="border border-slate-900 px-2 py-1 font-bold">Fecha Emisión</td>
                        <td className="border border-slate-900 px-2 py-1 font-mono tabular-nums" colSpan={2}>
                          {isoToSriDate(comprobante.fechaEmision)}
                        </td>
                        <td className="border border-slate-900 px-2 py-1 font-bold">Dirección</td>
                        <td className="border border-slate-900 px-2 py-1">
                          {comprobante.comprador.direccion || '-'}
                        </td>
                      </tr>
                      <tr>
                        <td className="border border-slate-900 px-2 py-1 font-bold">
                          Comprobante que se modifica
                        </td>
                        <td className="border border-slate-900 px-2 py-1">FACTURA</td>
                        <td className="border border-slate-900 px-2 py-1 font-mono tabular-nums">
                          {comprobante.docModificado?.numDocModificado || '-'}
                        </td>
                        <td className="border border-slate-900 px-2 py-1 font-bold">
                          Fecha Emisión (Mod.)
                        </td>
                        <td className="border border-slate-900 px-2 py-1 font-mono tabular-nums">
                          {comprobante.docModificado?.fechaEmisionDocSustento
                            ? isoToSriDate(comprobante.docModificado.fechaEmisionDocSustento)
                            : '-'}
                        </td>
                      </tr>
                      <tr>
                        <td className="border border-slate-900 px-2 py-1 font-bold">
                          Razón de Modificación
                        </td>
                        <td className="border border-slate-900 px-2 py-1" colSpan={4}>
                          {comprobante.docModificado?.motivo || '-'}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                )}
              </div>

              {/* Items Table */}
              <div className="mt-4 overflow-x-auto">
                <table className="w-full border-collapse border border-slate-900 text-[11px]">
                  <thead>
                    <tr className="bg-slate-50 font-bold">
                      <th className="border border-slate-900 px-2 py-1.5 text-left">Código</th>
                      <th className="border border-slate-900 px-2 py-1.5 text-right">Cant</th>
                      <th className="border border-slate-900 px-2 py-1.5 text-center">Uni</th>
                      <th className="border border-slate-900 px-2 py-1.5 text-left">Descripción</th>
                      <th className="border border-slate-900 px-2 py-1.5 text-center">IVA</th>
                      <th className="border border-slate-900 px-2 py-1.5 text-right">Valor Unit</th>
                      <th className="border border-slate-900 px-2 py-1.5 text-right">Desc %</th>
                      <th className="border border-slate-900 px-2 py-1.5 text-right">Valor Tot</th>
                    </tr>
                  </thead>
                  <tbody>
                    {comprobante.items.map((item) => {
                      const line = calculateItemLine(item);
                      const t = getTarifaInfo(item.ivaCodigo);
                      return (
                        <tr key={item.id}>
                          <td className="border border-slate-900 px-2 py-1 font-mono tabular-nums">
                            {item.codigoPrincipal}
                          </td>
                          <td className="border border-slate-900 px-2 py-1 text-right font-mono tabular-nums">
                            {formatDisplayDecimal(item.cantidad, 2)}
                          </td>
                          <td className="border border-slate-900 px-2 py-1 text-center">
                            {item.unidad || 'UN'}
                          </td>
                          <td className="border border-slate-900 px-2 py-1">{item.descripcion}</td>
                          <td className="border border-slate-900 px-2 py-1 text-center font-mono tabular-nums">
                            {t.shortLabel}
                          </td>
                          <td className="border border-slate-900 px-2 py-1 text-right font-mono tabular-nums">
                            {formatDisplayDecimal(item.precioUnitario, 6)}
                          </td>
                          <td className="border border-slate-900 px-2 py-1 text-right font-mono tabular-nums">
                            {formatDisplayDecimal(item.descuentoPorcentaje || 0, 2)}
                          </td>
                          <td className="border border-slate-900 px-2 py-1 text-right font-mono tabular-nums">
                            {formatDisplayDecimal(line.baseImponible, 3)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Footer Split */}
              <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-12">
                <div className="space-y-3 md:col-span-7">
                  <div className="border border-slate-900 p-2.5 text-[11px]">
                    <div className="mb-1.5 font-bold">Información Adicional</div>
                    <table className="w-full text-[11px]">
                      <tbody>
                        {infoFields.length > 0 ? (
                          infoFields.map((f, i) => (
                            <tr key={`${f.nombre}-${i}`}>
                              <td className="w-36 py-0.5 pr-2 font-semibold align-top">
                                {f.nombre.toUpperCase()}
                              </td>
                              <td className="py-0.5 align-top break-words">{f.valor}</td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td className="w-36 py-0.5 font-semibold">EMAIL</td>
                            <td className="py-0.5">{comprobante.comprador.email || '-'}</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  {comprobante.tipoDocumento === '01' && comprobante.pagos.length > 0 && (
                    <table className="w-full border-collapse border border-slate-900 text-[11px]">
                      <thead>
                        <tr className="bg-slate-50 font-bold">
                          <th className="border border-slate-900 px-2 py-1 text-center">Forma de pago</th>
                          <th className="border border-slate-900 px-2 py-1 text-right">Valor</th>
                        </tr>
                      </thead>
                      <tbody>
                        {comprobante.pagos.map((p, idx) => (
                          <tr key={idx}>
                            <td className="border border-slate-900 px-2 py-1">
                              {getFormaPagoLabel(p.formaPago)}
                            </td>
                            <td className="border border-slate-900 px-2 py-1 text-right font-mono tabular-nums">
                              {formatDisplayDecimal(p.total, 2)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                {/* Totals */}
                <div className="md:col-span-5">
                  <table className="w-full border-collapse border border-slate-900 text-[11px]">
                    <tbody>
                      <tr>
                        <td className="border border-slate-900 px-2 py-1">SUBTOTAL IVA 15%</td>
                        <td className="border border-slate-900 px-2 py-1 text-right font-mono tabular-nums">
                          {formatDisplayDecimal(comprobante.totales.subtotalIva15, 2)}
                        </td>
                      </tr>
                      {comprobante.totales.subtotalIva12 > 0 && (
                        <tr>
                          <td className="border border-slate-900 px-2 py-1">SUBTOTAL IVA 12%</td>
                          <td className="border border-slate-900 px-2 py-1 text-right font-mono tabular-nums">
                            {formatDisplayDecimal(comprobante.totales.subtotalIva12, 2)}
                          </td>
                        </tr>
                      )}
                      {comprobante.totales.subtotalIva5 > 0 && (
                        <tr>
                          <td className="border border-slate-900 px-2 py-1">SUBTOTAL IVA 5%</td>
                          <td className="border border-slate-900 px-2 py-1 text-right font-mono tabular-nums">
                            {formatDisplayDecimal(comprobante.totales.subtotalIva5, 2)}
                          </td>
                        </tr>
                      )}
                      <tr>
                        <td className="border border-slate-900 px-2 py-1">SUBTOTAL 0%</td>
                        <td className="border border-slate-900 px-2 py-1 text-right font-mono tabular-nums">
                          {formatDisplayDecimal(comprobante.totales.subtotalIva0, 2)}
                        </td>
                      </tr>
                      {comprobante.totales.subtotalNoObjeto > 0 && (
                        <tr>
                          <td className="border border-slate-900 px-2 py-1">SUBTOTAL NO OBJETO IVA</td>
                          <td className="border border-slate-900 px-2 py-1 text-right font-mono tabular-nums">
                            {formatDisplayDecimal(comprobante.totales.subtotalNoObjeto, 2)}
                          </td>
                        </tr>
                      )}
                      {comprobante.totales.subtotalExento > 0 && (
                        <tr>
                          <td className="border border-slate-900 px-2 py-1">SUBTOTAL EXENTO IVA</td>
                          <td className="border border-slate-900 px-2 py-1 text-right font-mono tabular-nums">
                            {formatDisplayDecimal(comprobante.totales.subtotalExento, 2)}
                          </td>
                        </tr>
                      )}
                      <tr>
                        <td className="border border-slate-900 px-2 py-1">SUBTOTAL SIN IMPUESTOS</td>
                        <td className="border border-slate-900 px-2 py-1 text-right font-mono tabular-nums">
                          {formatDisplayDecimal(comprobante.totales.totalSinImpuestos, 2)}
                        </td>
                      </tr>
                      {comprobante.totales.totalDescuento > 0 && (
                        <tr>
                          <td className="border border-slate-900 px-2 py-1">TOTAL DESCUENTO</td>
                          <td className="border border-slate-900 px-2 py-1 text-right font-mono tabular-nums">
                            {formatDisplayDecimal(comprobante.totales.totalDescuento, 2)}
                          </td>
                        </tr>
                      )}
                      <tr>
                        <td className="border border-slate-900 px-2 py-1">ICE</td>
                        <td className="border border-slate-900 px-2 py-1 text-right font-mono tabular-nums">
                          {formatDisplayDecimal(comprobante.totales.totalIce, 2)}
                        </td>
                      </tr>
                      {(comprobante.totales.iva15 > 0 || comprobante.totales.totalIva === 0) && (
                        <tr>
                          <td className="border border-slate-900 px-2 py-1">IVA 15%</td>
                          <td className="border border-slate-900 px-2 py-1 text-right font-mono tabular-nums">
                            {formatDisplayDecimal(comprobante.totales.iva15, 2)}
                          </td>
                        </tr>
                      )}
                      {comprobante.totales.iva12 > 0 && (
                        <tr>
                          <td className="border border-slate-900 px-2 py-1">IVA 12%</td>
                          <td className="border border-slate-900 px-2 py-1 text-right font-mono tabular-nums">
                            {formatDisplayDecimal(comprobante.totales.iva12, 2)}
                          </td>
                        </tr>
                      )}
                      {comprobante.totales.iva5 > 0 && (
                        <tr>
                          <td className="border border-slate-900 px-2 py-1">IVA 5%</td>
                          <td className="border border-slate-900 px-2 py-1 text-right font-mono tabular-nums">
                            {formatDisplayDecimal(comprobante.totales.iva5, 2)}
                          </td>
                        </tr>
                      )}
                      {comprobante.totales.propina > 0 && (
                        <tr>
                          <td className="border border-slate-900 px-2 py-1">PROPINA</td>
                          <td className="border border-slate-900 px-2 py-1 text-right font-mono tabular-nums">
                            {formatDisplayDecimal(comprobante.totales.propina, 2)}
                          </td>
                        </tr>
                      )}
                      <tr className="font-bold">
                        <td className="border border-slate-900 px-2 py-1.5">VALOR TOTAL</td>
                        <td className="border border-slate-900 px-2 py-1.5 text-right font-mono tabular-nums">
                          {formatDisplayDecimal(comprobante.totales.importeTotal, 2)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Signatures */}
              <div className="mt-10 grid grid-cols-2 gap-10 px-6 text-[11px]">
                <div className="border-t border-dashed border-slate-700 pt-1.5 text-center">
                  Entrega Conforme
                </div>
                <div>
                  <div className="border-t border-dashed border-slate-700 pt-1.5 text-center">
                    Recibe Conforme
                  </div>
                  <div className="mt-2 space-y-1 text-[10px] text-slate-700">
                    <div>Nombre ..................................................</div>
                    <div>CI &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; ..................................................</div>
                    <div>Fecha &nbsp;&nbsp; ..................................................</div>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-4xl overflow-hidden rounded-md border border-slate-200 bg-slate-900">
              <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2 text-xs text-slate-300">
                <span className="font-mono">
                  {prefix}_{comprobante.numeroCompleto}
                  {tab === 'xml-raw' ? '_COMPROBANTE' : ''}.xml
                </span>
                <button
                  type="button"
                  onClick={() => handleDownloadXml(tab === 'xml-auto' ? 'auto' : 'raw')}
                  className="inline-flex items-center gap-1.5 rounded bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-100 hover:bg-slate-700"
                >
                  <Download className="h-3 w-3" />
                  Guardar archivo
                </button>
              </div>
              <pre className="max-h-[60vh] overflow-auto p-4 font-mono text-xs leading-relaxed text-slate-100">
                {activeXml}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
