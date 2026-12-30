import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Building2,
  Check,
  CheckCheck,
  CheckCircle2,
  Clock,
  Eye,
  FileText,
  KeyRound,
  Landmark,
  LifeBuoy,
  Loader2,
  LogOut,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Save,
  ScrollText,
  Search,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Users,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import {
  BillingCycle,
  PLAN_ADDON_PRICES,
  PLAN_CATALOG,
  PLAN_MODULE_KEYS,
  PLAN_MODULE_LABELS,
  PLAN_ORDER,
  PlanId,
  PlanModules,
  SUBSCRIPTION_STATUS_META,
  SubscriptionStatus,
  TRIAL_DAYS_DEFAULT,
  computeFutureDateISO,
  computeSuggestedPrice,
  todayISODate,
} from '../types/plans';
import {
  AdminLaborParamItem,
  GlobalAuditLogsResponse,
  PaymentBankAccount,
  PlatformAdminStatusResponse,
  PlatformCompanyDiagnostics,
  PlatformCompanyItem,
  PlatformOverviewResponse,
  PlatformUserItem,
  SupportTicketItem,
  approveAdminActivationTicketApi,
  clearMemoryAdminSession,
  deleteUnusedUserAdminApi,
  getAdminGlobalAuditLogsApi,
  getAdminTicketProofApi,
  getCompanyDiagnosticsApi,
  getPlatformAdminStatusApi,
  getPlatformOverviewApi,
  listAdminBankAccountsApi,
  listAdminLaborParamsApi,
  listAdminSupportTicketsApi,
  loginPlatformAdminApi,
  logoutPlatformAdminApi,
  resetCompanyOwnerPasswordAdminApi,
  retryFailedSriJobsAdminApi,
  revokeCompanySessionsAdminApi,
  saveAdminBankAccountsApi,
  saveAdminLaborParamApi,
  setupPlatformAdminApi,
  updateAdminSupportTicketApi,
  updateCompanyPlanApi,
  updateUserPlanApi,
} from '../utils/cloudApi';
import {
  getReadTicketVersions,
  isTicketUnreadForAdmin,
  markAllTicketsRead,
  markTicketRead,
} from '../utils/supportReadState';
import { PlatformBackupPanel } from './PlatformBackupPanel';

interface PlatformAdminViewProps {
  onBack: () => void;
}

type AdminTab = 'empresas' | 'usuarios' | 'soporte' | 'auditoria';

