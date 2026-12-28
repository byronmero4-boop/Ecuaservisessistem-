import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  FileCheck2,
  History,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Truck,
  UserPlus,
  Users,
} from 'lucide-react';
import { IssuerConfig } from '../types/sri';
import {
  AuditLogItem,
  P12PublicMetaResponse,
  RucMemberItem,
  RucMembershipRole,
  SriJobItem,
  SriSecuencialItem,
  addMember,
  createGuiaApi,
  createRetencionApi,
  deleteMemberApi,
  fetchP12PublicMeta,
  listAuditLogsApi,
  listGuiasApi,
  listMembers,
  listRetencionesApi,
  listSecuencialesApi,
  listSriJobsApi,
  retrySriJobApi,
  revokeAllSessionsApi,
  rotateSessionApi,
  updateMemberStatus,
} from '../utils/cloudApi';

type PanelTab = 'members' | 'sri' | 'docs0607' | 'audit';

interface EnterpriseAdminPanelProps {
  issuer: IssuerConfig;
}

const ROLE_LABELS: Record<RucMembershipRole, string> = {
  OWNER: 'Propietario',
  ADMIN: 'Administrador',
  ACCOUNTANT: 'Contador',
  OPERATOR: 'Digitador',
};

const DOC_LABELS: Record<string, string> = {
  '01': 'Factura',
  '03': 'Liq. compra',
  '04': 'Nota crédito',
  '05': 'Nota débito',
  '06': 'Guía remisión',
  '07': 'Retención',
};

