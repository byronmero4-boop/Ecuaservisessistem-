import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Plus,
  Users,
  X,
} from 'lucide-react';
import { formatMoney, todayISO } from '../utils/sri';
import {
  EmpleadoItem,
  RolPagoItem,
  erpGenerarRolPago,
  erpGetEmpleados,
  erpGetLaborParams,
  erpGetRolDetalle,
  erpGetRolesPago,
  erpSaveEmpleado,
} from '../utils/erpApi';

interface NominaViewProps {
  razonSocial: string;
}

export function NominaView({ razonSocial }: NominaViewProps) {
  const [tab, setTab] = useState<'empleados' | 'roles'>('empleados');
  const [empleados, setEmpleados] = useState<EmpleadoItem[]>([]);
  const [roles, setRoles] = useState<RolPagoItem[]>([]);
  const [selectedRol, setSelectedRol] = useState<RolPagoItem | null>(null);
  const [periodoClave, setPeriodoClave] = useState(todayISO().slice(0, 7));
  const [sbuVigente, setSbuVigente] = useState('470');
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Modal empleado
  const [empOpen, setEmpOpen] = useState(false);
  const [empIdent, setEmpIdent] = useState('');
  const [empNombres, setEmpNombres] = useState('');
  const [empApellidos, setEmpApellidos] = useState('');
  const [empCargo, setEmpCargo] = useState('COLABORADOR');
  const [empContrato, setEmpContrato] = useState('INDEFINIDO');
  const [empIngreso, setEmpIngreso] = useState(todayISO());
  const [empSueldo, setEmpSueldo] = useState('470');
  const [empAcumXiii, setEmpAcumXiii] = useState(true);
  const [empAcumXiv, setEmpAcumXiv] = useState(true);
  const [empAplicaFr, setEmpAplicaFr] = useState(false);
  const [empAcumFr, setEmpAcumFr] = useState(true);
  const [empBanco, setEmpBanco] = useState('');
  const [empCuenta, setEmpCuenta] = useState('');
  const [empError, setEmpError] = useState('');

  const flash = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(''), 5500);
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [eRes, rRes] = await Promise.all([erpGetEmpleados(), erpGetRolesPago()]);
      setEmpleados(eRes.items);
      setRoles(rRes.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cargar nómina.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    const anio = Number(periodoClave.slice(0, 4));
    if (!Number.isInteger(anio) || anio < 2020) return;
    let cancelled = false;
    erpGetLaborParams(anio)
      .then((res) => {
        if (!cancelled && res.item?.sbu) {
          setSbuVigente(String(res.item.sbu));
        }
      })
      .catch(() => {
        // Keep current value if backend returns 403/error (already shown by loadAll)
      });
    return () => {
      cancelled = true;
    };
  }, [periodoClave]);

  const handleSaveEmp = async () => {
    setEmpError('');
    const sueldo = Number(empSueldo.replace(',', '.'));
    if (!empIdent.trim() || !empNombres.trim() || !empApellidos.trim() || !Number.isFinite(sueldo) || sueldo <= 0) {
      setEmpError('Completa cédula/ID, nombres, apellidos y sueldo base mayor a 0.');
      return;
    }
    try {
      await erpSaveEmpleado({
        identificacion: empIdent.trim(),
        nombres: empNombres.trim(),
        apellidos: empApellidos.trim(),
        cargo: empCargo.trim(),
        tipoContrato: empContrato,
        fechaIngreso: empIngreso,
        sueldoBase: sueldo,
        acumulaXiii: empAcumXiii,
        acumulaXiv: empAcumXiv,
        aplicaFondoReserva: empAplicaFr,
        acumulaFondoReserva: empAcumFr,
        bancoNombre: empBanco.trim() || null,
        numeroCuenta: empCuenta.trim() || null,
      });
      setEmpOpen(false);
      flash('Colaborador guardado correctamente.');
      await loadAll();
    } catch (err) {
      setEmpError(err instanceof Error ? err.message : 'No se pudo guardar el colaborador.');
    }
  };

  const handleGenerateRol = async () => {
    setGenerating(true);
    setError('');
    try {
      const parsedSbu = Number(sbuVigente);
      const res = await erpGenerarRolPago({
        periodoClave,
        ...(Number.isFinite(parsedSbu) && parsedSbu > 0 ? { sbuVigente: parsedSbu } : {}),
        contabilizar: true,
      });
      setSelectedRol(res.rol);
      setTab('roles');
      flash(
        res.duplicated
          ? `El rol ${periodoClave} ya existía (idempotencia garantizada).`
          : `Rol ${periodoClave} generado y contabilizado (Asiento #${res.rol.asientoId || 'N/A'}).`
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo generar el rol.');
    } finally {
      setGenerating(false);
    }
  };

  const openRol = async (id: number) => {
    try {
      const res = await erpGetRolDetalle(id);
      setSelectedRol(res.rol);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo abrir el detalle del rol.');
    }
  };

  const exportRolCsv = (rol: RolPagoItem) => {
    const lines = [
      'Identificacion;Colaborador;Cargo;Dias;SueldoGanado;IESS_Personal;Descuentos;LiquidoRecibir;IESS_Patronal;Prov_XIII;Prov_XIV;Prov_Vacaciones;Prov_FR',
      ...(rol.detalles || []).map((d) =>
        [
          d.identificacion,
          `${d.apellidos} ${d.nombres}`,
          d.cargo,
          d.diasTrabajados,
          d.sueldoGanado.toFixed(2),
          d.aporteIessPersonal.toFixed(2),
          d.otrosDescuentos.toFixed(2),
          d.liquidoRecibir.toFixed(2),
          d.aporteIessPatronal.toFixed(2),
          d.provXiii.toFixed(2),
          d.provXiv.toFixed(2),
          d.provVacaciones.toFixed(2),
          d.provFondoReserva.toFixed(2),
        ].join(';')
      ),
    ];
    const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rol_pagos_${rol.periodoClave}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Nómina y Talento Humano (IESS Ecuador)
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Empleados, IESS personal 9.45% / patronal 12.15%, provisiones XIII, XIV, vacaciones y fondos de reserva · {razonSocial}
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setEmpIdent('');
            setEmpNombres('');
            setEmpApellidos('');
            setEmpSueldo('470');
            setEmpError('');
            setEmpOpen(true);
          }}
          className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-fiscal-800"
        >
          <Plus className="h-3.5 w-3.5" />
          Nuevo colaborador
        </button>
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

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3">
        <div className="inline-flex rounded-md bg-slate-100 p-1 text-xs">
          <button
            type="button"
            onClick={() => setTab('empleados')}
            className={`rounded px-4 py-1.5 font-medium ${tab === 'empleados' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}
          >
            Colaboradores ({empleados.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('roles')}
            className={`rounded px-4 py-1.5 font-medium ${tab === 'roles' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}
          >
            Roles de pago ({roles.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="text-slate-500">Período:</label>
          <input
            type="month"
            value={periodoClave}
            onChange={(e) => setPeriodoClave(e.target.value)}
            className="rounded-md border border-slate-300 px-2 py-1 font-mono"
          />
          <label className="text-slate-500">SBU:</label>
          <input
            type="number"
            value={sbuVigente}
            onChange={(e) => setSbuVigente(e.target.value)}
            className="w-20 rounded-md border border-slate-300 px-2 py-1 font-mono text-right"
          />
          <button
            type="button"
            disabled={generating}
            onClick={handleGenerateRol}
            className="rounded-md border border-fiscal-300 bg-fiscal-50 px-3 py-1.5 font-medium text-fiscal-700 hover:bg-fiscal-100 disabled:opacity-60"
          >
            {generating ? 'Generando...' : 'Generar rol + asiento'}
          </button>
        </div>
      </div>

      {tab === 'empleados' && (
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Identificación</th>
                  <th className="px-4 py-2.5">Colaborador</th>
                  <th className="px-4 py-2.5">Cargo / Contrato</th>
                  <th className="px-4 py-2.5">Ingreso</th>
                  <th className="px-4 py-2.5 text-center">Beneficios</th>
                  <th className="px-4 py-2.5 text-right">Sueldo base</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-400">Cargando...</td>
                  </tr>
                ) : empleados.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                      <Users className="mx-auto mb-2 h-6 w-6 text-slate-300" />
                      Registra tu primer colaborador para emitir roles de pago con cálculo IESS automático.
                    </td>
                  </tr>
                ) : (
                  empleados.map((e) => (
                    <tr key={e.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono text-slate-700">{e.identificacion}</td>
                      <td className="px-4 py-2.5 font-medium text-slate-900">
                        {e.apellidos} {e.nombres}
                        <div className="text-[10px] font-normal text-slate-400">{e.bancoNombre || 'Sin banco'} {e.numeroCuenta || ''}</div>
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">{e.cargo} · {e.tipoContrato}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-600">{e.fechaIngreso}</td>
                      <td className="px-4 py-2.5 text-center text-[11px] text-slate-600">
                        XIII {e.acumulaXiii ? 'Acum' : 'Mens'} · XIV {e.acumulaXiv ? 'Acum' : 'Mens'}
                        {e.aplicaFondoReserva ? ' · FR' : ''}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold text-slate-900">
                        {formatMoney(e.sueldoBase)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'roles' && (
        <div className="space-y-4">
          <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Período</th>
                    <th className="px-4 py-2.5 text-right">Ingresos</th>
                    <th className="px-4 py-2.5 text-right">IESS Pers.</th>
                    <th className="px-4 py-2.5 text-right">IESS Pat.</th>
                    <th className="px-4 py-2.5 text-right">Provisiones</th>
                    <th className="px-4 py-2.5 text-right">Neto a pagar</th>
                    <th className="px-4 py-2.5 text-center">Asiento</th>
                    <th className="px-4 py-2.5 text-right">Ver</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {roles.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                        Aún no existen roles de pago generados.
                      </td>
                    </tr>
                  ) : (
                    roles.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">{r.periodoClave}</td>
                        <td className="px-4 py-2.5 text-right font-mono">{formatMoney(r.totalIngresos)}</td>
                        <td className="px-4 py-2.5 text-right font-mono text-amber-700">{formatMoney(r.totalIessPersonal)}</td>
                        <td className="px-4 py-2.5 text-right font-mono text-slate-700">{formatMoney(r.totalIessPatronal)}</td>
                        <td className="px-4 py-2.5 text-right font-mono text-slate-700">{formatMoney(r.totalProvisiones)}</td>
                        <td className="px-4 py-2.5 text-right font-mono font-semibold text-emerald-700">{formatMoney(r.totalNetoPagar)}</td>
                        <td className="px-4 py-2.5 text-center font-mono text-slate-500">
                          {r.asientoId ? `#${r.asientoId}` : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => openRol(r.id)}
                            className="font-medium text-fiscal-700 hover:underline"
                          >
                            Detalle
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {selectedRol && (
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Detalle Rol {selectedRol.periodoClave} (SBU {formatMoney(selectedRol.sbuVigente)})
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Asiento contable #{selectedRol.asientoId || 'Pendiente'} · Estado {selectedRol.estado}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => exportRolCsv(selectedRol)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  Exportar CSV
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-100 text-[11px]">
                  <thead className="bg-slate-50 text-left font-semibold text-slate-500">
                    <tr>
                      <th className="px-2.5 py-2">Colaborador</th>
                      <th className="px-2.5 py-2 text-right">Días</th>
                      <th className="px-2.5 py-2 text-right">Sueldo</th>
                      <th className="px-2.5 py-2 text-right">IESS 9.45%</th>
                      <th className="px-2.5 py-2 text-right">Líquido</th>
                      <th className="px-2.5 py-2 text-right">Patr. 12.15%</th>
                      <th className="px-2.5 py-2 text-right">XIII / XIV / Vac</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(selectedRol.detalles || []).map((d) => (
                      <tr key={d.id}>
                        <td className="px-2.5 py-2 font-medium text-slate-800">{d.apellidos} {d.nombres}</td>
                        <td className="px-2.5 py-2 text-right font-mono">{d.diasTrabajados}</td>
                        <td className="px-2.5 py-2 text-right font-mono">{formatMoney(d.sueldoGanado)}</td>
                        <td className="px-2.5 py-2 text-right font-mono text-amber-700">{formatMoney(d.aporteIessPersonal)}</td>
                        <td className="px-2.5 py-2 text-right font-mono font-semibold text-emerald-700">{formatMoney(d.liquidoRecibir)}</td>
                        <td className="px-2.5 py-2 text-right font-mono">{formatMoney(d.aporteIessPatronal)}</td>
                        <td className="px-2.5 py-2 text-right font-mono text-slate-500">
                          {formatMoney(d.provXiii)} / {formatMoney(d.provXiv)} / {formatMoney(d.provVacaciones)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {empOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-start justify-between border-b border-slate-200 px-5 py-4">
              <h2 className="text-sm font-semibold text-slate-900">Registrar colaborador</h2>
              <button type="button" onClick={() => setEmpOpen(false)} className="rounded p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 px-5 py-4 text-xs">
              {empError && <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-red-700">{empError}</div>}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Cédula / ID</label>
                  <input value={empIdent} onChange={(e) => setEmpIdent(e.target.value)} className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono" />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Fecha ingreso</label>
                  <input type="date" value={empIngreso} onChange={(e) => setEmpIngreso(e.target.value)} className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Nombres</label>
                  <input value={empNombres} onChange={(e) => setEmpNombres(e.target.value)} className="w-full rounded-md border border-slate-300 px-2.5 py-1.5" />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Apellidos</label>
                  <input value={empApellidos} onChange={(e) => setEmpApellidos(e.target.value)} className="w-full rounded-md border border-slate-300 px-2.5 py-1.5" />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Cargo</label>
                  <input value={empCargo} onChange={(e) => setEmpCargo(e.target.value)} className="w-full rounded-md border border-slate-300 px-2 py-1.5" />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Contrato</label>
                  <select value={empContrato} onChange={(e) => setEmpContrato(e.target.value)} className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5">
                    <option value="INDEFINIDO">Indefinido</option>
                    <option value="EVENTUAL">Eventual</option>
                    <option value="OCASIONAL">Ocasional</option>
                    <option value="PASANTIA">Pasantía</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Sueldo USD</label>
                  <input type="number" step="0.01" value={empSueldo} onChange={(e) => setEmpSueldo(e.target.value)} className="w-full rounded-md border border-slate-300 px-2 py-1.5 font-mono text-right" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <input placeholder="Banco (opcional)" value={empBanco} onChange={(e) => setEmpBanco(e.target.value)} className="rounded-md border border-slate-300 px-2.5 py-1.5" />
                <input placeholder="Número cuenta (opcional)" value={empCuenta} onChange={(e) => setEmpCuenta(e.target.value)} className="rounded-md border border-slate-300 px-2.5 py-1.5 font-mono" />
              </div>
              <div className="flex flex-wrap gap-4 pt-1 text-[11px] text-slate-700">
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={empAcumXiii} onChange={(e) => setEmpAcumXiii(e.target.checked)} />
                  Acumula XIII
                </label>
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={empAcumXiv} onChange={(e) => setEmpAcumXiv(e.target.checked)} />
                  Acumula XIV
                </label>
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={empAplicaFr} onChange={(e) => setEmpAplicaFr(e.target.checked)} />
                  Aplica Fondos Reserva
                </label>
                {empAplicaFr && (
                  <label className="flex items-center gap-1.5">
                    <input type="checkbox" checked={empAcumFr} onChange={(e) => setEmpAcumFr(e.target.checked)} />
                    Acumula FR en IESS
                  </label>
                )}
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3">
              <button type="button" onClick={() => setEmpOpen(false)} className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700">
                Cancelar
              </button>
              <button type="button" onClick={handleSaveEmp} className="rounded-md bg-fiscal-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-fiscal-800">
                Guardar colaborador
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
