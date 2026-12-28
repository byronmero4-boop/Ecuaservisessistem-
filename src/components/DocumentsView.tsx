import { useMemo, useState } from 'react';
import {
  Ban,
  Copy,
  Download,
  Eye,
  FileCode2,
  FileMinus2,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Send,
  Trash2,
  Upload,
} from 'lucide-react';
import { Comprobante, EstadoComprobante, TipoDocumentoSRI } from '../types/sri';
import {
  downloadTextFile,
  formatMoney,
  isoToSriDate,
  normalizeEcuadorId,
  round2,
} from '../utils/sri';
import { generateRidePdf } from '../utils/sriPdf';
import { generateAutorizacionXml } from '../utils/sriXml';
import { exportComprobantesCsv } from '../utils/csvExport';
import { checkComprobanteSriApi, transmitComprobanteSriApi } from '../utils/cloudApi';

interface DocumentsViewProps {
  tipoDocumento: TipoDocumentoSRI;
  comprobantes: Comprobante[];
  activeRuc?: string;
  onNew: () => void;
  onView: (doc: Comprobante) => void;
  onIssueCreditNote?: (factura: Comprobante) => void;
  onDuplicate: (doc: Comprobante) => void;
  onUpdateStatus: (id: string, estado: EstadoComprobante) => void;
  onReplaceComprobante?: (doc: Comprobante) => void;
  onDelete: (id: string) => void;
  onImportSales?: () => void;
}

