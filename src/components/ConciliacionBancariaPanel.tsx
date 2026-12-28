import { ChangeEvent, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Landmark,
  Plus,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  AsientoContable,
  ContabilidadData,
  CuentaBancaria,
  MOVIMIENTO_BANCARIO_LABELS,
  MovimientoBancario,
  MovimientoBancarioTipo,
  isBankInflow,
} from '../types/accounting';
import type { IssuerConfig } from '../types/sri';
import { formatMoney, isoToSriDate, round2, todayISO } from '../utils/sri';
import { calculateConciliacion, nextAsientoNumber } from '../utils/accountingEngine';
import { exportConciliacionPdf } from '../utils/accountingExports';

interface ConciliacionBancariaPanelProps {
  issuer: IssuerConfig;
  data: ContabilidadData;
  onChange: (next: ContabilidadData) => void;
}

export function ConciliacionBancariaPanel({
  issuer,
  data,
  onChange,
}: ConciliacionBancariaPanelProps) {
  const [selectedBankId, setSelectedBankId] = useState<string>(
    data.cuentasBancarias[0]?.id || ''
  );
  const [fechaCorte, setFechaCorte] = useState<string>(todayISO());
  const [saldoEstadoCuentaRaw, setSaldoEstadoCuentaRaw] = useState<string>('');
  const [notasConc, setNotasConc] = useState<string>('');
  const [notice, setNotice] = useState<string>('');

  // New bank account form
  const [showAddBank, setShowAddBank] = useState(data.cuentasBancarias.length === 0);
  const [bancoNombre, setBancoNombre] = useState('');
  const [tipoCuenta, setTipoCuenta] = useState<'CORRIENTE' | 'AHORROS'>('CORRIENTE');
  const [numeroCuenta, setNumeroCuenta] = useState('');
  const [cuentaContableCodigo, setCuentaContableCodigo] = useState('1.01.01.03');
  const [saldoInicialLibro, setSaldoInicialLibro] = useState('0');

  // New bank movement form
  const [showAddMov, setShowAddMov] = useState(false);
  const [movFecha, setMovFecha] = useState(todayISO());
  const [movTipo, setMovTipo] = useState<MovimientoBancarioTipo>('TRANSFERENCIA_RECIBIDA');
  const [movRef, setMovRef] = useState('');
  const [movBen, setMovBen] = useState('');
  const [movDesc, setMovDesc] = useState('');
  const [movMonto, setMovMonto] = useState('');
  const [movEnLibros, setMovEnLibros] = useState(true);

  const csvInputRef = useRef<HTMLInputElement | null>(null);

  const activeBank: CuentaBancaria | undefined = useMemo(
    () =>
      data.cuentasBancarias.find((b) => b.id === selectedBankId) || data.cuentasBancarias[0],
    [data.cuentasBancarias, selectedBankId]
  );

  const bankMovements = useMemo(() => {
    if (!activeBank) return [];
    return data.movimientosBancarios
      .filter((m) => m.cuentaBancariaId === activeBank.id && m.fecha <= fechaCorte)
      .slice()
      .sort((a, b) => (a.fecha < b.fecha ? 1 : -1));
  }, [data.movimientosBancarios, activeBank, fechaCorte]);

  const saldoEstadoCuentaBanco = round2(
    parseFloat(saldoEstadoCuentaRaw.replace(',', '.')) || 0
  );

  const liveConc = useMemo(() => {
    if (!activeBank) return null;
    return calculateConciliacion({
      cuenta: activeBank,
      movimientos: data.movimientosBancarios,
      fechaCorte,
      saldoEstadoCuentaBanco,
      periodo: fechaCorte.slice(0, 7),
    });
  }, [activeBank, data.movimientosBancarios, fechaCorte, saldoEstadoCuentaBanco]);

  const flashNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(''), 5000);
  };

  const handleCreateBank = () => {
    const cleanBanco = bancoNombre.trim();
    const cleanNum = numeroCuenta.trim();
    if (!cleanBanco || !cleanNum) return;
    const bank: CuentaBancaria = {
      id: `cta-${Date.now()}`,
      banco: cleanBanco.toUpperCase(),
      tipoCuenta,
      numeroCuenta: cleanNum,
      cuentaContableCodigo,
      saldoInicialLibro: round2(parseFloat(saldoInicialLibro.replace(',', '.')) || 0),
      saldoInicialFecha: todayISO(),
      activa: true,
    };
    const next = {
      ...data,
      cuentasBancarias: [...data.cuentasBancarias, bank],
    };
    onChange(next);
    setSelectedBankId(bank.id);
    setBancoNombre('');
    setNumeroCuenta('');
    setSaldoInicialLibro('0');
    setShowAddBank(false);
    flashNotice(`Cuenta ${bank.banco} (${bank.numeroCuenta}) agregada.`);
  };

  const handleAddMov = () => {
    if (!activeBank) return;
    const amount = round2(Math.abs(parseFloat(movMonto.replace(',', '.')) || 0));
    if (amount <= 0) return;
    const mov: MovimientoBancario = {
      id: `bmov-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      cuentaBancariaId: activeBank.id,
      fecha: movFecha,
      tipo: movTipo,
      referencia: movRef.trim() || '-',
      beneficiario: movBen.trim() || '-',
      descripcion: movDesc.trim() || MOVIMIENTO_BANCARIO_LABELS[movTipo],
      monto: amount,
      conciliado: false,
      enLibros: movEnLibros,
    };
    onChange({
      ...data,
      movimientosBancarios: [mov, ...data.movimientosBancarios],
    });
    setMovRef('');
    setMovBen('');
    setMovDesc('');
    setMovMonto('');
    setShowAddMov(false);
    flashNotice(`Movimiento por ${formatMoney(amount)} registrado.`);
  };

  const handleToggleConciliado = (id: string) => {
    onChange({
      ...data,
      movimientosBancarios: data.movimientosBancarios.map((m) =>
        m.id === id ? { ...m, conciliado: !m.conciliado } : m
      ),
    });
  };

  const handleDeleteMov = (id: string) => {
    onChange({
      ...data,
      movimientosBancarios: data.movimientosBancarios.filter((m) => m.id !== id),
    });
  };

  const handleRegisterAdjustmentEntry = (mov: MovimientoBancario) => {
    if (!activeBank) return;
    const inflow = isBankInflow(mov.tipo);
    const numero = nextAsientoNumber(data.asientos, mov.fecha);
    const contraCuenta = inflow ? '4.03.01.01' : '6.03.01.01';
    const asiento: AsientoContable = {
      id: `as-bco-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      numero,
      fecha: mov.fecha,
      tipo: 'AUTO_BANCO',
      glosa: `Ajuste bancario ${activeBank.banco}: ${mov.descripcion}`,
      referencia: mov.referencia,
      origenModulo: 'BANCO',
      origenId: mov.id,
      estado: 'CONTABILIZADO',
      lineas: inflow
        ? [
            {
              id: `ln-${Date.now()}-1`,
              cuentaCodigo: activeBank.cuentaContableCodigo,
              descripcion: mov.descripcion,
              debe: mov.monto,
              haber: 0,
            },
            {
              id: `ln-${Date.now()}-2`,
              cuentaCodigo: contraCuenta,
              descripcion: 'Rendimiento / NC bancaria',
              debe: 0,
              haber: mov.monto,
            },
          ]
        : [
            {
              id: `ln-${Date.now()}-1`,
              cuentaCodigo: contraCuenta,
              descripcion: 'Comisión / cargo bancario',
              debe: mov.monto,
              haber: 0,
            },
            {
              id: `ln-${Date.now()}-2`,
              cuentaCodigo: activeBank.cuentaContableCodigo,
              descripcion: mov.descripcion,
              debe: 0,
              haber: mov.monto,
            },
          ],
      createdAt: new Date().toISOString(),
    };

    onChange({
      ...data,
      asientos: [asiento, ...data.asientos],
      movimientosBancarios: data.movimientosBancarios.map((m) =>
        m.id === mov.id ? { ...m, enLibros: true, conciliado: true, asientoId: asiento.id } : m
      ),
    });
    flashNotice(`Asiento ${asiento.numero} contabilizado y movimiento conciliado.`);
  };

  const handleCsvImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeBank) return;
    const text = await file.text();
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const added: MovimientoBancario[] = [];
    for (let i = 0; i < lines.length; i++) {
      const cols = lines[i].split(/[;,]/).map((c) => c.replace(/^"|"$/g, '').trim());
      if (cols.length < 3) continue;
      // Accept YYYY-MM-DD or DD/MM/YYYY
      let fecha = '';
      if (/^\d{4}-\d{2}-\d{2}$/.test(cols[0])) {
        fecha = cols[0];
      } else if (/^\d{2}\/\d{2}\/\d{4}$/.test(cols[0])) {
        const [d, m, y] = cols[0].split('/');
        fecha = `${y}-${m}-${d}`;
      } else {
        continue; // skip header row
      }
      const desc = cols[1] || 'Movimiento estado de cuenta';
      const ref = cols.length >= 4 ? cols[2] : '-';
      const rawAmt = cols.length >= 4 ? cols[3] : cols[2];
      const num = parseFloat(rawAmt.replace(/[^0-9,.-]/g, '').replace(',', '.'));
      if (!Number.isFinite(num) || num === 0) continue;
      added.push({
        id: `bmov-csv-${Date.now()}-${i}`,
        cuentaBancariaId: activeBank.id,
        fecha,
        tipo: num > 0 ? 'DEPOSITO' : 'DEBITO_BANCARIO',
        referencia: ref,
        beneficiario: '-',
        descripcion: desc,
        monto: round2(Math.abs(num)),
        conciliado: false,
        enLibros: false,
      });
    }
    if (added.length > 0) {
      onChange({
        ...data,
        movimientosBancarios: [...added, ...data.movimientosBancarios],
      });
      flashNotice(`Se importaron ${added.length} movimientos desde el CSV bancario.`);
    } else {
      flashNotice('No se encontraron filas válidas (formato esperado: fecha, descripción, referencia, monto).');
    }
  };

  const handleSaveReconciliation = () => {
    if (!activeBank || !liveConc) return;
    const rec = {
      ...liveConc,
      id: `conc-${activeBank.id}-${liveConc.periodo}-${Date.now()}`,
      cerrada: Math.abs(liveConc.diferencia) < 0.01,
      cerradaAt: Math.abs(liveConc.diferencia) < 0.01 ? new Date().toISOString() : undefined,
      notas: notasConc.trim() || undefined,
    };
    onChange({
      ...data,
      conciliaciones: [rec, ...data.conciliaciones],
    });
    flashNotice(
      rec.cerrada
        ? `Conciliación ${rec.periodo} guardada y cuadrada ($0.00).`
        : `Conciliación ${rec.periodo} guardada con diferencia de ${formatMoney(rec.diferencia)}.`
    );
  };

  const bankAccountsOptions = data.planCuentas.filter(
    (a) => a.esMovimiento && a.codigo.startsWith('1.01.01')
  );

  return (
    <div className="space-y-5">
      {notice && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Bank account selector bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-2">
          {data.cuentasBancarias.length > 0 ? (
            <>
              <label className="text-xs font-medium text-slate-600">Cuenta bancaria:</label>
              <select
                value={activeBank?.id || ''}
                onChange={(e) => setSelectedBankId(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-900"
              >
                {data.cuentasBancarias.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.banco} · {b.tipoCuenta} {b.numeroCuenta} ({b.cuentaContableCodigo})
                  </option>
                ))}
              </select>
            </>
          ) : (
            <div className="flex items-center gap-2 text-xs text-slate-600">
              <Landmark className="h-4 w-4 text-slate-400" />
              Registra una cuenta bancaria para iniciar conciliaciones.
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowAddBank((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Nueva cuenta bancaria
          </button>
          {activeBank && (
            <>
              <input
                ref={csvInputRef}
                type="file"
                accept=".csv,.txt"
                onChange={handleCsvImport}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => csvInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Upload className="h-3.5 w-3.5" />
                Importar estado CSV
              </button>
              <button
                type="button"
                onClick={() => setShowAddMov((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-fiscal-800 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                Registrar movimiento
              </button>
            </>
          )}
        </div>
      </div>

      {/* Add bank account form */}
      {showAddBank && (
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <h3 className="text-xs font-semibold text-slate-900">Agregar cuenta bancaria</h3>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <input
              type="text"
              value={bancoNombre}
              onChange={(e) => setBancoNombre(e.target.value)}
              placeholder="Ej. Banco Pichincha"
              className="rounded-md border border-slate-300 px-3 py-1.5 text-xs"
            />
            <select
              value={tipoCuenta}
              onChange={(e) => setTipoCuenta(e.target.value as 'CORRIENTE' | 'AHORROS')}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
            >
              <option value="CORRIENTE">Corriente</option>
              <option value="AHORROS">Ahorros</option>
            </select>
            <input
              type="text"
              value={numeroCuenta}
              onChange={(e) => setNumeroCuenta(e.target.value)}
              placeholder="N.º de cuenta"
              className="rounded-md border border-slate-300 px-3 py-1.5 font-mono text-xs"
            />
            <select
              value={cuentaContableCodigo}
              onChange={(e) => setCuentaContableCodigo(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
            >
              {bankAccountsOptions.map((a) => (
                <option key={a.codigo} value={a.codigo}>
                  {a.codigo} · {a.nombre}
                </option>
              ))}
            </select>
            <input
              type="number"
              step="0.01"
              value={saldoInicialLibro}
              onChange={(e) => setSaldoInicialLibro(e.target.value)}
              placeholder="Saldo inicial libros"
              className="rounded-md border border-slate-300 px-3 py-1.5 font-mono text-xs"
            />
          </div>
          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddBank(false)}
              className="rounded-md border border-slate-300 px-3 py-1.5 text-xs text-slate-600"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleCreateBank}
              className="rounded-md bg-fiscal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-fiscal-800"
            >
              Guardar cuenta
            </button>
          </div>
        </div>
      )}

      {/* Add movement form */}
      {showAddMov && activeBank && (
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <h3 className="text-xs font-semibold text-slate-900">
            Nuevo movimiento — {activeBank.banco}
          </h3>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <input
              type="date"
              value={movFecha}
              onChange={(e) => setMovFecha(e.target.value)}
              className="rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
            />
            <select
              value={movTipo}
              onChange={(e) => setMovTipo(e.target.value as MovimientoBancarioTipo)}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              {Object.entries(MOVIMIENTO_BANCARIO_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={movRef}
              onChange={(e) => setMovRef(e.target.value)}
              placeholder="N.º comp. / cheque"
              className="rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
            />
            <input
              type="text"
              value={movBen}
              onChange={(e) => setMovBen(e.target.value)}
              placeholder="Beneficiario / cliente"
              className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
            />
            <input
              type="text"
              value={movDesc}
              onChange={(e) => setMovDesc(e.target.value)}
              placeholder="Descripción"
              className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
            />
            <input
              type="number"
              min="0"
              step="0.01"
              value={movMonto}
              onChange={(e) => setMovMonto(e.target.value)}
              placeholder="Monto USD"
              className="rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-right"
            />
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={movEnLibros}
                onChange={(e) => setMovEnLibros(e.target.checked)}
                className="rounded border-slate-300"
              />
              Ya registrado en libros contables (desmarcar si solo aparece en el estado bancario)
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setShowAddMov(false)}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs text-slate-600"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleAddMov}
                className="rounded-md bg-fiscal-700 px-3.5 py-1.5 text-xs font-medium text-white"
              >
                Guardar movimiento
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reconciliation bridge */}
      {activeBank && liveConc && (
        <>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
              <h3 className="text-sm font-semibold text-slate-900">
                Parámetros de corte
              </h3>
              <div className="mt-3 space-y-3 text-xs">
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Fecha de corte</label>
                  <input
                    type="date"
                    value={fechaCorte}
                    onChange={(e) => setFechaCorte(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-3 py-1.5 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">
                    Saldo final según estado de cuenta bancario (USD)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={saldoEstadoCuentaRaw}
                    onChange={(e) => setSaldoEstadoCuentaRaw(e.target.value)}
                    placeholder="0.00"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-right font-mono text-sm font-semibold tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Observaciones</label>
                  <input
                    type="text"
                    value={notasConc}
                    onChange={(e) => setNotasConc(e.target.value)}
                    placeholder="Notas para auditoría o revisión gerencial"
                    className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs"
                  />
                </div>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleSaveReconciliation}
                  className="inline-flex flex-1 items-center justify-center rounded-md bg-fiscal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-fiscal-800 whitespace-nowrap"
                >
                  Guardar conciliación
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportConciliacionPdf(
                      {
                        ...liveConc,
                        id: 'preview',
                        cerrada: Math.abs(liveConc.diferencia) < 0.01,
                        notas: notasConc.trim() || undefined,
                      },
                      activeBank,
                      issuer
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  PDF
                </button>
              </div>
            </section>

            <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  Cuadro de conciliación bancaria
                </h3>
                <span
                  className={`text-xs font-semibold ${
                    Math.abs(liveConc.diferencia) < 0.01 ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {Math.abs(liveConc.diferencia) < 0.01
                    ? 'Cuadrada ($0.00)'
                    : `Diferencia: ${formatMoney(liveConc.diferencia)}`}
                </span>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 text-xs">
                <div className="space-y-1.5 border-t border-slate-100 pt-3">
                  <div className="font-semibold text-slate-800">Lado banco</div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Saldo estado de cuenta</span>
                    <span className="font-mono tabular-nums">{formatMoney(liveConc.saldoEstadoCuentaBanco)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">(+) Depósitos en tránsito</span>
                    <span className="font-mono tabular-nums text-emerald-700">{formatMoney(liveConc.depositosTransito)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">(-) Cheques / pagos en tránsito</span>
                    <span className="font-mono tabular-nums text-red-700">{formatMoney(liveConc.chequesTransito)}</span>
                  </div>
                  <div className="flex justify-between border-t border-slate-200 pt-1.5 font-semibold text-slate-900">
                    <span>Saldo conciliado banco</span>
                    <span className="font-mono tabular-nums">{formatMoney(liveConc.saldoConciliadoBanco)}</span>
                  </div>
                </div>

                <div className="space-y-1.5 border-t border-slate-100 pt-3">
                  <div className="font-semibold text-slate-800">Lado libros</div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Saldo según libros</span>
                    <span className="font-mono tabular-nums">{formatMoney(liveConc.saldoLibrosAntes)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">(+) NC / intereses bancarios</span>
                    <span className="font-mono tabular-nums text-emerald-700">{formatMoney(liveConc.notasCreditoNoReg)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">(-) Comisiones / ND bancarias</span>
                    <span className="font-mono tabular-nums text-red-700">{formatMoney(liveConc.notasDebitoNoReg)}</span>
                  </div>
                  <div className="flex justify-between border-t border-slate-200 pt-1.5 font-semibold text-slate-900">
                    <span>Saldo conciliado libros</span>
                    <span className="font-mono tabular-nums">{formatMoney(liveConc.saldoConciliadoLibros)}</span>
                  </div>
                </div>
              </div>
            </section>
          </div>

          {/* Movements checklist table */}
          <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Movimientos hasta {isoToSriDate(fechaCorte)}</h3>
                <p className="text-xs text-slate-500">
                  Marca los ítems que ya constan en el estado de cuenta bancario. Para comisiones o intereses importados, genera el asiento con un clic.
                </p>
              </div>
            </div>
            {bankMovements.length === 0 ? (
              <div className="px-6 py-10 text-center text-xs text-slate-500">
                No hay movimientos registrados para esta cuenta. Agrega un movimiento o importa el CSV de tu banco.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-left text-[11px] font-medium text-slate-500">
                      <th className="w-12 px-3 py-2 text-center">OK</th>
                      <th className="px-3 py-2">Fecha</th>
                      <th className="px-3 py-2">Tipo</th>
                      <th className="px-3 py-2">Referencia</th>
                      <th className="px-3 py-2">Descripción</th>
                      <th className="px-3 py-2">Origen</th>
                      <th className="px-3 py-2 text-right">Monto</th>
                      <th className="px-3 py-2 text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {bankMovements.map((m) => {
                      const inflow = isBankInflow(m.tipo);
                      return (
                        <tr key={m.id} className="hover:bg-slate-50/70">
                          <td className="px-3 py-2 text-center">
                            <input
                              type="checkbox"
                              checked={m.conciliado}
                              disabled={!m.enLibros}
                              onChange={() => handleToggleConciliado(m.id)}
                              aria-label="Marcar conciliado"
                              className="h-4 w-4 rounded border-slate-300"
                            />
                          </td>
                          <td className="px-3 py-2 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                            {isoToSriDate(m.fecha)}
                          </td>
                          <td className="px-3 py-2 text-slate-800 whitespace-nowrap">
                            {MOVIMIENTO_BANCARIO_LABELS[m.tipo]}
                          </td>
                          <td className="px-3 py-2 font-mono text-slate-600">{m.referencia}</td>
                          <td className="px-3 py-2 text-slate-800">
                            {m.descripcion}
                            {m.beneficiario && m.beneficiario !== '-' && (
                              <span className="text-slate-400"> · {m.beneficiario}</span>
                            )}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            {m.enLibros ? (
                              <span className="text-slate-600">En libros</span>
                            ) : (
                              <span className="font-medium text-amber-700">Solo banco</span>
                            )}
                          </td>
                          <td
                            className={`px-3 py-2 text-right font-mono font-medium tabular-nums whitespace-nowrap ${
                              inflow ? 'text-emerald-700' : 'text-red-700'
                            }`}
                          >
                            {inflow ? '+' : '-'}
                            {formatMoney(m.monto)}
                          </td>
                          <td className="px-3 py-2 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {!m.enLibros && (
                                <button
                                  type="button"
                                  onClick={() => handleRegisterAdjustmentEntry(m)}
                                  className="inline-flex items-center gap-1 rounded border border-fiscal-300 bg-fiscal-50 px-2 py-1 text-[11px] font-medium text-fiscal-700 hover:bg-fiscal-100"
                                >
                                  <Sparkles className="h-3 w-3" />
                                  Contabilizar
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleDeleteMov(m.id)}
                                className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                                title="Eliminar movimiento"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Saved reconciliations history */}
          {data.conciliaciones.filter((c) => c.cuentaBancariaId === activeBank.id).length > 0 && (
            <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <div className="border-b border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-700">
                Historial de conciliaciones guardadas
              </div>
              <div className="divide-y divide-slate-100 text-xs">
                {data.conciliaciones
                  .filter((c) => c.cuentaBancariaId === activeBank.id)
                  .slice(0, 8)
                  .map((c) => (
                    <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                      <div>
                        <span className="font-semibold text-slate-900">Corte {isoToSriDate(c.fechaCorte)}</span>
                        <span className="ml-2 text-slate-500">
                          Banco {formatMoney(c.saldoConciliadoBanco)} · Libros {formatMoney(c.saldoConciliadoLibros)}
                        </span>
                      </div>
                      <span className={c.cerrada ? 'font-medium text-emerald-700' : 'font-medium text-amber-700'}>
                        {c.cerrada ? 'Cuadrada ($0.00)' : `Dif. ${formatMoney(c.diferencia)}`}
                      </span>
                    </div>
                  ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