export function EnterpriseAdminPanel({ issuer }: EnterpriseAdminPanelProps) {
  const ruc = issuer.ruc.replace(/\D/g, '');
  const [tab, setTab] = useState<PanelTab>('members');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);

  // Data states
  const [members, setMembers] = useState<RucMemberItem[]>([]);
  const [secuenciales, setSecuenciales] = useState<SriSecuencialItem[]>([]);
  const [sriJobs, setSriJobs] = useState<SriJobItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [p12Meta, setP12Meta] = useState<P12PublicMetaResponse | null>(null);
  const [retenciones, setRetenciones] = useState<
    Awaited<ReturnType<typeof listRetencionesApi>>
  >([]);
  const [guias, setGuias] = useState<Awaited<ReturnType<typeof listGuiasApi>>>([]);

  // Member form
  const [mEmail, setMEmail] = useState('');
  const [mName, setMName] = useState('');
  const [mRole, setMRole] = useState<Exclude<RucMembershipRole, 'OWNER'>>('ACCOUNTANT');
  const [mPassword, setMPassword] = useState('');

  // Quick Retención (07) form
  const [rSujetoId, setRSujetoId] = useState('');
  const [rSujetoNombre, setRSujetoNombre] = useState('');
  const [rDocSustento, setRDocSustento] = useState('001-001-000000001');
  const [rImpuesto, setRImpuesto] = useState<'1' | '2' | '6'>('1');
  const [rCodigo, setRCodigo] = useState('312');
  const [rBase, setRBase] = useState('100');
  const [rPorc, setRPorc] = useState('1.75');

  // Quick Guía (06) form
  const [gTranspId, setGTranspId] = useState('');
  const [gTranspNombre, setGTranspNombre] = useState('');
  const [gPlaca, setGPlaca] = useState('');
  const [gDestId, setGDestId] = useState('');
  const [gDestNombre, setGDestNombre] = useState('');
  const [gDestDir, setGDestDir] = useState('');
  const [gMotivo, setGMotivo] = useState('VENTA DE MERCADERÍA');
  const [gItemDesc, setGItemDesc] = useState('');
  const [gItemCant, setGItemCant] = useState('1');

  const flashNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(''), 3500);
  };

  const loadTabData = useCallback(
    async (active: PanelTab) => {
      if (ruc.length !== 13) return;
      setError('');
      setLoading(true);
      try {
        if (active === 'members') {
          setMembers(await listMembers(ruc));
        } else if (active === 'sri') {
          const [sec, jobs] = await Promise.all([
            listSecuencialesApi(ruc),
            listSriJobsApi(ruc),
          ]);
          setSecuenciales(sec);
          setSriJobs(jobs);
        } else if (active === 'docs0607') {
          const [ret, gs] = await Promise.all([listRetencionesApi(ruc), listGuiasApi(ruc)]);
          setRetenciones(ret);
          setGuias(gs);
        } else if (active === 'audit') {
          const [logs, meta] = await Promise.all([
            listAuditLogsApi(ruc),
            fetchP12PublicMeta(ruc),
          ]);
          setAuditLogs(logs);
          setP12Meta(meta);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'No se pudo cargar la sección.');
      } finally {
        setLoading(false);
      }
    },
    [ruc]
  );

  useEffect(() => {
    void loadTabData(tab);
  }, [tab, loadTabData]);

  const handleAddMember = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await addMember(ruc, {
        email: mEmail,
        displayName: mName,
        role: mRole,
        password: mPassword,
      });
      setMEmail('');
      setMName('');
      setMPassword('');
      flashNotice('Colaborador agregado con acceso inmediato.');
      await loadTabData('members');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo agregar al colaborador.');
    }
  };

  const handleToggleMember = async (item: RucMemberItem) => {
    setError('');
    try {
      await updateMemberStatus(ruc, item.id, {
        estado: item.estado === 'ACTIVO' ? 'SUSPENDIDO' : 'ACTIVO',
      });
      flashNotice('Estado del colaborador actualizado.');
      await loadTabData('members');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar el estado.');
    }
  };

  const handleDeleteMember = async (item: RucMemberItem) => {
    setError('');
    try {
      await deleteMemberApi(ruc, item.id);
      flashNotice('Acceso eliminado.');
      await loadTabData('members');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar el acceso.');
    }
  };

  const handleCreateRetencion = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const today = new Date().toISOString().slice(0, 10);
      await createRetencionApi(ruc, {
        estab: issuer.establecimiento || '001',
        ptoEmi: issuer.puntoEmision || '001',
        ambiente: issuer.ambiente,
        fechaEmision: today,
        identificacionSujeto: rSujetoId,
        razonSocialSujeto: rSujetoNombre,
        codDocSustento: '01',
        numDocSustento: rDocSustento,
        fechaEmisionSustento: today,
        detalles: [
          {
            codigoImpuesto: rImpuesto,
            codigoRetencion: rCodigo,
            baseImponible: Number(rBase) || 0,
            porcentajeRetener: Number(rPorc) || 0,
          },
        ],
      });
      setRSujetoId('');
      setRSujetoNombre('');
      flashNotice('Retención (07) registrada con secuencial atómico y encolada para el SRI.');
      await loadTabData('docs0607');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo emitir la retención.');
    }
  };

  const handleCreateGuia = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const today = new Date().toISOString().slice(0, 10);
      await createGuiaApi(ruc, {
        estab: issuer.establecimiento || '001',
        ptoEmi: issuer.puntoEmision || '001',
        ambiente: issuer.ambiente,
        dirPartida: issuer.dirEstablecimiento || issuer.dirMatriz || 'MATRIZ',
        razonSocialTransp: gTranspNombre,
        tipoIdTransp: gTranspId.replace(/\D/g, '').length === 13 ? '04' : '05',
        idTransportista: gTranspId,
        placa: gPlaca,
        fechaIniTransporte: today,
        fechaFinTransporte: today,
        identificacionDest: gDestId,
        razonSocialDest: gDestNombre,
        dirDestinatario: gDestDir,
        motivoTraslado: gMotivo,
        detalles: [
          {
            codigoInterno: 'ITEM-01',
            descripcion: gItemDesc || 'MERCADERÍA',
            cantidad: Number(gItemCant) || 1,
          },
        ],
      });
      setGTranspId('');
      setGTranspNombre('');
      setGPlaca('');
      setGDestId('');
      setGDestNombre('');
      setGDestDir('');
      setGItemDesc('');
      flashNotice('Guía de remisión (06) creada con secuencial atómico y encolada para el SRI.');
      await loadTabData('docs0607');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo emitir la guía.');
    }
  };

  return (
    <section className="rounded-lg border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <ShieldCheck className="h-4 w-4 text-fiscal-700" />
            Equipo, control SRI, retenciones/guías y auditoría
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Gestiona permisos de contadores y digitadores, secuenciales atómicos, cola de envío SRI,
            comprobantes 06/07 y registro de auditoría en PostgreSQL.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadTabData(tab)}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Actualizar
        </button>
      </div>

      <div className="mt-4 flex flex-wrap gap-1 border-b border-slate-200">
        {(
          [
            { id: 'members', label: 'Usuarios y roles', icon: Users },
            { id: 'sri', label: 'Secuenciales y cola SRI', icon: KeyRound },
            { id: 'docs0607', label: 'Retenciones (07) y Guías (06)', icon: FileCheck2 },
            { id: 'audit', label: 'Auditoría y seguridad', icon: History },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`-mb-px inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition-colors ${
                active
                  ? 'border-fiscal-700 text-fiscal-700'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {error && (
        <div className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </div>
      )}
      {notice && (
        <div className="mt-3 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          {notice}
        </div>
      )}

      {/* TAB 1: MEMBERS / RBAC */}
      {tab === 'members' && (
        <div className="mt-4 space-y-4">
          <form
            onSubmit={handleAddMember}
            className="grid grid-cols-1 gap-2 rounded-md border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2 lg:grid-cols-5"
          >
            <input
              type="email"
              required
              value={mEmail}
              onChange={(e) => setMEmail(e.target.value)}
              placeholder="correo@contador.ec"
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <input
              type="text"
              value={mName}
              onChange={(e) => setMName(e.target.value)}
              placeholder="Nombre completo"
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <select
              value={mRole}
              onChange={(e) => setMRole(e.target.value as Exclude<RucMembershipRole, 'OWNER'>)}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="ACCOUNTANT">Contador</option>
              <option value="ADMIN">Administrador</option>
              <option value="OPERATOR">Digitador</option>
            </select>
            <input
              type="password"
              required
              minLength={8}
              value={mPassword}
              onChange={(e) => setMPassword(e.target.value)}
              placeholder="Clave inicial (8+)"
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 rounded-md bg-fiscal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-fiscal-800"
            >
              <UserPlus className="h-3.5 w-3.5" />
              Agregar
            </button>
          </form>

          <div className="overflow-x-auto rounded-md border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Usuario</th>
                  <th className="px-3 py-2 font-medium">Correo</th>
                  <th className="px-3 py-2 font-medium">Rol</th>
                  <th className="px-3 py-2 font-medium">Estado</th>
                  <th className="px-3 py-2 text-right font-medium">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {members.map((m) => (
                  <tr key={m.id}>
                    <td className="px-3 py-2 font-medium text-slate-800">
                      {m.displayName || '—'}
                    </td>
                    <td className="px-3 py-2 text-slate-600">{m.email}</td>
                    <td className="px-3 py-2 font-medium text-slate-700">
                      {ROLE_LABELS[m.role]}
                    </td>
                    <td className="px-3 py-2 text-slate-600">{m.estado}</td>
                    <td className="px-3 py-2 text-right">
                      {m.role === 'OWNER' ? (
                        <span className="text-[11px] text-slate-400">Titular</span>
                      ) : (
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleToggleMember(m)}
                            className="text-[11px] font-medium text-fiscal-700 hover:underline"
                          >
                            {m.estado === 'ACTIVO' ? 'Suspender' : 'Activar'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteMember(m)}
                            className="text-red-600 hover:text-red-700"
                            title="Eliminar acceso"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
                {members.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-3 py-4 text-center text-slate-400">
                      Sin colaboradores cargados todavía.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: SECUENCIALES & COLA SRI */}
      {tab === 'sri' && (
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div>
            <h3 className="mb-2 text-xs font-semibold text-slate-800">
              Secuenciales atómicos por serie y ambiente
            </h3>
            <div className="overflow-x-auto rounded-md border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-3 py-2 font-medium">Tipo</th>
                    <th className="px-3 py-2 font-medium">Serie</th>
                    <th className="px-3 py-2 font-medium">Ambiente</th>
                    <th className="px-3 py-2 text-right font-medium">Último</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {secuenciales.map((s) => (
                    <tr key={s.id}>
                      <td className="px-3 py-2 font-medium text-slate-800">
                        {s.tipoDocumento} · {DOC_LABELS[s.tipoDocumento] || 'Doc'}
                      </td>
                      <td className="px-3 py-2 font-mono text-slate-600">
                        {s.estab}-{s.ptoEmi}
                      </td>
                      <td className="px-3 py-2 text-slate-600">
                        {s.ambiente === '2' ? 'Producción' : 'Pruebas'}
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-semibold text-slate-900">
                        {String(s.ultimoSecuencial).padStart(9, '0')}
                      </td>
                    </tr>
                  ))}
                  {secuenciales.length === 0 && (
                    <tr>
                      <td colSpan={4} className="px-3 py-4 text-center text-slate-400">
                        Aún no se han reservado secuenciales.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div>
            <h3 className="mb-2 text-xs font-semibold text-slate-800">
              Cola de reintentos SRI
            </h3>
            <div className="overflow-x-auto rounded-md border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-3 py-2 font-medium">Tipo</th>
                    <th className="px-3 py-2 font-medium">Estado</th>
                    <th className="px-3 py-2 font-medium">Intentos</th>
                    <th className="px-3 py-2 text-right font-medium">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {sriJobs.map((j) => (
                    <tr key={j.id}>
                      <td className="px-3 py-2 text-slate-800">
                        <div className="font-medium">{j.entidadTipo}</div>
                        <div className="font-mono text-[10px] text-slate-400">
                          {j.claveAcceso.slice(0, 18)}…
                        </div>
                      </td>
                      <td className="px-3 py-2 font-medium text-slate-700">{j.estado}</td>
                      <td className="px-3 py-2 text-slate-600">
                        {j.intentos}/{j.maxIntentos}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {['RETRYING', 'DEAD_LETTER', 'PENDING'].includes(j.estado) ? (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const res = await retrySriJobApi(ruc, j.id);
                                if (res.transmitResult?.error) {
                                  setError(res.transmitResult.error);
                                } else if (res.transmitResult?.estadoSri) {
                                  flashNotice(`Respuesta SRI: ${res.transmitResult.estadoSri}.`);
                                } else {
                                  flashNotice('Trabajo reencolado.');
                                }
                              } catch (err) {
                                setError(
                                  err instanceof Error ? err.message : 'No se pudo reintentar.'
                                );
                              }
                              await loadTabData('sri');
                            }}
                            className="text-[11px] font-medium text-fiscal-700 hover:underline"
                          >
                            Reintentar
                          </button>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  ))}
                  {sriJobs.length === 0 && (
                    <tr>
                      <td colSpan={4} className="px-3 py-4 text-center text-slate-400">
                        No hay trabajos en la cola SRI.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: RETENCIONES (07) & GUÍAS (06) */}
      {tab === 'docs0607' && (
        <div className="mt-4 grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="space-y-3">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
              <FileCheck2 className="h-3.5 w-3.5 text-fiscal-700" />
              Emitir retención (07)
            </h3>
            <form
              onSubmit={handleCreateRetencion}
              className="grid grid-cols-2 gap-2 rounded-md border border-slate-200 bg-slate-50 p-3"
            >
              <input
                required
                value={rSujetoId}
                onChange={(e) => setRSujetoId(e.target.value)}
                placeholder="RUC/CI proveedor"
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
              <input
                required
                value={rSujetoNombre}
                onChange={(e) => setRSujetoNombre(e.target.value)}
                placeholder="Razón social"
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
              <input
                required
                value={rDocSustento}
                onChange={(e) => setRDocSustento(e.target.value)}
                placeholder="001-001-000000001"
                className="col-span-2 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
              />
              <select
                value={rImpuesto}
                onChange={(e) => setRImpuesto(e.target.value as '1' | '2' | '6')}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="1">1 · Renta</option>
                <option value="2">2 · IVA</option>
                <option value="6">6 · ISD</option>
              </select>
              <input
                required
                value={rCodigo}
                onChange={(e) => setRCodigo(e.target.value)}
                placeholder="Código (312, 303, 9...)"
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
              />
              <input
                required
                type="number"
                step="0.01"
                value={rBase}
                onChange={(e) => setRBase(e.target.value)}
                placeholder="Base USD"
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs tabular-nums"
              />
              <input
                required
                type="number"
                step="0.01"
                value={rPorc}
                onChange={(e) => setRPorc(e.target.value)}
                placeholder="% Retención"
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs tabular-nums"
              />
              <button
                type="submit"
                className="col-span-2 rounded-md bg-fiscal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-fiscal-800"
              >
                Emitir y encolar retención 07
              </button>
            </form>
            <div className="max-h-52 overflow-auto rounded-md border border-slate-200">
              <table className="w-full text-left text-xs tabular-nums">
                <thead className="bg-slate-50 text-[11px] text-slate-500">
                  <tr>
                    <th className="px-2.5 py-1.5 font-medium">Dir.</th>
                    <th className="px-2.5 py-1.5 font-medium">Cód.</th>
                    <th className="px-2.5 py-1.5 font-medium">Sustento</th>
                    <th className="px-2.5 py-1.5 text-right font-medium">Retenido</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {retenciones.map((r) => (
                    <tr key={r.id}>
                      <td className="px-2.5 py-1.5 text-slate-600">{r.direccion}</td>
                      <td className="px-2.5 py-1.5 font-mono">
                        {r.codigoImpuesto}/{r.codigoRetencion}
                      </td>
                      <td className="px-2.5 py-1.5 font-mono text-slate-600">
                        {r.numDocSustento || '—'}
                      </td>
                      <td className="px-2.5 py-1.5 text-right font-semibold text-slate-900">
                        ${r.valorRetenido.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                  {retenciones.length === 0 && (
                    <tr>
                      <td colSpan={4} className="px-2.5 py-3 text-center text-slate-400">
                        Sin retenciones registradas.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="space-y-3">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
              <Truck className="h-3.5 w-3.5 text-fiscal-700" />
              Emitir guía de remisión (06)
            </h3>
            <form
              onSubmit={handleCreateGuia}
              className="grid grid-cols-2 gap-2 rounded-md border border-slate-200 bg-slate-50 p-3"
            >
              <input
                required
                value={gTranspId}
                onChange={(e) => setGTranspId(e.target.value)}
                placeholder="RUC/CI transportista"
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
              <input
                required
                value={gTranspNombre}
                onChange={(e) => setGTranspNombre(e.target.value)}
                placeholder="Nombre transportista"
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
              <input
                required
                value={gPlaca}
                onChange={(e) => setGPlaca(e.target.value)}
                placeholder="Placa (ej. GBA-1234)"
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs uppercase"
              />
              <input
                required
                value={gMotivo}
                onChange={(e) => setGMotivo(e.target.value)}
                placeholder="Motivo traslado"
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
              <input
                required
                value={gDestId}
                onChange={(e) => setGDestId(e.target.value)}
                placeholder="RUC/CI destinatario"
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
              <input
                required
                value={gDestNombre}
                onChange={(e) => setGDestNombre(e.target.value)}
                placeholder="Destinatario"
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
              <input
                required
                value={gDestDir}
                onChange={(e) => setGDestDir(e.target.value)}
                placeholder="Dirección destino"
                className="col-span-2 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
              <input
                required
                value={gItemDesc}
                onChange={(e) => setGItemDesc(e.target.value)}
                placeholder="Mercadería / descripción"
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
              <input
                required
                type="number"
                step="0.01"
                value={gItemCant}
                onChange={(e) => setGItemCant(e.target.value)}
                placeholder="Cantidad"
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs tabular-nums"
              />
              <button
                type="submit"
                className="col-span-2 rounded-md bg-fiscal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-fiscal-800"
              >
                Emitir y encolar guía 06
              </button>
            </form>
            <div className="max-h-52 overflow-auto rounded-md border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[11px] text-slate-500">
                  <tr>
                    <th className="px-2.5 py-1.5 font-medium">Número</th>
                    <th className="px-2.5 py-1.5 font-medium">Placa</th>
                    <th className="px-2.5 py-1.5 font-medium">Destinatario</th>
                    <th className="px-2.5 py-1.5 font-medium">Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {guias.map((g) => (
                    <tr key={g.id}>
                      <td className="px-2.5 py-1.5 font-mono text-slate-800">
                        {g.numeroCompleto}
                      </td>
                      <td className="px-2.5 py-1.5 font-mono text-slate-600">{g.placa}</td>
                      <td className="px-2.5 py-1.5 text-slate-700">{g.razonSocialDest}</td>
                      <td className="px-2.5 py-1.5 text-slate-600">{g.estadoSri}</td>
                    </tr>
                  ))}
                  {guias.length === 0 && (
                    <tr>
                      <td colSpan={4} className="px-2.5 py-3 text-center text-slate-400">
                        Sin guías de remisión emitidas.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: AUDIT & SECURITY */}
      {tab === 'audit' && (
        <div className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-3 rounded-md border border-slate-200 bg-slate-50 p-3.5 text-xs sm:grid-cols-4">
            <div>
              <div className="text-[11px] text-slate-500">Sesiones activas</div>
              <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900">
                {p12Meta?.activeSessions ?? 0}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Versión llave bóveda (.p12)</div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900">
                {p12Meta?.metadata?.kmsKeyVersion || '—'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Vencimiento certificado</div>
              <div className="mt-0.5 font-mono text-xs font-medium text-slate-800">
                {p12Meta?.metadata?.certNotAfter
                  ? new Date(p12Meta.metadata.certNotAfter).toLocaleDateString('es-EC')
                  : 'Sin .p12'}
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await rotateSessionApi();
                    flashNotice('Token de sesión rotado correctamente.');
                  } catch (err) {
                    setError(err instanceof Error ? err.message : 'No se pudo rotar la sesión.');
                  }
                }}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
              >
                Rotar sesión
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await revokeAllSessionsApi();
                    flashNotice('Se cerraron todas las sesiones activas.');
                  } catch (err) {
                    setError(err instanceof Error ? err.message : 'No se pudieron revocar.');
                  }
                }}
                className="rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] font-medium text-red-700 hover:bg-red-100"
              >
                Revocar todas
              </button>
            </div>
          </div>

          <div className="max-h-72 overflow-auto rounded-md border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Fecha</th>
                  <th className="px-3 py-2 font-medium">Acción</th>
                  <th className="px-3 py-2 font-medium">Tabla</th>
                  <th className="px-3 py-2 font-medium">Usuario</th>
                  <th className="px-3 py-2 font-medium">IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="whitespace-nowrap px-3 py-1.5 font-mono text-[11px] text-slate-600">
                      {new Date(log.createdAt).toLocaleString('es-EC')}
                    </td>
                    <td className="px-3 py-1.5 font-medium text-slate-800">{log.accion}</td>
                    <td className="px-3 py-1.5 font-mono text-slate-600">{log.tabla}</td>
                    <td className="px-3 py-1.5 text-slate-600">
                      {log.actorEmail || log.actorName || 'Sistema'}
                    </td>
                    <td className="px-3 py-1.5 font-mono text-[11px] text-slate-400">
                      {log.ipAddress || '—'}
                    </td>
                  </tr>
                ))}
                {auditLogs.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-3 py-4 text-center text-slate-400">
                      Aún no hay eventos registrados.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
