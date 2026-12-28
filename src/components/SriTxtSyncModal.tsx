import { ChangeEvent, DragEvent, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudDownload,
  Download,
  FileCode2,
  Loader2,
  RefreshCw,
  StopCircle,
  Upload,
  X,
} from 'lucide-react';
import type { Client, Comprobante, ComprobanteRecibido, IssuerConfig } from '../types/sri';
import { downloadTextFile, isoToSriDate } from '../utils/sri';
import { fetchSriXmlBatchApi } from '../utils/cloudApi';
import {
  ExtractedClaveInfo,
  OtherDownloadedXml,
  classifyAndParseDownloadedXml,
  extractClavesFromFiles,
  extractClavesFromText,
} from '../utils/sriTxtSync';

interface SriTxtSyncModalProps {
  activeRuc: string;
  issuer: IssuerConfig;
  existingComprobantes: Comprobante[];
  existingRecibidos: ComprobanteRecibido[];
  onImportVentas: (
    docs: Comprobante[],
    clients: Client[]
  ) => { added: number; duplicates: number; clientsAdded: number };
  onImportRecibidos: (
    records: ComprobanteRecibido[]
  ) => { added: number; updated?: number; duplicates: number };
  onClose: () => void;
}

interface FailedClaveEntry {
  info: ExtractedClaveInfo;
  status: 'NO_AUTORIZADO' | 'EN_PROCESO' | 'ERROR';
  mensaje: string;
}

const BATCH_SIZE = 12;

