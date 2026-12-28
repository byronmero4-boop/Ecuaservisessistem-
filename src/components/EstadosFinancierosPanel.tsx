import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import type { ContabilidadData } from '../types/accounting';
import type { IssuerConfig } from '../types/sri';
import { formatMoney } from '../utils/sri';
import {
  calculateBalanceGeneral,
  calculateEstadoResultados,
  calculateFlujoEfectivo,
  calculateIndicadoresFinancieros,
  StatementLine,
} from '../utils/accountingEngine';
import {
  exportBalanceGeneralPdf,
  exportEstadoResultadosPdf,
  exportFlujoEfectivoCsv,
} from '../utils/accountingExports';

interface EstadosFinancierosPanelProps {
  issuer: IssuerConfig;
  data: ContabilidadData;
  dateFrom: string;
  dateTo: string;
  onChangeParams: (next: ContabilidadData) => void;
}

type StatementTab = 'balance' | 'resultados' | 'flujo' | 'patrimonio' | 'indicadores';

function SectionRows({
  title,
  lines,
  totalLabel,
  total,
  negate = false,
}: {
  title: string;
  lines: StatementLine[];
  totalLabel: string;
  total: number;
  negate?: boolean;
}) {
  return (
    <div className="space-y-1">
      <div className="border-b border-slate-200 pb-1 text-xs font-semibold text-slate-900">
        {title}
      </div>
      {lines.length === 0 ? (
        <div className="py-1 text-xs text-slate-400">Sin movimientos en este grupo</div>
      ) : (
        lines.map((l) => (
          <div key={l.codigo} className="flex items-center justify-between gap-4 py-0.5 text-xs">
            <span className="truncate text-slate-700">
              <span className="mr-2 font-mono text-[11px] text-slate-400">{l.codigo}</span>
              {l.nombre}
            </span>
            <span className="shrink-0 font-mono tabular-nums text-slate-800">
              {negate ? '-' : ''}
              {formatMoney(Math.abs(l.valor))}
            </span>
          </div>
        ))
      )}
      <div className="flex items-center justify-between border-t border-slate-200 pt-1 text-xs font-semibold text-slate-900">
        <span>{totalLabel}</span>
        <span className="font-mono tabular-nums">{formatMoney(total)}</span>
      </div>
    </div>
  );
}

