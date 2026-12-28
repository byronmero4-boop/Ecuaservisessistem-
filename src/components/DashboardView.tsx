import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowRight,
  ArrowRightLeft,
  CheckCircle2,
  Download,
  Eye,
  FileCode2,
  FileMinus2,
  Plus,
  ShoppingBag,
  TrendingDown,
  TrendingUp,
  Upload,
} from 'lucide-react';
import { Comprobante, ComprobanteRecibido } from '../types/sri';
import {
  downloadTextFile,
  formatMoney,
  getFormaPagoShortLabel,
  isoToSriDate,
  normalizeEcuadorId,
  round2,
  todayISO,
} from '../utils/sri';
import { generateRidePdf } from '../utils/sriPdf';
import { generateAutorizacionXml } from '../utils/sriXml';
import { hasDerechoCreditoTributario } from '../utils/sriTax';
import { PhysicalDocModal } from './PhysicalDocModal';

interface DashboardViewProps {
  comprobantes: Comprobante[];
  recibidos: ComprobanteRecibido[];
  issuerRuc: string;
  onNewFactura: () => void;
  onNewNotaCredito: () => void;
  onOpenReportes: () => void;
  onOpenCompras: () => void;
  onOpenCruceSri: () => void;
  onOpenSalesImport?: () => void;
  onImportRecibidos: (
    records: ComprobanteRecibido[]
  ) => { added: number; updated?: number; duplicates: number };
  onUpdateRecibido?: (record: ComprobanteRecibido) => void;
  onViewDocument: (doc: Comprobante) => void;
}

type ExecPeriod = 'today' | '7d' | 'month' | 'all';

