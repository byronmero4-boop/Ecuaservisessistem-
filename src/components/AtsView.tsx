import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileSpreadsheet,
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

type AtsTab = 'resumen' | 'compras' | 'ventas' | 'anulados' | 'xml';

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

export function AtsView({ issuer, comprobantes, recibidos, onOpenSalesImport }: AtsViewProps) {
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;

  const [year, setYear] = useState<number>(currentYear);
  const [month, setMonth] = useState<number>(currentMonth);
  const [tab, setTab] = useState<AtsTab>('resumen');
  const [copiedXml, setCopiedXml] = useState(false);

  const ats = useMemo(
    () => buildAtsData({ issuer, comprobantes, recibidos, year, month }),
    [issuer, comprobantes, recibidos, year, month]
  );

  const yearOptions = Array.from({ length: 4 }, (_, i) => currentYear - 2 + i);

  const xmlFileName = `AT_${ats.monthStr}${ats.year}.xml`;

  const totalsCompras = useMemo(() => {
    return ats.compras.reduce(
      (acc, c) => {
        const sign = c.tipoComprobante === '04' ? -1 : 1;
        return {
          base0: acc.base0 + sign * c.baseImponible,
          baseGrav: acc.baseGrav + sign * c.baseImpGrav,
          iva: acc.iva + sign * c.montoIva,
        };
      },
      { base0: 0, baseGrav: 0, iva: 0 }
    );
  }, [ats.compras]);

  const totalsVentas = useMemo(() => {
    return ats.ventas.reduce(
      (acc, v) => {
        const sign = v.tipoComprobante === '04' ? -1 : 1;
        return {
          base0: acc.base0 + sign * v.baseImponible,
          baseGrav: acc.baseGrav + sign * v.baseImpGrav,
          iva: acc.iva + sign * v.montoIva,
          retIva: acc.retIva + v.valorRetIva,
          retRenta: acc.retRenta + v.valorRetRenta,
        };
      },
      { base0: 0, baseGrav: 0, iva: 0, retIva: 0, retRenta: 0 }
    );
  }, [ats.ventas]);

  const validRuc = /^\d{13}$/.test(issuer.ruc.trim());
  const validRazonSocial = ats.razonSocial.length >= 3;
  const authIssues = ats.compras.filter((c) => c.autorizacion === '0000000000').length;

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
    { id: 'resumen', label: 'Resumen' },
    { id: 'compras', label: 'Compras', count: ats.compras.length },
    { id: 'ventas', label: 'Ventas', count: ats.ventas.length },
    { id: 'anulados', label: 'Anulados', count: ats.anulados.length },
    { id: 'xml', label: 'XML ATS' },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            Anexo Transaccional Simplificado (ATS)
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Genera el archivo XML oficial del período con compras, ventas agrupadas, retenciones y
            anulados.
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

      {/* Period Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3.5">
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
        </div>

        <div className="text-xs text-slate-500">
          Archivo:{' '}
          <span className="font-mono font-semibold text-slate-800">{xmlFileName}</span>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Compras (&lt;detalleCompras&gt;)
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {ats.compras.length}
          </div>
          <div className="mt-1 font-mono text-xs tabular-nums text-slate-500">
            Base neta {formatMoney(totalsCompras.base0 + totalsCompras.baseGrav)}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Ventas agrupadas (&lt;detalleVentas&gt;)
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {ats.ventas.length}
          </div>
          <div className="mt-1 font-mono text-xs tabular-nums text-slate-500">
            IVA {formatMoney(totalsVentas.iva)}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Total ventas (&lt;totalVentas&gt;)
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-fiscal-700">
            {formatMoney(ats.totalVentas)}
          </div>
          <div className="mt-1 text-xs text-slate-500">Establecimiento {ats.numEstabRuc}</div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Anulados (&lt;detalleAnulados&gt;)
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {ats.anulados.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Ret. IVA {formatMoney(totalsVentas.retIva)} · Renta{' '}
            {formatMoney(totalsVentas.retRenta)}
          </div>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="flex overflow-x-auto border-b border-slate-200 px-2">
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

        {tab === 'resumen' && (
          <div className="grid grid-cols-1 gap-6 p-5 lg:grid-cols-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Validación previa al envío</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Verificaciones básicas requeridas por el DIMM Anexos / portal SRI.
              </p>

              <ul className="mt-4 space-y-2.5 text-xs">
                <li className="flex items-start gap-2.5 rounded-md border border-slate-200 p-3">
                  {validRuc ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  )}
                  <div>
                    <div className="font-medium text-slate-900">
                      RUC informante: <span className="font-mono">{ats.rucInformante}</span>
                    </div>
                    <div className="text-slate-500">
                      {validRuc
                        ? 'Cumple formato de 13 dígitos.'
                        : 'Corrige el RUC en Configuración antes de subir el XML.'}
                    </div>
                  </div>
                </li>

                <li className="flex items-start gap-2.5 rounded-md border border-slate-200 p-3">
                  {validRazonSocial ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  )}
                  <div>
                    <div className="font-medium text-slate-900">
                      Razón social normalizada (sin tildes ni símbolos)
                    </div>
                    <div className="font-mono text-[11px] text-slate-500">{ats.razonSocial}</div>
                  </div>
                </li>

                <li className="flex items-start gap-2.5 rounded-md border border-slate-200 p-3">
                  {authIssues === 0 ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  )}
                  <div>
                    <div className="font-medium text-slate-900">
                      Autorizaciones de compras recibidas
                    </div>
                    <div className="text-slate-500">
                      {authIssues === 0
                        ? 'Todas las compras cuentan con autorización de 10 a 49 dígitos.'
                        : `${authIssues} registro(s) sin clave/autorización completa; revisa el archivo importado en Cruce SRI.`}
                    </div>
                  </div>
                </li>
              </ul>

              {ats.warnings.length > 0 && (
                <div className="mt-4 space-y-1.5 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  {ats.warnings.map((w, idx) => (
                    <div key={idx}>{w}</div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Totales de cabecera XML (&lt;iva&gt;)
              </h2>
              <dl className="mt-4 divide-y divide-slate-100 rounded-md border border-slate-200 text-xs">
                <div className="flex justify-between px-4 py-2.5">
                  <dt className="text-slate-600">Período fiscal</dt>
                  <dd className="font-mono font-semibold tabular-nums text-slate-900">
                    {ats.monthStr}/{ats.year}
                  </dd>
                </div>
                <div className="flex justify-between px-4 py-2.5">
                  <dt className="text-slate-600">Establecimientos RUC</dt>
                  <dd className="font-mono font-semibold tabular-nums text-slate-900">
                    {ats.numEstabRuc}
                  </dd>
                </div>
                <div className="flex justify-between px-4 py-2.5">
                  <dt className="text-slate-600">Base compras 0% (neto)</dt>
                  <dd className="font-mono tabular-nums text-slate-900">
                    {formatMoney(totalsCompras.base0)}
                  </dd>
                </div>
                <div className="flex justify-between px-4 py-2.5">
                  <dt className="text-slate-600">Base compras gravadas (neto)</dt>
                  <dd className="font-mono tabular-nums text-slate-900">
                    {formatMoney(totalsCompras.baseGrav)}
                  </dd>
                </div>
                <div className="flex justify-between px-4 py-2.5">
                  <dt className="text-slate-600">IVA compras (neto)</dt>
                  <dd className="font-mono tabular-nums text-slate-900">
                    {formatMoney(totalsCompras.iva)}
                  </dd>
                </div>
                <div className="flex justify-between px-4 py-2.5">
                  <dt className="text-slate-600">Base ventas 0% (neto)</dt>
                  <dd className="font-mono tabular-nums text-slate-900">
                    {formatMoney(totalsVentas.base0)}
                  </dd>
                </div>
                <div className="flex justify-between px-4 py-2.5">
                  <dt className="text-slate-600">Base ventas gravadas (neto)</dt>
                  <dd className="font-mono tabular-nums text-slate-900">
                    {formatMoney(totalsVentas.baseGrav)}
                  </dd>
                </div>
                <div className="flex justify-between px-4 py-2.5">
                  <dt className="font-semibold text-slate-900">totalVentas / ventasEstab</dt>
                  <dd className="font-mono font-bold tabular-nums text-fiscal-700">
                    {formatMoney(ats.totalVentas)}
                  </dd>
                </div>
              </dl>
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
                    <th className="px-4 py-2.5">RUC / ID</th>
                    <th className="px-4 py-2.5">Proveedor</th>
                    <th className="px-4 py-2.5">Comprobante</th>
                    <th className="px-4 py-2.5">Emisión</th>
                    <th className="px-4 py-2.5 text-right">Base 0%</th>
                    <th className="px-4 py-2.5 text-right">Base Grav.</th>
                    <th className="px-4 py-2.5 text-right">IVA</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ats.compras.map((c, i) => (
                    <tr key={`${c.idProv}-${c.secuencial}-${i}`} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono text-slate-700">{c.tipoComprobante}</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700">
                        {c.idProv}
                      </td>
                      <td className="max-w-[220px] truncate px-4 py-2.5 text-slate-800">
                        {c.razonSocial}
                      </td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700">
                        {c.establecimiento}-{c.puntoEmision}-{c.secuencial}
                      </td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600">
                        {c.fechaEmision}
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
                    <tr key={`${v.idCliente}-${v.tipoComprobante}-${i}`} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono text-slate-700">
                        {v.tipoComprobante === '18' ? '18 (Fact)' : '04 (NC)'}
                      </td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700">
                        {v.idCliente}
                      </td>
                      <td className="max-w-[220px] truncate px-4 py-2.5 text-slate-800">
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

      <p className="text-xs text-slate-500">
        Valida siempre el archivo generado en el DIMM Anexos o validador oficial del SRI antes de
        su presentación definitiva.
      </p>
    </div>
  );
}
