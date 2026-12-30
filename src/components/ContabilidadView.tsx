import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { Comprobante, ComprobanteRecibido, IssuerConfig } from '../types/sri';
import {
  ACCOUNT_GROUP_LABELS,
  ASIENTO_TIPO_LABELS,
  AccountGroup,
  AsientoContable,
  AsientoLinea,
  AsientoTipo,
  ContabilidadData,
  CuentaContable,
} from '../types/accounting';
import { ensureContabilidadData } from '../data/niifChartOfAccounts';
import { formatMoney, isoToSriDate, round2, todayISO } from '../utils/sri';
import {
  calculateAccountLedger,
  calculateTrialBalance,
  generateAsientosFromSriDocs,
  getAsientoTotals,
  nextAsientoNumber,
} from '../utils/accountingEngine';
import {
  exportBalanceComprobacionCsv,
  exportLibroDiarioCsv,
} from '../utils/accountingExports';
import { ConciliacionBancariaPanel } from './ConciliacionBancariaPanel';
import { EstadosFinancierosPanel } from './EstadosFinancierosPanel';
import { ErpCompliancePanel } from './ErpCompliancePanel';

interface ContabilidadViewProps {
  issuer: IssuerConfig;
  comprobantes: Comprobante[];
  recibidos: ComprobanteRecibido[];
  onSaveContabilidad: (next: ContabilidadData) => void;
}

type AccountingTab = 'diario' | 'mayor' | 'plan' | 'conciliacion' | 'estados' | 'erp';

