import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  CreditCard,
  Plus,
  RefreshCw,
  Wallet,
  X,
} from 'lucide-react';
import { formatMoney, todayISO } from '../utils/sri';
import {
  CarteraDocItem,
  erpApplyPago,
  erpCreateCarteraDoc,
  erpGetCarteraAging,
  erpSyncCartera,
} from '../utils/erpApi';

interface CarteraViewProps {
  razonSocial: string;
}

const TIPO_PAGO_OPTIONS = [
  { value: 'TRANSFERENCIA', label: 'Transferencia bancaria' },
  { value: 'EFECTIVO', label: 'Efectivo / Caja' },
  { value: 'CHEQUE', label: 'Cheque' },
  { value: 'TARJETA', label: 'Tarjeta' },
  { value: 'RETENCION_CRUCE', label: 'Cruce con Retención (07)' },
  { value: 'NC_CRUCE', label: 'Cruce con Nota de Crédito (04)' },
  { value: 'COMPENSACION', label: 'Compensación' },
];

export function CarteraView({ razonSocial }: CarteraViewProps) {
  const [tipo, setTipo] = useState<'CXC' | 'CXP'>('CXC');
  const [corte, setCorte] = useState(todayISO());
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [buckets, setBuckets] = useState({
    vigente: 0,
    dias1a30: 0,
    dias31a60: 0,
    dias61a90: 0,
    masDe90: 0,
    totalPendiente: 0,
  });
  const [docs, setDocs] = useState<CarteraDocItem[]>([]);

  // Modal pago / cruce
  const [pagoDoc, setPagoDoc] = useState<CarteraDocItem | null>(null);
  const [pagoFecha, setPagoFecha] = useState(todayISO());
  const [pagoTipo, setPagoTipo] = useState('TRANSFERENCIA');
  const [pagoMonto, setPagoMonto] = useState('');
  const [pagoRef, setPagoRef] = useState('');
  const [permitirSobrepago, setPermitirSobrepago] = useState(false);
  const [sobrepagoMotivo, setSobrepagoMotivo] = useState('');
  const [pagoSubmitting, setPagoSubmitting] = useState(false);
  const [pagoError, setPagoError] = useState('');

  // Modal documento manual
  const [newOpen, setNewOpen] = useState(false);
  const [newNum, setNewNum] = useState('');
  const [newId, setNewId] = useState('');
  const [newNombre, setNewNombre] = useState('');
  const [newEmision, setNewEmision] = useState(todayISO());
  const [newVencimiento, setNewVencimiento] = useState(todayISO());
  const [newMonto, setNewMonto] = useState('');
  const [newError, setNewError] = useState('');

  const flash = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(''), 5500);
  };

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await erpGetCarteraAging(tipo, corte);
      setBuckets(res.buckets);
      setDocs(res.detalle);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cargar cartera.');
    } finally {
      setLoading(false);
    }
  }, [tipo, corte]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSync = async () => {
    setSyncing(true);
    setError('');
    try {
      const s = await erpSyncCartera();
      flash(
        `Cartera sincronizada: ${s.createdCxc} CxC desde facturas y ${s.createdCxp} CxP desde compras recibidas.`
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo sincronizar cartera.');
    } finally {
      setSyncing(false);
    }
  };

  const openPago = (doc: CarteraDocItem) => {
    setPagoDoc(doc);
    setPagoFecha(todayISO());
    setPagoTipo('TRANSFERENCIA');
    setPagoMonto(doc.saldoPendiente.toFixed(2));
    setPagoRef('');
    setPermitirSobrepago(false);
    setSobrepagoMotivo('');
    setPagoError('');
  };

  const handleSubmitPago = async () => {
    if (!pagoDoc) return;
    setPagoError('');
    const monto = Number(pagoMonto.replace(',', '.'));
    if (!Number.isFinite(monto) || monto <= 0) {
      setPagoError('Ingresa un monto válido mayor a cero.');
      return;
    }
    setPagoSubmitting(true);
    try {
      const res = await erpApplyPago(pagoDoc.id, {
        fechaPago: pagoFecha,
        tipoPago: pagoTipo,
        montoAplicado: monto,
        referencia: pagoRef.trim(),
        permitirSobrepago,
        sobrepagoMotivo: sobrepagoMotivo.trim() || undefined,
      });
      setPagoDoc(null);
      flash(
        res.duplicated
          ? 'El pago ya estaba registrado previamente (idempotencia aplicada).'
          : `Aplicación registrada en ${pagoDoc.numeroDocumento} por ${formatMoney(monto)}.`
      );
      await loadData();
    } catch (err) {
      setPagoError(err instanceof Error ? err.message : 'No se pudo registrar el pago.');
    } finally {
      setPagoSubmitting(false);
    }
  };

  const handleCreateDoc = async () => {
    setNewError('');
    const monto = Number(newMonto.replace(',', '.'));
    if (!newNum.trim() || !newId.trim() || !newNombre.trim() || !Number.isFinite(monto) || monto <= 0) {
      setNewError('Completa número de documento, identificación, tercero y monto válido.');
      return;
    }
    try {
      const res = await erpCreateCarteraDoc({
        tipoCartera: tipo,
        numeroDocumento: newNum.trim(),
        terceroIdentificacion: newId.trim(),
        terceroNombre: newNombre.trim(),
        fechaEmision: newEmision,
        fechaVencimiento: newVencimiento,
        montoOriginal: monto,
        origenTipo: 'SALDO_INICIAL',
      });
      setNewOpen(false);
      setNewNum('');
      setNewId('');
      setNewNombre('');
      setNewMonto('');
      flash(
        res.duplicated
          ? 'Documento ya existente en cartera.'
          : `Documento ${res.documento.numeroDocumento} creado correctamente.`
      );
      await loadData();
    } catch (err) {
      setNewError(err instanceof Error ? err.message : 'Error al crear el documento.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Cartera — Cuentas por {tipo === 'CXC' ? 'Cobrar (CxC)' : 'Pagar (CxP)'}
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Antigüedad de saldos, abonos parciales, cruces con retenciones y notas de crédito · {razonSocial}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSync}
            disabled={syncing}
            className="inline-flex items-center gap-1.5 rounded-md border border-fiscal-300 bg-fiscal-50 px-3.5 py-2 text-xs font-medium text-fiscal-700 hover:bg-fiscal-100 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            Sincronizar facturas/compras
          </button>
          <button
            type="button"
            onClick={() => setNewOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-fiscal-800"
          >
            <Plus className="h-3.5 w-3.5" />
            Saldo inicial / manual
          </button>
        </div>
      </div>

      {notice && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Selector CxC / CxP + fecha corte */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3">
        <div className="inline-flex rounded-md bg-slate-100 p-1 text-xs">
          <button
            type="button"
            onClick={() => setTipo('CXC')}
            className={`rounded px-4 py-1.5 font-medium transition-colors ${
              tipo === 'CXC' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            CxC Clientes
          </button>
          <button
            type="button"
            onClick={() => setTipo('CXP')}
            className={`rounded px-4 py-1.5 font-medium transition-colors ${
              tipo === 'CXP' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            CxP Proveedores
          </button>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="text-slate-500">Corte de antigüedad:</span>
          <input
            type="date"
            value={corte}
            onChange={(e) => setCorte(e.target.value)}
            className="rounded-md border border-slate-300 px-2.5 py-1 font-mono text-xs"
          />
        </div>
      </div>

      {/* Aging cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: 'Total pendiente', value: buckets.totalPendiente, tone: 'text-slate-900' },
          { label: 'Vigente', value: buckets.vigente, tone: 'text-emerald-700' },
          { label: '1 - 30 días', value: buckets.dias1a30, tone: 'text-amber-700' },
          { label: '31 - 60 días', value: buckets.dias31a60, tone: 'text-orange-700' },
          { label: '61 - 90 días', value: buckets.dias61a90, tone: 'text-red-600' },
          { label: '90+ días', value: buckets.masDe90, tone: 'text-red-800' },
        ].map((card) => (
          <div key={card.label} className="rounded-lg border border-slate-200 bg-white p-3.5">
            <div className="text-[11px] font-medium text-slate-500">{card.label}</div>
            <div className={`mt-1 font-mono text-base font-semibold tabular-nums ${card.tone}`}>
              {formatMoney(card.value)}
            </div>
          </div>
        ))}
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Documento</th>
                <th className="px-4 py-2.5">{tipo === 'CXC' ? 'Cliente' : 'Proveedor'}</th>
                <th className="px-4 py-2.5">Emisión</th>
                <th className="px-4 py-2.5">Vencimiento</th>
                <th className="px-4 py-2.5 text-center">Tramo</th>
                <th className="px-4 py-2.5 text-right">Original</th>
                <th className="px-4 py-2.5 text-right">Saldo</th>
                <th className="px-4 py-2.5 text-right">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                    Cargando cartera...
                  </td>
                </tr>
              ) : docs.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                    <Wallet className="mx-auto mb-2 h-6 w-6 text-slate-300" />
                    No hay documentos pendientes. Usa &ldquo;Sincronizar facturas/compras&rdquo; para importar automáticamente.
                  </td>
                </tr>
              ) : (
                docs.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono font-medium text-slate-900">
                      {d.numeroDocumento}
                      <div className="text-[10px] font-normal text-slate-400">{d.origenTipo}</div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-slate-800">{d.terceroNombre}</div>
                      <div className="font-mono text-[10px] text-slate-500">{d.terceroIdentificacion}</div>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-600">{d.fechaEmision}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-600">{d.fechaVencimiento}</td>
                    <td className="px-4 py-2.5 text-center">
                      <span
                        className={`font-mono text-[11px] font-semibold ${
                          d.tramo === 'VIGENTE'
                            ? 'text-emerald-700'
                            : d.tramo === '90+'
                            ? 'text-red-700'
                            : 'text-amber-700'
                        }`}
                      >
                        {d.tramo || 'VIGENTE'}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600">
                      {formatMoney(d.montoOriginal)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                      {formatMoney(d.saldoPendiente)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => openPago(d)}
                        className="inline-flex items-center gap-1 rounded border border-fiscal-300 bg-fiscal-50 px-2.5 py-1 text-[11px] font-medium text-fiscal-700 hover:bg-fiscal-100"
                      >
                        <CreditCard className="h-3 w-3" />
                        {tipo === 'CXC' ? 'Cobrar / Cruzar' : 'Pagar / Cruzar'}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal pago / cruce */}
      {pagoDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-start justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  {tipo === 'CXC' ? 'Registrar cobro o cruce' : 'Registrar pago o cruce'}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  {pagoDoc.numeroDocumento} · Saldo: <span className="font-mono font-semibold">{formatMoney(pagoDoc.saldoPendiente)}</span>
                </p>
              </div>
              <button type="button" onClick={() => setPagoDoc(null)} className="rounded p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 px-5 py-4 text-xs">
              {pagoError && (
                <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-700">{pagoError}</div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Fecha</label>
                  <input
                    type="date"
                    value={pagoFecha}
                    onChange={(e) => setPagoFecha(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Monto</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={pagoMonto}
                    onChange={(e) => setPagoMonto(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-right"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Tipo de aplicación</label>
                <select
                  value={pagoTipo}
                  onChange={(e) => setPagoTipo(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5"
                >
                  {TIPO_PAGO_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Referencia / comprobante</label>
                <input
                  type="text"
                  placeholder="Ej. TRF-00123 / RET 001-001-000000012"
                  value={pagoRef}
                  onChange={(e) => setPagoRef(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5"
                />
              </div>
              <label className="flex items-center gap-2 text-[11px] text-slate-600">
                <input
                  type="checkbox"
                  checked={permitirSobrepago}
                  onChange={(e) => setPermitirSobrepago(e.target.checked)}
                />
                Autorizar sobrepago explícito (saldo a favor)
              </label>
              {permitirSobrepago && (
                <input
                  type="text"
                  placeholder="Motivo del sobrepago (obligatorio)"
                  value={sobrepagoMotivo}
                  onChange={(e) => setSobrepagoMotivo(e.target.value)}
                  className="w-full rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5"
                />
              )}
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3">
              <button
                type="button"
                onClick={() => setPagoDoc(null)}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={pagoSubmitting}
                onClick={handleSubmitPago}
                className="rounded-md bg-fiscal-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-fiscal-800 disabled:opacity-60"
              >
                {pagoSubmitting ? 'Aplicando...' : 'Aplicar y contabilizar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal nuevo saldo inicial / manual */}
      {newOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-start justify-between border-b border-slate-200 px-5 py-4">
              <h2 className="text-sm font-semibold text-slate-900">
                Nuevo documento {tipo} (saldo inicial / manual)
              </h2>
              <button type="button" onClick={() => setNewOpen(false)} className="rounded p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 px-5 py-4 text-xs">
              {newError && (
                <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-700">{newError}</div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Nº Documento</label>
                  <input
                    value={newNum}
                    onChange={(e) => setNewNum(e.target.value)}
                    placeholder="001-001-000000100"
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">RUC / Cédula</label>
                  <input
                    value={newId}
                    onChange={(e) => setNewId(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Razón social / nombre</label>
                <input
                  value={newNombre}
                  onChange={(e) => setNewNombre(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Emisión</label>
                  <input
                    type="date"
                    value={newEmision}
                    onChange={(e) => setNewEmision(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-2 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Vencimiento</label>
                  <input
                    type="date"
                    value={newVencimiento}
                    onChange={(e) => setNewVencimiento(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-2 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Monto USD</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={newMonto}
                    onChange={(e) => setNewMonto(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-2 py-1.5 font-mono text-right"
                  />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3">
              <button
                type="button"
                onClick={() => setNewOpen(false)}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleCreateDoc}
                className="rounded-md bg-fiscal-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-fiscal-800"
              >
                Guardar documento
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
