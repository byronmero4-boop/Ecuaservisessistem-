import { ChangeEvent, DragEvent, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Upload,
  X,
} from 'lucide-react';
import type { ComprobanteRecibido } from '../types/sri';
import { isoToSriDate } from '../utils/sri';
import {
  AtsExcelParseResult,
  exportPurchasesAtsExcel,
  getFormaPagoShort,
  parsePurchasesAtsExcel,
} from '../utils/purchaseAtsExcel';
import { CREDITO_TRIBUTARIO_SUSTENTOS } from '../utils/sriTax';

interface PurchaseAtsExcelModalProps {
  open: boolean;
  /** Purchases visible with current filters (used for Excel download) */
  purchasesToExport: ComprobanteRecibido[];
  /** All recibidos in store (used for matching uploaded Excel rows) */
  allRecibidos: ComprobanteRecibido[];
  exportLabel?: string;
  onClose: () => void;
  onApplyUpdates: (updatedRecords: ComprobanteRecibido[]) => void;
}

export function PurchaseAtsExcelModal({
  open,
  purchasesToExport,
  allRecibidos,
  exportLabel,
  onClose,
  onApplyUpdates,
}: PurchaseAtsExcelModalProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [error, setError] = useState('');
  const [fileName, setFileName] = useState('');
  const [result, setResult] = useState<AtsExcelParseResult | null>(null);
  const [downloadedMsg, setDownloadedMsg] = useState('');

  if (!open) return null;

  const purchaseCount = purchasesToExport.filter(
    (r) => r.tipo === '01' || r.tipo === '02' || r.tipo === '03' || r.tipo === '04' || r.tipo === '05'
  ).length;
  const sinFormaPagoCount = purchasesToExport.filter(
    (r) =>
      (r.tipo === '01' || r.tipo === '02' || r.tipo === '03' || r.tipo === '04' || r.tipo === '05') &&
      !r.formaPago
  ).length;

  const resetUpload = () => {
    setResult(null);
    setError('');
    setFileName('');
    if (fileRef.current) fileRef.current.value = '';
  };

  const handleClose = () => {
    resetUpload();
    setDownloadedMsg('');
    onClose();
  };

  const handleDownload = () => {
    setError('');
    if (purchaseCount === 0) {
      setError('No hay compras para exportar con los filtros actuales.');
      return;
    }
    const suffix = exportLabel ? `_${exportLabel.replace(/[^\w\-]+/g, '_')}` : '';
    const count = exportPurchasesAtsExcel(
      purchasesToExport,
      `Compras_Clasificacion_ATS${suffix}.xlsx`
    );
    setDownloadedMsg(
      `Se descargó el Excel con ${count} compra(s) y la hoja "Catalogos_SRI" con los códigos válidos.`
    );
  };

  const handleFile = async (file: File | undefined | null) => {
    if (!file) return;
    setParsing(true);
    setError('');
    setResult(null);
    setFileName(file.name);
    try {
      const parsed = await parsePurchasesAtsExcel(file, allRecibidos);
      setResult(parsed);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'No se pudo leer el archivo Excel seleccionado.'
      );
    } finally {
      setParsing(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    void handleFile(e.dataTransfer.files?.[0]);
  };

  const onFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    void handleFile(e.target.files?.[0]);
  };

  const handleConfirm = () => {
    if (!result || result.updates.length === 0) return;
    onApplyUpdates(result.updates.map((u) => u.updated));
    handleClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Clasificación masiva de compras para ATS en Excel"
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200">
              <FileSpreadsheet className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Clasificar compras para ATS con Excel
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Descarga tus compras, define manualmente si van con <strong>Crédito tributario IVA</strong> o al <strong>Costo / Gasto</strong> y su <strong>forma de pago</strong>, y vuelve a subir el archivo para actualizar todo en bloque.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* Steps 1 & 2 */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Paso 1 · Descargar archivo
              </div>
              <p className="mt-1 text-xs text-slate-600">
                Exporta las <strong>{purchaseCount}</strong> compra(s) actuales a un Excel con la hoja de edición <strong>Compras_ATS</strong> y una segunda hoja <strong>Catalogos_SRI</strong> de referencia.
              </p>
              {sinFormaPagoCount > 0 && (
                <p className="mt-1.5 text-[11px] text-amber-700">
                  {sinFormaPagoCount} compra(s) aún no tienen forma de pago definida explícitamente.
                </p>
              )}
              <button
                type="button"
                onClick={handleDownload}
                className="mt-3 inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-800"
              >
                <Download className="h-3.5 w-3.5" />
                Descargar Excel ATS ({purchaseCount})
              </button>
              {downloadedMsg && (
                <div className="mt-2 flex items-start gap-1.5 text-[11px] text-emerald-700">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{downloadedMsg}</span>
                </div>
              )}
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Paso 2 · Columnas editables
              </div>
              <ul className="mt-1.5 space-y-1 text-xs text-slate-600">
                <li>
                  <strong className="text-slate-800">CLASIFICACION:</strong> escribe{' '}
                  <code className="rounded bg-emerald-50 px-1 text-[10px] text-emerald-800">CREDITO IVA</code>{' '}
                  o{' '}
                  <code className="rounded bg-amber-50 px-1 text-[10px] text-amber-800">COSTO / GASTO</code>.
                </li>
                <li>
                  <strong className="text-slate-800">COD_SUSTENTO:</strong>{' '}
                  <span className="font-mono text-[11px]">01</span> (Créd. IVA),{' '}
                  <span className="font-mono text-[11px]">02</span> (Gasto IR),{' '}
                  <span className="font-mono text-[11px]">03/04</span> (Activo fijo),{' '}
                  <span className="font-mono text-[11px]">06/07</span> (Inventario).
                </li>
                <li>
                  <strong className="text-slate-800">COD_FORMA_PAGO:</strong>{' '}
                  <span className="font-mono text-[11px]">01</span> Efectivo,{' '}
                  <span className="font-mono text-[11px]">20</span> Transferencia/Sist. Fin.,{' '}
                  <span className="font-mono text-[11px]">16</span> Débito,{' '}
                  <span className="font-mono text-[11px]">19</span> Crédito.
                </li>
                <li className="text-[11px] text-slate-500">
                  No borres <strong>ID</strong>, <strong>NUM_COMPROBANTE</strong> ni <strong>RUC_PROVEEDOR</strong>.
                </li>
              </ul>
            </div>
          </div>

          {/* Step 3: Upload */}
          <div>
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Paso 3 · Subir Excel actualizado
            </div>
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed p-4 transition-colors ${
                dragging
                  ? 'border-fiscal-700 bg-fiscal-50'
                  : 'border-slate-300 bg-white hover:border-slate-400'
              }`}
            >
              <div className="flex items-start gap-2.5">
                <Upload className="mt-0.5 h-4 w-4 shrink-0 text-fiscal-700" />
                <div className="text-xs text-slate-600">
                  {fileName ? (
                    <span>
                      Archivo cargado: <strong className="text-slate-900">{fileName}</strong>
                    </span>
                  ) : (
                    <span>
                      Arrastra tu archivo <strong>.xlsx</strong>, <strong>.xls</strong> o{' '}
                      <strong>.csv</strong> aquí, o selecciónalo desde tu equipo.
                    </span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {result && (
                  <button
                    type="button"
                    onClick={resetUpload}
                    className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                  >
                    Limpiar
                  </button>
                )}
                <button
                  type="button"
                  disabled={parsing}
                  onClick={() => fileRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-fiscal-800 disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {parsing ? 'Analizando...' : 'Seleccionar Excel'}
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={onFileChange}
                  className="hidden"
                />
              </div>
            </div>
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Preview */}
          {result && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-emerald-700">
                    Por actualizar
                  </div>
                  <div className="mt-0.5 text-lg font-bold tabular-nums text-emerald-900">
                    {result.summary.toUpdateCount}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    Sin cambios
                  </div>
                  <div className="mt-0.5 text-lg font-bold tabular-nums text-slate-800">
                    {result.unchangedCount}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-3">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    Crédito / Gasto
                  </div>
                  <div className="mt-0.5 text-xs font-semibold text-slate-800">
                    <span className="text-emerald-700">{result.summary.creditoCount} CT IVA</span>
                    {' · '}
                    <span className="text-amber-700">{result.summary.gastoCount} Gasto</span>
                  </div>
                </div>
                <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-amber-700">
                    No coinciden / Error
                  </div>
                  <div className="mt-0.5 text-lg font-bold tabular-nums text-amber-900">
                    {result.unmatchedRows.length + result.invalidRows.length}
                  </div>
                </div>
              </div>

              {(result.invalidRows.length > 0 || result.unmatchedRows.length > 0) && (
                <div className="rounded-md border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[11px] text-amber-900 space-y-1 max-h-28 overflow-y-auto">
                  {result.invalidRows.map((item) => (
                    <div key={`inv-${item.rowNum}`}>
                      <strong>Fila {item.rowNum} ({item.label}):</strong> {item.reason}
                    </div>
                  ))}
                  {result.unmatchedRows.slice(0, 10).map((item) => (
                    <div key={`unm-${item.rowNum}`}>
                      <strong>Fila {item.rowNum} ({item.label}):</strong> {item.reason}
                    </div>
                  ))}
                  {result.unmatchedRows.length > 10 && (
                    <div>... y {result.unmatchedRows.length - 10} fila(s) más sin coincidencia.</div>
                  )}
                </div>
              )}

              {result.updates.length > 0 ? (
                <div className="overflow-hidden rounded-lg border border-slate-200">
                  <div className="max-h-60 overflow-auto">
                    <table className="w-full min-w-[680px] border-collapse text-xs">
                      <thead className="sticky top-0 bg-slate-50">
                        <tr className="border-b border-slate-200 text-left text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                          <th className="px-3 py-2">Fecha</th>
                          <th className="px-3 py-2">Comprobante</th>
                          <th className="px-3 py-2">Proveedor</th>
                          <th className="px-3 py-2">Sustento / Clasificación</th>
                          <th className="px-3 py-2">Forma de pago</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {result.updates.map((u) => {
                          const nextIsCT = CREDITO_TRIBUTARIO_SUSTENTOS.has(u.nextSustento);
                          return (
                            <tr key={u.original.id}>
                              <td className="px-3 py-2 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                                {isoToSriDate(u.original.fechaEmision)}
                              </td>
                              <td className="px-3 py-2 font-mono text-[11px] font-medium text-slate-900 whitespace-nowrap">
                                {u.original.numeroComprobante}
                              </td>
                              <td className="px-3 py-2">
                                <div className="max-w-[180px] truncate text-slate-800">
                                  {u.original.razonSocialEmisor}
                                </div>
                                {u.warning && (
                                  <div className="text-[10px] text-amber-700">{u.warning}</div>
                                )}
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap">
                                <div className="flex items-center gap-1.5">
                                  {u.sustentoChanged ? (
                                    <span className="font-mono text-[10px] text-slate-400 line-through">
                                      {u.prevSustento}
                                    </span>
                                  ) : null}
                                  <span
                                    className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                                      nextIsCT
                                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                        : 'border-amber-200 bg-amber-50 text-amber-800'
                                    }`}
                                  >
                                    {u.nextSustento} · {nextIsCT ? 'Crédito IVA' : 'Costo/Gasto'}
                                  </span>
                                </div>
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap text-[11px]">
                                {u.formaPagoChanged ? (
                                  <span className="text-slate-400 line-through mr-1.5 font-mono text-[10px]">
                                    {u.prevFormaPago}
                                  </span>
                                ) : null}
                                <span className="font-medium text-slate-800">
                                  {u.nextFormaPago} · {getFormaPagoShort(u.nextFormaPago)}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <div className="rounded-md border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
                  No se detectaron cambios nuevos respecto a las compras ya registradas.
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
          <button
            type="button"
            onClick={handleClose}
            className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={!result || result.updates.length === 0}
            onClick={handleConfirm}
            className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            Aplicar actualización ({result?.updates.length ?? 0})
          </button>
        </div>
      </div>
    </div>
  );
}