export function EstadosFinancierosPanel({
  issuer,
  data,
  dateFrom,
  dateTo,
  onChangeParams,
}: EstadosFinancierosPanelProps) {
  const [subTab, setSubTab] = useState<StatementTab>('balance');
  const periodLabel = `${dateFrom || 'Inicio'} a ${dateTo || 'Hoy'}`;

  const bg = useMemo(() => calculateBalanceGeneral(data, dateTo || undefined), [data, dateTo]);
  const er = useMemo(
    () => calculateEstadoResultados(data, dateFrom || undefined, dateTo || undefined),
    [data, dateFrom, dateTo]
  );
  const fe = useMemo(
    () => calculateFlujoEfectivo(data, dateFrom || undefined, dateTo || undefined),
    [data, dateFrom, dateTo]
  );
  const ratios = useMemo(() => calculateIndicadoresFinancieros(bg, er), [bg, er]);

  const irRate =
    typeof data.tarifaIrSociedades === 'number' ? data.tarifaIrSociedades : 25;
  const calcPart = data.calcularParticipacionTrabajadores !== false;

  const hasData = data.asientos.some((a) => a.estado === 'CONTABILIZADO') ||
    data.planCuentas.some((c) => c.saldoInicialDebe > 0 || c.saldoInicialHaber > 0);

  return (
    <div className="space-y-5">
      {/* Sub-navigation + fiscal parameters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-slate-100/80 p-1 text-xs">
          {(
            [
              { id: 'balance', label: 'Balance General' },
              { id: 'resultados', label: 'Estado de Resultados' },
              { id: 'flujo', label: 'Flujo de Efectivo' },
              { id: 'patrimonio', label: 'Cambios Patrimonio' },
              { id: 'indicadores', label: 'Indicadores Financieros' },
            ] as { id: StatementTab; label: string }[]
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`rounded-md px-3 py-1.5 font-medium whitespace-nowrap transition-colors ${
                subTab === t.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {subTab === 'balance' && (
            <button
              type="button"
              onClick={() => exportBalanceGeneralPdf(bg, issuer, dateTo || 'actual')}
              className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-3 py-1.5 font-medium text-white hover:bg-fiscal-800 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Exportar PDF
            </button>
          )}
          {subTab === 'resultados' && (
            <button
              type="button"
              onClick={() => exportEstadoResultadosPdf(er, issuer, periodLabel)}
              className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-3 py-1.5 font-medium text-white hover:bg-fiscal-800 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Exportar PDF
            </button>
          )}
          {subTab === 'flujo' && (
            <button
              type="button"
              onClick={() => exportFlujoEfectivoCsv(fe, periodLabel)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Exportar CSV
            </button>
          )}
        </div>
      </div>

      {/* Executive Summary KPI Strip */}
      <div className="grid grid-cols-2 divide-x divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white sm:grid-cols-4 sm:divide-y-0">
        <div className="p-4">
          <div className="text-[11px] font-medium text-slate-500">Total Activos</div>
          <div className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-900">
            {formatMoney(bg.totalActivos)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            Efectivo {formatMoney(bg.efectivoYEquivalentes)}
          </div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-medium text-slate-500">Total Pasivos</div>
          <div className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-900">
            {formatMoney(bg.totalPasivos)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            Cte. {formatMoney(bg.totalPasivoCorriente)}
          </div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-medium text-slate-500">Patrimonio Total</div>
          <div className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-900">
            {formatMoney(bg.totalPatrimonio)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {bg.cuadrado ? 'Ecuación cuadrada' : `Dif. ${formatMoney(bg.diferencia)}`}
          </div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-medium text-slate-500">Utilidad Neta</div>
          <div
            className={`mt-1 font-mono text-lg font-bold tabular-nums ${
              er.utilidadNeta >= 0 ? 'text-emerald-700' : 'text-red-700'
            }`}
          >
            {er.utilidadNeta < 0 ? '-' : ''}
            {formatMoney(Math.abs(er.utilidadNeta))}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            Ventas netas {formatMoney(er.ventasNetas)}
          </div>
        </div>
      </div>

      {!hasData && (
        <div className="rounded-lg border border-slate-200 bg-white px-6 py-10 text-center text-xs text-slate-500">
          Aún no hay asientos contabilizados ni saldos iniciales. Ve a <strong>Partidas / Diario</strong> y pulsa <strong>Sincronizar desde SRI</strong> o registra tu asiento de apertura.
        </div>
      )}

      {subTab === 'balance' && (
        <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Estado de Situación Financiera (Balance General — NIIF)
              </h2>
              <p className="text-xs text-slate-500">
                Corte al {dateTo || 'ejercicio actual'} · Activo = Pasivo + Patrimonio
              </p>
            </div>
            <span className={`text-xs font-semibold ${bg.cuadrado ? 'text-emerald-700' : 'text-red-700'}`}>
              {bg.cuadrado ? 'Ecuación contable cuadrada ($0.00)' : `Descuadre: ${formatMoney(bg.diferencia)}`}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
            <div className="space-y-6">
              <SectionRows
                title="Activo corriente"
                lines={bg.activoCorriente}
                totalLabel="Total activo corriente"
                total={bg.totalActivoCorriente}
              />
              <SectionRows
                title="Activo no corriente"
                lines={bg.activoNoCorriente}
                totalLabel="Total activo no corriente"
                total={bg.totalActivoNoCorriente}
              />
              <div className="flex items-center justify-between rounded-md bg-slate-50 px-3 py-2.5 text-sm font-bold text-slate-900">
                <span>TOTAL ACTIVOS</span>
                <span className="font-mono tabular-nums">{formatMoney(bg.totalActivos)}</span>
              </div>
            </div>

            <div className="space-y-6">
              <SectionRows
                title="Pasivo corriente"
                lines={bg.pasivoCorriente}
                totalLabel="Total pasivo corriente"
                total={bg.totalPasivoCorriente}
              />
              <SectionRows
                title="Pasivo no corriente"
                lines={bg.pasivoNoCorriente}
                totalLabel="Total pasivo no corriente"
                total={bg.totalPasivoNoCorriente}
              />
              <SectionRows
                title="Patrimonio"
                lines={[
                  ...bg.patrimonio,
                  {
                    codigo: '3.07',
                    nombre: 'Resultado del ejercicio (neto antes de cierre)',
                    valor: bg.resultadoEjercicio,
                  },
                ]}
                totalLabel="Total patrimonio"
                total={bg.totalPatrimonio}
              />
              <div className="flex items-center justify-between rounded-md bg-slate-50 px-3 py-2.5 text-sm font-bold text-slate-900">
                <span>TOTAL PASIVO + PATRIMONIO</span>
                <span className="font-mono tabular-nums">{formatMoney(bg.totalPasivoPatrimonio)}</span>
              </div>
            </div>
          </div>
        </section>
      )}

      {subTab === 'resultados' && (
        <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Estado de Resultados Integral (NIIF)
              </h2>
              <p className="text-xs text-slate-500">Período: {periodLabel}</p>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-700">
                <input
                  type="checkbox"
                  checked={calcPart}
                  onChange={(e) =>
                    onChangeParams({
                      ...data,
                      calcularParticipacionTrabajadores: e.target.checked,
                    })
                  }
                  className="rounded border-slate-300"
                />
                15% Trabajadores
              </label>
              <label className="inline-flex items-center gap-1.5 text-slate-700">
                Tarifa IR %:
                <select
                  value={irRate}
                  onChange={(e) =>
                    onChangeParams({ ...data, tarifaIrSociedades: Number(e.target.value) })
                  }
                  className="rounded-md border border-slate-300 bg-white px-2 py-1 font-mono text-xs"
                >
                  <option value={25}>25% (Sociedad)</option>
                  <option value={22}>22% (Microempresa)</option>
                  <option value={28}>28%</option>
                  <option value={0}>0% (Exento / Ref.)</option>
                </select>
              </label>
            </div>
          </div>

          <div className="space-y-5 max-w-3xl">
            <SectionRows
              title="Ingresos operacionales"
              lines={er.ingresosOperacionales}
              totalLabel="Total ingresos brutos"
              total={er.totalIngresosBrutos}
            />
            {er.devolucionesVentas.length > 0 && (
              <SectionRows
                title="(-) Descuentos y devoluciones en ventas"
                lines={er.devolucionesVentas}
                totalLabel="Total devoluciones"
                total={er.totalDevoluciones}
                negate
              />
            )}
            <div className="flex items-center justify-between border-t border-slate-200 pt-2 text-xs font-bold text-slate-900">
              <span>Ventas netas</span>
              <span className="font-mono tabular-nums">{formatMoney(er.ventasNetas)}</span>
            </div>

            <SectionRows
              title="(-) Costo de ventas y producción"
              lines={er.costoVentas}
              totalLabel="Total costo de ventas"
              total={er.totalCostoVentas}
              negate
            />
            <div className="flex items-center justify-between rounded-md bg-slate-50 px-3 py-2 text-xs font-bold text-slate-900">
              <span>UTILIDAD BRUTA</span>
              <span className="font-mono tabular-nums">{formatMoney(er.utilidadBruta)}</span>
            </div>

            <SectionRows
              title="(-) Gastos operacionales y administrativos"
              lines={er.gastosOperacionales}
              totalLabel="Total gastos operacionales"
              total={er.totalGastosOperacionales}
              negate
            />
            <div className="flex items-center justify-between rounded-md bg-slate-50 px-3 py-2 text-xs font-bold text-slate-900">
              <span>UTILIDAD OPERATIVA</span>
              <span className="font-mono tabular-nums">{formatMoney(er.utilidadOperativa)}</span>
            </div>

            {(er.otrosIngresos.length > 0 || er.gastosFinancieros.length > 0 || er.otrosGastos.length > 0) && (
              <div className="space-y-2 border-t border-slate-100 pt-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-600">(+) Otros ingresos / rendimientos financieros</span>
                  <span className="font-mono tabular-nums">{formatMoney(er.totalOtrosIngresos)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">(-) Gastos financieros y comisiones</span>
                  <span className="font-mono tabular-nums">-{formatMoney(er.totalGastosFinancieros)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">(-) Otros gastos / tasas</span>
                  <span className="font-mono tabular-nums">-{formatMoney(er.totalOtrosGastos)}</span>
                </div>
              </div>
            )}

            <div className="space-y-1.5 border-t border-slate-200 pt-3 text-xs">
              <div className="flex justify-between font-semibold text-slate-900">
                <span>Utilidad antes de participación e impuesto a la renta</span>
                <span className="font-mono tabular-nums">{formatMoney(er.utilidadAntesImpuestos)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>(-) 15% Participación trabajadores (Código del Trabajo)</span>
                <span className="font-mono tabular-nums">-{formatMoney(er.participacionTrabajadores)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Base imponible Impuesto a la Renta</span>
                <span className="font-mono tabular-nums">{formatMoney(er.baseImponibleIr)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>(-) Impuesto a la Renta estimado ({irRate}%)</span>
                <span className="font-mono tabular-nums">-{formatMoney(er.impuestoRenta)}</span>
              </div>
            </div>

            <div className="flex items-center justify-between rounded-md bg-slate-900 px-4 py-3 text-sm font-bold text-white">
              <span>UTILIDAD NETA DEL EJERCICIO</span>
              <span className="font-mono tabular-nums">
                {er.utilidadNeta < 0 ? '-' : ''}
                {formatMoney(Math.abs(er.utilidadNeta))}
              </span>
            </div>
          </div>
        </section>
      )}

      {subTab === 'flujo' && (
        <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-5 max-w-3xl">
          <div className="border-b border-slate-200 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Estado de Flujos de Efectivo (Método indirecto — NIIF)
            </h2>
            <p className="text-xs text-slate-500">Período: {periodLabel}</p>
          </div>

          <div className="space-y-2 text-xs">
            <div className="font-semibold text-slate-900">Actividades de operación</div>
            <div className="flex justify-between">
              <span className="text-slate-600">Utilidad antes de impuestos</span>
              <span className="font-mono tabular-nums">{formatMoney(fe.utilidadAntesImpuestos)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">(+) Depreciación y partidas sin efectivo</span>
              <span className="font-mono tabular-nums">{formatMoney(fe.depreciacion)}</span>
            </div>
            {fe.cambiosCapitalTrabajo.map((c) => (
              <div key={c.codigo} className="flex justify-between">
                <span className="text-slate-600 truncate pr-4">
                  <span className="mr-1.5 font-mono text-[11px] text-slate-400">{c.codigo}</span>
                  {c.nombre}
                </span>
                <span className="font-mono tabular-nums">{formatMoney(c.valor)}</span>
              </div>
            ))}
            <div className="flex justify-between border-t border-slate-200 pt-1.5 font-semibold text-slate-900">
              <span>Flujo neto de operación</span>
              <span className="font-mono tabular-nums">{formatMoney(fe.flujoOperacion)}</span>
            </div>
          </div>

          <div className="space-y-2 text-xs">
            <div className="font-semibold text-slate-900">Actividades de inversión</div>
            {fe.actividadesInversion.length === 0 ? (
              <div className="text-slate-400">Sin movimientos de inversión</div>
            ) : (
              fe.actividadesInversion.map((c) => (
                <div key={c.codigo} className="flex justify-between">
                  <span className="text-slate-600">{c.nombre}</span>
                  <span className="font-mono tabular-nums">{formatMoney(c.valor)}</span>
                </div>
              ))
            )}
            <div className="flex justify-between border-t border-slate-200 pt-1.5 font-semibold text-slate-900">
              <span>Flujo neto de inversión</span>
              <span className="font-mono tabular-nums">{formatMoney(fe.flujoInversion)}</span>
            </div>
          </div>

          <div className="space-y-2 text-xs">
            <div className="font-semibold text-slate-900">Actividades de financiamiento</div>
            {fe.actividadesFinanciamiento.length === 0 ? (
              <div className="text-slate-400">Sin movimientos de financiamiento</div>
            ) : (
              fe.actividadesFinanciamiento.map((c) => (
                <div key={c.codigo} className="flex justify-between">
                  <span className="text-slate-600">{c.nombre}</span>
                  <span className="font-mono tabular-nums">{formatMoney(c.valor)}</span>
                </div>
              ))
            )}
            <div className="flex justify-between border-t border-slate-200 pt-1.5 font-semibold text-slate-900">
              <span>Flujo neto de financiamiento</span>
              <span className="font-mono tabular-nums">{formatMoney(fe.flujoFinanciamiento)}</span>
            </div>
          </div>

          <div className="space-y-1.5 rounded-md bg-slate-50 p-3.5 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-600">Variación neta de efectivo</span>
              <span className="font-mono font-semibold tabular-nums">{formatMoney(fe.variacionNeta)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Efectivo y equivalentes al inicio</span>
              <span className="font-mono tabular-nums">{formatMoney(fe.efectivoInicial)}</span>
            </div>
            <div className="flex justify-between border-t border-slate-200 pt-1.5 text-sm font-bold text-slate-900">
              <span>Efectivo y equivalentes al final</span>
              <span className="font-mono tabular-nums">{formatMoney(fe.efectivoFinal)}</span>
            </div>
          </div>
        </section>
      )}

      {subTab === 'patrimonio' && (
        <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <div className="border-b border-slate-200 px-5 py-3.5">
            <h2 className="text-sm font-semibold text-slate-900">
              Estado de Cambios en el Patrimonio
            </h2>
            <p className="text-xs text-slate-500">
              Composición del patrimonio de los socios / accionistas al corte {dateTo || 'actual'}
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left text-[11px] font-medium text-slate-500">
                  <th className="px-4 py-2.5">Cuenta / Concepto</th>
                  <th className="px-4 py-2.5 text-right">Saldo Inicial</th>
                  <th className="px-4 py-2.5 text-right">Movimiento Neto</th>
                  <th className="px-4 py-2.5 text-right">Saldo Final</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.planCuentas
                  .filter((c) => c.grupo === 'PATRIMONIO')
                  .map((c) => {
                    const ini =
                      c.naturaleza === 'ACREEDORA'
                        ? c.saldoInicialHaber - c.saldoInicialDebe
                        : -(c.saldoInicialDebe - c.saldoInicialHaber);
                    const row = bg.patrimonio.find((p) => p.codigo === c.codigo);
                    const fin = row ? row.valor : ini;
                    return (
                      <tr key={c.codigo}>
                        <td className="px-4 py-2.5 text-slate-800">
                          <span className="mr-2 font-mono text-[11px] text-slate-400">{c.codigo}</span>
                          {c.nombre}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {formatMoney(ini)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {formatMoney(fin - ini)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                          {formatMoney(fin)}
                        </td>
                      </tr>
                    );
                  })}
                <tr>
                  <td className="px-4 py-2.5 text-slate-800">
                    <span className="mr-2 font-mono text-[11px] text-slate-400">3.07</span>
                    Resultado del ejercicio (del Estado de Resultados)
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-400">$0.00</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                    {formatMoney(bg.resultadoEjercicio)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                    {formatMoney(bg.resultadoEjercicio)}
                  </td>
                </tr>
                <tr className="bg-slate-50 font-bold text-slate-900">
                  <td className="px-4 py-3">TOTAL PATRIMONIO</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    {formatMoney(
                      data.planCuentas
                        .filter((c) => c.grupo === 'PATRIMONIO')
                        .reduce((s, c) => s + (c.saldoInicialHaber - c.saldoInicialDebe), 0)
                    )}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    {formatMoney(
                      bg.totalPatrimonio -
                        data.planCuentas
                          .filter((c) => c.grupo === 'PATRIMONIO')
                          .reduce((s, c) => s + (c.saldoInicialHaber - c.saldoInicialDebe), 0)
                    )}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    {formatMoney(bg.totalPatrimonio)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      )}

      {subTab === 'indicadores' && (
        <div className="space-y-4">
          {(['Liquidez', 'Endeudamiento', 'Rentabilidad'] as const).map((cat) => (
            <section key={cat} className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <div className="border-b border-slate-200 px-5 py-3 text-xs font-semibold text-slate-900">
                Indicadores de {cat.toLowerCase()}
              </div>
              <div className="grid grid-cols-1 divide-y divide-slate-100 md:grid-cols-3 md:divide-x md:divide-y-0">
                {ratios
                  .filter((r) => r.categoria === cat)
                  .map((r) => (
                    <div key={r.id} className="p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-xs font-medium text-slate-700">{r.nombre}</div>
                        <span
                          className={`text-[11px] font-semibold ${
                            r.estado === 'SALUDABLE'
                              ? 'text-emerald-700'
                              : r.estado === 'ATENCION'
                                ? 'text-amber-700'
                                : r.estado === 'CRITICO'
                                  ? 'text-red-700'
                                  : 'text-slate-400'
                          }`}
                        >
                          {r.estado === 'SALUDABLE'
                            ? 'Saludable'
                            : r.estado === 'ATENCION'
                              ? 'Atención'
                              : r.estado === 'CRITICO'
                                ? 'Crítico'
                                : 'Sin base'}
                        </span>
                      </div>
                      <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900">
                        {r.valorTexto}
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500">{r.formula}</div>
                      <p className="mt-1.5 text-xs text-slate-600">{r.interpretacion}</p>
                    </div>
                  ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
