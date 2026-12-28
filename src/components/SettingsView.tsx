import { ChangeEvent, FormEvent, useRef, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  Building2,
  Check,
  CheckCircle2,
  Download,
  FileText,
  KeyRound,
  LifeBuoy,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Scale,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  AmbienteSRI,
  EstablecimientoSRI,
  IssuerConfig,
  NumberFormatMode,
  P12CertificateInfo,
  TipoActividadRuc,
} from '../types/sri';
import { cleanNombreComercial, getNumberFormatMode, padLeft, setNumberFormatMode } from '../utils/sri';
import { getCertificateStatus } from '../utils/p12Cert';
import {
  getIssuerEstablecimientos,
  parseSriCertificatePdf,
  upsertEstablecimientoFromCert,
} from '../utils/sriCertParser';
import { EnterpriseAdminPanel } from './EnterpriseAdminPanel';
import {
  SUBSCRIPTION_STATUS_META,
  isModulePermittedByPlan,
  resolveEffectivePlan,
} from '../types/plans';

interface SettingsViewProps {
  issuer: IssuerConfig;
  certificate?: P12CertificateInfo;
  numberFormat?: NumberFormatMode;
  onChangeNumberFormat?: (mode: NumberFormatMode) => void;
  onSaveIssuer: (next: IssuerConfig) => void;
  onSaveP12Vault: (file: File, password: string) => Promise<void>;
  onVerifyP12Vault: () => Promise<{
    subjectName: string;
    issuerName: string;
    validTo: string;
    daysRemaining: number;
    expired: boolean;
  }>;
  onDeleteP12Vault: () => Promise<void>;
  onOpenSalesImport: () => void;
  onExportBackup: () => void;
  onImportBackup: (raw: string) => { ok: boolean; message: string };
  onResetSampleData: () => void;
  onRequestPlanUpgrade?: (subject: string) => void;
}

