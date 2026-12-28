import { ChangeEvent, FormEvent, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  FileDown,
  KeyRound,
  LogIn,
  ShieldCheck,
  Sparkles,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import { P12CertificateInfo, TipoActividadRuc, UserAccount } from '../types/sri';
import { PLAN_ADDON_PRICES, PLAN_CATALOG, PLAN_ORDER } from '../types/plans';
import {
  AccountantSriCheckResult,
  CloudWorkspacePayload,
  CloudWorkspaceSummary,
  PortfolioOverview,
  enterDemoWorkspace,
  fileToBase64,
  loginPortfolio,
  loginWithRuc,
  registerPortfolio,
  registerWithRuc,
  verifyPortfolioAccountantRuc,
} from '../utils/cloudApi';
import {
  buildBlankIssuerForUser,
  buildDemoWorkspaceSeed,
  readLocalWorkspaceForMigration,
} from '../hooks/useAppStore';
import { getCertificateStatus, inspectP12File } from '../utils/p12Cert';
import { validarIdentificacion } from '../utils/sri';
import { PasswordResetMethod, PasswordResetModal, PasswordResetScope } from './PasswordResetModal';

interface AuthGateViewProps {
  onAuthenticated: (user: UserAccount, cloudData: CloudWorkspacePayload) => void;
  onPortfolioAuthenticated?: (
    user: UserAccount | null,
    cloudData: CloudWorkspacePayload | null,
    portfolio: PortfolioOverview
  ) => void;
  onOpenPlatformAdmin?: () => void;
}

type SystemMode = 'single' | 'multi';
type SingleTab = 'login' | 'register';
type MultiTab = 'login' | 'register';

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('es-EC', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function toUserAccount(summary: CloudWorkspaceSummary): UserAccount {
  return {
    ruc: summary.ruc,
    razonSocial: summary.razonSocial,
    nombreComercial: summary.nombreComercial,
    email: summary.email,
    passwordHash: '',
    passwordSalt: '',
    isDemo: summary.isDemo,
    certificate: summary.certificate ?? undefined,
    createdAt: summary.createdAt,
  };
}

export function AuthGateView({
  onAuthenticated,
  onPortfolioAuthenticated,
  onOpenPlatformAdmin,
}: AuthGateViewProps) {
  const [systemMode, setSystemMode] = useState<SystemMode>('single');
  const [showPlansModal, setShowPlansModal] = useState(false);
  const [singleTab, setSingleTab] = useState<SingleTab>('login');
  const [multiTab, setMultiTab] = useState<MultiTab>('login');
  const tab = singleTab;
  const setTab = setSingleTab;

  // Login fields (Single RUC)
  const [loginRuc, setLoginRuc] = useState('');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginAsMember, setLoginAsMember] = useState(false);
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);
  const [resetNotice, setResetNotice] = useState('');
  const [resetModal, setResetModal] = useState<{
    open: boolean;
    method: PasswordResetMethod;
    targetScope: PasswordResetScope;
    ruc: string;
    email: string;
    token: string;
  }>({ open: false, method: 'p12', targetScope: 'single', ruc: '', email: '', token: '' });

  useEffect(() => {
    const hash = window.location.hash || '';
    if (hash.startsWith('#reset=')) {
      const rawToken = decodeURIComponent(hash.slice('#reset='.length)).trim();
      if (rawToken.startsWith('rst_')) {
        setResetModal({
          open: true,
          method: 'token',
          targetScope: 'all',
          ruc: '',
          email: '',
          token: rawToken,
        });
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
    }
  }, []);

  // Portfolio (Multiempresa / Multicontador) login & signup fields
  const [portEmail, setPortEmail] = useState('');
  const [portPassword, setPortPassword] = useState('');
  const [showPortPassword, setShowPortPassword] = useState(false);
  const [portError, setPortError] = useState('');
  const [portLoading, setPortLoading] = useState(false);

  const [acctRuc, setAcctRuc] = useState('');
  const [acctSriCheck, setAcctSriCheck] = useState<AccountantSriCheckResult | null>(null);
  const [acctCheckingSri, setAcctCheckingSri] = useState(false);
  const [acctName, setAcctName] = useState('');
  const [acctEmail, setAcctEmail] = useState('');
  const [acctPassword, setAcctPassword] = useState('');
  const [acctPasswordConfirm, setAcctPasswordConfirm] = useState('');
  const [acctError, setAcctError] = useState('');
  const [acctLoading, setAcctLoading] = useState(false);

  // Registration fields
  const [regRuc, setRegRuc] = useState('');
  const [regRazonSocial, setRegRazonSocial] = useState('');
  const [regNombreComercial, setRegNombreComercial] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regPasswordConfirm, setRegPasswordConfirm] = useState('');
  const [regTipoActividad, setRegTipoActividad] = useState<TipoActividadRuc>('SERVICIOS');
  const [regLlevaInventario, setRegLlevaInventario] = useState(false);
  const [migrateLocalData, setMigrateLocalData] = useState(true);
  const [regError, setRegError] = useState('');
  const [regLoading, setRegLoading] = useState(false);

  // Optional .p12 inspection during registration
  const [p12File, setP12File] = useState<File | null>(null);
  const [p12Password, setP12Password] = useState('');
  const [p12Info, setP12Info] = useState<P12CertificateInfo | null>(null);
  const [p12Error, setP12Error] = useState('');
  const [p12Checking, setP12Checking] = useState(false);
  const p12InputRef = useRef<HTMLInputElement | null>(null);

  const cleanRegRuc = regRuc.replace(/\D/g, '');
  const localMatch =
    cleanRegRuc.length === 13 ? readLocalWorkspaceForMigration(cleanRegRuc) : null;

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setLoginError('');
    setResetNotice('');
    const cleanRuc = loginRuc.replace(/\D/g, '');
    if (cleanRuc.length !== 13) {
      setLoginError('El RUC debe tener exactamente 13 dígitos.');
      return;
    }
    if (!loginPassword) {
      setLoginError('Ingresa tu contraseña.');
      return;
    }
    setLoginLoading(true);
    try {
      const workspace = await loginWithRuc(
        cleanRuc,
        loginPassword,
        loginAsMember ? loginEmail : undefined
      );
      onAuthenticated(toUserAccount(workspace.summary), workspace);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Credenciales inválidas.');
    } finally {
      setLoginLoading(false);
    }
  };

  const handlePortfolioLogin = async (e: FormEvent) => {
    e.preventDefault();
    setPortError('');
    setResetNotice('');
    const cleanEmail = portEmail.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setPortError('Ingresa tu correo registrado.');
      return;
    }
    if (!portPassword) {
      setPortError('Ingresa tu contraseña.');
      return;
    }
    setPortLoading(true);
    try {
      const { portfolio, workspace } = await loginPortfolio(cleanEmail, portPassword);
      if (onPortfolioAuthenticated) {
        onPortfolioAuthenticated(
          workspace ? toUserAccount(workspace.summary) : null,
          workspace,
          portfolio
        );
      } else if (workspace) {
        onAuthenticated(toUserAccount(workspace.summary), workspace);
      }
    } catch (err) {
      setPortError(err instanceof Error ? err.message : 'Correo o contraseña inválidos.');
    } finally {
      setPortLoading(false);
    }
  };

  const handleCheckAccountantRuc = async (rucOverride?: string, force = false) => {
    const clean = (rucOverride ?? acctRuc).replace(/\D/g, '');
    if (clean.length !== 13) {
      setAcctSriCheck(null);
      setAcctError('Ingresa los 13 dígitos del RUC para validarlo en el SRI.');
      return null;
    }
    setAcctCheckingSri(true);
    setAcctError('');
    try {
      const res = await verifyPortfolioAccountantRuc(clean, force);
      setAcctSriCheck(res);
      if (res.ok && res.razonSocial && !acctName.trim()) {
        setAcctName(res.razonSocial);
      }
      return res;
    } finally {
      setAcctCheckingSri(false);
    }
  };

  const handlePortfolioRegister = async (e: FormEvent) => {
    e.preventDefault();
    setAcctError('');
    const cleanRuc = acctRuc.replace(/\D/g, '');
    const cleanEmail = acctEmail.trim().toLowerCase();
    const rucCheck = validarIdentificacion('04', cleanRuc);
    if (!rucCheck.valid) {
      setAcctError(rucCheck.warning || 'El RUC debe tener exactamente 13 dígitos numéricos.');
      return;
    }

    let sriResult = acctSriCheck && acctSriCheck.ruc === cleanRuc ? acctSriCheck : null;
    if (!sriResult) {
      sriResult = await handleCheckAccountantRuc(cleanRuc);
    }
    if (!sriResult || !sriResult.ok) {
      setAcctError(
        sriResult?.mensaje ||
          'Debes validar un RUC ACTIVO con actividad de contabilidad, auditoría o asesoría tributaria en el SRI.'
      );
      return;
    }

    const cleanName = acctName.trim() || sriResult.razonSocial;
    if (cleanName.length < 2) {
      setAcctError('Ingresa tu nombre o el nombre de tu estudio contable.');
      return;
    }
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setAcctError('Ingresa un correo electrónico válido.');
      return;
    }
    if (acctPassword.length < 6) {
      setAcctError('La contraseña debe tener al menos 6 caracteres.');
      return;
    }
    if (acctPassword !== acctPasswordConfirm) {
      setAcctError('Las contraseñas no coinciden.');
      return;
    }
    setAcctLoading(true);
    try {
      const { portfolio, workspace } = await registerPortfolio({
        ruc: cleanRuc,
        displayName: cleanName,
        email: cleanEmail,
        password: acctPassword,
      });
      if (onPortfolioAuthenticated) {
        onPortfolioAuthenticated(
          workspace ? toUserAccount(workspace.summary) : null,
          workspace ?? null,
          portfolio
        );
      }
    } catch (err) {
      setAcctError(err instanceof Error ? err.message : 'No se pudo crear la cuenta de contador.');
    } finally {
      setAcctLoading(false);
    }
  };

  const handleEnterDemo = async () => {
    setLoginError('');
    setDemoLoading(true);
    try {
      const seed = buildDemoWorkspaceSeed();
      const workspace = await enterDemoWorkspace({
        issuerConfig: seed.issuer,
        clients: seed.clients,
        products: seed.products,
        comprobantes: seed.comprobantes,
        recibidos: seed.recibidos,
        comercialDocs: seed.comercialDocs,
        movimientos: seed.movimientos,
        ivaAdjustments: seed.ivaAdjustments,
      });
      onAuthenticated(toUserAccount(workspace.summary), workspace);
    } catch (err) {
      setLoginError(
        err instanceof Error ? err.message : 'No se pudo abrir la empresa de ejemplo.'
      );
    } finally {
      setDemoLoading(false);
    }
  };

  const handleP12FileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    setP12File(file);
    setP12Info(null);
    setP12Error('');
  };

  const handleVerifyP12 = async () => {
    if (!p12File) {
      setP12Error('Selecciona primero tu archivo .p12 o .pfx.');
      return;
    }
    setP12Checking(true);
    setP12Error('');
    try {
      const res = await inspectP12File(p12File, p12Password);
      if (!res.ok) {
        setP12Info(null);
        setP12Error(res.error);
      } else {
        setP12Info(res.info);
        if (!regRuc && res.info.rucDetected) {
          setRegRuc(res.info.rucDetected);
        }
        if (!regRazonSocial && res.info.subjectName) {
          setRegRazonSocial(res.info.subjectName);
        }
      }
    } finally {
      setP12Checking(false);
    }
  };

  const handleRegister = async (e: FormEvent) => {
    e.preventDefault();
    setRegError('');

    const rucCheck = validarIdentificacion('04', cleanRegRuc);
    if (!rucCheck.valid) {
      setRegError(rucCheck.warning || 'El RUC debe tener 13 dígitos.');
      return;
    }
    const razon = regRazonSocial.trim().toUpperCase();
    if (razon.length < 3) {
      setRegError('Ingresa la razón social del contribuyente.');
      return;
    }
    if (regPassword.length < 6) {
      setRegError('La contraseña debe tener al menos 6 caracteres.');
      return;
    }
    if (regPassword !== regPasswordConfirm) {
      setRegError('Las contraseñas no coinciden.');
      return;
    }

    setRegLoading(true);
    try {
      const shouldMigrate = Boolean(migrateLocalData && localMatch?.hasData);
      const issuerConfig =
        shouldMigrate && localMatch?.issuer
          ? {
              ...localMatch.issuer,
              tipoActividad: regTipoActividad,
              llevaInventario: regLlevaInventario,
            }
          : buildBlankIssuerForUser({
              ruc: cleanRegRuc,
              razonSocial: razon,
              nombreComercial: regNombreComercial,
              email: regEmail,
              tipoActividad: regTipoActividad,
              llevaInventario: regLlevaInventario,
            });

      let p12Payload: { p12Base64: string; p12Password: string; p12FileName: string } | undefined;
      if (p12File && p12Password) {
        const p12Base64 = await fileToBase64(p12File);
        p12Payload = {
          p12Base64,
          p12Password,
          p12FileName: p12File.name,
        };
      } else if (p12File && p12Info && !p12Password) {
        setRegError('Ingresa la contraseña del archivo .p12 para guardarla cifrada.');
        setRegLoading(false);
        return;
      }

      const workspace = await registerWithRuc({
        ruc: cleanRegRuc,
        razonSocial: razon,
        nombreComercial: regNombreComercial,
        email: regEmail,
        password: regPassword,
        certificate: p12Info ?? null,
        ...(p12Payload ?? {}),
        issuerConfig,
        ...(shouldMigrate && localMatch
          ? {
              clients: localMatch.clients,
              products: localMatch.products,
              comprobantes: localMatch.comprobantes,
              recibidos: localMatch.recibidos,
              comercialDocs: localMatch.comercialDocs,
              movimientos: localMatch.movimientos,
              ivaAdjustments: localMatch.ivaAdjustments,
            }
          : {}),
      });
      setP12Password('');
      onAuthenticated(toUserAccount(workspace.summary), workspace);
    } catch (err) {
      setRegError(err instanceof Error ? err.message : 'No se pudo crear la cuenta.');
    } finally {
      setRegLoading(false);
    }
  };

  const certStatus = p12Info ? getCertificateStatus(p12Info) : null;
  const rucMismatch =
    p12Info?.rucDetected &&
    cleanRegRuc.length === 13 &&
    p12Info.rucDetected !== cleanRegRuc;

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Left Institutional Panel */}
      <div className="hidden w-[400px] shrink-0 flex-col justify-between border-t-4 border-brand-red-600 bg-fiscal-800 p-10 text-white lg:flex">
        <div>
          <div className="mb-6 inline-flex items-center justify-center rounded-xl bg-white p-3 shadow-sm">
            <img
              src="/assets/aistudio/1798147206823_65eb8991.jpg"
              alt="Ecuaservises Sistem"
              referrerPolicy="no-referrer"
              className="h-28 w-28 object-contain"
            />
          </div>
          <div className="text-2xl font-bold tracking-tight leading-snug">
            Sistema Contable y Facturación Ecuaservises
          </div>
          <p className="mt-1.5 text-xs uppercase tracking-widest text-fiscal-200">
            Ecuador · Facturación electrónica SRI
          </p>

          <h1 className="mt-10 text-2xl font-semibold leading-snug tracking-tight text-white">
            Gestiona tu facturación y contabilidad con acceso independiente por RUC.
          </h1>
          <p className="mt-4 text-sm leading-relaxed text-fiscal-100">
            Ingresa directamente con tu RUC y contraseña, sin necesidad de vincular cuentas
            externas. Emite facturas, cotizaciones y notas de entrega, controla inventarios, cruza
            compras y retenciones del SRI, y prepara tu F104 y ATS.
          </p>

          <dl className="mt-10 space-y-4 border-t border-fiscal-700 pt-8 text-xs">
            <div>
              <dt className="font-semibold text-white">Espacios aislados por RUC</dt>
              <dd className="mt-0.5 text-fiscal-200">
                Cada contribuyente mantiene sus clientes, productos, facturas y declaraciones
                separadas y protegidas con su propia clave.
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-white">Firma electrónica protegida</dt>
              <dd className="mt-0.5 text-fiscal-200">
                El archivo .p12 es opcional y su clave se guarda cifrada y oculta en el servidor
                para autenticar tus firmas sin volver a mostrarla.
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-white">Migración contable directa</dt>
              <dd className="mt-0.5 text-fiscal-200">
                Importa tus ventas emitidas en XML, Excel, CSV o TXT del SRI y conserva tus
                registros guardados en línea.
              </dd>
            </div>
          </dl>
        </div>

        <div className="text-[11px] text-fiscal-200">
          Sistema Contable y Facturación Ecuaservises · Ecuador (SRI)
        </div>
      </div>

      {/* Right Auth Column */}
      <div className="flex flex-1 flex-col items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-[540px]">
          <div className="mb-6 text-center lg:hidden">
            <div className="mx-auto mb-3 inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white p-2.5 shadow-xs">
              <img
                src="/assets/aistudio/1798147206823_65eb8991.jpg"
                alt="Ecuaservises Sistem"
                referrerPolicy="no-referrer"
                className="h-24 w-24 object-contain"
              />
            </div>
            <div className="text-xl font-bold tracking-tight text-slate-900">
              Sistema Contable y Facturación Ecuaservises
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Ecuador · Facturación electrónica SRI
            </p>
          </div>

          {/* Clean System Separation Selector */}
          <div className="mb-3 grid grid-cols-2 gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => {
                setSystemMode('single');
                setLoginError('');
                setRegError('');
                setResetNotice('');
              }}
              className={`flex items-center justify-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold transition-colors ${
                systemMode === 'single'
                  ? 'bg-white text-fiscal-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <LogIn className="h-3.5 w-3.5 shrink-0" />
              <span className="sm:hidden">Registro único</span>
              <span className="hidden sm:inline">Registro único (RUC)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSystemMode('multi');
                setPortError('');
                setAcctError('');
                setResetNotice('');
              }}
              className={`flex items-center justify-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold transition-colors ${
                systemMode === 'multi'
                  ? 'bg-white text-fiscal-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Building2 className="h-3.5 w-3.5 shrink-0" />
              <span className="sm:hidden">Multiempresa</span>
              <span className="hidden sm:inline">Multiempresa (Contador)</span>
            </button>
          </div>

          <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            {/* Mode Switcher Tabs */}
            {systemMode === 'multi' ? (
              <div className="grid grid-cols-2 border-b border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setMultiTab('login');
                    setPortError('');
                    setResetNotice('');
                  }}
                  className={`flex items-center justify-center gap-1.5 border-b-2 py-3.5 text-xs font-semibold transition-colors ${
                    multiTab === 'login'
                      ? 'border-brand-red-600 bg-white text-fiscal-700'
                      : 'border-transparent bg-slate-50 text-slate-500 hover:text-slate-900'
                  }`}
                >
                  <LogIn className="h-3.5 w-3.5 shrink-0" />
                  <span>Ingresar como contador</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMultiTab('register');
                    setAcctError('');
                    setResetNotice('');
                  }}
                  className={`flex items-center justify-center gap-1.5 border-b-2 py-3.5 text-xs font-semibold transition-colors ${
                    multiTab === 'register'
                      ? 'border-brand-red-600 bg-white text-fiscal-700'
                      : 'border-transparent bg-slate-50 text-slate-500 hover:text-slate-900'
                  }`}
                >
                  <UserPlus className="h-3.5 w-3.5 shrink-0" />
                  <span>Registro de contador</span>
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 border-b border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setSingleTab('login');
                    setLoginError('');
                    setResetNotice('');
                  }}
                  className={`flex items-center justify-center gap-2 border-b-2 py-3.5 text-xs font-semibold transition-colors ${
                    singleTab === 'login'
                      ? 'border-fiscal-700 bg-white text-fiscal-700'
                      : 'border-transparent bg-slate-50 text-slate-500 hover:text-slate-900'
                  }`}
                >
                  <LogIn className="h-3.5 w-3.5 shrink-0" />
                  <span>Iniciar sesión</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSingleTab('register');
                    setRegError('');
                    setResetNotice('');
                  }}
                  className={`flex items-center justify-center gap-2 border-b-2 py-3.5 text-xs font-semibold transition-colors ${
                    singleTab === 'register'
                      ? 'border-fiscal-700 bg-white text-fiscal-700'
                      : 'border-transparent bg-slate-50 text-slate-500 hover:text-slate-900'
                  }`}
                >
                  <UserPlus className="h-3.5 w-3.5 shrink-0" />
                  <span>Registrar RUC</span>
                </button>
              </div>
            )}

            {systemMode === 'multi' && multiTab === 'login' ? (
              <div className="p-6">
                <div className="mb-4 border-b border-slate-100 pb-3">
                  <div className="text-sm font-semibold text-slate-900">
                    Acceso Multicontador / Multiempresa
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Ingresa con tu correo de contador para administrar todas tus empresas desde el portal.
                  </p>
                </div>

                <form onSubmit={handlePortfolioLogin} className="space-y-4">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Correo del contador o estudio contable
                    </label>
                    <input
                      type="email"
                      required
                      value={portEmail}
                      onChange={(e) => setPortEmail(e.target.value)}
                      placeholder="contador@estudio.ec"
                      className="w-full rounded-md border border-slate-300 px-3 py-2.5 text-sm focus:border-fiscal-700 focus:outline-none"
                    />
                  </div>

                  <div>
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <label className="block text-xs font-medium text-slate-700">
                        Contraseña
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setResetNotice('');
                          setResetModal({
                            open: true,
                            method: 'p12',
                            targetScope: 'portfolio',
                            ruc: '',
                            email: portEmail.trim(),
                            token: '',
                          });
                        }}
                        className="text-[11px] font-medium text-fiscal-700 hover:underline"
                      >
                        ¿Olvidaste clave o correo?
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        type={showPortPassword ? 'text' : 'password'}
                        required
                        value={portPassword}
                        onChange={(e) => setPortPassword(e.target.value)}
                        placeholder="Ingresa tu contraseña"
                        className="w-full rounded-md border border-slate-300 px-3 py-2.5 pr-10 text-sm focus:border-fiscal-700 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPortPassword((v) => !v)}
                        aria-label={showPortPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
                        className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-400 hover:text-slate-600"
                      >
                        {showPortPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  {resetNotice && systemMode === 'multi' && (
                    <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                      {resetNotice}
                    </div>
                  )}

                  {portError && (
                    <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                      {portError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={portLoading}
                    className="flex w-full items-center justify-center gap-2 rounded-md bg-fiscal-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-fiscal-800 disabled:opacity-60"
                  >
                    <Building2 className="h-3.5 w-3.5" />
                    {portLoading ? 'Cargando empresas...' : 'Entrar al portal multiempresa'}
                  </button>
                </form>

                <p className="mt-4 text-[11px] leading-relaxed text-slate-500">
                  ¿Aún no tienes cuenta de contador? Usa la pestaña <span className="font-semibold text-slate-700">Registro de contador</span> y luego agrega tus empresas desde el portal.
                </p>
              </div>
            ) : systemMode === 'multi' && multiTab === 'register' ? (
              <div className="p-6">
                <div className="mb-4 border-b border-slate-100 pb-3">
                  <div className="text-sm font-semibold text-slate-900">
                    Crear cuenta de contador
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Validaremos en el SRI que tu RUC esté <span className="font-semibold text-slate-700">ACTIVO</span> y registre actividad económica de contabilidad, auditoría o asesoría tributaria.
                  </p>
                  <p className="mt-1.5 text-[11px] text-slate-500">
                    Si ya tienes una cuenta de empresa registrada con ese mismo correo, usa tu misma contraseña actual para habilitar el portal multiempresa sin afectar tu empresa.
                  </p>
                </div>

                <form onSubmit={handlePortfolioRegister} className="space-y-4">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      RUC del contador o estudio contable (13 dígitos)
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        required
                        maxLength={13}
                        inputMode="numeric"
                        value={acctRuc}
                        onChange={(e) => {
                          const next = e.target.value.replace(/\D/g, '').slice(0, 13);
                          setAcctRuc(next);
                          setAcctError('');
                          if (acctSriCheck && acctSriCheck.ruc !== next) {
                            setAcctSriCheck(null);
                          }
                          if (next.length === 13 && next !== acctRuc) {
                            void handleCheckAccountantRuc(next);
                          }
                        }}
                        placeholder="0925632556001"
                        className="min-w-0 flex-1 rounded-md border border-slate-300 px-3 py-2.5 font-mono text-sm tabular-nums focus:border-fiscal-700 focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={acctCheckingSri || acctRuc.length !== 13}
                        onClick={() => void handleCheckAccountantRuc(acctRuc, true)}
                        className="shrink-0 rounded-md border border-fiscal-700 bg-white px-3 py-2 text-xs font-semibold text-fiscal-700 hover:bg-fiscal-50 disabled:opacity-50"
                      >
                        {acctCheckingSri ? 'Consultando...' : 'Validar SRI'}
                      </button>
                    </div>

                    {acctCheckingSri && (
                      <p className="mt-1.5 text-[11px] text-slate-500">
                        Verificando estado y actividad económica en el catastro del SRI...
                      </p>
                    )}

                    {!acctCheckingSri && acctSriCheck && acctSriCheck.ok && (
                      <div className="mt-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] text-emerald-900">
                        <div className="flex items-center gap-1.5 font-semibold">
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
                          <span>RUC {acctSriCheck.estadoContribuyente} verificado en el SRI</span>
                        </div>
                        {acctSriCheck.razonSocial && (
                          <div className="mt-0.5 text-emerald-800">{acctSriCheck.razonSocial}</div>
                        )}
                        <div className="mt-0.5 text-[10px] leading-snug text-emerald-700">
                          Actividad principal: {acctSriCheck.actividadEconomicaPrincipal}
                        </div>
                      </div>
                    )}

                    {!acctCheckingSri && acctSriCheck && !acctSriCheck.ok && (
                      <div className="mt-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-800">
                        <div className="flex items-start gap-1.5 font-medium">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" />
                          <span>{acctSriCheck.mensaje}</span>
                        </div>
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Nombre completo o estudio contable
                    </label>
                    <input
                      type="text"
                      required
                      value={acctName}
                      onChange={(e) => setAcctName(e.target.value)}
                      placeholder="Ej. CPA Byron Mero / Estudio Contable"
                      className="w-full rounded-md border border-slate-300 px-3 py-2.5 text-sm focus:border-fiscal-700 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Correo electrónico
                    </label>
                    <input
                      type="email"
                      required
                      value={acctEmail}
                      onChange={(e) => setAcctEmail(e.target.value)}
                      placeholder="contador@estudio.ec"
                      className="w-full rounded-md border border-slate-300 px-3 py-2.5 text-sm focus:border-fiscal-700 focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Contraseña
                      </label>
                      <input
                        type="password"
                        required
                        minLength={6}
                        value={acctPassword}
                        onChange={(e) => setAcctPassword(e.target.value)}
                        placeholder="Mínimo 6 caracteres"
                        className="w-full rounded-md border border-slate-300 px-3 py-2.5 text-sm focus:border-fiscal-700 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Confirmar contraseña
                      </label>
                      <input
                        type="password"
                        required
                        minLength={6}
                        value={acctPasswordConfirm}
                        onChange={(e) => setAcctPasswordConfirm(e.target.value)}
                        placeholder="Repite la contraseña"
                        className="w-full rounded-md border border-slate-300 px-3 py-2.5 text-sm focus:border-fiscal-700 focus:outline-none"
                      />
                    </div>
                  </div>

                  {acctError && (
                    <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                      {acctError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={acctLoading}
                    className="flex w-full items-center justify-center gap-2 rounded-md bg-fiscal-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-fiscal-800 disabled:opacity-60"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    {acctLoading ? 'Creando cuenta...' : 'Crear cuenta y abrir portal'}
                  </button>
                </form>
              </div>
            ) : singleTab === 'login' ? (
              <div className="p-6">
                <form onSubmit={handleLogin} className="space-y-4">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      RUC del contribuyente (13 dígitos)
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={13}
                      value={loginRuc}
                      onChange={(e) => setLoginRuc(e.target.value.replace(/\D/g, '').slice(0, 13))}
                      placeholder="1790012345001"
                      className="w-full rounded-md border border-slate-300 px-3 py-2.5 font-mono text-sm tabular-nums focus:border-fiscal-700 focus:outline-none"
                    />
                  </div>

                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => {
                        setLoginAsMember((v) => !v);
                        setLoginEmail('');
                      }}
                      className="text-[11px] font-medium text-fiscal-700 hover:underline"
                    >
                      {loginAsMember
                        ? 'Ingresar como propietario (solo RUC)'
                        : 'Soy contador o colaborador (ingresar con correo)'}
                    </button>
                  </div>

                  {loginAsMember && (
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Correo del colaborador / contador
                      </label>
                      <input
                        type="email"
                        required={loginAsMember}
                        value={loginEmail}
                        onChange={(e) => setLoginEmail(e.target.value)}
                        placeholder="contador@empresa.ec"
                        className="w-full rounded-md border border-slate-300 px-3 py-2.5 text-sm focus:border-fiscal-700 focus:outline-none"
                      />
                    </div>
                  )}

                  <div>
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <label className="block text-xs font-medium text-slate-700">
                        Contraseña
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setResetNotice('');
                          setResetModal({
                            open: true,
                            method: loginAsMember ? 'email' : 'p12',
                            targetScope: 'single',
                            ruc: loginRuc.replace(/\D/g, '').slice(0, 13),
                            email: loginEmail.trim(),
                            token: '',
                          });
                        }}
                        className="text-[11px] font-medium text-fiscal-700 hover:underline"
                      >
                        ¿Olvidaste tu contraseña?
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        type={showLoginPassword ? 'text' : 'password'}
                        required
                        value={loginPassword}
                        onChange={(e) => setLoginPassword(e.target.value)}
                        placeholder="Ingresa tu contraseña"
                        className="w-full rounded-md border border-slate-300 px-3 py-2.5 pr-10 text-sm focus:border-fiscal-700 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowLoginPassword((v) => !v)}
                        aria-label={showLoginPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
                        className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-400 hover:text-slate-600"
                      >
                        {showLoginPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  {resetNotice && systemMode === 'single' && (
                    <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                      {resetNotice}
                    </div>
                  )}

                  {loginError && (
                    <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                      {loginError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={loginLoading || demoLoading}
                    className="flex w-full items-center justify-center gap-2 rounded-md bg-fiscal-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-fiscal-800 disabled:opacity-60"
                  >
                    <LogIn className="h-3.5 w-3.5" />
                    {loginLoading ? 'Verificando...' : 'Ingresar al sistema'}
                  </button>
                </form>

                <div className="mt-6 border-t border-slate-100 pt-5">
                  <button
                    type="button"
                    onClick={handleEnterDemo}
                    disabled={loginLoading || demoLoading}
                    className="flex w-full items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-4 py-3 text-left hover:border-fiscal-300 hover:bg-fiscal-50/40 disabled:opacity-60"
                  >
                    <div>
                      <div className="text-xs font-semibold text-slate-900">
                        Explorar empresa de ejemplo
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        Ingresa directo sin registro para probar facturas, cruce SRI, F104 y ATS
                      </div>
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-fiscal-700">
                      {demoLoading ? 'Abriendo...' : 'Entrar'}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </span>
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleRegister} className="space-y-4 p-6">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      RUC (13 dígitos) *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={13}
                      value={regRuc}
                      onChange={(e) => setRegRuc(e.target.value.replace(/\D/g, '').slice(0, 13))}
                      placeholder="1790012345001"
                      className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums focus:border-fiscal-700 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Correo electrónico
                    </label>
                    <input
                      type="email"
                      value={regEmail}
                      onChange={(e) => setRegEmail(e.target.value)}
                      placeholder="contabilidad@empresa.ec"
                      className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-fiscal-700 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Razón social *
                  </label>
                  <input
                    type="text"
                    required
                    value={regRazonSocial}
                    onChange={(e) => setRegRazonSocial(e.target.value)}
                    placeholder="APELLIDOS Y NOMBRES O RAZÓN SOCIAL"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs uppercase focus:border-fiscal-700 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Nombre comercial (opcional)
                  </label>
                  <input
                    type="text"
                    value={regNombreComercial}
                    onChange={(e) => setRegNombreComercial(e.target.value)}
                    placeholder="NOMBRE DE TU NEGOCIO"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs uppercase focus:border-fiscal-700 focus:outline-none"
                  />
                </div>

                {/* Activity Type & Inventory Control */}
                <div className="rounded-md border border-slate-200 bg-slate-50/80 p-3.5 space-y-2.5">
                  <div>
                    <div className="mb-1.5 text-xs font-semibold text-slate-800">
                      ¿A qué se dedica principalmente este RUC?
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          { id: 'BIENES', label: 'Venta de bienes' },
                          { id: 'SERVICIOS', label: 'Servicios' },
                          { id: 'MIXTO', label: 'Bienes y servicios' },
                        ] as const
                      ).map((opt) => {
                        const active = regTipoActividad === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              setRegTipoActividad(opt.id);
                              setRegLlevaInventario(opt.id !== 'SERVICIOS');
                            }}
                            className={`rounded-md border px-2.5 py-2 text-[11px] font-medium transition-colors ${
                              active
                                ? 'border-fiscal-700 bg-fiscal-50 text-fiscal-700'
                                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="rounded-md border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-600">
                    Tu cuenta inicia en <strong className="text-slate-900">Plan Facturación ($9/mes)</strong>. Si necesitas Inventarios, impuestos (F104/ATS) o Contabilidad Completa NIIF, solicítalo al administrador de planes desde Configuración o Soporte.
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Contraseña de acceso *
                    </label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={regPassword}
                      onChange={(e) => setRegPassword(e.target.value)}
                      placeholder="Mínimo 6 caracteres"
                      className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-fiscal-700 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Confirmar contraseña *
                    </label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={regPasswordConfirm}
                      onChange={(e) => setRegPasswordConfirm(e.target.value)}
                      placeholder="Repite la contraseña"
                      className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-fiscal-700 focus:outline-none"
                    />
                  </div>
                </div>

                {localMatch?.hasData && (
                  <label className="flex items-start gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-[11px] text-emerald-900">
                    <input
                      type="checkbox"
                      checked={migrateLocalData}
                      onChange={(e) => setMigrateLocalData(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      Se detectaron <strong>{localMatch.totalRecords} registros</strong> previos en
                      este navegador para el RUC {cleanRegRuc}. Importarlos automáticamente a mi
                      nueva cuenta en la nube.
                    </span>
                  </label>
                )}

                {/* Optional .p12 Upload & Verification */}
                <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                      <KeyRound className="h-3.5 w-3.5 text-fiscal-700" />
                      Firma electrónica (.p12 / .pfx)
                    </div>
                    <span className="text-[11px] font-medium text-slate-500">
                      Opcional — puedes subirla después
                    </span>
                  </div>

                  <div className="mt-3 space-y-2.5">
                    <input
                      ref={p12InputRef}
                      type="file"
                      accept=".p12,.pfx"
                      onChange={handleP12FileChange}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => p12InputRef.current?.click()}
                      className="flex w-full items-center justify-center gap-2 rounded-md border border-dashed border-slate-300 bg-white px-3 py-2.5 text-xs font-medium text-slate-700 hover:border-fiscal-400 hover:text-fiscal-700"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      {p12File ? p12File.name : 'Seleccionar archivo .p12 (opcional)'}
                    </button>

                    {p12File && (
                      <div className="flex gap-2">
                        <input
                          type="password"
                          value={p12Password}
                          onChange={(e) => setP12Password(e.target.value)}
                          placeholder="Contraseña del archivo .p12"
                          className="flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs focus:border-fiscal-700 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={handleVerifyP12}
                          disabled={p12Checking}
                          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />
                          {p12Checking ? 'Leyendo...' : 'Validar .p12'}
                        </button>
                      </div>
                    )}

                    {p12Error && (
                      <div className="rounded border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] text-red-700">
                        {p12Error}
                      </div>
                    )}

                    {p12Info && certStatus && (
                      <div className="space-y-1 rounded-md border border-slate-200 bg-white p-2.5 text-[11px]">
                        <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                          {certStatus.state === 'expired' ? (
                            <AlertTriangle className="h-3.5 w-3.5 text-red-600" />
                          ) : (
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                          )}
                          {p12Info.subjectName}
                        </div>
                        <div className="text-slate-600">Emisor: {p12Info.issuerName}</div>
                        <div className="font-mono tabular-nums text-slate-600">
                          Vigencia: {formatShortDate(p12Info.validFrom)} –{' '}
                          {formatShortDate(p12Info.validTo)} ({certStatus.label})
                        </div>
                        {rucMismatch && (
                          <div className="mt-1 rounded border border-amber-200 bg-amber-50 px-2 py-1 text-amber-800">
                            Atención: el RUC detectado en el certificado ({p12Info.rucDetected}) no
                            coincide con el RUC ingresado ({cleanRegRuc}).
                          </div>
                        )}
                      </div>
                    )}

                    <p className="text-[10px] leading-snug text-slate-500">
                      Si aún no tienes tu archivo .p12 puedes registrarte y usar todas las funciones
                      de Sistema Contable y Facturación Ecuaservises; podrás agregarlo cuando quieras
                      en Configuración. Si lo subes, su archivo y clave quedan cifrados y ocultos
                      para autenticar tus comprobantes.
                    </p>
                  </div>
                </div>

                {regError && (
                  <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                    {regError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={regLoading}
                  className="flex w-full items-center justify-center gap-2 rounded-md bg-fiscal-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-fiscal-800 disabled:opacity-60"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  {regLoading ? 'Creando cuenta...' : 'Crear cuenta y entrar'}
                </button>
              </form>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-slate-500">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setShowPlansModal(true)}
                className="inline-flex items-center gap-1 font-medium text-fiscal-700 hover:underline"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Ver planes y tarifas
              </button>
              <a
                href="/folleto-ecuaservises.pdf"
                download="Folleto-Ecuaservises-Sistem.pdf"
                className="inline-flex items-center gap-1 font-medium text-slate-600 hover:text-fiscal-700 hover:underline"
              >
                <FileDown className="h-3.5 w-3.5" />
                Folleto PDF
              </a>
            </div>
            {onOpenPlatformAdmin && (
              <button
                type="button"
                onClick={onOpenPlatformAdmin}
                className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-800 hover:underline"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                Administrador de planes
              </button>
            )}
          </div>
        </div>
      </div>

      {showPlansModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Planes y tarifas · Ecuaservises
                </h2>
                <p className="text-xs text-slate-500">
                  Elige el nivel según las necesidades tributarias y contables de tu RUC. Todos los precios incluyen IVA.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href="/folleto-ecuaservises.pdf"
                  download="Folleto-Ecuaservises-Sistem.pdf"
                  className="inline-flex items-center gap-1.5 rounded-md border border-fiscal-200 bg-fiscal-50 px-2.5 py-1.5 text-xs font-semibold text-fiscal-700 hover:bg-fiscal-100"
                >
                  <FileDown className="h-3.5 w-3.5" />
                  Descargar folleto PDF
                </a>
                <button
                  type="button"
                  onClick={() => setShowPlansModal(false)}
                  className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  aria-label="Cerrar planes"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-5">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {PLAN_ORDER.map((pid) => {
                  const p = PLAN_CATALOG[pid];
                  return (
                    <div
                      key={pid}
                      className={`flex flex-col rounded-lg border p-4 ${
                        pid === 'CORPORATIVO'
                          ? 'border-fiscal-600 bg-fiscal-50/40'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <h3 className="text-sm font-bold text-slate-900">{p.nombre}</h3>
                        <div className="text-right">
                          <span className="text-lg font-bold tabular-nums text-fiscal-700">
                            ${p.precioMensual}
                          </span>
                          <span className="text-[11px] text-slate-500"> / mes</span>
                        </div>
                      </div>
                      <div className="mt-0.5 text-[11px] tabular-nums text-slate-500">
                        Pago anual: ${p.precioAnual}/año · Referencia {p.rangoReferencia}
                      </div>
                      <p className="mt-2 text-xs text-slate-600">{p.resumen}</p>
                      <ul className="mt-3 space-y-1.5 text-xs text-slate-700">
                        {p.incluye.map((line) => (
                          <li key={line} className="flex items-start gap-1.5">
                            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                            <span>{line}</span>
                          </li>
                        ))}
                      </ul>
                      <div className="mt-3 border-t border-slate-100 pt-2 text-[11px] text-slate-500">
                        Ideal para: {p.idealPara}
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
                <span className="font-semibold">Add-ons opcionales:</span> Módulo de Inventarios
                (+${PLAN_ADDON_PRICES.inventarios}/mes) · Módulo de Contabilidad NIIF (+$
                {PLAN_ADDON_PRICES.contabilidad}/mes) · RUC adicional en Plan Contador (+$6/mes).
              </div>
            </div>
          </div>
        </div>
      )}

      {resetModal.open && (
        <PasswordResetModal
          initialMethod={resetModal.method}
          initialTargetScope={resetModal.targetScope}
          initialRuc={resetModal.ruc}
          initialEmail={resetModal.email}
          initialToken={resetModal.token}
          onClose={() =>
            setResetModal({
              open: false,
              method: 'p12',
              targetScope: 'single',
              ruc: '',
              email: '',
              token: '',
            })
          }
          onResetSuccess={({ message, ruc, updatedSingle, updatedPortfolio, updatedEmail }) => {
            setResetNotice(message);
            setLoginError('');
            setPortError('');
            if (updatedEmail) {
              setPortEmail(updatedEmail);
              setLoginEmail(updatedEmail);
            }
            if (updatedPortfolio && !updatedSingle) {
              setSystemMode('multi');
              setMultiTab('login');
              setPortPassword('');
            } else if (updatedSingle && !updatedPortfolio && ruc) {
              setSystemMode('single');
              setSingleTab('login');
              setLoginRuc(ruc);
              setLoginPassword('');
            } else if (ruc) {
              setLoginRuc(ruc);
              setLoginPassword('');
              setPortPassword('');
            }
          }}
        />
      )}
    </div>
  );
}