const TICKET_STATUS_META: Record<SupportTicketItem['estado'], { label: string; cls: string }> = {
  ABIERTO: { label: 'Abierto', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  EN_PROCESO: { label: 'En proceso', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
  RESUELTO: { label: 'Resuelto', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  CANCELADO: { label: 'Cancelado', cls: 'bg-slate-100 text-slate-600 border-slate-300' },
};

const TICKET_CAT_LABELS: Record<SupportTicketItem['categoria'], string> = {
  SOLICITUD_CUENTA: 'Solicitud de cuenta',
  ACCESO: 'Acceso / Clave',
  FACTURACION_SRI: 'Facturación SRI',
  PAGO_PLAN: 'Pago / Plan',
  FALLO_SISTEMA: 'Fallo sistema',
  CONSULTA: 'Consulta',
};

function formatBankAccountsNotification(accounts: PaymentBankAccount[]): string {
  const lines = [
    'Datos bancarios para pago de plan (todos los planes incluyen IVA):',
    '',
    ...accounts.map((a, idx) => {
      const parts = [
        `${idx + 1}. ${a.banco} (${a.tipoCuenta})`,
        `N.º cuenta: ${a.numeroCuenta}`,
        `Titular: ${a.titular}`,
        a.identificacion ? `CI/RUC: ${a.identificacion}` : '',
        a.correo ? `Correo: ${a.correo}` : '',
      ].filter(Boolean);
      return parts.join(' · ');
    }),
    '',
    'Luego de transferir, sube tu comprobante en la pestaña "Comprobante" para validar y activar tu plan.',
  ];
  return lines.join('\n');
}

function fmtUsd(value: number): string {
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtShortDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('es-EC', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function PlatformAdminView({ onBack }: PlatformAdminViewProps) {
  const [statusLoading, setStatusLoading] = useState(true);
  const [adminStatus, setAdminStatus] = useState<PlatformAdminStatusResponse | null>(null);
  const [adminEmail, setAdminEmail] = useState<string | null>(null);

  // Auth form
  const [formEmail, setFormEmail] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const [formConfirm, setFormConfirm] = useState('');
  const [authError, setAuthError] = useState('');
  const [authLoading, setAuthLoading] = useState(false);

  // Panel data
  const [activeTab, setActiveTab] = useState<AdminTab>('empresas');
  const [overview, setOverview] = useState<PlatformOverviewResponse | null>(null);
  const [tickets, setTickets] = useState<SupportTicketItem[]>([]);
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState('');
  const [toast, setToast] = useState('');

  // Filters
  const [search, setSearch] = useState('');
  const [planFilter, setPlanFilter] = useState<'ALL' | PlanId>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | SubscriptionStatus>('ALL');

  // Plan & Module editor modal (supports either a company OR a standalone user/contador)
  const [editingCompany, setEditingCompany] = useState<PlatformCompanyItem | null>(null);
  const [editingUser, setEditingUser] = useState<PlatformUserItem | null>(null);
  const [editPlanId, setEditPlanId] = useState<PlanId>('NEGOCIO');
  const [editCiclo, setEditCiclo] = useState<BillingCycle>('MENSUAL');
  const [editEstado, setEditEstado] = useState<SubscriptionStatus>('ACTIVO');
  const [editTarifa, setEditTarifa] = useState('');
  const [editFechaVenc, setEditFechaVenc] = useState('');
  const [editFechaFinPrueba, setEditFechaFinPrueba] = useState('');
  const [editMotivo, setEditMotivo] = useState('');
  const [editNotas, setEditNotas] = useState('');
  const [editAddonInv, setEditAddonInv] = useState(false);
  const [editAddonCont, setEditAddonCont] = useState(false);
  const [editMaxRucs, setEditMaxRucs] = useState('5');
  const [editModules, setEditModules] = useState<PlanModules>(PLAN_CATALOG.NEGOCIO.defaultModules);
  const [savingPlan, setSavingPlan] = useState(false);
  const [planModalError, setPlanModalError] = useState('');
  const [deleteTargetUser, setDeleteTargetUser] = useState<PlatformUserItem | null>(null);
  const [deleteUserError, setDeleteUserError] = useState('');
  const [deletingUserId, setDeletingUserId] = useState<number | null>(null);

  // Diagnostics & Tech Support modal
  const [diagCompany, setDiagCompany] = useState<PlatformCompanyItem | null>(null);
  const [diagnostics, setDiagnostics] = useState<PlatformCompanyDiagnostics | null>(null);
  const [diagLoading, setDiagLoading] = useState(false);
  const [tempPassword, setTempPassword] = useState('');
  const [supportActionLoading, setSupportActionLoading] = useState(false);

  // Ticket reply draft map & proof viewer modal
  const [ticketReplies, setTicketReplies] = useState<Record<number, string>>({});
  const [ticketErrors, setTicketErrors] = useState<Record<number, string>>({});
  const [updatingTicketId, setUpdatingTicketId] = useState<number | null>(null);
  const [approvingTicketId, setApprovingTicketId] = useState<number | null>(null);
  const [proofLoadingId, setProofLoadingId] = useState<number | null>(null);
  const [viewingProof, setViewingProof] = useState<{
    ticketId: number;
    fileName: string;
    mimeType: string;
    dataUrl: string;
  } | null>(null);

  // Payment bank accounts management & multi-account notification sender
  const [bankAccounts, setBankAccounts] = useState<PaymentBankAccount[]>([]);
  const [savingBanks, setSavingBanks] = useState(false);
  const [bankError, setBankError] = useState('');
  const [bankPickerTicketId, setBankPickerTicketId] = useState<number | null>(null);
  const [selectedBankIds, setSelectedBankIds] = useState<string[]>([]);
  const [ticketFilter, setTicketFilter] = useState<'ALL' | 'ACTIVAS' | 'RESUELTAS' | 'CANCELADAS'>('ALL');
  const [adminReadMap, setAdminReadMap] = useState<Record<number, string>>(() =>
    getReadTicketVersions('admin')
  );

  // Global audit log & Ecuador labor parameters (SBU/IESS)
  const [auditFilter, setAuditFilter] = useState<'ALL' | 'OPERATIVOS' | 'HUERFANOS'>('ALL');
  const [globalAudit, setGlobalAudit] = useState<GlobalAuditLogsResponse | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState('');
  const [laborParams, setLaborParams] = useState<AdminLaborParamItem[]>([]);
  const [laborLoading, setLaborLoading] = useState(false);
  const [laborError, setLaborError] = useState('');
  const [laborSaving, setLaborSaving] = useState(false);
  const [laborDraft, setLaborDraft] = useState({
    anio: '2026',
    sbu: '470.00',
    pctIessPersonal: '9.45',
    pctIessPatronal: '12.15',
    pctFondoReserva: '8.333',
    pctProvXiii: '8.333',
    pctProvVacaciones: '4.167',
    vigenteDesde: '2026-01-01',
    fuenteOficial: '',
  });

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? '' : curr)), 4000);
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const st = await getPlatformAdminStatusApi();
        if (!cancelled) {
          setAdminStatus(st);
          if (st.emailHint) setFormEmail(st.emailHint);
        }
      } catch (err) {
        if (!cancelled) {
          setAuthError(err instanceof Error ? err.message : 'No se pudo consultar el panel.');
        }
      } finally {
        if (!cancelled) setStatusLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const loadAll = useCallback(async () => {
    setDataLoading(true);
    setDataError('');
    try {
      const [ovRes, tksRes, banksRes] = await Promise.allSettled([
        getPlatformOverviewApi(),
        listAdminSupportTicketsApi(),
        listAdminBankAccountsApi(),
      ]);
      const errors: string[] = [];
      let authExpired = false;

      if (ovRes.status === 'fulfilled') {
        setOverview(ovRes.value);
      } else {
        const msg =
          ovRes.reason instanceof Error
            ? ovRes.reason.message
            : 'No se pudo cargar el resumen de usuarios y empresas.';
        errors.push(msg);
        if (msg.toLowerCase().includes('expirad') || msg.toLowerCase().includes('requerida')) {
          authExpired = true;
        }
      }

      if (tksRes.status === 'fulfilled') {
        setTickets(tksRes.value);
      } else {
        const msg =
          tksRes.reason instanceof Error
            ? tksRes.reason.message
            : 'No se pudieron cargar los tickets de soporte.';
        errors.push(msg);
        if (msg.toLowerCase().includes('expirad') || msg.toLowerCase().includes('requerida')) {
          authExpired = true;
        }
      }

      if (banksRes.status === 'fulfilled') {
        setBankAccounts(banksRes.value);
      }

      if (errors.length > 0) {
        setDataError(errors.join(' · '));
      }
      if (authExpired) {
        clearMemoryAdminSession();
        setAdminEmail(null);
      }
    } finally {
      setDataLoading(false);
    }
  }, []);

  const loadGlobalAudit = useCallback(async (filter: 'ALL' | 'OPERATIVOS' | 'HUERFANOS') => {
    setAuditLoading(true);
    setAuditError('');
    try {
      const res = await getAdminGlobalAuditLogsApi(filter, 120);
      setGlobalAudit(res);
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : 'No se pudo cargar la auditoría global.');
    } finally {
      setAuditLoading(false);
    }
  }, []);

  const loadLaborParams = useCallback(async () => {
    setLaborLoading(true);
    setLaborError('');
    try {
      const items = await listAdminLaborParamsApi();
      setLaborParams(items);
      const preferred = items.find((i) => i.anio === 2026) || items[0];
      if (preferred) {
        setLaborDraft({
          anio: String(preferred.anio),
          sbu: preferred.sbu.toFixed(2),
          pctIessPersonal: String(preferred.pctIessPersonal),
          pctIessPatronal: String(preferred.pctIessPatronal),
          pctFondoReserva: String(preferred.pctFondoReserva),
          pctProvXiii: String(preferred.pctProvXiii),
          pctProvVacaciones: String(preferred.pctProvVacaciones),
          vigenteDesde: preferred.vigenteDesde,
          fuenteOficial: preferred.fuenteOficial,
        });
      }
    } catch (err) {
      setLaborError(
        err instanceof Error ? err.message : 'No se pudieron cargar los parámetros laborales.'
      );
    } finally {
      setLaborLoading(false);
    }
  }, []);

  const handleSaveLaborParam = async (e: FormEvent) => {
    e.preventDefault();
    setLaborError('');
    const anio = Math.trunc(Number(laborDraft.anio));
    const sbu = Number(laborDraft.sbu);
    const pctIessPersonal = Number(laborDraft.pctIessPersonal);
    const pctIessPatronal = Number(laborDraft.pctIessPatronal);
    const pctFondoReserva = Number(laborDraft.pctFondoReserva);
    const pctProvXiii = Number(laborDraft.pctProvXiii);
    const pctProvVacaciones = Number(laborDraft.pctProvVacaciones);

    if (!Number.isInteger(anio) || anio < 2020 || anio > 2100) {
      setLaborError('El año debe ser un entero entre 2020 y 2100.');
      return;
    }
    if (!Number.isFinite(sbu) || sbu <= 0) {
      setLaborError('El SBU debe ser un valor numérico mayor a 0.');
      return;
    }
    const pcts = [
      pctIessPersonal,
      pctIessPatronal,
      pctFondoReserva,
      pctProvXiii,
      pctProvVacaciones,
    ];
    if (pcts.some((p) => !Number.isFinite(p) || p < 0 || p > 100)) {
      setLaborError('Todos los porcentajes IESS y provisiones deben estar entre 0 y 100.');
      return;
    }

    setLaborSaving(true);
    try {
      const saved = await saveAdminLaborParamApi({
        anio,
        sbu,
        pctIessPersonal,
        pctIessPatronal,
        pctFondoReserva,
        pctProvXiii,
        pctProvVacaciones,
        vigenteDesde: laborDraft.vigenteDesde || `${anio}-01-01`,
        fuenteOficial: laborDraft.fuenteOficial.trim() || 'Actualización Platform Admin',
      });
      showToast(`Parámetros laborales ${saved.anio} guardados (SBU $${saved.sbu.toFixed(2)}) y registrados en auditoría.`);
      await Promise.all([loadLaborParams(), loadGlobalAudit(auditFilter)]);
    } catch (err) {
      setLaborError(
        err instanceof Error ? err.message : 'No se pudieron guardar los parámetros laborales.'
      );
    } finally {
      setLaborSaving(false);
    }
  };

  useEffect(() => {
    if (adminEmail) {
      void loadAll();
    }
  }, [adminEmail, loadAll]);

  useEffect(() => {
    if (adminEmail && activeTab === 'auditoria') {
      void loadGlobalAudit(auditFilter);
    }
  }, [adminEmail, activeTab, auditFilter, loadGlobalAudit]);

  useEffect(() => {
    if (adminEmail && activeTab === 'auditoria') {
      void loadLaborParams();
    }
  }, [adminEmail, activeTab, loadLaborParams]);

  const handleAuthSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthLoading(true);
    try {
      if (!adminStatus?.configured) {
        if (formPassword !== formConfirm) {
          setAuthError('Las contraseñas no coinciden.');
          setAuthLoading(false);
          return;
        }
        const res = await setupPlatformAdminApi(formEmail, formPassword);
        setAdminStatus({ configured: true, source: 'db', emailHint: res.email });
        setAdminEmail(res.email);
        setFormPassword('');
        setFormConfirm('');
      } else {
        const res = await loginPlatformAdminApi(formEmail, formPassword);
        setAdminEmail(res.email);
        setFormPassword('');
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'No se pudo iniciar sesión.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    await logoutPlatformAdminApi();
    setAdminEmail(null);
    setOverview(null);
    setTickets([]);
  };

  const closePlanEditor = () => {
    setEditingCompany(null);
    setEditingUser(null);
    setPlanModalError('');
  };

  const openPlanEditor = (company: PlatformCompanyItem) => {
    const eff = company.effectivePlan;
    setPlanModalError('');
    setEditingUser(null);
    setEditingCompany(company);
    setEditPlanId(eff.planId);
    setEditCiclo(eff.cicloFacturacion || 'MENSUAL');
    setEditEstado(eff.estadoPago);
    setEditTarifa(String(eff.tarifaMensual));
    setEditFechaVenc(eff.fechaVencimiento || '');
    setEditFechaFinPrueba(eff.fechaFinPrueba || computeFutureDateISO(TRIAL_DAYS_DEFAULT));
    setEditMotivo(eff.motivoSuspension || '');
    setEditNotas(company.planConfig?.notasAdmin || '');
    setEditAddonInv(eff.addonInventarios);
    setEditAddonCont(eff.addonContabilidad);
    setEditMaxRucs(String(eff.maxRucs ?? PLAN_CATALOG.CONTADOR.rucsIncluidos ?? 5));
    setEditModules({ ...eff.modules });
  };

  const openUserPlanEditor = (user: PlatformUserItem) => {
    const eff = user.effectivePlan;
    setPlanModalError('');
    setEditingCompany(null);
    setEditingUser(user);
    setEditPlanId(eff.planId);
    setEditCiclo(eff.cicloFacturacion || 'MENSUAL');
    setEditEstado(eff.estadoPago);
    setEditTarifa(String(eff.tarifaMensual));
    setEditFechaVenc(eff.fechaVencimiento || '');
    setEditFechaFinPrueba(eff.fechaFinPrueba || computeFutureDateISO(TRIAL_DAYS_DEFAULT));
    setEditMotivo(eff.motivoSuspension || '');
    setEditNotas(user.planConfig?.notasAdmin || '');
    setEditAddonInv(eff.addonInventarios);
    setEditAddonCont(eff.addonContabilidad);
    setEditMaxRucs(String(user.maxRucs ?? eff.maxRucs ?? PLAN_CATALOG.CONTADOR.rucsIncluidos ?? 5));
    setEditModules({ ...eff.modules });
  };

  const applyPlanPreset = (
    nextPlanId: PlanId,
    nextCiclo: BillingCycle,
    addonInv: boolean,
    addonCont: boolean
  ) => {
    const def = PLAN_CATALOG[nextPlanId];
    const planOrCycleChanged = nextPlanId !== editPlanId || nextCiclo !== editCiclo;
    setEditPlanId(nextPlanId);
    setEditCiclo(nextCiclo);
    setEditAddonInv(addonInv);
    setEditAddonCont(addonCont);
    if (editEstado === 'ACTIVO' && planOrCycleChanged) {
      setEditFechaVenc(computeFutureDateISO(nextCiclo === 'ANUAL' ? 365 : 30));
    }
    setEditTarifa(
      String(
        computeSuggestedPrice({
          planId: nextPlanId,
          cicloFacturacion: nextCiclo,
          addonInventarios: addonInv,
          addonContabilidad: addonCont,
        })
      )
    );
    setEditModules({
      ...def.defaultModules,
      ...(addonInv ? { inventarios: true } : {}),
      ...(addonCont ? { contabilidad: true } : {}),
    });
  };

  const handleSavePlan = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingCompany && !editingUser) return;
    setSavingPlan(true);
    try {
      const def = PLAN_CATALOG[editPlanId];
      const modulosOverride: Partial<PlanModules> = {};
      for (const key of PLAN_MODULE_KEYS) {
        const expectedByPlan =
          def.defaultModules[key] ||
          (key === 'inventarios' && editAddonInv) ||
          (key === 'contabilidad' && editAddonCont);
        if (editModules[key] !== expectedByPlan) {
          modulosOverride[key] = editModules[key];
        }
      }
      const parsedTarifa = Number(editTarifa);
      const parsedMaxRucs = Number(editMaxRucs);
      const payload = {
        planId: editPlanId,
        cicloFacturacion: editCiclo,
        estadoPago: editEstado,
        tarifaMensual: Number.isFinite(parsedTarifa) && parsedTarifa >= 0 ? parsedTarifa : null,
        fechaVencimiento: editEstado === 'PRUEBA' ? null : editFechaVenc.trim() || null,
        fechaFinPrueba:
          editEstado === 'PRUEBA'
            ? editFechaFinPrueba.trim() || computeFutureDateISO(TRIAL_DAYS_DEFAULT)
            : null,
        motivoSuspension: editEstado === 'SUSPENDIDO' ? editMotivo.trim() || 'Pago mensual pendiente.' : null,
        addonInventarios: editAddonInv,
        addonContabilidad: editAddonCont,
        ...(editPlanId === 'CONTADOR'
          ? {
              maxRucs:
                Number.isFinite(parsedMaxRucs) && parsedMaxRucs >= 1
                  ? Math.min(500, Math.round(parsedMaxRucs))
                  : PLAN_CATALOG.CONTADOR.rucsIncluidos ?? 5,
            }
          : {}),
        modulosOverride: Object.keys(modulosOverride).length > 0 ? modulosOverride : null,
        notasAdmin: editNotas.trim() || null,
      };
      if (editingCompany) {
        const res = await updateCompanyPlanApi(editingCompany.id, payload);
        showToast(
          res.revokedSessions > 0
            ? `Plan guardado. Se cerraron ${res.revokedSessions} sesiones activas por suspensión.`
            : 'Plan y módulos de la empresa actualizados.'
        );
      } else if (editingUser) {
        await updateUserPlanApi(editingUser.id, payload);
        showToast(`Plan de ${editingUser.email} actualizado correctamente.`);
      }
      closePlanEditor();
      await loadAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo guardar el plan.';
      setPlanModalError(msg);
      setDataError(msg);
    } finally {
      setSavingPlan(false);
    }
  };

  const handleQuickSuspendToggle = async (company: PlatformCompanyItem) => {
    const nextEstado: SubscriptionStatus =
      company.effectivePlan.estadoPago === 'SUSPENDIDO' ? 'ACTIVO' : 'SUSPENDIDO';
    try {
      const res = await updateCompanyPlanApi(company.id, {
        estadoPago: nextEstado,
        motivoSuspension:
          nextEstado === 'SUSPENDIDO' ? 'Suspendido por falta de pago.' : null,
      });
      showToast(
        nextEstado === 'SUSPENDIDO'
          ? `${company.ruc} suspendido por pago (${res.revokedSessions} sesiones cerradas).`
          : `${company.ruc} reactivado correctamente.`
      );
      await loadAll();
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'No se pudo cambiar el estado de pago.');
    }
  };

  const handleQuickUserTrial = async (user: PlatformUserItem) => {
    try {
      await updateUserPlanApi(user.id, {
        planId: user.effectivePlan.planId,
        estadoPago: 'PRUEBA',
        trialDays: TRIAL_DAYS_DEFAULT,
      });
      showToast(`Se asignaron ${TRIAL_DAYS_DEFAULT} días de prueba a ${user.email}.`);
      await loadAll();
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'No se pudo asignar el periodo de prueba.');
    }
  };

  const handleQuickUserSuspendToggle = async (user: PlatformUserItem) => {
    const nextEstado: SubscriptionStatus =
      user.effectivePlan.estadoPago === 'SUSPENDIDO' ? 'ACTIVO' : 'SUSPENDIDO';
    try {
      await updateUserPlanApi(user.id, {
        planId: user.effectivePlan.planId,
        estadoPago: nextEstado,
        motivoSuspension:
          nextEstado === 'SUSPENDIDO' ? 'Suspendido por falta de pago.' : null,
      });
      showToast(
        nextEstado === 'SUSPENDIDO'
          ? `${user.email} suspendido por pago.`
          : `${user.email} habilitado correctamente.`
      );
      await loadAll();
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'No se pudo cambiar el estado del usuario.');
    }
  };

  const handleDeleteUnusedUser = (user: PlatformUserItem) => {
    setDeleteUserError('');
    setDeleteTargetUser(user);
  };

  const confirmDeleteUser = async () => {
    if (!deleteTargetUser) return;
    setDeletingUserId(deleteTargetUser.id);
    setDeleteUserError('');
    try {
      const res = await deleteUnusedUserAdminApi(deleteTargetUser.id);
      setDeleteTargetUser(null);
      showToast(`Cuenta duplicada/sin uso eliminada: ${res.deletedEmail}.`);
      await loadAll();
    } catch (err) {
      setDeleteUserError(
        err instanceof Error ? err.message : 'No se pudo eliminar la cuenta.'
      );
    } finally {
      setDeletingUserId(null);
    }
  };

  const openDiagnostics = async (company: PlatformCompanyItem) => {
    setDiagCompany(company);
    setDiagnostics(null);
    setTempPassword('');
    setDiagLoading(true);
    try {
      const d = await getCompanyDiagnosticsApi(company.id);
      setDiagnostics(d);
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'No se pudo cargar el diagnóstico.');
    } finally {
      setDiagLoading(false);
    }
  };

  const handleRevokeSessions = async () => {
    if (!diagCompany) return;
    setSupportActionLoading(true);
    try {
      const res = await revokeCompanySessionsAdminApi(diagCompany.id);
      showToast(`Sesiones restablecidas (${res.revokedSessions} cerradas).`);
      const d = await getCompanyDiagnosticsApi(diagCompany.id);
      setDiagnostics(d);
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'No se pudieron cerrar las sesiones.');
    } finally {
      setSupportActionLoading(false);
    }
  };

  const handleRetrySriJobs = async () => {
    if (!diagCompany) return;
    setSupportActionLoading(true);
    try {
      const res = await retryFailedSriJobsAdminApi(diagCompany.id);
      showToast(`Se reencolaron ${res.retriedJobs} comprobantes SRI fallidos.`);
      const d = await getCompanyDiagnosticsApi(diagCompany.id);
      setDiagnostics(d);
      await loadAll();
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'No se pudieron reintentar los envíos SRI.');
    } finally {
      setSupportActionLoading(false);
    }
  };

  const handleResetOwnerPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (!diagCompany || tempPassword.trim().length < 6) return;
    setSupportActionLoading(true);
    try {
      const res = await resetCompanyOwnerPasswordAdminApi(diagCompany.id, tempPassword.trim());
      setTempPassword('');
      showToast(`Clave temporal asignada para ${res.email}. Sesiones previas cerradas.`);
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'No se pudo asignar la clave temporal.');
    } finally {
      setSupportActionLoading(false);
    }
  };

  const handleUpdateTicket = async (
    ticket: SupportTicketItem,
    nextEstado: SupportTicketItem['estado'],
    overrideReply?: string,
    customToast?: string
  ) => {
    setUpdatingTicketId(ticket.id);
    setTicketErrors((prev) => ({ ...prev, [ticket.id]: '' }));
    try {
      const reply =
        overrideReply !== undefined
          ? overrideReply
          : (ticketReplies[ticket.id] ?? ticket.respuestaSoporte);
      const updated = await updateAdminSupportTicketApi(ticket.id, {
        estado: nextEstado,
        respuestaSoporte: reply,
      });
      setTickets((prev) =>
        prev.map((t) =>
          t.id === updated.id ? { ...updated, paymentMeta: updated.paymentMeta ?? t.paymentMeta } : t
        )
      );
      setTicketReplies((prev) => ({ ...prev, [updated.id]: updated.respuestaSoporte }));
      setBankPickerTicketId((curr) => (curr === updated.id ? null : curr));
      showToast(
        customToast ?? `Ticket #${updated.id} actualizado a ${TICKET_STATUS_META[updated.estado].label}.`
      );
      void loadAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo actualizar el ticket.';
      setTicketErrors((prev) => ({ ...prev, [ticket.id]: msg }));
      setDataError(msg);
    } finally {
      setUpdatingTicketId(null);
    }
  };

  const handleAddBankAccountRow = () => {
    setBankError('');
    setBankAccounts((prev) => [
      ...prev,
      {
        id: `acct_${Date.now()}`,
        banco: '',
        tipoCuenta: 'Ahorros',
        numeroCuenta: '',
        titular: '',
        identificacion: '',
        correo: '',
        activo: true,
      },
    ]);
  };

  const handleSaveBankAccounts = async () => {
    setBankError('');
    setSavingBanks(true);
    try {
      const saved = await saveAdminBankAccountsApi(bankAccounts);
      setBankAccounts(saved);
      showToast(`Se guardaron ${saved.length} cuenta(s) bancaria(s) para notificaciones.`);
    } catch (err) {
      setBankError(err instanceof Error ? err.message : 'No se pudieron guardar las cuentas.');
    } finally {
      setSavingBanks(false);
    }
  };

  const openBankPickerForTicket = (ticketId: number) => {
    if (bankPickerTicketId === ticketId) {
      setBankPickerTicketId(null);
      return;
    }
    const activeIds = bankAccounts.filter((a) => a.activo).map((a) => a.id);
    setSelectedBankIds(activeIds);
    setBankPickerTicketId(ticketId);
  };

  const handleSendSelectedBanks = async (ticket: SupportTicketItem) => {
    const chosen = bankAccounts.filter((a) => selectedBankIds.includes(a.id));
    if (chosen.length === 0) {
      setTicketErrors((prev) => ({
        ...prev,
        [ticket.id]: 'Selecciona al menos una cuenta bancaria para enviar.',
      }));
      return;
    }
    const formatted = formatBankAccountsNotification(chosen);
    await handleUpdateTicket(
      ticket,
      'EN_PROCESO',
      formatted,
      `Se enviaron ${chosen.length} cuenta(s) bancaria(s) al ticket #${ticket.id}. Ya están visibles en la Bandeja y pestaña Comprobante del cliente.`
    );
  };

  const handleMarkAdminTicketRead = (ticket: SupportTicketItem) => {
    setAdminReadMap(markTicketRead('admin', ticket.id, ticket.updatedAt));
  };

  const handleMarkAllClosedRead = () => {
    const closed = tickets.filter((t) => t.estado === 'RESUELTO' || t.estado === 'CANCELADO');
    if (closed.length === 0) return;
    setAdminReadMap(markAllTicketsRead('admin', closed));
    showToast('Solicitudes resueltas y canceladas marcadas como leídas.');
  };

  const handleViewProof = async (ticketId: number) => {
    setProofLoadingId(ticketId);
    try {
      const proof = await getAdminTicketProofApi(ticketId);
      const isSafeDataUrl = /^data:(image\/(?:jpeg|jpg|png|webp)|application\/pdf);base64,[A-Za-z0-9+/=]+$/.test(
        proof.dataUrl
      );
      if (!isSafeDataUrl) {
        throw new Error('El formato del comprobante almacenado no es válido.');
      }
      setViewingProof({ ticketId, ...proof });
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'No se pudo cargar el comprobante.');
    } finally {
      setProofLoadingId(null);
    }
  };

  const handleApproveActivation = async (ticket: SupportTicketItem) => {
    setApprovingTicketId(ticket.id);
    try {
      const res = await approveAdminActivationTicketApi(ticket.id);
      setTickets((prev) => prev.map((t) => (t.id === res.ticket.id ? res.ticket : t)));
      const cicloLabel =
        ticket.paymentMeta?.cicloFacturacion === 'ANUAL'
          ? '365 días (Anual)'
          : '30 días (Mensual)';
      showToast(
        `Pago aprobado: ${PLAN_CATALOG[res.activatedPlan].nombre} habilitado por ${cicloLabel}.`
      );
      await loadAll();
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'No se pudo aprobar la solicitud.');
    } finally {
      setApprovingTicketId(null);
    }
  };

  const companiesById = useMemo(() => {
    const map = new Map<number, PlatformCompanyItem>();
    for (const c of overview?.companies ?? []) map.set(c.id, c);
    return map;
  }, [overview]);

  const duplicateNameKeys = useMemo(() => {
    const counts = new Map<string, number>();
    for (const u of overview?.users ?? []) {
      const key = (u.displayName || '').trim().toLowerCase().replace(/\s+/g, ' ');
      if (key.length < 4) continue;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const dups = new Set<string>();
    for (const [k, v] of counts.entries()) {
      if (v > 1) dups.add(k);
    }
    return dups;
  }, [overview]);

  const isDuplicateName = (displayName?: string | null) => {
    const key = (displayName || '').trim().toLowerCase().replace(/\s+/g, ' ');
    return key.length >= 4 && duplicateNameKeys.has(key);
  };

  // Only show standalone independent companies here so companies linked to a Plan Contador are NOT duplicated
  const filteredCompanies = useMemo(() => {
    const list = overview?.companies ?? [];
    const q = search.trim().toLowerCase();
    return list.filter((c) => {
      if (c.includedInAccountantPlan) return false;
      if (planFilter !== 'ALL' && c.effectivePlan.planId !== planFilter) return false;
      if (statusFilter !== 'ALL' && c.effectivePlan.estadoPago !== statusFilter) return false;
      if (!q) return true;
      return (
        c.ruc.toLowerCase().includes(q) ||
        c.razonSocial.toLowerCase().includes(q) ||
        c.nombreComercial.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.ownerEmail.toLowerCase().includes(q)
      );
    });
  }, [overview, search, planFilter, statusFilter]);

  const standaloneUsers = useMemo(() => {
    const nonDemoOwnerIds = new Set(
      (overview?.companies ?? [])
        .filter((c) => !c.isDemo && !c.includedInAccountantPlan)
        .map((c) => c.ownerUserId)
    );
    const q = search.trim().toLowerCase();
    return (overview?.users ?? []).filter((u) => {
      // Always display accountants under their own Contador plan card (even with linked companies)
      if (!u.isAccountant && nonDemoOwnerIds.has(u.id)) return false;
      if (u.uid.startsWith('demo:')) return false;
      if (planFilter !== 'ALL' && u.effectivePlan.planId !== planFilter) return false;
      if (statusFilter !== 'ALL' && u.effectivePlan.estadoPago !== statusFilter) return false;
      if (!q) return true;
      const linkedMatch = (u.linkedCompanies ?? []).some(
        (lc) =>
          lc.ruc.toLowerCase().includes(q) ||
          lc.razonSocial.toLowerCase().includes(q) ||
          lc.nombreComercial.toLowerCase().includes(q)
      );
      return (
        u.email.toLowerCase().includes(q) ||
        (u.displayName || '').toLowerCase().includes(q) ||
        (u.ruc || '').toLowerCase().includes(q) ||
        linkedMatch
      );
    });
  }, [overview, search, planFilter, statusFilter]);

  const accountantUsers = useMemo(
    () => standaloneUsers.filter((u) => u.isAccountant),
    [standaloneUsers]
  );
  const unassignedUsers = useMemo(
    () => standaloneUsers.filter((u) => !u.isAccountant),
    [standaloneUsers]
  );

  const filteredUsers = useMemo(() => {
    const list = overview?.users ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (u) =>
        u.email.toLowerCase().includes(q) ||
        (u.displayName || '').toLowerCase().includes(q) ||
        (u.ruc || '').toLowerCase().includes(q)
    );
  }, [overview, search]);

  if (statusLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-600">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Cargando administración de planes...
      </div>
    );
  }

  // Admin Login / First-run Setup Gate
  if (!adminEmail) {
    const needsSetup = adminStatus?.configured === false;
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 p-4">
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-fiscal-700 text-white">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold text-slate-900">
                {needsSetup ? 'Configurar administrador de planes' : 'Administrador de Planes'}
              </h1>
              <p className="text-xs text-slate-500">Ecuaservises · Control comercial y soporte</p>
            </div>
          </div>

          {needsSetup && (
            <div className="mt-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-800">
              Primer acceso: crea tu correo y contraseña de administrador (mínimo 8 caracteres). La
              clave se guarda cifrada en el servidor y solo puede configurarse una vez.
            </div>
          )}

          {authError && (
            <div className="mt-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {authError}
            </div>
          )}

          <form onSubmit={handleAuthSubmit} className="mt-5 space-y-3.5">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Correo administrador
              </label>
              <input
                type="email"
                required
                value={formEmail}
                onChange={(e) => setFormEmail(e.target.value)}
                placeholder="admin@ecuaservises.com"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-fiscal-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Contraseña</label>
              <input
                type="password"
                required
                minLength={needsSetup ? 8 : 1}
                value={formPassword}
                onChange={(e) => setFormPassword(e.target.value)}
                placeholder={needsSetup ? 'Mínimo 8 caracteres' : 'Ingresa tu contraseña'}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-fiscal-600 focus:outline-none"
              />
            </div>

            {needsSetup && (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Confirmar contraseña
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={formConfirm}
                  onChange={(e) => setFormConfirm(e.target.value)}
                  placeholder="Repite la contraseña"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-fiscal-600 focus:outline-none"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={authLoading}
              className="flex w-full items-center justify-center gap-2 rounded-md bg-fiscal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-fiscal-800 disabled:opacity-60"
            >
              {authLoading && <Loader2 className="h-4 w-4 animate-spin" />}
              {needsSetup ? 'Crear administrador y entrar' : 'Ingresar al panel'}
            </button>
          </form>

          <button
            type="button"
            onClick={onBack}
            className="mt-5 inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Volver al inicio de sesión
          </button>
        </div>
      </div>
    );
  }

  const metrics = overview?.metrics;
  const health = overview?.health;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <div className="flex h-[3px] w-full">
        <div className="flex-1 bg-fiscal-700" />
        <div className="w-28 bg-brand-red-600" />
      </div>

      {/* Header */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-fiscal-700 text-white">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold leading-tight text-slate-900">
                Administración de Planes y Soporte
              </h1>
              <p className="text-xs text-slate-500">{adminEmail} · Ecuaservises</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={dataLoading}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${dataLoading ? 'animate-spin' : ''}`} />
              Actualizar
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <LogOut className="h-3.5 w-3.5" />
              Salir
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6">
        {toast && (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>{toast}</span>
          </div>
        )}
        {dataError && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700">
            <span>{dataError}</span>
            <button type="button" onClick={() => setDataError('')} className="text-red-500">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* KPI Row */}
        {metrics && (
          <section className="grid grid-cols-2 gap-3 lg:grid-cols-6">
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Usuarios
              </div>
              <div className="mt-1.5 text-2xl font-bold tabular-nums text-slate-900">
                {metrics.totalUsers}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">Registrados</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Empresas / RUCs
              </div>
              <div className="mt-1.5 text-2xl font-bold tabular-nums text-slate-900">
                {metrics.totalCompanies}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                {metrics.activeCount} activos · {metrics.demoCompanies} demo
              </div>
            </div>
            <div className="rounded-lg border border-blue-200 bg-blue-50/40 p-4">
              <div className="text-[11px] font-medium uppercase tracking-wide text-blue-700">
                En prueba (7d)
              </div>
              <div className="mt-1.5 text-2xl font-bold tabular-nums text-blue-700">
                {metrics.trialCount ?? 0}
              </div>
              <div className="mt-1 text-[11px] text-blue-600/80">Periodo gratuito</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Por cobrar / Susp.
              </div>
              <div className="mt-1.5 text-2xl font-bold tabular-nums text-slate-900">
                <span className="text-amber-600">{metrics.pendingCount}</span>
                <span className="mx-1.5 text-slate-300">/</span>
                <span className="text-red-600">{metrics.suspendedCount}</span>
              </div>
              <div className="mt-1 text-[11px] text-slate-500">Pendiente / Suspendidas</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Ingreso est.
              </div>
              <div className="mt-1.5 text-2xl font-bold tabular-nums text-fiscal-700">
                {fmtUsd(metrics.estimatedMrr)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">Mensual recurrente</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Tickets soporte
              </div>
              <div className="mt-1.5 text-2xl font-bold tabular-nums text-slate-900">
                {(health?.openTickets || 0) + (health?.inProgressTickets || 0)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                {health?.openTickets || 0} abiertos · {health?.deadLetterJobs || 0} err SRI
              </div>
            </div>
          </section>
        )}

        {/* Plan Distribution Bar */}
        {metrics && (
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {PLAN_ORDER.map((pid) => {
              const def = PLAN_CATALOG[pid];
              return (
                <button
                  key={pid}
                  type="button"
                  onClick={() => {
                    setActiveTab('empresas');
                    setPlanFilter((curr) => (curr === pid ? 'ALL' : pid));
                  }}
                  className={`rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                    planFilter === pid
                      ? 'border-fiscal-600 bg-fiscal-50'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-800">{def.nombreCorto}</span>
                    <span className="text-sm font-bold tabular-nums text-fiscal-700">
                      {metrics.byPlan[pid]}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px] tabular-nums text-slate-500">
                    ${def.precioMensual}/mes · ${def.precioAnual}/año · IVA incl.
                  </div>
                </button>
              );
            })}
          </section>
        )}

        {/* Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1">
            {(
              [
                { id: 'empresas', label: 'Empresas y Planes', icon: Building2 },
                { id: 'usuarios', label: `Usuarios (${metrics?.totalUsers ?? 0})`, icon: Users },
                {
                  id: 'soporte',
                  label: `Servicio Técnico (${tickets.filter((t) => t.estado === 'ABIERTO' || t.estado === 'EN_PROCESO').length})`,
                  icon: LifeBuoy,
                },
                {
                  id: 'auditoria',
                  label: 'Auditoría, SBU y Respaldo',
                  icon: ScrollText,
                },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(tab.id);
                    if (tab.id === 'soporte') void loadAll();
                    if (tab.id === 'auditoria') {
                      void loadLaborParams();
                      void loadGlobalAudit(auditFilter);
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                    activeTab === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>

          {activeTab !== 'soporte' && activeTab !== 'auditoria' && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar RUC, empresa o correo..."
                  className="w-56 rounded-md border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs focus:border-fiscal-600 focus:outline-none"
                />
              </div>
              {activeTab === 'empresas' && (
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as 'ALL' | SubscriptionStatus)}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-fiscal-600 focus:outline-none"
                >
                  <option value="ALL">Todos los estados</option>
                  <option value="PRUEBA">Prueba (7 días)</option>
                  <option value="ACTIVO">Activos</option>
                  <option value="PENDIENTE_PAGO">Pendiente de pago</option>
                  <option value="SUSPENDIDO">Suspendidos</option>
                </select>
              )}
            </div>
          )}
        </div>

        {/* TAB 1: Empresas y Planes */}
        {activeTab === 'empresas' && (
          <div className="space-y-3">
            {/* Mobile Cards */}
            <div className="space-y-3 md:hidden">
              {filteredCompanies.length === 0 ? (
                <div className="rounded-lg border border-slate-200 bg-white px-4 py-8 text-center text-xs text-slate-500">
                  {!overview ? (
                    <div className="space-y-2">
                      <div>
                        {dataLoading
                          ? 'Cargando empresas y usuarios...'
                          : 'No se pudieron cargar los datos en este momento.'}
                      </div>
                      {!dataLoading && (
                        <button
                          type="button"
                          onClick={() => void loadAll()}
                          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          Reintentar
                        </button>
                      )}
                    </div>
                  ) : (
                    <>
                      {accountantUsers.length > 0
                        ? 'No hay empresas independientes registradas. Las empresas vinculadas se muestran dentro de cada Plan Contador.'
                        : 'No hay empresas que coincidan con el filtro.'}
                      {metrics && metrics.totalUsers > 0 && accountantUsers.length === 0 && (
                        <div className="mt-2 text-[11px] text-slate-400">
                          Tienes {metrics.totalUsers} usuario(s) registrado(s) en la pestaña Usuarios.
                        </div>
                      )}
                    </>
                  )}
                </div>
              ) : (
                filteredCompanies.map((c) => {
                  const stMeta = SUBSCRIPTION_STATUS_META[c.effectivePlan.estadoPago];
                  const activeModsCount = PLAN_MODULE_KEYS.filter(
                    (k) => c.effectivePlan.modules[k]
                  ).length;
                  return (
                    <div key={c.id} className="rounded-lg border border-slate-200 bg-white p-3.5 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-slate-900">
                            {c.razonSocial}
                            {c.isDemo && <span className="ml-1 text-[10px] text-slate-400">(Demo)</span>}
                          </div>
                          <div className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
                            {c.ruc} · {c.ownerEmail || c.email || 'Sin correo'}
                          </div>
                          {c.includedInAccountantPlan && (
                            <div className="mt-1 inline-flex items-center rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                              Incluida en Plan Contador ({c.managedByAccountant?.email || 'Contador'})
                            </div>
                          )}
                        </div>
                        <span
                          className={`shrink-0 rounded border px-2 py-0.5 text-[10px] font-semibold ${stMeta.badgeClass}`}
                        >
                          {c.includedInAccountantPlan ? 'Por Contador' : stMeta.label}
                        </span>
                      </div>
                      <div className="mt-2.5 grid grid-cols-3 gap-2 border-t border-slate-100 pt-2.5 text-[11px]">
                        <div>
                          <div className="text-slate-400">Plan</div>
                          <div className="font-semibold text-slate-800">
                            {c.includedInAccountantPlan ? 'Contador' : c.effectivePlan.planShortName}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-400">Tarifa</div>
                          <div className="font-semibold tabular-nums text-slate-800">
                            {c.isDemo || c.includedInAccountantPlan
                              ? '—'
                              : `${fmtUsd(c.effectivePlan.tarifaMensual)}/${c.effectivePlan.cicloFacturacion === 'ANUAL' ? 'año' : 'mes'}`}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-400">Módulos</div>
                          <div className="font-semibold tabular-nums text-slate-800">
                            {activeModsCount}/{PLAN_MODULE_KEYS.length}
                          </div>
                        </div>
                      </div>
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {!c.isDemo && !c.includedInAccountantPlan && (
                          <>
                            <button
                              type="button"
                              onClick={() => openPlanEditor(c)}
                              className="inline-flex flex-1 items-center justify-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700"
                            >
                              <SlidersHorizontal className="h-3 w-3" />
                              Plan
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleQuickSuspendToggle(c)}
                              className={`inline-flex flex-1 items-center justify-center gap-1 rounded border px-2.5 py-1.5 text-[11px] font-medium ${
                                c.effectivePlan.estadoPago === 'SUSPENDIDO'
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                  : 'border-red-200 bg-red-50 text-red-700'
                              }`}
                            >
                              {c.effectivePlan.estadoPago === 'SUSPENDIDO' ? (
                                <>
                                  <PlayCircle className="h-3 w-3" />
                                  Activar
                                </>
                              ) : (
                                <>
                                  <PauseCircle className="h-3 w-3" />
                                  Suspender
                                </>
                              )}
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => void openDiagnostics(c)}
                          className="inline-flex flex-1 items-center justify-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700"
                        >
                          <Wrench className="h-3 w-3" />
                          Soporte
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Desktop Table */}
            <div className="hidden overflow-hidden rounded-lg border border-slate-200 bg-white md:block">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Empresa / RUC</th>
                    <th className="px-3 py-2.5 font-semibold">Plan</th>
                    <th className="px-3 py-2.5 font-semibold">Estado pago</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Tarifa</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Actividad</th>
                    <th className="px-3 py-2.5 font-semibold">Módulos</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredCompanies.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                        {accountantUsers.length > 0
                          ? 'No hay empresas independientes registradas. Las empresas vinculadas aparecen dentro de cada Plan Contador.'
                          : 'No hay empresas que coincidan con el filtro.'}
                      </td>
                    </tr>
                  ) : (
                    filteredCompanies.map((c) => {
                      const stMeta = SUBSCRIPTION_STATUS_META[c.effectivePlan.estadoPago];
                      const activeModsCount = PLAN_MODULE_KEYS.filter(
                        (k) => c.effectivePlan.modules[k]
                      ).length;
                      return (
                        <tr key={c.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3">
                            <div className="font-semibold text-slate-900">
                              {c.razonSocial}
                              {c.isDemo && (
                                <span className="ml-1.5 text-[10px] font-medium text-slate-400">
                                  (Demo)
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500">
                              {c.ruc} · {c.ownerEmail || c.email || 'Sin correo'}
                            </div>
                            {c.includedInAccountantPlan && (
                              <div className="mt-1 inline-flex items-center rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                                Incluida en Plan Contador · {c.managedByAccountant?.email || 'Contador'}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-3">
                            <div className="font-semibold text-slate-800">
                              {c.includedInAccountantPlan
                                ? 'Plan Contador'
                                : c.effectivePlan.planShortName}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              {c.includedInAccountantPlan
                                ? 'Sin cobro individual'
                                : c.effectivePlan.hasExplicitPlan
                                  ? 'Asignado'
                                  : 'Compatibilidad'}
                              {!c.includedInAccountantPlan && c.effectivePlan.estadoPago === 'ACTIVO' && c.effectivePlan.fechaVencimiento
                                ? `${c.effectivePlan.fechaActivacion ? ` · Desde ${c.effectivePlan.fechaActivacion}` : ''} · Vence ${c.effectivePlan.fechaVencimiento}`
                                : !c.includedInAccountantPlan && c.effectivePlan.fechaVencimiento
                                  ? ` · Vence ${c.effectivePlan.fechaVencimiento}`
                                  : ''}
                            </div>
                          </td>
                          <td className="px-3 py-3">
                            <span
                              className={`inline-flex items-center rounded border px-2 py-0.5 text-[10px] font-semibold ${
                                c.includedInAccountantPlan
                                  ? 'border-indigo-200 bg-indigo-50 text-indigo-700'
                                  : stMeta.badgeClass
                              }`}
                            >
                              {c.includedInAccountantPlan ? 'Por Contador' : stMeta.label}
                            </span>
                          </td>
                          <td className="px-3 py-3 text-right font-semibold tabular-nums text-slate-900">
                            {c.isDemo || c.includedInAccountantPlan ? (
                              '—'
                            ) : (
                              <div>
                                {fmtUsd(c.effectivePlan.tarifaMensual)}
                                <span className="text-[10px] font-normal text-slate-500">
                                  /{c.effectivePlan.cicloFacturacion === 'ANUAL' ? 'año' : 'mes'}
                                </span>
                                {c.effectivePlan.cicloFacturacion === 'ANUAL' && (
                                  <div className="text-[10px] font-semibold text-emerald-700">
                                    Anual
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-3 text-right tabular-nums text-slate-600">
                            <div>{c.comprobantesCount} emit. · {c.recibidosCount} comp.</div>
                            <div className="text-[10px] text-slate-400">
                              {c.membersCount} usuarios · {c.activeSessionsCount} ses.
                              {c.failedSriJobsCount > 0 && (
                                <span className="ml-1 font-semibold text-red-600">
                                  · {c.failedSriJobsCount} err SRI
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-slate-600">
                            <div className="tabular-nums font-medium">
                              {activeModsCount}/{PLAN_MODULE_KEYS.length} activos
                            </div>
                            <div className="text-[10px] text-slate-400">
                              {c.effectivePlan.modules.contabilidad ? 'NIIF · ' : ''}
                              {c.effectivePlan.modules.inventarios ? 'Inv.' : 'Sin inv.'}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center justify-end gap-1.5">
                              {!c.isDemo && !c.includedInAccountantPlan && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openPlanEditor(c)}
                                    className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                                    title="Configurar plan y módulos"
                                  >
                                    <SlidersHorizontal className="h-3 w-3" />
                                    Plan
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleQuickSuspendToggle(c)}
                                    className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium ${
                                      c.effectivePlan.estadoPago === 'SUSPENDIDO'
                                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                        : 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                                    }`}
                                    title={
                                      c.effectivePlan.estadoPago === 'SUSPENDIDO'
                                        ? 'Reactivar cuenta'
                                        : 'Suspender por pago'
                                    }
                                  >
                                    {c.effectivePlan.estadoPago === 'SUSPENDIDO' ? (
                                      <>
                                        <PlayCircle className="h-3 w-3" />
                                        Activar
                                      </>
                                    ) : (
                                      <>
                                        <PauseCircle className="h-3 w-3" />
                                        Suspender
                                      </>
                                    )}
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                onClick={() => void openDiagnostics(c)}
                                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                                title="Diagnóstico y soporte técnico"
                              >
                                <Wrench className="h-3 w-3" />
                                Soporte
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            </div>

            {/* Accountant plans (with linked companies grouped inside, no duplication) */}
            {accountantUsers.length > 0 && (
              <div className="space-y-2.5 pt-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600">
                    Planes Contador ({accountantUsers.length})
                  </h3>
                </div>
                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                  {accountantUsers.map((u) => {
                    const stMeta = SUBSCRIPTION_STATUS_META[u.effectivePlan.estadoPago];
                    const trialLeft = u.effectivePlan.diasRestantesPrueba;
                    const linked = u.linkedCompanies ?? [];
                    const maxRucs = u.maxRucs ?? u.effectivePlan.maxRucs ?? 5;
                    const extraCount = u.extraCompaniesCount ?? 0;
                    const extraCost = u.extraMonthlyCost ?? 0;
                    const canDelete = linked.length === 0 && u.companiesCount === 0;
                    const dupName = isDuplicateName(u.displayName);
                    return (
                      <div
                        key={u.id}
                        className="rounded-lg border border-slate-200 bg-white p-3.5 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate font-semibold text-slate-900">{u.email}</span>
                              <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                                Contador
                              </span>
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                                  linked.length >= maxRucs
                                    ? 'border border-amber-200 bg-amber-50 text-amber-800'
                                    : 'bg-slate-100 text-slate-700'
                                }`}
                              >
                                {linked.length} / {maxRucs} RUCs
                              </span>
                              {dupName && (
                                <span
                                  className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700"
                                  title="Hay otro correo registrado con el mismo nombre"
                                >
                                  Posible duplicado
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                              {u.displayName ? `${u.displayName} · ` : ''}RUC {u.ruc || '—'}
                            </div>
                          </div>
                          <span
                            className={`shrink-0 rounded border px-2 py-0.5 text-[10px] font-semibold ${stMeta.badgeClass}`}
                          >
                            {u.effectivePlan.estadoPago === 'PRUEBA' && trialLeft !== undefined
                              ? `Prueba (${Math.max(0, trialLeft)} d)`
                              : stMeta.label}
                          </span>
                        </div>
                        {linked.length > 0 && (
                          <div className="mt-2 rounded-md border border-slate-100 bg-slate-50 px-2.5 py-2">
                            <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                              Empresas vinculadas en este plan ({linked.length})
                            </div>
                            <div className="space-y-1">
                              {linked.map((lc) => {
                                const fullComp = companiesById.get(lc.id);
                                return (
                                  <div
                                    key={lc.id}
                                    className="flex items-center justify-between gap-2 text-[11px] text-slate-700"
                                  >
                                    <div className="truncate">
                                      <span className="font-mono text-[10px] text-slate-500">
                                        {lc.ruc}
                                      </span>{' '}
                                      · {lc.razonSocial || lc.nombreComercial}
                                    </div>
                                    {fullComp && (
                                      <button
                                        type="button"
                                        onClick={() => void openDiagnostics(fullComp)}
                                        className="shrink-0 inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-100"
                                        title="Soporte y diagnóstico de esta empresa"
                                      >
                                        <Wrench className="h-2.5 w-2.5" />
                                        Soporte
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2 text-[11px]">
                          <span className="text-slate-600">
                            <strong className="text-slate-800">{u.effectivePlan.planShortName}</strong> ·{' '}
                            {fmtUsd(u.effectivePlan.tarifaMensual + extraCost)}/
                            {u.effectivePlan.cicloFacturacion === 'ANUAL' ? 'año' : 'mes'}
                            {u.effectivePlan.cicloFacturacion === 'ANUAL' ? ' (Anual)' : ''}
                            {extraCount > 0 ? ` (+$6 × ${extraCount} extra)` : ''}
                            {u.effectivePlan.estadoPago === 'ACTIVO' && u.effectivePlan.fechaVencimiento
                              ? ` · Vence ${u.effectivePlan.fechaVencimiento}`
                              : ''}
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() => openUserPlanEditor(u)}
                              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <SlidersHorizontal className="h-3 w-3" />
                              Plan
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleQuickUserTrial(u)}
                              className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-100"
                            >
                              <Clock className="h-3 w-3" />
                              +7d prueba
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleQuickUserSuspendToggle(u)}
                              className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium ${
                                u.effectivePlan.estadoPago === 'SUSPENDIDO'
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                  : 'border-red-200 bg-red-50 text-red-700'
                              }`}
                            >
                              {u.effectivePlan.estadoPago === 'SUSPENDIDO' ? 'Activar' : 'Suspender'}
                            </button>
                            {canDelete && (
                              <button
                                type="button"
                                disabled={deletingUserId === u.id}
                                onClick={() => handleDeleteUnusedUser(u)}
                                className="inline-flex items-center gap-1 rounded border border-red-200 bg-white px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 disabled:opacity-60"
                                title="Eliminar cuenta sin empresas vinculadas"
                              >
                                <Trash2 className="h-3 w-3" />
                                Eliminar
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Unassigned standalone users without a company */}
            {unassignedUsers.length > 0 && (
              <div className="space-y-2.5 pt-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                    Usuarios sin empresa asignada ({unassignedUsers.length})
                  </h3>
                </div>
                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                  {unassignedUsers.map((u) => {
                    const hasExplicit = Boolean(u.planConfig);
                    const stMeta = SUBSCRIPTION_STATUS_META[u.effectivePlan.estadoPago];
                    const trialLeft = u.effectivePlan.diasRestantesPrueba;
                    const canDelete = (u.linkedCompanies ?? []).length === 0 && u.companiesCount === 0;
                    const dupName = isDuplicateName(u.displayName);
                    return (
                      <div
                        key={u.id}
                        className="rounded-lg border border-dashed border-slate-300 bg-slate-50/70 p-3.5 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate font-semibold text-slate-900">{u.email}</span>
                              {dupName && (
                                <span
                                  className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700"
                                  title="Hay otro correo registrado con el mismo nombre"
                                >
                                  Posible duplicado
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                              {u.displayName ? `${u.displayName} · ` : ''}RUC {u.ruc || '—'}
                            </div>
                          </div>
                          <span
                            className={`shrink-0 rounded border px-2 py-0.5 text-[10px] font-semibold ${
                              hasExplicit
                                ? stMeta.badgeClass
                                : 'border-slate-300 bg-white text-slate-600'
                            }`}
                          >
                            {!hasExplicit
                              ? 'Sin plan'
                              : u.effectivePlan.estadoPago === 'PRUEBA' && trialLeft !== undefined
                                ? `Prueba (${Math.max(0, trialLeft)} d)`
                                : stMeta.label}
                          </span>
                        </div>
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 pt-2 text-[11px]">
                          <span className="text-slate-600">
                            {hasExplicit ? (
                              <>
                                <strong className="text-slate-800">{u.effectivePlan.planShortName}</strong> ·{' '}
                                {fmtUsd(u.effectivePlan.tarifaMensual)}/
                                {u.effectivePlan.cicloFacturacion === 'ANUAL' ? 'año' : 'mes'}
                              </>
                            ) : (
                              'Sin plan ni empresa vinculada'
                            )}
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() => openUserPlanEditor(u)}
                              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <SlidersHorizontal className="h-3 w-3" />
                              {hasExplicit ? 'Plan' : 'Asignar plan'}
                            </button>
                            {canDelete && (
                              <button
                                type="button"
                                disabled={deletingUserId === u.id}
                                onClick={() => handleDeleteUnusedUser(u)}
                                className="inline-flex items-center gap-1 rounded border border-red-200 bg-white px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 disabled:opacity-60"
                              >
                                <Trash2 className="h-3 w-3" />
                                Eliminar
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 2: Usuarios registrados */}
        {activeTab === 'usuarios' && (
          <div className="space-y-3">
            {/* Mobile Cards */}
            <div className="space-y-2.5 md:hidden">
              {filteredUsers.length === 0 ? (
                <div className="rounded-lg border border-slate-200 bg-white px-4 py-8 text-center text-xs text-slate-500">
                  No hay usuarios registrados que coincidan con la búsqueda.
                </div>
              ) : (
                filteredUsers.map((u) => {
                  const hasPlanOrRole = u.isAccountant || Boolean(u.planConfig);
                  const stMeta = SUBSCRIPTION_STATUS_META[u.effectivePlan.estadoPago];
                  const trialLeft = u.effectivePlan.diasRestantesPrueba;
                  const dupName = isDuplicateName(u.displayName);
                  return (
                    <div key={u.id} className="rounded-lg border border-slate-200 bg-white p-3.5 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate font-semibold text-slate-900">{u.email}</span>
                            {u.isAccountant && (
                              <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                                Contador
                              </span>
                            )}
                            {dupName && (
                              <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">
                                Posible duplicado
                              </span>
                            )}
                          </div>
                          {u.displayName && (
                            <div className="text-[11px] text-slate-500">{u.displayName}</div>
                          )}
                        </div>
                        <span
                          className={`shrink-0 rounded border px-2 py-0.5 text-[10px] font-semibold ${
                            hasPlanOrRole
                              ? stMeta.badgeClass
                              : 'border-slate-300 bg-slate-50 text-slate-600'
                          }`}
                        >
                          {!hasPlanOrRole
                            ? 'Sin plan'
                            : u.effectivePlan.estadoPago === 'PRUEBA' && trialLeft !== undefined
                              ? `Prueba (${Math.max(0, trialLeft)} d)`
                              : stMeta.label}
                        </span>
                      </div>
                      <div className="mt-2 grid grid-cols-3 gap-2 border-t border-slate-100 pt-2 text-[11px]">
                        <div>
                          <div className="text-slate-400">Plan</div>
                          <div className="font-semibold text-slate-800">
                            {hasPlanOrRole ? u.effectivePlan.planShortName : '—'}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-400">Tarifa</div>
                          <div className="font-semibold tabular-nums text-slate-800">
                            {hasPlanOrRole ? (
                              <>
                                {fmtUsd(u.effectivePlan.tarifaMensual + (u.extraMonthlyCost ?? 0))}
                                <span className="text-[10px] font-normal text-slate-500">
                                  /{u.effectivePlan.cicloFacturacion === 'ANUAL' ? 'año' : 'mes'}
                                </span>
                              </>
                            ) : (
                              '—'
                            )}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-400">{u.isAccountant ? 'Cupo RUCs' : 'Empresas'}</div>
                          <div className="font-semibold tabular-nums text-slate-800">
                            {u.isAccountant
                              ? `${(u.linkedCompanies ?? []).length}/${u.maxRucs ?? u.effectivePlan.maxRucs ?? 5}`
                              : u.companiesCount}
                          </div>
                        </div>
                      </div>
                      {(u.linkedCompanies ?? []).length > 0 && (
                        <div className="mt-2 space-y-0.5 rounded border border-slate-100 bg-slate-50 px-2.5 py-1.5 text-[10px] text-slate-600">
                          {(u.linkedCompanies ?? []).map((lc) => (
                            <div key={lc.id} className="truncate">
                              <span className="font-mono text-slate-500">{lc.ruc}</span> · {lc.razonSocial || lc.nombreComercial}
                            </div>
                          ))}
                        </div>
                      )}
                      <div className="mt-1.5 text-[10px] font-mono text-slate-500">
                        RUC: {u.ruc || '—'} · Registro: {fmtShortDate(u.createdAt)}
                      </div>
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => openUserPlanEditor(u)}
                          className="inline-flex flex-1 items-center justify-center gap-1 rounded border border-slate-300 bg-white px-2 py-1.5 text-[11px] font-medium text-slate-700"
                        >
                          <SlidersHorizontal className="h-3 w-3" />
                          Plan
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleQuickUserTrial(u)}
                          className="inline-flex flex-1 items-center justify-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-1.5 text-[11px] font-medium text-blue-700"
                        >
                          <Clock className="h-3 w-3" />
                          +7d prueba
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleQuickUserSuspendToggle(u)}
                          className={`inline-flex flex-1 items-center justify-center gap-1 rounded border px-2 py-1.5 text-[11px] font-medium ${
                            u.effectivePlan.estadoPago === 'SUSPENDIDO'
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'border-red-200 bg-red-50 text-red-700'
                          }`}
                        >
                          {u.effectivePlan.estadoPago === 'SUSPENDIDO' ? 'Activar' : 'Suspender'}
                        </button>
                        {(u.linkedCompanies ?? []).length === 0 && u.companiesCount === 0 && (
                          <button
                            type="button"
                            disabled={deletingUserId === u.id}
                            onClick={() => handleDeleteUnusedUser(u)}
                            className="inline-flex items-center justify-center gap-1 rounded border border-red-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-red-700 hover:bg-red-50 disabled:opacity-60"
                          >
                            <Trash2 className="h-3 w-3" />
                            Eliminar
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Desktop Table */}
            <div className="hidden overflow-hidden rounded-lg border border-slate-200 bg-white md:block">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Correo / Usuario</th>
                      <th className="px-3 py-2.5 font-semibold">RUC principal</th>
                      <th className="px-3 py-2.5 font-semibold">Plan</th>
                      <th className="px-3 py-2.5 font-semibold">Estado</th>
                      <th className="px-3 py-2.5 font-semibold text-right">Tarifa</th>
                      <th className="px-3 py-2.5 font-semibold text-right">Empresas</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredUsers.map((u) => {
                      const hasPlanOrRole = u.isAccountant || Boolean(u.planConfig);
                      const stMeta = SUBSCRIPTION_STATUS_META[u.effectivePlan.estadoPago];
                      const trialLeft = u.effectivePlan.diasRestantesPrueba;
                      const dupName = isDuplicateName(u.displayName);
                      return (
                        <tr key={u.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-2.5">
                            <div className="flex flex-wrap items-center gap-1.5 font-medium text-slate-900">
                              <span>{u.email}</span>
                              {u.isAccountant && (
                                <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                                  Contador
                                </span>
                              )}
                              {dupName && (
                                <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">
                                  Posible duplicado
                                </span>
                              )}
                            </div>
                            {u.displayName && (
                              <div className="text-[11px] text-slate-500">{u.displayName}</div>
                            )}
                            {(u.linkedCompanies ?? []).length > 0 && (
                              <div className="mt-1 space-y-0.5 text-[10px] text-slate-500">
                                {(u.linkedCompanies ?? []).map((lc) => (
                                  <div key={lc.id} className="truncate">
                                    <span className="font-mono">{lc.ruc}</span> · {lc.razonSocial || lc.nombreComercial}
                                  </div>
                                ))}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 font-mono text-[11px] tabular-nums text-slate-600">
                            {u.ruc || '—'}
                          </td>
                          <td className="px-3 py-2.5 font-semibold text-slate-800">
                            {hasPlanOrRole ? u.effectivePlan.planShortName : '—'}
                          </td>
                          <td className="px-3 py-2.5">
                            <span
                              className={`inline-flex items-center rounded border px-2 py-0.5 text-[10px] font-semibold ${
                                hasPlanOrRole
                                  ? stMeta.badgeClass
                                  : 'border-slate-300 bg-slate-50 text-slate-600'
                              }`}
                            >
                              {!hasPlanOrRole
                                ? 'Sin plan'
                                : u.effectivePlan.estadoPago === 'PRUEBA' && trialLeft !== undefined
                                  ? `Prueba (${Math.max(0, trialLeft)} d)`
                                  : stMeta.label}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-slate-900">
                            {hasPlanOrRole ? (
                              <>
                                <div>
                                  {fmtUsd(u.effectivePlan.tarifaMensual + (u.extraMonthlyCost ?? 0))}
                                  <span className="text-[10px] font-normal text-slate-500">
                                    /{u.effectivePlan.cicloFacturacion === 'ANUAL' ? 'año' : 'mes'}
                                  </span>
                                </div>
                                {u.effectivePlan.cicloFacturacion === 'ANUAL' && (
                                  <div className="text-[10px] font-semibold text-emerald-700">
                                    Anual
                                  </div>
                                )}
                                {(u.extraCompaniesCount ?? 0) > 0 && (
                                  <div className="text-[10px] font-normal text-amber-700">
                                    +$6 × {u.extraCompaniesCount} extra
                                  </div>
                                )}
                                {u.effectivePlan.estadoPago === 'ACTIVO' && u.effectivePlan.fechaVencimiento && (
                                  <div className="text-[10px] font-normal text-slate-500">
                                    Vence {u.effectivePlan.fechaVencimiento}
                                  </div>
                                )}
                              </>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-slate-800">
                            {u.isAccountant
                              ? `${(u.linkedCompanies ?? []).length} / ${u.maxRucs ?? u.effectivePlan.maxRucs ?? 5}`
                              : u.companiesCount}
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => openUserPlanEditor(u)}
                                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                              >
                                <SlidersHorizontal className="h-3 w-3" />
                                Plan
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleQuickUserTrial(u)}
                                className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-100"
                              >
                                <Clock className="h-3 w-3" />
                                +7d
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleQuickUserSuspendToggle(u)}
                                className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium ${
                                  u.effectivePlan.estadoPago === 'SUSPENDIDO'
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                    : 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                                }`}
                              >
                                {u.effectivePlan.estadoPago === 'SUSPENDIDO' ? 'Activar' : 'Suspender'}
                              </button>
                              {(u.linkedCompanies ?? []).length === 0 && u.companiesCount === 0 && (
                                <button
                                  type="button"
                                  disabled={deletingUserId === u.id}
                                  onClick={() => handleDeleteUnusedUser(u)}
                                  className="inline-flex items-center gap-1 rounded border border-red-200 bg-white px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 disabled:opacity-60"
                                  title="Eliminar cuenta sin empresas vinculadas"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: Servicio Técnico y Estado */}
        {activeTab === 'soporte' && (
          <div className="space-y-4">
            {health && (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-lg border border-slate-200 bg-white p-3.5">
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                    <Activity className="h-3.5 w-3.5 text-emerald-600" />
                    Base de datos
                  </div>
                  <div className="mt-1 text-sm font-bold tabular-nums text-emerald-700">
                    Operativa ({health.dbLatencyMs} ms)
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-3.5">
                  <div className="text-[11px] text-slate-500">Sesiones activas</div>
                  <div className="mt-1 text-sm font-bold tabular-nums text-slate-900">
                    {health.activeSessions}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-3.5">
                  <div className="text-[11px] text-slate-500">Cola SRI pendiente</div>
                  <div className="mt-1 text-sm font-bold tabular-nums text-slate-900">
                    {health.pendingSriJobs}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-3.5">
                  <div className="text-[11px] text-slate-500">Envíos SRI fallidos</div>
                  <div
                    className={`mt-1 text-sm font-bold tabular-nums ${
                      health.deadLetterJobs > 0 ? 'text-red-600' : 'text-slate-900'
                    }`}
                  >
                    {health.deadLetterJobs}
                  </div>
                </div>
              </div>
            )}

            {/* Registered Bank Accounts Manager */}
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                    <Landmark className="h-4 w-4 text-fiscal-700" />
                    Cuentas bancarias para pagos y notificaciones
                  </h3>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Registra una o varias cuentas. Cuando un cliente solicite datos para pagar o validar su plan (precios con IVA incluido), podrás elegir cuáles enviar por notificación.
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={handleAddBankAccountRow}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Agregar cuenta
                  </button>
                  <button
                    type="button"
                    disabled={savingBanks}
                    onClick={() => void handleSaveBankAccounts()}
                    className="inline-flex items-center gap-1 rounded-md bg-fiscal-700 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-fiscal-800 disabled:opacity-60"
                  >
                    {savingBanks && <Loader2 className="h-3 w-3 animate-spin" />}
                    Guardar cuentas
                  </button>
                </div>
              </div>

              {bankError && (
                <div
                  role="alert"
                  className="mt-2.5 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
                >
                  {bankError}
                </div>
              )}

              {bankAccounts.length === 0 ? (
                <div className="mt-3 rounded-md border border-dashed border-slate-200 bg-slate-50 px-3 py-4 text-center text-xs text-slate-500">
                  No has registrado cuentas bancarias todavía. Usa &quot;Agregar cuenta&quot; para registrar tus bancos.
                </div>
              ) : (
                <div className="mt-3 space-y-2.5">
                  {bankAccounts.map((acct, idx) => (
                    <div
                      key={acct.id}
                      className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3 sm:grid-cols-6"
                    >
                      <input
                        type="text"
                        value={acct.banco}
                        onChange={(e) =>
                          setBankAccounts((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, banco: e.target.value } : x))
                          )
                        }
                        placeholder="Banco (ej: Pichincha)"
                        className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-fiscal-600 focus:outline-none sm:col-span-1"
                      />
                      <select
                        value={acct.tipoCuenta}
                        onChange={(e) =>
                          setBankAccounts((prev) =>
                            prev.map((x, i) =>
                              i === idx
                                ? { ...x, tipoCuenta: e.target.value === 'Corriente' ? 'Corriente' : 'Ahorros' }
                                : x
                            )
                          )
                        }
                        className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs focus:border-fiscal-600 focus:outline-none sm:col-span-1"
                      >
                        <option value="Ahorros">Ahorros</option>
                        <option value="Corriente">Corriente</option>
                      </select>
                      <input
                        type="text"
                        value={acct.numeroCuenta}
                        onChange={(e) =>
                          setBankAccounts((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, numeroCuenta: e.target.value } : x))
                          )
                        }
                        placeholder="N.º de cuenta"
                        className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono focus:border-fiscal-600 focus:outline-none sm:col-span-1"
                      />
                      <input
                        type="text"
                        value={acct.titular}
                        onChange={(e) =>
                          setBankAccounts((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, titular: e.target.value } : x))
                          )
                        }
                        placeholder="Titular"
                        className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-fiscal-600 focus:outline-none sm:col-span-1"
                      />
                      <input
                        type="text"
                        value={acct.identificacion}
                        onChange={(e) =>
                          setBankAccounts((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, identificacion: e.target.value } : x))
                          )
                        }
                        placeholder="CI / RUC"
                        className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono focus:border-fiscal-600 focus:outline-none sm:col-span-1"
                      />
                      <div className="flex items-center justify-between gap-2 sm:col-span-1">
                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-700">
                          <input
                            type="checkbox"
                            checked={acct.activo}
                            onChange={(e) =>
                              setBankAccounts((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, activo: e.target.checked } : x))
                              )
                            }
                            className="h-3.5 w-3.5 rounded border-slate-300 text-fiscal-700"
                          />
                          Activa
                        </label>
                        <button
                          type="button"
                          onClick={() =>
                            setBankAccounts((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="rounded p-1 text-red-600 hover:bg-red-50"
                          title="Quitar cuenta"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {(() => {
              const activeCount = tickets.filter(
                (t) => t.estado === 'ABIERTO' || t.estado === 'EN_PROCESO'
              ).length;
              const resolvedCount = tickets.filter((t) => t.estado === 'RESUELTO').length;
              const canceledCount = tickets.filter((t) => t.estado === 'CANCELADO').length;
              const unreadClosedCount = tickets.filter(
                (t) =>
                  (t.estado === 'RESUELTO' || t.estado === 'CANCELADO') &&
                  isTicketUnreadForAdmin(t, adminReadMap)
              ).length;
              const filteredTickets = tickets.filter((t) => {
                if (ticketFilter === 'ACTIVAS') {
                  return t.estado === 'ABIERTO' || t.estado === 'EN_PROCESO';
                }
                if (ticketFilter === 'RESUELTAS') return t.estado === 'RESUELTO';
                if (ticketFilter === 'CANCELADAS') return t.estado === 'CANCELADO';
                return true;
              });

              const filterTabs: Array<{
                id: 'ALL' | 'ACTIVAS' | 'RESUELTAS' | 'CANCELADAS';
                label: string;
                count: number;
              }> = [
                { id: 'ALL', label: 'Todas', count: tickets.length },
                { id: 'ACTIVAS', label: 'Activas', count: activeCount },
                { id: 'RESUELTAS', label: 'Resueltas', count: resolvedCount },
                { id: 'CANCELADAS', label: 'Canceladas', count: canceledCount },
              ];

              return (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {filterTabs.map((tab) => {
                        const isActive = ticketFilter === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setTicketFilter(tab.id)}
                            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                              isActive
                                ? 'border-fiscal-700 bg-fiscal-700 text-white'
                                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            <span>{tab.label}</span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                                isActive
                                  ? 'bg-white/20 text-white'
                                  : 'bg-white text-slate-600'
                              }`}
                            >
                              {tab.count}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {unreadClosedCount > 0 && (
                      <button
                        type="button"
                        onClick={handleMarkAllClosedRead}
                        className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                      >
                        <CheckCheck className="h-3.5 w-3.5" />
                        Marcar resueltas como leídas ({unreadClosedCount})
                      </button>
                    )}
                  </div>

                  {filteredTickets.length === 0 ? (
                    <div className="rounded-lg border border-slate-200 bg-white px-4 py-10 text-center text-xs text-slate-500">
                      {tickets.length === 0
                        ? 'No hay solicitudes de servicio técnico registradas.'
                        : 'No hay solicitudes en esta categoría.'}
                    </div>
                  ) : (
                    filteredTickets.map((t) => {
                      const meta = TICKET_STATUS_META[t.estado] ?? TICKET_STATUS_META.ABIERTO;
                      const draftReply = ticketReplies[t.id] ?? t.respuestaSoporte;
                      const isBankPickerOpen = bankPickerTicketId === t.id;
                      const tktError = ticketErrors[t.id];
                      const isClosedTicket = t.estado === 'RESUELTO' || t.estado === 'CANCELADO';
                      const isUnreadClosed =
                        isClosedTicket && isTicketUnreadForAdmin(t, adminReadMap);
                      return (
                        <div
                          key={t.id}
                          className={`rounded-lg border bg-white p-4 ${
                            isUnreadClosed ? 'border-emerald-300 ring-1 ring-emerald-100' : 'border-slate-200'
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono text-xs text-slate-400">#{t.id}</span>
                                <span className="text-sm font-semibold text-slate-900">{t.asunto}</span>
                                <span
                                  className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${meta.cls}`}
                                >
                                  {meta.label}
                                </span>
                                {isClosedTicket && (
                                  <span
                                    className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${
                                      isUnreadClosed
                                        ? 'border-blue-200 bg-blue-50 text-blue-700'
                                        : 'border-slate-200 bg-slate-50 text-slate-500'
                                    }`}
                                  >
                                    {isUnreadClosed ? 'No leída' : 'Leída'}
                                  </span>
                                )}
                                {t.prioridad === 'ALTA' && (
                                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-red-700">
                                    <AlertTriangle className="h-3 w-3" /> Urgente
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 text-[11px] text-slate-500">
                                {TICKET_CAT_LABELS[t.categoria] ?? t.categoria} · RUC {t.ruc || '—'} ·{' '}
                                {t.razonSocial || '—'} · {t.contactoEmail} · {fmtShortDate(t.createdAt)}
                              </div>
                            </div>
                            {isUnreadClosed && (
                              <button
                                type="button"
                                onClick={() => handleMarkAdminTicketRead(t)}
                                className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                              >
                                <Check className="h-3 w-3" />
                                Marcar como leída
                              </button>
                            )}
                          </div>

                      <p className="mt-2.5 whitespace-pre-line text-xs leading-relaxed text-slate-700">
                        {t.descripcion}
                      </p>

                      {t.paymentMeta && (
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2.5 text-xs">
                          <div className="text-blue-900">
                            <span className="font-semibold">
                              Solicitud de plan: {PLAN_CATALOG[t.paymentMeta.planId]?.nombreCorto || t.paymentMeta.planId}
                            </span>
                            {t.paymentMeta.addonInventarios ? ' + Inv.' : ''}
                            {t.paymentMeta.addonContabilidad ? ' + NIIF' : ''}
                            {' · '}
                            <span
                              className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                                t.paymentMeta.cicloFacturacion === 'ANUAL'
                                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                                  : 'border-slate-300 bg-white text-slate-700'
                              }`}
                            >
                              {t.paymentMeta.cicloFacturacion === 'ANUAL' ? 'Anual (365 d)' : 'Mensual (30 d)'}
                            </span>
                            {' · '}
                            <span className="font-mono font-semibold">
                              ${t.paymentMeta.montoReportado.toFixed(2)} (IVA incl.)
                            </span>
                            {' · Ref: '}
                            <span className="font-mono">{t.paymentMeta.referencia}</span>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {t.paymentMeta.hasProof && (
                              <button
                                type="button"
                                disabled={proofLoadingId === t.id}
                                onClick={() => void handleViewProof(t.id)}
                                className="inline-flex items-center gap-1 rounded-md border border-blue-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-50 disabled:opacity-60"
                              >
                                {proofLoadingId === t.id ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Eye className="h-3 w-3" />
                                )}
                                Ver comprobante
                              </button>
                            )}
                            {t.estado !== 'RESUELTO' && t.estado !== 'CANCELADO' && (
                              <button
                                type="button"
                                disabled={approvingTicketId === t.id}
                                onClick={() => void handleApproveActivation(t)}
                                className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                              >
                                {approvingTicketId === t.id ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <CheckCircle2 className="h-3 w-3" />
                                )}
                                {t.paymentMeta.cicloFacturacion === 'ANUAL'
                                  ? 'Aprobar año (365 d)'
                                  : 'Aprobar mes (30 d)'}
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                      {isBankPickerOpen && (
                        <div className="mt-3 rounded-lg border border-indigo-200 bg-indigo-50/70 p-3 text-xs">
                          <div className="mb-2 flex items-center justify-between">
                            <span className="font-semibold text-indigo-900">
                              Elige una o varias cuentas bancarias para enviar por notificación
                            </span>
                            <button
                              type="button"
                              onClick={() => setBankPickerTicketId(null)}
                              className="text-indigo-700 hover:text-indigo-900"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                          {bankAccounts.filter((a) => a.activo).length === 0 ? (
                            <p className="text-[11px] text-indigo-800">
                              Primero agrega y guarda al menos una cuenta activa en el recuadro superior &quot;Cuentas bancarias para pagos&quot;.
                            </p>
                          ) : (
                            <div className="space-y-1.5">
                              {bankAccounts
                                .filter((a) => a.activo)
                                .map((a) => {
                                  const checked = selectedBankIds.includes(a.id);
                                  return (
                                    <label
                                      key={a.id}
                                      className="flex cursor-pointer items-center gap-2 rounded-md border border-indigo-200 bg-white px-2.5 py-1.5 text-[11px] text-slate-800"
                                    >
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={(e) =>
                                          setSelectedBankIds((prev) =>
                                            e.target.checked
                                              ? [...prev, a.id]
                                              : prev.filter((id) => id !== a.id)
                                          )
                                        }
                                        className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-700"
                                      />
                                      <span className="font-semibold">{a.banco}</span>
                                      <span className="text-slate-500">({a.tipoCuenta})</span>
                                      <span className="font-mono">{a.numeroCuenta}</span>
                                      <span className="truncate text-slate-500">· {a.titular}</span>
                                    </label>
                                  );
                                })}
                              <div className="flex justify-end gap-2 pt-1">
                                <button
                                  type="button"
                                  disabled={updatingTicketId === t.id}
                                  onClick={() => void handleSendSelectedBanks(t)}
                                  className="inline-flex items-center gap-1 rounded-md bg-indigo-700 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-indigo-800 disabled:opacity-60"
                                >
                                  {updatingTicketId === t.id ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <Send className="h-3 w-3" />
                                  )}
                                  Enviar {selectedBankIds.length} cuenta(s) al cliente
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {tktError && (
                        <div
                          role="alert"
                          className="mt-2.5 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
                        >
                          {tktError}
                        </div>
                      )}

                      <div className="mt-3 space-y-2 border-t border-slate-100 pt-3">
                        {isClosedTicket ? (
                          <>
                            {t.respuestaSoporte?.trim() && (
                              <div>
                                <div className="mb-1 text-[11px] font-medium text-slate-500">
                                  Respuesta / notificación enviada al cliente
                                </div>
                                <div className="whitespace-pre-line rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-700">
                                  {t.respuestaSoporte}
                                </div>
                              </div>
                            )}
                            <div className="flex justify-end">
                              {t.estado === 'RESUELTO' ? (
                                <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[11px] font-semibold text-emerald-700">
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  Resuelta
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-100 px-3 py-1.5 text-[11px] font-semibold text-slate-600">
                                  <XCircle className="h-3.5 w-3.5" />
                                  Cancelada
                                </span>
                              )}
                            </div>
                          </>
                        ) : (
                          <>
                            <div>
                              <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                                <label className="block text-[11px] font-medium text-slate-600">
                                  Respuesta / notificación al cliente
                                </label>
                                <button
                                  type="button"
                                  onClick={() => openBankPickerForTicket(t.id)}
                                  className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-800 hover:bg-indigo-100"
                                >
                                  <Landmark className="h-3 w-3" />
                                  Enviar cuenta(s) bancaria(s)
                                </button>
                              </div>
                              <textarea
                                rows={2}
                                value={draftReply}
                                onChange={(e) =>
                                  setTicketReplies((prev) => ({ ...prev, [t.id]: e.target.value }))
                                }
                                placeholder="Ej: Pago confirmado, cuenta reactivada / Reintento SRI completado"
                                className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs focus:border-fiscal-600 focus:outline-none"
                              />
                            </div>
                            <div className="flex flex-wrap justify-end gap-1.5">
                              <button
                                type="button"
                                disabled={updatingTicketId === t.id}
                                onClick={() => void handleUpdateTicket(t, 'EN_PROCESO')}
                                className="rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-[11px] font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-60"
                              >
                                En proceso
                              </button>
                              <button
                                type="button"
                                disabled={updatingTicketId === t.id}
                                onClick={() => void handleUpdateTicket(t, 'CANCELADO')}
                                className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-red-600 hover:bg-red-50 disabled:opacity-60"
                              >
                                <XCircle className="h-3 w-3" />
                                Cancelar
                              </button>
                              <button
                                type="button"
                                disabled={updatingTicketId === t.id}
                                onClick={() => void handleUpdateTicket(t, 'RESUELTO')}
                                className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                              >
                                {updatingTicketId === t.id ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <CheckCircle2 className="h-3 w-3" />
                                )}
                                Marcar resuelto
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                      </div>
                    );
                  })
                )}
                </div>
              );
            })()}
          </div>
        )}

        {/* TAB 4: Migración, Auditoría Global y Parámetros Laborales (SBU / IESS) */}
        {activeTab === 'auditoria' && (
          <div className="space-y-6">
            <PlatformBackupPanel
              onImported={() => {
                void loadAll();
                void loadLaborParams();
                void loadGlobalAudit(auditFilter);
              }}
            />

            {/* Parámetros Laborales Ecuador (SBU / IESS) */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Parámetros Laborales Ecuador (SBU / IESS)
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Actualizables sin redeploy. Cada cambio se valida numéricamente, impacta de inmediato en el cálculo de roles de pago y deja registro inmutable en <span className="font-mono">audit_log</span>.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void loadLaborParams()}
                  disabled={laborLoading}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${laborLoading ? 'animate-spin' : ''}`} />
                  Recargar
                </button>
              </div>

              {laborError && (
                <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                  {laborError}
                </div>
              )}

              <div className="mt-4 grid gap-5 lg:grid-cols-5">
                <div className="overflow-x-auto rounded-lg border border-slate-200 lg:col-span-3">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                      <tr>
                        <th className="px-3 py-2">Año</th>
                        <th className="px-3 py-2 text-right">SBU ($)</th>
                        <th className="px-3 py-2 text-right">IESS Pers.</th>
                        <th className="px-3 py-2 text-right">IESS Patr.</th>
                        <th className="px-3 py-2 text-right">F. Reserva</th>
                        <th className="px-3 py-2">Fuente</th>
                        <th className="px-3 py-2 text-right">Acción</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {laborParams.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-3 py-6 text-center text-slate-500">
                            {laborLoading ? 'Cargando parámetros...' : 'Sin registros en parametros_laborales_ecuador.'}
                          </td>
                        </tr>
                      ) : (
                        laborParams.map((item) => (
                          <tr key={item.anio} className="hover:bg-slate-50/70">
                            <td className="px-3 py-2 font-mono font-bold text-slate-900">{item.anio}</td>
                            <td className="px-3 py-2 text-right font-mono font-semibold text-emerald-700">
                              ${item.sbu.toFixed(2)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono text-slate-700">
                              {item.pctIessPersonal}%
                            </td>
                            <td className="px-3 py-2 text-right font-mono text-slate-700">
                              {item.pctIessPatronal}%
                            </td>
                            <td className="px-3 py-2 text-right font-mono text-slate-700">
                              {item.pctFondoReserva}%
                            </td>
                            <td className="max-w-[180px] truncate px-3 py-2 text-slate-500" title={item.fuenteOficial}>
                              {item.fuenteOficial}
                            </td>
                            <td className="px-3 py-2 text-right">
                              <button
                                type="button"
                                onClick={() =>
                                  setLaborDraft({
                                    anio: String(item.anio),
                                    sbu: item.sbu.toFixed(2),
                                    pctIessPersonal: String(item.pctIessPersonal),
                                    pctIessPatronal: String(item.pctIessPatronal),
                                    pctFondoReserva: String(item.pctFondoReserva),
                                    pctProvXiii: String(item.pctProvXiii),
                                    pctProvVacaciones: String(item.pctProvVacaciones),
                                    vigenteDesde: item.vigenteDesde,
                                    fuenteOficial: item.fuenteOficial,
                                  })
                                }
                                className="rounded border border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                              >
                                Editar
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                <form
                  onSubmit={handleSaveLaborParam}
                  className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4 lg:col-span-2"
                >
                  <div className="text-xs font-bold text-slate-800">
                    Crear / actualizar vigencia
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-slate-600">Año</label>
                      <input
                        type="number"
                        min={2020}
                        max={2100}
                        required
                        value={laborDraft.anio}
                        onChange={(e) => setLaborDraft((d) => ({ ...d, anio: e.target.value }))}
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono focus:border-fiscal-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-slate-600">SBU ($ USD)</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        required
                        value={laborDraft.sbu}
                        onChange={(e) => setLaborDraft((d) => ({ ...d, sbu: e.target.value }))}
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono focus:border-fiscal-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-slate-600">IESS Personal (%)</label>
                      <input
                        type="number"
                        step="0.001"
                        min="0"
                        max="100"
                        required
                        value={laborDraft.pctIessPersonal}
                        onChange={(e) => setLaborDraft((d) => ({ ...d, pctIessPersonal: e.target.value }))}
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono focus:border-fiscal-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-slate-600">IESS Patronal (%)</label>
                      <input
                        type="number"
                        step="0.001"
                        min="0"
                        max="100"
                        required
                        value={laborDraft.pctIessPatronal}
                        onChange={(e) => setLaborDraft((d) => ({ ...d, pctIessPatronal: e.target.value }))}
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono focus:border-fiscal-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-slate-600">Fondo Reserva (%)</label>
                      <input
                        type="number"
                        step="0.001"
                        min="0"
                        max="100"
                        required
                        value={laborDraft.pctFondoReserva}
                        onChange={(e) => setLaborDraft((d) => ({ ...d, pctFondoReserva: e.target.value }))}
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono focus:border-fiscal-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-slate-600">Vigente desde</label>
                      <input
                        type="date"
                        value={laborDraft.vigenteDesde}
                        onChange={(e) => setLaborDraft((d) => ({ ...d, vigenteDesde: e.target.value }))}
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono focus:border-fiscal-600 focus:outline-none"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">Fuente oficial / acuerdo MDT</label>
                    <input
                      type="text"
                      value={laborDraft.fuenteOficial}
                      onChange={(e) => setLaborDraft((d) => ({ ...d, fuenteOficial: e.target.value }))}
                      placeholder="Ej. Acuerdo Ministerial MDT-2026-..."
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-fiscal-600 focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={laborSaving}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
                  >
                    {laborSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                    Guardar y auditar
                  </button>
                </form>
              </div>
            </section>

            {/* Auditoría Global Inmutable */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Auditoría Global (<span className="font-mono">audit_log</span> inmutable)
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Protegida por <span className="font-mono">trg_audit_immutable</span>. Las vistas de cada empresa excluyen automáticamente filas con <span className="font-mono">ruc_account_id = NULL</span>; aquí puedes inspeccionarlas por separado.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'ALL', label: `Todos (${globalAudit?.counts.total ?? 0})` },
                      { id: 'OPERATIVOS', label: `Operativos (${globalAudit?.counts.operativos ?? 0})` },
                      { id: 'HUERFANOS', label: `Huérfanos / Sistema (${globalAudit?.counts.huerfanos ?? 0})` },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setAuditFilter(f.id)}
                      className={`rounded-md border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                        auditFilter === f.id
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => void loadGlobalAudit(auditFilter)}
                    disabled={auditLoading}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3 w-3 ${auditLoading ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>

              {auditError && (
                <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                  {auditError}
                </div>
              )}

              <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                    <tr>
                      <th className="px-3 py-2">Fecha</th>
                      <th className="px-3 py-2">Origen</th>
                      <th className="px-3 py-2">Empresa / RUC</th>
                      <th className="px-3 py-2">Tabla</th>
                      <th className="px-3 py-2">Acción</th>
                      <th className="px-3 py-2">Registro</th>
                      <th className="px-3 py-2">Actor</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {!globalAudit || globalAudit.items.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-3 py-8 text-center text-slate-500">
                          {auditLoading ? 'Cargando registros de auditoría...' : 'No hay registros para este filtro.'}
                        </td>
                      </tr>
                    ) : (
                      globalAudit.items.map((row) => (
                        <tr key={row.id} className={row.esHuerfanoSistema ? 'bg-amber-50/30' : 'hover:bg-slate-50/70'}>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-slate-600">
                            {new Date(row.createdAt).toLocaleString('es-EC')}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2">
                            {row.esHuerfanoSistema ? (
                              <span className="inline-flex items-center rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                HUÉRFANO / SISTEMA
                              </span>
                            ) : (
                              <span className="inline-flex items-center rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                                OPERATIVO
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-[11px]">
                            {row.esHuerfanoSistema ? (
                              <span className="font-mono text-slate-400">ruc_account_id: NULL</span>
                            ) : (
                              <div>
                                <div className="font-semibold text-slate-800">
                                  {row.razonSocial || `Tenant #${row.rucAccountId}`}
                                </div>
                                <div className="font-mono text-slate-500">{row.ruc || '—'}</div>
                              </div>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-slate-700">
                            {row.tabla}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2">
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-800">
                              {row.accion}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-slate-600">
                            {row.registroId || '—'}
                          </td>
                          <td className="max-w-[180px] truncate px-3 py-2 text-[11px] text-slate-600" title={row.actorEmail || ''}>
                            {row.actorEmail || row.actorName || (row.despuesJson && typeof row.despuesJson.actualizadoPor === 'string' ? String(row.despuesJson.actualizadoPor) : '—')}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}
      </main>

      {/* Modal: Edit Plan, Payment Status & Modules (Company OR User/Contador) */}
      {(editingCompany || editingUser) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleSavePlan}
            className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Gestionar plan y módulos ·{' '}
                  {editingCompany
                    ? editingCompany.razonSocial
                    : editingUser?.displayName || editingUser?.email}
                </h2>
                <p className="font-mono text-[11px] text-slate-500">
                  {editingCompany
                    ? `RUC ${editingCompany.ruc}`
                    : `${editingUser?.email || ''}${editingUser?.ruc ? ` · RUC ${editingUser.ruc}` : ''}`}
                </p>
              </div>
              <button
                type="button"
                onClick={closePlanEditor}
                className="rounded p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-5">
              {/* Billing Cycle & Plan Selection */}
              <div>
                <label className="mb-2 block text-xs font-semibold text-slate-700">
                  Ciclo de facturación
                </label>
                <div className="mb-3 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => applyPlanPreset(editPlanId, 'MENSUAL', editAddonInv, editAddonCont)}
                    className={`rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                      editCiclo === 'MENSUAL'
                        ? 'border-fiscal-600 bg-fiscal-50 text-fiscal-800'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    Mensual (30 días)
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPlanPreset(editPlanId, 'ANUAL', editAddonInv, editAddonCont)}
                    className={`rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                      editCiclo === 'ANUAL'
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    Anual (365 días · ahorra 2 meses)
                  </button>
                </div>

                <label className="mb-2 block text-xs font-semibold text-slate-700">
                  Plan asignado
                </label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {PLAN_ORDER.map((pid) => {
                    const def = PLAN_CATALOG[pid];
                    const selected = editPlanId === pid;
                    return (
                      <button
                        key={pid}
                        type="button"
                        onClick={() => applyPlanPreset(pid, editCiclo, editAddonInv, editAddonCont)}
                        className={`rounded-lg border p-3 text-left transition-colors ${
                          selected
                            ? 'border-fiscal-600 bg-fiscal-50'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-slate-900">{def.nombre}</span>
                          <span className="text-xs font-semibold tabular-nums text-fiscal-700">
                            {editCiclo === 'ANUAL'
                              ? `$${def.precioAnual}/año`
                              : `$${def.precioMensual}/mes`}
                            <span className="ml-1 text-[10px] font-medium text-emerald-700">
                              IVA incl.
                            </span>
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-slate-500">{def.resumen}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Add-ons */}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-slate-200 px-3 py-2 text-xs">
                  <input
                    type="checkbox"
                    checked={editAddonInv}
                    onChange={(e) =>
                      applyPlanPreset(editPlanId, editCiclo, e.target.checked, editAddonCont)
                    }
                    className="h-4 w-4 rounded border-slate-300 text-fiscal-700"
                  />
                  <div>
                    <div className="font-semibold text-slate-800">Add-on Inventarios</div>
                    <div className="text-[10px] text-slate-500">
                      {editCiclo === 'ANUAL'
                        ? `+$${PLAN_ADDON_PRICES.inventarios * 10}/año si el plan no lo incluye`
                        : `+$${PLAN_ADDON_PRICES.inventarios}/mes si el plan no lo incluye`}
                    </div>
                  </div>
                </label>
                <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-slate-200 px-3 py-2 text-xs">
                  <input
                    type="checkbox"
                    checked={editAddonCont}
                    onChange={(e) =>
                      applyPlanPreset(editPlanId, editCiclo, editAddonInv, e.target.checked)
                    }
                    className="h-4 w-4 rounded border-slate-300 text-fiscal-700"
                  />
                  <div>
                    <div className="font-semibold text-slate-800">Add-on Contabilidad NIIF</div>
                    <div className="text-[10px] text-slate-500">
                      {editCiclo === 'ANUAL'
                        ? `+$${PLAN_ADDON_PRICES.contabilidad * 10}/año si el plan no lo incluye`
                        : `+$${PLAN_ADDON_PRICES.contabilidad}/mes si el plan no lo incluye`}
                    </div>
                  </div>
                </label>
              </div>

              {/* Payment Status & Price */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Estado de pago
                  </label>
                  <select
                    value={editEstado}
                    onChange={(e) => {
                      const next = e.target.value as SubscriptionStatus;
                      const prevStatus = editEstado;
                      setEditEstado(next);
                      if (next === 'PRUEBA') {
                        setEditFechaVenc('');
                        if (!editFechaFinPrueba) {
                          setEditFechaFinPrueba(computeFutureDateISO(TRIAL_DAYS_DEFAULT));
                        }
                      } else if (next === 'ACTIVO') {
                        setEditFechaFinPrueba('');
                        if (prevStatus !== 'ACTIVO' || !editFechaVenc) {
                          setEditFechaVenc(computeFutureDateISO(editCiclo === 'ANUAL' ? 365 : 30));
                        }
                      }
                    }}
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs focus:border-fiscal-600 focus:outline-none"
                  >
                    <option value="PRUEBA">Prueba gratuita (7 días)</option>
                    <option value="ACTIVO">Activo</option>
                    <option value="PENDIENTE_PAGO">Pendiente de pago (aviso)</option>
                    <option value="SUSPENDIDO">Suspendido por pago</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    {editCiclo === 'ANUAL' ? 'Tarifa anual (USD)' : 'Tarifa mensual (USD)'}
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={editTarifa}
                    onChange={(e) => setEditTarifa(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs tabular-nums focus:border-fiscal-600 focus:outline-none"
                  />
                </div>
                <div>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <label className="block text-xs font-medium text-slate-700">
                      Fecha vencimiento
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setEditFechaVenc(computeFutureDateISO(editCiclo === 'ANUAL' ? 365 : 30))
                      }
                      className="text-[10px] font-semibold text-fiscal-700 hover:underline"
                    >
                      +{editCiclo === 'ANUAL' ? '365d' : '30d'}
                    </button>
                  </div>
                  <input
                    type="date"
                    value={editFechaVenc}
                    onChange={(e) => setEditFechaVenc(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-fiscal-600 focus:outline-none"
                  />
                </div>
              </div>

              {editPlanId === 'CONTADOR' && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-indigo-200 bg-indigo-50/70 p-3">
                  <div>
                    <label className="block text-xs font-semibold text-indigo-900">
                      Máximo de RUCs incluidos
                    </label>
                    <p className="text-[11px] text-indigo-800/80">
                      Cantidad máxima de empresas que este contador puede vincular sin cobro extra (+$6/mes por adicional).
                    </p>
                  </div>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    step={1}
                    value={editMaxRucs}
                    onChange={(e) => setEditMaxRucs(e.target.value)}
                    className="w-24 rounded-md border border-indigo-300 bg-white px-3 py-1.5 text-right text-xs font-bold tabular-nums text-slate-900 focus:border-indigo-600 focus:outline-none"
                  />
                </div>
              )}

              {editEstado === 'ACTIVO' && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] text-emerald-900">
                  Al guardar en estado <strong>Activo</strong> se elimina cualquier periodo de prueba y la vigencia del{' '}
                  <strong>{PLAN_CATALOG[editPlanId].nombreCorto} ({editCiclo === 'ANUAL' ? 'anual' : 'mensual'})</strong>{' '}
                  corre desde la fecha de activación (<strong>{todayISODate()}</strong>) hasta el{' '}
                  <strong>{editFechaVenc || computeFutureDateISO(editCiclo === 'ANUAL' ? 365 : 30)}</strong>.
                </div>
              )}

              {editEstado === 'PRUEBA' && (
                <div className="flex flex-wrap items-end gap-2 rounded-lg border border-blue-200 bg-blue-50/70 p-3">
                  <div className="flex-1 min-w-[180px]">
                    <label className="mb-1 block text-xs font-medium text-blue-900">
                      Fin del periodo de prueba
                    </label>
                    <input
                      type="date"
                      value={editFechaFinPrueba}
                      onChange={(e) => setEditFechaFinPrueba(e.target.value)}
                      className="w-full rounded-md border border-blue-300 bg-white px-3 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditFechaFinPrueba(computeFutureDateISO(TRIAL_DAYS_DEFAULT))}
                    className="inline-flex items-center gap-1 rounded-md border border-blue-300 bg-white px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-50"
                  >
                    <Clock className="h-3.5 w-3.5" />
                    +{TRIAL_DAYS_DEFAULT} días desde hoy
                  </button>
                </div>
              )}

              {editEstado === 'SUSPENDIDO' && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-red-700">
                    Motivo de suspensión (visible al cliente)
                  </label>
                  <input
                    type="text"
                    value={editMotivo}
                    onChange={(e) => setEditMotivo(e.target.value)}
                    placeholder="Ej: Mensualidad de noviembre pendiente de pago."
                    className="w-full rounded-md border border-red-300 px-3 py-2 text-xs focus:border-red-500 focus:outline-none"
                  />
                </div>
              )}

              {/* Individual Module Toggles */}
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-700">
                    Control individual de módulos
                  </label>
                  <button
                    type="button"
                    onClick={() => applyPlanPreset(editPlanId, editCiclo, editAddonInv, editAddonCont)}
                    className="text-[11px] font-medium text-fiscal-700 hover:underline"
                  >
                    Restablecer al plan
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {PLAN_MODULE_KEYS.map((key) => {
                    const meta = PLAN_MODULE_LABELS[key];
                    return (
                      <label
                        key={key}
                        className="flex cursor-pointer items-center justify-between rounded-md border border-slate-200 px-3 py-1.5 text-xs hover:bg-slate-50"
                      >
                        <span className="text-slate-700">{meta.label}</span>
                        <input
                          type="checkbox"
                          checked={Boolean(editModules[key])}
                          onChange={(e) =>
                            setEditModules((prev) => ({ ...prev, [key]: e.target.checked }))
                          }
                          className="h-4 w-4 rounded border-slate-300 text-fiscal-700"
                        />
                      </label>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Notas internas del administrador
                </label>
                <textarea
                  rows={2}
                  value={editNotas}
                  onChange={(e) => setEditNotas(e.target.value)}
                  placeholder="Observaciones de facturación, acuerdos de tarifa o historial de soporte..."
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-fiscal-600 focus:outline-none"
                />
              </div>
            </div>

            {planModalError && (
              <div
                role="alert"
                className="mx-5 mb-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
              >
                {planModalError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
              <button
                type="button"
                onClick={closePlanEditor}
                className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingPlan}
                className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-fiscal-800 disabled:opacity-60"
              >
                {savingPlan && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Guardar cambios
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Elementary Tech Support & Diagnostics */}
      {diagCompany && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Servicio Técnico · {diagCompany.razonSocial}
                </h2>
                <p className="font-mono text-[11px] text-slate-500">RUC {diagCompany.ruc}</p>
              </div>
              <button
                type="button"
                onClick={() => setDiagCompany(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              {diagLoading || !diagnostics ? (
                <div className="flex items-center justify-center py-8 text-xs text-slate-500">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Ejecutando diagnóstico rápido...
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    <div className="rounded border border-slate-200 p-2.5">
                      <div className="text-[10px] text-slate-500">Emitidos</div>
                      <div className="text-sm font-bold tabular-nums">{diagnostics.counts.comprobantes}</div>
                    </div>
                    <div className="rounded border border-slate-200 p-2.5">
                      <div className="text-[10px] text-slate-500">Compras SRI</div>
                      <div className="text-sm font-bold tabular-nums">{diagnostics.counts.recibidos}</div>
                    </div>
                    <div className="rounded border border-slate-200 p-2.5">
                      <div className="text-[10px] text-slate-500">Sesiones activas</div>
                      <div className="text-sm font-bold tabular-nums">{diagnostics.counts.activeSessions}</div>
                    </div>
                    <div className="rounded border border-slate-200 p-2.5">
                      <div className="text-[10px] text-slate-500">Errores SRI</div>
                      <div
                        className={`text-sm font-bold tabular-nums ${
                          diagnostics.counts.deadLetterJobs > 0 ? 'text-red-600' : 'text-emerald-700'
                        }`}
                      >
                        {diagnostics.counts.deadLetterJobs}
                      </div>
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                    <div>
                      <span className="font-semibold">Ambiente:</span> {diagnostics.ambiente} ·{' '}
                      <span className="font-semibold">Plan:</span> {diagnostics.planLabel}
                    </div>
                    <div className="mt-1">
                      <span className="font-semibold">Firma .p12:</span>{' '}
                      {diagnostics.hasCertificate
                        ? `${diagnostics.certFileName} (vence ${fmtShortDate(diagnostics.certNotAfter)})`
                        : 'No cargada'}
                    </div>
                    <div className="mt-1">
                      <span className="font-semibold">Última actividad:</span>{' '}
                      {fmtShortDate(diagnostics.updatedAt)}
                    </div>
                  </div>

                  {diagnostics.recentErrors.length > 0 && (
                    <div>
                      <div className="mb-1.5 text-xs font-semibold text-red-700">
                        Últimos errores SRI en cola
                      </div>
                      <div className="space-y-1.5">
                        {diagnostics.recentErrors.map((err) => (
                          <div
                            key={err.id}
                            className="rounded border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-800"
                          >
                            <div className="font-semibold">
                              {err.entidadTipo} · {err.codigo || err.estado}
                            </div>
                            <div>{err.mensaje || 'Sin detalle'}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      disabled={supportActionLoading}
                      onClick={() => void handleRevokeSessions()}
                      className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      Restablecer sesiones
                    </button>
                    <button
                      type="button"
                      disabled={supportActionLoading || diagnostics.counts.deadLetterJobs === 0}
                      onClick={() => void handleRetrySriJobs()}
                      className="inline-flex items-center justify-center gap-1.5 rounded-md border border-fiscal-300 bg-fiscal-50 px-3 py-2 text-xs font-semibold text-fiscal-700 hover:bg-fiscal-100 disabled:opacity-50"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Reintentar SRI ({diagnostics.counts.deadLetterJobs})
                    </button>
                  </div>

                  {!diagCompany.isDemo && (
                    <form
                      onSubmit={handleResetOwnerPassword}
                      className="rounded-lg border border-slate-200 p-3.5"
                    >
                      <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                        <KeyRound className="h-3.5 w-3.5 text-slate-500" />
                        Asignar contraseña temporal al titular
                      </label>
                      <p className="mb-2 text-[11px] text-slate-500">
                        Útil cuando el cliente perdió acceso a {diagnostics.ownerEmail}. Se cierran
                        las sesiones activas inmediatamente.
                      </p>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          minLength={6}
                          required
                          value={tempPassword}
                          onChange={(e) => setTempPassword(e.target.value)}
                          placeholder="Nueva clave temporal (mín. 6)"
                          className="flex-1 rounded-md border border-slate-300 px-3 py-1.5 text-xs focus:border-fiscal-600 focus:outline-none"
                        />
                        <button
                          type="submit"
                          disabled={supportActionLoading || tempPassword.trim().length < 6}
                          className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                        >
                          Asignar
                        </button>
                      </div>
                    </form>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Payment Proof Viewer */}
      {viewingProof && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div className="flex min-w-0 items-center gap-2">
                <FileText className="h-4 w-4 shrink-0 text-fiscal-700" />
                <div className="min-w-0">
                  <h2 className="truncate text-sm font-bold text-slate-900">
                    Comprobante de pago · Ticket #{viewingProof.ticketId}
                  </h2>
                  <p className="truncate text-[11px] text-slate-500">{viewingProof.fileName}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setViewingProof(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex flex-1 items-center justify-center overflow-auto bg-slate-100 p-4">
              {viewingProof.mimeType === 'application/pdf' ? (
                <div className="w-full space-y-3 text-center">
                  <object
                    data={viewingProof.dataUrl}
                    type="application/pdf"
                    className="h-[60vh] w-full rounded border border-slate-300 bg-white"
                  >
                    <p className="p-6 text-xs text-slate-600">
                      Tu navegador no puede previsualizar este PDF aquí. Usa el botón de descarga.
                    </p>
                  </object>
                  <a
                    href={viewingProof.dataUrl}
                    download={viewingProof.fileName}
                    className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-fiscal-800"
                  >
                    Descargar comprobante PDF
                  </a>
                </div>
              ) : (
                <img
                  src={viewingProof.dataUrl}
                  alt={`Comprobante ${viewingProof.fileName}`}
                  className="max-h-[70vh] max-w-full rounded border border-slate-200 bg-white object-contain shadow-sm"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Confirm Delete Unused User */}
      {deleteTargetUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-red-50 text-red-600">
                <Trash2 className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-bold text-slate-900">
                  Eliminar cuenta de usuario
                </h2>
                <p className="mt-1 text-xs text-slate-600">
                  ¿Seguro que deseas eliminar la cuenta{' '}
                  <strong className="break-all text-slate-900">{deleteTargetUser.email}</strong>
                  {deleteTargetUser.displayName ? ` (${deleteTargetUser.displayName})` : ''}?
                  No tiene empresas vinculadas y esta acción no se puede deshacer.
                </p>
              </div>
            </div>

            {deleteUserError && (
              <div
                role="alert"
                className="mt-3 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-800"
              >
                {deleteUserError}
              </div>
            )}

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={deletingUserId === deleteTargetUser.id}
                onClick={() => {
                  setDeleteTargetUser(null);
                  setDeleteUserError('');
                }}
                className="rounded-md border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deletingUserId === deleteTargetUser.id}
                onClick={() => void confirmDeleteUser()}
                className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
              >
                {deletingUserId === deleteTargetUser.id ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
                {deletingUserId === deleteTargetUser.id ? 'Eliminando...' : 'Sí, eliminar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
