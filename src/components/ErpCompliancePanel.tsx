import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Lock,
  RefreshCw,
  ShieldCheck,
  Unlock,
} from 'lucide-react';
import { formatMoney, todayISO } from '../utils/sri';
import {
  erpCloseConciliacion,
  erpCreateCuentaBancaria,
  erpGetCuentasBancarias,
  erpGetPeriodos,
  erpGetPlanCuota,
  erpImportExtracto,
  erpPreviewOrCommitXmlAsientos,
  erpRunAutoConciliacion,
  erpSetPeriodoEstado,
  erpValidateFiscal,
} from '../utils/erpApi';

type SubTab = 'periodos' | 'xml' | 'fiscal' | 'bancos';

export function ErpCompliancePanel() {
  const [sub, setSub] = useState<SubTab>('periodos');
  const [periodo, setPeriodo] = useState(todayISO().slice(0, 7));
  const [motivo, setMotivo] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const [periodos, setPeriodos] = useState<Array<Record<string, unknown>>>([]);
  const [cuota, setCuota] = useState<{ planId: string; maxRucs: number; limiteMes: number; usadosMes: number; restantesMes: number } | null>(null);
  const [xmlResult, setXmlResult] = useState<Record<string, unknown> | null>(null);
  const [fiscalReport, setFiscalReport] = useState<Record<string, unknown> | null>(null);

  // Bancos BD
  const [cuentas, setCuentas] = useState<Array<Record<string, unknown>>>([]);
  const [bancoNombre, setBancoNombre] = useState('');
  const [bancoNumero, setBancoNumero] = useState('');
  const [selectedCtaId, setSelectedCtaId] = useState<number>(0);
  const [ofxText, setOfxText] = useState('');
  const [saldoBanco, setSaldoBanco] = useState('0');
  const [concResult, setConcResult] = useState<Record<string, unknown> | null>(null);

  const flash = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(''), 5500);
  };

  const loadHeaderData = useCallback(async () => {
    try {
      const [pRes, qRes, bRes] = await Promise.all([
        erpGetPeriodos(),
        erpGetPlanCuota().catch(() => null),
        erpGetCuentasBancarias(),
      ]);
      setPeriodos(pRes.items);
      if (qRes) setCuota(qRes);
      setCuentas(bRes.items);
      if (bRes.items.length > 0 && !selectedCtaId) {
        setSelectedCtaId(Number(bRes.items[0].id));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error cargando datos ERP.');
    }
  }, [selectedCtaId]);

  useEffect(() => {
    void loadHeaderData();
  }, [loadHeaderData]);

  const handlePeriodoEstado = async (estado: 'ABIERTO' | 'CERRADO' | 'CONCILIADO') => {
    setError('');
    try {
      await erpSetPeriodoEstado({ periodoClave: periodo, estado, motivo: motivo.trim() || undefined });
      flash(`Período ${periodo} actualizado a ${estado} con registro de auditoría.`);
      setMotivo('');
      await loadHeaderData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cambiar el estado del período.');
    }
  };

  const handleXmlBatch = async (commit: boolean) => {
    setError('');
    try {
      const res = await erpPreviewOrCommitXmlAsientos({
        periodoClave: periodo,
        commit,
        nombreArchivo: `LOTE_XML_${periodo}`,
      });
      setXmlResult(res as unknown as Record<string, unknown>);
      flash(
        commit
          ? `Motor XML contabilizado: ${res.summary.procesados} nuevos, ${res.summary.duplicados} duplicados omitidos.`
          : `Vista previa generada: ${res.summary.cuadrados} cuadrados, ${res.summary.descuadrados} descuadrados.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error procesando motor XML -> asientos.');
    }
  };

  const handleValidateFiscal = async () => {
    setError('');
    try {
      const rep = await erpValidateFiscal(periodo);
      setFiscalReport(rep);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error validando ATS/F103/F104.');
    }
  };

  const handleCreateBanco = async () => {
    if (!bancoNombre.trim() || !bancoNumero.trim()) return;
    setError('');
    try {
      await erpCreateCuentaBancaria({
        banco: bancoNombre.trim(),
        numeroCuenta: bancoNumero.trim(),
        tipoCuenta: 'CORRIENTE',
        cuentaContableCodigo: '1.01.01.03',
      });
      setBancoNombre('');
      setBancoNumero('');
      flash('Cuenta bancaria vinculada al plan de cuentas.');
      await loadHeaderData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo crear la cuenta bancaria.');
    }
  };

  const handleImportOfx = async () => {
    if (!selectedCtaId || !ofxText.trim()) return;
    setError('');
    try {
      const res = await erpImportExtracto(selectedCtaId, {
        periodoClave: periodo,
        formato: 'OFX',
        nombreArchivo: `extracto_${periodo}.ofx`,
        ofxText,
      });
      flash(
        res.duplicatedExtracto
          ? 'Extracto idéntico ya importado previamente (0 duplicados).'
          : `Extracto importado: ${res.insertados} movimientos nuevos, ${res.duplicados} duplicados omitidos.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo importar el extracto.');
    }
  };

  const handleAutoConciliar = async () => {
    if (!selectedCtaId) return;
    setError('');
    try {
      const res = await erpRunAutoConciliacion({
        cuentaBancariaId: selectedCtaId,
        periodoClave: periodo,
        saldoBancoReportado: Number(saldoBanco) || 0,
      });
      setConcResult(res);
      flash('Conciliación bancaria automática ejecutada.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error ejecutando conciliación automática.');
    }
  };

  const handleCloseConc = async (concId: number) => {
    setError('');
    try {
      await erpCloseConciliacion(concId);
      flash('Conciliación cerrada y bloqueada en base de datos.');
      setConcResult(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cerrar la conciliación.');
    }
  };

  const xmlSummary = xmlResult?.summary as
    | { total: number; cuadrados: number; descuadrados: number; procesados: number; duplicados: number; errores: number }
    | undefined;
  const fIssues = (fiscalReport?.issues as Array<{ severidad: string; modulo: string; documento: string; mensaje: string }> | undefined) || [];
  const f104 = fiscalReport?.f104Resumen as Record<string, number> | undefined;
  const concObj = concResult?.conciliacion as Record<string, unknown> | undefined;

  return (
    <div className="space-y-4">
      {notice && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-medium text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-xs font-medium text-red-700">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3 text-xs">
        <div className="inline-flex flex-wrap gap-1 rounded-md bg-slate-100 p-1">
          {[
            { id: 'periodos', label: 'Períodos y cierres' },
            { id: 'xml', label: 'Motor XML -> Asientos' },
            { id: 'fiscal', label: 'Validador ATS / F103 / F104' },
            { id: 'bancos', label: 'Bancos BD (OFX / Bloqueo)' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSub(t.id as SubTab)}
              className={`rounded px-3 py-1.5 font-medium ${
                sub === t.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {cuota && (
            <span className="font-mono text-[11px] text-slate-500">
              Plan {cuota.planId} · Tickets mes: {cuota.usadosMes}/{cuota.limiteMes}
            </span>
          )}
          <div className="flex items-center gap-1.5">
            <span className="text-slate-500">Período:</span>
            <input
              type="month"
              value={periodo}
              onChange={(e) => setPeriodo(e.target.value)}
              className="rounded border border-slate-300 px-2 py-1 font-mono text-xs"
            />
          </div>
        </div>
      </div>

      {sub === 'periodos' && (
        <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-4 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              placeholder="Motivo de cierre o reapertura (auditoría)"
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              className="min-w-[240px] flex-1 rounded-md border border-slate-300 px-3 py-1.5"
            />
            <button
              type="button"
              onClick={() => handlePeriodoEstado('CERRADO')}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-800"
            >
              <Lock className="h-3.5 w-3.5" />
              Cerrar {periodo}
            </button>
            <button
              type="button"
              onClick={() => handlePeriodoEstado('ABIERTO')}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
            >
              <Unlock className="h-3.5 w-3.5" />
              Reabrir
            </button>
          </div>
          <div className="divide-y divide-slate-100">
            {periodos.length === 0 ? (
              <p className="py-4 text-slate-400">Sin períodos registrados todavía (se crean automáticamente al contabilizar o cerrar).</p>
            ) : (
              periodos.map((p) => (
                <div key={String(p.id)} className="flex items-center justify-between py-2">
                  <div>
                    <span className="font-mono font-semibold text-slate-900">{String(p.periodoClave)}</span>
                    <span className="ml-2 text-slate-500">{String(p.motivoCierre || '')}</span>
                  </div>
                  <span
                    className={`font-mono text-[11px] font-semibold ${
                      p.estado === 'ABIERTO' ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {String(p.estado)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {sub === 'xml' && (
        <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-4 text-xs">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => handleXmlBatch(false)}
              className="inline-flex items-center gap-1.5 rounded-md border border-fiscal-300 bg-fiscal-50 px-3.5 py-2 font-medium text-fiscal-700 hover:bg-fiscal-100"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Vista previa descuadres ({periodo})
            </button>
            <button
              type="button"
              onClick={() => handleXmlBatch(true)}
              className="rounded-md bg-fiscal-700 px-3.5 py-2 font-medium text-white hover:bg-fiscal-800"
            >
              Contabilizar lote idempotente
            </button>
          </div>
          {xmlSummary && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              {[
                { label: 'Total candidatos', val: xmlSummary.total },
                { label: 'Cuadrados', val: xmlSummary.cuadrados },
                { label: 'Descuadrados', val: xmlSummary.descuadrados },
                { label: 'Contabilizados', val: xmlSummary.procesados },
                { label: 'Duplicados omitidos', val: xmlSummary.duplicados },
              ].map((s) => (
                <div key={s.label} className="rounded border border-slate-200 p-2.5">
                  <div className="text-[10px] text-slate-500">{s.label}</div>
                  <div className="font-mono text-base font-semibold text-slate-900">{s.val}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {sub === 'fiscal' && (
        <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-4 text-xs">
          <div className="flex items-center justify-between">
            <p className="text-slate-600">Valida RUC/cédula, sustento 01-10, doc. modificado en NC/ND, F103 y conciliación XML SRI.</p>
            <button
              type="button"
              onClick={handleValidateFiscal}
              className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-3.5 py-2 font-medium text-white hover:bg-fiscal-800"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              Validar {periodo}
            </button>
          </div>
          {fiscalReport && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-4 rounded border border-slate-200 bg-slate-50 p-3 font-mono">
                <span className={fiscalReport.aptoParaExportarAts ? 'text-emerald-700 font-semibold' : 'text-red-700 font-semibold'}>
                  ATS: {fiscalReport.aptoParaExportarAts ? 'APTO' : 'CON ERRORES'}
                </span>
                <span>Errores: {String(fiscalReport.errores || 0)}</span>
                <span>Advertencias: {String(fiscalReport.advertencias || 0)}</span>
                {f104 && <span>IVA est. F104: {formatMoney(f104.ivaAPagarEstimado || 0)}</span>}
              </div>
              {fIssues.length > 0 && (
                <div className="max-h-60 divide-y divide-slate-100 overflow-y-auto rounded border border-slate-200">
                  {fIssues.map((it, idx) => (
                    <div key={idx} className="flex items-start justify-between gap-3 px-3 py-2">
                      <div>
                        <span className="font-mono font-semibold text-slate-800">[{it.modulo}] {it.documento}</span>
                        <div className="text-slate-600">{it.mensaje}</div>
                      </div>
                      <span className={it.severidad === 'ERROR' ? 'font-semibold text-red-700' : 'text-amber-700'}>
                        {it.severidad}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {sub === 'bancos' && (
        <div className="space-y-4 rounded-lg border border-slate-200 bg-white p-4 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <input placeholder="Banco (ej. PICHINCHA)" value={bancoNombre} onChange={(e) => setBancoNombre(e.target.value)} className="rounded border border-slate-300 px-2.5 py-1.5" />
            <input placeholder="Nº Cuenta" value={bancoNumero} onChange={(e) => setBancoNumero(e.target.value)} className="rounded border border-slate-300 px-2.5 py-1.5 font-mono" />
            <button type="button" onClick={handleCreateBanco} className="rounded bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-800">
              Vincular cuenta (1.01.01.03)
            </button>
          </div>
          {cuentas.length > 0 && (
            <div className="space-y-3 border-t border-slate-100 pt-3">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={selectedCtaId}
                  onChange={(e) => setSelectedCtaId(Number(e.target.value))}
                  className="rounded border border-slate-300 bg-white px-2.5 py-1.5"
                >
                  {cuentas.map((c) => (
                    <option key={String(c.id)} value={String(c.id)}>
                      {String(c.banco)} · {String(c.numeroCuenta)} ({String(c.cuentaContableCodigo)})
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  step="0.01"
                  value={saldoBanco}
                  onChange={(e) => setSaldoBanco(e.target.value)}
                  placeholder="Saldo banco"
                  className="w-32 rounded border border-slate-300 px-2.5 py-1.5 font-mono text-right"
                />
                <button type="button" onClick={handleAutoConciliar} className="rounded bg-fiscal-700 px-3 py-1.5 font-medium text-white hover:bg-fiscal-800">
                  Conciliar {periodo}
                </button>
              </div>
              <textarea
                rows={3}
                value={ofxText}
                onChange={(e) => setOfxText(e.target.value)}
                placeholder="Pega contenido OFX (<STMTTRN>...) para importación bancaria idempotente..."
                className="w-full rounded border border-slate-300 p-2 font-mono text-[11px]"
              />
              <button type="button" onClick={handleImportOfx} className="rounded border border-fiscal-300 bg-fiscal-50 px-3 py-1.5 font-medium text-fiscal-700 hover:bg-fiscal-100">
                Importar extracto OFX (SHA-256 idempotente)
              </button>
              {concObj && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-slate-200 bg-slate-50 p-3">
                  <div className="font-mono">
                    Matched: {String(concResult?.matchedCount || 0)} · Diferencia: {formatMoney(Number(concObj.diferencia || 0))} · Estado: {String(concObj.estado)}
                  </div>
                  {concObj.estado !== 'CONCILIADA' && (
                    <button
                      type="button"
                      onClick={() => handleCloseConc(Number(concObj.id))}
                      className="inline-flex items-center gap-1 rounded bg-red-700 px-3 py-1.5 font-medium text-white hover:bg-red-800"
                    >
                      <Lock className="h-3 w-3" />
                      Cerrar y bloquear período
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
