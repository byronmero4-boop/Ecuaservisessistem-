import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, FileSpreadsheet, RotateCcw, Upload } from 'lucide-react';
import { Comprobante, ComprobanteRecibido, IssuerConfig } from '../types/sri';
import { formatMoney } from '../utils/sri';
import {
  IvaDeclarationResult,
  IvaManualAdjustments,
  IvaPeriodType,
  calculateIvaDeclaration,
  exportIvaForm104Csv,
  exportIvaForm104Pdf,
  getPeriodDateRange,
} from '../utils/sriTax';

interface IvaDeclarationViewProps {
  issuer: IssuerConfig;
  comprobantes: Comprobante[];
  recibidos: ComprobanteRecibido[];
  ivaAdjustments?: Record<string, IvaManualAdjustments>;
  onSaveIvaAdjustments?: (next: Record<string, IvaManualAdjustments>) => void;
  onOpenSalesImport?: () => void;
}

const EMPTY_ADJ: IvaManualAdjustments = {
  c605CreditoMesAntAdq: 0,
  c606CreditoMesAntRet: 0,
  c903InteresMora: 0,
  c904Multa: 0,
};

const MONTH_OPTIONS = [
  { value: 1, label: 'Enero' },
  { value: 2, label: 'Febrero' },
  { value: 3, label: 'Marzo' },
  { value: 4, label: 'Abril' },
  { value: 5, label: 'Mayo' },
  { value: 6, label: 'Junio' },
  { value: 7, label: 'Julio' },
  { value: 8, label: 'Agosto' },
  { value: 9, label: 'Septiembre' },
  { value: 10, label: 'Octubre' },
  { value: 11, label: 'Noviembre' },
  { value: 12, label: 'Diciembre' },
];

function getIvaStorageKey(ruc: string): string {
  return ruc === '1102919774001' ? 'factuec_iva_adj_v1' : `factuec_ws_${ruc}_iva_adj`;
}

