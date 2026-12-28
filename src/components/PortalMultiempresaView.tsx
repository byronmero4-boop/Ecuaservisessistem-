import { ChangeEvent, FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Building2,
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  LifeBuoy,
  Link2,
  LogOut,
  Mail,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { SupportModalTab, SupportTicketModal } from './SupportTicketModal';
import {
  getReadTicketVersions,
  hasBankDetailsText,
  isTicketUnreadForUser,
  markTicketRead,
} from '../utils/supportReadState';
import {
  CloudWorkspacePayload,
  PortfolioAlertItem,
  PortfolioCompanySummary,
  PortfolioOverview,
  PortfolioTeamEntry,
  SupportTicketItem,
  changeMyEmailApi,
  confirmPortfolioObligationApi,
  createPortfolioCompany,
  fetchPortfolioAlerts,
  fetchPortfolioOverview,
  fetchPortfolioTeam,
  fileToBase64,
  linkPortfolioCompany,
  listMySupportTicketsApi,
  lookupIdentificacionApi,
  provisionCompanyOwnerCredentialsApi,
  switchPortfolioCompany,
  syncPortfolioSriProfilesApi,
  unlinkPortfolioCompany,
} from '../utils/cloudApi';
import { formatMoney } from '../utils/sri';
import {
  computePortfolioSriObligations,
  type SriObligationCategory,
  type SriObligationItem,
} from '../utils/sriCalendar';
import type { TipoActividadRuc } from '../types/sri';

interface PortalMultiempresaViewProps {
  initialPortfolio?: PortfolioOverview | null;
  activeRuc?: string | null;
  onEnterCompany: (workspace: CloudWorkspacePayload) => void;
  onBackToActive?: () => void;
  onLogout: () => void;
}

type PortalTab = 'empresas' | 'consolidado' | 'alertas' | 'equipo';
type CompanyFilter = 'ALL' | 'ALERTS' | 'PROD' | 'TEST' | 'INV' | 'SERV';

const ROLE_LABELS: Record<string, string> = {
  OWNER: 'Propietario',
  ADMIN: 'Administrador',
  ACCOUNTANT: 'Contador',
  OPERATOR: 'Operador',
};

function formatPeriodLabel(periodo: string): string {
  const [y, m] = periodo.split('-');
  const months = [
    'Enero',
    'Febrero',
    'Marzo',
    'Abril',
    'Mayo',
    'Junio',
    'Julio',
    'Agosto',
    'Septiembre',
    'Octubre',
    'Noviembre',
    'Diciembre',
  ];
  const idx = Number(m) - 1;
  return months[idx] ? `${months[idx]} ${y}` : periodo;
}

function csvCell(value: string | number): string {
  const str = String(value ?? '').replace(/"/g, '""');
  return `"${str}"`;
}

export function PortalMultiempresaView({
  initialPortfolio,
  activeRuc,
  onEnterCompany,
  onBackToActive,
  onLogout,
}: PortalMultiempresaViewProps) {
  const [portfolio, setPortfolio] = useState<PortfolioOverview | null>(initialPortfolio || null);
  const [alerts, setAlerts] = useState<PortfolioAlertItem[]>([]);
  const [team, setTeam] = useState<PortfolioTeamEntry[]>([]);
  const [tab, setTab] = useState<PortalTab>('empresas');
  const [loading, setLoading] = useState(!initialPortfolio);
  const [refreshing, setRefreshing] = useState(false);
  const [switchingId, setSwitchingId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Filters
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<CompanyFilter>('ALL');

  // SRI calendar card state
  const [sriScope, setSriScope] = useState<'30D' | 'ALL'>('30D');
  const [sriCategory, setSriCategory] = useState<'ALL' | SriObligationCategory | 'ARCHIVADAS'>('ALL');
  const [sriShowAllRows, setSriShowAllRows] = useState(false);
  const [syncingSri, setSyncingSri] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  const [supportDefaultTab, setSupportDefaultTab] = useState<SupportModalTab>('activate');
  const [myTickets, setMyTickets] = useState<SupportTicketItem[]>([]);
  const [readMap, setReadMap] = useState<Record<number, string>>({});
  const [copiedNotifId, setCopiedNotifId] = useState<number | null>(null);

  // Create company modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newRuc, setNewRuc] = useState('');
  const [newRazon, setNewRazon] = useState('');
  const [newNombre, setNewNombre] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newDireccion, setNewDireccion] = useState('');
  const [newEstab, setNewEstab] = useState('001');
  const [newPto, setNewPto] = useState('001');
  const [newAmbiente, setNewAmbiente] = useState<'1' | '2'>('1');
  const [newActividad, setNewActividad] = useState<TipoActividadRuc>('SERVICIOS');
  const [newLlevaInv, setNewLlevaInv] = useState(true);
  const [newContabilidadCompleta, setNewContabilidadCompleta] = useState(false);
  const [newPlanId, setNewPlanId] = useState<'FACTURACION' | 'NEGOCIO' | 'CORPORATIVO'>('NEGOCIO');
  const [newObligadoContab, setNewObligadoContab] = useState<'SI' | 'NO' | undefined>(undefined);
  const [newAgenteRet, setNewAgenteRet] = useState('');
  const [newRimpe, setNewRimpe] = useState<
    '' | 'CONTRIBUYENTE RÉGIMEN RIMPE' | 'CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE'
  >('');
  const [newP12File, setNewP12File] = useState<File | null>(null);
  const [newP12Pass, setNewP12Pass] = useState('');
  const [newOwnerPassword, setNewOwnerPassword] = useState('');
  const [newOwnerPasswordConfirm, setNewOwnerPasswordConfirm] = useState('');
  const [newShowOwnerPwd, setNewShowOwnerPwd] = useState(false);
  const [newIsOwnCompany, setNewIsOwnCompany] = useState(false);
  const [newLookingUp, setNewLookingUp] = useState(false);
  const [newSaving, setNewSaving] = useState(false);
  const [newError, setNewError] = useState('');
  const p12InputRef = useRef<HTMLInputElement | null>(null);

  // Provision / fix taxpayer credentials modal (for existing companies created without owner login)
  const [credTarget, setCredTarget] = useState<PortfolioCompanySummary | null>(null);
  const [credEmail, setCredEmail] = useState('');
  const [credPassword, setCredPassword] = useState('');
  const [credConfirm, setCredConfirm] = useState('');
  const [credShowPwd, setCredShowPwd] = useState(false);
  const [credSaving, setCredSaving] = useState(false);
  const [credError, setCredError] = useState('');
  const [togglingObligationId, setTogglingObligationId] = useState<string | null>(null);

  // Link existing company modal
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkRuc, setLinkRuc] = useState('');
  const [linkPassword, setLinkPassword] = useState('');
  const [showLinkPassword, setShowLinkPassword] = useState(false);
  const [linkSaving, setLinkSaving] = useState(false);
  const [linkError, setLinkError] = useState('');

  // Unlink confirmation modal
  const [unlinkTarget, setUnlinkTarget] = useState<PortfolioCompanySummary | null>(null);
  const [unlinkSaving, setUnlinkSaving] = useState(false);

  // Change email modal
  const [emailModalOpen, setEmailModalOpen] = useState(false);
  const [chgNewEmail, setChgNewEmail] = useState('');
  const [chgCurrentPwd, setChgCurrentPwd] = useState('');
  const [chgSaving, setChgSaving] = useState(false);
  const [chgError, setChgError] = useState('');

  const loadAll = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const [ov, al, tm, tk] = await Promise.all([
        fetchPortfolioOverview(),
        fetchPortfolioAlerts(),
        fetchPortfolioTeam(),
        listMySupportTicketsApi().catch(() => [] as SupportTicketItem[]),
      ]);
      setPortfolio(ov);
      setAlerts(al);
      setTeam(tm);
      setMyTickets(tk);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cargar el portal multiempresa.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadAll(Boolean(initialPortfolio));
  }, [initialPortfolio, loadAll]);

  const userReadScope = (portfolio?.user.email || 'portfolio').trim().toLowerCase();

  useEffect(() => {
    setReadMap(getReadTicketVersions(userReadScope));
  }, [userReadScope]);

  // Keep notifications/solutions synced whenever the accountant returns to the tab
  useEffect(() => {
    const refreshTickets = () => {
      listMySupportTicketsApi()
        .then((tk) => setMyTickets(tk))
        .catch(() => undefined);
    };
    window.addEventListener('focus', refreshTickets);
    return () => window.removeEventListener('focus', refreshTickets);
  }, []);

  const unreadNotifications = useMemo(
    () => myTickets.filter((t) => isTicketUnreadForUser(t, readMap)),
    [myTickets, readMap]
  );

  const openSupportModal = (tab: SupportModalTab) => {
    setSupportDefaultTab(tab);
    setSupportOpen(true);
  };

  const filteredCompanies = useMemo(() => {
    const list = portfolio?.companies || [];
    const q = query.trim().toLowerCase();
    return list.filter((c) => {
      if (q) {
        const hay = `${c.ruc} ${c.razonSocial} ${c.nombreComercial}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filter === 'ALERTS') {
        return (
          c.certStatus === 'VENCIDO' ||
          c.certStatus === 'POR_VENCER' ||
          c.pendientesSri > 0 ||
          c.jobsErrorSri > 0
        );
      }
      if (filter === 'PROD') return c.ambiente === '2';
      if (filter === 'TEST') return c.ambiente === '1';
      if (filter === 'INV') return c.llevaInventario;
      if (filter === 'SERV') return c.tipoActividad === 'SERVICIOS';
      return true;
    });
  }, [portfolio, query, filter]);

  const maxVentasCompany = useMemo(() => {
    const list = portfolio?.companies || [];
    return list.reduce((max, c) => Math.max(max, c.ventasMes, c.comprasMes), 0) || 1;
  }, [portfolio]);

  const sriObligationsAll = useMemo(() => {
    const list = portfolio?.companies || [];
    return computePortfolioSriObligations(list);
  }, [portfolio]);

  const sriOverdueUnconfirmed = useMemo(
    () => sriObligationsAll.filter((o) => !o.presented && o.daysRemaining < 0).length,
    [sriObligationsAll]
  );

  const sriUrgentCount7 = useMemo(
    () =>
      sriObligationsAll.filter(
        (o) => !o.presented && o.daysRemaining >= 0 && o.daysRemaining <= 7
      ).length,
    [sriObligationsAll]
  );

  const sriCount30 = useMemo(
    () =>
      sriObligationsAll.filter(
        (o) => !o.presented && o.daysRemaining >= 0 && o.daysRemaining <= 30
      ).length,
    [sriObligationsAll]
  );

  const sriPendingObligations = useMemo(
    () => sriObligationsAll.filter((o) => !o.presented),
    [sriObligationsAll]
  );

  const sriArchivedObligations = useMemo(
    () =>
      sriObligationsAll
        .filter((o) => o.presented)
        .sort((a, b) => {
          const ta = a.presentedAt ? new Date(a.presentedAt).getTime() : 0;
          const tb = b.presentedAt ? new Date(b.presentedAt).getTime() : 0;
          return tb - ta;
        }),
    [sriObligationsAll]
  );

  const sriPresentedCount = sriArchivedObligations.length;

  const sriScopedObligations = useMemo(() => {
    if (sriScope === '30D') {
      // Keep ALL unconfirmed overdue alerts visible even in the 30-day view!
      return sriPendingObligations.filter((o) => o.daysRemaining <= 30);
    }
    return sriPendingObligations;
  }, [sriPendingObligations, sriScope]);

  const handleToggleObligationPresented = async (ob: SriObligationItem) => {
    setTogglingObligationId(ob.id);
    setError('');
    setNotice('');
    try {
      const nextPresented = !ob.presented;
      const res = await confirmPortfolioObligationApi(ob.rucAccountId, {
        obligationKey: ob.obligationKey,
        presented: nextPresented,
      });
      setPortfolio(res.portfolio);
      setNotice(
        nextPresented
          ? `Obligación presentada y archivada: ${ob.label} (${ob.periodLabel}) · ${ob.companyName}. Puedes consultarla en Archivadas.`
          : `Se desarchivó y volvió a marcar como pendiente: ${ob.label} (${ob.periodLabel}) · ${ob.companyName}.`
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'No se pudo actualizar el estado de la obligación.'
      );
    } finally {
      setTogglingObligationId(null);
    }
  };

  const sriCategoryCounts = useMemo(() => {
    const counts: Record<'ALL' | SriObligationCategory | 'ARCHIVADAS', number> = {
      ALL: sriScopedObligations.length,
      IVA: 0,
      RETENCION: 0,
      ATS: 0,
      ANEXOS: 0,
      RENTA: 0,
      OTROS: 0,
      ARCHIVADAS: sriArchivedObligations.length,
    };
    for (const o of sriScopedObligations) {
      counts[o.category] += 1;
    }
    return counts;
  }, [sriScopedObligations, sriArchivedObligations.length]);

  const sriObligationsFiltered = useMemo(() => {
    if (sriCategory === 'ARCHIVADAS') return sriArchivedObligations;
    if (sriCategory === 'ALL') return sriScopedObligations;
    return sriScopedObligations.filter((o) => o.category === sriCategory);
  }, [sriScopedObligations, sriArchivedObligations, sriCategory]);

  const sriVisibleRows = useMemo(
    () => (sriShowAllRows ? sriObligationsFiltered : sriObligationsFiltered.slice(0, 10)),
    [sriObligationsFiltered, sriShowAllRows]
  );

  const handleSyncSriProfiles = async () => {
    setSyncingSri(true);
    setError('');
    setNotice('');
    try {
      const res = await syncPortfolioSriProfilesApi();
      setPortfolio(res.portfolio);
      setNotice(
        `Perfil tributario SRI sincronizado para ${res.updated} de ${res.total} empresa(s).`
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'No se pudo sincronizar el perfil tributario con el SRI.'
      );
    } finally {
      setSyncingSri(false);
    }
  };

  const handleOpenCompany = async (company: PortfolioCompanySummary) => {
    setError('');
    setNotice('');
    setSwitchingId(company.rucAccountId);
    try {
      const ws = await switchPortfolioCompany({ rucAccountId: company.rucAccountId });
      onEnterCompany(ws);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo abrir la empresa.');
      setSwitchingId(null);
    }
  };

  const handleLookupNewRuc = async () => {
    const clean = newRuc.replace(/\D/g, '');
    if (clean.length !== 13) {
      setNewError('Ingresa los 13 dígitos del RUC para consultar en el SRI.');
      return;
    }
    setNewLookingUp(true);
    setNewError('');
    try {
      const res = await lookupIdentificacionApi(clean, { forceSri: true });
      if (res.found && res.razonSocial) {
        setNewRazon(res.razonSocial.toUpperCase());
        if (res.nombreComercial) setNewNombre(res.nombreComercial);
        if (res.direccion) setNewDireccion(res.direccion);
        if (res.email) setNewEmail(res.email);
        if (res.obligadoContabilidad) setNewObligadoContab(res.obligadoContabilidad);
        setNewAgenteRet(res.agenteRetencion === 'SI' ? 'SI' : '');
        const reg = (res.regimen || '').toUpperCase();
        if (reg.includes('NEGOCIO POPULAR')) {
          setNewRimpe('CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE');
        } else if (reg.includes('RIMPE')) {
          setNewRimpe('CONTRIBUYENTE RÉGIMEN RIMPE');
        } else {
          setNewRimpe('');
        }
      } else {
        setNewError('No se encontraron datos públicos para ese RUC; complétalos manualmente.');
      }
    } catch {
      setNewError('No se pudo consultar el SRI en este momento.');
    } finally {
      setNewLookingUp(false);
    }
  };

  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setNewError('');
    const cleanRuc = newRuc.replace(/\D/g, '');
    if (cleanRuc.length !== 13) {
      setNewError('El RUC debe tener exactamente 13 dígitos numéricos.');
      return;
    }
    if (newRazon.trim().length < 3) {
      setNewError('Ingresa la razón social de la empresa.');
      return;
    }
    if (!newIsOwnCompany) {
      if (newOwnerPassword.length < 6) {
        setNewError(
          'Ingresa una contraseña de al menos 6 caracteres para el acceso del contribuyente.'
        );
        return;
      }
      if (newOwnerPassword !== newOwnerPasswordConfirm) {
        setNewError('Las contraseñas del contribuyente no coinciden.');
        return;
      }
      if (!newEmail.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail.trim())) {
        setNewError('Ingresa el correo tributario del contribuyente.');
        return;
      }
    }
    if (newP12File && !newP12Pass) {
      setNewError('Ingresa la contraseña del certificado .p12 seleccionado.');
      return;
    }

    setNewSaving(true);
    try {
      let p12Base64: string | undefined;
      if (newP12File && newP12Pass) {
        p12Base64 = await fileToBase64(newP12File);
      }
      const res = await createPortfolioCompany({
        ruc: cleanRuc,
        razonSocial: newRazon.trim(),
        nombreComercial: newNombre.trim() || undefined,
        email: newEmail.trim() || undefined,
        isOwnCompany: newIsOwnCompany,
        planId: newPlanId,
        ...(newIsOwnCompany ? {} : { ownerPassword: newOwnerPassword }),
        issuerConfig: {
          dirMatriz: newDireccion.trim() || 'ECUADOR',
          dirEstablecimiento: newDireccion.trim() || 'ECUADOR',
          establecimiento: newEstab.replace(/\D/g, '').padStart(3, '0').slice(0, 3),
          puntoEmision: newPto.replace(/\D/g, '').padStart(3, '0').slice(0, 3),
          ambiente: newAmbiente,
          tipoActividad: newActividad,
          llevaInventario: newPlanId === 'FACTURACION' ? false : newLlevaInv,
          contabilidadCompleta: newPlanId === 'CORPORATIVO',
          ...(newObligadoContab ? { obligadoContabilidad: newObligadoContab } : {}),
          ...(newAgenteRet ? { agenteRetencion: newAgenteRet } : {}),
          ...(newRimpe ? { contribuyenteRimpe: newRimpe } : {}),
        },
        ...(p12Base64 && newP12Pass && newP12File
          ? { p12Base64, p12Password: newP12Pass, p12FileName: newP12File.name }
          : {}),
      });
      setPortfolio(res.portfolio);
      setCreateOpen(false);
      setNewRuc('');
      setNewRazon('');
      setNewNombre('');
      setNewEmail('');
      setNewDireccion('');
      setNewEstab('001');
      setNewPto('001');
      setNewAmbiente('1');
      setNewActividad('SERVICIOS');
      setNewLlevaInv(true);
      setNewContabilidadCompleta(false);
      setNewPlanId('NEGOCIO');
      setNewObligadoContab(undefined);
      setNewAgenteRet('');
      setNewRimpe('');
      setNewOwnerPassword('');
      setNewOwnerPasswordConfirm('');
      setNewIsOwnCompany(false);
      setNewP12File(null);
      setNewP12Pass('');
      setNotice(
        newIsOwnCompany
          ? `Empresa ${cleanRuc} agregada a tu cartera como Propietario.`
          : `Empresa ${cleanRuc} creada con acceso independiente para el contribuyente (Registro único). Tu rol asignado es Contador.`
      );
      void loadAll(true);
    } catch (err) {
      setNewError(err instanceof Error ? err.message : 'No se pudo crear la empresa.');
    } finally {
      setNewSaving(false);
    }
  };

  const handleLinkSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLinkError('');
    const cleanRuc = linkRuc.replace(/\D/g, '');
    if (cleanRuc.length !== 13 || !linkPassword) {
      setLinkError('Ingresa el RUC (13 dígitos) y la contraseña del propietario.');
      return;
    }
    setLinkSaving(true);
    try {
      const res = await linkPortfolioCompany(cleanRuc, linkPassword);
      setPortfolio(res.portfolio);
      setLinkOpen(false);
      setLinkRuc('');
      setLinkPassword('');
      setNotice(
        `Empresa ${res.linked.nombreComercial} (${res.linked.ruc}) vinculada con rol ${
          ROLE_LABELS[res.linked.role] || res.linked.role
        }.`
      );
      void loadAll(true);
    } catch (err) {
      setLinkError(err instanceof Error ? err.message : 'No se pudo vincular la empresa.');
    } finally {
      setLinkSaving(false);
    }
  };

  const handleConfirmUnlink = async () => {
    if (!unlinkTarget) return;
    setUnlinkSaving(true);
    setError('');
    try {
      const next = await unlinkPortfolioCompany(unlinkTarget.rucAccountId);
      setPortfolio(next);
      setNotice(`Se desvinculó ${unlinkTarget.nombreComercial} de tu cartera.`);
      setUnlinkTarget(null);
      void loadAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo desvincular la empresa.');
    } finally {
      setUnlinkSaving(false);
    }
  };

  const handleExportConsolidatedCsv = () => {
    if (!portfolio) return;
    const headers = [
      'RUC',
      'Nombre Comercial',
      'Razon Social',
      'Rol',
      'Ambiente',
      'Actividad',
      'Lleva Inventario',
      'Facturas Mes',
      'Ventas Mes',
      'IVA Ventas Mes',
      'Compras Mes',
      'IVA Compras Mes',
      'IVA Neto Estimado',
      'Pendientes SRI',
      'Estado Firma P12',
    ];
    const rows = portfolio.companies.map((c) => [
      csvCell(`'${c.ruc}`),
      csvCell(c.nombreComercial),
      csvCell(c.razonSocial),
      csvCell(ROLE_LABELS[c.role] || c.role),
      csvCell(c.ambiente === '2' ? 'Producción' : 'Pruebas'),
      csvCell(c.tipoActividad),
      csvCell(c.llevaInventario ? 'SI' : 'NO'),
      c.facturasMes,
      c.ventasMes.toFixed(2),
      c.ivaVentasMes.toFixed(2),
      c.comprasMes.toFixed(2),
      c.ivaComprasMes.toFixed(2),
      (c.ivaVentasMes - c.ivaComprasMes).toFixed(2),
      c.pendientesSri,
      csvCell(c.certStatus),
    ]);
    const csv = '\uFEFF' + [headers.map(csvCell).join(';'), ...rows.map((r) => r.join(';'))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `resumen-por-empresa-${portfolio.periodo}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleChangeEmail = async (e: FormEvent) => {
    e.preventDefault();
    setChgError('');
    const clean = chgNewEmail.trim().toLowerCase();
    if (!clean || !clean.includes('@')) {
      setChgError('Ingresa un correo electrónico válido.');
      return;
    }
    if (!chgCurrentPwd) {
      setChgError('Ingresa tu contraseña actual para confirmar.');
      return;
    }
    setChgSaving(true);
    try {
      const res = await changeMyEmailApi({ currentPassword: chgCurrentPwd, newEmail: clean });
      setPortfolio((prev) =>
        prev ? { ...prev, user: { ...prev.user, email: res.email } } : prev
      );
      setNotice(res.message);
      setChgCurrentPwd('');
      setChgNewEmail('');
      setEmailModalOpen(false);
    } catch (err) {
      setChgError(err instanceof Error ? err.message : 'No se pudo cambiar el correo.');
    } finally {
      setChgSaving(false);
    }
  };

  const totals = portfolio?.totals;
  const highAlertsCount = alerts.filter((a) => a.severidad === 'ALTA').length;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Dual-brand top rule */}
      <div className="flex h-[3px] w-full">
        <div className="flex-1 bg-fiscal-700" />
        <div className="w-32 bg-brand-red-600" />
      </div>

      {/* Dedicated Portal Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-16 max-w-[1360px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <img
              src="/assets/aistudio/1798147206823_65eb8991.jpg"
              alt="Ecuaservises Sistem"
              referrerPolicy="no-referrer"
              className="h-9 w-9 shrink-0 rounded-md border border-slate-200 bg-white object-contain p-0.5"
            />
            <div className="min-w-0">
              <div className="truncate text-sm font-bold tracking-tight text-slate-900">
                Portal Multiempresa y Multicontador
              </div>
              <div className="truncate text-[11px] text-slate-500">
                {portfolio?.user.displayName || 'Cargando'}
                {portfolio?.user.ruc ? (
                  <>
                    {' · '}
                    <span className="font-mono tabular-nums text-slate-600">
                      RUC {portfolio.user.ruc}
                    </span>
                  </>
                ) : null}
                {portfolio?.user.email ? ` · ${portfolio.user.email}` : ''}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {onBackToActive && activeRuc && (
              <button
                type="button"
                onClick={onBackToActive}
                className="hidden items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 sm:inline-flex"
              >
                Volver a RUC {activeRuc}
              </button>
            )}
            <button
              type="button"
              onClick={() => openSupportModal('list')}
              className="relative inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:px-3"
              title="Bandeja de notificaciones, cuentas bancarias y soluciones de soporte"
            >
              <Bell className={`h-3.5 w-3.5 ${unreadNotifications.length > 0 ? 'text-emerald-700' : ''}`} />
              <span className="hidden md:inline">Bandeja</span>
              {unreadNotifications.length > 0 && (
                <span className="rounded-full bg-red-600 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                  {unreadNotifications.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => openSupportModal('activate')}
              className="inline-flex items-center gap-1.5 rounded-md border border-fiscal-200 bg-fiscal-50 px-2.5 py-2 text-xs font-semibold text-fiscal-700 hover:bg-fiscal-100 sm:px-3"
              title="Subir comprobante de pago o solicitar habilitación"
            >
              <LifeBuoy className="h-3.5 w-3.5" />
              <span>Plan</span>
              <span className="hidden md:inline">/ Comprobante</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setChgNewEmail(portfolio?.user.email || '');
                setChgCurrentPwd('');
                setChgError('');
                setEmailModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              title="Cambiar correo de acceso"
            >
              <Mail className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Correo</span>
            </button>
            <button
              type="button"
              onClick={() => void loadAll(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Actualizar</span>
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Salir</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1360px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
        {/* Notifications & Solutions Inbox Banner (unread replies, bank accounts, approvals) */}
        {unreadNotifications.length > 0 && (
          <section className="mb-5 rounded-xl border border-emerald-300 bg-emerald-50/90 p-4 shadow-sm">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-emerald-950">
                <Bell className="h-4 w-4 text-emerald-700" />
                <span>
                  Bandeja de notificaciones y soluciones ({unreadNotifications.length} sin leer)
                </span>
              </div>
              <button
                type="button"
                onClick={() => openSupportModal('list')}
                className="rounded-md border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
              >
                Abrir bandeja completa
              </button>
            </div>
            <div className="space-y-2">
              {unreadNotifications.slice(0, 3).map((t) => {
                const isBank =
                  t.categoria === 'SOLICITUD_CUENTA' || hasBankDetailsText(t.respuestaSoporte);
                return (
                  <div
                    key={t.id}
                    className="rounded-lg border border-emerald-200 bg-white px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-semibold text-slate-900">
                        <span className="font-mono text-[11px] text-slate-400">#{t.id}</span>{' '}
                        {t.asunto}
                      </div>
                      <span
                        className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${
                          t.estado === 'RESUELTO'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : t.estado === 'CANCELADO'
                              ? 'border-slate-300 bg-slate-100 text-slate-600'
                              : 'border-blue-200 bg-blue-50 text-blue-700'
                        }`}
                      >
                        {t.estado === 'RESUELTO'
                          ? 'Resuelto'
                          : t.estado === 'CANCELADO'
                            ? 'Cancelado'
                            : 'En atención'}
                      </span>
                    </div>
                    {t.respuestaSoporte && (
                      <p className="mt-1.5 whitespace-pre-line text-[11px] leading-relaxed text-slate-700">
                        {t.respuestaSoporte}
                      </p>
                    )}
                    <div className="mt-2 flex flex-wrap items-center justify-end gap-1.5">
                      {isBank && t.respuestaSoporte && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(t.respuestaSoporte);
                              setCopiedNotifId(t.id);
                              setTimeout(
                                () => setCopiedNotifId((curr) => (curr === t.id ? null : curr)),
                                2000
                              );
                            } catch {
                              // Ignore clipboard errors
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded border border-fiscal-300 bg-fiscal-50 px-2 py-0.5 text-[10px] font-semibold text-fiscal-800 hover:bg-fiscal-100"
                        >
                          {copiedNotifId === t.id ? (
                            <Check className="h-3 w-3" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          {copiedNotifId === t.id ? 'Copiado' : 'Copiar cuentas'}
                        </button>
                      )}
                      {isBank && (
                        <button
                          type="button"
                          onClick={() => openSupportModal('activate')}
                          className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-800 hover:bg-blue-100"
                        >
                          Subir comprobante
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setReadMap(markTicketRead(userReadScope, t.id, t.updatedAt));
                        }}
                        className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-emerald-700"
                      >
                        <Check className="h-3 w-3" />
                        Marcar como leída
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Plan Alert Banner (always visible on mobile & desktop) */}
        {(() => {
          const ps = portfolio?.planSummary;
          const nonDemoCount = (portfolio?.companies || []).filter((c) => !c.isDemo).length;
          const linkedCount = ps?.linkedCompaniesCount ?? nonDemoCount;
          const maxIncluded = ps?.maxCompaniesIncluded ?? 5;
          const estado = ps?.estadoPago ?? 'PRUEBA';
          const diasPrueba = ps?.diasRestantesPrueba;
          const isSuspended = estado === 'SUSPENDIDO' || Boolean(ps?.pruebaExpirada);
          const isPending = estado === 'PENDIENTE_PAGO';
          const isTrial = estado === 'PRUEBA' && !isSuspended;

          if (!isSuspended && !isPending && !isTrial) return null;

          const toneClass = isSuspended
            ? 'border-red-300 bg-red-50 text-red-900'
            : isPending
              ? 'border-amber-300 bg-amber-50 text-amber-900'
              : 'border-blue-300 bg-blue-50 text-blue-900';
          const btnClass = isSuspended
            ? 'bg-red-700 hover:bg-red-800 text-white'
            : isPending
              ? 'bg-amber-600 hover:bg-amber-700 text-white'
              : 'bg-blue-700 hover:bg-blue-800 text-white';

          return (
            <div
              className={`mb-5 flex flex-col gap-3 rounded-lg border px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between ${toneClass}`}
            >
              <div className="flex items-start gap-2.5">
                {isSuspended ? (
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
                ) : isPending ? (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                ) : (
                  <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
                )}
                <div>
                  <div className="font-bold">
                    {isSuspended
                      ? ps?.pruebaExpirada
                        ? 'Tu periodo de prueba de 7 días finalizó'
                        : 'Plan Contador suspendido por pago'
                      : isPending
                        ? 'Tu Plan Contador está pendiente de pago'
                        : `Periodo de prueba gratuito · ${
                            diasPrueba !== undefined
                              ? `te quedan ${Math.max(0, diasPrueba)} día(s)`
                              : '7 días disponibles'
                          }`}
                  </div>
                  <p className="mt-0.5 text-[11px] opacity-90">
                    {isSuspended
                      ? ps?.motivoSuspension ||
                        'Solicita las cuentas bancarias en Soporte Técnico y sube tu comprobante de pago para volver a vincular y administrar empresas.'
                      : isPending
                        ? 'Solicita las cuentas bancarias en Soporte Técnico y sube tu comprobante de transferencia para activar tu plan.'
                        : `RUCs vinculados actualmente: ${linkedCount} / ${maxIncluded} incluidos${
                            ps?.fechaFinPrueba ? ` · Prueba vigente hasta ${ps.fechaFinPrueba}` : ''
                          }.`}{' '}
                    <span className="font-semibold">Todos los planes incluyen IVA.</span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSupportOpen(true)}
                className={`inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-semibold ${btnClass}`}
              >
                <Upload className="h-3.5 w-3.5" />
                {isSuspended ? 'Subir comprobante y habilitar' : 'Subir comprobante'}
              </button>
            </div>
          );
        })()}

        {/* Heading + Primary Actions */}
        <div className="flex flex-col gap-4 border-b border-slate-200 pb-6 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-fiscal-700">
              Gestión centralizada · {totals ? formatPeriodLabel(totals.periodo) : 'Período actual'}
            </p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
              Cartera de empresas administradas
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Administra múltiples RUCs desde un solo inicio de sesión, revisa alertas SRI y cambia de empresa al instante.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setLinkError('');
                setLinkOpen(true);
              }}
              className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <Link2 className="h-3.5 w-3.5" />
              Vincular empresa
            </button>
            <button
              type="button"
              onClick={() => {
                setNewError('');
                setCreateOpen(true);
              }}
              className="inline-flex items-center gap-2 rounded-md bg-fiscal-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-fiscal-800"
            >
              <Plus className="h-3.5 w-3.5" />
              Nueva empresa
            </button>
          </div>
        </div>

        {/* Plan Contador & Payment Proof Card */}
        {(() => {
          const ps = portfolio?.planSummary;
          const nonDemoCount = (portfolio?.companies || []).filter((c) => !c.isDemo).length;
          const linkedCount = ps?.linkedCompaniesCount ?? nonDemoCount;
          const maxIncluded = ps?.maxCompaniesIncluded ?? 5;
          const extraCount = ps?.extraCompaniesCount ?? Math.max(0, linkedCount - maxIncluded);
          const precioExtra = ps?.precioRucAdicional ?? 6;
          const tarifaBase = ps?.tarifaMensual ?? 29;
          const ciclo = ps?.cicloFacturacion ?? 'MENSUAL';
          const estado = ps?.estadoPago ?? 'PRUEBA';
          const diasPrueba = ps?.diasRestantesPrueba;
          const pct = Math.min(100, Math.round((linkedCount / Math.max(1, maxIncluded)) * 100));
          const atLimit = linkedCount >= maxIncluded;
          const statusBadge =
            estado === 'ACTIVO'
              ? { label: 'Activo', cls: 'border-emerald-200 bg-emerald-50 text-emerald-700' }
              : estado === 'PRUEBA' && !ps?.pruebaExpirada
                ? {
                    label:
                      diasPrueba !== undefined ? `Prueba (${Math.max(0, diasPrueba)} d)` : 'Prueba (7 d)',
                    cls: 'border-blue-200 bg-blue-50 text-blue-700',
                  }
                : estado === 'PENDIENTE_PAGO'
                  ? { label: 'Pendiente de pago', cls: 'border-amber-200 bg-amber-50 text-amber-700' }
                  : { label: 'Suspendido', cls: 'border-red-200 bg-red-50 text-red-700' };
          const barColor = atLimit ? 'bg-red-500' : pct >= 80 ? 'bg-amber-500' : 'bg-fiscal-600';

          return (
            <section
              aria-label="Plan Contador y comprobante de pago"
              className="mt-5 rounded-lg border border-slate-200 bg-white p-4 sm:p-5"
            >
              <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                <div className="min-w-0 flex-1 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-bold text-slate-900">
                      {ps?.planName || 'Plan Contador / Multiempresa'}
                    </h2>
                    <span className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${statusBadge.cls}`}>
                      {statusBadge.label}
                    </span>
                    {ciclo === 'ANUAL' && (
                      <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                        Anual
                      </span>
                    )}
                    <span className="text-xs font-semibold tabular-nums text-slate-700">
                      ${tarifaBase.toFixed(2)}/{ciclo === 'ANUAL' ? 'año' : 'mes'} base
                      {extraCount > 0 ? ` + $${(extraCount * precioExtra).toFixed(2)}/mes (${extraCount} extra)` : ''}
                    </span>
                    {ps?.fechaVencimiento && estado === 'ACTIVO' && (
                      <span className="text-[11px] text-slate-500">
                        {ps.fechaActivacion ? `· Activo desde ${ps.fechaActivacion} ` : ''}· Vence {ps.fechaVencimiento}
                      </span>
                    )}
                  </div>

                  <div className="max-w-md space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-slate-700">
                        RUCs vinculados:{' '}
                        <strong className={atLimit ? 'text-red-700' : 'text-slate-900'}>
                          {linkedCount} / {maxIncluded} incluidos
                        </strong>
                      </span>
                      <span className="text-slate-500">
                        {atLimit
                          ? 'Límite alcanzado'
                          : `${Math.max(0, maxIncluded - linkedCount)} disponible(s)`}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                      <div className={`h-full rounded-full transition-all ${barColor}`} style={{ width: `${pct}%` }} />
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Las empresas vinculadas a tu cartera quedan agrupadas en tu Plan Contador (+${precioExtra}/mes por cada RUC adicional si necesitas ampliar tu cupo).
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 flex-col items-stretch gap-2 sm:flex-row sm:items-center">
                  <button
                    type="button"
                    onClick={() => setSupportOpen(true)}
                    className="inline-flex items-center justify-center gap-2 rounded-md border border-fiscal-600 bg-fiscal-50 px-4 py-2.5 text-xs font-semibold text-fiscal-800 hover:bg-fiscal-100"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Subir comprobante / Habilitar plan
                  </button>
                </div>
              </div>
            </section>
          );
        })()}

        {/* Notices / Errors */}
        {notice && (
          <div className="mt-4 flex items-center justify-between gap-3 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => setNotice('')}
              className="font-semibold underline hover:opacity-80"
            >
              Cerrar
            </button>
          </div>
        )}
        {error && (
          <div className="mt-4 flex items-center justify-between gap-3 rounded-md border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError('')}
              className="font-semibold underline hover:opacity-80"
            >
              Cerrar
            </button>
          </div>
        )}

        {/* Operational Portfolio Strip (counts only — never sums dollar values across distinct RUCs) */}
        <section
          aria-label="Resumen operativo de cartera"
          className="mt-6 grid grid-cols-2 divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white lg:grid-cols-4 lg:divide-x lg:divide-y-0"
        >
          <div className="p-4 sm:p-5">
            <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
              Empresas administradas (Cupo)
            </div>
            {(() => {
              const linked =
                portfolio?.planSummary?.linkedCompaniesCount ??
                (portfolio?.companies || []).filter((c) => !c.isDemo).length;
              const maxInc = portfolio?.planSummary?.maxCompaniesIncluded ?? 5;
              const avail = Math.max(0, maxInc - linked);
              return (
                <>
                  <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900">
                    {linked}{' '}
                    <span className="text-base font-semibold text-slate-400">/ {maxInc}</span>
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    {avail > 0
                      ? `${avail} cupo(s) disponible(s) · ${totals?.empresasProduccion ?? 0} en prod.`
                      : `Límite del plan alcanzado · ${totals?.empresasProduccion ?? 0} en prod.`}
                  </div>
                </>
              );
            })()}
          </div>

          <div className="p-4 sm:p-5">
            <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
              Obligaciones SRI
            </div>
            <div
              className={`mt-1 font-mono text-2xl font-bold tabular-nums ${
                sriOverdueUnconfirmed > 0
                  ? 'text-brand-red-600'
                  : sriUrgentCount7 > 0
                    ? 'text-orange-700'
                    : 'text-slate-900'
              }`}
            >
              {sriOverdueUnconfirmed + sriUrgentCount7}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              {sriOverdueUnconfirmed > 0
                ? `${sriOverdueUnconfirmed} vencida(s) · ${sriUrgentCount7} en 7 d`
                : `${sriUrgentCount7} en 7 d · ${sriCount30} en 30 d`}
            </div>
          </div>

          <div className="p-4 sm:p-5">
            <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
              Firmas electrónicas
            </div>
            <div
              className={`mt-1 font-mono text-2xl font-bold tabular-nums ${
                (totals?.firmasVencidas ?? 0) > 0 ? 'text-brand-red-600' : 'text-slate-900'
              }`}
            >
              {(totals?.firmasVencidas ?? 0) + (totals?.firmasPorVencer ?? 0)}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              Por revisar · {totals?.sinFirma ?? 0} sin firma cargada
            </div>
          </div>

          <div className="p-4 sm:p-5">
            <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
              Comprobantes pend. SRI
            </div>
            <div
              className={`mt-1 font-mono text-2xl font-bold tabular-nums ${
                (totals?.pendientesSri ?? 0) > 0 ? 'text-amber-700' : 'text-slate-900'
              }`}
            >
              {totals?.pendientesSri ?? 0}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              Por autorizar en toda la cartera
            </div>
          </div>
        </section>

        {/* Independent per-company financial reference cards (no cross-RUC totals) */}
        {(portfolio?.companies.length ?? 0) > 0 && (
          <section
            aria-label="Referencia individual por empresa"
            className="mt-5"
          >
            <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Referencia individual por empresa
                </h2>
                <p className="text-xs text-slate-500">
                  Valores separados por RUC ({totals ? formatPeriodLabel(totals.periodo) : 'Período actual'}). Cada contribuyente tiene su propia actividad y obligaciones.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {(portfolio?.companies || []).map((c) => {
                const ivaNeto = c.ivaVentasMes - c.ivaComprasMes;
                const nextOb = sriObligationsAll.find(
                  (o) => o.rucAccountId === c.rucAccountId && !o.presented
                );
                const obColor = nextOb
                  ? nextOb.status === 'VENCIDO' || nextOb.status === 'HOY'
                    ? 'bg-red-50 border-red-200 text-brand-red-700'
                    : nextOb.status === 'URGENTE'
                      ? 'bg-orange-50 border-orange-200 text-orange-800'
                      : nextOb.status === 'PROXIMO_AMBAR'
                        ? 'bg-amber-50 border-amber-200 text-amber-800'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : '';
                const obDot = nextOb
                  ? nextOb.status === 'VENCIDO' || nextOb.status === 'HOY'
                    ? 'bg-brand-red-600'
                    : nextOb.status === 'URGENTE'
                      ? 'bg-orange-500'
                      : nextOb.status === 'PROXIMO_AMBAR'
                        ? 'bg-amber-400'
                        : 'bg-emerald-500'
                  : '';
                const obText = nextOb
                  ? nextOb.daysRemaining < 0
                    ? `Vencida hace ${Math.abs(nextOb.daysRemaining)} d`
                    : nextOb.daysRemaining === 0
                      ? 'Vence hoy'
                      : nextOb.daysRemaining === 1
                        ? 'Falta 1 día'
                        : `Faltan ${nextOb.daysRemaining} días`
                  : '';

                return (
                  <div
                    key={c.rucAccountId}
                    className="flex flex-col justify-between overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xs transition-colors hover:border-fiscal-300"
                  >
                    <div className="p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate text-sm font-semibold text-slate-900">
                            {c.nombreComercial}
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500">
                            {c.ruc.slice(0, 8)}
                            <span className="font-bold text-fiscal-700 underline decoration-fiscal-300 underline-offset-2">
                              {c.ruc.slice(8, 9)}
                            </span>
                            {c.ruc.slice(9)} · {ROLE_LABELS[c.role] || c.role}
                          </div>
                        </div>
                        <span
                          className={`shrink-0 rounded px-2 py-0.5 text-[10px] font-semibold ${
                            c.ambiente === '2'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-amber-50 text-amber-700'
                          }`}
                        >
                          {c.ambiente === '2' ? 'Producción' : 'Pruebas'}
                        </span>
                      </div>

                      <div className="mt-3 grid grid-cols-3 gap-2 rounded-md border border-slate-100 bg-slate-50/70 p-2.5 text-[11px]">
                        <div>
                          <div className="text-slate-500">Ventas mes</div>
                          <div className="mt-0.5 font-mono text-xs font-bold tabular-nums text-fiscal-800">
                            {formatMoney(c.ventasMes)}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {c.facturasMes} fact.
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-500">Compras mes</div>
                          <div className="mt-0.5 font-mono text-xs font-bold tabular-nums text-slate-900">
                            {formatMoney(c.comprasMes)}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            IVA CT {formatMoney(c.ivaComprasMes)}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-500">IVA est.</div>
                          <div
                            className={`mt-0.5 font-mono text-xs font-bold tabular-nums ${
                              ivaNeto > 0 ? 'text-amber-700' : 'text-emerald-700'
                            }`}
                          >
                            {formatMoney(Math.abs(ivaNeto))}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {ivaNeto >= 0 ? 'A pagar' : 'A favor'}
                          </div>
                        </div>
                      </div>

                      {nextOb && (
                        <div
                          className={`mt-2.5 flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-[11px] ${obColor}`}
                        >
                          <span className="truncate font-medium">
                            {nextOb.label} ({nextOb.formCode})
                          </span>
                          <span className="inline-flex shrink-0 items-center gap-1 font-mono font-semibold tabular-nums">
                            <span className={`h-2 w-2 rounded-full ${obDot}`} />
                            {obText}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/50 px-4 py-2 text-[11px]">
                      <span className="text-slate-500">
                        {c.tipoActividad === 'SERVICIOS'
                          ? 'Servicios'
                          : c.tipoActividad === 'BIENES'
                            ? 'Bienes'
                            : 'Mixto'}{' '}
                        · {c.pendientesSri} pend. SRI
                      </span>
                      <button
                        type="button"
                        disabled={switchingId === c.rucAccountId}
                        onClick={() => void handleOpenCompany(c)}
                        className="inline-flex items-center gap-1 font-semibold text-fiscal-700 hover:underline disabled:opacity-50"
                      >
                        Abrir empresa
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Próximas obligaciones según calendario SRI (9.º dígito del RUC) */}
        {(portfolio?.companies.length ?? 0) > 0 && (
          <section
            aria-label="Obligaciones próximas según calendario SRI"
            className="mt-5 overflow-hidden rounded-lg border border-slate-200 bg-white"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-5">
              <div className="flex items-start gap-2.5">
                <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-fiscal-50 text-fiscal-700">
                  <CalendarClock className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Obligaciones próximas según calendario SRI
                  </h2>
                  <p className="text-xs text-slate-500">
                    Fechas calculadas con el 9.º dígito del RUC (y día 9 para Contribuyentes Especiales).
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-600">
                  {sriOverdueUnconfirmed > 0 && (
                    <>
                      <span className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2 py-0.5 font-medium text-brand-red-700">
                        <span className="h-2 w-2 rounded-full bg-brand-red-600" />
                        <strong className="font-mono font-bold tabular-nums">
                          {sriOverdueUnconfirmed}
                        </strong>{' '}
                        vencida{sriOverdueUnconfirmed === 1 ? '' : 's'}
                      </span>
                      <span className="text-slate-300">|</span>
                    </>
                  )}
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full bg-orange-500" />
                    <strong
                      className={`font-mono font-semibold tabular-nums ${
                        sriUrgentCount7 > 0 ? 'text-orange-700' : 'text-slate-900'
                      }`}
                    >
                      {sriUrgentCount7}
                    </strong>{' '}
                    en 7 días
                  </span>
                  <span className="text-slate-300">|</span>
                  <span>
                    <strong className="font-mono font-semibold tabular-nums text-fiscal-700">
                      {sriCount30}
                    </strong>{' '}
                    en 30 días
                  </span>
                  {sriPresentedCount > 0 && (
                    <>
                      <span className="text-slate-300">|</span>
                      <button
                        type="button"
                        onClick={() => {
                          setSriCategory('ARCHIVADAS');
                          setSriShowAllRows(false);
                        }}
                        className="inline-flex items-center gap-1 text-emerald-700 hover:underline"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <strong className="font-mono font-semibold tabular-nums">
                          {sriPresentedCount}
                        </strong>{' '}
                        archivada{sriPresentedCount === 1 ? '' : 's'}
                      </button>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  disabled={syncingSri}
                  onClick={() => void handleSyncSriProfiles()}
                  title="Actualizar desde el SRI si cada empresa lleva contabilidad, es agente de retención o RIMPE"
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:border-fiscal-300 hover:text-fiscal-700 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncingSri ? 'animate-spin' : ''}`} />
                  {syncingSri ? 'Sincronizando...' : 'Sincronizar SRI'}
                </button>

                <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setSriScope('30D');
                      setSriShowAllRows(false);
                    }}
                    className={`rounded px-2.5 py-1 font-medium transition-colors ${
                      sriScope === '30D'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Próximos 30 días
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSriScope('ALL');
                      setSriShowAllRows(false);
                    }}
                    className={`rounded px-2.5 py-1 font-medium transition-colors ${
                      sriScope === 'ALL'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Todas ({sriPendingObligations.length})
                  </button>
                </div>
              </div>
            </div>

            {/* Category filter bar: IVA, Retenciones, ATS, Anexos, Renta, Archivadas */}
            <div className="flex flex-wrap items-center gap-1 border-b border-slate-100 bg-slate-50/50 px-4 py-2 text-[11px] sm:px-5">
              {(
                [
                  { id: 'ALL', label: 'Pendientes' },
                  { id: 'IVA', label: 'IVA' },
                  { id: 'RETENCION', label: 'Retenciones (F103)' },
                  { id: 'ATS', label: 'ATS' },
                  { id: 'ANEXOS', label: 'Anexos (RDEP/AGP/APS)' },
                  { id: 'RENTA', label: 'Renta' },
                  ...(sriCategoryCounts.OTROS > 0 ? [{ id: 'OTROS', label: 'ICE / Otros' }] : []),
                  { id: 'ARCHIVADAS', label: 'Archivadas' },
                ] as { id: 'ALL' | SriObligationCategory | 'ARCHIVADAS'; label: string }[]
              ).map((cat) => {
                const count = sriCategoryCounts[cat.id];
                const isActive = sriCategory === cat.id;
                const isArchivedTab = cat.id === 'ARCHIVADAS';
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => {
                      setSriCategory(cat.id);
                      setSriShowAllRows(false);
                    }}
                    className={`rounded px-2.5 py-1 font-medium transition-colors ${
                      isActive
                        ? isArchivedTab
                          ? 'bg-emerald-700 text-white'
                          : 'bg-fiscal-700 text-white'
                        : isArchivedTab && count > 0
                          ? 'border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                          : 'text-slate-600 hover:bg-white hover:text-slate-900'
                    }`}
                  >
                    {cat.label}{' '}
                    <span
                      className={`font-mono tabular-nums ${
                        isActive
                          ? 'text-white/85'
                          : isArchivedTab && count > 0
                            ? 'text-emerald-700'
                            : 'text-slate-400'
                      }`}
                    >
                      ({count})
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Traffic-light legend */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-slate-100 bg-white px-4 py-1.5 text-[11px] text-slate-500 sm:px-5">
              <span className="font-medium text-slate-600">Semáforo:</span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-brand-red-600" />
                Vencida / hoy (sin confirmar)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-orange-500" />
                1–3 días
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-amber-400" />
                4–10 días
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
                Más de 10 días
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                Confirmada presentada
              </span>
            </div>

            {sriVisibleRows.length === 0 ? (
              <div className="flex flex-col items-center justify-between gap-2 px-4 py-6 text-center sm:flex-row sm:px-5 sm:text-left">
                <p className="text-xs text-slate-600">
                  {sriCategory === 'ARCHIVADAS'
                    ? 'Todavía no tienes obligaciones presentadas y archivadas.'
                    : sriCategory !== 'ALL'
                      ? 'No hay obligaciones pendientes en esta categoría.'
                      : 'No tienes obligaciones pendientes dentro de los próximos 30 días.'}
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  {sriCategory !== 'ARCHIVADAS' && sriPendingObligations.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSriScope('ALL');
                        setSriCategory('ALL');
                      }}
                      className="text-xs font-medium text-fiscal-700 hover:underline"
                    >
                      Ver todas pendientes ({sriPendingObligations.length})
                    </button>
                  )}
                  {sriCategory !== 'ARCHIVADAS' && sriPresentedCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSriCategory('ARCHIVADAS');
                        setSriShowAllRows(false);
                      }}
                      className="text-xs font-medium text-emerald-700 hover:underline"
                    >
                      Ver archivadas ({sriPresentedCount})
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <>
                {/* Mobile card list (no horizontal scroll needed so semaforo, dias y Confirmar siempre son visibles) */}
                <div className="divide-y divide-slate-200 md:hidden">
                  {sriVisibleRows.map((ob) => {
                    const targetCompany = portfolio?.companies.find(
                      (c) => c.rucAccountId === ob.rucAccountId
                    );
                    const rucPrefix = ob.ruc.slice(0, 8);
                    const rucNinth = ob.ruc.slice(8, 9);
                    const rucSuffix = ob.ruc.slice(9);

                    const plazoLabel = ob.presented
                      ? 'Presentada'
                      : ob.daysRemaining < 0
                        ? `Vencida hace ${Math.abs(ob.daysRemaining)} ${Math.abs(ob.daysRemaining) === 1 ? 'día' : 'días'}`
                        : ob.daysRemaining === 0
                          ? 'Vence hoy'
                          : ob.daysRemaining === 1
                            ? 'Falta 1 día'
                            : `Faltan ${ob.daysRemaining} días`;

                    const dotClass = ob.presented
                      ? 'bg-emerald-500'
                      : ob.status === 'VENCIDO' || ob.status === 'HOY'
                        ? 'bg-brand-red-600 animate-pulse'
                        : ob.status === 'URGENTE'
                          ? 'bg-orange-500'
                          : ob.status === 'PROXIMO_AMBAR'
                            ? 'bg-amber-400'
                            : 'bg-emerald-500';

                    const badgeClass = ob.presented
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : ob.status === 'VENCIDO' || ob.status === 'HOY'
                        ? 'border-red-300 bg-red-100 text-brand-red-700'
                        : ob.status === 'URGENTE'
                          ? 'border-orange-300 bg-orange-100 text-orange-800'
                          : ob.status === 'PROXIMO_AMBAR'
                            ? 'border-amber-300 bg-amber-100 text-amber-800'
                            : 'border-emerald-300 bg-emerald-50 text-emerald-800';

                    const cardClass = ob.presented
                      ? 'border-l-4 border-l-emerald-500 bg-emerald-50/25'
                      : ob.status === 'VENCIDO' || ob.status === 'HOY'
                        ? 'border-l-4 border-l-brand-red-600 bg-red-50/75'
                        : ob.status === 'URGENTE'
                          ? 'border-l-4 border-l-orange-500 bg-orange-50/55'
                          : ob.status === 'PROXIMO_AMBAR'
                            ? 'border-l-4 border-l-amber-400 bg-amber-50/40'
                            : 'border-l-4 border-l-emerald-500 bg-white';

                    const confirmedDateLabel = ob.presentedAt
                      ? new Date(ob.presentedAt).toLocaleDateString('es-EC', {
                          day: '2-digit',
                          month: 'short',
                          timeZone: 'America/Guayaquil',
                        })
                      : '';

                    return (
                      <div key={ob.id} className={`space-y-2.5 p-4 text-xs ${cardClass}`}>
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div
                              className={`truncate font-semibold ${
                                ob.presented ? 'text-slate-600' : 'text-slate-900'
                              }`}
                            >
                              {ob.companyName}
                            </div>
                            <div className="font-mono text-[11px] tabular-nums text-slate-500">
                              {rucPrefix}
                              <span className="font-bold text-fiscal-700 underline decoration-fiscal-300 underline-offset-2">
                                {rucNinth}
                              </span>
                              {rucSuffix} · {ob.ruleLabel}
                            </div>
                          </div>
                          <span
                            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${badgeClass}`}
                          >
                            {ob.presented ? (
                              <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                            ) : (
                              <span className={`h-2 w-2 rounded-full ${dotClass}`} />
                            )}
                            {plazoLabel}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div
                              className={`font-medium ${
                                ob.presented
                                  ? 'text-slate-600 line-through decoration-slate-300'
                                  : 'text-slate-800'
                              }`}
                            >
                              {ob.label}{' '}
                              <span className="font-mono text-[11px] text-slate-500">
                                ({ob.formCode})
                              </span>
                              {ob.conditional && (
                                <span className="ml-1 text-[10px] font-normal text-slate-500">
                                  (si aplica)
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              Período: {ob.periodLabel} · Límite:{' '}
                              <strong
                                className={`font-mono ${
                                  ob.status === 'VENCIDO' || ob.status === 'HOY'
                                    ? 'text-brand-red-700'
                                    : 'text-slate-900'
                                }`}
                              >
                                {ob.dueDateFormatted}
                              </strong>
                            </div>
                            {ob.presented && confirmedDateLabel && (
                              <div className="text-[10px] font-medium text-emerald-700">
                                Confirmada presentada el {confirmedDateLabel}
                              </div>
                            )}
                            {!ob.presented && ob.daysRemaining < 0 && (
                              <div className="text-[10px] font-semibold text-brand-red-600">
                                Alerta activa: sin confirmar presentación
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 pt-0.5">
                          <button
                            type="button"
                            disabled={togglingObligationId === ob.id}
                            onClick={() => void handleToggleObligationPresented(ob)}
                            className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-md border px-3 py-1.5 text-[11px] font-semibold transition-colors disabled:opacity-50 ${
                              ob.presented
                                ? 'border-emerald-200 bg-white text-emerald-700 hover:bg-slate-50'
                                : ob.status === 'VENCIDO' || ob.status === 'HOY'
                                  ? 'border-red-300 bg-brand-red-600 text-white hover:bg-brand-red-700'
                                  : 'border-emerald-300 bg-emerald-600 text-white hover:bg-emerald-700'
                            }`}
                          >
                            {ob.presented ? (
                              <>
                                <RotateCcw className="h-3.5 w-3.5" />
                                Deshacer
                              </>
                            ) : (
                              <>
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Confirmar presentada
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={!targetCompany || switchingId === ob.rucAccountId}
                            onClick={() => {
                              if (targetCompany) void handleOpenCompany(targetCompany);
                            }}
                            className="inline-flex items-center justify-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-medium text-slate-700 hover:border-fiscal-300 hover:text-fiscal-700 disabled:opacity-50"
                          >
                            Abrir
                            <ArrowRight className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop table */}
                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full min-w-[740px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-medium uppercase tracking-wide text-slate-500">
                        <th className="px-4 py-2.5 sm:px-5">Empresa</th>
                        <th className="px-3 py-2.5">Obligación</th>
                        <th className="px-3 py-2.5">Regla SRI</th>
                        <th className="px-3 py-2.5">Fecha límite</th>
                        <th className="px-3 py-2.5">Semáforo / Plazo</th>
                        <th className="px-4 py-2.5 text-right sm:px-5">Acción</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {sriVisibleRows.map((ob) => {
                        const targetCompany = portfolio?.companies.find(
                          (c) => c.rucAccountId === ob.rucAccountId
                        );
                        const rucPrefix = ob.ruc.slice(0, 8);
                        const rucNinth = ob.ruc.slice(8, 9);
                        const rucSuffix = ob.ruc.slice(9);

                        const plazoLabel = ob.presented
                          ? 'Presentada'
                          : ob.daysRemaining < 0
                            ? `Vencida hace ${Math.abs(ob.daysRemaining)} ${Math.abs(ob.daysRemaining) === 1 ? 'día' : 'días'}`
                            : ob.daysRemaining === 0
                              ? 'Vence hoy'
                              : ob.daysRemaining === 1
                                ? 'Falta 1 día'
                                : `Faltan ${ob.daysRemaining} días`;

                        const dotClass = ob.presented
                          ? 'bg-emerald-500'
                          : ob.status === 'VENCIDO' || ob.status === 'HOY'
                            ? 'bg-brand-red-600 animate-pulse'
                            : ob.status === 'URGENTE'
                              ? 'bg-orange-500'
                              : ob.status === 'PROXIMO_AMBAR'
                                ? 'bg-amber-400'
                                : 'bg-emerald-500';

                        const badgeClass = ob.presented
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                          : ob.status === 'VENCIDO' || ob.status === 'HOY'
                            ? 'border-red-300 bg-red-100 text-brand-red-700'
                            : ob.status === 'URGENTE'
                              ? 'border-orange-300 bg-orange-100 text-orange-800'
                              : ob.status === 'PROXIMO_AMBAR'
                                ? 'border-amber-300 bg-amber-100 text-amber-800'
                                : 'border-emerald-300 bg-emerald-50 text-emerald-800';

                        const rowClass = ob.presented
                          ? 'border-l-4 border-l-emerald-500 bg-emerald-50/25 hover:bg-emerald-50/50'
                          : ob.status === 'VENCIDO' || ob.status === 'HOY'
                            ? 'border-l-4 border-l-brand-red-600 bg-red-50/70 hover:bg-red-50'
                            : ob.status === 'URGENTE'
                              ? 'border-l-4 border-l-orange-500 bg-orange-50/50 hover:bg-orange-50/80'
                              : ob.status === 'PROXIMO_AMBAR'
                                ? 'border-l-4 border-l-amber-400 bg-amber-50/35 hover:bg-amber-50/60'
                                : 'border-l-4 border-l-emerald-500 hover:bg-slate-50/80';

                        const confirmedDateLabel = ob.presentedAt
                          ? new Date(ob.presentedAt).toLocaleDateString('es-EC', {
                              day: '2-digit',
                              month: 'short',
                              timeZone: 'America/Guayaquil',
                            })
                          : '';

                        return (
                          <tr key={ob.id} className={`transition-colors ${rowClass}`}>
                            <td className="px-4 py-2.5 sm:px-5">
                              <div
                                className={`max-w-[220px] truncate font-medium ${
                                  ob.presented ? 'text-slate-600' : 'text-slate-900'
                                }`}
                              >
                                {ob.companyName}
                              </div>
                              <div className="font-mono text-[11px] tabular-nums text-slate-500">
                                {rucPrefix}
                                <span className="font-bold text-fiscal-700 underline decoration-fiscal-300 underline-offset-2">
                                  {rucNinth}
                                </span>
                                {rucSuffix}
                              </div>
                            </td>
                            <td className="px-3 py-2.5">
                              <div
                                className={`font-medium ${
                                  ob.presented ? 'text-slate-600 line-through decoration-slate-300' : 'text-slate-800'
                                }`}
                              >
                                {ob.label}{' '}
                                <span className="font-mono text-[11px] text-slate-500">
                                  ({ob.formCode})
                                </span>
                                {ob.conditional && (
                                  <span className="ml-1.5 text-[10px] font-normal text-slate-500">
                                    (si aplica)
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                Período: {ob.periodLabel}
                                {ob.source === 'RUC_PDF' ? ' · según certificado RUC' : ''}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 font-mono text-[11px] text-slate-600">
                              {ob.ruleLabel}
                            </td>
                            <td className="px-3 py-2.5">
                              <span
                                className={`font-mono font-semibold tabular-nums ${
                                  ob.status === 'VENCIDO' || ob.status === 'HOY'
                                    ? 'text-brand-red-700'
                                    : 'text-slate-900'
                                }`}
                              >
                                {ob.dueDateFormatted}
                              </span>
                              {ob.adjustedFromWeekend && (
                                <span
                                  title={`El día ${ob.originalDay} cayó fin de semana y se trasladó al día hábil más cercano`}
                                  className="ml-1.5 text-[10px] text-slate-500"
                                >
                                  (ajustado)
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2.5">
                              <span
                                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${badgeClass}`}
                              >
                                {ob.presented ? (
                                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                                ) : (
                                  <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${dotClass}`} />
                                )}
                                <span>{plazoLabel}</span>
                              </span>
                              {ob.presented && confirmedDateLabel && (
                                <div className="mt-0.5 text-[10px] font-normal text-emerald-700/90">
                                  Confirmada {confirmedDateLabel}
                                </div>
                              )}
                              {!ob.presented && ob.daysRemaining < 0 && (
                                <div className="mt-0.5 text-[10px] font-semibold text-brand-red-600">
                                  Sin confirmar presentación
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-right sm:px-5">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  disabled={togglingObligationId === ob.id}
                                  onClick={() => void handleToggleObligationPresented(ob)}
                                  title={
                                    ob.presented
                                      ? 'Deshacer confirmación y volver a marcar como pendiente'
                                      : 'Confirmar que esta declaración ya fue presentada en el SRI'
                                  }
                                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-50 ${
                                    ob.presented
                                      ? 'border-emerald-200 bg-white text-emerald-700 hover:border-slate-300 hover:text-slate-700'
                                      : ob.status === 'VENCIDO' || ob.status === 'HOY'
                                        ? 'border-red-300 bg-brand-red-600 text-white hover:bg-brand-red-700'
                                        : 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                                  }`}
                                >
                                  {ob.presented ? (
                                    <>
                                      <RotateCcw className="h-3 w-3" />
                                      Deshacer
                                    </>
                                  ) : (
                                    <>
                                      <CheckCircle2 className="h-3 w-3" />
                                      Confirmar
                                    </>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  disabled={!targetCompany || switchingId === ob.rucAccountId}
                                  onClick={() => {
                                    if (targetCompany) void handleOpenCompany(targetCompany);
                                  }}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:border-fiscal-300 hover:text-fiscal-700 disabled:opacity-50"
                                >
                                  Abrir
                                  <ArrowRight className="h-3 w-3" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/40 px-4 py-2.5 text-[11px] text-slate-500 sm:px-5">
                  <span>
                    Dígitos 1–0: días 10, 12, 14, 16, 18, 20, 22, 24, 26 y 28 (fines de semana se ajustan al día hábil). Sube el PDF del RUC en Configuración de cada empresa o pulsa «Sincronizar SRI» para detectar ATS, Retenciones y Anexos exactos.
                  </span>
                  {sriObligationsFiltered.length > 10 && (
                    <button
                      type="button"
                      onClick={() => setSriShowAllRows((prev) => !prev)}
                      className="font-medium text-fiscal-700 hover:underline"
                    >
                      {sriShowAllRows
                        ? 'Mostrar menos'
                        : `Ver todas (${sriObligationsFiltered.length})`}
                    </button>
                  )}
                </div>
              </>
            )}
          </section>
        )}

        {/* Sub-navigation Tabs */}
        <div className="mt-6 flex items-center justify-between gap-4 border-b border-slate-200">
          <nav className="flex gap-1 overflow-x-auto" aria-label="Secciones del portal multiempresa">
            {(
              [
                { id: 'empresas', label: `Empresas (${portfolio?.companies.length ?? 0})`, icon: Building2 },
                { id: 'consolidado', label: 'Por empresa', icon: Download },
                { id: 'alertas', label: `Alertas SRI (${alerts.length})`, icon: ShieldAlert },
                { id: 'equipo', label: `Equipo multicontador (${team.length})`, icon: Users },
              ] as { id: PortalTab; label: string; icon: typeof Building2 }[]
            ).map((item) => {
              const Icon = item.icon;
              const isActive = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`inline-flex shrink-0 items-center gap-2 border-b-2 px-3 py-3 text-xs font-semibold whitespace-nowrap transition-colors ${
                    isActive
                      ? 'border-brand-red-600 text-fiscal-700'
                      : 'border-transparent text-slate-500 hover:text-slate-900'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {item.label}
                </button>
              );
            })}
          </nav>

          {tab === 'consolidado' && portfolio && portfolio.companies.length > 0 && (
            <button
              type="button"
              onClick={handleExportConsolidatedCsv}
              className="hidden items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 sm:inline-flex"
            >
              <Download className="h-3.5 w-3.5" />
              Exportar CSV
            </button>
          )}
        </div>

        {/* Loading state */}
        {loading ? (
          <div className="mt-8 rounded-lg border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
            Cargando cartera de empresas...
          </div>
        ) : tab === 'empresas' ? (
          <section className="mt-5">
            {/* Search & Filters */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative w-full sm:max-w-sm">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Buscar por RUC, razón social o nombre..."
                  className="w-full rounded-md border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs focus:border-fiscal-700 focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 p-1">
                {(
                  [
                    { id: 'ALL', label: 'Todas' },
                    { id: 'ALERTS', label: 'Con alertas' },
                    { id: 'PROD', label: 'Producción' },
                    { id: 'TEST', label: 'Pruebas' },
                    { id: 'INV', label: 'Con inventario' },
                    { id: 'SERV', label: 'Servicios' },
                  ] as { id: CompanyFilter; label: string }[]
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFilter(f.id)}
                    className={`rounded px-2.5 py-1.5 text-[11px] font-medium whitespace-nowrap transition-colors ${
                      filter === f.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredCompanies.length === 0 ? (
              (portfolio?.companies.length ?? 0) === 0 ? (
                <div className="mt-5 rounded-lg border border-slate-200 bg-white p-10 text-center">
                  <Building2 className="mx-auto h-9 w-9 text-fiscal-700" />
                  <h2 className="mt-3 text-base font-bold text-slate-900">
                    Registra tus empresas desde este portal
                  </h2>
                  <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-600">
                    Tu cuenta de contador ya está lista. Agrega tantas empresas (RUCs) como necesites o vincula cuentas existentes para administrarlas todas desde un solo panel.
                  </p>
                  <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setNewError('');
                        setCreateOpen(true);
                      }}
                      className="inline-flex items-center gap-2 rounded-md bg-fiscal-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-fiscal-800"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Registrar primera empresa
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setLinkError('');
                        setLinkOpen(true);
                      }}
                      className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                    >
                      <Link2 className="h-3.5 w-3.5" />
                      Vincular empresa existente
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-5 rounded-lg border border-slate-200 bg-white p-10 text-center">
                  <Building2 className="mx-auto h-8 w-8 text-slate-300" />
                  <p className="mt-3 text-sm font-medium text-slate-800">
                    No hay empresas que coincidan con tu búsqueda.
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Prueba otro filtro o crea una nueva empresa para tu cartera.
                  </p>
                </div>
              )
            ) : (
              <div className="mt-5 overflow-hidden rounded-lg border border-slate-200 bg-white">
                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      <tr>
                        <th className="px-4 py-3">Empresa / RUC</th>
                        <th className="px-4 py-3">Configuración</th>
                        <th className="px-4 py-3 text-right">Ventas mes</th>
                        <th className="px-4 py-3 text-right">Compras mes</th>
                        <th className="px-4 py-3">Firma .p12 / SRI</th>
                        <th className="px-4 py-3 text-right">Acciones</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {filteredCompanies.map((c) => {
                        const isCurrent = activeRuc === c.ruc;
                        return (
                          <tr
                            key={c.rucAccountId}
                            className={`transition-colors hover:bg-slate-50 ${
                              isCurrent ? 'bg-fiscal-50/40' : ''
                            }`}
                          >
                            <td className="px-4 py-3.5 align-top">
                              <div className="flex items-center gap-2">
                                <span className="font-semibold text-slate-900">
                                  {c.nombreComercial}
                                </span>
                                {isCurrent && (
                                  <span className="text-[11px] font-medium text-fiscal-700">
                                    · Activa
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 text-[11px] text-slate-500 truncate max-w-[280px]">
                                {c.razonSocial}
                              </div>
                              <div className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-600">
                                RUC {c.ruc}
                              </div>
                            </td>

                            <td className="px-4 py-3.5 align-top text-[11px] text-slate-600">
                              <div className="font-medium text-slate-800">
                                {ROLE_LABELS[c.role] || c.role} ·{' '}
                                {c.ambiente === '2' ? 'Producción' : 'Pruebas'}
                              </div>
                              <div className="mt-0.5">
                                {c.tipoActividad === 'BIENES'
                                  ? 'Bienes'
                                  : c.tipoActividad === 'SERVICIOS'
                                  ? 'Servicios'
                                  : 'Mixto'}{' '}
                                · {c.llevaInventario ? 'Con inventario' : 'Sin inventario'}
                              </div>
                              <div className="mt-0.5 text-slate-500">
                                {c.miembrosCount} usuario(s) · {c.totalClientes} cliente(s)
                              </div>
                            </td>

                            <td className="px-4 py-3.5 align-top text-right">
                              <div className="font-mono font-semibold tabular-nums text-slate-900">
                                {formatMoney(c.ventasMes)}
                              </div>
                              <div className="mt-0.5 text-[11px] text-slate-500">
                                {c.facturasMes} fact. · IVA {formatMoney(c.ivaVentasMes)}
                              </div>
                            </td>

                            <td className="px-4 py-3.5 align-top text-right">
                              <div className="font-mono font-semibold tabular-nums text-slate-900">
                                {formatMoney(c.comprasMes)}
                              </div>
                              <div className="mt-0.5 text-[11px] text-slate-500">
                                IVA CT {formatMoney(c.ivaComprasMes)}
                              </div>
                            </td>

                            <td className="px-4 py-3.5 align-top text-[11px]">
                              <div
                                className={`font-medium ${
                                  c.certStatus === 'VIGENTE'
                                    ? 'text-emerald-700'
                                    : c.certStatus === 'POR_VENCER'
                                    ? 'text-amber-700'
                                    : c.certStatus === 'VENCIDO'
                                    ? 'text-brand-red-600'
                                    : 'text-slate-500'
                                }`}
                              >
                                {c.certStatus === 'VIGENTE'
                                  ? `Firma vigente (${c.certDaysRemaining}d)`
                                  : c.certStatus === 'POR_VENCER'
                                  ? `Vence en ${c.certDaysRemaining}d`
                                  : c.certStatus === 'VENCIDO'
                                  ? 'Firma vencida'
                                  : 'Sin firma .p12'}
                              </div>
                              <div className="mt-0.5 text-slate-500">
                                {c.pendientesSri > 0
                                  ? `${c.pendientesSri} pendiente(s) SRI`
                                  : 'Sin pendientes SRI'}
                                {c.jobsErrorSri > 0 ? ` · ${c.jobsErrorSri} error(es)` : ''}
                              </div>
                            </td>

                            <td className="px-4 py-3.5 align-top text-right">
                              <div className="inline-flex items-center gap-2">
                                {(c.role === 'OWNER' || c.role === 'ADMIN') && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setCredTarget(c);
                                      setCredEmail(c.email || '');
                                      setCredPassword('');
                                      setCredConfirm('');
                                      setCredError('');
                                    }}
                                    title="Asignar o cambiar credenciales del contribuyente (Registro único)"
                                    className="rounded-md border border-slate-200 p-2 text-slate-500 hover:border-fiscal-300 hover:bg-fiscal-50 hover:text-fiscal-700"
                                  >
                                    <KeyRound className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                {c.role !== 'OWNER' && (
                                  <button
                                    type="button"
                                    onClick={() => setUnlinkTarget(c)}
                                    title="Desvincular de mi cartera"
                                    className="rounded-md border border-slate-200 p-2 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void handleOpenCompany(c)}
                                  disabled={switchingId === c.rucAccountId}
                                  className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-3 py-2 text-xs font-semibold text-white hover:bg-fiscal-800 disabled:opacity-60"
                                >
                                  {switchingId === c.rucAccountId ? 'Abriendo...' : 'Abrir'}
                                  <ArrowRight className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile cards */}
                <div className="divide-y divide-slate-200 md:hidden">
                  {filteredCompanies.map((c) => (
                    <div key={c.rucAccountId} className="p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate text-sm font-semibold text-slate-900">
                            {c.nombreComercial}
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-600">
                            RUC {c.ruc} · {ROLE_LABELS[c.role] || c.role}
                          </div>
                        </div>
                        <span className="shrink-0 text-[11px] font-medium text-slate-500">
                          {c.ambiente === '2' ? 'Producción' : 'Pruebas'}
                        </span>
                      </div>

                      <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                        <div>
                          <span className="text-slate-500">Ventas mes: </span>
                          <span className="font-mono font-semibold tabular-nums text-slate-900">
                            {formatMoney(c.ventasMes)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500">Compras: </span>
                          <span className="font-mono font-semibold tabular-nums text-slate-900">
                            {formatMoney(c.comprasMes)}
                          </span>
                        </div>
                      </div>

                      <div className="mt-2 text-[11px] text-slate-500">
                        {c.certStatus === 'VIGENTE'
                          ? `Firma vigente (${c.certDaysRemaining}d)`
                          : c.certStatus === 'POR_VENCER'
                          ? `Firma vence en ${c.certDaysRemaining}d`
                          : c.certStatus === 'VENCIDO'
                          ? 'Firma vencida'
                          : 'Sin firma .p12'}
                        {' · '}
                        {c.pendientesSri} pend. SRI
                      </div>

                      <div className="mt-3 flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleOpenCompany(c)}
                          disabled={switchingId === c.rucAccountId}
                          className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-fiscal-700 px-3 py-2 text-xs font-semibold text-white hover:bg-fiscal-800 disabled:opacity-60"
                        >
                          {switchingId === c.rucAccountId ? 'Abriendo...' : 'Abrir empresa'}
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                        {(c.role === 'OWNER' || c.role === 'ADMIN') && (
                          <button
                            type="button"
                            onClick={() => {
                              setCredTarget(c);
                              setCredEmail(c.email || '');
                              setCredPassword('');
                              setCredConfirm('');
                              setCredError('');
                            }}
                            className="rounded-md border border-slate-200 p-2 text-slate-500 hover:bg-fiscal-50 hover:text-fiscal-700"
                            aria-label="Asignar credenciales del contribuyente"
                          >
                            <KeyRound className="h-4 w-4" />
                          </button>
                        )}
                        {c.role !== 'OWNER' && (
                          <button
                            type="button"
                            onClick={() => setUnlinkTarget(c)}
                            className="rounded-md border border-slate-200 p-2 text-slate-500 hover:bg-red-50 hover:text-red-700"
                            aria-label="Desvincular empresa"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        ) : tab === 'consolidado' ? (
          <section className="mt-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-slate-600">
                Detalle individual de ventas, compras e IVA estimado por cada empresa ({portfolio?.periodo}), sin sumar valores entre distintos RUC.
              </p>
              <button
                type="button"
                onClick={handleExportConsolidatedCsv}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 sm:hidden"
              >
                <Download className="h-3.5 w-3.5" />
                Exportar CSV
              </button>
            </div>

            <div className="divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white">
              {(portfolio?.companies || []).map((c) => {
                const ownMax = Math.max(c.ventasMes, c.comprasMes) || 1;
                const ventasPct = Math.min(100, Math.round((c.ventasMes / ownMax) * 100));
                const comprasPct = Math.min(100, Math.round((c.comprasMes / ownMax) * 100));
                const ivaNeto = c.ivaVentasMes - c.ivaComprasMes;
                return (
                  <div key={c.rucAccountId} className="p-4 sm:p-5">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <span className="text-sm font-semibold text-slate-900">
                          {c.nombreComercial}
                        </span>
                        <span className="ml-2 font-mono text-[11px] text-slate-500">
                          {c.ruc}
                        </span>
                      </div>
                      <div className="font-mono text-xs tabular-nums">
                        <span className="text-slate-500">IVA neto est.: </span>
                        <span className={ivaNeto > 0 ? 'font-semibold text-fiscal-700' : 'font-semibold text-emerald-700'}>
                          {ivaNeto >= 0 ? formatMoney(ivaNeto) : `-${formatMoney(Math.abs(ivaNeto))}`}
                        </span>
                      </div>
                    </div>

                    <div className="mt-3 space-y-2 text-[11px]">
                      <div className="flex items-center gap-3">
                        <span className="w-16 shrink-0 text-slate-500">Ventas</span>
                        <div className="h-2.5 flex-1 overflow-hidden rounded-sm bg-slate-100">
                          <div
                            className="h-full bg-fiscal-700 transition-all"
                            style={{ width: `${ventasPct}%` }}
                          />
                        </div>
                        <span className="w-24 shrink-0 text-right font-mono font-medium tabular-nums text-slate-900">
                          {formatMoney(c.ventasMes)}
                        </span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="w-16 shrink-0 text-slate-500">Compras</span>
                        <div className="h-2.5 flex-1 overflow-hidden rounded-sm bg-slate-100">
                          <div
                            className="h-full bg-slate-400 transition-all"
                            style={{ width: `${comprasPct}%` }}
                          />
                        </div>
                        <span className="w-24 shrink-0 text-right font-mono font-medium tabular-nums text-slate-700">
                          {formatMoney(c.comprasMes)}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ) : tab === 'alertas' ? (
          <section className="mt-5 space-y-4">
            {(() => {
              const criticalObligations = sriObligationsAll.filter(
                (o) => !o.presented && o.daysRemaining <= 10
              );
              return criticalObligations.length > 0 ? (
                <div className="divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white">
                  <div className="bg-slate-50 px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                    Alertas de obligaciones SRI ({criticalObligations.length})
                  </div>
                  {criticalObligations.map((ob) => {
                    const plazoText =
                      ob.daysRemaining < 0
                        ? `Vencida hace ${Math.abs(ob.daysRemaining)} ${Math.abs(ob.daysRemaining) === 1 ? 'día' : 'días'}`
                        : ob.daysRemaining === 0
                          ? 'Vence hoy'
                          : ob.daysRemaining === 1
                            ? 'Falta 1 día'
                            : `Faltan ${ob.daysRemaining} días`;
                    const isRed = ob.status === 'VENCIDO' || ob.status === 'HOY';
                    const isOrange = ob.status === 'URGENTE';
                    const dotCls = isRed
                      ? 'bg-brand-red-600 animate-pulse'
                      : isOrange
                        ? 'bg-orange-500'
                        : 'bg-amber-400';
                    const badgeCls = isRed
                      ? 'border-red-300 bg-red-100 text-brand-red-700'
                      : isOrange
                        ? 'border-orange-300 bg-orange-100 text-orange-800'
                        : 'border-amber-300 bg-amber-100 text-amber-800';
                    const rowCls = isRed
                      ? 'border-l-4 border-l-brand-red-600 bg-red-50/60'
                      : isOrange
                        ? 'border-l-4 border-l-orange-500 bg-orange-50/40'
                        : 'border-l-4 border-l-amber-400 bg-amber-50/30';
                    return (
                      <div
                        key={ob.id}
                        className={`flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between ${rowCls}`}
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-900">
                            <span>
                              {ob.label} ({ob.formCode}) ·{' '}
                              <span className="text-fiscal-700">{ob.companyName}</span>
                            </span>
                            <span
                              className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${badgeCls}`}
                            >
                              <span className={`h-2 w-2 rounded-full ${dotCls}`} />
                              {plazoText}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-600">
                            Período: {ob.periodLabel} · Fecha límite:{' '}
                            <strong className="font-mono">{ob.dueDateFormatted}</strong> · RUC{' '}
                            <span className="font-mono">{ob.ruc}</span>
                            {isRed && ob.daysRemaining < 0
                              ? ' · Sin confirmar presentación'
                              : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={togglingObligationId === ob.id}
                            onClick={() => void handleToggleObligationPresented(ob)}
                            className={`inline-flex items-center justify-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold disabled:opacity-50 ${
                              isRed
                                ? 'border-red-300 bg-brand-red-600 text-white hover:bg-brand-red-700'
                                : 'border-emerald-300 bg-emerald-600 text-white hover:bg-emerald-700'
                            }`}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Confirmar presentada
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null;
            })()}

            {alerts.length === 0 &&
            sriObligationsAll.filter((o) => !o.presented && o.daysRemaining <= 10).length === 0 ? (
              <div className="rounded-lg border border-slate-200 bg-white p-10 text-center">
                <ShieldCheck className="mx-auto h-8 w-8 text-emerald-600" />
                <p className="mt-3 text-sm font-semibold text-slate-900">
                  Todo al día en tu cartera
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  No hay firmas vencidas ni comprobantes pendientes en tus empresas administradas.
                </p>
              </div>
            ) : alerts.length > 0 ? (
              <div className="divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white">
                {alerts.map((a) => (
                  <div
                    key={a.id}
                    className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex items-start gap-3">
                      <AlertTriangle
                        className={`mt-0.5 h-4 w-4 shrink-0 ${
                          a.severidad === 'ALTA'
                            ? 'text-brand-red-600'
                            : a.severidad === 'MEDIA'
                            ? 'text-amber-600'
                            : 'text-slate-400'
                        }`}
                      />
                      <div>
                        <div className="text-xs font-semibold text-slate-900">
                          {a.titulo} · <span className="text-fiscal-700">{a.nombreComercial}</span>
                        </div>
                        <div className="mt-0.5 text-xs text-slate-600">{a.detalle}</div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-400">
                          RUC {a.ruc}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        const target = portfolio?.companies.find(
                          (c) => c.rucAccountId === a.rucAccountId
                        );
                        if (target) void handleOpenCompany(target);
                      }}
                      className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50"
                    >
                      Abrir empresa
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
          </section>
        ) : (
          <section className="mt-5">
            {team.length === 0 ? (
              <div className="rounded-lg border border-slate-200 bg-white p-10 text-center">
                <Users className="mx-auto h-8 w-8 text-slate-300" />
                <p className="mt-3 text-sm font-medium text-slate-800">
                  Sin colaboradores asignados aún
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Abre cualquier empresa donde seas Propietario o Administrador → Configuración → Usuarios y roles para invitar contadores.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white">
                {team.map((member) => (
                  <div key={member.userId} className="p-4 sm:p-5">
                    <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <div className="text-sm font-semibold text-slate-900">
                          {member.displayName}
                        </div>
                        <div className="text-xs text-slate-500">{member.email}</div>
                      </div>
                      <div className="text-xs font-medium text-fiscal-700">
                        {member.totalEmpresas} empresa(s) activa(s)
                      </div>
                    </div>

                    <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {member.asignaciones.map((asig) => (
                        <div
                          key={`${member.userId}-${asig.rucAccountId}`}
                          className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-[11px]"
                        >
                          <div className="truncate font-semibold text-slate-800">
                            {asig.nombreComercial}
                          </div>
                          <div className="mt-0.5 text-slate-500">
                            <span className="font-mono">{asig.ruc}</span> ·{' '}
                            {ROLE_LABELS[asig.role] || asig.role}
                            {asig.estado !== 'ACTIVO' ? ' · Suspendido' : ''}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </main>

      {/* Modal: Nueva Empresa */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Nueva empresa en tu cartera</h2>
                <p className="text-[11px] text-slate-500">
                  Se crea el acceso propio del contribuyente (Registro único por RUC o correo) y tu cuenta queda con rol Contador.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="Cerrar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="space-y-4 p-5 text-xs">
              {(() => {
                const ps = portfolio?.planSummary;
                const linkedCount = ps?.linkedCompaniesCount ?? (portfolio?.companies || []).filter((c) => !c.isDemo).length;
                const maxIncluded = ps?.maxCompaniesIncluded ?? 5;
                const atLimit = linkedCount >= maxIncluded;
                const suspended = ps?.estadoPago === 'SUSPENDIDO' || Boolean(ps?.pruebaExpirada);
                return (
                  <div
                    className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-[11px] ${
                      suspended || atLimit
                        ? 'border-red-200 bg-red-50 text-red-800'
                        : 'border-fiscal-200 bg-fiscal-50 text-fiscal-800'
                    }`}
                  >
                    <span className="font-semibold">
                      Cupo del Plan Contador: {linkedCount} / {maxIncluded} RUCs vinculados
                      {suspended ? ' · Plan suspendido/expirado' : atLimit ? ' · Límite alcanzado' : ''}
                    </span>
                    {(suspended || atLimit) && (
                      <button
                        type="button"
                        onClick={() => {
                          setCreateOpen(false);
                          setSupportOpen(true);
                        }}
                        className="font-bold underline"
                      >
                        Subir comprobante
                      </button>
                    )}
                  </div>
                );
              })()}
              <div>
                <label className="mb-1 block font-medium text-slate-700">RUC (13 dígitos)</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    maxLength={13}
                    value={newRuc}
                    onChange={(e) => setNewRuc(e.target.value.replace(/\D/g, '').slice(0, 13))}
                    placeholder="1790012345001"
                    className="flex-1 rounded-md border border-slate-300 px-3 py-2 font-mono tabular-nums focus:border-fiscal-700 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void handleLookupNewRuc()}
                    disabled={newLookingUp || newRuc.length !== 13}
                    className="rounded-md border border-slate-300 bg-slate-50 px-3 py-2 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                  >
                    {newLookingUp ? 'Consultando...' : 'Consultar SRI'}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Razón social</label>
                  <input
                    type="text"
                    required
                    value={newRazon}
                    onChange={(e) => setNewRazon(e.target.value)}
                    placeholder="EMPRESA EJEMPLO S.A."
                    className="w-full rounded-md border border-slate-300 px-3 py-2 focus:border-fiscal-700 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">
                    Nombre comercial (opcional)
                  </label>
                  <input
                    type="text"
                    value={newNombre}
                    onChange={(e) => setNewNombre(e.target.value)}
                    placeholder="Nombre comercial"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 focus:border-fiscal-700 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-slate-700">
                    Correo tributario {!newIsOwnCompany ? '*' : ''}
                  </label>
                  <input
                    type="email"
                    required={!newIsOwnCompany}
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="facturacion@empresa.ec"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 focus:border-fiscal-700 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Dirección matriz</label>
                  <input
                    type="text"
                    value={newDireccion}
                    onChange={(e) => setNewDireccion(e.target.value)}
                    placeholder="Quito / Guayaquil / Cuenca..."
                    className="w-full rounded-md border border-slate-300 px-3 py-2 focus:border-fiscal-700 focus:outline-none"
                  />
                </div>
              </div>

              {/* Taxpayer credentials */}
              <div className="rounded-md border border-fiscal-200 bg-fiscal-50/50 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-slate-800">
                    Acceso del contribuyente (Registro único)
                  </div>
                  <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-600">
                    <input
                      type="checkbox"
                      checked={newIsOwnCompany}
                      onChange={(e) => setNewIsOwnCompany(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-fiscal-700"
                    />
                    Soy el propietario de este RUC
                  </label>
                </div>

                {newIsOwnCompany ? (
                  <p className="text-[11px] text-slate-600">
                    Esta empresa quedará asociada directamente a tu cuenta con rol{' '}
                    <strong>Propietario</strong>.
                  </p>
                ) : (
                  <>
                    <p className="text-[11px] text-slate-600">
                      El contribuyente será el <strong>Propietario</strong> y podrá ingresar desde{' '}
                      <strong>Registro único</strong> con su RUC o correo. Tu cuenta de contador quedará con rol <strong>Contador</strong>.
                    </p>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div className="relative">
                        <input
                          type={newShowOwnerPwd ? 'text' : 'password'}
                          required
                          minLength={6}
                          value={newOwnerPassword}
                          onChange={(e) => setNewOwnerPassword(e.target.value)}
                          placeholder="Contraseña (mín. 6 caract.)"
                          className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 pr-8 focus:border-fiscal-700 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setNewShowOwnerPwd((v) => !v)}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                          aria-label="Mostrar contraseña"
                        >
                          {newShowOwnerPwd ? (
                            <EyeOff className="h-3.5 w-3.5" />
                          ) : (
                            <Eye className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                      <input
                        type={newShowOwnerPwd ? 'text' : 'password'}
                        required
                        minLength={6}
                        value={newOwnerPasswordConfirm}
                        onChange={(e) => setNewOwnerPasswordConfirm(e.target.value)}
                        placeholder="Confirmar contraseña"
                        className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 focus:border-fiscal-700 focus:outline-none"
                      />
                    </div>
                  </>
                )}
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Establec.</label>
                  <input
                    type="text"
                    maxLength={3}
                    value={newEstab}
                    onChange={(e) => setNewEstab(e.target.value.replace(/\D/g, '').slice(0, 3))}
                    className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono focus:border-fiscal-700 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Pto. emisión</label>
                  <input
                    type="text"
                    maxLength={3}
                    value={newPto}
                    onChange={(e) => setNewPto(e.target.value.replace(/\D/g, '').slice(0, 3))}
                    className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono focus:border-fiscal-700 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Ambiente SRI</label>
                  <select
                    value={newAmbiente}
                    onChange={(e) => setNewAmbiente(e.target.value === '2' ? '2' : '1')}
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 focus:border-fiscal-700 focus:outline-none"
                  >
                    <option value="1">Pruebas (1)</option>
                    <option value="2">Producción (2)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 rounded-md border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Actividad del RUC</label>
                  <select
                    value={newActividad}
                    onChange={(e) => {
                      const val = e.target.value as TipoActividadRuc;
                      setNewActividad(val);
                      setNewLlevaInv(val !== 'SERVICIOS');
                    }}
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 focus:border-fiscal-700 focus:outline-none"
                  >
                    <option value="SERVICIOS">Servicios</option>
                    <option value="BIENES">Venta de bienes</option>
                    <option value="MIXTO">Bienes y servicios (Mixto)</option>
                  </select>
                </div>
                <div className="sm:col-span-2 space-y-2">
                  <div className="flex flex-wrap items-baseline justify-between gap-1">
                    <label className="block font-semibold text-slate-800">
                      Tipo de plan / módulos habilitados para esta empresa
                    </label>
                    <span className="text-[10px] font-medium text-indigo-700">
                      Incluido en tu Plan Contador (sin cobro individual)
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {(
                      [
                        {
                          id: 'FACTURACION' as const,
                          title: 'Facturación',
                          desc: 'Facturas, NC, guías y reportes diarios.',
                        },
                        {
                          id: 'NEGOCIO' as const,
                          title: 'Tributario / Negocio',
                          desc: 'Incluye inventarios, compras, retenciones, IVA y ATS.',
                        },
                        {
                          id: 'CORPORATIVO' as const,
                          title: 'Corporativo NIIF',
                          desc: 'Todo lo anterior + Contabilidad Completa NIIF.',
                        },
                      ] as const
                    ).map((opt) => {
                      const active = newPlanId === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setNewPlanId(opt.id);
                            setNewLlevaInv(opt.id !== 'FACTURACION');
                            setNewContabilidadCompleta(opt.id === 'CORPORATIVO');
                          }}
                          className={`rounded-md border p-2.5 text-left transition-colors ${
                            active
                              ? 'border-fiscal-600 bg-fiscal-50 ring-1 ring-fiscal-600'
                              : 'border-slate-200 bg-white hover:border-slate-300'
                          }`}
                        >
                          <div className="text-xs font-bold text-slate-900">{opt.title}</div>
                          <div className="mt-0.5 text-[10px] leading-snug text-slate-500">
                            {opt.desc}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[10px] text-slate-500">
                    Para el contribuyente aparecerá como <strong>Plan Contador</strong> (sin precio individual ni avisos de pago).
                  </p>
                </div>
              </div>

              <div className="rounded-md border border-slate-200 p-3">
                <div className="flex items-center gap-2 font-medium text-slate-700">
                  <KeyRound className="h-3.5 w-3.5 text-fiscal-700" />
                  Firma electrónica .p12 (opcional)
                </div>
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div>
                    <input
                      ref={p12InputRef}
                      type="file"
                      accept=".p12,.pfx"
                      onChange={(e: ChangeEvent<HTMLInputElement>) =>
                        setNewP12File(e.target.files?.[0] || null)
                      }
                      className="w-full text-[11px] text-slate-600 file:mr-2 file:rounded file:border-0 file:bg-slate-100 file:px-2.5 file:py-1.5 file:text-[11px] file:font-medium file:text-slate-700"
                    />
                  </div>
                  <input
                    type="password"
                    value={newP12Pass}
                    onChange={(e) => setNewP12Pass(e.target.value)}
                    placeholder="Contraseña del .p12"
                    className="w-full rounded-md border border-slate-300 px-3 py-1.5 focus:border-fiscal-700 focus:outline-none"
                  />
                </div>
              </div>

              {newError && (
                <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-700">
                  {newError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="rounded-md border border-slate-300 bg-white px-4 py-2 font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={newSaving}
                  className="rounded-md bg-fiscal-700 px-4 py-2 font-semibold text-white hover:bg-fiscal-800 disabled:opacity-60"
                >
                  {newSaving ? 'Guardando...' : 'Agregar empresa'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Vincular Empresa Existente */}
      {linkOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Vincular empresa existente</h2>
                <p className="text-[11px] text-slate-500">
                  Autoriza tu cuenta de contador ingresando el RUC y la contraseña actual del propietario.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLinkOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="Cerrar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleLinkSubmit} className="space-y-4 p-5 text-xs">
              {(() => {
                const ps = portfolio?.planSummary;
                const linkedCount = ps?.linkedCompaniesCount ?? (portfolio?.companies || []).filter((c) => !c.isDemo).length;
                const maxIncluded = ps?.maxCompaniesIncluded ?? 5;
                const atLimit = linkedCount >= maxIncluded;
                const suspended = ps?.estadoPago === 'SUSPENDIDO' || Boolean(ps?.pruebaExpirada);
                return (
                  <div
                    className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-[11px] ${
                      suspended || atLimit
                        ? 'border-red-200 bg-red-50 text-red-800'
                        : 'border-fiscal-200 bg-fiscal-50 text-fiscal-800'
                    }`}
                  >
                    <span className="font-semibold">
                      Cupo del Plan Contador: {linkedCount} / {maxIncluded} RUCs vinculados
                      {suspended ? ' · Plan suspendido/expirado' : atLimit ? ' · Límite alcanzado' : ''}
                    </span>
                    {(suspended || atLimit) && (
                      <button
                        type="button"
                        onClick={() => {
                          setLinkOpen(false);
                          setSupportOpen(true);
                        }}
                        className="font-bold underline"
                      >
                        Subir comprobante
                      </button>
                    )}
                  </div>
                );
              })()}
              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  RUC de la empresa (13 dígitos)
                </label>
                <input
                  type="text"
                  required
                  maxLength={13}
                  value={linkRuc}
                  onChange={(e) => setLinkRuc(e.target.value.replace(/\D/g, '').slice(0, 13))}
                  placeholder="1790012345001"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono tabular-nums focus:border-fiscal-700 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  Contraseña del propietario
                </label>
                <div className="relative">
                  <input
                    type={showLinkPassword ? 'text' : 'password'}
                    required
                    value={linkPassword}
                    onChange={(e) => setLinkPassword(e.target.value)}
                    placeholder="Se verifica una sola vez para otorgarte acceso"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 pr-10 focus:border-fiscal-700 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowLinkPassword((v) => !v)}
                    className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-400 hover:text-slate-600"
                    aria-label={showLinkPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
                  >
                    {showLinkPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {linkError && (
                <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-700">
                  {linkError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={() => setLinkOpen(false)}
                  className="rounded-md border border-slate-300 bg-white px-4 py-2 font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={linkSaving}
                  className="rounded-md bg-fiscal-700 px-4 py-2 font-semibold text-white hover:bg-fiscal-800 disabled:opacity-60"
                >
                  {linkSaving ? 'Verificando...' : 'Vincular como contador'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Confirmar desvinculación */}
      {unlinkTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-sm rounded-lg border border-slate-200 bg-white p-5 shadow-xl">
            <h3 className="text-sm font-bold text-slate-900">Desvincular empresa</h3>
            <p className="mt-2 text-xs text-slate-600">
              ¿Deseas quitar <span className="font-semibold">{unlinkTarget.nombreComercial}</span> (
              {unlinkTarget.ruc}) de tu cartera? Los datos de la empresa no se eliminarán.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setUnlinkTarget(null)}
                className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmUnlink()}
                disabled={unlinkSaving}
                className="rounded-md bg-brand-red-600 px-3 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
              >
                {unlinkSaving ? 'Quitando...' : 'Desvincular'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Modal: Cambiar correo de acceso */}
      {emailModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-sm overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <h3 className="text-sm font-bold text-slate-900">Cambiar correo de acceso</h3>
              <button
                type="button"
                onClick={() => setEmailModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="Cerrar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleChangeEmail} className="space-y-3.5 p-5 text-xs">
              <p className="text-slate-600">
                Usa este correo para ingresar al portal multiempresa en tus próximos inicios de sesión.
              </p>
              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  Nuevo correo electrónico
                </label>
                <input
                  type="email"
                  required
                  value={chgNewEmail}
                  onChange={(e) => setChgNewEmail(e.target.value)}
                  placeholder="tucorreo@dominio.com"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-fiscal-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  Contraseña actual (para confirmar)
                </label>
                <input
                  type="password"
                  required
                  value={chgCurrentPwd}
                  onChange={(e) => setChgCurrentPwd(e.target.value)}
                  placeholder="Ingresa tu contraseña"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-fiscal-700 focus:outline-none"
                />
              </div>
              {chgError && (
                <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-700">
                  {chgError}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEmailModalOpen(false)}
                  className="rounded-md border border-slate-300 bg-white px-3 py-2 font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={chgSaving}
                  className="rounded-md bg-fiscal-700 px-4 py-2 font-semibold text-white hover:bg-fiscal-800 disabled:opacity-60"
                >
                  {chgSaving ? 'Guardando...' : 'Actualizar correo'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Asignar / actualizar credenciales del contribuyente */}
      {credTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Credenciales del contribuyente
                </h2>
                <p className="text-[11px] text-slate-500">
                  {credTarget.nombreComercial} · RUC {credTarget.ruc}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCredTarget(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="Cerrar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setCredError('');
                if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(credEmail.trim())) {
                  setCredError('Ingresa un correo electrónico válido.');
                  return;
                }
                if (credPassword.length < 6) {
                  setCredError('La contraseña debe tener al menos 6 caracteres.');
                  return;
                }
                if (credPassword !== credConfirm) {
                  setCredError('Las contraseñas no coinciden.');
                  return;
                }
                setCredSaving(true);
                try {
                  const res = await provisionCompanyOwnerCredentialsApi(
                    credTarget.rucAccountId,
                    { email: credEmail.trim(), password: credPassword }
                  );
                  setPortfolio(res.portfolio);
                  setNotice(
                    res.result.transferred
                      ? `Acceso del contribuyente creado para RUC ${res.result.ruc} (${res.result.email}). Tu rol en esta empresa cambió a Contador.`
                      : `Credenciales actualizadas para RUC ${res.result.ruc} (${res.result.email}).`
                  );
                  setCredTarget(null);
                } catch (err) {
                  setCredError(
                    err instanceof Error
                      ? err.message
                      : 'No se pudieron asignar las credenciales.'
                  );
                } finally {
                  setCredSaving(false);
                }
              }}
              className="space-y-3.5 p-5 text-xs"
            >
              <p className="text-slate-600">
                Crea o actualiza el correo y contraseña con los que el contribuyente podrá iniciar sesión desde <strong>Registro único</strong> (por RUC o correo).
                {credTarget.role === 'OWNER'
                  ? ' Tu cuenta de contador pasará automáticamente a rol Contador.'
                  : ''}
              </p>

              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  Correo del contribuyente
                </label>
                <input
                  type="email"
                  required
                  value={credEmail}
                  onChange={(e) => setCredEmail(e.target.value)}
                  placeholder="cliente@empresa.ec"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-fiscal-700 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  Contraseña (mínimo 6 caracteres)
                </label>
                <div className="relative">
                  <input
                    type={credShowPwd ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={credPassword}
                    onChange={(e) => setCredPassword(e.target.value)}
                    placeholder="Nueva contraseña"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 pr-9 text-sm focus:border-fiscal-700 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setCredShowPwd((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    aria-label="Mostrar contraseña"
                  >
                    {credShowPwd ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  Confirmar contraseña
                </label>
                <input
                  type={credShowPwd ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={credConfirm}
                  onChange={(e) => setCredConfirm(e.target.value)}
                  placeholder="Repite la contraseña"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-fiscal-700 focus:outline-none"
                />
              </div>

              {credError && (
                <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-700">
                  {credError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCredTarget(null)}
                  className="rounded-md border border-slate-300 bg-white px-3 py-2 font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={credSaving}
                  className="rounded-md bg-fiscal-700 px-4 py-2 font-semibold text-white hover:bg-fiscal-800 disabled:opacity-60"
                >
                  {credSaving ? 'Guardando...' : 'Guardar acceso'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {supportOpen && (
        <SupportTicketModal
          ruc={portfolio?.user.ruc || ''}
          razonSocial={portfolio?.user.displayName || portfolio?.user.email || 'Contador'}
          email={portfolio?.user.email || ''}
          readScope={userReadScope}
          defaultCategory="PAGO_PLAN"
          defaultTab={supportDefaultTab}
          defaultPlanId="CONTADOR"
          onTicketsChanged={() => void loadAll(true)}
          onReadStateChange={() => setReadMap(getReadTicketVersions(userReadScope))}
          onClose={() => {
            setSupportOpen(false);
            setReadMap(getReadTicketVersions(userReadScope));
            void loadAll(true);
          }}
        />
      )}
    </div>
  );
}