const EMPTY_LINE = (): AsientoLinea => ({
  id: `ln-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  cuentaCodigo: '1.01.01.03',
  descripcion: '',
  debe: 0,
  haber: 0,
});

export function ContabilidadView({
  issuer,
  comprobantes,
  recibidos,
  onSaveContabilidad,
}: ContabilidadViewProps) {
  const data = useMemo(() => ensureContabilidadData(issuer.contabilidad), [issuer.contabilidad]);
  const now = new Date();
  const yearStart = `${now.getFullYear()}-01-01`;

  const [tab, setTab] = useState<AccountingTab>('diario');
  const [dateFrom, setDateFrom] = useState<string>(yearStart);
  const [dateTo, setDateTo] = useState<string>(todayISO());
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState('');

  // Journal entry modal state
  const [entryModalOpen, setEntryModalOpen] = useState(false);
  const [entryFecha, setEntryFecha] = useState(todayISO());
  const [entryTipo, setEntryTipo] = useState<AsientoTipo>('DIARIO');
  const [entryGlosa, setEntryGlosa] = useState('');
  const [entryRef, setEntryRef] = useState('');
  const [entryLines, setEntryLines] = useState<AsientoLinea[]>([EMPTY_LINE(), EMPTY_LINE()]);
  const [entryError, setEntryError] = useState('');

  // Ledger selected account
  const [ledgerCuenta, setLedgerCuenta] = useState<string>('1.01.01.03');

  // Add account state
  const [showAddAcc, setShowAddAcc] = useState(false);
  const [newAccCodigo, setNewAccCodigo] = useState('');
  const [newAccNombre, setNewAccNombre] = useState('');
  const [newAccGrupo, setNewAccGrupo] = useState<AccountGroup>('GASTO');

  const flashNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(''), 5500);
  };

  const accountNameMap = useMemo(
    () => new Map(data.planCuentas.map((c) => [c.codigo, c.nombre])),
    [data.planCuentas]
  );

  const filteredAsientos = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.asientos
      .filter((a) => {
        if (dateFrom && a.fecha < dateFrom) return false;
        if (dateTo && a.fecha > dateTo) return false;
        if (q) {
          const hay = `${a.numero} ${a.glosa} ${a.referencia || ''} ${a.lineas
            .map((l) => `${l.cuentaCodigo} ${accountNameMap.get(l.cuentaCodigo) || ''}`)
            .join(' ')}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .slice()
      .sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : b.numero.localeCompare(a.numero)));
  }, [data.asientos, dateFrom, dateTo, search, accountNameMap]);

  const trialBalance = useMemo(
    () => calculateTrialBalance(data, dateFrom || undefined, dateTo || undefined),
    [data, dateFrom, dateTo]
  );

  const ledger = useMemo(
    () => calculateAccountLedger(data, ledgerCuenta, dateFrom || undefined, dateTo || undefined),
    [data, ledgerCuenta, dateFrom, dateTo]
  );

  const entryTotals = useMemo(() => getAsientoTotals(entryLines), [entryLines]);

  const handleSyncSri = () => {
    const res = generateAsientosFromSriDocs({ data, comprobantes, recibidos });
    onSaveContabilidad(res.nextData);
    flashNotice(
      res.added > 0
        ? `Sincronización completada: ${res.added} partida(s) contable(s) cuadrada(s) generada(s) desde SRI (${res.skipped} ya existentes u omitidas).`
        : 'Todo al día: no hay comprobantes SRI pendientes de contabilizar.'
    );
  };

  const openNewEntry = (tipo: AsientoTipo = 'DIARIO') => {
    setEntryFecha(todayISO());
    setEntryTipo(tipo);
    setEntryGlosa('');
    setEntryRef('');
    setEntryLines([EMPTY_LINE(), EMPTY_LINE()]);
    setEntryError('');
    setEntryModalOpen(true);
  };

  const handleSaveEntry = () => {
    setEntryError('');
    if (!entryGlosa.trim()) {
      setEntryError('Escribe una glosa o concepto para la partida contable.');
      return;
    }
    const cleanLines = entryLines
      .map((l) => ({
        ...l,
        debe: round2(Math.max(0, Number(l.debe) || 0)),
        haber: round2(Math.max(0, Number(l.haber) || 0)),
      }))
      .filter((l) => l.debe > 0 || l.haber > 0);
    if (cleanLines.length < 2) {
      setEntryError('Un asiento requiere al menos dos líneas (partida doble).');
      return;
    }
    const check = getAsientoTotals(cleanLines);
    if (!check.cuadrado) {
      setEntryError(
        `El asiento no está cuadrado: Debe ${formatMoney(check.debe)} vs Haber ${formatMoney(
          check.haber
        )} (diferencia ${formatMoney(Math.abs(check.diferencia))}).`
      );
      return;
    }
    const full: AsientoContable = {
      id: `as-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      numero: nextAsientoNumber(data.asientos, entryFecha),
      fecha: entryFecha,
      tipo: entryTipo,
      glosa: entryGlosa.trim(),
      referencia: entryRef.trim() || undefined,
      origenModulo: 'MANUAL',
      estado: 'CONTABILIZADO',
      lineas: cleanLines,
      createdAt: new Date().toISOString(),
    };
    onSaveContabilidad({
      ...data,
      asientos: [full, ...data.asientos],
    });
    setEntryModalOpen(false);
    flashNotice(`Partida ${full.numero} contabilizada por ${formatMoney(check.debe)}.`);
  };

  const handleAnnulEntry = (id: string) => {
    onSaveContabilidad({
      ...data,
      asientos: data.asientos.map((a) => (a.id === id ? { ...a, estado: 'ANULADO' } : a)),
    });
  };

  const handleUpdateInitialBalance = (codigo: string, field: 'debe' | 'haber', raw: string) => {
    const val = round2(Math.max(0, parseFloat(raw.replace(',', '.')) || 0));
    onSaveContabilidad({
      ...data,
      planCuentas: data.planCuentas.map((c) =>
        c.codigo === codigo
          ? {
              ...c,
              saldoInicialDebe: field === 'debe' ? val : 0,
              saldoInicialHaber: field === 'haber' ? val : 0,
            }
          : c
      ),
    });
  };

  const handleAddAccount = () => {
    const code = newAccCodigo.trim();
    const name = newAccNombre.trim();
    if (!code || !name) return;
    if (data.planCuentas.some((c) => c.codigo === code)) {
      flashNotice(`Ya existe una cuenta con código ${code}.`);
      return;
    }
    const subgrupoMap: Record<AccountGroup, CuentaContable['subgrupo']> = {
      ACTIVO: 'ACTIVO_CORRIENTE',
      PASIVO: 'PASIVO_CORRIENTE',
      PATRIMONIO: 'PATRIMONIO',
      INGRESO: 'INGRESOS_OPERACIONALES',
      COSTO: 'COSTO_VENTAS',
      GASTO: 'GASTOS_OPERACIONALES',
    };
    const naturaleza =
      newAccGrupo === 'ACTIVO' || newAccGrupo === 'COSTO' || newAccGrupo === 'GASTO'
        ? 'DEUDORA'
        : 'ACREEDORA';
    const nextAcc: CuentaContable = {
      codigo: code,
      nombre: name,
      grupo: newAccGrupo,
      naturaleza,
      subgrupo: subgrupoMap[newAccGrupo],
      flujoEfectivo: newAccGrupo === 'PATRIMONIO' ? 'FINANCIAMIENTO' : 'OPERACION',
      esMovimiento: true,
      saldoInicialDebe: 0,
      saldoInicialHaber: 0,
      activa: true,
      esSistema: false,
    };
    onSaveContabilidad({
      ...data,
      planCuentas: [...data.planCuentas, nextAcc].sort((a, b) => a.codigo.localeCompare(b.codigo)),
    });
    setNewAccCodigo('');
    setNewAccNombre('');
    setShowAddAcc(false);
    flashNotice(`Cuenta ${code} — ${name} agregada al Plan de cuentas.`);
  };

  const filteredPlan = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.planCuentas.filter(
      (c) => !q || `${c.codigo} ${c.nombre} ${c.grupo}`.toLowerCase().includes(q)
    );
  }, [data.planCuentas, search]);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Contabilidad NIIF
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Partidas contables por partida doble, conciliaciones bancarias, balance de comprobación y estados financieros · {issuer.razonSocial}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSyncSri}
            className="inline-flex items-center gap-1.5 rounded-md border border-fiscal-300 bg-fiscal-50 px-3.5 py-2 text-xs font-medium text-fiscal-700 hover:bg-fiscal-100 whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Sincronizar desde SRI
          </button>
          <button
            type="button"
            onClick={() => openNewEntry('DIARIO')}
            className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-fiscal-800 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Nuevo asiento
          </button>
        </div>
      </div>

      {notice && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Main module navigation + shared period */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3">
        <div className="inline-flex flex-wrap gap-1 rounded-md bg-slate-100/80 p-1 text-xs">
          {(
            [
              { id: 'diario', label: 'Partidas / Diario' },
              { id: 'mayor', label: 'Mayor y Balance' },
              { id: 'plan', label: 'Plan de cuentas' },
              { id: 'conciliacion', label: 'Conciliación bancaria' },
              { id: 'estados', label: 'Estados financieros' },
              { id: 'erp', label: 'Control ERP & SRI' },
            ] as { id: AccountingTab; label: string }[]
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`rounded px-3 py-1.5 font-medium whitespace-nowrap transition-colors ${
                tab === t.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            aria-label="Desde"
            className="rounded-md border border-slate-300 px-2 py-1 font-mono text-[11px]"
          />
          <span className="text-slate-400">–</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            aria-label="Hasta"
            className="rounded-md border border-slate-300 px-2 py-1 font-mono text-[11px]"
          />
        </div>
      </div>

      {/* Tab 1: Partidas / Libro Diario */}
      {tab === 'diario' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative w-full max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar asiento, glosa, cuenta o referencia..."
                className="w-full rounded-md border border-slate-300 bg-white py-1.5 pl-9 pr-3 text-xs"
              />
            </div>
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => openNewEntry('APERTURA')}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                Asiento de apertura
              </button>
              <button
                type="button"
                onClick={() => exportLibroDiarioCsv(filteredAsientos, `${dateFrom}_${dateTo}`)}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                Exportar CSV
              </button>
            </div>
          </div>

          {filteredAsientos.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-white px-6 py-12 text-center">
              <p className="text-sm font-medium text-slate-800">
                No hay partidas contables en este período
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Sincroniza tus ventas, compras y retenciones del SRI para generar asientos automáticos cuadrados, o registra una partida manual.
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={handleSyncSri}
                  className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-fiscal-800"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Sincronizar desde SRI
                </button>
                <button
                  type="button"
                  onClick={() => openNewEntry('DIARIO')}
                  className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Crear asiento manual
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredAsientos.map((a) => {
                const t = getAsientoTotals(a.lineas);
                return (
                  <section
                    key={a.id}
                    className={`overflow-hidden rounded-lg border border-slate-200 bg-white ${
                      a.estado === 'ANULADO' ? 'opacity-60' : ''
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-4 py-2.5 text-xs">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="font-mono font-semibold text-fiscal-700">{a.numero}</span>
                        <span className="text-slate-300">·</span>
                        <span className="font-mono tabular-nums text-slate-600">
                          {isoToSriDate(a.fecha)}
                        </span>
                        <span className="text-slate-300">·</span>
                        <span className="text-slate-600">{ASIENTO_TIPO_LABELS[a.tipo]}</span>
                        <span className="text-slate-300">·</span>
                        <span className="font-medium text-slate-900">{a.glosa}</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span
                          className={`text-[11px] font-semibold ${
                            a.estado === 'ANULADO'
                              ? 'text-red-700'
                              : t.cuadrado
                                ? 'text-emerald-700'
                                : 'text-amber-700'
                          }`}
                        >
                          {a.estado === 'ANULADO' ? 'Anulado' : t.cuadrado ? 'Cuadrado' : 'Revisar'}
                        </span>
                        {a.estado !== 'ANULADO' && (
                          <button
                            type="button"
                            onClick={() => handleAnnulEntry(a.id)}
                            className="text-[11px] text-slate-400 hover:text-red-600"
                            title="Anular asiento"
                          >
                            Anular
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[600px] text-xs">
                        <tbody className="divide-y divide-slate-100">
                          {a.lineas.map((l) => (
                            <tr key={l.id}>
                              <td className="w-32 px-4 py-1.5 font-mono text-[11px] text-slate-500">
                                {l.cuentaCodigo}
                              </td>
                              <td className="px-3 py-1.5 text-slate-800">
                                {accountNameMap.get(l.cuentaCodigo) || 'Cuenta'}
                                {l.descripcion && (
                                  <span className="ml-1.5 text-slate-400">· {l.descripcion}</span>
                                )}
                              </td>
                              <td className="w-28 px-3 py-1.5 text-right font-mono tabular-nums text-slate-800">
                                {l.debe > 0 ? formatMoney(l.debe) : ''}
                              </td>
                              <td className="w-28 px-4 py-1.5 text-right font-mono tabular-nums text-slate-800">
                                {l.haber > 0 ? formatMoney(l.haber) : ''}
                              </td>
                            </tr>
                          ))}
                          <tr className="bg-slate-50/50 font-semibold text-slate-900">
                            <td colSpan={2} className="px-4 py-1.5 text-right text-[11px] text-slate-500">
                              Totales partida
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                              {formatMoney(t.debe)}
                            </td>
                            <td className="px-4 py-1.5 text-right font-mono tabular-nums">
                              {formatMoney(t.haber)}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </section>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Libro Mayor y Balance de Comprobación */}
      {tab === 'mayor' && (
        <div className="space-y-5">
          <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3.5">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Balance de Comprobación (Sumas y Saldos)
                </h2>
                <p className="text-xs text-slate-500">
                  {trialBalance.cuadrado
                    ? 'Partida doble verificada: Sumas y saldos cuadrados ($0.00)'
                    : 'Existe un descuadre; revisa saldos iniciales o asientos manuales.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => exportBalanceComprobacionCsv(trialBalance, `${dateFrom}_${dateTo}`)}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5" />
                Exportar CSV
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-left text-[11px] font-medium text-slate-500">
                    <th className="px-4 py-2.5">Código</th>
                    <th className="px-3 py-2.5">Cuenta</th>
                    <th className="px-3 py-2.5 text-right">Suma Debe</th>
                    <th className="px-3 py-2.5 text-right">Suma Haber</th>
                    <th className="px-3 py-2.5 text-right">Saldo Deudor</th>
                    <th className="px-4 py-2.5 text-right">Saldo Acreedor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {trialBalance.rows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                        Sin movimientos ni saldos iniciales registrados.
                      </td>
                    </tr>
                  ) : (
                    trialBalance.rows.map((r) => (
                      <tr
                        key={r.cuenta.codigo}
                        onClick={() => setLedgerCuenta(r.cuenta.codigo)}
                        className="cursor-pointer hover:bg-slate-50"
                      >
                        <td className="px-4 py-2 font-mono text-[11px] text-fiscal-700">
                          {r.cuenta.codigo}
                        </td>
                        <td className="px-3 py-2 text-slate-800">{r.cuenta.nombre}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {formatMoney(r.sumaDebe)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {formatMoney(r.sumaHaber)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-900">
                          {r.saldoDeudor > 0 ? formatMoney(r.saldoDeudor) : '—'}
                        </td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-900">
                          {r.saldoAcreedor > 0 ? formatMoney(r.saldoAcreedor) : '—'}
                        </td>
                      </tr>
                    ))
                  )}
                  <tr className="bg-slate-50 font-bold text-slate-900">
                    <td colSpan={2} className="px-4 py-2.5 text-right">
                      SUMAS IGUALES
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      {formatMoney(trialBalance.totalSumaDebe)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      {formatMoney(trialBalance.totalSumaHaber)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      {formatMoney(trialBalance.totalSaldoDeudor)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {formatMoney(trialBalance.totalSaldoAcreedor)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          {/* Libro Mayor por cuenta */}
          <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Libro Mayor por cuenta</h2>
                <p className="text-xs text-slate-500">
                  Haz clic en cualquier fila del Balance de Comprobación o elige la cuenta aquí
                </p>
              </div>
              <select
                value={ledgerCuenta}
                onChange={(e) => setLedgerCuenta(e.target.value)}
                className="max-w-xs rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
              >
                {data.planCuentas.map((c) => (
                  <option key={c.codigo} value={c.codigo}>
                    {c.codigo} · {c.nombre}
                  </option>
                ))}
              </select>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-left text-[11px] font-medium text-slate-500">
                    <th className="px-4 py-2">Fecha</th>
                    <th className="px-3 py-2">Asiento</th>
                    <th className="px-3 py-2">Detalle</th>
                    <th className="px-3 py-2 text-right">Debe</th>
                    <th className="px-3 py-2 text-right">Haber</th>
                    <th className="px-4 py-2 text-right">Saldo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  <tr className="bg-slate-50/50 text-slate-600">
                    <td colSpan={5} className="px-4 py-2 font-medium">
                      Saldo inicial
                    </td>
                    <td className="px-4 py-2 text-right font-mono font-semibold tabular-nums">
                      {formatMoney(ledger.saldoInicial)}
                    </td>
                  </tr>
                  {ledger.movimientos.map((m, idx) => (
                    <tr key={`${m.asientoId}-${idx}`}>
                      <td className="px-4 py-2 font-mono tabular-nums text-slate-600">
                        {isoToSriDate(m.fecha)}
                      </td>
                      <td className="px-3 py-2 font-mono text-fiscal-700">{m.numero}</td>
                      <td className="px-3 py-2 text-slate-800">{m.glosa}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">
                        {m.debe > 0 ? formatMoney(m.debe) : '—'}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">
                        {m.haber > 0 ? formatMoney(m.haber) : '—'}
                      </td>
                      <td className="px-4 py-2 text-right font-mono font-semibold tabular-nums text-slate-900">
                        {formatMoney(m.saldoAcumulado)}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-slate-50 font-bold text-slate-900">
                    <td colSpan={5} className="px-4 py-2.5 text-right">
                      Saldo final
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {formatMoney(ledger.saldoFinal)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* Tab 3: Plan de cuentas NIIF */}
      {tab === 'plan' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative w-full max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar código o nombre de cuenta..."
                className="w-full rounded-md border border-slate-300 bg-white py-1.5 pl-9 pr-3 text-xs"
              />
            </div>
            <button
              type="button"
              onClick={() => setShowAddAcc((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-fiscal-800 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              Agregar cuenta
            </button>
          </div>

          {showAddAcc && (
            <div className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-white p-4 sm:grid-cols-4">
              <input
                type="text"
                value={newAccCodigo}
                onChange={(e) => setNewAccCodigo(e.target.value)}
                placeholder="Ej. 6.01.12.01"
                className="rounded-md border border-slate-300 px-3 py-1.5 font-mono text-xs"
              />
              <input
                type="text"
                value={newAccNombre}
                onChange={(e) => setNewAccNombre(e.target.value)}
                placeholder="Nombre de la cuenta"
                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs sm:col-span-2"
              />
              <div className="flex gap-2">
                <select
                  value={newAccGrupo}
                  onChange={(e) => setNewAccGrupo(e.target.value as AccountGroup)}
                  className="flex-1 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs"
                >
                  {Object.entries(ACCOUNT_GROUP_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleAddAccount}
                  className="rounded-md bg-fiscal-700 px-3 py-1.5 text-xs font-medium text-white"
                >
                  Crear
                </button>
              </div>
            </div>
          )}

          <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-left text-[11px] font-medium text-slate-500">
                    <th className="px-4 py-2.5">Código</th>
                    <th className="px-3 py-2.5">Nombre de la cuenta</th>
                    <th className="px-3 py-2.5">Grupo</th>
                    <th className="px-3 py-2.5">Naturaleza</th>
                    <th className="px-3 py-2.5 text-right">Saldo inicial Debe</th>
                    <th className="px-4 py-2.5 text-right">Saldo inicial Haber</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredPlan.map((c) => (
                    <tr key={c.codigo} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2 font-mono text-[11px] text-fiscal-700">
                        {c.codigo}
                      </td>
                      <td className="px-3 py-2 text-slate-800">{c.nombre}</td>
                      <td className="px-3 py-2 text-slate-600">{ACCOUNT_GROUP_LABELS[c.grupo]}</td>
                      <td className="px-3 py-2 text-slate-500">
                        {c.naturaleza === 'DEUDORA' ? 'Deudora' : 'Acreedora'}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={c.saldoInicialDebe || ''}
                          placeholder="0.00"
                          onChange={(e) => handleUpdateInitialBalance(c.codigo, 'debe', e.target.value)}
                          className="w-24 rounded border border-slate-200 bg-white px-2 py-1 text-right font-mono text-xs tabular-nums focus:border-fiscal-700 focus:outline-none"
                        />
                      </td>
                      <td className="px-4 py-1.5 text-right">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={c.saldoInicialHaber || ''}
                          placeholder="0.00"
                          onChange={(e) => handleUpdateInitialBalance(c.codigo, 'haber', e.target.value)}
                          className="w-24 rounded border border-slate-200 bg-white px-2 py-1 text-right font-mono text-xs tabular-nums focus:border-fiscal-700 focus:outline-none"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* Tab 4: Conciliación bancaria */}
      {tab === 'conciliacion' && (
        <ConciliacionBancariaPanel issuer={issuer} data={data} onChange={onSaveContabilidad} />
      )}

      {/* Tab 5: Estados financieros */}
      {tab === 'estados' && (
        <EstadosFinancierosPanel
          issuer={issuer}
          data={data}
          dateFrom={dateFrom}
          dateTo={dateTo}
          onChangeParams={onSaveContabilidad}
        />
      )}

      {/* Tab 6: Control ERP, Períodos, Motor XML/ZIP, Validador ATS/F103/F104 y Bancos BD */}
      {tab === 'erp' && <ErpCompliancePanel />}

      {/* New Journal Entry Modal */}
      {entryModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-label="Nuevo asiento contable"
        >
          <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-start justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Registrar partida contable (Asiento)
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  El sistema exige partida doble cuadrada (Debe = Haber) antes de contabilizar.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEntryModalOpen(false)}
                className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              {entryError && (
                <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {entryError}
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Fecha *</label>
                  <input
                    type="date"
                    value={entryFecha}
                    onChange={(e) => setEntryFecha(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-3 py-1.5 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Tipo</label>
                  <select
                    value={entryTipo}
                    onChange={(e) => setEntryTipo(e.target.value as AsientoTipo)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                  >
                    <option value="DIARIO">Diario</option>
                    <option value="APERTURA">Apertura</option>
                    <option value="INGRESO">Ingreso</option>
                    <option value="EGRESO">Egreso</option>
                    <option value="AJUSTE">Ajuste</option>
                    <option value="CIERRE">Cierre</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Referencia</label>
                  <input
                    type="text"
                    value={entryRef}
                    onChange={(e) => setEntryRef(e.target.value)}
                    placeholder="Opcional (ej. Fact. 001-...)"
                    className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="mb-1 block text-xs font-medium text-slate-700">Glosa / Concepto *</label>
                  <input
                    type="text"
                    value={entryGlosa}
                    onChange={(e) => setEntryGlosa(e.target.value)}
                    placeholder="Ej. Pago de arriendo de oficina mes de diciembre"
                    className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800">Líneas del asiento</span>
                  <button
                    type="button"
                    onClick={() => setEntryLines((prev) => [...prev, EMPTY_LINE()])}
                    className="inline-flex items-center gap-1 text-xs font-medium text-fiscal-700 hover:underline"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Agregar línea
                  </button>
                </div>

                {entryLines.map((line, idx) => (
                  <div key={line.id} className="grid grid-cols-1 gap-2 rounded-md border border-slate-200 p-2 sm:grid-cols-12 sm:items-center">
                    <select
                      value={line.cuentaCodigo}
                      onChange={(e) =>
                        setEntryLines((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, cuentaCodigo: e.target.value } : x
                          )
                        )
                      }
                      className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs sm:col-span-5"
                    >
                      {data.planCuentas.map((c) => (
                        <option key={c.codigo} value={c.codigo}>
                          {c.codigo} · {c.nombre}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={line.descripcion || ''}
                      onChange={(e) =>
                        setEntryLines((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, descripcion: e.target.value } : x))
                        )
                      }
                      placeholder="Detalle"
                      className="rounded border border-slate-300 px-2 py-1.5 text-xs sm:col-span-2"
                    />
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={line.debe || ''}
                      placeholder="Debe"
                      onChange={(e) =>
                        setEntryLines((prev) =>
                          prev.map((x, i) =>
                            i === idx
                              ? { ...x, debe: parseFloat(e.target.value) || 0, haber: 0 }
                              : x
                          )
                        )
                      }
                      className="rounded border border-slate-300 px-2 py-1.5 text-right font-mono text-xs tabular-nums sm:col-span-2"
                    />
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={line.haber || ''}
                      placeholder="Haber"
                      onChange={(e) =>
                        setEntryLines((prev) =>
                          prev.map((x, i) =>
                            i === idx
                              ? { ...x, haber: parseFloat(e.target.value) || 0, debe: 0 }
                              : x
                          )
                        )
                      }
                      className="rounded border border-slate-300 px-2 py-1.5 text-right font-mono text-xs tabular-nums sm:col-span-2"
                    />
                    <button
                      type="button"
                      disabled={entryLines.length <= 2}
                      onClick={() => setEntryLines((prev) => prev.filter((_, i) => i !== idx))}
                      className="flex justify-center rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30 sm:col-span-1"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-slate-50 px-3 py-2 text-xs">
                  <span
                    className={`font-semibold ${
                      entryTotals.cuadrado ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {entryTotals.cuadrado
                      ? 'Asiento cuadrado ($0.00)'
                      : `Diferencia: ${formatMoney(Math.abs(entryTotals.diferencia))}`}
                  </span>
                  <div className="flex gap-4 font-mono font-semibold tabular-nums text-slate-900">
                    <span>Debe: {formatMoney(entryTotals.debe)}</span>
                    <span>Haber: {formatMoney(entryTotals.haber)}</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
              <button
                type="button"
                onClick={() => setEntryModalOpen(false)}
                className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleSaveEntry}
                className="rounded-md bg-fiscal-700 px-4 py-2 text-xs font-medium text-white hover:bg-fiscal-800"
              >
                Contabilizar asiento
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
