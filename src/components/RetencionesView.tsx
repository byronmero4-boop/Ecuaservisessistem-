import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Download,
  FileCheck2,
  Plus,
  RefreshCw,
  Settings,
  Trash2,
} from 'lucide-react';
import type { ComprobanteRecibido, IssuerConfig } from '../types/sri';
import {
  downloadTextFile,
  formatDecimal,
  formatMoney,
  parseFlexibleNumber,
  round2,
  todayISO,
} from '../utils/sri';
import {
  SRI_RETENCION_CODES,
  buildRetencionXml,
  getImpuestoRetencionLabel,
  isAgenteRetencion,
} from '../utils/sriRetenciones';
import { createRetencionApi, listRetencionesApi } from '../utils/cloudApi';

type RetTab = 'emitir' | 'emitidas' | 'recibidas';

interface RetLineDraft {
  id: string;
  codigoImpuesto: '1' | '2' | '6';
  codigoRetencion: string;
  baseText: string;
  porcentajeText: string;
}

interface RetencionesViewProps {
  issuer: IssuerConfig;
  recibidos: ComprobanteRecibido[];
  onOpenSettings: () => void;
}

function makeLine(codigoImpuesto: '1' | '2' | '6' = '1'): RetLineDraft {
  const defaultItem =
    SRI_RETENCION_CODES.find((c) => c.impuesto === codigoImpuesto && c.codigo === '312') ||
    SRI_RETENCION_CODES.find((c) => c.impuesto === codigoImpuesto) ||
    SRI_RETENCION_CODES[0];
  return {
    id: `rl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    codigoImpuesto,
    codigoRetencion: defaultItem.codigo,
    baseText: '',
    porcentajeText: String(defaultItem.porcentajeSugerido),
  };
}

export function RetencionesView({ issuer, recibidos, onOpenSettings }: RetencionesViewProps) {
  const ruc = issuer.ruc.replace(/\D/g, '');
  const agente = isAgenteRetencion(issuer);

  const [tab, setTab] = useState<RetTab>(agente ? 'emitir' : 'recibidas');
  const [dbRows, setDbRows] = useState<Awaited<ReturnType<typeof listRetencionesApi>>>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [lastXml, setLastXml] = useState<{ filename: string; content: string; numero: string; clave: string } | null>(null);

  // Form fields
  const [estab, setEstab] = useState(issuer.establecimiento || '001');
  const [ptoEmi, setPtoEmi] = useState(issuer.puntoEmision || '001');
  const [fechaEmision, setFechaEmision] = useState(todayISO());
  const [identificacionSujeto, setIdentificacionSujeto] = useState('');
  const [razonSocialSujeto, setRazonSocialSujeto] = useState('');
  const [codDocSustento, setCodDocSustento] = useState('01');
  const [numDocSustento, setNumDocSustento] = useState('');
  const [fechaEmisionSustento, setFechaEmisionSustento] = useState(todayISO());
  const [baseDocText, setBaseDocText] = useState('');
  const [ivaDocText, setIvaDocText] = useState('');
  const [lines, setLines] = useState<RetLineDraft[]>([makeLine('1')]);
  const [submitting, setSubmitting] = useState(false);

  const comprasRecibidas = useMemo(
    () => recibidos.filter((r) => r.tipo === '01' || r.tipo === '02' || r.tipo === '03'),
    [recibidos]
  );

  const retencionesRecibidasTxt = useMemo(
    () => recibidos.filter((r) => r.tipo === '07'),
    [recibidos]
  );

  const loadDbRows = useCallback(async () => {
    if (ruc.length !== 13) return;
    setLoading(true);
    setError('');
    try {
      const items = await listRetencionesApi(ruc);
      setDbRows(items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron cargar las retenciones.');
    } finally {
      setLoading(false);
    }
  }, [ruc]);

  useEffect(() => {
    void loadDbRows();
  }, [loadDbRows]);

  const emitidasRows = useMemo(() => dbRows.filter((r) => r.direccion === 'EMITIDA'), [dbRows]);
  const recibidasDbRows = useMemo(() => dbRows.filter((r) => r.direccion === 'RECIBIDA'), [dbRows]);

  const totalEmitidas = useMemo(
    () => round2(emitidasRows.reduce((s, r) => s + r.valorRetenido, 0)),
    [emitidasRows]
  );

  const totalRecibidas = useMemo(() => {
    if (retencionesRecibidasTxt.length > 0) {
      return round2(
        retencionesRecibidasTxt.reduce(
          (s, r) => s + Number(r.valorRetencionRenta || 0) + Number(r.valorRetencionIva || 0),
          0
        )
      );
    }
    return round2(recibidasDbRows.reduce((s, r) => s + r.valorRetenido, 0));
  }, [retencionesRecibidasTxt, recibidasDbRows]);

  const handleSelectCompraSustento = (compraId: string) => {
    const compra = comprasRecibidas.find((c) => c.id === compraId);
    if (!compra) return;
    setIdentificacionSujeto(compra.rucEmisor);
    setRazonSocialSujeto(compra.razonSocialEmisor);
    setCodDocSustento(compra.tipo === '03' ? '03' : '01');
    setNumDocSustento(compra.numeroComprobante);
    setFechaEmisionSustento(compra.fechaEmision || todayISO());
    setBaseDocText(formatDecimal(compra.valorSinImpuestos, 2));
    setIvaDocText(formatDecimal(compra.iva, 2));
    setLines((prev) =>
      prev.map((l, idx) =>
        idx === 0
          ? {
              ...l,
              baseText: formatDecimal(
                l.codigoImpuesto === '2' ? compra.iva : compra.valorSinImpuestos,
                2
              ),
            }
          : l
      )
    );
  };

  const updateLine = (id: string, patch: Partial<RetLineDraft>) => {
    setLines((prev) =>
      prev.map((l) => {
        if (l.id !== id) return l;
        const next = { ...l, ...patch };
        if (patch.codigoImpuesto && patch.codigoImpuesto !== l.codigoImpuesto) {
          const first = SRI_RETENCION_CODES.find((c) => c.impuesto === patch.codigoImpuesto);
          if (first) {
            next.codigoRetencion = first.codigo;
            next.porcentajeText = String(first.porcentajeSugerido);
          }
          if (patch.codigoImpuesto === '2' && ivaDocText) next.baseText = ivaDocText;
          if (patch.codigoImpuesto === '1' && baseDocText) next.baseText = baseDocText;
        }
        if (patch.codigoRetencion && patch.codigoRetencion !== l.codigoRetencion) {
          const meta = SRI_RETENCION_CODES.find(
            (c) => c.impuesto === next.codigoImpuesto && c.codigo === patch.codigoRetencion
          );
          if (meta) {
            next.porcentajeText = String(meta.porcentajeSugerido);
          }
        }
        return next;
      })
    );
  };

  const computedLines = useMemo(
    () =>
      lines.map((l) => {
        const baseImponible = Math.max(parseFlexibleNumber(l.baseText), 0);
        const porcentajeRetener = Math.min(Math.max(parseFlexibleNumber(l.porcentajeText), 0), 100);
        const valorRetenido = round2((baseImponible * porcentajeRetener) / 100);
        return { ...l, baseImponible, porcentajeRetener, valorRetenido };
      }),
    [lines]
  );

  const totalDraftRetenido = useMemo(
    () => round2(computedLines.reduce((s, l) => s + l.valorRetenido, 0)),
    [computedLines]
  );

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setLastXml(null);

    const validDetails = computedLines.filter((l) => l.baseImponible > 0 && l.codigoRetencion.trim());
    if (validDetails.length === 0) {
      setError('Ingresa al menos una línea de retención con base imponible mayor a 0.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await createRetencionApi(ruc, {
        estab,
        ptoEmi,
        ambiente: issuer.ambiente,
        fechaEmision,
        identificacionSujeto: identificacionSujeto.trim(),
        razonSocialSujeto: razonSocialSujeto.trim().toUpperCase(),
        codDocSustento,
        numDocSustento: numDocSustento.trim(),
        fechaEmisionSustento,
        detalles: validDetails.map((d) => ({
          codigoImpuesto: d.codigoImpuesto,
          codigoRetencion: d.codigoRetencion.trim(),
          baseImponible: d.baseImponible,
          porcentajeRetener: d.porcentajeRetener,
        })),
      });

      const created = res.retencion as {
        numeroCompleto: string;
        claveAcceso: string;
        totalRetenido: number;
      };
      const secPart = created.numeroCompleto.split('-')[2] || '000000001';
      const xml = buildRetencionXml({
        issuer,
        estab,
        ptoEmi,
        secuencial: secPart,
        claveAcceso: created.claveAcceso,
        fechaEmisionISO: fechaEmision,
        identificacionSujeto: identificacionSujeto.trim(),
        razonSocialSujeto: razonSocialSujeto.trim().toUpperCase(),
        codDocSustento,
        numDocSustento: numDocSustento.trim(),
        fechaEmisionSustentoISO: fechaEmisionSustento,
        baseImponibleDoc: Math.max(parseFlexibleNumber(baseDocText), validDetails[0].baseImponible),
        ivaDoc: Math.max(parseFlexibleNumber(ivaDocText), 0),
        detalles: validDetails.map((d) => ({
          codigoImpuesto: d.codigoImpuesto,
          codigoRetencion: d.codigoRetencion.trim(),
          baseImponible: d.baseImponible,
          porcentajeRetener: d.porcentajeRetener,
          valorRetenido: d.valorRetenido,
        })),
      });

      setLastXml({
        filename: `Retencion_${created.numeroCompleto}.xml`,
        content: xml,
        numero: created.numeroCompleto,
        clave: created.claveAcceso,
      });
      setNotice(
        `Retención ${created.numeroCompleto} emitida (${formatMoney(created.totalRetenido)}) y encolada para el SRI.`
      );
      setLines([makeLine('1')]);
      setIdentificacionSujeto('');
      setRazonSocialSujeto('');
      setNumDocSustento('');
      setBaseDocText('');
      setIvaDocText('');
      await loadDbRows();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo emitir la retención.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleExportCsv = (mode: 'EMITIDA' | 'RECIBIDA') => {
    const source = mode === 'EMITIDA' ? emitidasRows : recibidasDbRows;
    const header = 'DIRECCION,IMPUESTO,CODIGO,BASE_IMPONIBLE,PORCENTAJE,VALOR_RETENIDO,DOC_SUSTENTO,PERIODO,CLAVE_ACCESO';
    const body = source.map((r) =>
      [
        r.direccion,
        getImpuestoRetencionLabel(r.codigoImpuesto),
        r.codigoRetencion,
        formatDecimal(r.baseImponible, 2),
        formatDecimal(r.porcentajeRetener, 2),
        formatDecimal(r.valorRetenido, 2),
        r.numDocSustento || '',
        r.periodoFiscal || '',
        r.claveAcceso || '',
      ].join(',')
    );
    downloadTextFile(
      `Retenciones_${mode.toLowerCase()}_${issuer.ruc}.csv`,
      '\uFEFF' + [header, ...body].join('\r\n'),
      'text/csv;charset=utf-8'
    );
  };

  return (
    <div className="space-y-5">
      {/* Agent status header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-4">
        <div>
          <h1 className="flex items-center gap-2 text-base font-semibold text-slate-900">
            <FileCheck2 className="h-4.5 w-4.5 text-fiscal-700" />
            Comprobantes de Retención (07)
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            {agente
              ? `Empresa habilitada como Agente de Retención${
                  issuer.agenteRetencion?.trim()
                    ? ` (Resolución No. ${issuer.agenteRetencion.trim()})`
                    : ''
                }.`
              : 'Tu RUC no tiene registrado número de resolución de Agente de Retención. Igual puedes revisar retenciones recibidas o emitir si tu obligación aplica.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!agente && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100"
            >
              <Settings className="h-3.5 w-3.5" />
              Configurar resolución
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadDbRows()}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Actualizar
          </button>
        </div>
      </div>

      {/* KPI Summary */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Retenciones emitidas (líneas)</div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className="font-mono text-xl font-semibold tabular-nums text-slate-900">
              {formatMoney(totalEmitidas)}
            </span>
            <span className="text-xs text-slate-500 tabular-nums">{emitidasRows.length} reg.</span>
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Retenciones recibidas (clientes)</div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className="font-mono text-xl font-semibold tabular-nums text-slate-900">
              {formatMoney(totalRecibidas)}
            </span>
            <span className="text-xs text-slate-500 tabular-nums">
              {retencionesRecibidasTxt.length || recibidasDbRows.length} reg.
            </span>
          </div>
        </div>
      </div>

      {/* Main Card */}
      <section className="rounded-lg border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap gap-1 border-b border-slate-200">
          {(
            [
              { id: 'emitir', label: 'Emitir retención (07)' },
              { id: 'emitidas', label: `Emitidas (${emitidasRows.length})` },
              {
                id: 'recibidas',
                label: `Recibidas (${retencionesRecibidasTxt.length || recibidasDbRows.length})`,
              },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`-mb-px border-b-2 px-3 py-2 text-xs font-medium transition-colors ${
                tab === t.id
                  ? 'border-fiscal-700 text-fiscal-700'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {error && (
          <div className="mt-3 flex items-center gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            {error}
          </div>
        )}
        {notice && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
            <span>{notice}</span>
            {lastXml && (
              <button
                type="button"
                onClick={() => downloadTextFile(lastXml.filename, lastXml.content)}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-800"
              >
                <Download className="h-3 w-3" />
                Descargar XML v2.0.0
              </button>
            )}
          </div>
        )}

        {/* TAB: EMITIR */}
        {tab === 'emitir' && (
          <form onSubmit={handleSubmit} className="mt-4 space-y-4">
            {!agente && (
              <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                Aviso: Solo debes emitir retenciones electrónicas si el SRI te designó como Agente
                de Retención, Contribuyente Especial o aplica una operación sujeta a retención.
              </div>
            )}

            {comprasRecibidas.length > 0 && (
              <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Autocompletar desde una compra recibida (opcional)
                </label>
                <select
                  defaultValue=""
                  onChange={(e) => handleSelectCompraSustento(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="">— Selecciona factura o liquidación de compra —</option>
                  {comprasRecibidas.slice(0, 100).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.numeroComprobante} · {c.razonSocialEmisor} · {formatMoney(c.importeTotal)}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Establecimiento
                </label>
                <input
                  required
                  maxLength={3}
                  value={estab}
                  onChange={(e) => setEstab(e.target.value.replace(/\D/g, '').slice(0, 3))}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Punto emisión
                </label>
                <input
                  required
                  maxLength={3}
                  value={ptoEmi}
                  onChange={(e) => setPtoEmi(e.target.value.replace(/\D/g, '').slice(0, 3))}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Fecha emisión
                </label>
                <input
                  required
                  type="date"
                  value={fechaEmision}
                  onChange={(e) => setFechaEmision(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Tipo sustento
                </label>
                <select
                  value={codDocSustento}
                  onChange={(e) => setCodDocSustento(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="01">01 · Factura</option>
                  <option value="02">02 · Nota de venta (RIMPE)</option>
                  <option value="03">03 · Liquidación de compra</option>
                  <option value="05">05 · Nota de débito</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  RUC / Cédula proveedor *
                </label>
                <input
                  required
                  value={identificacionSujeto}
                  onChange={(e) => setIdentificacionSujeto(e.target.value)}
                  placeholder="1790012345001"
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                />
              </div>
              <div className="lg:col-span-2">
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Razón social sujeto retenido *
                </label>
                <input
                  required
                  value={razonSocialSujeto}
                  onChange={(e) => setRazonSocialSujeto(e.target.value)}
                  placeholder="PROVEEDOR S.A."
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs uppercase"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  No. documento sustento *
                </label>
                <input
                  required
                  value={numDocSustento}
                  onChange={(e) => setNumDocSustento(e.target.value)}
                  placeholder="001-001-000000123"
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Fecha emisión sustento
                </label>
                <input
                  type="date"
                  value={fechaEmisionSustento}
                  onChange={(e) => setFechaEmisionSustento(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Base doc. sustento (acepta , o .)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={baseDocText}
                  onChange={(e) => setBaseDocText(e.target.value)}
                  placeholder="1,000.00 o 1.000,00"
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs tabular-nums"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  IVA doc. sustento (acepta , o .)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={ivaDocText}
                  onChange={(e) => setIvaDocText(e.target.value)}
                  placeholder="150.00 o 150,00"
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs tabular-nums"
                />
              </div>
            </div>

            {/* Retention lines */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-800">
                  Detalle de retenciones (Renta / IVA / ISD)
                </h3>
                <button
                  type="button"
                  onClick={() => setLines((prev) => [...prev, makeLine('2')])}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Plus className="h-3 w-3" />
                  Añadir línea
                </button>
              </div>

              <div className="overflow-x-auto rounded-md border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-2.5 py-2 font-medium">Impuesto</th>
                      <th className="px-2.5 py-2 font-medium">Código SRI</th>
                      <th className="px-2.5 py-2 font-medium">Base imponible</th>
                      <th className="px-2.5 py-2 font-medium">% Ret.</th>
                      <th className="px-2.5 py-2 text-right font-medium">Valor retenido</th>
                      <th className="px-2.5 py-2" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {computedLines.map((line) => {
                      const options = SRI_RETENCION_CODES.filter(
                        (c) => c.impuesto === line.codigoImpuesto
                      );
                      return (
                        <tr key={line.id}>
                          <td className="px-2.5 py-2">
                            <select
                              value={line.codigoImpuesto}
                              onChange={(e) =>
                                updateLine(line.id, {
                                  codigoImpuesto: e.target.value as '1' | '2' | '6',
                                })
                              }
                              className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs"
                            >
                              <option value="1">1 · Renta</option>
                              <option value="2">2 · IVA</option>
                              <option value="6">6 · ISD</option>
                            </select>
                          </td>
                          <td className="px-2.5 py-2">
                            <select
                              value={line.codigoRetencion}
                              onChange={(e) =>
                                updateLine(line.id, { codigoRetencion: e.target.value })
                              }
                              className="w-full min-w-[200px] rounded-md border border-slate-300 bg-white px-2 py-1 text-xs"
                            >
                              {options.map((o) => (
                                <option key={`${o.impuesto}-${o.codigo}`} value={o.codigo}>
                                  {o.codigo} · {o.label}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-2.5 py-2">
                            <input
                              type="text"
                              inputMode="decimal"
                              value={line.baseText}
                              onChange={(e) => updateLine(line.id, { baseText: e.target.value })}
                              placeholder="0.00"
                              className="w-28 rounded-md border border-slate-300 px-2 py-1 font-mono text-xs tabular-nums"
                            />
                          </td>
                          <td className="px-2.5 py-2">
                            <input
                              type="text"
                              inputMode="decimal"
                              value={line.porcentajeText}
                              onChange={(e) =>
                                updateLine(line.id, { porcentajeText: e.target.value })
                              }
                              className="w-20 rounded-md border border-slate-300 px-2 py-1 font-mono text-xs tabular-nums"
                            />
                          </td>
                          <td className="px-2.5 py-2 text-right font-mono font-semibold tabular-nums text-slate-900">
                            {formatMoney(line.valorRetenido)}
                          </td>
                          <td className="px-2 py-2 text-right">
                            {lines.length > 1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setLines((prev) => prev.filter((item) => item.id !== line.id))
                                }
                                className="text-red-600 hover:text-red-700"
                                title="Quitar línea"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
              <div className="text-xs text-slate-600">
                Total a retener:{' '}
                <span className="font-mono text-base font-semibold tabular-nums text-slate-900">
                  {formatMoney(totalDraftRetenido)}
                </span>
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-fiscal-800 disabled:opacity-60"
              >
                <FileCheck2 className="h-3.5 w-3.5" />
                {submitting ? 'Emitiendo...' : 'Emitir retención (07)'}
              </button>
            </div>
          </form>
        )}

        {/* TAB: EMITIDAS */}
        {tab === 'emitidas' && (
          <div className="mt-4 space-y-3">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => handleExportCsv('EMITIDA')}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5" />
                Exportar CSV
              </button>
            </div>
            <div className="overflow-x-auto rounded-md border border-slate-200">
              <table className="w-full text-left text-xs tabular-nums">
                <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-3 py-2 font-medium">Impuesto</th>
                    <th className="px-3 py-2 font-medium">Código</th>
                    <th className="px-3 py-2 font-medium">Doc. sustento</th>
                    <th className="px-3 py-2 font-medium">Periodo</th>
                    <th className="px-3 py-2 text-right font-medium">Base</th>
                    <th className="px-3 py-2 text-right font-medium">%</th>
                    <th className="px-3 py-2 text-right font-medium">Retenido</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {emitidasRows.map((r) => (
                    <tr key={r.id}>
                      <td className="px-3 py-2 font-medium text-slate-800">
                        {getImpuestoRetencionLabel(r.codigoImpuesto)}
                      </td>
                      <td className="px-3 py-2 font-mono text-slate-600">{r.codigoRetencion}</td>
                      <td className="px-3 py-2 font-mono text-slate-600">
                        {r.numDocSustento || '—'}
                      </td>
                      <td className="px-3 py-2 font-mono text-slate-600">
                        {r.periodoFiscal || '—'}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-slate-700">
                        {formatMoney(r.baseImponible)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-slate-600">
                        {r.porcentajeRetener}%
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-semibold text-slate-900">
                        {formatMoney(r.valorRetenido)}
                      </td>
                    </tr>
                  ))}
                  {emitidasRows.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-3 py-6 text-center text-slate-400">
                        Aún no has emitido comprobantes de retención.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB: RECIBIDAS */}
        {tab === 'recibidas' && (
          <div className="mt-4 space-y-3">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => handleExportCsv('RECIBIDA')}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5" />
                Exportar CSV
              </button>
            </div>
            <div className="overflow-x-auto rounded-md border border-slate-200">
              <table className="w-full text-left text-xs tabular-nums">
                <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-3 py-2 font-medium">Fecha</th>
                    <th className="px-3 py-2 font-medium">Emisor / RUC</th>
                    <th className="px-3 py-2 font-medium">Comprobante</th>
                    <th className="px-3 py-2 text-right font-medium">Ret. Renta</th>
                    <th className="px-3 py-2 text-right font-medium">Ret. IVA</th>
                    <th className="px-3 py-2 text-right font-medium">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {retencionesRecibidasTxt.map((r) => (
                    <tr key={r.id}>
                      <td className="px-3 py-2 font-mono text-slate-600">{r.fechaEmision}</td>
                      <td className="px-3 py-2">
                        <div className="font-medium text-slate-800">{r.razonSocialEmisor}</div>
                        <div className="font-mono text-[11px] text-slate-500">{r.rucEmisor}</div>
                      </td>
                      <td className="px-3 py-2 font-mono text-slate-600">{r.numeroComprobante}</td>
                      <td className="px-3 py-2 text-right font-mono text-slate-700">
                        {formatMoney(r.valorRetencionRenta || 0)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-slate-700">
                        {formatMoney(r.valorRetencionIva || 0)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-semibold text-slate-900">
                        {formatMoney(
                          Number(r.valorRetencionRenta || 0) + Number(r.valorRetencionIva || 0)
                        )}
                      </td>
                    </tr>
                  ))}
                  {retencionesRecibidasTxt.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-3 py-6 text-center text-slate-400">
                        Aún no hay retenciones recibidas importadas. Súbelas desde Cruce SRI (TXT o
                        XML).
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