function loadAdjustmentsMap(storageKey: string): Record<string, IvaManualAdjustments> {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

interface RowItem {
  code: string;
  label: string;
  value: number;
  copyValue?: string;
  decimals?: number;
  emphasize?: boolean;
  editableKey?: keyof IvaManualAdjustments;
}

export function IvaDeclarationView({
  issuer,
  comprobantes,
  recibidos,
  ivaAdjustments,
  onSaveIvaAdjustments,
  onOpenSalesImport,
}: IvaDeclarationViewProps) {
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;

  const storageKey = getIvaStorageKey(issuer.ruc);

  const [periodType, setPeriodType] = useState<IvaPeriodType>('mensual');
  const [year, setYear] = useState<number>(currentYear);
  const [month, setMonth] = useState<number>(currentMonth);
  const [semester, setSemester] = useState<number>(currentMonth <= 6 ? 1 : 2);
  const [adjMap, setAdjMap] = useState<Record<string, IvaManualAdjustments>>(
    () => ivaAdjustments ?? loadAdjustmentsMap(storageKey)
  );
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  useEffect(() => {
    setAdjMap(ivaAdjustments ?? loadAdjustmentsMap(storageKey));
  }, [storageKey, ivaAdjustments]);

  const persistAdjMap = (next: Record<string, IvaManualAdjustments>) => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
    onSaveIvaAdjustments?.(next);
  };

  const monthOrSemester = periodType === 'mensual' ? month : semester;

  const { periodKey } = useMemo(
    () => getPeriodDateRange(periodType, year, monthOrSemester),
    [periodType, year, monthOrSemester]
  );

  const adjustments = adjMap[periodKey] || EMPTY_ADJ;

  const result: IvaDeclarationResult = useMemo(
    () =>
      calculateIvaDeclaration({
        comprobantes,
        recibidos,
        type: periodType,
        year,
        monthOrSemester,
        adjustments,
      }),
    [comprobantes, recibidos, periodType, year, monthOrSemester, adjustments]
  );

  const updateAdjustment = (field: keyof IvaManualAdjustments, raw: string) => {
    const num = Math.max(0, parseFloat(raw.replace(',', '.')) || 0);
    setAdjMap((prev) => {
      const next = {
        ...prev,
        [periodKey]: {
          ...(prev[periodKey] || EMPTY_ADJ),
          [field]: num,
        },
      };
      persistAdjMap(next);
      return next;
    });
  };

  const resetAdjustments = () => {
    setAdjMap((prev) => {
      const next = { ...prev };
      delete next[periodKey];
      persistAdjMap(next);
      return next;
    });
  };

  const hasAdjustments =
    adjustments.c605CreditoMesAntAdq > 0 ||
    adjustments.c606CreditoMesAntRet > 0 ||
    adjustments.c903InteresMora > 0 ||
    adjustments.c904Multa > 0;

  const handleCopy = async (code: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement('textarea');
      area.value = text;
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      document.body.removeChild(area);
    }
    setCopiedCode(code);
    window.setTimeout(() => {
      setCopiedCode((prev) => (prev === code ? null : prev));
    }, 1400);
  };

  const yearOptions = Array.from({ length: 4 }, (_, i) => currentYear - 2 + i);

  const nextCreditTotal = Number((result.c615 + result.c617).toFixed(2));

  const section400: RowItem[] = [
    {
      code: '401',
      label: 'Ventas locales gravadas tarifa diferente de cero (Valor bruto)',
      value: result.c401,
    },
    {
      code: '411',
      label: 'Ventas locales gravadas tarifa diferente de cero (Valor neto)',
      value: result.c411,
    },
    {
      code: '421',
      label: 'Impuesto generado por ventas locales gravadas',
      value: result.c421,
    },
    {
      code: '403',
      label: 'Ventas locales tarifa 0% con derecho a crédito tributario (Bruto)',
      value: result.c403,
    },
    {
      code: '413',
      label: 'Ventas locales tarifa 0% con derecho a crédito tributario (Neto)',
      value: result.c413,
    },
    {
      code: '405',
      label: 'Ventas no objeto de IVA (Bruto)',
      value: result.c405,
    },
    {
      code: '415',
      label: 'Ventas no objeto de IVA (Neto)',
      value: result.c415,
    },
    {
      code: '407',
      label: 'Ventas exentas de IVA (Bruto)',
      value: result.c407,
    },
    {
      code: '417',
      label: 'Ventas exentas de IVA (Neto)',
      value: result.c417,
    },
    {
      code: '409',
      label: 'Total ventas y otras operaciones (Valor bruto)',
      value: result.c409,
    },
    {
      code: '419',
      label: 'Total ventas y otras operaciones (Valor neto)',
      value: result.c419,
    },
    {
      code: '499',
      label: 'Total impuesto generado en el período',
      value: result.c499,
      emphasize: true,
    },
  ];

  const section500: RowItem[] = [
    {
      code: '500',
      label: 'Adquisiciones gravadas con derecho a crédito tributario (Valor bruto)',
      value: result.c500,
    },
    {
      code: '510',
      label: 'Adquisiciones gravadas con derecho a crédito tributario (Valor neto)',
      value: result.c510,
    },
    {
      code: '520',
      label: 'IVA en adquisiciones con derecho a crédito tributario',
      value: result.c520,
    },
    {
      code: '501',
      label: 'Adquisiciones gravadas sin derecho a crédito tributario — al gasto / costo IR (Valor bruto)',
      value: result.c501,
    },
    {
      code: '511',
      label: 'Adquisiciones gravadas sin derecho a crédito tributario — al gasto / costo IR (Valor neto)',
      value: result.c511,
    },
    {
      code: '521',
      label: 'IVA en adquisiciones sin derecho a crédito tributario (se envía al gasto / IR, no resta IVA)',
      value: result.c521,
    },
    {
      code: '507',
      label: 'Adquisiciones y pagos tarifa 0% / Notas de venta RIMPE (Bruto)',
      value: result.c507,
    },
    {
      code: '517',
      label: 'Adquisiciones y pagos tarifa 0% / Notas de venta RIMPE (Neto)',
      value: result.c517,
    },
    {
      code: '509',
      label: 'Total adquisiciones y pagos (Valor bruto)',
      value: result.c509,
    },
    {
      code: '519',
      label: 'Total adquisiciones y pagos (Valor neto)',
      value: result.c519,
    },
    {
      code: '529',
      label: 'Total IVA con derecho a crédito tributario (solo casillero 520)',
      value: result.c529,
    },
    {
      code: '563',
      label: 'Factor de proporcionalidad para crédito tributario',
      value: result.c563,
      decimals: 4,
      copyValue: result.c563.toFixed(4),
    },
    {
      code: '564',
      label: 'Crédito tributario aplicable en este período',
      value: result.c564,
      emphasize: true,
    },
  ];

  const section600: RowItem[] = [
    {
      code: '601',
      label: 'Impuesto causado (cuando casillero 499 > 564)',
      value: result.c601,
    },
    {
      code: '602',
      label: 'Crédito tributario aplicable en este período (cuando 564 >= 499)',
      value: result.c602,
    },
    {
      code: '605',
      label: '(-) Saldo crédito tributario mes anterior por adquisiciones',
      value: result.c605,
      editableKey: 'c605CreditoMesAntAdq',
    },
    {
      code: '606',
      label: '(-) Saldo crédito tributario mes anterior por retenciones de IVA',
      value: result.c606,
      editableKey: 'c606CreditoMesAntRet',
    },
    {
      code: '609',
      label: '(-) Retenciones en la fuente de IVA efectuadas en este período',
      value: result.c609,
    },
    {
      code: '615',
      label: 'Saldo crédito tributario próximo mes por adquisiciones',
      value: result.c615,
    },
    {
      code: '617',
      label: 'Saldo crédito tributario próximo mes por retenciones de IVA',
      value: result.c617,
    },
    {
      code: '620',
      label: 'Subtotal a pagar',
      value: result.c620,
    },
    {
      code: '902',
      label: 'Total impuesto a pagar por percepción',
      value: result.c902,
    },
    {
      code: '903',
      label: 'Interés por mora',
      value: result.c903,
      editableKey: 'c903InteresMora',
    },
    {
      code: '904',
      label: 'Multa',
      value: result.c904,
      editableKey: 'c904Multa',
    },
    {
      code: '999',
      label: 'Total a pagar (Formulario 104)',
      value: result.c999,
      emphasize: true,
    },
  ];

  const renderSection = (title: string, subtitle: string, rows: RowItem[]) => (
    <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3.5">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
          <p className="text-xs text-slate-500">{subtitle}</p>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium uppercase tracking-wider text-slate-500">
              <th className="w-24 px-4 py-2.5 text-center">Casillero</th>
              <th className="px-4 py-2.5">Concepto</th>
              <th className="w-44 px-4 py-2.5 text-right">Valor</th>
              <th className="w-20 px-4 py-2.5 text-center">Copiar</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((row) => {
              const displayValue =
                row.decimals === 4 ? row.value.toFixed(4) : formatMoney(row.value);
              const copyText = row.copyValue ?? row.value.toFixed(2);
              const isCopied = copiedCode === row.code;

              return (
                <tr
                  key={row.code}
                  className={row.emphasize ? 'bg-fiscal-50/70' : 'hover:bg-slate-50/60'}
                >
                  <td className="px-4 py-2.5 text-center font-mono text-xs font-semibold tabular-nums text-fiscal-700">
                    {row.code}
                  </td>
                  <td
                    className={`px-4 py-2.5 ${
                      row.emphasize ? 'font-semibold text-slate-900' : 'text-slate-700'
                    }`}
                  >
                    {row.label}
                  </td>
                  <td className="px-4 py-2 text-right">
                    {row.editableKey ? (
                      <div className="flex justify-end">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={adjustments[row.editableKey] || ''}
                          placeholder="0.00"
                          onChange={(e) => updateAdjustment(row.editableKey!, e.target.value)}
                          aria-label={`Casillero ${row.code}`}
                          className="w-28 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-right font-mono text-xs tabular-nums text-slate-900 focus:border-fiscal-600 focus:outline-none focus:ring-1 focus:ring-fiscal-600"
                        />
                      </div>
                    ) : (
                      <span
                        className={`font-mono text-xs tabular-nums ${
                          row.emphasize ? 'font-bold text-slate-900' : 'text-slate-800'
                        }`}
                      >
                        {displayValue}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2 text-center">
                    <button
                      type="button"
                      onClick={() => handleCopy(row.code, copyText)}
                      title={`Copiar ${copyText}`}
                      className="inline-flex items-center justify-center rounded-md border border-slate-200 bg-white p-1.5 text-slate-500 hover:border-slate-300 hover:text-slate-900"
                    >
                      {isCopied ? (
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            Declaración de IVA — Formulario 104
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Casilleros calculados automáticamente desde tus ventas emitidas y documentos recibidos
            en Cruce SRI.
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
            onClick={() => exportIvaForm104Csv(result)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Exportar CSV
          </button>
          <button
            type="button"
            onClick={() => exportIvaForm104Pdf(result, issuer)}
            className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-fiscal-800 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Descargar PDF (F104)
          </button>
        </div>
      </div>

      {/* Period Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3.5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5">
            <button
              type="button"
              onClick={() => setPeriodType('mensual')}
              className={`rounded px-3 py-1.5 text-xs font-medium transition-colors ${
                periodType === 'mensual'
                  ? 'bg-white text-fiscal-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Mensual
            </button>
            <button
              type="button"
              onClick={() => setPeriodType('semestral')}
              className={`rounded px-3 py-1.5 text-xs font-medium transition-colors ${
                periodType === 'semestral'
                  ? 'bg-white text-fiscal-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Semestral
            </button>
          </div>

          <select
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            aria-label="Año fiscal"
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-fiscal-600 focus:outline-none"
          >
            {yearOptions.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>

          {periodType === 'mensual' ? (
            <select
              value={month}
              onChange={(e) => setMonth(Number(e.target.value))}
              aria-label="Mes"
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-fiscal-600 focus:outline-none"
            >
              {MONTH_OPTIONS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          ) : (
            <select
              value={semester}
              onChange={(e) => setSemester(Number(e.target.value))}
              aria-label="Semestre"
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-fiscal-600 focus:outline-none"
            >
              <option value={1}>1er Semestre (Ene–Jun)</option>
              <option value={2}>2do Semestre (Jul–Dic)</option>
            </select>
          )}
        </div>

        <div className="flex items-center gap-3 text-xs text-slate-500">
          <span className="font-mono tabular-nums">
            {result.dateFrom} al {result.dateTo}
          </span>
          {hasAdjustments && (
            <button
              type="button"
              onClick={resetAdjustments}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            >
              <RotateCcw className="h-3 w-3" />
              Limpiar ajustes
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Impuesto generado (499)
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {formatMoney(result.c499)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {result.facturasEmitidasCount} fact. · {result.ncEmitidasCount} NC venta
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Crédito aplicable (564)
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {formatMoney(result.c564)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Factor 563: <span className="font-mono tabular-nums">{result.c563.toFixed(4)}</span>
            {result.c521 > 0 && (
              <span className="ml-1.5 text-amber-700">· Gasto {formatMoney(result.c521)}</span>
            )}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Retenciones IVA (609)
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {formatMoney(result.c609)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {result.retencionesRecibidasCount} comprobantes de retención
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            {result.c999 > 0 ? 'Total a pagar (999)' : 'Crédito próx. mes (615+617)'}
          </div>
          <div
            className={`mt-1.5 font-mono text-2xl font-bold tabular-nums ${
              result.c999 > 0 ? 'text-fiscal-700' : 'text-emerald-700'
            }`}
          >
            {result.c999 > 0 ? formatMoney(result.c999) : formatMoney(nextCreditTotal)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {result.c999 > 0
              ? 'Valor estimado a declarar en SRI'
              : `Adq. ${formatMoney(result.c615)} · Ret. ${formatMoney(result.c617)}`}
          </div>
        </div>
      </div>

      {/* Rate Breakdown & Document Summary */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="rounded-lg border border-slate-200 bg-white p-4 lg:col-span-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Desglose neto de ventas por tarifa de IVA
          </h2>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-md border border-slate-100 bg-slate-50 p-3">
              <div className="text-[11px] text-slate-500">IVA 15%</div>
              <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900">
                {formatMoney(result.ventasBase15)}
              </div>
              <div className="font-mono text-[11px] tabular-nums text-slate-500">
                IVA {formatMoney(result.ventasIva15)}
              </div>
            </div>
            <div className="rounded-md border border-slate-100 bg-slate-50 p-3">
              <div className="text-[11px] text-slate-500">IVA 5%</div>
              <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900">
                {formatMoney(result.ventasBase5)}
              </div>
              <div className="font-mono text-[11px] tabular-nums text-slate-500">
                IVA {formatMoney(result.ventasIva5)}
              </div>
            </div>
            <div className="rounded-md border border-slate-100 bg-slate-50 p-3">
              <div className="text-[11px] text-slate-500">IVA 12%</div>
              <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900">
                {formatMoney(result.ventasBase12)}
              </div>
              <div className="font-mono text-[11px] tabular-nums text-slate-500">
                IVA {formatMoney(result.ventasIva12)}
              </div>
            </div>
            <div className="rounded-md border border-slate-100 bg-slate-50 p-3">
              <div className="text-[11px] text-slate-500">Tarifa 0% / NC</div>
              <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900">
                {formatMoney(result.c413)}
              </div>
              <div className="font-mono text-[11px] tabular-nums text-slate-500">
                NC -{formatMoney(result.ncVentasBase)}
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Documentos considerados
          </h2>
          <dl className="mt-3 space-y-1.5 text-xs">
            <div className="flex justify-between">
              <dt className="text-slate-600">Compras / Liquidaciones</dt>
              <dd className="font-mono font-semibold tabular-nums text-slate-900">
                {result.comprasRecibidasCount}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-600">Con crédito tributario IVA (520)</dt>
              <dd className="font-mono font-semibold tabular-nums text-emerald-700">
                {result.comprasConCreditoCount} · {formatMoney(result.c520)}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-600">Al gasto / IR sin crédito IVA (521)</dt>
              <dd className="font-mono font-semibold tabular-nums text-amber-700">
                {result.comprasAlGastoCount} · {formatMoney(result.c521)}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-600">NC / ND recibidas</dt>
              <dd className="font-mono font-semibold tabular-nums text-slate-900">
                {result.ncRecibidasCount} / {result.ndRecibidasCount}
              </dd>
            </div>
            <div className="flex justify-between border-t border-slate-100 pt-1.5">
              <dt className="text-slate-600">Retenciones de Renta (informativo)</dt>
              <dd className="font-mono font-semibold tabular-nums text-slate-900">
                {formatMoney(result.retencionesRentaInfo)}
              </dd>
            </div>
          </dl>
        </div>
      </div>

      {/* Form 104 Sections */}
      {renderSection(
        'Sección 400 — Ventas y otras operaciones',
        'Base imponible bruta, neta (descontando notas de crédito) e impuesto generado',
        section400
      )}

      {renderSection(
        'Sección 500 — Adquisiciones, pagos y crédito tributario',
        'Documentos recibidos en Cruce SRI (facturas de compra, liquidaciones, NC y ND)',
        section500
      )}

      {renderSection(
        'Sección 600 y 900 — Resumen impositivo y valores a pagar',
        'Edita los casilleros 605, 606, 903 y 904 si tienes saldos del período anterior o recargos; se guardan automáticamente por período',
        section600
      )}

      <p className="text-xs text-slate-500">
        Borrador referencial de apoyo basado en los registros guardados en Sistema Contable y
        Facturación Ecuaservises. Verifica cada casillero con tu contador antes de presentar la
        declaración oficial en SRI en línea.
      </p>
    </div>
  );
}
