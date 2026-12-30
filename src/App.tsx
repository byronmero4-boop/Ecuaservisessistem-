import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  BarChart3,
  BookOpen,
  Boxes,
  Building2,
  Calculator,
  ClipboardList,
  CloudDownload,
  FileCheck2,
  FileCode2,
  FileMinus2,
  FileText,
  LayoutDashboard,
  LifeBuoy,
  Lock,
  LogOut,
  Menu,
  PauseCircle,
  Plus,
  Scale,
  Settings,
  ShoppingBag,
  Truck,
  Upload,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  AppSection,
  Comprobante,
  DocumentoComercial,
  IssuerConfig,
  NumberFormatMode,
  TipoDocumentoSRI,
  UserAccount,
} from './types/sri';
import { useAppStore } from './hooks/useAppStore';
import { getNumberFormatMode, resolveIssuerDisplayName, setNumberFormatMode } from './utils/sri';
import {
  CloudWorkspacePayload,
  PortfolioOverview,
  deleteP12Vault,
  logoutSession,
  saveP12Vault,
  verifyP12Vault,
} from './utils/cloudApi';
import { getCertificateStatus } from './utils/p12Cert';
import { AuthGateView } from './components/AuthGateView';
import { SalesImportModal } from './components/SalesImportModal';
import { DashboardView } from './components/DashboardView';
import { DocumentsView } from './components/DocumentsView';
import { DocumentForm } from './components/DocumentForm';
import { SriCrossCheckView } from './components/SriCrossCheckView';
import { ComercialView } from './components/ComercialView';
import { IvaDeclarationView } from './components/IvaDeclarationView';
import { AtsView } from './components/AtsView';
import { DailyReportsView } from './components/DailyReportsView';
import { CatalogsView } from './components/CatalogsView';
import { SettingsView } from './components/SettingsView';
import { RidePreviewModal } from './components/RidePreviewModal';
import { RetencionesView } from './components/RetencionesView';
import { GuiasRemisionView } from './components/GuiasRemisionView';
import { SriTxtSyncModal } from './components/SriTxtSyncModal';
import { InventariosView } from './components/InventariosView';
import { ComprasView } from './components/ComprasView';
import { ContabilidadView } from './components/ContabilidadView';
import { CarteraView } from './components/CarteraView';
import { NominaView } from './components/NominaView';
import { PortalMultiempresaView } from './components/PortalMultiempresaView';
import { PlatformAdminView } from './components/PlatformAdminView';
import { SupportTicketModal } from './components/SupportTicketModal';
import { LockedModuleCard } from './components/LockedModuleCard';
import { isSectionAllowedByPlan, resolveEffectivePlan } from './types/plans';

const NAV_ITEMS: { id: AppSection; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'resumen', label: 'Resumen', icon: LayoutDashboard },
  { id: 'contabilidad', label: 'Contabilidad NIIF', icon: Scale },
  { id: 'cartera', label: 'Cartera CxC / CxP', icon: Wallet },
  { id: 'facturas', label: 'Facturas', icon: FileText },
  { id: 'notas-credito', label: 'Notas de crédito', icon: FileMinus2 },
  { id: 'retenciones', label: 'Retenciones (07)', icon: FileCheck2 },
  { id: 'guias-remision', label: 'Guías de remisión (06)', icon: Truck },
  { id: 'comercial', label: 'Cotizaciones / NE', icon: ClipboardList },
  { id: 'inventarios', label: 'Inventarios', icon: Boxes },
  { id: 'compras', label: 'Compras', icon: ShoppingBag },
  { id: 'cruce-sri', label: 'Cruce SRI', icon: ArrowRightLeft },
  { id: 'declaracion-iva', label: 'Declaración IVA', icon: Calculator },
  { id: 'ats', label: 'ATS (XML)', icon: FileCode2 },
  { id: 'reportes', label: 'Reportes diarios', icon: BarChart3 },
  { id: 'catalogos', label: 'Catálogos', icon: BookOpen },
  { id: 'configuracion', label: 'Configuración', icon: Settings },
];

const SECTION_TITLES: Record<AppSection, string> = {
  resumen: 'Resumen ejecutivo',
  facturas: 'Facturas',
  'notas-credito': 'Notas de crédito',
  retenciones: 'Comprobantes de retención (07)',
  'guias-remision': 'Guías de remisión (06)',
  comercial: 'Cotizaciones y notas de entrega',
  inventarios: 'Inventarios y Kardex',
  compras: 'Compras (Preimpresas y Digitales)',
  'cruce-sri': 'Cruce SRI',
  'declaracion-iva': 'Declaración de IVA (F104)',
  ats: 'Anexo Transaccional Simplificado',
  contabilidad: 'Contabilidad Completa (NIIF)',
  cartera: 'Cartera (CxC y CxP)',
  nomina: 'Empresas · Nómina y Talento Humano (IESS)',
  'portal-multiempresa': 'Empresas · Portal de Cuentas',
  reportes: 'Reportes diarios',
  catalogos: 'Catálogos',
  configuracion: 'Configuración',
};

