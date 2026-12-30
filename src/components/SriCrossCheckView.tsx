import { ChangeEvent, DragEvent, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  CloudDownload,
  Download,
  Eye,
  FilePlus2,
  FileSpreadsheet,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  Comprobante,
  ComprobanteRecibido,
  TIPOS_RECIBIDOS_LABELS,
} from '../types/sri';
import { formatMoney, isoToSriDate, round2, todayISO } from '../utils/sri';
import {
  downloadSriImportTemplate,
  exportReceivedCsv,
  parseSriUploadFiles,
} from '../utils/sriImportParser';
import { PhysicalDocModal } from './PhysicalDocModal';
import { PurchaseAtsExcelModal } from './PurchaseAtsExcelModal';

interface SriCrossCheckViewProps {
  comprobantesEmitidos: Comprobante[];
  recibidos: ComprobanteRecibido[];
  issuerRuc?: string;
  onImportRecibidos: (
    records: ComprobanteRecibido[]
  ) => { added: number; updated?: number; duplicates: number };
  onBatchUpdateRecibidos?: (records: ComprobanteRecibido[]) => void;
  onDeleteRecibido: (id: string) => void;
  onClearRecibidos: () => void;
  onViewVenta: (doc: Comprobante) => void;
  onOpenSriSync?: () => void;
}

type CruceTab = 'resumen' | 'compras' | 'nc' | 'nd' | 'retenciones' | 'separados';
type OriginFilter = 'ALL' | 'ELECTRONICO' | 'FISICO';