export function DocumentsView({
  tipoDocumento,
  comprobantes,
  activeRuc,
  onNew,
  onView,
  onIssueCreditNote,
  onDuplicate,
  onUpdateStatus,
  onReplaceComprobante,
  onDelete,
  onImportSales,
}: DocumentsViewProps) {
  const isFactura = tipoDocumento === '01';
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | EstadoComprobante>('ALL');
  const [dateFilter, setDateFilter] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [sriNotice, setSriNotice] = useState<{
    tone: 'ok' | 'warn' | 'err';
    text: string;
  } | null>(null);

  const handleSendToSri = async (doc: Comprobante, checkOnly = false) => {
    if (!activeRuc) {
      setSriNotice({ tone: 'err', text: 'Inicia sesión con tu RUC para transmitir al SRI.' });
      return;
    }
    setSendingId(doc.id);
    setSriNotice(null);
    try {
      const res = checkOnly
        ? await checkComprobanteSriApi(activeRuc, doc.id)
        : await transmitComprobanteSriApi(activeRuc, doc.id);
      onReplaceComprobante?.(res.comprobante);
      const details = res.mensajes
        .map((m) => [m.identificador, m.mensaje, m.informacionAdicional].filter(Boolean).join(': '))
        .join(' · ');
      if (res.estadoSri === 'AUTORIZADA') {
        setSriNotice({
          tone: 'ok',
          text: `${doc.numeroCompleto} AUTORIZADO por el SRI (${res.comprobante.numeroAutorizacion}).`,
        });
      } else if (res.estadoSri === 'RECIBIDA') {
        setSriNotice({
          tone: 'warn',
          text: `${doc.numeroCompleto} recibido por el SRI, pendiente de autorización.${
            details ? ` ${details}` : ''
          }`,
        });
      } else {
        setSriNotice({
          tone: 'err',
          text: `${doc.numeroCompleto} ${res.estadoSri} por el SRI.${details ? ` ${details}` : ''}`,
        });
      }
    } catch (err) {
      setSriNotice({
        tone: 'err',
        text: err instanceof Error ? err.message : 'No se pudo transmitir el comprobante al SRI.',
      });
    } finally {
      setSendingId(null);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return comprobantes
      .filter((c) => c.tipoDocumento === tipoDocumento)
      .filter((c) => (statusFilter === 'ALL' ? true : c.estado === statusFilter))
      .filter((c) => (dateFilter ? c.fechaEmision === dateFilter : true))
      .filter((c) => {
        if (!q) return true;
        return (
          c.numeroCompleto.toLowerCase().includes(q) ||
          c.comprador.razonSocial.toLowerCase().includes(q) ||
          normalizeEcuadorId(c.comprador.identificacion).toLowerCase().includes(q) ||
          c.claveAcceso.toLowerCase().includes(q) ||
          (c.docModificado?.numDocModificado || '').toLowerCase().includes(q)
        );
      });
  }, [comprobantes, tipoDocumento, statusFilter, dateFilter, search]);

  const totalFiltered = useMemo(
    () =>
      round2(
        filtered
          .filter((c) => c.estado !== 'ANULADO')
          .reduce((sum, c) => sum + c.totales.importeTotal, 0)
      ),
    [filtered]
  );

  const handleDownloadXml = (doc: Comprobante) => {
    const prefix = isFactura ? 'FACTURA' : 'NOTA_CREDITO';
    downloadTextFile(`${prefix}_${doc.numeroCompleto}.xml`, generateAutorizacionXml(doc));
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            {isFactura ? 'Facturas electrónicas' : 'Notas de crédito'}
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            {filtered.length} {filtered.length === 1 ? 'registro' : 'registros'} · Total activo:{' '}
            <span className="font-mono font-medium tabular-nums text-slate-800">
              {formatMoney(totalFiltered)}
            </span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onImportSales && (
            <button
              type="button"
              onClick={onImportSales}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5" />
              Importar ventas
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              exportComprobantesCsv(
                filtered,
                `${isFactura ? 'Facturas' : 'NotasCredito'}_${new Date().toISOString().slice(0, 10)}.csv`
              )
            }
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Exportar CSV
          </button>
          <button
            type="button"
            onClick={onNew}
            className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-4 py-2 text-xs font-medium text-white hover:bg-fiscal-800 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            {isFactura ? 'Nueva factura' : 'Nueva nota de crédito'}
          </button>
        </div>
      </div>

      {sriNotice && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-4 py-2.5 text-xs ${
            sriNotice.tone === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : sriNotice.tone === 'warn'
              ? 'border-amber-200 bg-amber-50 text-amber-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          <span className="font-medium">{sriNotice.text}</span>
          <button
            type="button"
            onClick={() => setSriNotice(null)}
            className="font-semibold underline hover:opacity-80"
          >
            Cerrar
          </button>
        </div>
      )}

      {/* Filters toolbar */}
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-white p-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por número, cliente, RUC/CI o clave de acceso..."
            className="w-full rounded-md border border-slate-300 py-2 pl-9 pr-3 text-xs focus:border-fiscal-700 focus:outline-none"
          />
        </div>
        <input
          type="date"
          value={dateFilter}
          onChange={(e) => setDateFilter(e.target.value)}
          className="rounded-md border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums focus:border-fiscal-700 focus:outline-none"
          aria-label="Filtrar por fecha"
        />
        {dateFilter && (
          <button
            type="button"
            onClick={() => setDateFilter('')}
            className="text-xs font-medium text-slate-600 hover:text-slate-900"
          >
            Limpiar fecha
          </button>
        )}
        <div className="flex items-center gap-1 rounded-md bg-slate-100 p-0.5">
          {(['ALL', 'REGISTRADO', 'AUTORIZADO', 'ANULADO'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`rounded px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                statusFilter === st
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {st === 'ALL'
                ? 'Todos'
                : st === 'REGISTRADO'
                ? 'Registrados'
                : st === 'AUTORIZADO'
                ? 'Autorizados'
                : 'Anulados'}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm text-slate-600">
              No se encontraron {isFactura ? 'facturas' : 'notas de crédito'} con los filtros actuales.
            </p>
            <button
              type="button"
              onClick={onNew}
              className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-4 py-2 text-xs font-medium text-white hover:bg-fiscal-800"
            >
              <Plus className="h-3.5 w-3.5" />
              {isFactura ? 'Registrar factura' : 'Registrar nota de crédito'}
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left font-medium text-slate-600">
                  <th className="px-4 py-2.5">Fecha</th>
                  <th className="px-4 py-2.5">Número</th>
                  <th className="px-4 py-2.5">Cliente / Razón Social</th>
                  <th className="px-4 py-2.5">RUC / CI</th>
                  {!isFactura && <th className="px-4 py-2.5">Factura Mod.</th>}
                  <th className="px-4 py-2.5">Estado</th>
                  <th className="px-4 py-2.5 text-right">Subtotal</th>
                  <th className="px-4 py-2.5 text-right">IVA</th>
                  <th className="px-4 py-2.5 text-right">Total</th>
                  <th className="px-4 py-2.5 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((doc) => (
                  <tr key={doc.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {isoToSriDate(doc.fechaEmision)}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onView(doc)}
                        className="font-mono font-medium tabular-nums text-fiscal-700 hover:underline"
                      >
                        {doc.numeroCompleto}
                      </button>
                    </td>
                    <td className="px-4 py-2.5 text-slate-800 max-w-[230px] truncate">
                      {doc.comprador.razonSocial}
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {normalizeEcuadorId(doc.comprador.identificacion)}
                    </td>
                    {!isFactura && (
                      <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {doc.docModificado?.numDocModificado || '-'}
                      </td>
                    )}
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <span
                        title={
                          doc.sriMensajes?.length
                            ? doc.sriMensajes
                                .map((m) => [m.identificador, m.mensaje, m.informacionAdicional].filter(Boolean).join(': '))
                                .join(' | ')
                            : undefined
                        }
                        className={
                          doc.estado === 'AUTORIZADO'
                            ? 'font-medium text-emerald-700'
                            : doc.estado === 'ANULADO'
                            ? 'font-medium text-red-700'
                            : doc.sriEstado === 'DEVUELTA' || doc.sriEstado === 'NO_AUTORIZADA'
                            ? 'font-medium text-red-700'
                            : doc.sriEstado === 'RECIBIDA'
                            ? 'font-medium text-amber-700'
                            : 'text-slate-600'
                        }
                      >
                        {doc.estado === 'AUTORIZADO'
                          ? doc.sriEstado === 'AUTORIZADA'
                            ? 'Autorizado SRI'
                            : 'Autorizado'
                          : doc.estado === 'ANULADO'
                          ? 'Anulado'
                          : doc.sriEstado === 'DEVUELTA'
                          ? 'Devuelta SRI'
                          : doc.sriEstado === 'NO_AUTORIZADA'
                          ? 'No autorizada'
                          : doc.sriEstado === 'RECIBIDA'
                          ? 'Recibida SRI'
                          : 'Registrado'}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {formatMoney(doc.totales.totalSinImpuestos)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {formatMoney(doc.totales.totalIva)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                      {formatMoney(doc.totales.importeTotal)}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      {confirmDeleteId === doc.id ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              onDelete(doc.id);
                              setConfirmDeleteId(null);
                            }}
                            className="rounded bg-red-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-red-700"
                          >
                            Eliminar
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded border border-slate-200 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-50"
                          >
                            No
                          </button>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-0.5">
                          {activeRuc && doc.estado !== 'AUTORIZADO' && doc.estado !== 'ANULADO' && (
                            <button
                              type="button"
                              disabled={sendingId === doc.id}
                              onClick={() =>
                                handleSendToSri(doc, doc.sriEstado === 'RECIBIDA')
                              }
                              className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
                              title={
                                doc.sriEstado === 'RECIBIDA'
                                  ? 'Consultar autorización en el SRI'
                                  : 'Firmar (.p12) y enviar al SRI'
                              }
                            >
                              {sendingId === doc.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : doc.sriEstado === 'RECIBIDA' ? (
                                <RefreshCw className="h-3.5 w-3.5" />
                              ) : (
                                <Send className="h-3.5 w-3.5" />
                              )}
                              <span className="hidden xl:inline">
                                {doc.sriEstado === 'RECIBIDA' ? 'Consultar' : 'Enviar SRI'}
                              </span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onView(doc)}
                            className="rounded p-1.5 text-slate-600 hover:bg-slate-100 hover:text-fiscal-700"
                            title="Ver RIDE y XML"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => generateRidePdf(doc, false)}
                            className="rounded p-1.5 text-slate-600 hover:bg-slate-100 hover:text-fiscal-700"
                            title="Descargar PDF"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDownloadXml(doc)}
                            className="rounded p-1.5 text-slate-600 hover:bg-slate-100 hover:text-fiscal-700"
                            title="Descargar XML"
                          >
                            <FileCode2 className="h-3.5 w-3.5" />
                          </button>
                          {isFactura && onIssueCreditNote && doc.estado !== 'ANULADO' && (
                            <button
                              type="button"
                              onClick={() => onIssueCreditNote(doc)}
                              className="rounded p-1.5 text-slate-600 hover:bg-amber-50 hover:text-amber-700"
                              title="Emitir Nota de Crédito"
                            >
                              <FileMinus2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onDuplicate(doc)}
                            className="rounded p-1.5 text-slate-600 hover:bg-slate-100 hover:text-fiscal-700"
                            title="Duplicar comprobante"
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateStatus(
                                doc.id,
                                doc.estado === 'ANULADO' ? 'REGISTRADO' : 'ANULADO'
                              )
                            }
                            className="rounded p-1.5 text-slate-600 hover:bg-slate-100 hover:text-amber-700"
                            title={doc.estado === 'ANULADO' ? 'Reactivar' : 'Anular'}
                          >
                            <Ban className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(doc.id)}
                            className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                            title="Eliminar registro"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
