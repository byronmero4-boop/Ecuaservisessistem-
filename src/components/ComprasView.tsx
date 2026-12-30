import { useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  CheckCircle2,
  Download,
  FilePlus2,
  FileSpreadsheet,
  Pencil,
  Search,
  Trash2,
} from 'lucide-react';
import {
  ComprobanteRecibido,
  TIPOS_RECIBIDOS_LABELS,
  TipoComprobanteRecibido,
} from '../types/sri';
import { formatMoney, isoToSriDate, round2, todayISO } from '../utils/sri';
import { exportReceivedCsv } from '../utils/sriImportParser';
import {
  hasDerechoCreditoTributario,
  resolveSustentoTributario,
  toggleSustentoTributario,
} from '../utils/sriTax';
import { PhysicalDocModal } from './PhysicalDocModal';
import { PurchaseAtsExcelModal } from './PurchaseAtsExcelModal';
import { getFormaPagoShort } from '../utils/purchaseAtsExcel';

interface ComprasViewProps {
  recibidos: ComprobanteRecibido[];
  issuerRuc: string;
  onImportRecibidos: (
    records: ComprobanteRecibido[]
  ) => { added: number; updated?: number; duplicates: number };
  onUpdateRecibido: (record: ComprobanteRecibido) => void;
  onBatchUpdateRecibidos?: (records: ComprobanteRecibido[]) => void;
  onDeleteRecibido: (id: string) => void;
  onOpenCruceSri: () => void;
}

type OriginFilter = 'ALL' | 'FISICO' | 'DIGITAL';
type CreditFilter = 'ALL' | 'CREDITO' | 'GASTO';
type TypeFilter = 'ALL' | Exclude<TipoComprobanteRecibido, '07'>;

const PURCHASE_TYPES: Set<TipoComprobanteRecibido> = new Set(['01', '02', '03', '04', '05']);