export function SettingsView({
  issuer,
  certificate,
  numberFormat,
  onChangeNumberFormat,
  onSaveIssuer,
  onSaveP12Vault,
  onVerifyP12Vault,
  onDeleteP12Vault,
  onRequestPlanUpgrade,
  onOpenSalesImport,
  onExportBackup,
  onImportBackup,
  onResetSampleData,
}: SettingsViewProps) {
  const [form, setForm] = useState<IssuerConfig>(issuer);
  const [saved, setSaved] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const [p12File, setP12File] = useState<File | null>(null);
  const [p12Password, setP12Password] = useState('');
  const [p12Error, setP12Error] = useState('');
  const [p12Success, setP12Success] = useState('');
  const [p12Checking, setP12Checking] = useState(false);
  const [p12Testing, setP12Testing] = useState(false);
  const [estabs, setEstabs] = useState<EstablecimientoSRI[]>(() => getIssuerEstablecimientos(issuer));
  const [certParsing, setCertParsing] = useState(false);
  const [certFeedback, setCertFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const p12InputRef = useRef<HTMLInputElement | null>(null);
  const certPdfInputRef = useRef<HTMLInputElement | null>(null);

  const certStatus = getCertificateStatus(certificate);

  const handleValidateP12 = async () => {
    if (!p12File) {
      setP12Error('Selecciona un archivo .p12 o .pfx.');
      return;
    }
    if (!p12Password) {
      setP12Error('Ingresa la contraseña del archivo .p12.');
      return;
    }
    setP12Checking(true);
    setP12Error('');
    setP12Success('');
    try {
      await onSaveP12Vault(p12File, p12Password);
      setP12Password('');
      setP12File(null);
      if (p12InputRef.current) p12InputRef.current.value = '';
      setP12Success('Firma electrónica autenticada y guardada cifrada (clave oculta).');
      setTimeout(() => setP12Success(''), 4000);
    } catch (err) {
      setP12Error(err instanceof Error ? err.message : 'No se pudo autenticar el archivo .p12.');
    } finally {
      setP12Checking(false);
    }
  };

  const handleTestStoredP12 = async () => {
    setP12Testing(true);
    setP12Error('');
    setP12Success('');
    try {
      const res = await onVerifyP12Vault();
      setP12Success(
        res.expired
          ? `Autenticación correcta, pero la firma venció hace ${Math.abs(res.daysRemaining)} día(s).`
          : `Autenticación exitosa: lista para firmar (${res.daysRemaining} días de vigencia).`
      );
    } catch (err) {
      setP12Error(err instanceof Error ? err.message : 'No se pudo verificar la firma guardada.');
    } finally {
      setP12Testing(false);
    }
  };

  const handleRemoveP12 = async () => {
    setP12Error('');
    setP12Success('');
    try {
      await onDeleteP12Vault();
      setP12Success('Firma electrónica eliminada.');
      setTimeout(() => setP12Success(''), 2500);
    } catch (err) {
      setP12Error(err instanceof Error ? err.message : 'No se pudo eliminar la firma.');
    }
  };

  const handleCertPdfUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    if (files.length === 0) return;
    setCertParsing(true);
    setCertFeedback(null);

    try {
      const notes: string[] = [];
      let rucMismatchWarn = '';
      let nextForm = { ...form };
      let nextEstabs = [...estabs];

      for (const file of files) {
        const parsed = await parseSriCertificatePdf(file);
        if (!parsed) {
          notes.push(`${file.name}: no se reconoció como certificado PDF del SRI`);
          continue;
        }

        if (parsed.ruc && nextForm.ruc && parsed.ruc !== nextForm.ruc) {
          rucMismatchWarn = ` (aviso: el PDF pertenece al RUC ${parsed.ruc}, distinto al actual ${nextForm.ruc})`;
        }

        if (parsed.kind === 'RUC') {
          nextForm = {
            ...nextForm,
            ruc: nextForm.ruc || parsed.ruc,
            razonSocial: parsed.razonSocial || nextForm.razonSocial,
            dirMatriz: parsed.direccion || nextForm.dirMatriz,
            provincia: parsed.provincia || nextForm.provincia,
            ciudad: parsed.ciudad || nextForm.ciudad,
            email: parsed.email || nextForm.email,
            telefono: parsed.telefono || nextForm.telefono,
            obligadoContabilidad: parsed.obligadoContabilidad,
            contribuyenteRimpe: parsed.contribuyenteRimpe,
            agenteRetencion: parsed.agenteRetencion,
            contribuyenteEspecial: parsed.contribuyenteEspecial,
            obligacionesTributarias: parsed.obligacionesTributarias,
            actividadesEconomicas: parsed.actividadesEconomicas,
            estadoRuc: parsed.estadoRuc,
            tipoContribuyente: parsed.tipoContribuyente,
            regimenTributario: parsed.regimenTributario,
            rucCertVerificacion: parsed.codigoVerificacion,
            rucCertActualizadoAt: new Date().toISOString(),
          };
          notes.push(
            `RUC leído (${parsed.obligacionesTributarias.length} obligaciones, contabilidad: ${parsed.obligadoContabilidad}, régimen: ${parsed.regimenTributario || 'GENERAL'})`
          );
        } else {
          nextEstabs = upsertEstablecimientoFromCert(nextEstabs, parsed);
          if (parsed.codigo === '001' || nextEstabs.length === 1) {
            nextForm = {
              ...nextForm,
              nombreComercial:
                cleanNombreComercial(parsed.nombreComercial) ||
                cleanNombreComercial(nextForm.nombreComercial),
              dirEstablecimiento: parsed.direccion || nextForm.dirEstablecimiento,
            };
          }
          notes.push(
            `Establecimiento ${parsed.codigo} (${cleanNombreComercial(parsed.nombreComercial) || parsed.estado}) cargado`
          );
        }
      }

      setForm(nextForm);
      setEstabs(nextEstabs);
      if (notes.length > 0) {
        setCertFeedback({
          type: 'ok',
          text: `${notes.join(' · ')}${rucMismatchWarn}. Revisa los datos y presiona "Guardar configuración".`,
        });
      } else {
        setCertFeedback({
          type: 'err',
          text: 'No se pudo leer ningún certificado oficial del SRI en los PDF seleccionados.',
        });
      }
    } catch {
      setCertFeedback({
        type: 'err',
        text: 'Ocurrió un error al leer el archivo PDF. Verifica que sea el certificado descargado de SRI en línea.',
      });
    } finally {
      setCertParsing(false);
      if (certPdfInputRef.current) certPdfInputRef.current.value = '';
    }
  };

  const handleAddEstab = () => {
    const maxCode = estabs.reduce((m, e) => Math.max(m, parseInt(e.codigo, 10) || 0), 0);
    const nextCode = padLeft(maxCode + 1, 3);
    setEstabs((prev) => [
      ...prev,
      {
        id: `est-${nextCode}-001-${Date.now()}`,
        codigo: nextCode,
        puntoEmision: '001',
        nombreComercial: cleanNombreComercial(form.nombreComercial) || form.razonSocial,
        direccion: form.dirMatriz,
        estado: 'ABIERTO',
        secuencialFactura: 1,
        secuencialNotaCredito: 1,
      },
    ]);
  };

  const handleSetPrimaryEstab = (target: EstablecimientoSRI) => {
    setForm((prev) => ({
      ...prev,
      establecimiento: padLeft(target.codigo, 3),
      puntoEmision: padLeft(target.puntoEmision, 3),
      dirEstablecimiento: target.direccion || prev.dirEstablecimiento,
      secuencialFactura: target.secuencialFactura || 1,
      secuencialNotaCredito: target.secuencialNotaCredito || 1,
    }));
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleanEstabs: EstablecimientoSRI[] = estabs.map((item) => ({
      ...item,
      codigo: padLeft(item.codigo || '001', 3),
      puntoEmision: padLeft(item.puntoEmision || '001', 3),
      nombreComercial: cleanNombreComercial(item.nombreComercial),
      direccion: item.direccion.trim().toUpperCase(),
      secuencialFactura: Math.max(1, Number(item.secuencialFactura) || 1),
      secuencialNotaCredito: Math.max(1, Number(item.secuencialNotaCredito) || 1),
    }));
    const primaryEstab =
      cleanEstabs.find(
        (item) =>
          item.codigo === padLeft(form.establecimiento || '001', 3) &&
          item.puntoEmision === padLeft(form.puntoEmision || '001', 3)
      ) || cleanEstabs[0];

    onSaveIssuer({
      ...form,
      ...(issuer.contabilidad !== undefined ? { contabilidad: issuer.contabilidad } : {}),
      establecimiento: primaryEstab ? primaryEstab.codigo : padLeft(form.establecimiento || '001', 3),
      puntoEmision: primaryEstab ? primaryEstab.puntoEmision : padLeft(form.puntoEmision || '001', 3),
      dirEstablecimiento: primaryEstab?.direccion || form.dirEstablecimiento.trim().toUpperCase(),
      secuencialFactura: primaryEstab?.secuencialFactura || Math.max(1, Number(form.secuencialFactura) || 1),
      secuencialNotaCredito:
        primaryEstab?.secuencialNotaCredito || Math.max(1, Number(form.secuencialNotaCredito) || 1),
      ruc: form.ruc.replace(/\D/g, '').slice(0, 13),
      razonSocial: form.razonSocial.trim().toUpperCase(),
      nombreComercial: cleanNombreComercial(form.nombreComercial),
      dirMatriz: form.dirMatriz.trim().toUpperCase(),
      establecimientos: cleanEstabs,
    });
    setEstabs(cleanEstabs);
    setSaved(true);
    setTimeout(() => setSaved(false), 2200);
  };

  const handleLogoUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const maxW = 420;
        const maxH = 180;
        let w = img.width;
        let h = img.height;
        const ratio = Math.min(maxW / w, maxH / h, 1);
        w = Math.round(w * ratio);
        h = Math.round(h * ratio);
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, w, h);
          const dataUrl = canvas.toDataURL('image/png');
          setForm((prev) => ({ ...prev, logoDataUrl: dataUrl }));
        }
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleImportFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const res = onImportBackup(String(reader.result || ''));
      setFeedback(res.message);
      setTimeout(() => setFeedback(''), 3000);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          Configuración del emisor
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Datos tributarios del RUC, numeración secuencial, logotipo para RIDE y respaldo de información
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Plan summary (managed exclusively by platform administrator) */}
        {(() => {
          const eff = resolveEffectivePlan(issuer);
          const stMeta = SUBSCRIPTION_STATUS_META[eff.estadoPago];
          const invAllowed = isModulePermittedByPlan('inventarios', issuer);
          const niifAllowed = isModulePermittedByPlan('contabilidad', issuer);
          return (
            <>
              <section className="rounded-lg border border-fiscal-200 bg-fiscal-50/60 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-slate-900">
                        {eff.managedByAccountant ? 'Plan Contador' : eff.planName}
                      </span>
                      <span
                        className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${stMeta.badgeClass}`}
                      >
                        {stMeta.label}
                      </span>
                      {!eff.managedByAccountant && eff.cicloFacturacion === 'ANUAL' && (
                        <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                          Anual
                        </span>
                      )}
                    </div>
                    {eff.managedByAccountant ? (
                      <p className="mt-0.5 text-xs text-slate-600">
                        Administrado bajo el <strong>Plan Contador</strong>
                        {eff.managedByAccountantEmail ? ` (${eff.managedByAccountantEmail})` : ''}.
                        Módulos habilitados: <strong>{eff.assignedTierName || 'Tributario / Negocio'}</strong> · sin cobro individual.
                      </p>
                    ) : (
                      <p className="mt-0.5 text-xs text-slate-600">
                        Tarifa referencial: ${eff.tarifaMensual}/
                        {eff.cicloFacturacion === 'ANUAL' ? 'año' : 'mes'}
                        {eff.estadoPago === 'ACTIVO' && eff.fechaVencimiento
                          ? ` · ${eff.fechaActivacion ? `Activo desde ${eff.fechaActivacion} · ` : ''}Vence ${eff.fechaVencimiento}`
                          : ''}{' '}
                        · Los módulos incluidos y cambios de plan son administrados únicamente por Ecuaservises.
                      </p>
                    )}
                  </div>
                  {!eff.managedByAccountant && onRequestPlanUpgrade && (
                    <button
                      type="button"
                      onClick={() =>
                        onRequestPlanUpgrade(`Cambio o mejora de plan (${eff.planName})`)
                      }
                      className="inline-flex items-center gap-1.5 rounded-md border border-fiscal-300 bg-white px-3 py-1.5 text-xs font-semibold text-fiscal-700 hover:bg-fiscal-50"
                    >
                      <LifeBuoy className="h-3.5 w-3.5" />
                      Solicitar cambio de plan
                    </button>
                  )}
                </div>
              </section>

              {/* RUC Activity & Inventory Module Toggle (plan-gated) */}
              <section className="rounded-lg border border-slate-200 bg-white p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <Boxes className="mt-0.5 h-5 w-5 shrink-0 text-fiscal-700" />
                    <div>
                      <h2 className="text-sm font-semibold text-slate-900">
                        Actividad del RUC y módulo de Inventarios
                      </h2>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Define si este RUC vende bienes o servicios. El módulo de <strong>Inventarios y Kardex</strong> requiere <strong>Plan Tributario / Negocio</strong> ($18/mes) o el <strong>Add-on Inventarios</strong> (+$5/mes).
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <select
                      value={form.tipoActividad || 'MIXTO'}
                      onChange={(e) => {
                        const nextAct = e.target.value as TipoActividadRuc;
                        const nextForm = { ...form, tipoActividad: nextAct };
                        setForm(nextForm);
                        onSaveIssuer(nextForm);
                      }}
                      className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800"
                    >
                      <option value="BIENES">Venta de bienes</option>
                      <option value="SERVICIOS">Servicios</option>
                      <option value="MIXTO">Bienes y servicios (Mixto)</option>
                    </select>

                    {invAllowed ? (
                      <label className="inline-flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 cursor-pointer">
                        <input
                          id="cfg-lleva-inventario"
                          type="checkbox"
                          checked={form.llevaInventario !== false}
                          onChange={(e) => {
                            const nextVal = e.target.checked;
                            const nextForm = { ...form, llevaInventario: nextVal };
                            setForm(nextForm);
                            onSaveIssuer(nextForm);
                          }}
                          className="rounded border-slate-300"
                        />
                        Mostrar Inventarios
                      </label>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          onRequestPlanUpgrade?.('Activación módulo Inventarios (+$5/mes o Plan Negocio)')
                        }
                        className="inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                      >
                        <Lock className="h-3.5 w-3.5" />
                        No incluido · Solicitar activación
                      </button>
                    )}
                  </div>
                </div>
              </section>

              {/* Opt-in Full NIIF Accounting Module (plan-gated) */}
              <section className="rounded-lg border border-slate-200 bg-white p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <Scale className="mt-0.5 h-5 w-5 shrink-0 text-fiscal-700" />
                    <div className="max-w-2xl">
                      <h2 className="text-sm font-semibold text-slate-900">
                        Contabilidad completa (Personas jurídicas / NIIF)
                      </h2>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Disponible en <strong>Plan Corporativo NIIF</strong> ($35/mes) o con el <strong>Add-on Contabilidad NIIF</strong> (+$15/mes). Incluye Plan de cuentas, Partidas / Libro diario, Libro mayor, Conciliaciones bancarias y Estados financieros NIIF.
                      </p>
                    </div>
                  </div>

                  {niifAllowed ? (
                    <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 whitespace-nowrap shrink-0">
                      <input
                        id="cfg-contabilidad-completa"
                        type="checkbox"
                        checked={form.contabilidadCompleta === true}
                        onChange={(e) => {
                          const nextVal = e.target.checked;
                          const nextForm = {
                            ...form,
                            contabilidadCompleta: nextVal,
                            ...(issuer.contabilidad !== undefined
                              ? { contabilidad: issuer.contabilidad }
                              : {}),
                          };
                          setForm(nextForm);
                          onSaveIssuer(nextForm);
                        }}
                        className="rounded border-slate-300"
                      />
                      Activar Contabilidad Completa
                    </label>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        onRequestPlanUpgrade?.('Activación Contabilidad Completa NIIF (Plan Corporativo o Add-on +$15/mes)')
                      }
                      className="inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100 whitespace-nowrap shrink-0"
                    >
                      <Lock className="h-3.5 w-3.5" />
                      Requiere Plan Corporativo · Solicitar
                    </button>
                  )}
                </div>
              </section>
            </>
          );
        })()}

        {/* SRI PDF Certificate Importer */}
        <section className="rounded-lg border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <FileText className="mt-0.5 h-5 w-5 shrink-0 text-fiscal-700" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Cargar certificados oficiales del SRI (PDF)
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Sube tu <strong className="text-slate-700">Certificado de RUC</strong> (<span className="font-mono">RCR...pdf</span>) y uno o varios{' '}
                  <strong className="text-slate-700">Certificados de Establecimiento</strong> (<span className="font-mono">RET...pdf</span>) para completar automáticamente obligaciones tributarias, régimen y sucursales.
                </p>
              </div>
            </div>
            <div className="shrink-0">
              <input
                ref={certPdfInputRef}
                type="file"
                accept=".pdf"
                multiple
                onChange={handleCertPdfUpload}
                className="hidden"
              />
              <button
                type="button"
                disabled={certParsing}
                onClick={() => certPdfInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-md border border-fiscal-700 bg-white px-3.5 py-2 text-xs font-medium text-fiscal-700 hover:bg-fiscal-50 disabled:opacity-60 whitespace-nowrap"
              >
                <Upload className="h-3.5 w-3.5" />
                {certParsing ? 'Leyendo PDF...' : 'Subir certificados PDF'}
              </button>
            </div>
          </div>
          {certFeedback && (
            <div
              className={`mt-3 rounded-md border px-3.5 py-2 text-xs ${
                certFeedback.type === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-red-200 bg-red-50 text-red-800'
              }`}
            >
              {certFeedback.text}
            </div>
          )}
        </section>

        {/* Tax profile */}
        <section className="rounded-lg border border-slate-200 bg-white p-5">
          <h2 className="mb-4 text-sm font-semibold text-slate-900">Información tributaria (SRI)</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">RUC (13 dígitos)</label>
              <input
                type="text"
                required
                value={form.ruc}
                onChange={(e) => setForm({ ...form, ruc: e.target.value.replace(/\D/g, '').slice(0, 13) })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums focus:border-fiscal-700 focus:outline-none"
              />
            </div>
            <div className="lg:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-600">Razón Social</label>
              <input
                type="text"
                required
                value={form.razonSocial}
                onChange={(e) => setForm({ ...form, razonSocial: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs uppercase focus:border-fiscal-700 focus:outline-none"
              />
            </div>
            <div className="lg:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-600">Nombre Comercial</label>
              <input
                type="text"
                value={form.nombreComercial}
                placeholder="Opcional (si no tiene, se usa la Razón Social)"
                onChange={(e) => setForm({ ...form, nombreComercial: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs uppercase focus:border-fiscal-700 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Ambiente</label>
              <select
                value={form.ambiente}
                onChange={(e) => setForm({ ...form, ambiente: e.target.value as AmbienteSRI })}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs focus:border-fiscal-700 focus:outline-none"
              >
                <option value="1">1 · PRUEBAS</option>
                <option value="2">2 · PRODUCCIÓN</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-600">Dirección Matriz</label>
              <input
                type="text"
                required
                value={form.dirMatriz}
                onChange={(e) => setForm({ ...form, dirMatriz: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs uppercase focus:border-fiscal-700 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Dirección Sucursal</label>
              <input
                type="text"
                value={form.dirEstablecimiento}
                onChange={(e) => setForm({ ...form, dirEstablecimiento: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs uppercase focus:border-fiscal-700 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Obligado a llevar contabilidad
              </label>
              <select
                value={form.obligadoContabilidad}
                onChange={(e) =>
                  setForm({ ...form, obligadoContabilidad: e.target.value as 'SI' | 'NO' })
                }
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                <option value="SI">SI</option>
                <option value="NO">NO</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Contribuyente Especial Nro.
              </label>
              <input
                type="text"
                value={form.contribuyenteEspecial}
                onChange={(e) => setForm({ ...form, contribuyenteEspecial: e.target.value })}
                placeholder="NO ESPECIAL o número"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Agente de Retención Resolución No.
              </label>
              <input
                type="text"
                value={form.agenteRetencion}
                onChange={(e) => setForm({ ...form, agenteRetencion: e.target.value })}
                placeholder="Ej. 1"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Al completarlo, se marca como Agente de Retención en el módulo Retenciones (07).
              </p>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Formato de números y moneda
              </label>
              <select
                value={numberFormat || form.formatoNumerico || getNumberFormatMode()}
                onChange={(e) => {
                  const mode = e.target.value as NumberFormatMode;
                  setForm((prev) => ({ ...prev, formatoNumerico: mode }));
                  if (onChangeNumberFormat) {
                    onChangeNumberFormat(mode);
                  } else {
                    setNumberFormatMode(mode);
                  }
                }}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-mono tabular-nums"
              >
                <option value="dot">1,234.56 (coma miles, punto decimal)</option>
                <option value="comma">1.234,56 (punto miles, coma decimal)</option>
              </select>
              <p className="mt-1 text-[11px] text-slate-500">
                Solo cambia la visualización. Los XML del SRI se exportan siempre con punto decimal.
              </p>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Régimen RIMPE</label>
              <select
                value={form.contribuyenteRimpe}
                onChange={(e) =>
                  setForm({
                    ...form,
                    contribuyenteRimpe: e.target.value as IssuerConfig['contribuyenteRimpe'],
                  })
                }
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                <option value="">Régimen General (ninguno)</option>
                <option value="CONTRIBUYENTE RÉGIMEN RIMPE">CONTRIBUYENTE RÉGIMEN RIMPE</option>
                <option value="CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE">
                  NEGOCIO POPULAR - RÉGIMEN RIMPE
                </option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Sitio web (RIDE)</label>
              <input
                type="text"
                value={form.sitioWeb}
                onChange={(e) => setForm({ ...form, sitioWeb: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Correo emisor</label>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
          </div>

          {((form.obligacionesTributarias && form.obligacionesTributarias.length > 0) ||
            (form.actividadesEconomicas && form.actividadesEconomicas.length > 0)) && (
            <div className="mt-5 grid grid-cols-1 gap-4 border-t border-slate-100 pt-4 lg:grid-cols-2">
              {form.obligacionesTributarias && form.obligacionesTributarias.length > 0 && (
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-700">
                      Obligaciones tributarias (Certificado RUC)
                    </span>
                    {form.estadoRuc && (
                      <span className="text-xs font-medium text-emerald-700">
                        RUC {form.estadoRuc}
                      </span>
                    )}
                  </div>
                  <ul className="space-y-1 text-xs text-slate-700">
                    {form.obligacionesTributarias.map((ob, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                        <span>{ob}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {form.actividadesEconomicas && form.actividadesEconomicas.length > 0 && (
                <div>
                  <div className="mb-2 text-xs font-semibold text-slate-700">
                    Actividades económicas registradas
                  </div>
                  <ul className="space-y-1 text-xs text-slate-600">
                    {form.actividadesEconomicas.slice(0, 4).map((act, idx) => (
                      <li key={idx} className="leading-snug">
                        • {act}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Multi-branch / Establecimientos */}
        <section className="rounded-lg border border-slate-200 bg-white p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-fiscal-700" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Establecimientos y puntos de emisión (sucursales)
                </h2>
                <p className="text-xs text-slate-500">
                  Administra múltiples sucursales con sus propios secuenciales y direcciones para elegir desde cuál emitir cada factura o nota de crédito.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleAddEstab}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              Agregar sucursal
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left font-medium text-slate-600">
                  <th className="px-2.5 py-2">Estab.</th>
                  <th className="px-2.5 py-2">Pto. Emi.</th>
                  <th className="px-2.5 py-2">Nombre comercial</th>
                  <th className="px-2.5 py-2">Dirección</th>
                  <th className="px-2.5 py-2">Estado</th>
                  <th className="px-2.5 py-2">Próx. Fact.</th>
                  <th className="px-2.5 py-2">Próx. NC</th>
                  <th className="px-2.5 py-2 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {estabs.map((est, idx) => {
                  const isPrimary =
                    padLeft(est.codigo, 3) === padLeft(form.establecimiento || '001', 3) &&
                    padLeft(est.puntoEmision, 3) === padLeft(form.puntoEmision || '001', 3);
                  return (
                    <tr key={est.id}>
                      <td className="px-2.5 py-2">
                        <input
                          type="text"
                          value={est.codigo}
                          onChange={(e) =>
                            setEstabs((prev) =>
                              prev.map((it, i) =>
                                i === idx
                                  ? { ...it, codigo: e.target.value.replace(/\D/g, '').slice(0, 3) }
                                  : it
                              )
                            )
                          }
                          className="w-14 rounded border border-slate-300 px-2 py-1 font-mono text-xs tabular-nums"
                        />
                      </td>
                      <td className="px-2.5 py-2">
                        <input
                          type="text"
                          value={est.puntoEmision}
                          onChange={(e) =>
                            setEstabs((prev) =>
                              prev.map((it, i) =>
                                i === idx
                                  ? {
                                      ...it,
                                      puntoEmision: e.target.value.replace(/\D/g, '').slice(0, 3),
                                    }
                                  : it
                              )
                            )
                          }
                          className="w-14 rounded border border-slate-300 px-2 py-1 font-mono text-xs tabular-nums"
                        />
                      </td>
                      <td className="px-2.5 py-2">
                        <input
                          type="text"
                          value={est.nombreComercial}
                          onChange={(e) =>
                            setEstabs((prev) =>
                              prev.map((it, i) =>
                                i === idx ? { ...it, nombreComercial: e.target.value } : it
                              )
                            )
                          }
                          className="w-full min-w-[130px] rounded border border-slate-300 px-2 py-1 text-xs uppercase"
                        />
                      </td>
                      <td className="px-2.5 py-2">
                        <input
                          type="text"
                          value={est.direccion}
                          onChange={(e) =>
                            setEstabs((prev) =>
                              prev.map((it, i) =>
                                i === idx ? { ...it, direccion: e.target.value } : it
                              )
                            )
                          }
                          className="w-full min-w-[190px] rounded border border-slate-300 px-2 py-1 text-xs uppercase"
                        />
                      </td>
                      <td className="px-2.5 py-2">
                        <select
                          value={est.estado}
                          onChange={(e) =>
                            setEstabs((prev) =>
                              prev.map((it, i) =>
                                i === idx
                                  ? { ...it, estado: e.target.value as 'ABIERTO' | 'CERRADO' }
                                  : it
                              )
                            )
                          }
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                        >
                          <option value="ABIERTO">ABIERTO</option>
                          <option value="CERRADO">CERRADO</option>
                        </select>
                      </td>
                      <td className="px-2.5 py-2">
                        <input
                          type="number"
                          min="1"
                          value={est.secuencialFactura}
                          onChange={(e) =>
                            setEstabs((prev) =>
                              prev.map((it, i) =>
                                i === idx
                                  ? { ...it, secuencialFactura: parseInt(e.target.value, 10) || 1 }
                                  : it
                              )
                            )
                          }
                          className="w-16 rounded border border-slate-300 px-2 py-1 font-mono text-xs tabular-nums"
                        />
                      </td>
                      <td className="px-2.5 py-2">
                        <input
                          type="number"
                          min="1"
                          value={est.secuencialNotaCredito}
                          onChange={(e) =>
                            setEstabs((prev) =>
                              prev.map((it, i) =>
                                i === idx
                                  ? {
                                      ...it,
                                      secuencialNotaCredito: parseInt(e.target.value, 10) || 1,
                                    }
                                  : it
                              )
                            )
                          }
                          className="w-16 rounded border border-slate-300 px-2 py-1 font-mono text-xs tabular-nums"
                        />
                      </td>
                      <td className="px-2.5 py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          {isPrimary ? (
                            <span className="text-xs font-medium text-emerald-700">Principal</span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleSetPrimaryEstab(est)}
                              className="text-xs font-medium text-fiscal-700 hover:underline"
                            >
                              Usar principal
                            </button>
                          )}
                          {estabs.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                setEstabs((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                              title="Eliminar establecimiento"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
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
        </section>

        {/* Additional fields & Logo */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7">
            <h2 className="mb-1 text-sm font-semibold text-slate-900">
              Campos adicionales por defecto (RIDE / XML)
            </h2>
            <p className="mb-3 text-xs text-slate-500">
              Se agregan automáticamente a cada factura o nota de crédito nueva. Los secuenciales por sucursal se administran arriba.
            </p>

            <div>
              <div className="mb-2 flex items-center justify-end">
                <button
                  type="button"
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      camposAdicionalesBase: [...prev.camposAdicionalesBase, { nombre: '', valor: '' }],
                    }))
                  }
                  className="inline-flex items-center gap-1 text-xs font-medium text-fiscal-700 hover:underline"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Agregar
                </button>
              </div>
              <div className="space-y-2">
                {form.camposAdicionalesBase.map((f, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2">
                    <input
                      type="text"
                      value={f.nombre}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          camposAdicionalesBase: prev.camposAdicionalesBase.map((item, i) =>
                            i === idx ? { ...item, nombre: e.target.value } : item
                          ),
                        }))
                      }
                      placeholder="Nombre"
                      className="col-span-4 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      value={f.valor}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          camposAdicionalesBase: prev.camposAdicionalesBase.map((item, i) =>
                            i === idx ? { ...item, valor: e.target.value } : item
                          ),
                        }))
                      }
                      placeholder="Valor"
                      className="col-span-7 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          camposAdicionalesBase: prev.camposAdicionalesBase.filter((_, i) => i !== idx),
                        }))
                      }
                      className="col-span-1 flex items-center justify-center text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </section>

          <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
            <h2 className="mb-3 text-sm font-semibold text-slate-900">Logotipo para el RIDE (PDF)</h2>
            <div className="flex h-28 items-center justify-center rounded-md border border-dashed border-slate-300 bg-slate-50 p-3">
              {form.logoDataUrl ? (
                <img
                  src={form.logoDataUrl}
                  alt="Logotipo del emisor"
                  className="max-h-20 object-contain"
                />
              ) : (
                <span className="text-xs text-slate-500">Se usa emblema tipográfico por defecto</span>
              )}
            </div>
            <div className="mt-3 flex items-center gap-2">
              <input
                ref={logoInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleLogoUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => logoInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Upload className="h-3.5 w-3.5" />
                Subir imagen
              </button>
              {form.logoDataUrl && (
                <button
                  type="button"
                  onClick={() => setForm({ ...form, logoDataUrl: '' })}
                  className="text-xs font-medium text-red-600 hover:underline"
                >
                  Quitar logo
                </button>
              )}
            </div>
          </section>
        </div>

        <div className="flex items-center justify-end gap-3">
          {saved && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
              <Check className="h-3.5 w-3.5" />
              Configuración guardada
            </span>
          )}
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-5 py-2.5 text-xs font-medium text-white hover:bg-fiscal-800"
          >
            <Save className="h-3.5 w-3.5" />
            Guardar configuración
          </button>
        </div>
      </form>

      {/* .p12 Certificate Management */}
      <section className="rounded-lg border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <KeyRound className="h-4 w-4 text-fiscal-700" />
              Firma electrónica (.p12 / .pfx)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              El archivo y su clave se guardan cifrados y ocultos en el servidor para pasar la
              autenticación al firmar comprobantes. La clave nunca se vuelve a mostrar.
            </p>
          </div>
          <span
            className={`text-xs font-semibold ${
              certStatus.state === 'expired'
                ? 'text-red-700'
                : certStatus.state === 'expiring'
                ? 'text-amber-700'
                : certStatus.state === 'valid'
                ? 'text-emerald-700'
                : 'text-slate-500'
            }`}
          >
            {certStatus.label}
          </span>
        </div>

        {certificate && (
          <div className="mt-4 grid grid-cols-1 gap-3 rounded-md border border-slate-200 bg-slate-50 p-3.5 text-xs sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <div className="text-[11px] text-slate-500">Titular</div>
              <div className="mt-0.5 font-medium text-slate-900">{certificate.subjectName}</div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Entidad certificadora</div>
              <div className="mt-0.5 font-medium text-slate-800">{certificate.issuerName}</div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Vigencia</div>
              <div className="mt-0.5 font-mono tabular-nums text-slate-800">
                {new Date(certificate.validFrom).toLocaleDateString('es-EC')} –{' '}
                {new Date(certificate.validTo).toLocaleDateString('es-EC')}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Archivo</div>
              <div className="mt-0.5 truncate font-mono text-slate-700">{certificate.fileName}</div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Clave guardada</div>
              <div className="mt-0.5 font-mono text-slate-800">
                {certificate.hasStoredCredential ? '••••••••••' : 'Pendiente de cargar'}
              </div>
            </div>
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <input
            ref={p12InputRef}
            type="file"
            accept=".p12,.pfx"
            onChange={(e) => {
              setP12File(e.target.files?.[0] || null);
              setP12Error('');
              setP12Success('');
            }}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => p12InputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Upload className="h-3.5 w-3.5" />
            {p12File ? p12File.name : certificate ? 'Reemplazar .p12' : 'Subir archivo .p12'}
          </button>

          {p12File && (
            <>
              <input
                type="password"
                value={p12Password}
                onChange={(e) => setP12Password(e.target.value)}
                placeholder="Contraseña del .p12"
                className="w-48 rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-fiscal-700 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleValidateP12}
                disabled={p12Checking}
                className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-fiscal-800 disabled:opacity-60"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                {p12Checking ? 'Guardando...' : 'Validar y guardar oculta'}
              </button>
            </>
          )}

          {certificate?.hasStoredCredential && !p12File && (
            <button
              type="button"
              onClick={handleTestStoredP12}
              disabled={p12Testing}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />
              {p12Testing ? 'Verificando...' : 'Probar autenticación'}
            </button>
          )}

          {certificate && (
            <button
              type="button"
              onClick={handleRemoveP12}
              className="text-xs font-medium text-red-600 hover:underline ml-auto"
            >
              Quitar certificado
            </button>
          )}
        </div>

        {p12Error && (
          <div className="mt-2.5 flex items-center gap-1.5 text-xs text-red-700">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            {p12Error}
          </div>
        )}
        {p12Success && (
          <div className="mt-2.5 flex items-center gap-1.5 text-xs text-emerald-700">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            {p12Success}
          </div>
        )}
      </section>

      <EnterpriseAdminPanel issuer={issuer} />

      {/* Cloud backup & restore */}
      <section className="rounded-lg border border-slate-200 bg-white p-5">
        <h2 className="text-sm font-semibold text-slate-900">Respaldo y migración de datos</h2>
        <p className="mt-1 text-xs text-slate-500">
          Los comprobantes y catálogos de este RUC se guardan aislados en tu cuenta. Importa tus
          ventas históricas desde otro sistema o descarga un respaldo JSON.
        </p>
        {feedback && <p className="mt-2 text-xs font-medium text-fiscal-700">{feedback}</p>}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenSalesImport}
            className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-fiscal-800"
          >
            <Upload className="h-3.5 w-3.5" />
            Importar ventas (XML / Excel / CSV)
          </button>
          <button
            type="button"
            onClick={onExportBackup}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Exportar respaldo JSON
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json"
            onChange={handleImportFile}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Upload className="h-3.5 w-3.5" />
            Importar respaldo JSON
          </button>

          {confirmReset ? (
            <div className="inline-flex items-center gap-2 pl-2">
              <span className="text-xs text-red-700">¿Restaurar datos de ejemplo?</span>
              <button
                type="button"
                onClick={() => {
                  onResetSampleData();
                  setConfirmReset(false);
                  setFeedback('Datos de ejemplo restaurados.');
                  setTimeout(() => setFeedback(''), 2500);
                }}
                className="rounded-md bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700"
              >
                Sí, restaurar
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="rounded-md border border-slate-200 px-3 py-1.5 text-xs text-slate-600"
              >
                Cancelar
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Restaurar modelo SRI de ejemplo
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