export function SriCrossCheckView({
  comprobantesEmitidos,
  recibidos,
  issuerRuc = '',
  onImportRecibidos,
  onBatchUpdateRecibidos,
  onDeleteRecibido,
  onClearRecibidos,
  onViewVenta,
  onOpenSriSync,
}: SriCrossCheckViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [tab, setTab] = useState<CruceTab>('resumen');
  const [originFilter, setOriginFilter] = useState<OriginFilter>('ALL');
  const [physicalOpen, setPhysicalOpen] = useState(false);
  const [excelAtsOpen, setExcelAtsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [dragging, setDragging] = useState(false);
  const [importing, setImporting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [excludedRecords, setExcludedRecords] = useState<ComprobanteRecibido[]>([]);

  const setPeriodPreset = (preset: 'today' | 'month' | 'all') => {
    const today = todayISO();
    if (preset === 'today') {
      setDateFrom(today);
      setDateTo(today);
    } else if (preset === 'month') {
      const now = new Date();
      const start = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
      setDateFrom(start);
      setDateTo(today);
    } else {
      setDateFrom('');
      setDateTo('');
    }
  };

  const handleFiles = async (files: FileList | File[]) => {
    if (!files || files.length === 0) return;
    setImporting(true);
    setFeedback(null);
    try {
      const { records, excludedCedula, errors } = await parseSriUploadFiles(files);

      if (excludedCedula.length > 0) {
        setExcludedRecords((prev) => {
          const seen = new Set(
            prev.map((r) => `${r.tipo}|${r.claveAcceso || `${r.rucEmisor}|${r.numeroComprobante}`}`)
          );
          const fresh: ComprobanteRecibido[] = [];
          for (const item of excludedCedula) {
            const k = `${item.tipo}|${item.claveAcceso || `${item.rucEmisor}|${item.numeroComprobante}`}`;
            if (!seen.has(k)) {
              seen.add(k);
              fresh.push(item);
            }
          }
          return [...fresh, ...prev];
        });
      }

      if (records.length > 0) {
        const { added, updated = 0, duplicates } = onImportRecibidos(records);
        const parts: string[] = [];
        if (added > 0) parts.push(`Se importaron ${added} comprobantes con RUC`);
        if (updated > 0) parts.push(`${updated} actualizados con detalle XML`);
        if (added === 0 && updated === 0) parts.push('No hubo registros nuevos con RUC');
        if (duplicates > 0) parts.push(`${duplicates} duplicados omitidos`);
        if (excludedCedula.length > 0) {
          parts.push(
            `${excludedCedula.length} con cédula separados (no cargados)`
          );
        }
        if (errors.length > 0) parts.push(`aviso: ${errors[0]}`);
        setFeedback({ type: 'ok', text: parts.join(' · ') + '.' });
      } else if (excludedCedula.length > 0) {
        setFeedback({
          type: 'ok',
          text: `No se cargaron comprobantes: ${excludedCedula.length} ${
            excludedCedula.length === 1
              ? 'registro está emitido con cédula y fue separado'
              : 'registros están emitidos con cédula y fueron separados'
          } (solo se cargan comprobantes con RUC).`,
        });
        setTab('separados');
      } else {
        setFeedback({
          type: 'err',
          text: errors[0] || 'No se encontraron comprobantes válidos en los archivos.',
        });
      }
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    handleFiles(e.dataTransfer.files);
  };

  const onFileInput = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) handleFiles(e.target.files);
  };

  const inRange = (isoDate: string) => {
    if (dateFrom && isoDate < dateFrom) return false;
    if (dateTo && isoDate > dateTo) return false;
    return true;
  };

  const analysis = useMemo(() => {
    const activeSales = comprobantesEmitidos
      .filter((c) => c.estado !== 'ANULADO')
      .filter((c) => inRange(c.fechaEmision));
    const facturasVenta = activeSales.filter((c) => c.tipoDocumento === '01');
    const ncVenta = activeSales.filter((c) => c.tipoDocumento === '04');

    const ventasSub = round2(
      facturasVenta.reduce((s, f) => s + f.totales.totalSinImpuestos, 0) -
        ncVenta.reduce((s, n) => s + n.totales.totalSinImpuestos, 0)
    );
    const ventasIva = round2(
      facturasVenta.reduce((s, f) => s + f.totales.totalIva, 0) -
        ncVenta.reduce((s, n) => s + n.totales.totalIva, 0)
    );
    const ventasTotal = round2(
      facturasVenta.reduce((s, f) => s + f.totales.importeTotal, 0) -
        ncVenta.reduce((s, n) => s + n.totales.importeTotal, 0)
    );

    const recInRange = recibidos.filter((r) => inRange(r.fechaEmision));
    const compras = recInRange.filter((r) => r.tipo === '01' || r.tipo === '02' || r.tipo === '03');
    const ncRec = recInRange.filter((r) => r.tipo === '04');
    const ndRec = recInRange.filter((r) => r.tipo === '05');
    const retenciones = recInRange.filter((r) => r.tipo === '07');

    const comprasBrutas = round2(compras.reduce((s, c) => s + c.importeTotal, 0));
    const ncRecMonto = round2(ncRec.reduce((s, c) => s + c.importeTotal, 0));
    const ndRecMonto = round2(ndRec.reduce((s, c) => s + c.importeTotal, 0));
    const comprasNetas = round2(comprasBrutas + ndRecMonto - ncRecMonto);

    const comprasSubNeto = round2(
      compras.reduce((s, c) => s + c.valorSinImpuestos, 0) +
        ndRec.reduce((s, c) => s + c.valorSinImpuestos, 0) -
        ncRec.reduce((s, c) => s + c.valorSinImpuestos, 0)
    );
    const comprasIvaNeto = round2(
      compras.reduce((s, c) => s + c.iva, 0) +
        ndRec.reduce((s, c) => s + c.iva, 0) -
        ncRec.reduce((s, c) => s + c.iva, 0)
    );

    const retRentaTotal = round2(retenciones.reduce((s, r) => s + r.valorRetencionRenta, 0));
    const retIvaTotal = round2(retenciones.reduce((s, r) => s + r.valorRetencionIva, 0));
    const retTotalDocs = round2(retenciones.reduce((s, r) => s + r.importeTotal, 0));

    // Positive => IVA por pagar; Negative => Crédito tributario a favor
    const saldoIva = round2(ventasIva - comprasIvaNeto - retIvaTotal);
    const utilidadOperativaEst = round2(ventasSub - comprasSubNeto);

    // Cross-match retentions against issued sales invoices
    const salesByNum = new Map<string, Comprobante>();
    for (const f of comprobantesEmitidos) {
      if (f.tipoDocumento === '01') salesByNum.set(f.numeroCompleto, f);
    }

    const retCruce = retenciones.map((ret) => {
      const targetNum =
        ret.numDocModificado ||
        ret.detallesRetencion?.find((d) => d.numDocSustento)?.numDocSustento ||
        '';
      const matchedFactura = targetNum ? salesByNum.get(targetNum) : undefined;
      const isTxtSummaryOnly =
        !targetNum &&
        ret.valorRetencionRenta === 0 &&
        ret.valorRetencionIva === 0 &&
        ret.importeTotal === 0 &&
        !ret.detallesRetencion?.length;
      return {
        retencion: ret,
        facturaSustentoNum: targetNum,
        matchedFactura,
        estadoCruce: matchedFactura
          ? ('CRUZADA' as const)
          : targetNum
          ? ('NO_ENCONTRADA' as const)
          : isTxtSummaryOnly
          ? ('PENDIENTE_XML' as const)
          : ('SIN_REFERENCIA' as const),
      };
    });

    const retencionesSinDetalleXml = retCruce.filter((r) => r.estadoCruce === 'PENDIENTE_XML').length;

    // Cross-match received NC/ND against received purchases (RUC + serie first)
    const comprasByRucAndNum = new Map<string, ComprobanteRecibido>();
    const comprasByNum = new Map<string, ComprobanteRecibido>();
    for (const c of recibidos) {
      if (c.tipo === '01' || c.tipo === '03') {
        comprasByRucAndNum.set(`${c.rucEmisor}|${c.numeroComprobante}`, c);
        if (!comprasByNum.has(c.numeroComprobante)) {
          comprasByNum.set(c.numeroComprobante, c);
        }
      }
    }
    const notasCruce = [...ncRec, ...ndRec].map((n) => ({
      nota: n,
      matchedCompra: n.numDocModificado
        ? comprasByRucAndNum.get(`${n.rucEmisor}|${n.numDocModificado}`) ||
          comprasByNum.get(n.numDocModificado)
        : undefined,
    }));

    return {
      ventasSub,
      ventasIva,
      ventasTotal,
      facturasVentaCount: facturasVenta.length,
      ncVentaCount: ncVenta.length,
      compras,
      ncRec,
      ndRec,
      retenciones,
      comprasNetas,
      comprasSubNeto,
      comprasIvaNeto,
      retRentaTotal,
      retIvaTotal,
      retTotalDocs,
      saldoIva,
      utilidadOperativaEst,
      retCruce,
      retencionesSinDetalleXml,
      notasCruce,
      recInRange,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comprobantesEmitidos, recibidos, dateFrom, dateTo]);

  const filterList = (items: ComprobanteRecibido[]) => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (r) =>
        r.razonSocialEmisor.toLowerCase().includes(q) ||
        r.rucEmisor.toLowerCase().includes(q) ||
        r.numeroComprobante.toLowerCase().includes(q) ||
        (r.numDocModificado || '').toLowerCase().includes(q)
    );
  };

  const tabRows = useMemo(() => {
    if (tab === 'compras') {
      const base = filterList(analysis.compras);
      if (originFilter === 'FISICO') return base.filter((r) => r.esFisico || r.tipo === '02');
      if (originFilter === 'ELECTRONICO') return base.filter((r) => !r.esFisico && r.tipo !== '02');
      return base;
    }
    if (tab === 'nc') return filterList(analysis.ncRec);
    if (tab === 'nd') return filterList(analysis.ndRec);
    if (tab === 'retenciones') return filterList(analysis.retenciones);
    if (tab === 'separados') return filterList(excludedRecords);
    return [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, analysis, search, excludedRecords, originFilter]);

  const comprasPhysicalCount = useMemo(
    () => analysis.compras.filter((r) => r.esFisico || r.tipo === '02').length,
    [analysis.compras]
  );

  const separatedSummary = useMemo(() => {
    const total = round2(excludedRecords.reduce((s, r) => s + r.importeTotal, 0));
    const facturas = excludedRecords.filter(
      (r) => r.tipo === '01' || r.tipo === '02' || r.tipo === '03'
    ).length;
    const nc = excludedRecords.filter((r) => r.tipo === '04').length;
    const nd = excludedRecords.filter((r) => r.tipo === '05').length;
    const ret = excludedRecords.filter((r) => r.tipo === '07').length;
    return { total, facturas, nc, nd, ret };
  }, [excludedRecords]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Cruce SRI (Compras y Retenciones)
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Importa el archivo descargado del SRI para cruzar facturas de compras, notas de crédito, notas de débito y retenciones contra tus ventas
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPhysicalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-fiscal-800 whitespace-nowrap"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            Registrar comprobante físico
          </button>
          <button
            type="button"
            onClick={downloadSriImportTemplate}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Plantilla CSV
          </button>
          <button
            type="button"
            onClick={() => setExcelAtsOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Excel ATS
          </button>
          <button
            type="button"
            onClick={() =>
              exportReceivedCsv(
                analysis.recInRange,
                `SRI_Recibidos_${dateFrom || 'inicio'}_${dateTo || 'fin'}.csv`
              )
            }
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Exportar CSV
          </button>
        </div>
      </div>

      {/* Upload Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={`flex flex-wrap items-center justify-between gap-4 rounded-lg border border-dashed p-5 transition-colors ${
          dragging
            ? 'border-fiscal-700 bg-fiscal-50'
            : 'border-slate-300 bg-white hover:border-slate-400'
        }`}
      >
        <div className="flex items-start gap-3">
          <Upload className="mt-0.5 h-5 w-5 shrink-0 text-fiscal-700" />
          <div>
            <div className="text-sm font-semibold text-slate-900">
              Subir archivo de comprobantes recibidos del SRI
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Acepta <strong className="text-slate-700">.txt</strong> (exportación directa de SRI en línea),{' '}
              <strong className="text-slate-700">.xlsx / .xls</strong> (Excel),{' '}
              <strong className="text-slate-700">.csv</strong> y archivos{' '}
              <strong className="text-slate-700">.xml</strong>. Solo se cargan comprobantes con{' '}
              <strong className="text-slate-700">RUC del receptor (13 dígitos)</strong>; los emitidos con cédula se separan automáticamente y no se cargan.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onOpenSriSync && (
            <button
              type="button"
              onClick={onOpenSriSync}
              className="inline-flex items-center gap-1.5 rounded-md border border-fiscal-300 bg-fiscal-50 px-3.5 py-2 text-xs font-medium text-fiscal-700 hover:bg-fiscal-100 whitespace-nowrap"
            >
              <CloudDownload className="h-3.5 w-3.5" />
              Descargar XML del SRI (.txt)
            </button>
          )}
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".txt,.csv,.tsv,.xlsx,.xls,.xml"
            onChange={onFileInput}
            className="hidden"
          />
          <button
            type="button"
            disabled={importing}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-4 py-2 text-xs font-medium text-white hover:bg-fiscal-800 disabled:opacity-60 whitespace-nowrap"
          >
            <Upload className="h-3.5 w-3.5" />
            {importing ? 'Procesando...' : 'Seleccionar archivos'}
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-4 py-2.5 text-xs ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{feedback.text}</span>
          </div>
          {feedback.type === 'ok' && analysis.compras.length > 0 && (
            <button
              type="button"
              onClick={() => setExcelAtsOpen(true)}
              className="inline-flex items-center gap-1.5 rounded border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Clasificar en Excel ATS
            </button>
          )}
        </div>
      )}

      {/* Filter & Period Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-md bg-slate-100 p-0.5">
            {([
              { id: 'resumen' as const, label: 'Resumen y cruce' },
              { id: 'compras' as const, label: `Compras (${analysis.compras.length})` },
              { id: 'nc' as const, label: `N. Crédito (${analysis.ncRec.length})` },
              { id: 'nd' as const, label: `N. Débito (${analysis.ndRec.length})` },
              { id: 'retenciones' as const, label: `Retenciones (${analysis.retenciones.length})` },
              ...(excludedRecords.length > 0
                ? [{ id: 'separados' as const, label: `Separados cédula (${excludedRecords.length})` }]
                : []),
            ]).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`rounded px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  tab === t.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs tabular-nums"
            aria-label="Fecha desde"
          />
          <span className="text-xs text-slate-400">a</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs tabular-nums"
            aria-label="Fecha hasta"
          />
          <button
            type="button"
            onClick={() => setPeriodPreset('month')}
            className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-100"
          >
            Mes
          </button>
          <button
            type="button"
            onClick={() => setPeriodPreset('all')}
            className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-100"
          >
            Todo
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white sm:grid-cols-2 sm:divide-x sm:divide-y-0 lg:grid-cols-4">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Compras netas SRI</div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {formatMoney(analysis.comprasNetas)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {analysis.compras.length} fact. · +{analysis.ndRec.length} ND · -{analysis.ncRec.length} NC
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">IVA crédito tributario</div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {formatMoney(analysis.comprasIvaNeto)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Ventas IVA: <span className="font-mono tabular-nums">{formatMoney(analysis.ventasIva)}</span>
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Retenciones recibidas</div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {formatMoney(
              analysis.retRentaTotal + analysis.retIvaTotal > 0
                ? analysis.retRentaTotal + analysis.retIvaTotal
                : analysis.retTotalDocs
            )}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Renta {formatMoney(analysis.retRentaTotal)} · IVA {formatMoney(analysis.retIvaTotal)}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">
            {analysis.saldoIva >= 0 ? 'IVA estimado a pagar' : 'Crédito IVA a favor'}
          </div>
          <div
            className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${
              analysis.saldoIva >= 0 ? 'text-fiscal-700' : 'text-emerald-700'
            }`}
          >
            {formatMoney(Math.abs(analysis.saldoIva))}
          </div>
          <div className="mt-1 text-xs text-slate-500">Referencial (tipo Form. 104)</div>
        </div>
      </div>

      {excludedRecords.length > 0 && tab !== 'separados' && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
          <span>
            Se separaron <strong className="font-semibold tabular-nums">{excludedRecords.length}</strong> comprobantes emitidos con cédula (
            <strong className="font-mono font-semibold tabular-nums">{formatMoney(separatedSummary.total)}</strong>
            ). <strong className="font-semibold">No fueron cargados</strong> en Compras, Retenciones, F104 ni ATS.
          </span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setTab('separados')}
              className="font-semibold text-amber-900 underline underline-offset-2 hover:text-amber-950"
            >
              Ver separados
            </button>
            <button
              type="button"
              onClick={() => exportReceivedCsv(excludedRecords, 'SRI_Separados_Cedula.csv')}
              className="inline-flex items-center gap-1 font-medium text-amber-900 hover:underline"
            >
              <Download className="h-3.5 w-3.5" />
              CSV
            </button>
          </div>
        </div>
      )}

      {tab === 'resumen' ? (
        <div className="space-y-6">
          {/* Side-by-side Fiscal Cross-Check Summary */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-6">
              <h2 className="mb-3 text-sm font-semibold text-slate-900">
                Liquidación referencial de IVA (Ventas vs Compras)
              </h2>
              <dl className="divide-y divide-slate-100 text-xs">
                <div className="flex justify-between py-2.5">
                  <dt className="text-slate-600">IVA en ventas netas (Facturas − NC emitidas)</dt>
                  <dd className="font-mono font-semibold tabular-nums text-slate-900">
                    {formatMoney(analysis.ventasIva)}
                  </dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-slate-600">(−) IVA en compras + ND − NC recibidas</dt>
                  <dd className="font-mono tabular-nums text-slate-700">
                    -{formatMoney(analysis.comprasIvaNeto)}
                  </dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-slate-600">(−) Retenciones de IVA recibidas</dt>
                  <dd className="font-mono tabular-nums text-slate-700">
                    -{formatMoney(analysis.retIvaTotal)}
                  </dd>
                </div>
                <div className="flex justify-between pt-3 text-sm font-bold text-slate-900">
                  <dt>{analysis.saldoIva >= 0 ? 'Saldo IVA por pagar' : 'Crédito tributario a favor'}</dt>
                  <dd
                    className={`font-mono tabular-nums ${
                      analysis.saldoIva >= 0 ? 'text-fiscal-700' : 'text-emerald-700'
                    }`}
                  >
                    {formatMoney(Math.abs(analysis.saldoIva))}
                  </dd>
                </div>
              </dl>
            </section>

            <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-6">
              <h2 className="mb-3 text-sm font-semibold text-slate-900">
                Resultado operativo neto (Sin impuestos)
              </h2>
              <dl className="divide-y divide-slate-100 text-xs">
                <div className="flex justify-between py-2.5">
                  <dt className="text-slate-600">Ingresos netos (Subtotal ventas − NC)</dt>
                  <dd className="font-mono font-semibold tabular-nums text-slate-900">
                    {formatMoney(analysis.ventasSub)}
                  </dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-slate-600">(−) Costos/gastos netos (Compras + ND − NC)</dt>
                  <dd className="font-mono tabular-nums text-slate-700">
                    -{formatMoney(analysis.comprasSubNeto)}
                  </dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-slate-600">Retenciones en la fuente (Renta a favor)</dt>
                  <dd className="font-mono tabular-nums text-emerald-700">
                    {formatMoney(analysis.retRentaTotal)}
                  </dd>
                </div>
                <div className="flex justify-between pt-3 text-sm font-bold text-slate-900">
                  <dt>Diferencia bruta (Ventas − Compras)</dt>
                  <dd className="font-mono tabular-nums text-slate-900">
                    {formatMoney(analysis.utilidadOperativaEst)}
                  </dd>
                </div>
              </dl>
            </section>
          </div>

          {/* Retenciones vs Facturas de Venta Cross-check table */}
          <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Cruce de retenciones recibidas vs facturas de venta
                </h2>
                <p className="text-xs text-slate-500">
                  Verifica automáticamente si cada retención coincide con una factura emitida en Sistema Contable y Facturación Ecuaservises
                </p>
              </div>
              <span className="text-xs text-slate-500">{analysis.retCruce.length} retenciones</span>
            </div>
            {analysis.retencionesSinDetalleXml > 0 && (
              <div className="border-b border-amber-200 bg-amber-50 px-5 py-2.5 text-xs text-amber-800">
                {analysis.retencionesSinDetalleXml}{' '}
                {analysis.retencionesSinDetalleXml === 1
                  ? 'retención fue importada desde un archivo .txt del SRI'
                  : 'retenciones fueron importadas desde un archivo .txt del SRI'}
                , que no incluye montos retenidos ni número de factura sustento. Sube sus archivos{' '}
                <strong className="font-semibold">.xml</strong> arriba para completar Renta/IVA y cruzarlas automáticamente.
              </div>
            )}
            {analysis.retCruce.length === 0 ? (
              <div className="px-6 py-8 text-center text-xs text-slate-500">
                No hay retenciones recibidas en este período. Sube tus archivos del SRI arriba para cruzarlas.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-left font-medium text-slate-600">
                      <th className="px-4 py-2.5">Retención Nro.</th>
                      <th className="px-4 py-2.5">Agente de retención (Cliente)</th>
                      <th className="px-4 py-2.5">Factura sustento</th>
                      <th className="px-4 py-2.5">Estado del cruce</th>
                      <th className="px-4 py-2.5 text-right">Ret. Renta</th>
                      <th className="px-4 py-2.5 text-right">Ret. IVA</th>
                      <th className="px-4 py-2.5 text-right">Total Ret.</th>
                      <th className="px-4 py-2.5 text-right">Ver</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {analysis.retCruce.map(({ retencion, facturaSustentoNum, matchedFactura, estadoCruce }) => (
                      <tr key={retencion.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 font-mono tabular-nums text-slate-900 whitespace-nowrap">
                          {retencion.numeroComprobante}
                        </td>
                        <td className="px-4 py-2.5 text-slate-700 max-w-[210px] truncate">
                          {retencion.razonSocialEmisor}
                        </td>
                        <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {facturaSustentoNum || '-'}
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          <span
                            className={
                              estadoCruce === 'CRUZADA'
                                ? 'font-medium text-emerald-700'
                                : 'font-medium text-amber-700'
                            }
                          >
                            {estadoCruce === 'CRUZADA'
                              ? 'Cruzada con venta'
                              : estadoCruce === 'NO_ENCONTRADA'
                              ? 'Factura no encontrada'
                              : estadoCruce === 'PENDIENTE_XML'
                              ? 'Resumen TXT — sube XML'
                              : 'Sin Nro. sustento (use XML)'}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {formatMoney(retencion.valorRetencionRenta)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {formatMoney(retencion.valorRetencionIva)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                          {formatMoney(
                            retencion.valorRetencionRenta + retencion.valorRetencionIva > 0
                              ? retencion.valorRetencionRenta + retencion.valorRetencionIva
                              : retencion.importeTotal
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {matchedFactura && (
                            <button
                              type="button"
                              onClick={() => onViewVenta(matchedFactura)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-fiscal-700 hover:underline whitespace-nowrap"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              Factura
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Received NC / ND Cross-check against Purchases */}
          {analysis.notasCruce.length > 0 && (
            <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <div className="border-b border-slate-200 px-5 py-3.5">
                <h2 className="text-sm font-semibold text-slate-900">
                  Cruce de notas de crédito y débito recibidas vs compras
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-left font-medium text-slate-600">
                      <th className="px-4 py-2.5">Tipo</th>
                      <th className="px-4 py-2.5">Número</th>
                      <th className="px-4 py-2.5">Proveedor</th>
                      <th className="px-4 py-2.5">Factura mod.</th>
                      <th className="px-4 py-2.5">Estado</th>
                      <th className="px-4 py-2.5 text-right">Subtotal</th>
                      <th className="px-4 py-2.5 text-right">IVA</th>
                      <th className="px-4 py-2.5 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {analysis.notasCruce.map(({ nota, matchedCompra }) => (
                      <tr key={nota.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 whitespace-nowrap text-slate-700">
                          {TIPOS_RECIBIDOS_LABELS[nota.tipo]}
                        </td>
                        <td className="px-4 py-2.5 font-mono tabular-nums text-slate-900 whitespace-nowrap">
                          {nota.numeroComprobante}
                        </td>
                        <td className="px-4 py-2.5 text-slate-700 max-w-[200px] truncate">
                          {nota.razonSocialEmisor}
                        </td>
                        <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {nota.numDocModificado || '-'}
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          <span className={matchedCompra ? 'font-medium text-emerald-700' : 'text-amber-700 font-medium'}>
                            {matchedCompra ? 'Cruzada con compra' : 'Compra no cargada'}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {nota.tipo === '04' ? '-' : '+'}
                          {formatMoney(nota.valorSinImpuestos)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {nota.tipo === '04' ? '-' : '+'}
                          {formatMoney(nota.iva)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                          {nota.tipo === '04' ? '-' : '+'}
                          {formatMoney(nota.importeTotal)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      ) : tab === 'separados' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
            <div>
              <div className="font-semibold">
                Comprobantes separados con cédula — no cargados al sistema
              </div>
              <p className="mt-0.5 text-amber-800">
                Estos {excludedRecords.length} documentos ({separatedSummary.facturas} fact. · {separatedSummary.nc} NC · {separatedSummary.nd} ND · {separatedSummary.ret} ret. · Total{' '}
                <span className="font-mono font-semibold tabular-nums">{formatMoney(separatedSummary.total)}</span>
                ) no tienen RUC de 13 dígitos en el receptor y quedaron excluidos de tus compras, retenciones, Formulario 104 y ATS.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => exportReceivedCsv(excludedRecords, 'SRI_Separados_Cedula.csv')}
                className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                Descargar separados (.csv)
              </button>
              <button
                type="button"
                onClick={() => {
                  setExcludedRecords([]);
                  setTab('resumen');
                }}
                className="rounded-md border border-amber-300 bg-transparent px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100 whitespace-nowrap"
              >
                Limpiar lista
              </button>
            </div>
          </div>

          <div className="relative min-w-[240px] max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar proveedor, RUC o número..."
              className="w-full rounded-md border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs focus:border-fiscal-700 focus:outline-none"
            />
          </div>

          <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            {tabRows.length === 0 ? (
              <div className="px-6 py-10 text-center text-xs text-slate-500">
                No hay comprobantes separados que coincidan con tu búsqueda.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px] border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-left font-medium text-slate-600">
                      <th className="px-4 py-2.5">Fecha</th>
                      <th className="px-4 py-2.5">Tipo</th>
                      <th className="px-4 py-2.5">Número</th>
                      <th className="px-4 py-2.5">RUC Emisor</th>
                      <th className="px-4 py-2.5">Razón Social</th>
                      <th className="px-4 py-2.5">ID Receptor</th>
                      <th className="px-4 py-2.5 text-right">Subtotal</th>
                      <th className="px-4 py-2.5 text-right">IVA</th>
                      <th className="px-4 py-2.5 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {tabRows.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {isoToSriDate(r.fechaEmision)}
                        </td>
                        <td className="px-4 py-2.5 text-slate-700 whitespace-nowrap">
                          {TIPOS_RECIBIDOS_LABELS[r.tipo]}
                        </td>
                        <td className="px-4 py-2.5 font-mono font-medium tabular-nums text-slate-900 whitespace-nowrap">
                          {r.numeroComprobante}
                        </td>
                        <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {r.rucEmisor}
                        </td>
                        <td className="px-4 py-2.5 text-slate-800 max-w-[230px] truncate">
                          {r.razonSocialEmisor}
                        </td>
                        <td className="px-4 py-2.5 font-mono font-medium tabular-nums text-amber-800 whitespace-nowrap">
                          {r.identificacionReceptor || '-'}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {formatMoney(r.valorSinImpuestos)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {formatMoney(r.iva)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                          {formatMoney(r.importeTotal)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      ) : (
        /* Detailed table per selected document type */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 flex-1">
              <div className="relative min-w-[220px] flex-1 max-w-md">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar proveedor, RUC o número..."
                  className="w-full rounded-md border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs focus:border-fiscal-700 focus:outline-none"
                />
              </div>

              {tab === 'compras' && (
                <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
                  {(
                    [
                      { id: 'ALL', label: `Todos (${analysis.compras.length})` },
                      {
                        id: 'ELECTRONICO',
                        label: `Electrónicos (${analysis.compras.length - comprasPhysicalCount})`,
                      },
                      { id: 'FISICO', label: `Físicos / NV (${comprasPhysicalCount})` },
                    ] as { id: OriginFilter; label: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setOriginFilter(opt.id)}
                      className={`rounded px-2.5 py-1 font-medium transition-colors ${
                        originFilter === opt.id
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {recibidos.length > 0 && (
              confirmClear ? (
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-red-700">¿Borrar todos los recibidos?</span>
                  <button
                    type="button"
                    onClick={() => {
                      onClearRecibidos();
                      setConfirmClear(false);
                    }}
                    className="rounded bg-red-600 px-2.5 py-1.5 font-medium text-white"
                  >
                    Sí, borrar
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-slate-600"
                  >
                    Cancelar
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="text-xs font-medium text-red-700 hover:underline"
                >
                  Vaciar importados
                </button>
              )
            )}
          </div>

          {tab === 'retenciones' && analysis.retencionesSinDetalleXml > 0 && (
            <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800">
              El archivo <strong className="font-semibold">.txt</strong> de retenciones del SRI no contiene valores retenidos ni factura sustento. Al subir los archivos{' '}
              <strong className="font-semibold">.xml</strong> correspondientes, Sistema Contable y Facturación Ecuaservises actualizará cada registro automáticamente sin duplicarlo.
            </div>
          )}

          <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            {tabRows.length === 0 ? (
              <div className="px-6 py-10 text-center text-xs text-slate-500">
                No hay registros en esta categoría para los filtros seleccionados.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[840px] border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-left font-medium text-slate-600">
                      <th className="px-4 py-2.5">Fecha</th>
                      {tab === 'compras' && <th className="px-3 py-2.5">Tipo / Origen</th>}
                      <th className="px-4 py-2.5">Número</th>
                      <th className="px-4 py-2.5">RUC Emisor</th>
                      <th className="px-4 py-2.5">Razón Social</th>
                      {tab !== 'compras' && <th className="px-4 py-2.5">Doc. Sustento / Mod.</th>}
                      {tab === 'retenciones' ? (
                        <>
                          <th className="px-4 py-2.5 text-right">Ret. Renta</th>
                          <th className="px-4 py-2.5 text-right">Ret. IVA</th>
                        </>
                      ) : (
                        <>
                          <th className="px-4 py-2.5 text-right">Subtotal</th>
                          <th className="px-4 py-2.5 text-right">IVA</th>
                        </>
                      )}
                      <th className="px-4 py-2.5 text-right">Total</th>
                      <th className="px-4 py-2.5 text-right">Quitar</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {tabRows.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {isoToSriDate(r.fechaEmision)}
                        </td>
                        {tab === 'compras' && (
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <div className="text-[11px] font-medium text-slate-800">
                              {r.tipo === '02'
                                ? 'Nota de venta'
                                : r.tipo === '03'
                                  ? 'Liquidación'
                                  : 'Factura'}
                            </div>
                            <div
                              className={`text-[10px] ${
                                r.esFisico || r.tipo === '02'
                                  ? 'font-medium text-amber-700'
                                  : 'text-slate-400'
                              }`}
                            >
                              {r.esFisico ? 'Físico / preimpreso' : r.tipo === '02' ? 'RIMPE' : 'Electrónico'}
                            </div>
                          </td>
                        )}
                        <td className="px-4 py-2.5 font-mono font-medium tabular-nums text-slate-900 whitespace-nowrap">
                          {r.numeroComprobante}
                        </td>
                        <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {r.rucEmisor}
                        </td>
                        <td className="px-4 py-2.5 text-slate-800 max-w-[240px] truncate">
                          {r.razonSocialEmisor}
                        </td>
                        {tab !== 'compras' && (
                          <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                            {r.numDocModificado || '-'}
                          </td>
                        )}
                        {tab === 'retenciones' ? (
                          <>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                              {formatMoney(r.valorRetencionRenta)}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                              {formatMoney(r.valorRetencionIva)}
                            </td>
                          </>
                        ) : (
                          <>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                              {formatMoney(r.valorSinImpuestos)}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                              {formatMoney(r.iva)}
                            </td>
                          </>
                        )}
                        <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                          {formatMoney(r.importeTotal)}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => onDeleteRecibido(r.id)}
                            className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                            title="Eliminar registro"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      <PhysicalDocModal
        open={physicalOpen}
        issuerRuc={issuerRuc}
        onClose={() => setPhysicalOpen(false)}
        onSave={(record) => {
          const res = onImportRecibidos([record]);
          if (res.added > 0) {
            setFeedback({
              type: 'ok',
              text: `Comprobante físico ${record.numeroComprobante} (${TIPOS_RECIBIDOS_LABELS[record.tipo]}) registrado por ${formatMoney(record.importeTotal)}. Ya está incluido en F104 y ATS.`,
            });
          }
          return res;
        }}
      />

      <PurchaseAtsExcelModal
        open={excelAtsOpen}
        purchasesToExport={analysis.recInRange}
        allRecibidos={recibidos}
        exportLabel={`${dateFrom || 'inicio'}_${dateTo || 'fin'}`}
        onClose={() => setExcelAtsOpen(false)}
        onApplyUpdates={(updatedRecords) => {
          if (onBatchUpdateRecibidos) {
            onBatchUpdateRecibidos(updatedRecords);
          }
          setFeedback({
            type: 'ok',
            text: `Se actualizaron ${updatedRecords.length} compra(s) desde Excel (clasificación crédito IVA / costo-gasto y forma de pago). Ya están sincronizadas con Compras, F104 y ATS.`,
          });
        }}
      />
    </div>
  );
}