export function ComprasView({
  recibidos,
  issuerRuc,
  onImportRecibidos,
  onUpdateRecibido,
  onBatchUpdateRecibidos,
  onDeleteRecibido,
  onOpenCruceSri,
}: ComprasViewProps) {
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [originFilter, setOriginFilter] = useState<OriginFilter>('ALL');
  const [creditFilter, setCreditFilter] = useState<CreditFilter>('ALL');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('ALL');
  const [modalOpen, setModalOpen] = useState(false);
  const [excelAtsOpen, setExcelAtsOpen] = useState(false);
  const [modalOrigin, setModalOrigin] = useState<'FISICO' | 'DIGITAL'>('FISICO');
  const [editingDoc, setEditingDoc] = useState<ComprobanteRecibido | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  const setPeriodPreset = (preset: 'month' | 'prev' | 'all') => {
    const now = new Date();
    if (preset === 'month') {
      const start = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
      setDateFrom(start);
      setDateTo(todayISO());
    } else if (preset === 'prev') {
      const d = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const last = new Date(now.getFullYear(), now.getMonth(), 0);
      setDateFrom(
        `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`
      );
      setDateTo(
        `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, '0')}-${String(
          last.getDate()
        ).padStart(2, '0')}`
      );
    } else {
      setDateFrom('');
      setDateTo('');
    }
  };

  const allPurchases = useMemo(
    () =>
      recibidos
        .filter((r) => PURCHASE_TYPES.has(r.tipo))
        .sort((a, b) => (a.fechaEmision < b.fechaEmision ? 1 : -1)),
    [recibidos]
  );

  const inRangePurchases = useMemo(() => {
    return allPurchases.filter((r) => {
      if (dateFrom && r.fechaEmision < dateFrom) return false;
      if (dateTo && r.fechaEmision > dateTo) return false;
      return true;
    });
  }, [allPurchases, dateFrom, dateTo]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return inRangePurchases.filter((r) => {
      const isFis = Boolean(r.esFisico || r.tipo === '02');
      const isCT = hasDerechoCreditoTributario(r);
      if (originFilter === 'FISICO' && !isFis) return false;
      if (originFilter === 'DIGITAL' && isFis) return false;
      if (creditFilter === 'CREDITO' && !isCT) return false;
      if (creditFilter === 'GASTO' && isCT) return false;
      if (typeFilter !== 'ALL' && r.tipo !== typeFilter) return false;
      if (q) {
        const hay = `${r.razonSocialEmisor} ${r.rucEmisor} ${r.numeroComprobante} ${
          r.numeroAutorizacion || r.claveAcceso || ''
        } ${r.observacion || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [inRangePurchases, originFilter, creditFilter, typeFilter, search]);

  const summary = useMemo(() => {
    let baseGravCT = 0;
    let baseGravGasto = 0;
    let base0 = 0;
    let ivaCredito = 0;
    let ivaGasto = 0;
    let totalNeto = 0;
    let fisicas = 0;
    let digitales = 0;
    let creditoCount = 0;
    let gastoCount = 0;

    for (const r of inRangePurchases) {
      const sign = r.tipo === '04' ? -1 : 1;
      const isCT = hasDerechoCreditoTributario(r);
      const hasSplit = r.baseIva0 !== undefined || r.baseIvaGravada !== undefined;
      const g = hasSplit ? r.baseIvaGravada || 0 : r.iva > 0 ? r.valorSinImpuestos : 0;
      const z = hasSplit ? r.baseIva0 || 0 : r.iva === 0 ? r.valorSinImpuestos : 0;

      if (isCT) {
        baseGravCT = round2(baseGravCT + sign * g);
        ivaCredito = round2(ivaCredito + sign * r.iva);
        creditoCount += 1;
      } else {
        baseGravGasto = round2(baseGravGasto + sign * g);
        ivaGasto = round2(ivaGasto + sign * r.iva);
        gastoCount += 1;
      }
      base0 = round2(base0 + sign * z);
      totalNeto = round2(totalNeto + sign * r.importeTotal);
      if (r.esFisico || r.tipo === '02') fisicas += 1;
      else digitales += 1;
    }

    return {
      baseGravCT,
      baseGravGasto,
      base0,
      ivaCredito: Math.max(0, ivaCredito),
      ivaGasto: Math.max(0, ivaGasto),
      totalNeto,
      fisicas,
      digitales,
      creditoCount,
      gastoCount,
    };
  }, [inRangePurchases]);

  const handleToggleTratamiento = (r: ComprobanteRecibido) => {
    const nextSustento = toggleSustentoTributario(r);
    const updated: ComprobanteRecibido = {
      ...r,
      sustentoTributario: nextSustento,
    };
    onUpdateRecibido(updated);
    const goesToCT = hasDerechoCreditoTributario(updated);
    setNotice(
      `${r.numeroComprobante} clasificada como ${
        goesToCT
          ? `Crédito tributario IVA (Sustento ${nextSustento} · F104 casillero 500/520)`
          : `Al gasto / IR sin crédito IVA (Sustento ${nextSustento} · F104 casillero 501/521)`
      }.`
    );
  };

  const openCreateModal = (origin: 'FISICO' | 'DIGITAL') => {
    setEditingDoc(null);
    setModalOrigin(origin);
    setNotice('');
    setModalOpen(true);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Compras
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Registra manualmente compras preimpresas/físicas (facturas, notas de venta RIMPE) y compras digitales o electrónicas. Todo se sincroniza automáticamente con Cruce SRI, F104 y ATS.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openCreateModal('FISICO')}
            className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-fiscal-800 whitespace-nowrap"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            Nueva compra física / NV
          </button>
          <button
            type="button"
            onClick={() => openCreateModal('DIGITAL')}
            className="inline-flex items-center gap-1.5 rounded-md border border-fiscal-300 bg-fiscal-50 px-3.5 py-2 text-xs font-medium text-fiscal-700 hover:bg-fiscal-100 whitespace-nowrap"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            Nueva compra digital
          </button>
          <button
            type="button"
            onClick={onOpenCruceSri}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <ArrowRightLeft className="h-3.5 w-3.5" />
            Cruce SRI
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
                filtered,
                `Compras_${dateFrom || 'inicio'}_${dateTo || 'fin'}.csv`
              )
            }
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            CSV
          </button>
        </div>
      </div>

      {notice && (
        <div className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* KPI Summary Strip */}
      <section className="grid grid-cols-2 divide-x divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white sm:grid-cols-4 sm:divide-y-0">
        <div className="p-4">
          <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
            Compras netas
          </div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900">
            {formatMoney(summary.totalNeto)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {summary.fisicas} físicas/NV · {summary.digitales} digitales
          </div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-medium uppercase tracking-wide text-emerald-700">
            Crédito tributario IVA (520)
          </div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums text-emerald-700">
            {formatMoney(summary.ivaCredito)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Base {formatMoney(Math.max(0, summary.baseGravCT))} · {summary.creditoCount} doc.
          </div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-medium uppercase tracking-wide text-amber-700">
            Al gasto / IR — sin CT (521)
          </div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums text-amber-700">
            {formatMoney(summary.ivaGasto)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Base {formatMoney(Math.max(0, summary.baseGravGasto))} · {summary.gastoCount} doc.
          </div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
            Base 0% / Notas venta
          </div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900">
            {formatMoney(summary.base0)}
          </div>
          <div className="mt-1 text-xs text-slate-500">Casillero 507/517 F104</div>
        </div>
      </section>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3.5">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative min-w-[220px] flex-1 max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar proveedor, RUC, número o autorización..."
              className="w-full rounded-md border border-slate-300 bg-white py-1.5 pl-9 pr-3 text-xs focus:border-fiscal-700 focus:outline-none"
            />
          </div>

          <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
            {(
              [
                { id: 'ALL', label: `Todas (${inRangePurchases.length})` },
                { id: 'FISICO', label: `Preimpresas / NV (${summary.fisicas})` },
                { id: 'DIGITAL', label: `Digitales (${summary.digitales})` },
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

          <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
            {(
              [
                { id: 'ALL', label: `Todas (${inRangePurchases.length})` },
                { id: 'CREDITO', label: `Crédito IVA (${summary.creditoCount})` },
                { id: 'GASTO', label: `Al gasto IR (${summary.gastoCount})` },
              ] as { id: CreditFilter; label: string }[]
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setCreditFilter(opt.id)}
                className={`rounded px-2.5 py-1 font-medium transition-colors ${
                  creditFilter === opt.id
                    ? opt.id === 'CREDITO'
                      ? 'bg-emerald-50 text-emerald-800 shadow-xs'
                      : opt.id === 'GASTO'
                        ? 'bg-amber-50 text-amber-800 shadow-xs'
                        : 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as TypeFilter)}
            aria-label="Filtrar por tipo de comprobante"
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-fiscal-700 focus:outline-none"
          >
            <option value="ALL">Todos los tipos</option>
            <option value="01">01 · Factura</option>
            <option value="02">02 · Nota de venta (RIMPE)</option>
            <option value="03">03 · Liquidación de compra</option>
            <option value="04">04 · Nota de crédito</option>
            <option value="05">05 · Nota de débito</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            aria-label="Desde"
            className="rounded-md border border-slate-300 px-2 py-1 font-mono text-[11px]"
          />
          <span className="text-slate-400">–</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            aria-label="Hasta"
            className="rounded-md border border-slate-300 px-2 py-1 font-mono text-[11px]"
          />
          <button
            type="button"
            onClick={() => setPeriodPreset('month')}
            className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100"
          >
            Este mes
          </button>
          <button
            type="button"
            onClick={() => setPeriodPreset('prev')}
            className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100"
          >
            Mes ant.
          </button>
          <button
            type="button"
            onClick={() => setPeriodPreset('all')}
            className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100"
          >
            Todo
          </button>
        </div>
      </div>

      {/* Table */}
      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-slate-700">
              No hay compras registradas con estos filtros
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Registra facturas o notas de venta preimpresas manualmente, o importa tus XML/TXT desde la pestaña Cruce SRI.
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => openCreateModal('FISICO')}
                className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-fiscal-800"
              >
                <FilePlus2 className="h-3.5 w-3.5" />
                Registrar compra física / NV
              </button>
              <button
                type="button"
                onClick={() => openCreateModal('DIGITAL')}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Registrar compra digital
              </button>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1060px] border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left text-[11px] font-medium uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-2.5">Fecha</th>
                  <th className="px-3 py-2.5">Tipo / Origen</th>
                  <th className="px-3 py-2.5">Número</th>
                  <th className="px-3 py-2.5">Proveedor</th>
                  <th className="px-3 py-2.5">Tratamiento IVA</th>
                  <th className="px-3 py-2.5">Autorización</th>
                  <th className="px-3 py-2.5 text-right">Base 0%</th>
                  <th className="px-3 py-2.5 text-right">Base grav.</th>
                  <th className="px-3 py-2.5 text-right">IVA</th>
                  <th className="px-3 py-2.5 text-right">Total</th>
                  <th className="px-4 py-2.5 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((r) => {
                  const isFis = Boolean(r.esFisico || r.tipo === '02');
                  const isCT = hasDerechoCreditoTributario(r);
                  const sustentoCode = resolveSustentoTributario(r);
                  const hasSplit = r.baseIva0 !== undefined || r.baseIvaGravada !== undefined;
                  const g = hasSplit ? r.baseIvaGravada || 0 : r.iva > 0 ? r.valorSinImpuestos : 0;
                  const z = hasSplit ? r.baseIva0 || 0 : r.iva === 0 ? r.valorSinImpuestos : 0;
                  const authShort = (r.numeroAutorizacion || r.claveAcceso || '').trim();
                  const sign = r.tipo === '04' ? '-' : '';

                  return (
                    <tr key={r.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {isoToSriDate(r.fechaEmision)}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="font-medium text-slate-800">
                          {TIPOS_RECIBIDOS_LABELS[r.tipo]}
                        </div>
                        <div
                          className={`text-[10px] ${
                            isFis ? 'font-medium text-amber-700' : 'text-slate-500'
                          }`}
                        >
                          {isFis ? 'Física / preimpresa' : 'Digital / electrónica'}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 font-mono font-medium tabular-nums text-slate-900 whitespace-nowrap">
                        {r.numeroComprobante}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="max-w-[200px] truncate font-medium text-slate-800">
                          {r.razonSocialEmisor}
                        </div>
                        <div className="font-mono text-[11px] tabular-nums text-slate-500">
                          {r.rucEmisor}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {r.tipo === '02' ? (
                          <span
                            className="inline-flex flex-col rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] font-semibold text-amber-800"
                            title="Nota de venta RIMPE Negocio Popular: va al gasto/costo IR"
                          >
                            Al gasto (IR)
                            <span className="font-mono text-[9px] font-normal text-amber-700">
                              Sust. {sustentoCode} · NV
                            </span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleToggleTratamiento(r)}
                            title="Clic para cambiar entre Crédito tributario IVA y Al gasto / IR"
                            className={`inline-flex flex-col items-start rounded-md border px-2 py-1 text-left text-[10px] font-semibold transition-colors ${
                              isCT
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                                : 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                            }`}
                          >
                            <span>{isCT ? 'Crédito IVA' : 'Al gasto (IR)'}</span>
                            <span
                              className={`font-mono text-[9px] font-normal ${
                                isCT ? 'text-emerald-700' : 'text-amber-700'
                              }`}
                            >
                              Sust. {sustentoCode} · {isCT ? 'F104 520' : 'F104 521'}
                            </span>
                          </button>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <div
                          className="max-w-[130px] truncate font-mono text-[11px] tabular-nums text-slate-600"
                          title={authShort}
                        >
                          {authShort || '-'}
                        </div>
                        <div
                          className="text-[10px] text-slate-500"
                          title={r.formaPago ? `${r.formaPago} · ${getFormaPagoShort(r.formaPago)}` : 'Sin forma de pago definida'}
                        >
                          {r.formaPago ? `${r.formaPago} · ${getFormaPagoShort(r.formaPago)}` : '—'}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                        {sign}
                        {formatMoney(z)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                        {sign}
                        {formatMoney(g)}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-mono tabular-nums ${
                          isCT ? 'font-medium text-emerald-700' : 'text-amber-700'
                        }`}
                        title={
                          isCT
                            ? 'IVA con derecho a crédito tributario (F104 520)'
                            : 'IVA sin crédito tributario — va al gasto / IR (F104 521)'
                        }
                      >
                        {sign}
                        {formatMoney(r.iva)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                        {sign}
                        {formatMoney(r.importeTotal)}
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        {confirmDeleteId === r.id ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                onDeleteRecibido(r.id);
                                setConfirmDeleteId(null);
                              }}
                              className="rounded bg-red-600 px-2 py-1 text-[10px] font-medium text-white"
                            >
                              Borrar
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="rounded border border-slate-200 px-2 py-1 text-[10px] text-slate-600"
                            >
                              No
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingDoc(r);
                                setModalOrigin(isFis ? 'FISICO' : 'DIGITAL');
                                setModalOpen(true);
                              }}
                              className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-fiscal-700"
                              title="Editar compra"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(r.id)}
                              className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                              title="Eliminar compra"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <PhysicalDocModal
        open={modalOpen}
        issuerRuc={issuerRuc}
        initialDoc={editingDoc}
        defaultOrigin={modalOrigin}
        onClose={() => {
          setModalOpen(false);
          setEditingDoc(null);
        }}
        onSave={(record) => {
          const res = onImportRecibidos([record]);
          if (res.added > 0) {
            setNotice(
              `Compra ${record.numeroComprobante} (${TIPOS_RECIBIDOS_LABELS[record.tipo]}) registrada por ${formatMoney(
                record.importeTotal
              )}. Ya está reflejada en Cruce SRI, F104 y ATS.`
            );
          }
          return res;
        }}
        onUpdate={(record) => {
          onUpdateRecibido(record);
          setNotice(
            `Compra ${record.numeroComprobante} actualizada correctamente.`
          );
        }}
      />

      <PurchaseAtsExcelModal
        open={excelAtsOpen}
        purchasesToExport={filtered}
        allRecibidos={recibidos}
        exportLabel={`${dateFrom || 'inicio'}_${dateTo || 'fin'}`}
        onClose={() => setExcelAtsOpen(false)}
        onApplyUpdates={(updatedRecords) => {
          if (onBatchUpdateRecibidos) {
            onBatchUpdateRecibidos(updatedRecords);
          } else {
            updatedRecords.forEach((rec) => onUpdateRecibido(rec));
          }
          setNotice(
            `Se actualizaron ${updatedRecords.length} compra(s) desde Excel (clasificación crédito IVA / gasto y forma de pago). Ya están reflejadas en F104, ATS y Contabilidad.`
          );
        }}
      />
    </div>
  );
}
