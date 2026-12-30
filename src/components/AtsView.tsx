import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Printer,
  Upload,
} from 'lucide-react';
import { Comprobante, ComprobanteRecibido, IssuerConfig } from '../types/sri';
import { downloadTextFile, formatMoney } from '../utils/sri';
import { buildAtsData, exportAtsSummaryCsv } from '../utils/sriAts';

interface AtsViewProps {
  issuer: IssuerConfig;
  comprobantes: Comprobante[];
  recibidos: ComprobanteRecibido[];
  onOpenSalesImport?: () => void;
}

type AtsTab = 'talon' | 'compras' | 'ventas' | 'anulados' | 'xml';

const MONTH_OPTIONS = [
  { value: 1, label: '01 — Enero' },
  { value: 2, label: '02 — Febrero' },
  { value: 3, label: '03 — Marzo' },
  { value: 4, label: '04 — Abril' },
  { value: 5, label: '05 — Mayo' },
  { value: 6, label: '06 — Junio' },
  { value: 7, label: '07 — Julio' },
  { value: 8, label: '08 — Agosto' },
  { value: 9, label: '09 — Septiembre' },
  { value: 10, label: '10 — Octubre' },
  { value: 11, label: '11 — Noviembre' },
  { value: 12, label: '12 — Diciembre' },
];

function fmtTalon(value: number): string {
  return Number.isFinite(value) ? value.toFixed(2) : '0.00';
}