export function DashboardView({
  comprobantes,
  recibidos,
  issuerRuc,
  onNewFactura,
  onNewNotaCredito,
  onOpenReportes,
  onOpenCompras,
  onOpenCruceSri,
  onOpenSalesImport,
  onImportRecibidos,
  onUpdateRecibido,
  onViewDocument,
}: DashboardViewProps) {
  const today = todayISO();
  const [period, setPeriod] = useState<ExecPeriod>('month');
  const [purchaseModalOpen, setPurchaseModalOpen] = useState(false);
  const [purchaseNotice, setPurchaseNotice] = useState('');

  const exec = useMemo(() => {
    const now = new Date();
    const toIso = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate()
      ).padStart(2, '0')}`;

    let startIso = '';
    if (period === 'today') {
      startIso = today;
    } else if (period === '7d') {
      const d = new Date(now);
      d.setDate(d.getDate() - 6);
      startIso = toIso(d);
    } else if (period === 'month') {
      startIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
    }

    const inPeriod = (iso: string) => {
      if (!startIso) return true;
      return iso >= startIso && iso <= today;
    };

    const activeSales = comprobantes
      .filter((c) => c.estado !== 'ANULADO')
      .filter((c) => inPeriod(c.fechaEmision));
    const facturas = activeSales.filter((c) => c.tipoDocumento === '01');
    const notasCredito = activeSales.filter((c) => c.tipoDocumento === '04');

    const ventasBrutas = round2(facturas.reduce((s, f) => s + f.totales.importeTotal, 0));
    const ncMonto = round2(notasCredito.reduce((s, n) => s + n.totales.importeTotal, 0));
    const ventasNetas = round2(ventasBrutas - ncMonto);
    const ventasSubNetas = round2(
      facturas.reduce((s, f) => s + f.totales.totalSinImpuestos, 0) -
        notasCredito.reduce((s, n) => s + n.totales.totalSinImpuestos, 0)
    );
    const ivaVentasNeto = round2(
      facturas.reduce((s, f) => s + f.totales.totalIva, 0) -
        notasCredito.reduce((s, n) => s + n.totales.totalIva, 0)
    );
    const ticketPromedio = facturas.length > 0 ? round2(ventasBrutas / facturas.length) : 0;

    // Received SRI + physical/manual purchase docs in same period
    const recPeriod = recibidos.filter((r) => inPeriod(r.fechaEmision));
    const recCompras = recPeriod.filter(
      (r) => r.tipo === '01' || r.tipo === '02' || r.tipo === '03'
    );
    const recNc = recPeriod.filter((r) => r.tipo === '04');
    const recNd = recPeriod.filter((r) => r.tipo === '05');
    const recRet = recPeriod.filter((r) => r.tipo === '07');
    const comprasFisicasCount = recCompras.filter((r) => r.esFisico || r.tipo === '02').length;
    const comprasDigitalesCount = recCompras.length - comprasFisicasCount;

    const comprasNetas = round2(
      recCompras.reduce((s, c) => s + c.importeTotal, 0) +
        recNd.reduce((s, c) => s + c.importeTotal, 0) -
        recNc.reduce((s, c) => s + c.importeTotal, 0)
    );
    const ivaComprasNeto = round2(
      Math.max(
        0,
        recCompras.filter(hasDerechoCreditoTributario).reduce((s, c) => s + c.iva, 0) +
          recNd.filter(hasDerechoCreditoTributario).reduce((s, c) => s + c.iva, 0) -
          recNc.filter(hasDerechoCreditoTributario).reduce((s, c) => s + c.iva, 0)
      )
    );
    const ivaComprasGasto = round2(
      Math.max(
        0,
        recCompras.filter((r) => !hasDerechoCreditoTributario(r)).reduce((s, c) => s + c.iva, 0) +
          recNd.filter((r) => !hasDerechoCreditoTributario(r)).reduce((s, c) => s + c.iva, 0) -
          recNc.filter((r) => !hasDerechoCreditoTributario(r)).reduce((s, c) => s + c.iva, 0)
      )
    );
    const retIva = round2(recRet.reduce((s, r) => s + r.valorRetencionIva, 0));
    const retRenta = round2(recRet.reduce((s, r) => s + r.valorRetencionRenta, 0));
    const saldoIvaEstimado = round2(ivaVentasNeto - ivaComprasNeto - retIva);
    const resultadoOperativo = round2(ventasNetas - comprasNetas);
    const margenPct =
      ventasNetas > 0 ? round2((resultadoOperativo / ventasNetas) * 100) : null;

    // Chart data: last 7 days or grouped by active dates
    const daysMap = new Map<string, { label: string; ventas: number; compras: number; nc: number }>();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      const iso = toIso(d);
      daysMap.set(iso, {
        label: `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`,
        ventas: 0,
        compras: 0,
        nc: 0,
      });
    }
    if (period === 'all' || period === 'month') {
      const datesSet = new Set<string>([
        ...activeSales.map((c) => c.fechaEmision),
        ...recPeriod.map((r) => r.fechaEmision),
      ]);
      for (const iso of datesSet) {
        if (!daysMap.has(iso)) {
          const [, m, d] = iso.split('-');
          daysMap.set(iso, { label: `${d}/${m}`, ventas: 0, compras: 0, nc: 0 });
        }
      }
    }
    for (const c of activeSales) {
      const b = daysMap.get(c.fechaEmision);
      if (!b) continue;
      if (c.tipoDocumento === '01') b.ventas = round2(b.ventas + c.totales.importeTotal);
      else b.nc = round2(b.nc + c.totales.importeTotal);
    }
    for (const r of recPeriod) {
      const b = daysMap.get(r.fechaEmision);
      if (!b) continue;
      if (r.tipo === '01' || r.tipo === '02' || r.tipo === '03' || r.tipo === '05') {
        b.compras = round2(b.compras + r.importeTotal);
      } else if (r.tipo === '04') {
        b.compras = round2(Math.max(0, b.compras - r.importeTotal));
      }
    }
    const chartData = Array.from(daysMap.entries())
      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([, v]) => v);

    // Payment method summary
    const payMap = new Map<string, number>();
    for (const f of facturas) {
      if (f.pagos.length > 0) {
        for (const p of f.pagos) {
          const label = getFormaPagoShortLabel(p.formaPago);
          payMap.set(label, round2((payMap.get(label) || 0) + p.total));
        }
      } else {
        const label = f.formaPagoEtiqueta || 'Otros';
        payMap.set(label, round2((payMap.get(label) || 0) + f.totales.importeTotal));
      }
    }

    // Top 5 Clients
    const clientMap = new Map<string, { nombre: string; ruc: string; total: number; docs: number }>();
    for (const f of facturas) {
      const normalizedId = normalizeEcuadorId(f.comprador.identificacion);
      const key = normalizedId || f.comprador.razonSocial;
      const cur = clientMap.get(key) || {
        nombre: f.comprador.razonSocial,
        ruc: normalizedId,
        total: 0,
        docs: 0,
      };
      cur.total = round2(cur.total + f.totales.importeTotal);
      cur.docs += 1;
      clientMap.set(key, cur);
    }
    const topClients = Array.from(clientMap.values())
      .sort((a, b) => b.total - a.total)
      .slice(0, 5);

    // Top 5 Products
    const prodMap = new Map<string, { descripcion: string; cantidad: number; total: number }>();
    for (const f of facturas) {
      for (const it of f.items) {
        const key = it.descripcion.trim().toUpperCase();
        const cur = prodMap.get(key) || { descripcion: key, cantidad: 0, total: 0 };
        cur.cantidad = round2(cur.cantidad + (Number(it.cantidad) || 0));
        cur.total = round2(cur.total + (Number(it.cantidad) || 0) * (Number(it.precioUnitario) || 0));
        prodMap.set(key, cur);
      }
    }
    const topProducts = Array.from(prodMap.values())
      .sort((a, b) => b.total - a.total)
      .slice(0, 5);

    return {
      facturasCount: facturas.length,
      ncCount: notasCredito.length,
      ventasBrutas,
      ncMonto,
      ventasNetas,
      ventasSubNetas,
      ivaVentasNeto,
      ticketPromedio,
      comprasCount: recCompras.length,
      comprasFisicasCount,
      comprasDigitalesCount,
      comprasNetas,
      ivaComprasNeto,
      ivaComprasGasto,
      retIva,
      retRenta,
      saldoIvaEstimado,
      resultadoOperativo,
      margenPct,
      chartData,
      paymentBreakdown: Array.from(payMap.entries()).sort((a, b) => b[1] - a[1]),
      topClients,
      topProducts,
    };
  }, [comprobantes, recibidos, period, today]);

  const recentDocs = comprobantes.slice(0, 6);
  const recentPurchases = useMemo(
    () =>
      recibidos
        .filter((r) => r.tipo !== '07')
        .slice()
        .sort((a, b) => (a.fechaEmision < b.fechaEmision ? 1 : -1))
        .slice(0, 5),
    [recibidos]
  );

  const handleDownloadXml = (c: Comprobante) => {
    const prefix = c.tipoDocumento === '01' ? 'FACTURA' : 'NOTA_CREDITO';
    downloadTextFile(`${prefix}_${c.numeroCompleto}.xml`, generateAutorizacionXml(c));
  };

  const handleSavePurchase = (record: ComprobanteRecibido) => {
    const res = onImportRecibidos([record]);
    if (res.added > 0) {
      setPurchaseNotice(
        `Compra registrada: ${record.razonSocialEmisor} (${formatMoney(record.importeTotal)}).`
      );
      setTimeout(() => setPurchaseNotice(''), 5000);
    }
    return res;
  };

  const periodLabel =
    period === 'today'
      ? `Hoy (${isoToSriDate(today)})`
      : period === '7d'
        ? 'Últimos 7 días'
        : period === 'month'
          ? 'Mes actual'
          : 'Histórico completo';

  const maxClientTotal = exec.topClients[0]?.total || 1;
  const maxProdTotal = exec.topProducts[0]?.total || 1;

  return (
    <div className="space-y-5">
      {/* Executive Header Panel */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex h-1 w-full">
          <div className="flex-1 bg-fiscal-800" />
          <div className="w-24 bg-brand-red-600" />
        </div>
        <div className="p-4 sm:p-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-fiscal-700">
                Dirección financiera · {periodLabel}
              </div>
              <h1 className="mt-0.5 text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
                Resumen ejecutivo
              </h1>
              <p className="mt-0.5 text-xs text-slate-500 sm:text-sm">
                Balance consolidado de ventas, compras (físicas y digitales) y posición tributaria SRI
              </p>
            </div>

            {/* Period selector */}
            <div className="inline-flex w-full rounded-lg border border-slate-200 bg-slate-100/80 p-1 sm:w-auto">
              {(
                [
                  { id: 'today' as const, label: 'Hoy' },
                  { id: '7d' as const, label: '7 días' },
                  { id: 'month' as const, label: 'Este mes' },
                  { id: 'all' as const, label: 'Todo' },
                ]
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPeriod(p.id)}
                  className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-all sm:flex-initial ${
                    period === p.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* Primary & secondary action toolbar */}
          <div className="mt-4 flex flex-col gap-2 border-t border-slate-100 pt-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
              <button
                type="button"
                onClick={onNewFactura}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-fiscal-700 px-3.5 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-fiscal-800 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                Nueva factura
              </button>
              <button
                type="button"
                onClick={() => setPurchaseModalOpen(true)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-slate-800 whitespace-nowrap"
              >
                <ShoppingBag className="h-3.5 w-3.5" />
                Registrar compra
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {onOpenSalesImport && (
                <button
                  type="button"
                  onClick={onOpenSalesImport}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Upload className="h-3.5 w-3.5 text-slate-500" />
                  Importar ventas
                </button>
              )}
              <button
                type="button"
                onClick={onNewNotaCredito}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50 whitespace-nowrap"
              >
                <FileMinus2 className="h-3.5 w-3.5 text-slate-500" />
                Nota crédito
              </button>
              <button
                type="button"
                onClick={onOpenCompras}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-fiscal-300 hover:text-fiscal-700 whitespace-nowrap"
              >
                Ver compras
                <ArrowRight className="h-3 w-3" />
              </button>
            </div>
          </div>
        </div>
      </section>

      {purchaseNotice && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>{purchaseNotice}</span>
        </div>
      )}

      {/* Executive 2x2 (mobile) / 4-col (desktop) Primary KPI Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        <div className="rounded-xl border border-slate-200 border-t-4 border-t-fiscal-700 bg-white p-3.5 shadow-xs sm:p-4">
          <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
            Ventas netas
          </div>
          <div className="mt-1.5 font-mono text-lg font-bold tabular-nums text-fiscal-800 sm:text-2xl">
            {formatMoney(exec.ventasNetas)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {exec.facturasCount} fact. · NC -{formatMoney(exec.ncMonto)}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 border-t-4 border-t-slate-800 bg-white p-3.5 shadow-xs sm:p-4">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
              Compras netas
            </span>
            <button
              type="button"
              onClick={() => setPurchaseModalOpen(true)}
              className="hidden text-[11px] font-semibold text-fiscal-700 hover:underline sm:inline"
            >
              + Ingresar
            </button>
          </div>
          <div className="mt-1.5 font-mono text-lg font-bold tabular-nums text-slate-900 sm:text-2xl">
            {formatMoney(exec.comprasNetas)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {exec.comprasCount} doc. ({exec.comprasFisicasCount} fís. · {exec.comprasDigitalesCount} dig.)
          </div>
        </div>

        <div
          className={`rounded-xl border border-slate-200 border-t-4 bg-white p-3.5 shadow-xs sm:p-4 ${
            exec.resultadoOperativo >= 0 ? 'border-t-emerald-600' : 'border-t-brand-red-600'
          }`}
        >
          <div className="flex items-center justify-between gap-1 text-[11px] font-medium uppercase tracking-wide text-slate-500">
            <span>Resultado</span>
            {exec.resultadoOperativo >= 0 ? (
              <TrendingUp className="h-3.5 w-3.5 text-emerald-600" />
            ) : (
              <TrendingDown className="h-3.5 w-3.5 text-brand-red-600" />
            )}
          </div>
          <div
            className={`mt-1.5 font-mono text-lg font-bold tabular-nums sm:text-2xl ${
              exec.resultadoOperativo >= 0 ? 'text-emerald-700' : 'text-brand-red-700'
            }`}
          >
            {exec.resultadoOperativo < 0 ? '-' : ''}
            {formatMoney(Math.abs(exec.resultadoOperativo))}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {exec.margenPct !== null
              ? `Margen ${exec.margenPct}% · Ventas − Compras`
              : 'Ventas − Compras'}
          </div>
        </div>

        <div
          className={`rounded-xl border border-slate-200 border-t-4 bg-white p-3.5 shadow-xs sm:p-4 ${
            exec.saldoIvaEstimado >= 0 ? 'border-t-amber-500' : 'border-t-emerald-600'
          }`}
        >
          <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
            {exec.saldoIvaEstimado >= 0 ? 'IVA est. a pagar' : 'Crédito IVA favor'}
          </div>
          <div
            className={`mt-1.5 font-mono text-lg font-bold tabular-nums sm:text-2xl ${
              exec.saldoIvaEstimado >= 0 ? 'text-amber-700' : 'text-emerald-700'
            }`}
          >
            {formatMoney(Math.abs(exec.saldoIvaEstimado))}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Posición neta F104 del período
          </div>
        </div>
      </div>

      {/* Compact Secondary Fiscal Strip */}
      <div className="grid grid-cols-1 divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <div className="flex items-center justify-between px-4 py-3 text-xs sm:block">
          <div className="text-slate-500">Ticket promedio</div>
          <div className="font-mono text-sm font-semibold tabular-nums text-slate-900 sm:mt-0.5">
            {formatMoney(exec.ticketPromedio)}
            <span className="ml-1.5 font-sans text-[11px] font-normal text-slate-400">
              por factura
            </span>
          </div>
        </div>
        <div className="flex items-center justify-between px-4 py-3 text-xs sm:block">
          <div className="text-slate-500">Retenciones recibidas</div>
          <div className="font-mono text-sm font-semibold tabular-nums text-slate-900 sm:mt-0.5">
            {formatMoney(exec.retRenta + exec.retIva)}
            <span className="ml-1.5 font-sans text-[11px] font-normal text-slate-400">
              IR {formatMoney(exec.retRenta)} · IVA {formatMoney(exec.retIva)}
            </span>
          </div>
        </div>
        <div className="flex items-center justify-between px-4 py-3 text-xs sm:block">
          <div className="text-slate-500">Desglose IVA del período (Ventas − CT)</div>
          <div className="font-mono text-sm font-semibold tabular-nums text-slate-900 sm:mt-0.5">
            <span className="text-fiscal-700">{formatMoney(exec.ivaVentasNeto)}</span>
            <span className="mx-1 text-slate-400">−</span>
            <span className="text-emerald-700">{formatMoney(exec.ivaComprasNeto)}</span>
            {exec.ivaComprasGasto > 0 && (
              <span className="ml-2 font-sans text-[11px] font-normal text-amber-700">
                (IVA gasto: {formatMoney(exec.ivaComprasGasto)})
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Main Chart + Payment Distribution / Direct Shortcuts */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5 lg:col-span-8">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Ventas vs Compras y Notas de crédito
              </h2>
              <p className="text-xs text-slate-500">
                Evolución diaria consolidada en el período seleccionado
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenReportes}
              className="text-xs font-semibold text-fiscal-700 hover:underline whitespace-nowrap"
            >
              Ver reportes diarios
            </button>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={exec.chartData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  axisLine={{ stroke: '#cbd5e1' }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => `$${v}`}
                />
                <Tooltip
                  formatter={(value: unknown, name: unknown) => [
                    formatMoney(Number(value) || 0),
                    name === 'ventas' ? 'Ventas' : name === 'compras' ? 'Compras' : 'Notas de crédito',
                  ]}
                  contentStyle={{
                    borderRadius: '8px',
                    border: '1px solid #e2e8f0',
                    fontSize: '12px',
                    boxShadow: '0 4px 12px rgba(15, 23, 42, 0.08)',
                  }}
                />
                <Legend
                  wrapperStyle={{ fontSize: '11px' }}
                  formatter={(value) =>
                    value === 'ventas' ? 'Ventas' : value === 'compras' ? 'Compras' : 'Notas de crédito'
                  }
                />
                <Bar dataKey="ventas" fill="#1a4a9e" radius={[4, 4, 0, 0]} maxBarSize={28} />
                <Bar dataKey="compras" fill="#334155" radius={[4, 4, 0, 0]} maxBarSize={28} />
                <Bar dataKey="nc" fill="#d61920" radius={[4, 4, 0, 0]} maxBarSize={28} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5 lg:col-span-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Cobros por forma de pago</h2>
            <p className="mt-0.5 text-xs text-slate-500">Participación sobre ventas brutas</p>
            <div className="mt-3.5 divide-y divide-slate-100">
              {exec.paymentBreakdown.length > 0 ? (
                exec.paymentBreakdown.map(([label, amount]) => {
                  const pct =
                    exec.ventasBrutas > 0 ? Math.round((amount / exec.ventasBrutas) * 100) : 0;
                  return (
                    <div key={label} className="py-2.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-700">{label}</span>
                        <span className="font-mono font-semibold tabular-nums text-slate-900">
                          {formatMoney(amount)}
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                        <div className="h-full bg-fiscal-700" style={{ width: `${pct}%` }} />
                      </div>
                      <div className="mt-0.5 text-right font-mono text-[11px] tabular-nums text-slate-500">
                        {pct}%
                      </div>
                    </div>
                  );
                })
              ) : (
                <div className="py-8 text-center text-xs text-slate-500">
                  Sin ventas registradas en este período.
                </div>
              )}
            </div>
          </div>

          <div className="mt-4 space-y-2 border-t border-slate-100 pt-3.5">
            <button
              type="button"
              onClick={() => setPurchaseModalOpen(true)}
              className="flex w-full items-center justify-between rounded-lg border border-slate-800 bg-slate-900 px-3.5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800"
            >
              <span className="inline-flex items-center gap-2">
                <ShoppingBag className="h-3.5 w-3.5" />
                Ingresar compra física / digital
              </span>
              <Plus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onOpenCruceSri}
              className="flex w-full items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100"
            >
              <span className="inline-flex items-center gap-2">
                <ArrowRightLeft className="h-3.5 w-3.5 text-fiscal-700" />
                Importar y cruzar archivo SRI
              </span>
              <span className="font-semibold text-fiscal-700">Abrir</span>
            </button>
          </div>
        </section>
      </div>

      {/* Top Clients & Top Products */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5 lg:col-span-6">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">Principales clientes</h2>
          {exec.topClients.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">Sin clientes en el período.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {exec.topClients.map((c, idx) => {
                const pct = Math.max(4, Math.round((c.total / maxClientTotal) * 100));
                return (
                  <div key={c.ruc + c.nombre} className="py-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-slate-100 font-mono text-[10px] font-bold text-slate-600">
                          {idx + 1}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate font-medium text-slate-900">{c.nombre}</div>
                          <div className="font-mono text-[11px] tabular-nums text-slate-500">
                            {c.ruc} · {c.docs} fact.
                          </div>
                        </div>
                      </div>
                      <span className="shrink-0 font-mono font-semibold tabular-nums text-slate-900">
                        {formatMoney(c.total)}
                      </span>
                    </div>
                    <div className="mt-1.5 ml-7 h-1 overflow-hidden rounded-full bg-slate-100">
                      <div className="h-full bg-fiscal-700" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5 lg:col-span-6">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">Productos más vendidos</h2>
          {exec.topProducts.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">
              Sin productos vendidos en el período.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {exec.topProducts.map((p, idx) => {
                const pct = Math.max(4, Math.round((p.total / maxProdTotal) * 100));
                return (
                  <div key={p.descripcion} className="py-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-slate-100 font-mono text-[10px] font-bold text-slate-600">
                          {idx + 1}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate font-medium text-slate-900">{p.descripcion}</div>
                          <div className="font-mono text-[11px] tabular-nums text-slate-500">
                            Cantidad: {p.cantidad.toFixed(0)}
                          </div>
                        </div>
                      </div>
                      <span className="shrink-0 font-mono font-semibold tabular-nums text-slate-900">
                        {formatMoney(p.total)}
                      </span>
                    </div>
                    <div className="mt-1.5 ml-7 h-1 overflow-hidden rounded-full bg-slate-100">
                      <div className="h-full bg-slate-700" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Recent Purchases Snapshot */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3.5 sm:px-5">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Últimas compras registradas</h2>
            <p className="text-[11px] text-slate-500">
              Preimpresas, notas de venta RIMPE y comprobantes electrónicos
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPurchaseModalOpen(true)}
              className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800"
            >
              <Plus className="h-3 w-3" />
              Ingresar
            </button>
            <button
              type="button"
              onClick={onOpenCompras}
              className="text-xs font-semibold text-fiscal-700 hover:underline whitespace-nowrap"
            >
              Ver todas
            </button>
          </div>
        </div>
        {recentPurchases.length === 0 ? (
          <div className="px-6 py-8 text-center text-xs text-slate-500">
            No hay compras registradas todavía. Pulsa «Ingresar» para registrar una compra física o digital.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {recentPurchases.map((r) => (
              <div
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs hover:bg-slate-50/70 sm:px-5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate font-medium text-slate-900">
                      {r.razonSocialEmisor}
                    </span>
                    <span
                      className={`inline-flex rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                        r.esFisico || r.tipo === '02'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-fiscal-50 text-fiscal-700'
                      }`}
                    >
                      {r.tipo === '02'
                        ? 'Nota venta'
                        : r.esFisico
                          ? 'Física'
                          : 'Digital'}
                    </span>
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500">
                    {isoToSriDate(r.fechaEmision)} · {r.numeroComprobante} · {r.rucEmisor}
                  </div>
                </div>
                <div className="text-right font-mono font-semibold tabular-nums text-slate-900">
                  {r.tipo === '04' ? '-' : ''}
                  {formatMoney(r.importeTotal)}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Recent issued documents */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3.5 sm:px-5">
          <h2 className="text-sm font-semibold text-slate-900">Últimos comprobantes emitidos</h2>
          <span className="text-xs text-slate-500">{comprobantes.length} en total</span>
        </div>
        {recentDocs.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm text-slate-500">
            No hay comprobantes emitidos todavía.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left font-medium text-slate-600">
                  <th className="px-4 py-2.5">Fecha</th>
                  <th className="px-4 py-2.5">Tipo</th>
                  <th className="px-4 py-2.5">Número</th>
                  <th className="px-4 py-2.5">Cliente</th>
                  <th className="px-4 py-2.5">Estado</th>
                  <th className="px-4 py-2.5 text-right">Total</th>
                  <th className="px-4 py-2.5 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {recentDocs.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {isoToSriDate(c.fechaEmision)}
                    </td>
                    <td className="px-4 py-2.5 text-slate-700 whitespace-nowrap">
                      {c.tipoDocumento === '01' ? 'Factura' : 'Nota de Crédito'}
                    </td>
                    <td className="px-4 py-2.5 font-mono font-medium tabular-nums text-slate-900 whitespace-nowrap">
                      {c.numeroCompleto}
                    </td>
                    <td className="px-4 py-2.5 text-slate-700 max-w-[240px] truncate">
                      {c.comprador.razonSocial}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <span
                        className={
                          c.estado === 'AUTORIZADO'
                            ? 'font-medium text-emerald-700'
                            : c.estado === 'ANULADO'
                              ? 'font-medium text-red-700'
                              : 'text-slate-600'
                        }
                      >
                        {c.estado === 'AUTORIZADO'
                          ? 'Autorizado'
                          : c.estado === 'ANULADO'
                            ? 'Anulado'
                            : 'Registrado'}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                      {c.tipoDocumento === '04' ? '-' : ''}
                      {formatMoney(c.totales.importeTotal)}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onViewDocument(c)}
                          className="rounded p-1.5 text-slate-600 hover:bg-slate-100 hover:text-fiscal-700"
                          title="Ver RIDE / XML"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => generateRidePdf(c, false)}
                          className="rounded p-1.5 text-slate-600 hover:bg-slate-100 hover:text-fiscal-700"
                          title="Descargar PDF"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadXml(c)}
                          className="rounded p-1.5 text-slate-600 hover:bg-slate-100 hover:text-fiscal-700"
                          title="Descargar XML"
                        >
                          <FileCode2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <PhysicalDocModal
        open={purchaseModalOpen}
        issuerRuc={issuerRuc}
        defaultOrigin="FISICO"
        onClose={() => setPurchaseModalOpen(false)}
        onSave={handleSavePurchase}
        onUpdate={onUpdateRecibido}
      />
    </div>
  );
}
