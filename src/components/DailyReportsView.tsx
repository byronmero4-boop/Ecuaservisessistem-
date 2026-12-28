import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, Eye, FileSpreadsheet } from 'lucide-react';
import { Comprobante, IssuerConfig } from '../types/sri';
import {
  formatMoney,
  getFormaPagoShortLabel,
  isoToSriDate,
  normalizeEcuadorId,
  round2,
  todayISO,
} from '../utils/sri';
import { generateDailyReportPdf } from '../utils/sriPdf';
import { exportComprobantesCsv } from '../utils/csvExport';

interface DailyReportsViewProps {
  issuer: IssuerConfig;
  comprobantes: Comprobante[];
  onViewDocument: (doc: Comprobante) => void;
}

export function DailyReportsView({
  issuer,
  comprobantes,
  onViewDocument,
}: DailyReportsViewProps) {
  const today = todayISO();
  const [fechaDesde, setFechaDesde] = useState(today);
  const [fechaHasta, setFechaHasta] = useState(today);

  const setPreset = (preset: 'today' | 'yesterday' | '7d' | 'month' | 'all') => {
    const now = new Date();
    const toIso = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate()
      ).padStart(2, '0')}`;

    if (preset === 'today') {
      setFechaDesde(today);
      setFechaHasta(today);
    } else if (preset === 'yesterday') {
      const y = new Date(now);
      y.setDate(y.getDate() - 1);
      setFechaDesde(toIso(y));
      setFechaHasta(toIso(y));
    } else if (preset === '7d') {
      const s = new Date(now);
      s.setDate(s.getDate() - 6);
      setFechaDesde(toIso(s));
      setFechaHasta(today);
    } else if (preset === 'month') {
      const s = new Date(now.getFullYear(), now.getMonth(), 1);
      setFechaDesde(toIso(s));
      setFechaHasta(today);
    } else {
      const dates = comprobantes.map((c) => c.fechaEmision).sort();
      setFechaDesde(dates[0] || today);
      setFechaHasta(dates[dates.length - 1] || today);
    }
  };

  const report = useMemo(() => {
    const inRange = comprobantes
      .filter((c) => c.estado !== 'ANULADO')
      .filter((c) => c.fechaEmision >= fechaDesde && c.fechaEmision <= fechaHasta)
      .sort((a, b) => (a.fechaEmision < b.fechaEmision ? 1 : a.fechaEmision > b.fechaEmision ? -1 : 0));

    const facturas = inRange.filter((c) => c.tipoDocumento === '01');
    const notasCredito = inRange.filter((c) => c.tipoDocumento === '04');

    const ventasBrutas = round2(facturas.reduce((s, f) => s + f.totales.importeTotal, 0));
    const notasCreditoMonto = round2(notasCredito.reduce((s, n) => s + n.totales.importeTotal, 0));
    const ventasNetas = round2(ventasBrutas - notasCreditoMonto);

    const base15 = round2(
      facturas.reduce((s, f) => s + f.totales.subtotalIva15, 0) -
        notasCredito.reduce((s, n) => s + n.totales.subtotalIva15, 0)
    );
    const iva15 = round2(
      facturas.reduce((s, f) => s + f.totales.iva15, 0) -
        notasCredito.reduce((s, n) => s + n.totales.iva15, 0)
    );
    const base5 = round2(
      facturas.reduce((s, f) => s + f.totales.subtotalIva5, 0) -
        notasCredito.reduce((s, n) => s + n.totales.subtotalIva5, 0)
    );
    const iva5 = round2(
      facturas.reduce((s, f) => s + f.totales.iva5, 0) -
        notasCredito.reduce((s, n) => s + n.totales.iva5, 0)
    );
    const base12 = round2(
      facturas.reduce((s, f) => s + f.totales.subtotalIva12, 0) -
        notasCredito.reduce((s, n) => s + n.totales.subtotalIva12, 0)
    );
    const iva12 = round2(
      facturas.reduce((s, f) => s + f.totales.iva12, 0) -
        notasCredito.reduce((s, n) => s + n.totales.iva12, 0)
    );
    const base0 = round2(
      facturas.reduce((s, f) => s + f.totales.subtotalIva0, 0) -
        notasCredito.reduce((s, n) => s + n.totales.subtotalIva0, 0)
    );

    const totalIvaNeto = round2(iva15 + iva5 + iva12);

    const porTarifaIva = [
      { tarifa: 'IVA 15%', base: base15, iva: iva15 },
      ...(base5 !== 0 || iva5 !== 0 ? [{ tarifa: 'IVA 5%', base: base5, iva: iva5 }] : []),
      ...(base12 !== 0 || iva12 !== 0 ? [{ tarifa: 'IVA 12%', base: base12, iva: iva12 }] : []),
      { tarifa: 'IVA 0%', base: base0, iva: 0 },
    ];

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
    const porFormaPago = Array.from(payMap.entries())
      .map(([label, monto]) => ({ label, monto }))
      .sort((a, b) => b.monto - a.monto);

    // Daily rollup
    const byDay = new Map<string, { fecha: string; facturas: number; nc: number; neto: number }>();
    for (const c of inRange) {
      const existing = byDay.get(c.fechaEmision) || {
        fecha: c.fechaEmision,
        facturas: 0,
        nc: 0,
        neto: 0,
      };
      if (c.tipoDocumento === '01') existing.facturas = round2(existing.facturas + c.totales.importeTotal);
      else existing.nc = round2(existing.nc + c.totales.importeTotal);
      existing.neto = round2(existing.facturas - existing.nc);
      byDay.set(c.fechaEmision, existing);
    }
    const dailySeries = Array.from(byDay.values()).sort((a, b) => (a.fecha < b.fecha ? -1 : 1));

    return {
      movimientos: inRange,
      totalFacturas: facturas.length,
      totalNotasCredito: notasCredito.length,
      ventasBrutas,
      notasCreditoMonto,
      ventasNetas,
      totalIvaNeto,
      porTarifaIva,
      porFormaPago,
      dailySeries,
    };
  }, [comprobantes, fechaDesde, fechaHasta]);

  const handleExportPdf = () => {
    generateDailyReportPdf({
      emisorNombre: issuer.razonSocial,
      emisorRuc: issuer.ruc,
      fechaDesde,
      fechaHasta,
      totalFacturas: report.totalFacturas,
      totalNotasCredito: report.totalNotasCredito,
      ventasBrutas: report.ventasBrutas,
      notasCreditoMonto: report.notasCreditoMonto,
      ventasNetas: report.ventasNetas,
      totalIvaNeto: report.totalIvaNeto,
      porFormaPago: report.porFormaPago,
      porTarifaIva: report.porTarifaIva,
      movimientos: report.movimientos,
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Reportes de ventas diarios
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Cierre de caja, desglose de IVA y resumen de facturas menos notas de crédito
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              exportComprobantesCsv(
                report.movimientos,
                `Reporte_Ventas_${fechaDesde}_${fechaHasta}.csv`
              )
            }
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Exportar CSV (Excel)
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-4 py-2 text-xs font-medium text-white hover:bg-fiscal-800 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Descargar PDF
          </button>
        </div>
      </div>

      {/* Date range toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3.5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <label className="text-xs font-medium text-slate-600">Desde</label>
            <input
              type="date"
              value={fechaDesde}
              onChange={(e) => setFechaDesde(e.target.value)}
              className="rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs tabular-nums focus:border-fiscal-700 focus:outline-none"
            />
          </div>
          <div className="flex items-center gap-2">
            <label className="text-xs font-medium text-slate-600">Hasta</label>
            <input
              type="date"
              value={fechaHasta}
              onChange={(e) => setFechaHasta(e.target.value)}
              className="rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs tabular-nums focus:border-fiscal-700 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 p-0.5">
          {[
            { id: 'today' as const, label: 'Hoy' },
            { id: 'yesterday' as const, label: 'Ayer' },
            { id: '7d' as const, label: '7 días' },
            { id: 'month' as const, label: 'Este mes' },
            { id: 'all' as const, label: 'Todo' },
          ].map((btn) => (
            <button
              key={btn.id}
              type="button"
              onClick={() => setPreset(btn.id)}
              className="rounded px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-white hover:shadow-xs whitespace-nowrap"
            >
              {btn.label}
            </button>
          ))}
        </div>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-1 divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white sm:grid-cols-2 sm:divide-x sm:divide-y-0 lg:grid-cols-4">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Facturas emitidas</div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {formatMoney(report.ventasBrutas)}
          </div>
          <div className="mt-1 text-xs text-slate-500">{report.totalFacturas} comprobantes</div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Notas de crédito</div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {report.notasCreditoMonto > 0 ? `-${formatMoney(report.notasCreditoMonto)}` : '$0.00'}
          </div>
          <div className="mt-1 text-xs text-slate-500">{report.totalNotasCredito} comprobantes</div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Ventas netas</div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-fiscal-700">
            {formatMoney(report.ventasNetas)}
          </div>
          <div className="mt-1 text-xs text-slate-500">Resultado del período</div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">IVA neto declarado</div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {formatMoney(report.totalIvaNeto)}
          </div>
          <div className="mt-1 text-xs text-slate-500">Impuestos netos</div>
        </div>
      </div>

      {/* Breakdown tables */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-6">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">
            Desglose por forma de pago (Facturas)
          </h2>
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-left font-medium text-slate-500">
                <th className="py-2">Forma de pago</th>
                <th className="py-2 text-right">Monto</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {report.porFormaPago.length > 0 ? (
                report.porFormaPago.map((row) => (
                  <tr key={row.label}>
                    <td className="py-2.5 text-slate-800">{row.label}</td>
                    <td className="py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                      {formatMoney(row.monto)}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={2} className="py-6 text-center text-slate-500">
                    Sin ventas en el rango seleccionado.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>

        <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-6">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">
            Resumen tributario por tarifa de IVA (Neto)
          </h2>
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-left font-medium text-slate-500">
                <th className="py-2">Tarifa</th>
                <th className="py-2 text-right">Base imponible</th>
                <th className="py-2 text-right">Valor IVA</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {report.porTarifaIva.map((t) => (
                <tr key={t.tarifa}>
                  <td className="py-2.5 font-medium text-slate-800">{t.tarifa}</td>
                  <td className="py-2.5 text-right font-mono tabular-nums text-slate-700">
                    {formatMoney(t.base)}
                  </td>
                  <td className="py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                    {formatMoney(t.iva)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>

      {/* Daily chart when multiple days exist */}
      {report.dailySeries.length > 1 && (
        <section className="rounded-lg border border-slate-200 bg-white p-5">
          <h2 className="mb-4 text-sm font-semibold text-slate-900">Evolución diaria en el período</h2>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={report.dailySeries.map((d) => ({ ...d, label: isoToSriDate(d.fecha) }))}
                margin={{ top: 4, right: 8, left: -12, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => `$${v}`}
                />
                <Tooltip
                  formatter={(v: unknown, name: unknown) => [
                    formatMoney(Number(v) || 0),
                    name === 'facturas' ? 'Facturas' : name === 'nc' ? 'Notas de crédito' : 'Neto',
                  ]}
                />
                <Bar dataKey="facturas" fill="#0f4c81" radius={[3, 3, 0, 0]} maxBarSize={36} />
                <Bar dataKey="nc" fill="#d97706" radius={[3, 3, 0, 0]} maxBarSize={36} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      {/* Detailed Movements */}
      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-slate-900">Detalle de movimientos del período</h2>
          <span className="text-xs text-slate-500">{report.movimientos.length} comprobantes activos</span>
        </div>
        {report.movimientos.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm text-slate-500">
            No existen facturas ni notas de crédito activas en este rango de fechas.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left font-medium text-slate-600">
                  <th className="px-4 py-2.5">Fecha</th>
                  <th className="px-4 py-2.5">Tipo</th>
                  <th className="px-4 py-2.5">Número</th>
                  <th className="px-4 py-2.5">Cliente</th>
                  <th className="px-4 py-2.5">RUC / CI</th>
                  <th className="px-4 py-2.5 text-right">Subtotal</th>
                  <th className="px-4 py-2.5 text-right">IVA</th>
                  <th className="px-4 py-2.5 text-right">Total</th>
                  <th className="px-4 py-2.5 text-right">Ver</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.movimientos.map((m) => {
                  const sign = m.tipoDocumento === '04' ? '-' : '';
                  return (
                    <tr key={m.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {isoToSriDate(m.fechaEmision)}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        {m.tipoDocumento === '01' ? 'Factura' : 'Nota de Crédito'}
                      </td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-slate-900 whitespace-nowrap">
                        {m.numeroCompleto}
                      </td>
                      <td className="px-4 py-2.5 text-slate-700 max-w-[240px] truncate">
                        {m.comprador.razonSocial}
                      </td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {normalizeEcuadorId(m.comprador.identificacion)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {sign}
                        {formatMoney(m.totales.totalSinImpuestos)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {sign}
                        {formatMoney(m.totales.totalIva)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                        {sign}
                        {formatMoney(m.totales.importeTotal)}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => onViewDocument(m)}
                          className="rounded p-1.5 text-slate-600 hover:bg-slate-100 hover:text-fiscal-700"
                          title="Ver comprobante"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
