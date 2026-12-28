import { ChangeEvent, DragEvent, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudDownload,
  Download,
  FileSpreadsheet,
  FileUp,
  Upload,
  X,
} from 'lucide-react';
import { Client, Comprobante, IssuerConfig } from '../types/sri';
import { formatMoney, isoToSriDate, round2 } from '../utils/sri';
import {
  downloadSalesImportExcelTemplate,
  downloadSalesImportTemplate,
  parseSalesImportFiles,
} from '../utils/sriSalesImportParser';

interface SalesImportModalProps {
  issuer: IssuerConfig;
  onImport: (
    docs: Comprobante[],
    clients: Client[]
  ) => { added: number; duplicates: number; clientsAdded: number };
  onOpenSriSync?: () => void;
  onClose: () => void;
}

export function SalesImportModal({ issuer, onImport, onOpenSriSync, onClose }: SalesImportModalProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [parsedDocs, setParsedDocs] = useState<Comprobante[]>([]);
  const [parsedClients, setParsedClients] = useState<Client[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [syncClients, setSyncClients] = useState(true);
  const [resultMsg, setResultMsg] = useState<string | null>(null);

  const handleFiles = async (files: FileList | File[]) => {
    setLoading(true);
    setResultMsg(null);
    try {
      const res = await parseSalesImportFiles(files, issuer);
      setParsedDocs(res.records);
      setParsedClients(res.clients);
      setErrors(res.errors);
      setWarnings(res.warnings);
    } finally {
      setLoading(false);
    }
  };

  const onFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      void handleFiles(e.target.files);
    }
    e.target.value = '';
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleFiles(e.dataTransfer.files);
    }
  };

  const handleConfirm = () => {
    if (parsedDocs.length === 0) return;
    const summary = onImport(parsedDocs, syncClients ? parsedClients : []);
    const parts = [`${summary.added} comprobante(s) importado(s)`];
    if (summary.duplicates > 0) parts.push(`${summary.duplicates} duplicado(s) omitido(s)`);
    if (summary.clientsAdded > 0) parts.push(`${summary.clientsAdded} cliente(s) añadido(s)`);
    setResultMsg(parts.join(' · ') + '.');
    setParsedDocs([]);
    setParsedClients([]);
    setWarnings([]);
  };

  const facturasCount = parsedDocs.filter((d) => d.tipoDocumento === '01' && d.estado !== 'ANULADO').length;
  const ncCount = parsedDocs.filter((d) => d.tipoDocumento === '04' && d.estado !== 'ANULADO').length;
  const anuladosCount = parsedDocs.filter((d) => d.estado === 'ANULADO').length;
  const totalNet = round2(
    parsedDocs.reduce(
      (s, d) =>
        d.estado === 'ANULADO'
          ? s
          : d.tipoDocumento === '04'
          ? s - d.totales.importeTotal
          : s + d.totales.importeTotal,
      0
    )
  );
  const totalIva = round2(
    parsedDocs.reduce(
      (s, d) =>
        d.estado === 'ANULADO'
          ? s
          : d.tipoDocumento === '04'
          ? s - d.totales.totalIva
          : s + d.totales.totalIva,
      0
    )
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 no-print"
      role="dialog"
      aria-modal="true"
      aria-label="Importar y migrar ventas"
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-lg border border-slate-200 bg-white">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Carga masiva de ventas (Excel / SRI)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Sube facturas (01) y notas de crédito (04) con su número de factura, datos del cliente y autorización del SRI para alimentar el Formulario 104 y el ATS.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {onOpenSriSync && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-fiscal-200 bg-fiscal-50 px-3.5 py-2.5 text-xs">
              <div className="flex items-center gap-2 text-fiscal-900">
                <CloudDownload className="h-4 w-4 shrink-0 text-fiscal-700" />
                <span>
                  ¿Tienes el reporte <strong>.txt</strong> de <em>SRI en Línea</em>? Descarga todos los XML automáticamente.
                </span>
              </div>
              <button
                type="button"
                onClick={onOpenSriSync}
                className="rounded-md bg-fiscal-700 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-fiscal-800 whitespace-nowrap"
              >
                Usar Sync SRI (.txt)
              </button>
            </div>
          )}
          {/* Drop zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={`flex flex-col items-center justify-center rounded-lg border border-dashed p-6 text-center transition-colors ${
              dragging
                ? 'border-fiscal-600 bg-fiscal-50'
                : 'border-slate-300 bg-slate-50/70'
            }`}
          >
            <FileUp className="h-6 w-6 text-fiscal-700" />
            <p className="mt-2 text-xs font-medium text-slate-800">
              {loading
                ? 'Procesando archivos...'
                : 'Arrastra tus archivos XML, Excel (.xlsx/.xls), CSV o TXT aquí'}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Puedes seleccionar múltiples XML a la vez o un archivo tabular con todo tu historial.
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <input
                ref={inputRef}
                type="file"
                multiple
                accept=".xml,.csv,.tsv,.txt,.xlsx,.xls"
                onChange={onFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-fiscal-800"
              >
                <Upload className="h-3.5 w-3.5" />
                Seleccionar archivos
              </button>
              <button
                type="button"
                onClick={downloadSalesImportExcelTemplate}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />
                Plantilla Excel (.xlsx)
              </button>
              <button
                type="button"
                onClick={downloadSalesImportTemplate}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5" />
                CSV
              </button>
            </div>
          </div>

          {resultMsg && (
            <div className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              {resultMsg}
            </div>
          )}

          {errors.length > 0 && (
            <div className="space-y-1 rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-700">
              {errors.map((err, i) => (
                <div key={i}>{err}</div>
              ))}
            </div>
          )}

          {warnings.length > 0 && (
            <div className="space-y-1.5 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
              {warnings.map((w, i) => (
                <div key={i} className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          {parsedDocs.length > 0 && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                <div className="rounded-md border border-slate-200 p-3">
                  <div className="text-[11px] text-slate-500">Facturas</div>
                  <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-slate-900">
                    {facturasCount}
                  </div>
                </div>
                <div className="rounded-md border border-slate-200 p-3">
                  <div className="text-[11px] text-slate-500">Notas de crédito</div>
                  <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-slate-900">
                    {ncCount}
                  </div>
                </div>
                <div className="rounded-md border border-slate-200 p-3">
                  <div className="text-[11px] text-slate-500">Anuladas</div>
                  <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-slate-600">
                    {anuladosCount}
                  </div>
                </div>
                <div className="rounded-md border border-slate-200 p-3">
                  <div className="text-[11px] text-slate-500">IVA neto</div>
                  <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-slate-900">
                    {formatMoney(totalIva)}
                  </div>
                </div>
                <div className="rounded-md border border-slate-200 p-3">
                  <div className="text-[11px] text-slate-500">Total neto</div>
                  <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-fiscal-700">
                    {formatMoney(totalNet)}
                  </div>
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={syncClients}
                  onChange={(e) => setSyncClients(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Registrar automáticamente los {parsedClients.length} cliente(s) únicos en el
                catálogo
              </label>

              <div className="overflow-x-auto rounded-md border border-slate-200">
                <table className="w-full min-w-[760px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                      <th className="px-3 py-2">Fecha</th>
                      <th className="px-3 py-2">Tipo</th>
                      <th className="px-3 py-2">Número</th>
                      <th className="px-3 py-2">Cliente</th>
                      <th className="px-3 py-2">Autorización SRI</th>
                      <th className="px-3 py-2">Estado</th>
                      <th className="px-3 py-2 text-right">IVA</th>
                      <th className="px-3 py-2 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {parsedDocs.slice(0, 12).map((doc) => {
                      const auth = doc.numeroAutorizacion || doc.claveAcceso;
                      const shortAuth =
                        auth.length > 16 ? `${auth.slice(0, 8)}…${auth.slice(-6)}` : auth;
                      return (
                        <tr key={doc.id}>
                          <td className="px-3 py-2 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                            {isoToSriDate(doc.fechaEmision)}
                          </td>
                          <td className="px-3 py-2 font-mono text-slate-700">
                            {doc.tipoDocumento === '01' ? '01' : '04'}
                          </td>
                          <td className="px-3 py-2 font-mono tabular-nums text-slate-800 whitespace-nowrap">
                            {doc.numeroCompleto}
                          </td>
                          <td className="max-w-[160px] truncate px-3 py-2 text-slate-700">
                            {doc.comprador.razonSocial}
                          </td>
                          <td
                            className="px-3 py-2 font-mono text-[11px] tabular-nums text-slate-600 whitespace-nowrap"
                            title={auth}
                          >
                            {shortAuth || '-'}
                          </td>
                          <td
                            className={`px-3 py-2 text-[11px] font-medium whitespace-nowrap ${
                              doc.estado === 'ANULADO' ? 'text-red-700' : 'text-emerald-700'
                            }`}
                          >
                            {doc.estado}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700">
                            {formatMoney(doc.totales.totalIva)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-slate-900">
                            {formatMoney(doc.totales.importeTotal)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {parsedDocs.length > 12 && (
                  <div className="border-t border-slate-100 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-500">
                    Mostrando primeros 12 de {parsedDocs.length} comprobantes detectados.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            {resultMsg ? 'Cerrar' : 'Cancelar'}
          </button>
          {parsedDocs.length > 0 && (
            <button
              type="button"
              onClick={handleConfirm}
              className="rounded-md bg-fiscal-700 px-4 py-2 text-xs font-medium text-white hover:bg-fiscal-800"
            >
              Confirmar importación ({parsedDocs.length})
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