export function AtsView({ issuer, comprobantes, recibidos, onOpenSalesImport }: AtsViewProps) {
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;

  const [year, setYear] = useState<number>(currentYear);
  const [month, setMonth] = useState<number>(currentMonth);
  const [tab, setTab] = useState<AtsTab>('talon');
  const [copiedXml, setCopiedXml] = useState(false);

  const ats = useMemo(
    () => buildAtsData({ issuer, comprobantes, recibidos, year, month }),
    [issuer, comprobantes, recibidos, year, month]
  );

  const yearOptions = Array.from({ length: 4 }, (_, i) => currentYear - 2 + i);
  const xmlFileName = `AT${ats.monthStr}${ats.year}.xml`;
  const zipFileName = `AT${ats.monthStr}${ats.year}.zip`;
  const talon = ats.talonResumen;

  const handleCopyXml = async () => {
    try {
      await navigator.clipboard.writeText(ats.xml);
    } catch {
      const area = document.createElement('textarea');
      area.value = ats.xml;
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      document.body.removeChild(area);
    }
    setCopiedXml(true);
    window.setTimeout(() => setCopiedXml(false), 1600);
  };

  const tabs: { id: AtsTab; label: string; count?: number }[] = [
    { id: 'talon', label: 'Talón Resumen' },
    { id: 'compras', label: 'Compras', count: ats.compras.length },
    { id: 'ventas', label: 'Ventas', count: ats.ventas.length },
    { id: 'anulados', label: 'Anulados', count: ats.anulados.length },
    { id: 'xml', label: 'XML ATS' },
  ];

  const hasWarnings = ats.warnings.length > 0;

  return (
    <div className="space-y-5">
      {/* Header (hidden on print) */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between print:hidden">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            Anexo Transaccional Simplificado (ATS)
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Verifica el Talón Resumen antes de generar el archivo XML oficial ({xmlFileName}).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenSalesImport && (
            <button
              type="button"
              onClick={onOpenSalesImport}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5" />
              Subir ventas (Excel)
            </button>
          )}
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <Printer className="h-3.5 w-3.5" />
            Imprimir talón
          </button>
          <button
            type="button"
            onClick={() => exportAtsSummaryCsv(ats)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Exportar CSV
          </button>
          <button
            type="button"
            onClick={() => downloadTextFile(xmlFileName, ats.xml, 'application/xml;charset=utf-8')}
            className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-fiscal-800 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Descargar XML ATS
          </button>
        </div>
      </div>

      {/* Period Filter (hidden on print) */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3.5 print:hidden">
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            aria-label="Año ATS"
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-fiscal-600 focus:outline-none"
          >
            {yearOptions.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>

          <select
            value={month}
            onChange={(e) => setMonth(Number(e.target.value))}
            aria-label="Mes ATS"
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-fiscal-600 focus:outline-none"
          >
            {MONTH_OPTIONS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>

          {hasWarnings ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              {ats.warnings.length} observación(es) previa(s)
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              Validaciones básicas OK
            </span>
          )}
        </div>

        <div className="text-xs text-slate-500">
          XML: <span className="font-mono font-semibold text-slate-800">{xmlFileName}</span>
          <span className="mx-1.5 text-slate-300">|</span>
          Paquete SRI: <span className="font-mono font-semibold text-slate-800">{zipFileName}</span>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white print:border-0 print:shadow-none">
        <div className="flex overflow-x-auto border-b border-slate-200 px-2 print:hidden">
          {tabs.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`border-b-2 px-4 py-3 text-xs font-medium whitespace-nowrap transition-colors ${
                  active
                    ? 'border-fiscal-700 text-fiscal-700'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                {t.label}
                {typeof t.count === 'number' && (
                  <span className="ml-1.5 font-mono text-[11px] tabular-nums text-slate-400">
                    ({t.count})
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* TALÓN RESUMEN — Previsualización previa a generar ATS */}
        {tab === 'talon' && (
          <div className="space-y-6 p-4 sm:p-6 print:p-0">
            {/* Printable Talón Resumen Sheet */}
            <div className="mx-auto max-w-5xl rounded-md border border-slate-300 bg-white p-5 sm:p-8 print:max-w-none print:border-0 print:p-2">
              {/* Top Header matching SRI Talón Resumen structure */}
              <div className="grid grid-cols-1 items-center gap-4 pb-5 sm:grid-cols-[180px_1fr_180px]">
                <div className="flex items-center justify-center sm:justify-start">
                  <div className="flex flex-col items-center rounded border-2 border-[#005ca9] px-4 py-2 text-center">
                    <div className="flex items-center gap-1.5 text-[#005ca9]">
                      <FileText className="h-5 w-5" />
                      <span className="text-lg font-extrabold tracking-tight">ATS</span>
                    </div>
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-600">
                      Previsualización
                    </span>
                  </div>
                </div>

                <div className="text-center text-xs leading-relaxed text-slate-900">
                  <div className="text-sm font-bold uppercase tracking-wide">TALÓN RESUMEN</div>
                  <div className="font-bold uppercase">PREVISUALIZACIÓN ANEXO TRANSACCIONAL</div>
                  <div className="text-[11px] text-slate-500">
                    Formato de verificación previo al DIMM / SRI
                  </div>
                  <div className="mt-1 font-semibold uppercase">{ats.razonSocial || 'SIN RAZÓN SOCIAL'}</div>
                  <div className="font-mono tabular-nums">RUC: {ats.rucInformante}</div>
                  <div className="font-mono tabular-nums">Período: {talon.periodoLabel}</div>
                  <div className="font-mono text-[11px] tabular-nums text-slate-600">
                    Fecha de Generación: {talon.generatedAt}
                  </div>
                </div>

                <div className="hidden sm:block" />
              </div>

              <p className="mb-4 text-xs text-slate-800">
                Certifico que la información contenida en el medio magnético del Anexo Transaccional
                para el período <span className="font-mono font-semibold">{talon.periodoLabel}</span>
                , es fiel reflejo del siguiente reporte:
              </p>

              {/* TABLE 1: COMPRAS */}
              <div className="overflow-x-auto border border-slate-300">
                <div className="bg-[#0066b3] px-3 py-1 text-center text-[11px] font-bold uppercase tracking-wider text-white">
                  COMPRAS
                </div>
                <table className="w-full min-w-[680px] border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-300 bg-[#d9eaf0] text-[11px] font-bold text-slate-900">
                      <th className="w-16 border-r border-slate-300 px-2.5 py-1.5 text-center">
                        Cod.
                      </th>
                      <th className="border-r border-slate-300 px-2.5 py-1.5 text-center">
                        Transacción
                      </th>
                      <th className="w-28 border-r border-slate-300 px-2.5 py-1.5 text-center">
                        No. Registros
                      </th>
                      <th className="w-32 border-r border-slate-300 px-2.5 py-1.5 text-center">
                        BI tarifa 0%
                      </th>
                      <th className="w-40 border-r border-slate-300 px-2.5 py-1.5 text-center">
                        BI tarifa diferente 0%
                      </th>
                      <th className="w-36 border-r border-slate-300 px-2.5 py-1.5 text-center">
                        BI No Objeto IVA
                      </th>
                      <th className="w-28 px-2.5 py-1.5 text-center">Valor IVA</th>
                    </tr>
                  </thead>
                  <tbody>
                    {talon.comprasByTipo.length === 0 ? (
                      <tr className="border-b border-slate-300">
                        <td colSpan={7} className="px-3 py-3 text-center text-slate-500">
                          Sin compras registradas en {talon.periodoLabel}.
                        </td>
                      </tr>
                    ) : (
                      talon.comprasByTipo.map((row) => (
                        <tr key={row.cod} className="border-b border-slate-300 text-slate-900">
                          <td className="border-r border-slate-300 px-2.5 py-1.5 text-center font-mono tabular-nums">
                            {row.cod}
                          </td>
                          <td className="border-r border-slate-300 px-2.5 py-1.5 text-center">
                            {row.transaccion}
                          </td>
                          <td className="border-r border-slate-300 px-2.5 py-1.5 text-center font-mono tabular-nums">
                            {row.numRegistros}
                          </td>
                          <td className="border-r border-slate-300 px-2.5 py-1.5 text-center font-mono tabular-nums">
                            {fmtTalon(row.bi0)}
                          </td>
                          <td className="border-r border-slate-300 px-2.5 py-1.5 text-center font-mono tabular-nums">
                            {fmtTalon(row.biGrav)}
                          </td>
                          <td className="border-r border-slate-300 px-2.5 py-1.5 text-center font-mono tabular-nums">
                            {fmtTalon(row.biNoObj)}
                          </td>
                          <td className="px-2.5 py-1.5 text-center font-mono tabular-nums">
                            {fmtTalon(row.iva)}
                          </td>
                        </tr>
                      ))
                    )}
                    <tr className="bg-slate-50 font-bold text-slate-950">
                      <td
                        colSpan={3}
                        className="border-r border-slate-300 px-3 py-1.5 text-right uppercase"
                      >
                        TOTAL:
                      </td>
                      <td className="border-r border-slate-300 px-2.5 py-1.5 text-center font-mono tabular-nums">
                        {fmtTalon(talon.comprasTotal.bi0)}
                      </td>
                      <td className="border-r border-slate-300 px-2.5 py-1.5 text-center font-mono tabular-nums">
                        {fmtTalon(talon.comprasTotal.biGrav)}
                      </td>
                      <td className="border-r border-slate-300 px-2.5 py-1.5 text-center font-mono tabular-nums">
                        {fmtTalon(talon.comprasTotal.biNoObj)}
                      </td>
                      <td className="px-2.5 py-1.5 text-center font-mono tabular-nums">
                        {fmtTalon(talon.comprasTotal.iva)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Section Banner: RESUMEN DE RETENCIONES - AGENTE DE RETENCION */}
              <div className="mt-4 bg-[#b9b9b9] px-3 py-1.5 text-center text-[11px] font-bold uppercase tracking-wider text-slate-900">
                RESUMEN DE RETENCIONES - AGENTE DE RETENCION
              </div>

              {/* TABLE 2: RETENCION EN LA FUENTE DE IMPUESTO A LA RENTA */}
              <div className="mt-3 overflow-x-auto border border-slate-300">
                <div className="bg-[#0066b3] px-3 py-1 text-center text-[11px] font-bold uppercase tracking-wider text-white">
                  RETENCION EN LA FUENTE DE IMPUESTO A LA RENTA
                </div>
                <table className="w-full min-w-[680px] border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-300 bg-[#d9eaf0] text-[11px] font-bold text-slate-900">
                      <th className="w-16 border-r border-slate-300 px-2.5 py-1.5 text-center">
                        Cod.
                      </th>
                      <th className="border-r border-slate-300 px-2.5 py-1.5 text-center">
                        Concepto de Retención
                      </th>
                      <th className="w-28 border-r border-slate-300 px-2.5 py-1.5 text-center">
                        No. Registros
                      </th>
                      <th className="w-36 border-r border-slate-300 px-2.5 py-1.5 text-center">
                        Base Imponible
                      </th>
                      <th className="w-32 px-2.5 py-1.5 text-center">Valor Retenido</th>
                    </tr>
                  </thead>
                  <tbody>
                    {talon.retencionesIr.length === 0 ? (
                      <tr className="border-b border-slate-300">
                        <td colSpan={5} className="px-3 py-3 text-center text-slate-500">
                          Sin registros de retención IR en {talon.periodoLabel}.
                        </td>
                      </tr>
                    ) : (
                      talon.retencionesIr.map((row) => (
                        <tr key={row.cod} className="border-b border-slate-300 text-slate-900">
                          <td className="border-r border-slate-300 px-2.5 py-1.5 text-center font-mono tabular-nums">
                            {row.cod}
                          </td>
                          <td className="border-r border-slate-300 px-2.5 py-1.5 text-center">
                            {row.concepto}
                          </td>
                          <td className="border-r border-slate-300 px-2.5 py-1.5 text-center font-mono tabular-nums">
                            {row.numRegistros}
                          </td>
                          <td className="border-r border-slate-300 px-2.5 py-1.5 text-center font-mono tabular-nums">
                            {fmtTalon(row.baseImponible)}
                          </td>
                          <td className="px-2.5 py-1.5 text-center font-mono tabular-nums">
                            {fmtTalon(row.valorRetenido)}
                          </td>
                        </tr>
                      ))
                    )}
                    <tr className="bg-slate-50 font-bold text-slate-950">
                      <td
                        colSpan={3}
                        className="border-r border-slate-300 px-3 py-1.5 text-right uppercase"
                      >
                        TOTAL:
                      </td>
                      <td className="border-r border-slate-300 px-2.5 py-1.5 text-center font-mono tabular-nums">
                        {fmtTalon(talon.retencionesIrTotal.baseImponible)}
                      </td>
                      <td className="px-2.5 py-1.5 text-center font-mono tabular-nums">
                        {fmtTalon(talon.retencionesIrTotal.valorRetenido)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* TABLE 3: RETENCION EN LA FUENTE DE IVA */}
              <div className="mt-4 overflow-x-auto border border-slate-300">
                <div className="bg-[#0066b3] px-3 py-1 text-center text-[11px] font-bold uppercase tracking-wider text-white">
                  RETENCION EN LA FUENTE DE IVA
                </div>
                <table className="w-full min-w-[520px] border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-300 bg-[#d9eaf0] text-[11px] font-bold text-slate-900">
                      <th className="w-40 border-r border-slate-300 px-2.5 py-1.5 text-center">
                        Operación
                      </th>
                      <th className="border-r border-slate-300 px-2.5 py-1.5 text-center">
                        Concepto de Retención
                      </th>
                      <th className="w-40 px-2.5 py-1.5 text-center">Valor Retenido</th>
                    </tr>
                  </thead>
                  <tbody>
                    {talon.retencionesIva.map((row) => (
                      <tr key={row.porcentaje} className="border-b border-slate-300 text-slate-900">
                        <td className="border-r border-slate-300 px-2.5 py-1.5 text-center">
                          {row.operacion}
                        </td>
                        <td className="border-r border-slate-300 px-2.5 py-1.5 text-center">
                          {row.concepto}
                        </td>
                        <td className="px-2.5 py-1.5 text-center font-mono tabular-nums">
                          {fmtTalon(row.valorRetenido)}
                        </td>
                      </tr>
                    ))}
                    <tr className="bg-slate-50 font-bold text-slate-950">
                      <td
                        colSpan={2}
                        className="border-r border-slate-300 px-3 py-1.5 text-right uppercase"
                      >
                        TOTAL:
                      </td>
                      <td className="px-2.5 py-1.5 text-center font-mono tabular-nums">
                        {fmtTalon(talon.retencionesIvaTotal)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* TABLE 4: VENTAS (Cruce informativo E vs F) */}
              <div className="mt-4 overflow-x-auto border border-slate-300">
                <div className="bg-[#0066b3] px-3 py-1 text-center text-[11px] font-bold uppercase tracking-wider text-white">
                  VENTAS (INFORMATIVO: EMISIÓN FÍSICA Y ELECTRÓNICA)
                </div>
                <table className="w-full min-w-[760px] border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-300 bg-[#d9eaf0] text-[11px] font-bold text-slate-900">
                      <th className="w-14 border-r border-slate-300 px-2 py-1.5 text-center">
                        Cod.
                      </th>
                      <th className="border-r border-slate-300 px-2 py-1.5 text-center">
                        Transacción
                      </th>
                      <th className="w-16 border-r border-slate-300 px-2 py-1.5 text-center">
                        Tipo
                      </th>
                      <th className="w-24 border-r border-slate-300 px-2 py-1.5 text-center">
                        No. Comp.
                      </th>
                      <th className="w-24 border-r border-slate-300 px-2 py-1.5 text-center">
                        BI 0%
                      </th>
                      <th className="w-28 border-r border-slate-300 px-2 py-1.5 text-center">
                        BI dif. 0%
                      </th>
                      <th className="w-24 border-r border-slate-300 px-2 py-1.5 text-center">
                        Valor IVA
                      </th>
                      <th className="w-24 border-r border-slate-300 px-2 py-1.5 text-center">
                        Ret. IVA
                      </th>
                      <th className="w-24 px-2 py-1.5 text-center">Ret. Renta</th>
                    </tr>
                  </thead>
                  <tbody>
                    {talon.ventasByTipo.length === 0 ? (
                      <tr className="border-b border-slate-300">
                        <td colSpan={9} className="px-3 py-3 text-center text-slate-500">
                          Sin ventas registradas en {talon.periodoLabel}.
                        </td>
                      </tr>
                    ) : (
                      talon.ventasByTipo.map((row) => (
                        <tr
                          key={`${row.cod}-${row.tipoEmision}`}
                          className="border-b border-slate-300 text-slate-900"
                        >
                          <td className="border-r border-slate-300 px-2 py-1.5 text-center font-mono tabular-nums">
                            {row.cod}
                          </td>
                          <td className="border-r border-slate-300 px-2 py-1.5 text-center">
                            {row.transaccion}
                          </td>
                          <td className="border-r border-slate-300 px-2 py-1.5 text-center font-mono">
                            {row.tipoEmision}
                          </td>
                          <td className="border-r border-slate-300 px-2 py-1.5 text-center font-mono tabular-nums">
                            {row.numRegistros}
                          </td>
                          <td className="border-r border-slate-300 px-2 py-1.5 text-center font-mono tabular-nums">
                            {fmtTalon(row.bi0)}
                          </td>
                          <td className="border-r border-slate-300 px-2 py-1.5 text-center font-mono tabular-nums">
                            {fmtTalon(row.biGrav)}
                          </td>
                          <td className="border-r border-slate-300 px-2 py-1.5 text-center font-mono tabular-nums">
                            {fmtTalon(row.iva)}
                          </td>
                          <td className="border-r border-slate-300 px-2 py-1.5 text-center font-mono tabular-nums">
                            {fmtTalon(row.retIva)}
                          </td>
                          <td className="px-2 py-1.5 text-center font-mono tabular-nums">
                            {fmtTalon(row.retRenta)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
                <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 px-3 py-2 text-[11px] text-slate-700">
                  <div>
                    <span className="font-semibold">Cabecera XML &lt;totalVentas&gt; (solo F):</span>{' '}
                    <span className="font-mono font-bold text-slate-950">
                      {fmtTalon(talon.ventasFisicasTotal)}
                    </span>
                    <span className="mx-2 text-slate-300">|</span>
                    <span className="font-semibold">Estab. ({ats.numEstabRuc}):</span>{' '}
                    <span className="font-mono font-bold text-slate-950">
                      {fmtTalon(talon.ventasFisicasTotal)}
                    </span>
                  </div>
                  <div>
                    <span className="font-semibold">Ventas electrónicas (E, cruce F104):</span>{' '}
                    <span className="font-mono font-bold text-fiscal-700">
                      {fmtTalon(talon.ventasElectronicasTotal)}
                    </span>
                    <span className="mx-2 text-slate-300">|</span>
                    <span className="font-semibold">Anulados:</span>{' '}
                    <span className="font-mono font-bold text-slate-950">{talon.anuladosTotal}</span>
                  </div>
                </div>
              </div>

              <p className="mt-3 text-[11px] text-slate-500">
                Nota: Según la Ficha Técnica ATS del SRI, los comprobantes electrónicos (
                <span className="font-mono">tipoEmision = E</span>) no se suman en{' '}
                <span className="font-mono">&lt;totalVentas&gt;</span> ni{' '}
                <span className="font-mono">&lt;ventasEstab&gt;</span> (deben marcar{' '}
                <span className="font-mono">0.00</span> si toda tu facturación es electrónica). Las
                compras sin retención de IR se reportan automáticamente bajo el código{' '}
                <span className="font-mono font-semibold">332</span>.
              </p>
            </div>

            {/* Pre-generation Validation Checklist (hidden on print) */}
            <div className="mx-auto max-w-5xl space-y-3 print:hidden">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Validación previa (Ficha Técnica ATS)
                  </h2>
                  <p className="text-xs text-slate-500">
                    Revisa estos puntos antes de descargar <span className="font-mono">{xmlFileName}</span>, validarlo en DIMM Anexos y comprimirlo como <span className="font-mono">{zipFileName}</span>.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    downloadTextFile(xmlFileName, ats.xml, 'application/xml;charset=utf-8')
                  }
                  className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-fiscal-800 whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  Confirmar y descargar XML
                </button>
              </div>

              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                {ats.checks.map((chk) => (
                  <div
                    key={chk.id}
                    className="flex items-start gap-2.5 rounded-md border border-slate-200 bg-white p-3 text-xs"
                  >
                    {chk.ok ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                    ) : (
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                    )}
                    <div>
                      <div className="font-medium text-slate-900">{chk.label}</div>
                      <div className="text-slate-500">{chk.detail}</div>
                    </div>
                  </div>
                ))}
              </div>

              {hasWarnings && (
                <div className="space-y-1 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  {ats.warnings.map((w, idx) => (
                    <div key={idx}>• {w}</div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'compras' && (
          <div className="overflow-x-auto">
            {ats.compras.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No hay compras, liquidaciones, NC ni ND recibidas en {ats.monthStr}/{ats.year}.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium uppercase tracking-wider text-slate-500">
                    <th className="px-4 py-2.5">Tipo</th>
                    <th className="px-4 py-2.5">Sust.</th>
                    <th className="px-4 py-2.5">RUC / ID</th>
                    <th className="px-4 py-2.5">Proveedor</th>
                    <th className="px-4 py-2.5">Comprobante</th>
                    <th className="px-4 py-2.5">Emisión</th>
                    <th className="px-4 py-2.5">AIR</th>
                    <th className="px-4 py-2.5 text-right">Base 0%</th>
                    <th className="px-4 py-2.5 text-right">Base Grav.</th>
                    <th className="px-4 py-2.5 text-right">IVA</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ats.compras.map((c, i) => (
                    <tr key={`${c.idProv}-${c.secuencial}-${i}`} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono text-slate-700">{c.tipoComprobante}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-600">{c.codSustento}</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700">
                        {c.idProv}
                      </td>
                      <td className="max-w-[200px] truncate px-4 py-2.5 text-slate-800">
                        {c.razonSocial}
                      </td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700">
                        {c.establecimiento}-{c.puntoEmision}-{c.secuencial}
                      </td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600">
                        {c.fechaEmision}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-600">
                        {c.air.length > 0 ? c.air.map((a) => a.codRetAir).join(', ') : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800">
                        {formatMoney(c.baseImponible)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800">
                        {formatMoney(c.baseImpGrav)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-medium tabular-nums text-slate-900">
                        {formatMoney(c.montoIva)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {tab === 'ventas' && (
          <div className="overflow-x-auto">
            {ats.ventas.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No hay facturas ni notas de crédito emitidas en {ats.monthStr}/{ats.year}.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium uppercase tracking-wider text-slate-500">
                    <th className="px-4 py-2.5">Tipo</th>
                    <th className="px-4 py-2.5 text-center">Emis.</th>
                    <th className="px-4 py-2.5">ID Cliente</th>
                    <th className="px-4 py-2.5">Razón Social</th>
                    <th className="px-4 py-2.5 text-center">Cant.</th>
                    <th className="px-4 py-2.5 text-right">Base 0%</th>
                    <th className="px-4 py-2.5 text-right">Base Grav.</th>
                    <th className="px-4 py-2.5 text-right">IVA</th>
                    <th className="px-4 py-2.5 text-right">Ret. IVA</th>
                    <th className="px-4 py-2.5 text-right">Ret. Renta</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ats.ventas.map((v, i) => (
                    <tr
                      key={`${v.idCliente}-${v.tipoComprobante}-${v.tipoEmision}-${i}`}
                      className="hover:bg-slate-50"
                    >
                      <td className="px-4 py-2.5 font-mono text-slate-700">
                        {v.tipoComprobante === '18' ? '18 (Fact)' : '04 (NC)'}
                      </td>
                      <td className="px-4 py-2.5 text-center font-mono text-slate-600">
                        {v.tipoEmision}
                      </td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700">
                        {v.idCliente}
                      </td>
                      <td className="max-w-[200px] truncate px-4 py-2.5 text-slate-800">
                        {v.razonSocial}
                      </td>
                      <td className="px-4 py-2.5 text-center font-mono tabular-nums text-slate-700">
                        {v.numeroComprobantes}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800">
                        {formatMoney(v.baseImponible)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800">
                        {formatMoney(v.baseImpGrav)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-medium tabular-nums text-slate-900">
                        {formatMoney(v.montoIva)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                        {formatMoney(v.valorRetIva)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                        {formatMoney(v.valorRetRenta)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {tab === 'anulados' && (
          <div className="overflow-x-auto">
            {ats.anulados.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No existen comprobantes anulados en {ats.monthStr}/{ats.year}.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium uppercase tracking-wider text-slate-500">
                    <th className="px-4 py-2.5">Tipo</th>
                    <th className="px-4 py-2.5">Estab. / Pto.</th>
                    <th className="px-4 py-2.5">Secuencial inicio</th>
                    <th className="px-4 py-2.5">Secuencial fin</th>
                    <th className="px-4 py-2.5">Autorización</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ats.anulados.map((a, i) => (
                    <tr key={`${a.autorizacion}-${i}`} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono text-slate-700">{a.tipoComprobante}</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700">
                        {a.establecimiento}-{a.puntoEmision}
                      </td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700">
                        {a.secuencialInicio}
                      </td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700">
                        {a.secuencialFin}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] tabular-nums text-slate-600">
                        {a.autorizacion}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {tab === 'xml' && (
          <div className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-mono text-xs text-slate-600">{xmlFileName}</div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyXml}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  {copiedXml ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                      Copiado
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Copiar XML
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadTextFile(xmlFileName, ats.xml, 'application/xml;charset=utf-8')
                  }
                  className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-fiscal-800"
                >
                  <Download className="h-3.5 w-3.5" />
                  Descargar
                </button>
              </div>
            </div>
            <pre className="max-h-[480px] overflow-auto rounded-md border border-slate-200 bg-slate-950 p-4 font-mono text-[11px] leading-relaxed text-slate-100">
              {ats.xml}
            </pre>
          </div>
        )}
      </div>

      <p className="text-xs text-slate-500 print:hidden">
        Para subir al portal SRI en Línea: valida <span className="font-mono">{xmlFileName}</span> en
        el DIMM Anexos, comprímelo en formato <span className="font-mono">.zip</span> como{' '}
        <span className="font-mono">{zipFileName}</span> y cárgalo en Anexos &rarr; Envío y
        consulta de anexos &rarr; ATS.
      </p>
    </div>
  );
}