export function SriTxtSyncModal({
  activeRuc,
  issuer,
  existingComprobantes,
  existingRecibidos,
  onImportVentas,
  onImportRecibidos,
  onClose,
}: SriTxtSyncModalProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const stopRef = useRef(false);

  const [dragging, setDragging] = useState(false);
  const [showPaste, setShowPaste] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [fileErrors, setFileErrors] = useState<string[]>([]);
  const [claves, setClaves] = useState<ExtractedClaveInfo[]>([]);
  const [skipExisting, setSkipExisting] = useState(true);
  const [syncClients, setSyncClients] = useState(true);

  const [running, setRunning] = useState(false);
  const [progressDone, setProgressDone] = useState(0);
  const [progressTotal, setProgressTotal] = useState(0);
  const [liveCounts, setLiveCounts] = useState({
    ventas: 0,
    compras: 0,
    retenciones: 0,
    notas: 0,
    cedula: 0,
    otros: 0,
    fallidas: 0,
  });

  const [savedSummary, setSavedSummary] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [failedList, setFailedList] = useState<FailedClaveEntry[]>([]);
  const [otrosList, setOtrosList] = useState<OtherDownloadedXml[]>([]);
  const [cedulaList, setCedulaList] = useState<ComprobanteRecibido[]>([]);

  // Claves that already exist in the system WITH full XML detail (safe to skip)
  const existingCompleteClaves = useMemo(() => {
    const set = new Set<string>();
    for (const c of existingComprobantes) {
      if (c.claveAcceso && /^\d{49}$/.test(c.claveAcceso)) {
        set.add(c.claveAcceso);
      }
    }
    for (const r of existingRecibidos) {
      if (!r.claveAcceso || !/^\d{49}$/.test(r.claveAcceso)) continue;
      if (r.tipo === '07') {
        const hasXmlDetail =
          Boolean(r.detallesRetencion?.length) ||
          r.valorRetencionRenta > 0 ||
          r.valorRetencionIva > 0;
        if (hasXmlDetail) set.add(r.claveAcceso);
      } else if (r.importeTotal > 0 || r.valorSinImpuestos > 0) {
        set.add(r.claveAcceso);
      }
    }
    return set;
  }, [existingComprobantes, existingRecibidos]);

  const breakdown = useMemo(() => {
    const byType = new Map<string, { label: string; count: number }>();
    let alreadyLoaded = 0;
    for (const c of claves) {
      const prev = byType.get(c.codDoc) || { label: c.tipoLabel, count: 0 };
      prev.count += 1;
      byType.set(c.codDoc, prev);
      if (existingCompleteClaves.has(c.clave)) alreadyLoaded += 1;
    }
    return {
      types: Array.from(byType.entries()).sort((a, b) => a[0].localeCompare(b[0])),
      alreadyLoaded,
      pending: claves.length - alreadyLoaded,
    };
  }, [claves, existingCompleteClaves]);

  const mergeClaves = (incoming: ExtractedClaveInfo[]) => {
    setClaves((prev) => {
      const seen = new Set(prev.map((p) => p.clave));
      const merged = [...prev];
      for (const item of incoming) {
        if (!seen.has(item.clave)) {
          seen.add(item.clave);
          merged.push(item);
        }
      }
      return merged;
    });
  };

  const handleFiles = async (files: FileList | File[]) => {
    setFileErrors([]);
    setSyncError(null);
    setSavedSummary(null);
    const { claves: found, errors } = await extractClavesFromFiles(files);
    if (errors.length > 0) setFileErrors(errors);
    if (found.length > 0) {
      mergeClaves(found);
    }
  };

  const handlePasteAdd = () => {
    setFileErrors([]);
    setSyncError(null);
    const found = extractClavesFromText(pasteText);
    if (found.length === 0) {
      setFileErrors(['No se encontraron claves de acceso válidas de 49 dígitos en el texto pegado.']);
      return;
    }
    mergeClaves(found);
    setPasteText('');
    setShowPaste(false);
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

  const runSyncForQueue = async (queue: ExtractedClaveInfo[]) => {
    if (queue.length === 0) return;

    stopRef.current = false;
    setRunning(true);
    setSyncError(null);
    setSavedSummary(null);
    setFailedList([]);
    setOtrosList([]);
    setCedulaList([]);
    setProgressDone(0);
    setProgressTotal(queue.length);
    setLiveCounts({
      ventas: 0,
      compras: 0,
      retenciones: 0,
      notas: 0,
      cedula: 0,
      otros: 0,
      fallidas: 0,
    });

    const infoByClave = new Map<string, ExtractedClaveInfo>(queue.map((q) => [q.clave, q]));

    const accVentas: Comprobante[] = [];
    const accClientes: Client[] = [];
    const accRecibidos: ComprobanteRecibido[] = [];
    const accCedula: ComprobanteRecibido[] = [];
    const accOtros: OtherDownloadedXml[] = [];
    const accFailed: FailedClaveEntry[] = [];

    let ventasCnt = 0;
    let comprasCnt = 0;
    let retCnt = 0;
    let notasCnt = 0;
    let done = 0;
    let wasStopped = false;

    try {
      for (let i = 0; i < queue.length; i += BATCH_SIZE) {
        if (stopRef.current) {
          wasStopped = true;
          break;
        }
        const chunk = queue.slice(i, i + BATCH_SIZE).map((q) => q.clave);
        const { results } = await fetchSriXmlBatchApi(activeRuc, chunk);

        for (const item of results) {
          done += 1;
          const info = infoByClave.get(item.clave);
          if (item.status !== 'AUTORIZADO') {
            if (info) {
              accFailed.push({
                info,
                status: item.status,
                mensaje: item.mensaje || 'No disponible en el SRI.',
              });
            }
            continue;
          }

          const classified = classifyAndParseDownloadedXml(item, issuer);
          if (classified.bucket === 'venta' && classified.venta) {
            accVentas.push(classified.venta);
            if (classified.cliente) accClientes.push(classified.cliente);
            ventasCnt += 1;
          } else if (classified.bucket === 'recibido' && classified.recibido) {
            accRecibidos.push(classified.recibido);
            if (classified.recibido.tipo === '07') retCnt += 1;
            else if (classified.recibido.tipo === '04' || classified.recibido.tipo === '05') notasCnt += 1;
            else comprasCnt += 1;
          } else if (classified.bucket === 'cedula' && classified.recibido) {
            accCedula.push(classified.recibido);
          } else if (classified.bucket === 'otro' && classified.otro) {
            accOtros.push(classified.otro);
          } else if (info) {
            accFailed.push({
              info,
              status: 'ERROR',
              mensaje: 'El XML recibido del SRI no pudo ser interpretado.',
            });
          }
        }

        setProgressDone(done);
        setLiveCounts({
          ventas: ventasCnt,
          compras: comprasCnt,
          retenciones: retCnt,
          notas: notasCnt,
          cedula: accCedula.length,
          otros: accOtros.length,
          fallidas: accFailed.length,
        });
      }
    } catch (err) {
      setSyncError(
        err instanceof Error
          ? err.message
          : 'Ocurrió un error al consultar los comprobantes en el SRI.'
      );
    } finally {
      // Save everything downloaded atomically (single call per slice prevents stale state overwrites)
      const parts: string[] = [];
      if (accVentas.length > 0) {
        const vRes = onImportVentas(accVentas, syncClients ? accClientes : []);
        const sub: string[] = [`${vRes.added} venta(s) nueva(s)`];
        if (vRes.clientsAdded > 0) sub.push(`${vRes.clientsAdded} cliente(s) añadido(s)`);
        if (vRes.duplicates > 0) sub.push(`${vRes.duplicates} venta(s) ya existían`);
        parts.push(sub.join(', '));
      }
      if (accRecibidos.length > 0) {
        const rRes = onImportRecibidos(accRecibidos);
        const sub: string[] = [];
        if (rRes.added > 0) sub.push(`${rRes.added} compra(s)/ret./NC/ND añadida(s)`);
        if (rRes.updated && rRes.updated > 0) sub.push(`${rRes.updated} actualizada(s) con XML`);
        if (rRes.duplicates > 0) sub.push(`${rRes.duplicates} ya existían`);
        if (sub.length > 0) parts.push(sub.join(', '));
      }

      setFailedList(accFailed);
      setOtrosList(accOtros);
      setCedulaList(accCedula);

      if (parts.length > 0) {
        setSavedSummary(
          `${wasStopped ? 'Descarga detenida y guardada: ' : 'Sincronización completada: '}${parts.join(' · ')}.`
        );
      } else if (wasStopped) {
        setSavedSummary('Descarga detenida. No hubo nuevos documentos para guardar.');
      } else if (accOtros.length > 0 || accCedula.length > 0) {
        setSavedSummary(
          'Descarga completada. Revisa abajo los documentos separados o descargables.'
        );
      } else if (accFailed.length > 0) {
        setSavedSummary(null);
      }

      setRunning(false);
    }
  };

  const handleStart = () => {
    const queue = skipExisting
      ? claves.filter((c) => !existingCompleteClaves.has(c.clave))
      : claves;
    void runSyncForQueue(queue);
  };

  const handleRetryFailed = () => {
    const retryQueue = failedList.map((f) => f.info);
    void runSyncForQueue(retryQueue);
  };

  const progressPct =
    progressTotal > 0 ? Math.min(100, Math.round((progressDone / progressTotal) * 100)) : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 no-print"
      role="dialog"
      aria-modal="true"
      aria-label="Sincronizar XML desde SRI (.txt)"
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-lg border border-slate-200 bg-white">
        {/* Top brand bar */}
        <div className="flex h-[3px] w-full shrink-0">
          <div className="flex-1 bg-fiscal-700" />
          <div className="w-24 bg-brand-red-600" />
        </div>

        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-start gap-3">
            <CloudDownload className="mt-0.5 h-5 w-5 shrink-0 text-fiscal-700" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Sincronizar XML desde SRI en Línea (.txt)
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Sube el archivo <strong>.txt</strong> descargado del SRI y el sistema bajará automáticamente cada XML oficial de facturas emitidas, notas de crédito, compras y retenciones — sin pedir tu contraseña del SRI.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={running}
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Quick guide */}
          <div className="rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[11px] text-slate-600">
            <strong className="text-slate-800">Cómo obtener el archivo:</strong> Ingresa a{' '}
            <span className="font-mono text-fiscal-700">srienlinea.sri.gob.ec</span> → Facturación Electrónica → Comprobantes Electrónicos Recibidos (o Emitidos) → Consulta por mes → <strong>Descargar reporte (.txt)</strong>.
          </div>

          {/* Drop zone */}
          {!running && (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              className={`flex flex-col items-center justify-center rounded-lg border border-dashed p-5 text-center transition-colors ${
                dragging
                  ? 'border-fiscal-600 bg-fiscal-50'
                  : 'border-slate-300 bg-slate-50/70'
              }`}
            >
              <Upload className="h-6 w-6 text-fiscal-700" />
              <p className="mt-2 text-xs font-medium text-slate-800">
                Arrastra uno o varios archivos .txt / .csv del SRI aquí
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Puedes mezclar el reporte de <strong>Emitidos</strong> y el de <strong>Recibidos</strong> en la misma subida; el sistema los clasifica solo.
              </p>
              <div className="mt-3.5 flex flex-wrap items-center justify-center gap-2">
                <input
                  ref={inputRef}
                  type="file"
                  multiple
                  accept=".txt,.csv,.tsv"
                  onChange={onFileChange}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-fiscal-800"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Seleccionar .txt del SRI
                </button>
                <button
                  type="button"
                  onClick={() => setShowPaste((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Pegar claves de acceso
                </button>
                {claves.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setClaves([]);
                      setFailedList([]);
                      setOtrosList([]);
                      setCedulaList([]);
                      setSavedSummary(null);
                      setSyncError(null);
                    }}
                    className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
                  >
                    Limpiar lista
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Optional paste box */}
          {showPaste && !running && (
            <div className="space-y-2 rounded-md border border-slate-200 bg-white p-3">
              <label className="block text-xs font-medium text-slate-700">
                Pega una o varias claves de acceso de 49 dígitos (o texto copiado del SRI):
              </label>
              <textarea
                rows={4}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder="2412202601092563255600120010020000000021234567811"
                className="w-full rounded-md border border-slate-300 p-2 font-mono text-xs text-slate-800 focus:border-fiscal-600 focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowPaste(false);
                    setPasteText('');
                  }}
                  className="rounded-md border border-slate-300 px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handlePasteAdd}
                  className="rounded-md bg-fiscal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-fiscal-800"
                >
                  Agregar claves
                </button>
              </div>
            </div>
          )}

          {/* Errors */}
          {fileErrors.length > 0 && (
            <div className="space-y-1 rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-700">
              {fileErrors.map((err, i) => (
                <div key={i}>{err}</div>
              ))}
            </div>
          )}

          {syncError && (
            <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-700">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{syncError}</span>
            </div>
          )}

          {/* Pre-sync summary */}
          {claves.length > 0 && (
            <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    {claves.length} clave(s) única(s) detectada(s)
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {breakdown.pending} nueva(s) o sin XML completo · {breakdown.alreadyLoaded} ya cargada(s) en el sistema
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 text-[11px] text-slate-600">
                  {breakdown.types.map(([cod, info]) => (
                    <span
                      key={cod}
                      className="rounded border border-slate-200 bg-slate-50 px-2 py-1 font-medium"
                    >
                      {info.label}: <span className="font-mono font-semibold text-slate-900">{info.count}</span>
                    </span>
                  ))}
                </div>
              </div>

              {!running && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
                  <div className="flex flex-col gap-1.5 text-xs text-slate-700">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={skipExisting}
                        onChange={(e) => setSkipExisting(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      Omitir los {breakdown.alreadyLoaded} comprobante(s) que ya tienen detalle XML completo
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={syncClients}
                        onChange={(e) => setSyncClients(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      Registrar clientes nuevos en el catálogo al importar ventas emitidas
                    </label>
                  </div>
                  <button
                    type="button"
                    disabled={(skipExisting ? breakdown.pending : claves.length) === 0}
                    onClick={handleStart}
                    className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-4 py-2 text-xs font-medium text-white hover:bg-fiscal-800 disabled:opacity-50 whitespace-nowrap"
                  >
                    <CloudDownload className="h-3.5 w-3.5" />
                    Descargar {skipExisting ? breakdown.pending : claves.length} XML desde el SRI
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Live progress & counters */}
          {(running || progressTotal > 0) && (
            <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-medium text-slate-800">
                  {running ? (
                    <Loader2 className="h-4 w-4 animate-spin text-fiscal-700" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  )}
                  <span>
                    {running
                      ? `Consultando al SRI... ${progressDone} de ${progressTotal} (${progressPct}%)`
                      : `Consultadas ${progressDone} de ${progressTotal} claves`}
                  </span>
                </div>
                {running && (
                  <button
                    type="button"
                    onClick={() => {
                      stopRef.current = true;
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-red-300 bg-white px-2.5 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50"
                  >
                    <StopCircle className="h-3.5 w-3.5" />
                    Detener y guardar
                  </button>
                )}
              </div>

              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                <div
                  className="h-full bg-fiscal-700 transition-all duration-200"
                  style={{ width: `${progressPct}%` }}
                />
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
                <div className="rounded border border-slate-200 bg-white p-2.5">
                  <div className="text-[10px] text-slate-500">Ventas (01/04)</div>
                  <div className="font-mono text-base font-bold tabular-nums text-fiscal-700">
                    {liveCounts.ventas}
                  </div>
                </div>
                <div className="rounded border border-slate-200 bg-white p-2.5">
                  <div className="text-[10px] text-slate-500">Compras (01/03)</div>
                  <div className="font-mono text-base font-bold tabular-nums text-slate-900">
                    {liveCounts.compras}
                  </div>
                </div>
                <div className="rounded border border-slate-200 bg-white p-2.5">
                  <div className="text-[10px] text-slate-500">Retenciones (07)</div>
                  <div className="font-mono text-base font-bold tabular-nums text-slate-900">
                    {liveCounts.retenciones}
                  </div>
                </div>
                <div className="rounded border border-slate-200 bg-white p-2.5">
                  <div className="text-[10px] text-slate-500">NC / ND recib.</div>
                  <div className="font-mono text-base font-bold tabular-nums text-slate-900">
                    {liveCounts.notas}
                  </div>
                </div>
                <div className="rounded border border-slate-200 bg-white p-2.5">
                  <div className="text-[10px] text-slate-500">Cédula / Otros</div>
                  <div className="font-mono text-base font-bold tabular-nums text-slate-600">
                    {liveCounts.cedula + liveCounts.otros}
                  </div>
                </div>
                <div className="rounded border border-slate-200 bg-white p-2.5">
                  <div className="text-[10px] text-slate-500">Sin XML / Error</div>
                  <div className="font-mono text-base font-bold tabular-nums text-brand-red-600">
                    {liveCounts.fallidas}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Save result banner */}
          {savedSummary && (
            <div className="flex items-start gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{savedSummary}</span>
            </div>
          )}

          {/* Separated cedula notice */}
          {cedulaList.length > 0 && (
            <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  <strong>{cedulaList.length}</strong> comprobante(s) fueron emitidos a una{' '}
                  <strong>cédula</strong> (no al RUC de 13 dígitos) y se separaron automáticamente para mantener limpia la contabilidad del RUC.
                </span>
              </div>
            </div>
          )}

          {/* Other XMLs (Guías 06 / emitted Retenciones 07) */}
          {otrosList.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="text-xs font-semibold text-slate-800">
                  Otros XML descargados ({otrosList.length} — guías o retenciones emitidas)
                </div>
              </div>
              <div className="max-h-48 overflow-auto rounded-md border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-50 text-[11px] text-slate-600">
                    <tr>
                      <th className="px-3 py-2 font-medium">Tipo</th>
                      <th className="px-3 py-2 font-medium">Número</th>
                      <th className="px-3 py-2 font-medium">Fecha</th>
                      <th className="px-3 py-2 text-right font-medium">XML</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {otrosList.map((o) => (
                      <tr key={o.clave}>
                        <td className="px-3 py-1.5 text-slate-800">{o.tipoLabel}</td>
                        <td className="px-3 py-1.5 font-mono tabular-nums text-slate-700">
                          {o.serie}
                        </td>
                        <td className="px-3 py-1.5 font-mono tabular-nums text-slate-600">
                          {o.fechaEmisionISO ? isoToSriDate(o.fechaEmisionISO) : '-'}
                        </td>
                        <td className="px-3 py-1.5 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              downloadTextFile(`${o.codDoc}_${o.serie}.xml`, o.xml)
                            }
                            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-fiscal-700 hover:bg-fiscal-50"
                          >
                            <Download className="h-3 w-3" />
                            Descargar
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Failed / not found keys */}
          {failedList.length > 0 && !running && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-red-700">
                  Pendientes o no disponibles en el SRI ({failedList.length})
                </div>
                <button
                  type="button"
                  onClick={handleRetryFailed}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                >
                  <RefreshCw className="h-3 w-3" />
                  Reintentar pendientes
                </button>
              </div>
              <div className="max-h-48 overflow-auto rounded-md border border-red-200">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-red-50 text-[11px] text-red-800">
                    <tr>
                      <th className="px-3 py-2 font-medium">Tipo</th>
                      <th className="px-3 py-2 font-medium">Número</th>
                      <th className="px-3 py-2 font-medium">Detalle SRI</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-red-100">
                    {failedList.slice(0, 100).map((f) => (
                      <tr key={f.info.clave}>
                        <td className="px-3 py-1.5 text-slate-800 whitespace-nowrap">
                          {f.info.tipoLabel}
                        </td>
                        <td className="px-3 py-1.5 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {f.info.serie}
                        </td>
                        <td className="px-3 py-1.5 text-slate-600">{f.mensaje}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-5 py-3 text-[11px] text-slate-500">
          <div className="flex items-center gap-1.5">
            <FileCode2 className="h-3.5 w-3.5 text-fiscal-700" />
            <span>Consulta directa al servicio oficial de autorización del SRI (sin clave fiscal).</span>
          </div>
          <button
            type="button"
            disabled={running}
            onClick={onClose}
            className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}