export default function App() {
  const [activeUser, setActiveUser] = useState<UserAccount | null>(null);
  const [cloudSeed, setCloudSeed] = useState<CloudWorkspacePayload | null>(null);
  const [isMultiMode, setIsMultiMode] = useState(false);
  const [portalMode, setPortalMode] = useState(false);
  const [platformAdminMode, setPlatformAdminMode] = useState(false);
  const [supportModalOpen, setSupportModalOpen] = useState(false);
  const [supportDefaultCategory, setSupportDefaultCategory] = useState<
    'ACCESO' | 'FACTURACION_SRI' | 'PAGO_PLAN' | 'FALLO_SISTEMA' | 'CONSULTA'
  >('FALLO_SISTEMA');
  const [supportDefaultSubject, setSupportDefaultSubject] = useState('');
  const [initialPortfolio, setInitialPortfolio] = useState<PortfolioOverview | null>(null);
  const store = useAppStore(activeUser, cloudSeed, Boolean(cloudSeed));

  const [section, setSection] = useState<AppSection>('resumen');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [salesImportOpen, setSalesImportOpen] = useState(false);
  const [sriSyncOpen, setSriSyncOpen] = useState(false);
  const [numberFormat, setNumberFormat] = useState<NumberFormatMode>(() => getNumberFormatMode());

  // Active editor state
  const [editorMode, setEditorMode] = useState<TipoDocumentoSRI | null>(null);
  const [sourceFacturaForNc, setSourceFacturaForNc] = useState<Comprobante | null>(null);
  const [sourceComercialForFactura, setSourceComercialForFactura] =
    useState<DocumentoComercial | null>(null);
  const [duplicateSource, setDuplicateSource] = useState<Comprobante | null>(null);

  // Active RIDE / XML preview
  const [previewDoc, setPreviewDoc] = useState<Comprobante | null>(null);

  const facturasOnly = useMemo(
    () => store.comprobantes.filter((c) => c.tipoDocumento === '01'),
    [store.comprobantes]
  );

  const effectivePlan = useMemo(() => resolveEffectivePlan(store.issuer), [store.issuer]);

  const visibleNavItems = useMemo(
    () => NAV_ITEMS.filter((item) => isSectionAllowedByPlan(item.id, store.issuer)),
    [store.issuer]
  );

  const inventoryEnabled = effectivePlan.modules.inventarios;
  const fullAccountingEnabled = effectivePlan.modules.contabilidad;
  const nominaEnabled = effectivePlan.modules.nomina;
  const portalEnabled = isMultiMode || effectivePlan.modules.portalMultiempresa;

  const applyAuthenticatedWorkspace = (cloudData: CloudWorkspacePayload) => {
    if (
      cloudData.issuer?.formatoNumerico === 'comma' ||
      cloudData.issuer?.formatoNumerico === 'dot'
    ) {
      setNumberFormatMode(cloudData.issuer.formatoNumerico);
      setNumberFormat(cloudData.issuer.formatoNumerico);
    }
    const nextUser: UserAccount = {
      ruc: cloudData.summary.ruc,
      razonSocial: cloudData.summary.razonSocial,
      nombreComercial: cloudData.summary.nombreComercial,
      email: cloudData.summary.email,
      passwordHash: '',
      passwordSalt: '',
      isDemo: cloudData.summary.isDemo,
      certificate: cloudData.summary.certificate ?? undefined,
      createdAt: cloudData.summary.createdAt,
    };
    setCloudSeed(cloudData);
    setActiveUser(nextUser);
    setSection('resumen');
    setEditorMode(null);
    setSourceComercialForFactura(null);
    setPreviewDoc(null);
    setSalesImportOpen(false);
    setSriSyncOpen(false);
    setMobileMenuOpen(false);
  };

  if (portalMode) {
    return (
      <PortalMultiempresaView
        initialPortfolio={initialPortfolio}
        activeRuc={activeUser?.ruc ?? null}
        onEnterCompany={(workspace) => {
          setPortalMode(false);
          applyAuthenticatedWorkspace(workspace);
        }}
        onBackToActive={activeUser ? () => setPortalMode(false) : undefined}
        onLogout={() => {
          void logoutSession();
          setIsMultiMode(false);
          setPortalMode(false);
          setInitialPortfolio(null);
          setCloudSeed(null);
          setActiveUser(null);
        }}
      />
    );
  }

  if (platformAdminMode) {
    return <PlatformAdminView onBack={() => setPlatformAdminMode(false)} />;
  }

  if (!activeUser) {
    return (
      <AuthGateView
        onAuthenticated={(_user, cloudData) => {
          setIsMultiMode(false);
          setPortalMode(false);
          setInitialPortfolio(null);
          applyAuthenticatedWorkspace(cloudData);
        }}
        onPortfolioAuthenticated={(_user, cloudData, portfolio) => {
          setIsMultiMode(true);
          setInitialPortfolio(portfolio);
          setPortalMode(true);
          if (cloudData) {
            applyAuthenticatedWorkspace(cloudData);
          } else {
            setCloudSeed(null);
            setActiveUser(null);
          }
        }}
        onOpenPlatformAdmin={() => setPlatformAdminMode(true)}
      />
    );
  }

  // Payment suspension / expired trial full-screen gate (never blocks demo workspace)
  if (!activeUser.isDemo && effectivePlan.estadoPago === 'SUSPENDIDO') {
    const isTrialExpired = Boolean(effectivePlan.pruebaExpirada);
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 p-4 text-slate-900">
        <div className="w-full max-w-md rounded-xl border border-red-200 bg-white p-6 text-center shadow-sm sm:p-8">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-600">
            <PauseCircle className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-lg font-bold text-slate-900">
            {isTrialExpired ? 'Periodo de prueba finalizado' : 'Cuenta suspendida por pago'}
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-slate-600">
            El acceso operativo para{' '}
            <span className="font-semibold text-slate-900">
              {resolveIssuerDisplayName(store.issuer.nombreComercial, store.issuer.razonSocial)}
            </span>{' '}
            (RUC {store.issuer.ruc}) está temporalmente pausado.
          </p>
          {effectivePlan.motivoSuspension && (
            <div className="mt-3 rounded-md border border-red-100 bg-red-50 px-3 py-2 text-xs text-red-800">
              {effectivePlan.motivoSuspension}
            </div>
          )}
          <div className="mt-5 space-y-2">
            {effectivePlan.managedByAccountant ? (
              <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-700">
                Esta empresa está cubierta por el <strong>Plan Contador</strong>
                {effectivePlan.managedByAccountantEmail
                  ? ` (${effectivePlan.managedByAccountantEmail})`
                  : ''}
                . Comunícate con tu contador para reactivar el servicio.
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setSupportDefaultCategory('PAGO_PLAN');
                  setSupportModalOpen(true);
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-md bg-fiscal-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-fiscal-800"
              >
                <LifeBuoy className="h-4 w-4" />
                Subir comprobante y habilitar
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                logoutSession();
                setActiveUser(null);
                setCloudSeed(null);
              }}
              className="flex w-full items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <LogOut className="h-3.5 w-3.5" />
              Cambiar RUC / Salir
            </button>
          </div>
        </div>
        {supportModalOpen && (
          <SupportTicketModal
            ruc={store.issuer.ruc}
            razonSocial={resolveIssuerDisplayName(store.issuer.nombreComercial, store.issuer.razonSocial)}
            email={store.issuer.email || activeUser.email}
            defaultCategory="PAGO_PLAN"
            defaultTab="activate"
            defaultPlanId={effectivePlan.planId}
            defaultSubject="Reactivación de cuenta / Comprobante de pago"
            onClose={() => setSupportModalOpen(false)}
          />
        )}
      </div>
    );
  }

  const certStatus = getCertificateStatus(activeUser.certificate);
  const showCertAlert = certStatus.state === 'expired' || certStatus.state === 'expiring';

  const openSection = (next: AppSection) => {
    if (next === 'portal-multiempresa' && portalEnabled) {
      setMobileMenuOpen(false);
      setPortalMode(true);
      return;
    }
    if (
      next !== 'nomina' &&
      next !== 'portal-multiempresa' &&
      !isSectionAllowedByPlan(next, store.issuer)
    ) {
      return;
    }
    setSection(next);
    setEditorMode(null);
    setSourceFacturaForNc(null);
    setSourceComercialForFactura(null);
    setDuplicateSource(null);
    setMobileMenuOpen(false);
  };

  const openNewFactura = () => {
    setSection('facturas');
    setSourceFacturaForNc(null);
    setSourceComercialForFactura(null);
    setDuplicateSource(null);
    setEditorMode('01');
    setMobileMenuOpen(false);
  };

  const openFacturaFromComercial = (doc: DocumentoComercial) => {
    setSection('facturas');
    setSourceFacturaForNc(null);
    setDuplicateSource(null);
    setSourceComercialForFactura(doc);
    setEditorMode('01');
    setMobileMenuOpen(false);
  };

  const openNewNotaCredito = (factura?: Comprobante) => {
    setPreviewDoc(null);
    setSection('notas-credito');
    setDuplicateSource(null);
    setSourceComercialForFactura(null);
    setSourceFacturaForNc(factura || null);
    setEditorMode('04');
    setMobileMenuOpen(false);
  };

  const handleDuplicate = (doc: Comprobante) => {
    setSection(doc.tipoDocumento === '01' ? 'facturas' : 'notas-credito');
    setSourceFacturaForNc(null);
    setSourceComercialForFactura(null);
    setDuplicateSource(doc);
    setEditorMode(doc.tipoDocumento);
  };

  const handleSaveDocument = (doc: Comprobante, openPreview: boolean) => {
    store.addComprobante(doc, true);
    if (sourceComercialForFactura && doc.tipoDocumento === '01') {
      store.markComercialAsInvoiced(sourceComercialForFactura.id, {
        id: doc.id,
        numeroCompleto: doc.numeroCompleto,
      });
    }
    setEditorMode(null);
    setSourceFacturaForNc(null);
    setSourceComercialForFactura(null);
    setDuplicateSource(null);
    setSection(doc.tipoDocumento === '01' ? 'facturas' : 'notas-credito');
    if (openPreview) {
      setPreviewDoc(doc);
    }
  };

  const handleChangeNumberFormat = (mode: NumberFormatMode) => {
    setNumberFormatMode(mode);
    setNumberFormat(mode);
    store.setIssuer({ ...store.issuer, formatoNumerico: mode });
  };

  const handleSaveIssuer = (next: IssuerConfig) => {
    if (next.formatoNumerico === 'comma' || next.formatoNumerico === 'dot') {
      setNumberFormatMode(next.formatoNumerico);
      setNumberFormat(next.formatoNumerico);
    }
    store.setIssuer(next);
    setActiveUser((prev) =>
      prev
        ? {
            ...prev,
            razonSocial: next.razonSocial,
            nombreComercial: next.nombreComercial,
            email: next.email,
          }
        : prev
    );
  };

  const handleSaveP12Vault = async (file: File, password: string) => {
    const summary = await saveP12Vault(activeUser.ruc, file, password);
    setActiveUser((prev) =>
      prev ? { ...prev, certificate: summary.certificate ?? undefined } : prev
    );
  };

  const handleVerifyP12Vault = async () => {
    return verifyP12Vault(activeUser.ruc);
  };

  const handleDeleteP12Vault = async () => {
    await deleteP12Vault(activeUser.ruc);
    setActiveUser((prev) => (prev ? { ...prev, certificate: undefined } : prev));
  };

  const handleLogout = () => {
    logoutSession();
    setActiveUser(null);
    setCloudSeed(null);
    setEditorMode(null);
    setPreviewDoc(null);
    setSalesImportOpen(false);
  };

  const breadcrumbLabel = editorMode
    ? editorMode === '01'
      ? 'Nueva factura'
      : 'Nueva nota de crédito'
    : SECTION_TITLES[section];

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/50 lg:hidden no-print"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-60 flex-col border-r border-slate-200 bg-white transition-transform duration-200 lg:static lg:translate-x-0 no-print ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-[3px] w-full shrink-0">
          <div className="flex-1 bg-fiscal-700" />
          <div className="w-16 bg-brand-red-600" />
        </div>
        <div className="flex h-16 items-center justify-between border-b border-slate-200 px-4">
          <button
            type="button"
            onClick={() => openSection('resumen')}
            className="flex min-w-0 items-center gap-2.5 text-left"
          >
            <img
              src="/assets/aistudio/1798147206823_65eb8991.jpg"
              alt="Ecuaservises Sistem"
              referrerPolicy="no-referrer"
              className="h-12 w-12 shrink-0 rounded-md object-contain bg-white"
            />
            <div className="min-w-0 leading-tight">
              <div className="truncate text-sm font-bold tracking-tight text-slate-900">
                Ecuaservises Sistem
              </div>
              <div className="truncate text-[10px] font-medium text-brand-red-600">
                Contabilidad y SRI
              </div>
            </div>
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="rounded p-1 text-slate-500 hover:bg-slate-100 lg:hidden"
            aria-label="Cerrar menú"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 py-4" aria-label="Navegación principal">
          {/* Sección Empresas: agrupa Portal de Cuentas + Nómina IESS con estado de plan */}
          <div className="mb-3 rounded-lg border border-slate-200/80 bg-slate-50/70 p-1.5">
            <div className="flex items-center gap-1.5 px-2 pb-1 pt-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
              <Building2 className="h-3 w-3 text-fiscal-700" />
              Empresas
            </div>
            <button
              type="button"
              onClick={() => openSection('portal-multiempresa')}
              className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium whitespace-nowrap transition-colors ${
                section === 'portal-multiempresa'
                  ? 'bg-fiscal-50 text-fiscal-700 font-semibold'
                  : 'text-slate-700 hover:bg-white hover:text-slate-900'
              }`}
            >
              <span className="flex items-center gap-2 truncate">
                <Building2 className="h-3.5 w-3.5 shrink-0" />
                Portal de Cuentas
              </span>
              {!portalEnabled && <Lock className="h-3 w-3 shrink-0 text-amber-600" aria-label="Requiere upgrade" />}
            </button>
            <button
              type="button"
              onClick={() => openSection('nomina')}
              className={`mt-0.5 flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium whitespace-nowrap transition-colors ${
                section === 'nomina'
                  ? 'bg-fiscal-50 text-fiscal-700 font-semibold'
                  : 'text-slate-700 hover:bg-white hover:text-slate-900'
              }`}
            >
              <span className="flex items-center gap-2 truncate">
                <Users className="h-3.5 w-3.5 shrink-0" />
                Nómina IESS
              </span>
              {!nominaEnabled && <Lock className="h-3 w-3 shrink-0 text-amber-600" aria-label="Requiere upgrade" />}
            </button>
          </div>

          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => openSection(item.id)}
                className={`flex w-full items-center gap-2.5 rounded-r-md px-3 py-2 text-left text-sm font-medium whitespace-nowrap transition-colors ${
                  active
                    ? 'border-l-[3px] border-brand-red-600 bg-fiscal-50 text-fiscal-700'
                    : 'border-l-[3px] border-transparent text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 px-4 py-3.5 text-xs">
          <div className="truncate font-semibold text-slate-800">
            {resolveIssuerDisplayName(store.issuer.nombreComercial, store.issuer.razonSocial)}
          </div>
          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500">
            RUC {store.issuer.ruc}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            Serie {store.issuer.establecimiento}-{store.issuer.puntoEmision} ·{' '}
            {store.issuer.ambiente === '2' ? 'Producción' : 'Pruebas'}
          </div>
          <div
            className={`mt-1 text-[11px] font-medium ${
              certStatus.state === 'expired'
                ? 'text-red-700'
                : certStatus.state === 'expiring'
                ? 'text-amber-700'
                : certStatus.state === 'valid'
                ? 'text-emerald-700'
                : 'text-slate-400'
            }`}
          >
            {certStatus.label}
          </div>
          <div className="mt-1 text-[11px] font-semibold text-fiscal-700">
            {effectivePlan.managedByAccountant ? 'Plan Contador' : effectivePlan.planName}
          </div>
          {effectivePlan.managedByAccountant && (
            <div className="text-[10px] text-slate-500 truncate">
              {effectivePlan.assignedTierName
                ? `Módulos: ${effectivePlan.assignedTierName}`
                : 'Administrado por tu contador'}
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              setSupportDefaultCategory('FALLO_SISTEMA');
              setSupportModalOpen(true);
            }}
            className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
          >
            <LifeBuoy className="h-3.5 w-3.5" />
            Soporte técnico
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
          >
            <LogOut className="h-3.5 w-3.5" />
            Cambiar RUC / Salir
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <div className="flex h-[3px] w-full shrink-0 no-print">
          <div className="flex-1 bg-fiscal-700" />
          <div className="w-28 bg-brand-red-600" />
        </div>
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:px-6 no-print">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-label="Abrir menú"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="hidden text-slate-500 xl:inline">
                Sistema Contable y Facturación Ecuaservises
              </span>
              <span className="hidden text-slate-500 sm:inline xl:hidden">Ecuaservises</span>
              <span className="hidden text-slate-300 sm:inline">/</span>
              <span className="truncate font-medium text-slate-900">{breadcrumbLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleChangeNumberFormat(numberFormat === 'dot' ? 'comma' : 'dot')}
              title="Cambiar separador de miles y decimales"
              className="hidden items-center rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-[11px] font-medium tabular-nums text-slate-700 hover:bg-slate-50 whitespace-nowrap md:inline-flex"
            >
              {numberFormat === 'dot' ? '1,234.56' : '1.234,56'}
            </button>
            {!editorMode && (
              <>
                <button
                  type="button"
                  onClick={() => setSriSyncOpen(true)}
                  title="Descargar XML automáticamente desde el .txt de SRI en Línea"
                  className="hidden items-center gap-1.5 rounded-md border border-fiscal-200 bg-fiscal-50 px-3 py-2 text-xs font-medium text-fiscal-700 hover:bg-fiscal-100 whitespace-nowrap lg:inline-flex"
                >
                  <CloudDownload className="h-3.5 w-3.5" />
                  Sync SRI (.txt)
                </button>
                <button
                  type="button"
                  onClick={() => setSalesImportOpen(true)}
                  className="hidden items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap sm:inline-flex"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Importar ventas
                </button>
                <button
                  type="button"
                  onClick={openNewFactura}
                  className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-fiscal-800 whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Nueva factura
                </button>
              </>
            )}
          </div>
        </header>

        {/* 7-Day Free Trial Notice Banner (hidden for companies managed under Plan Contador) */}
        {!activeUser.isDemo && !effectivePlan.managedByAccountant && effectivePlan.estadoPago === 'PRUEBA' && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-200 bg-blue-50 px-4 py-2 text-xs text-blue-900 sm:px-6 no-print">
            <div className="flex items-center gap-2 font-medium">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-blue-700" />
              Periodo de prueba: te quedan{' '}
              <strong>{Math.max(0, effectivePlan.diasRestantesPrueba ?? 7)} día(s)</strong> de tu{' '}
              {effectivePlan.planName}. Sube tu comprobante de pago para habilitar el sistema.
            </div>
            <button
              type="button"
              onClick={() => {
                setSupportDefaultCategory('PAGO_PLAN');
                setSupportModalOpen(true);
              }}
              className="font-semibold text-blue-800 underline hover:opacity-80"
            >
              Subir comprobante
            </button>
          </div>
        )}

        {/* Pending Payment Notice Banner (hidden for companies managed under Plan Contador) */}
        {!activeUser.isDemo && !effectivePlan.managedByAccountant && effectivePlan.estadoPago === 'PENDIENTE_PAGO' && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900 sm:px-6 no-print">
            <div className="flex items-center gap-2 font-medium">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              Tu {effectivePlan.planName} tiene un pago pendiente
              {effectivePlan.fechaVencimiento ? ` (vencimiento ${effectivePlan.fechaVencimiento})` : ''}.
              Regularízalo para evitar la suspensión del servicio.
            </div>
            <button
              type="button"
              onClick={() => {
                setSupportDefaultCategory('PAGO_PLAN');
                setSupportModalOpen(true);
              }}
              className="font-semibold underline hover:opacity-80"
            >
              Subir comprobante
            </button>
          </div>
        )}

        {/* Certificate Expiration Alert Bar */}
        {showCertAlert && (
          <div
            className={`flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-xs sm:px-6 no-print ${
              certStatus.state === 'expired'
                ? 'border-red-200 bg-red-50 text-red-900'
                : 'border-amber-200 bg-amber-50 text-amber-900'
            }`}
          >
            <div className="flex items-center gap-2 font-medium">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              {certStatus.state === 'expired'
                ? `Tu firma electrónica (.p12) venció hace ${Math.abs(certStatus.daysRemaining)} día(s). Actualízala en Configuración.`
                : `Tu firma electrónica (.p12) vence en ${certStatus.daysRemaining} día(s). Renuévala pronto para evitar interrupciones.`}
            </div>
            <button
              type="button"
              onClick={() => openSection('configuracion')}
              className="font-semibold underline hover:opacity-80"
            >
              Ir a Configuración
            </button>
          </div>
        )}

        {/* Sync error banner (only shown on actual failure) */}
        {store.syncError && (
          <div className="flex items-center justify-between gap-3 border-b border-red-200 bg-red-50 px-4 py-2 text-xs text-red-800 sm:px-6 no-print">
            <span>{store.syncError}</span>
            <button
              type="button"
              onClick={store.dismissSyncError}
              className="font-semibold underline hover:opacity-80"
            >
              Cerrar
            </button>
          </div>
        )}

        {/* Main Viewport */}
        <main className="mx-auto w-full max-w-[1280px] flex-1 p-4 sm:p-6 lg:p-8 no-print">
          {editorMode ? (
            <DocumentForm
              tipoDocumento={editorMode}
              issuer={store.issuer}
              clients={store.clients}
              products={store.products}
              facturas={facturasOnly}
              sourceFactura={sourceFacturaForNc}
              sourceComercial={sourceComercialForFactura}
              duplicateFrom={duplicateSource}
              onSaveClient={store.saveClient}
              onSaveDocument={handleSaveDocument}
              onCancel={() => {
                setEditorMode(null);
                setSourceFacturaForNc(null);
                setSourceComercialForFactura(null);
                setDuplicateSource(null);
              }}
            />
          ) : section === 'resumen' ||
            (section !== 'nomina' &&
              section !== 'portal-multiempresa' &&
              !isSectionAllowedByPlan(section, store.issuer)) ? (
            <DashboardView
              comprobantes={store.comprobantes}
              recibidos={store.recibidos}
              issuerRuc={store.issuer.ruc}
              onNewFactura={openNewFactura}
              onNewNotaCredito={() => openNewNotaCredito()}
              onOpenReportes={() => openSection('reportes')}
              onOpenCompras={() => openSection('compras')}
              onOpenCruceSri={() => openSection('cruce-sri')}
              onOpenSalesImport={() => setSalesImportOpen(true)}
              onImportRecibidos={store.importRecibidos}
              onUpdateRecibido={store.updateRecibido}
              onViewDocument={(doc) => setPreviewDoc(doc)}
            />
          ) : section === 'facturas' ? (
            <DocumentsView
              tipoDocumento="01"
              comprobantes={store.comprobantes}
              activeRuc={activeUser.ruc}
              onNew={openNewFactura}
              onView={(doc) => setPreviewDoc(doc)}
              onIssueCreditNote={(f) => openNewNotaCredito(f)}
              onDuplicate={handleDuplicate}
              onUpdateStatus={store.updateComprobanteStatus}
              onReplaceComprobante={store.replaceComprobanteLocal}
              onDelete={store.deleteComprobante}
              onImportSales={() => setSalesImportOpen(true)}
            />
          ) : section === 'notas-credito' ? (
            <DocumentsView
              tipoDocumento="04"
              comprobantes={store.comprobantes}
              activeRuc={activeUser.ruc}
              onNew={() => openNewNotaCredito()}
              onView={(doc) => setPreviewDoc(doc)}
              onDuplicate={handleDuplicate}
              onUpdateStatus={store.updateComprobanteStatus}
              onReplaceComprobante={store.replaceComprobanteLocal}
              onDelete={store.deleteComprobante}
              onImportSales={() => setSalesImportOpen(true)}
            />
          ) : section === 'retenciones' ? (
            <RetencionesView
              issuer={store.issuer}
              recibidos={store.recibidos}
              onOpenSettings={() => openSection('configuracion')}
            />
          ) : section === 'guias-remision' ? (
            <GuiasRemisionView
              issuer={store.issuer}
              clients={store.clients}
              products={store.products}
              facturas={facturasOnly}
            />
          ) : section === 'comercial' ? (
            <ComercialView
              issuer={store.issuer}
              clients={store.clients}
              products={store.products}
              facturas={facturasOnly}
              comercialDocs={store.comercialDocs}
              movimientos={store.movimientos}
              onSaveDoc={store.saveComercialDoc}
              onUpdateStatus={store.updateComercialStatus}
              onDeleteDoc={store.deleteComercialDoc}
              onLinkFactura={store.markComercialAsInvoiced}
              onConvertToFactura={openFacturaFromComercial}
              onAdjustStock={store.registerStockAdjustment}
              onViewFactura={(doc) => setPreviewDoc(doc)}
            />
          ) : section === 'inventarios' && inventoryEnabled ? (
            <InventariosView
              issuer={store.issuer}
              products={store.products}
              movimientos={store.movimientos}
              onSaveProduct={store.saveProduct}
              onDeleteProduct={store.deleteProduct}
              onAdjustStock={store.registerStockAdjustment}
            />
          ) : section === 'compras' ? (
            <ComprasView
              recibidos={store.recibidos}
              issuerRuc={store.issuer.ruc}
              onImportRecibidos={store.importRecibidos}
              onUpdateRecibido={store.updateRecibido}
              onBatchUpdateRecibidos={store.updateRecibidosBatch}
              onDeleteRecibido={store.deleteRecibido}
              onOpenCruceSri={() => setSection('cruce-sri')}
            />
          ) : section === 'cruce-sri' ? (
            <SriCrossCheckView
              comprobantesEmitidos={store.comprobantes}
              recibidos={store.recibidos}
              issuerRuc={store.issuer.ruc}
              onImportRecibidos={store.importRecibidos}
              onBatchUpdateRecibidos={store.updateRecibidosBatch}
              onDeleteRecibido={store.deleteRecibido}
              onClearRecibidos={store.clearRecibidos}
              onViewVenta={(doc) => setPreviewDoc(doc)}
              onOpenSriSync={() => setSriSyncOpen(true)}
            />
          ) : section === 'declaracion-iva' ? (
            <IvaDeclarationView
              issuer={store.issuer}
              comprobantes={store.comprobantes}
              recibidos={store.recibidos}
              ivaAdjustments={store.ivaAdjustments}
              onSaveIvaAdjustments={store.saveIvaAdjustments}
              onOpenSalesImport={() => setSalesImportOpen(true)}
            />
          ) : section === 'ats' ? (
            <AtsView
              issuer={store.issuer}
              comprobantes={store.comprobantes}
              recibidos={store.recibidos}
              onOpenSalesImport={() => setSalesImportOpen(true)}
            />
          ) : section === 'contabilidad' && fullAccountingEnabled ? (
            <ContabilidadView
              issuer={store.issuer}
              comprobantes={store.comprobantes}
              recibidos={store.recibidos}
              onSaveContabilidad={store.saveContabilidad}
            />
          ) : section === 'cartera' ? (
            <CarteraView
              razonSocial={resolveIssuerDisplayName(store.issuer.nombreComercial, store.issuer.razonSocial)}
            />
          ) : section === 'portal-multiempresa' ? (
            <LockedModuleCard
              title="Portal de Cuentas / Multiempresa"
              description="Administra múltiples RUCs desde un solo panel con semaforización de vencimientos SRI, roles de equipo y cambio rápido de empresa."
              currentPlanName={effectivePlan.planName}
              requiredPlansLabel="Plan Contador / Multiempresa"
              features={[
                'Hasta 5 RUCs base incluidos desde un solo acceso de contador',
                'Alertas consolidadas de vencimientos SRI, ATS, F103 y F104 por empresa',
                'Control de equipo multicontador y asignación de roles por RUC',
                'Módulos tributarios, contables y de nómina según el plan de cada empresa',
              ]}
              onRequestUpgrade={() => {
                setSupportDefaultCategory('PAGO_PLAN');
                setSupportDefaultSubject(`Solicitud upgrade a Plan Contador / Portal de Cuentas (${store.issuer.ruc})`);
                setSupportModalOpen(true);
              }}
            />
          ) : section === 'nomina' ? (
            nominaEnabled ? (
              <NominaView
                razonSocial={resolveIssuerDisplayName(store.issuer.nombreComercial, store.issuer.razonSocial)}
              />
            ) : (
              <LockedModuleCard
                title="Nómina y Talento Humano (IESS)"
                description="Genera roles de pago Ecuador, aportes IESS personal (9.45%) y patronal (12.15%), provisiones XIII/XIV/vacaciones/fondos de reserva y asiento contable automático."
                currentPlanName={effectivePlan.planName}
                requiredPlansLabel="Plan Corporativo NIIF o Plan Contador"
                features={[
                  'Ficha de colaboradores, contratos, cuentas bancarias y acumulación de beneficios',
                  'Cálculo automático con SBU y porcentajes IESS configurables por año desde BD',
                  'Contabilización automática en partida doble al emitir cada rol de pagos',
                  'Exportación de rol de pagos e historial protegido por período contable',
                ]}
                onRequestUpgrade={() => {
                  setSupportDefaultCategory('PAGO_PLAN');
                  setSupportDefaultSubject(`Solicitud upgrade para habilitar Nómina IESS (${store.issuer.ruc})`);
                  setSupportModalOpen(true);
                }}
              />
            )
          ) : section === 'reportes' ? (
            <DailyReportsView
              issuer={store.issuer}
              comprobantes={store.comprobantes}
              onViewDocument={(doc) => setPreviewDoc(doc)}
            />
          ) : section === 'catalogos' ? (
            <CatalogsView
              clients={store.clients}
              products={store.products}
              onSaveClient={store.saveClient}
              onDeleteClient={store.deleteClient}
              onRepairClientZeros={store.repairClientLeadingZeros}
              onSaveProduct={store.saveProduct}
              onDeleteProduct={store.deleteProduct}
            />
          ) : (
            <SettingsView
              issuer={store.issuer}
              certificate={activeUser.certificate}
              numberFormat={numberFormat}
              onChangeNumberFormat={handleChangeNumberFormat}
              onSaveIssuer={handleSaveIssuer}
              onSaveP12Vault={handleSaveP12Vault}
              onVerifyP12Vault={handleVerifyP12Vault}
              onDeleteP12Vault={handleDeleteP12Vault}
              onOpenSalesImport={() => setSalesImportOpen(true)}
              onExportBackup={store.exportBackupJson}
              onImportBackup={store.importBackupJson}
              onResetSampleData={store.resetToSampleData}
              onRequestPlanUpgrade={(subject) => {
                setSupportDefaultCategory('PAGO_PLAN');
                setSupportDefaultSubject(subject);
                setSupportModalOpen(true);
              }}
            />
          )}
        </main>
      </div>

      {/* Sales Migration Modal */}
      {salesImportOpen && (
        <SalesImportModal
          issuer={store.issuer}
          onImport={store.importComprobantes}
          onOpenSriSync={() => {
            setSalesImportOpen(false);
            setSriSyncOpen(true);
          }}
          onClose={() => setSalesImportOpen(false)}
        />
      )}

      {/* Automatic SRI TXT -> XML Sync Modal */}
      {sriSyncOpen && (
        <SriTxtSyncModal
          activeRuc={activeUser.ruc}
          issuer={store.issuer}
          existingComprobantes={store.comprobantes}
          existingRecibidos={store.recibidos}
          onImportVentas={store.importComprobantes}
          onImportRecibidos={store.importRecibidos}
          onClose={() => setSriSyncOpen(false)}
        />
      )}

      {/* RIDE & XML Preview Modal */}
      {previewDoc && (
        <RidePreviewModal
          comprobante={previewDoc}
          activeRuc={activeUser.ruc}
          onClose={() => setPreviewDoc(null)}
          onIssueCreditNote={(f) => openNewNotaCredito(f)}
          onReplaceComprobante={(updated) => {
            store.replaceComprobanteLocal(updated);
            setPreviewDoc(updated);
          }}
        />
      )}

      {/* Technical Support & Payment Activation Modal */}
      {supportModalOpen && (
        <SupportTicketModal
          ruc={store.issuer.ruc}
          razonSocial={resolveIssuerDisplayName(store.issuer.nombreComercial, store.issuer.razonSocial)}
          email={store.issuer.email || activeUser.email}
          defaultCategory={supportDefaultCategory}
          defaultPlanId={effectivePlan.planId}
          defaultSubject={supportDefaultSubject}
          onClose={() => {
            setSupportModalOpen(false);
            setSupportDefaultSubject('');
          }}
        />
      )}
    </div>
  );
}
