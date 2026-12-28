import { ChangeEvent, FormEvent, useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCheck,
  CheckCircle2,
  Copy,
  FileText,
  Landmark,
  LifeBuoy,
  Loader2,
  Send,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  BillingCycle,
  PLAN_ADDON_PRICES,
  PLAN_CATALOG,
  PLAN_ORDER,
  PlanId,
  computeSuggestedPrice,
} from '../types/plans';
import {
  SupportTicketItem,
  cancelMySupportTicketApi,
  createPaymentActivationRequestApi,
  createSupportTicketApi,
  listMySupportTicketsApi,
} from '../utils/cloudApi';
import {
  getReadTicketVersions,
  hasBankDetailsText,
  isTicketUnreadForUser,
  markAllTicketsRead,
  markTicketRead,
} from '../utils/supportReadState';

export type SupportModalTab = 'activate' | 'new' | 'list';

interface SupportTicketModalProps {
  ruc: string;
  razonSocial: string;
  email: string;
  readScope?: string;
  defaultCategory?: SupportTicketItem['categoria'];
  defaultSubject?: string;
  defaultTab?: SupportModalTab;
  defaultPlanId?: PlanId;
  onTicketsChanged?: () => void;
  onReadStateChange?: () => void;
  onClose: () => void;
}

const CATEGORY_LABELS: Record<SupportTicketItem['categoria'], string> = {
  SOLICITUD_CUENTA: 'Solicitud de cuenta bancaria para pago',
  PAGO_PLAN: 'Pago / Habilitación de plan',
  FACTURACION_SRI: 'Facturación electrónica / SRI',
  ACCESO: 'Acceso / Contraseña / Firma .p12',
  FALLO_SISTEMA: 'Fallo o error elemental del sistema',
  CONSULTA: 'Consulta general',
};

const STATUS_LABELS: Record<SupportTicketItem['estado'], { label: string; cls: string }> = {
  ABIERTO: { label: 'Abierto', cls: 'text-amber-700 bg-amber-50 border-amber-200' },
  EN_PROCESO: { label: 'En atención', cls: 'text-blue-700 bg-blue-50 border-blue-200' },
  RESUELTO: { label: 'Resuelto', cls: 'text-emerald-700 bg-emerald-50 border-emerald-200' },
  CANCELADO: { label: 'Cancelado', cls: 'text-slate-600 bg-slate-100 border-slate-300' },
};

const ALLOWED_FILE_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/pdf',
]);
const MAX_FILE_BYTES = 3 * 1024 * 1024; // 3 MB

export function SupportTicketModal({
  ruc,
  razonSocial,
  email,
  readScope,
  defaultCategory = 'FALLO_SISTEMA',
  defaultSubject = '',
  defaultTab,
  defaultPlanId = 'FACTURACION',
  onTicketsChanged,
  onReadStateChange,
  onClose,
}: SupportTicketModalProps) {
  const effectiveReadScope = (readScope || email || ruc || 'default').trim().toLowerCase();
  const initialTab: SupportModalTab =
    defaultTab ?? (defaultCategory === 'PAGO_PLAN' ? 'activate' : 'new');

  const [tab, setTab] = useState<SupportModalTab>(initialTab);
  const [contactoEmail, setContactoEmail] = useState(email);

  // Payment proof / activation request state
  const [planId, setPlanId] = useState<PlanId>(defaultPlanId);
  const [cicloFacturacion, setCicloFacturacion] = useState<BillingCycle>('MENSUAL');
  const [addonInventarios, setAddonInventarios] = useState(false);
  const [addonContabilidad, setAddonContabilidad] = useState(false);
  const suggestedAmount = useMemo(
    () =>
      computeSuggestedPrice({
        planId,
        cicloFacturacion,
        addonInventarios,
        addonContabilidad,
      }),
    [planId, cicloFacturacion, addonInventarios, addonContabilidad]
  );
  const [montoReportado, setMontoReportado] = useState<string>(suggestedAmount.toFixed(2));
  const [referencia, setReferencia] = useState('');
  const [notaPago, setNotaPago] = useState('');
  const [proofFile, setProofFile] = useState<{
    fileName: string;
    mimeType: string;
    dataUrl: string;
    sizeBytes: number;
  } | null>(null);

  // Standard support ticket state
  const [categoria, setCategoria] = useState<SupportTicketItem['categoria']>(defaultCategory);
  const [prioridad, setPrioridad] = useState<SupportTicketItem['prioridad']>(
    defaultCategory === 'PAGO_PLAN' ? 'ALTA' : 'MEDIA'
  );
  const [asunto, setAsunto] = useState(defaultSubject);
  const [descripcion, setDescripcion] = useState('');

  // Shared state
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [tickets, setTickets] = useState<SupportTicketItem[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [cancelConfirmId, setCancelConfirmId] = useState<number | null>(null);
  const [cancelingTicketId, setCancelingTicketId] = useState<number | null>(null);
  const [readMap, setReadMap] = useState<Record<number, string>>(() =>
    getReadTicketVersions(effectiveReadScope)
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const unreadCount = useMemo(
    () => tickets.filter((t) => isTicketUnreadForUser(t, readMap)).length,
    [tickets, readMap]
  );

  const latestBankNotification = useMemo(
    () =>
      tickets.find(
        (t) =>
          Boolean(t.respuestaSoporte?.trim()) &&
          (t.categoria === 'SOLICITUD_CUENTA' || hasBankDetailsText(t.respuestaSoporte))
      ) ?? null,
    [tickets]
  );

  const handleCopyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      setTimeout(() => setCopiedId((curr) => (curr === key ? null : curr)), 2000);
    } catch {
      // Ignore clipboard failures in restricted iframes
    }
  };

  const handleMarkRead = (ticket: SupportTicketItem) => {
    const next = markTicketRead(effectiveReadScope, ticket.id, ticket.updatedAt);
    setReadMap(next);
    onReadStateChange?.();
  };

  const handleMarkAllRead = () => {
    const next = markAllTicketsRead(effectiveReadScope, tickets);
    setReadMap(next);
    onReadStateChange?.();
  };

  const handleRequestBankAccounts = () => {
    setError('');
    setSuccessMsg('');
    setCategoria('SOLICITUD_CUENTA');
    setPrioridad('ALTA');
    setAsunto('Solicitud de cuentas bancarias para pago de plan');
    setDescripcion(
      `Solicito las cuentas bancarias disponibles para transferir y validar el ${PLAN_CATALOG[planId].nombre} (${cicloFacturacion === 'ANUAL' ? 'Pago anual' : 'Pago mensual'} · $${suggestedAmount.toFixed(2)} USD, IVA incluido).`
    );
    setTab('new');
  };

  const handleCancelTicket = async (ticketId: number) => {
    setError('');
    setCancelingTicketId(ticketId);
    try {
      const updated = await cancelMySupportTicketApi(ticketId);
      setTickets((prev) =>
        prev.map((item) =>
          item.id === updated.id
            ? { ...updated, paymentMeta: updated.paymentMeta ?? item.paymentMeta }
            : item
        )
      );
      setCancelConfirmId(null);
      setSuccessMsg(`Solicitud #${updated.id} cancelada correctamente.`);
      onTicketsChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cancelar la solicitud.');
    } finally {
      setCancelingTicketId(null);
    }
  };

  const loadTickets = async () => {
    setLoadingList(true);
    try {
      const items = await listMySupportTicketsApi();
      setTickets(items);
    } catch {
      // Ignore silently on initial fetch
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => {
    void loadTickets();
  }, []);

  const handlePlanChange = (
    nextPlan: PlanId,
    nextCiclo: BillingCycle,
    nextInv: boolean,
    nextCont: boolean
  ) => {
    setPlanId(nextPlan);
    setCicloFacturacion(nextCiclo);
    setAddonInventarios(nextInv);
    setAddonContabilidad(nextCont);
    const total = computeSuggestedPrice({
      planId: nextPlan,
      cicloFacturacion: nextCiclo,
      addonInventarios: nextInv,
      addonContabilidad: nextCont,
    });
    setMontoReportado(total.toFixed(2));
  };

  const compressImageFileToJpeg = (file: File): Promise<{ dataUrl: string; sizeBytes: number } | null> =>
    new Promise((resolve) => {
      const objectUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 1400;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            if (width >= height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, width);
          canvas.height = Math.max(1, height);
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            URL.revokeObjectURL(objectUrl);
            resolve(null);
            return;
          }
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
          const approxBytes = Math.round(((dataUrl.length - dataUrl.indexOf(',') - 1) * 3) / 4);
          URL.revokeObjectURL(objectUrl);
          resolve({ dataUrl, sizeBytes: approxBytes });
        } catch {
          URL.revokeObjectURL(objectUrl);
          resolve(null);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        resolve(null);
      };
      img.src = objectUrl;
    });

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    setError('');
    const file = e.target.files?.[0];
    if (!file) return;
    let rawType = (file.type || '').toLowerCase().trim();
    if (rawType === 'image/jpg' || rawType === 'image/pjpeg') rawType = 'image/jpeg';
    if (rawType === 'image/x-png') rawType = 'image/png';
    if (!rawType) {
      const lowerName = file.name.toLowerCase();
      if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) rawType = 'image/jpeg';
      else if (lowerName.endsWith('.png')) rawType = 'image/png';
      else if (lowerName.endsWith('.webp')) rawType = 'image/webp';
      else if (lowerName.endsWith('.pdf')) rawType = 'application/pdf';
    }
    if (!ALLOWED_FILE_TYPES.has(rawType)) {
      setError('Solo se permiten imágenes JPG, PNG, WebP o archivos PDF.');
      e.target.value = '';
      return;
    }

    if (rawType === 'application/pdf') {
      if (file.size > MAX_FILE_BYTES) {
        setError('El PDF supera el máximo permitido de 3 MB.');
        e.target.value = '';
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result !== 'string') {
          setError('No se pudo leer el archivo PDF.');
          return;
        }
        setProofFile({
          fileName: file.name,
          mimeType: 'application/pdf',
          dataUrl: reader.result.replace(/^data:application\/octet-stream;base64,/i, 'data:application/pdf;base64,'),
          sizeBytes: file.size,
        });
      };
      reader.onerror = () => setError('No se pudo leer el archivo PDF.');
      reader.readAsDataURL(file);
      return;
    }

    // Auto-compress photos so WhatsApp/Android images always upload fast and pass strict validation
    const compressed = await compressImageFileToJpeg(file);
    if (compressed && compressed.dataUrl.startsWith('data:image/jpeg;base64,')) {
      setProofFile({
        fileName: file.name.replace(/\.[^.]+$/, '') + '.jpg',
        mimeType: 'image/jpeg',
        dataUrl: compressed.dataUrl,
        sizeBytes: compressed.sizeBytes,
      });
      return;
    }

    if (file.size > MAX_FILE_BYTES) {
      setError('La imagen supera el máximo permitido de 3 MB.');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        setError('No se pudo leer la imagen seleccionada.');
        return;
      }
      setProofFile({
        fileName: file.name,
        mimeType: rawType,
        dataUrl: reader.result.replace(
          /^data:application\/octet-stream;base64,/i,
          `data:${rawType};base64,`
        ),
        sizeBytes: file.size,
      });
    };
    reader.onerror = () => setError('No se pudo leer la imagen seleccionada.');
    reader.readAsDataURL(file);
  };

  const handleActivationSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    if (referencia.trim().length < 3) {
      setError('Ingresa el número de comprobante o referencia de transferencia (mín. 3 caracteres).');
      return;
    }
    if (!proofFile) {
      setError('Adjunta la foto o PDF del comprobante de pago para solicitar la habilitación.');
      return;
    }
    setSubmitting(true);
    try {
      const parsedMonto = Number(montoReportado);
      const created = await createPaymentActivationRequestApi({
        ruc,
        razonSocial,
        contactoEmail,
        planId,
        cicloFacturacion,
        addonInventarios,
        addonContabilidad,
        referencia: referencia.trim(),
        montoReportado: Number.isFinite(parsedMonto) && parsedMonto >= 0 ? parsedMonto : suggestedAmount,
        nota: notaPago.trim() || undefined,
        proof: {
          fileName: proofFile.fileName,
          mimeType: proofFile.mimeType,
          dataUrl: proofFile.dataUrl,
        },
      });
      setTickets((prev) => [created, ...prev]);
      setSuccessMsg(
        `Solicitud de habilitación #${created.id} enviada con tu comprobante. Verificaremos el pago y habilitaremos tu ${PLAN_CATALOG[planId].nombre} (${cicloFacturacion === 'ANUAL' ? 'anual · 365 días' : 'mensual · 30 días'}).`
      );
      setReferencia('');
      setNotaPago('');
      setProofFile(null);
      setTab('list');
      onTicketsChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo enviar la solicitud.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSupportSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    setSubmitting(true);
    try {
      const created = await createSupportTicketApi({
        ruc,
        razonSocial,
        contactoEmail,
        categoria,
        prioridad,
        asunto,
        descripcion,
      });
      setTickets((prev) => [created, ...prev]);
      setSuccessMsg(`Solicitud #${created.id} enviada. El equipo de soporte la revisará pronto.`);
      setAsunto('');
      setDescripcion('');
      setTab('list');
      onTicketsChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo enviar la solicitud.');
    } finally {
      setSubmitting(false);
    }
  };

  const selectedPlanDef = PLAN_CATALOG[planId];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-fiscal-50 text-fiscal-700">
              <LifeBuoy className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Planes, Pagos y Servicio Técnico
              </h2>
              <p className="text-[11px] text-slate-500">
                {ruc ? `RUC ${ruc} · ` : ''}
                {razonSocial || email}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Cerrar ventana"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex overflow-x-auto border-b border-slate-200 bg-slate-50 px-3 pt-2 sm:px-5">
          <button
            type="button"
            onClick={() => {
              setError('');
              setSuccessMsg('');
              setTab('activate');
            }}
            className={`shrink-0 border-b-2 px-2.5 py-2 text-xs font-semibold transition-colors sm:px-3 ${
              tab === 'activate'
                ? 'border-fiscal-700 text-fiscal-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <span className="sm:hidden">Comprobante</span>
            <span className="hidden sm:inline">Subir comprobante / Habilitar</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setError('');
              setSuccessMsg('');
              setTab('new');
            }}
            className={`shrink-0 border-b-2 px-2.5 py-2 text-xs font-semibold transition-colors sm:px-3 ${
              tab === 'new'
                ? 'border-fiscal-700 text-fiscal-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            Soporte
          </button>
          <button
            type="button"
            onClick={() => {
              setError('');
              setSuccessMsg('');
              setTab('list');
              void loadTickets();
            }}
            className={`inline-flex shrink-0 items-center gap-1.5 border-b-2 px-2.5 py-2 text-xs font-semibold transition-colors sm:px-3 ${
              tab === 'list'
                ? 'border-fiscal-700 text-fiscal-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <span>Bandeja ({tickets.length})</span>
            {unreadCount > 0 && (
              <span className="rounded-full bg-red-600 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                {unreadCount}
              </span>
            )}
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {tab === 'activate' ? (
            <form onSubmit={handleActivationSubmit} className="space-y-4">
              <div className="space-y-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2.5 text-xs text-blue-900">
                <p>
                  <span className="font-semibold">Todos los planes incluyen IVA.</span> Para comprar
                  o validar tu plan, solicita las cuentas bancarias en{' '}
                  <span className="font-semibold">Soporte Técnico</span> antes de transferir. Luego
                  sube tu comprobante y activaremos tu plan por{' '}
                  {cicloFacturacion === 'ANUAL' ? '12 meses (365 días)' : '30 días'}.
                </p>
                <button
                  type="button"
                  onClick={handleRequestBankAccounts}
                  className="inline-flex items-center gap-1.5 rounded-md border border-blue-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-blue-800 hover:bg-blue-100"
                >
                  <Landmark className="h-3.5 w-3.5" />
                  Solicitar cuentas bancarias en Soporte Técnico
                </button>
              </div>

              {latestBankNotification && (
                <div className="space-y-1.5 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-950">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-bold text-emerald-900">
                      <Landmark className="h-3.5 w-3.5" />
                      Cuentas bancarias enviadas por Soporte (#{latestBankNotification.id})
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopyText(
                          `bank_top_${latestBankNotification.id}`,
                          latestBankNotification.respuestaSoporte
                        )
                      }
                      className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-emerald-800 hover:bg-emerald-100"
                    >
                      {copiedId === `bank_top_${latestBankNotification.id}` ? (
                        <Check className="h-3 w-3" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      {copiedId === `bank_top_${latestBankNotification.id}` ? 'Copiado' : 'Copiar datos'}
                    </button>
                  </div>
                  <p className="whitespace-pre-line text-[11px] leading-relaxed text-emerald-900">
                    {latestBankNotification.respuestaSoporte}
                  </p>
                </div>
              )}

              {successMsg && (
                <div className="flex items-start gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-800">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                  <span>{successMsg}</span>
                </div>
              )}
              {error && (
                <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {error}
                </div>
              )}

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Modalidad de pago
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      handlePlanChange(planId, 'MENSUAL', addonInventarios, addonContabilidad)
                    }
                    className={`rounded-lg border px-3 py-2 text-center text-xs font-semibold transition-colors ${
                      cicloFacturacion === 'MENSUAL'
                        ? 'border-fiscal-600 bg-fiscal-50 text-fiscal-800'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    Mensual (30 días)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handlePlanChange(planId, 'ANUAL', addonInventarios, addonContabilidad)
                    }
                    className={`rounded-lg border px-3 py-2 text-center text-xs font-semibold transition-colors ${
                      cicloFacturacion === 'ANUAL'
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    Anual (365 días · ahorra 2 meses)
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Plan que deseas habilitar
                </label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {PLAN_ORDER.map((pid) => {
                    const def = PLAN_CATALOG[pid];
                    const selected = planId === pid;
                    return (
                      <button
                        key={pid}
                        type="button"
                        onClick={() =>
                          handlePlanChange(pid, cicloFacturacion, addonInventarios, addonContabilidad)
                        }
                        className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                          selected
                            ? 'border-fiscal-600 bg-fiscal-50'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-900">{def.nombreCorto}</span>
                          <span className="text-xs font-semibold tabular-nums text-fiscal-700">
                            {cicloFacturacion === 'ANUAL'
                              ? `$${def.precioAnual}/año`
                              : `$${def.precioMensual}/mes`}
                            <span className="ml-1 text-[10px] font-medium text-emerald-700">
                              IVA incl.
                            </span>
                          </span>
                        </div>
                        <p className="mt-0.5 line-clamp-1 text-[10px] text-slate-500">
                          {def.idealPara}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {(!selectedPlanDef.defaultModules.inventarios ||
                !selectedPlanDef.defaultModules.contabilidad) && (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {!selectedPlanDef.defaultModules.inventarios && (
                    <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs">
                      <input
                        type="checkbox"
                        checked={addonInventarios}
                        onChange={(e) =>
                          handlePlanChange(
                            planId,
                            cicloFacturacion,
                            e.target.checked,
                            addonContabilidad
                          )
                        }
                        className="h-4 w-4 rounded border-slate-300 text-fiscal-700"
                      />
                      <div>
                        <div className="font-semibold text-slate-800">Add-on Inventarios</div>
                        <div className="text-[10px] text-slate-500">
                          {cicloFacturacion === 'ANUAL'
                            ? `+$${PLAN_ADDON_PRICES.inventarios * 10}/año`
                            : `+$${PLAN_ADDON_PRICES.inventarios}/mes`}
                        </div>
                      </div>
                    </label>
                  )}
                  {!selectedPlanDef.defaultModules.contabilidad && (
                    <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs">
                      <input
                        type="checkbox"
                        checked={addonContabilidad}
                        onChange={(e) =>
                          handlePlanChange(
                            planId,
                            cicloFacturacion,
                            addonInventarios,
                            e.target.checked
                          )
                        }
                        className="h-4 w-4 rounded border-slate-300 text-fiscal-700"
                      />
                      <div>
                        <div className="font-semibold text-slate-800">Contabilidad NIIF</div>
                        <div className="text-[10px] text-slate-500">
                          {cicloFacturacion === 'ANUAL'
                            ? `+$${PLAN_ADDON_PRICES.contabilidad * 10}/año`
                            : `+$${PLAN_ADDON_PRICES.contabilidad}/mes`}
                        </div>
                      </div>
                    </label>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    N.° comprobante / referencia
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={100}
                    value={referencia}
                    onChange={(e) => setReferencia(e.target.value)}
                    placeholder="Ej: 482910384 / Depósito Pichincha"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-fiscal-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Monto pagado (USD)
                  </label>
                  <input
                    type="number"
                    required
                    min="0"
                    step="0.01"
                    value={montoReportado}
                    onChange={(e) => setMontoReportado(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs tabular-nums focus:border-fiscal-600 focus:outline-none"
                  />
                  <div className="mt-0.5 text-[10px] text-slate-500">
                    Tarifa sugerida: ${suggestedAmount.toFixed(2)} USD/
                    {cicloFacturacion === 'ANUAL' ? 'año' : 'mes'} ·{' '}
                    <span className="font-semibold text-emerald-700">IVA incluido</span>
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Comprobante de pago (JPG, PNG, WebP o PDF · máx. 3 MB)
                </label>
                <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border-2 border-dashed border-slate-300 bg-slate-50 px-4 py-4 text-center text-xs text-slate-600 transition-colors hover:border-fiscal-500 hover:bg-fiscal-50/40">
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,application/pdf"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  {proofFile ? (
                    <div className="flex items-center gap-2 text-emerald-700">
                      <FileText className="h-4 w-4 shrink-0" />
                      <span className="truncate font-semibold">{proofFile.fileName}</span>
                      <span className="text-[10px] text-slate-500">
                        ({(proofFile.sizeBytes / 1024).toFixed(0)} KB)
                      </span>
                    </div>
                  ) : (
                    <>
                      <Upload className="h-4 w-4 text-slate-400" />
                      <span>Haz clic para subir tu comprobante de transferencia o depósito</span>
                    </>
                  )}
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Correo de notificación
                  </label>
                  <input
                    type="email"
                    required
                    value={contactoEmail}
                    onChange={(e) => setContactoEmail(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-fiscal-600 focus:outline-none"
                    placeholder="tucorreo@empresa.com"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Nota adicional (opcional)
                  </label>
                  <input
                    type="text"
                    maxLength={400}
                    value={notaPago}
                    onChange={(e) => setNotaPago(e.target.value)}
                    placeholder="Ej: Pago desde Banco Guayaquil"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-fiscal-600 focus:outline-none"
                  />
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-md border border-red-300 bg-red-50 px-3 py-2.5 text-xs font-medium text-red-800"
                >
                  {error}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-md border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cerrar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-fiscal-800 disabled:opacity-60"
                >
                  {submitting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  {submitting ? 'Enviando comprobante...' : 'Enviar solicitud de habilitación'}
                </button>
              </div>
            </form>
          ) : tab === 'new' ? (
            <form onSubmit={handleSupportSubmit} className="space-y-3.5">
              {successMsg && (
                <div className="flex items-start gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-800">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                  <span>{successMsg}</span>
                </div>
              )}
              {error && (
                <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {error}
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Categoría</label>
                  <select
                    value={categoria}
                    onChange={(e) => setCategoria(e.target.value as SupportTicketItem['categoria'])}
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs focus:border-fiscal-600 focus:outline-none"
                  >
                    {Object.entries(CATEGORY_LABELS).map(([val, label]) => (
                      <option key={val} value={val}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Prioridad</label>
                  <select
                    value={prioridad}
                    onChange={(e) => setPrioridad(e.target.value as SupportTicketItem['prioridad'])}
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs focus:border-fiscal-600 focus:outline-none"
                  >
                    <option value="BAJA">Baja</option>
                    <option value="MEDIA">Media</option>
                    <option value="ALTA">Alta (urgente)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Correo de respuesta
                </label>
                <input
                  type="email"
                  required
                  value={contactoEmail}
                  onChange={(e) => setContactoEmail(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-fiscal-600 focus:outline-none"
                  placeholder="tucorreo@empresa.com"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Asunto</label>
                <input
                  type="text"
                  required
                  minLength={4}
                  maxLength={180}
                  value={asunto}
                  onChange={(e) => setAsunto(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-fiscal-600 focus:outline-none"
                  placeholder="Ej: Error al sincronizar compras / Consulta sobre módulos"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Detalle del problema o consulta
                </label>
                <textarea
                  required
                  minLength={8}
                  maxLength={2000}
                  rows={4}
                  value={descripcion}
                  onChange={(e) => setDescripcion(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-fiscal-600 focus:outline-none"
                  placeholder="Describe qué ocurrió para ayudarte rápidamente."
                />
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-md border border-red-300 bg-red-50 px-3 py-2.5 text-xs font-medium text-red-800"
                >
                  {error}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-md border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cerrar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-fiscal-800 disabled:opacity-60"
                >
                  {submitting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  Enviar solicitud
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-3">
              {successMsg && (
                <div className="flex items-start gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-800">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                  <span>{successMsg}</span>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-slate-600">
                  Bandeja de notificaciones, cuentas y soluciones
                  {unreadCount > 0 ? ` · ${unreadCount} sin leer` : ''}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={handleMarkAllRead}
                      className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                    >
                      <CheckCheck className="h-3 w-3" />
                      Marcar todas como leídas
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void loadTickets()}
                    className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                  >
                    Actualizar
                  </button>
                </div>
              </div>
              {error && (
                <div
                  role="alert"
                  className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-800"
                >
                  {error}
                </div>
              )}
              {loadingList ? (
                <div className="flex items-center justify-center py-10 text-xs text-slate-500">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Cargando solicitudes...
                </div>
              ) : tickets.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  Aún no has enviado solicitudes ni recibido notificaciones de soporte técnico.
                </div>
              ) : (
                tickets.map((t) => {
                  const st = STATUS_LABELS[t.estado] ?? STATUS_LABELS.ABIERTO;
                  const canCancel = t.estado === 'ABIERTO' || t.estado === 'EN_PROCESO';
                  const hasNotification =
                    Boolean(t.respuestaSoporte?.trim()) ||
                    t.estado === 'RESUELTO' ||
                    t.estado === 'CANCELADO';
                  const isUnread = isTicketUnreadForUser(t, readMap);
                  const isBankMsg =
                    t.categoria === 'SOLICITUD_CUENTA' || hasBankDetailsText(t.respuestaSoporte);
                  return (
                    <div
                      key={t.id}
                      className={`rounded-lg border p-3.5 transition-colors ${
                        isUnread
                          ? 'border-emerald-300 bg-emerald-50/40'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span className="font-mono text-[11px] text-slate-400">#{t.id}</span>{' '}
                          <span className="text-xs font-semibold text-slate-900">{t.asunto}</span>
                          {isUnread ? (
                            <span className="ml-1.5 inline-block rounded-full bg-emerald-600 px-1.5 py-0.5 text-[9px] font-bold uppercase text-white">
                              No leída
                            </span>
                          ) : hasNotification ? (
                            <span className="ml-1.5 inline-block rounded-full bg-slate-200 px-1.5 py-0.5 text-[9px] font-semibold text-slate-600">
                              Leída
                            </span>
                          ) : null}
                        </div>
                        <span
                          className={`shrink-0 rounded border px-2 py-0.5 text-[10px] font-semibold ${st.cls}`}
                        >
                          {st.label}
                        </span>
                      </div>
                      <p className="mt-1 whitespace-pre-line text-xs text-slate-600">
                        {t.descripcion}
                      </p>
                      {t.paymentMeta && (
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <span
                            className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${
                              t.paymentMeta.cicloFacturacion === 'ANUAL'
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                : 'border-slate-200 bg-slate-50 text-slate-700'
                            }`}
                          >
                            {t.paymentMeta.cicloFacturacion === 'ANUAL' ? 'Anual (365 d)' : 'Mensual (30 d)'}
                          </span>
                          {t.paymentMeta.hasProof && (
                            <div className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-700">
                              <FileText className="h-3 w-3" />
                              Comprobante adjunto: {t.paymentMeta.proofFileName || 'archivo'}
                            </div>
                          )}
                        </div>
                      )}
                      {t.respuestaSoporte && (
                        <div className="mt-2 rounded-md border border-fiscal-200 bg-fiscal-50 px-3 py-2 text-xs text-fiscal-900">
                          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold">
                              {isBankMsg
                                ? 'Cuentas bancarias enviadas por Soporte:'
                                : 'Respuesta / Solución soporte:'}
                            </span>
                            {isBankMsg && (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleCopyText(`reply_${t.id}`, t.respuestaSoporte)
                                }
                                className="inline-flex items-center gap-1 rounded border border-fiscal-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-fiscal-800 hover:bg-fiscal-100"
                              >
                                {copiedId === `reply_${t.id}` ? (
                                  <Check className="h-3 w-3" />
                                ) : (
                                  <Copy className="h-3 w-3" />
                                )}
                                {copiedId === `reply_${t.id}` ? 'Copiado' : 'Copiar'}
                              </button>
                            )}
                          </div>
                          <div className="whitespace-pre-line">{t.respuestaSoporte}</div>
                        </div>
                      )}
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                        <div className="text-[10px] text-slate-400">
                          {CATEGORY_LABELS[t.categoria] ?? t.categoria} ·{' '}
                          {new Date(t.createdAt).toLocaleDateString('es-EC', {
                            day: '2-digit',
                            month: '2-digit',
                            year: 'numeric',
                          })}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {isUnread && (
                            <button
                              type="button"
                              onClick={() => handleMarkRead(t)}
                              className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-emerald-700 hover:bg-emerald-50"
                            >
                              <Check className="h-3 w-3" />
                              Marcar como leída
                            </button>
                          )}
                          {canCancel && (
                            <>
                              {cancelConfirmId === t.id ? (
                                <>
                                  <span className="text-[10px] font-medium text-red-700">
                                    ¿Cancelar?
                                  </span>
                                  <button
                                    type="button"
                                    disabled={cancelingTicketId === t.id}
                                    onClick={() => void handleCancelTicket(t.id)}
                                    className="inline-flex items-center gap-1 rounded border border-red-300 bg-red-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                                  >
                                    {cancelingTicketId === t.id && (
                                      <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                    )}
                                    Sí, cancelar
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setCancelConfirmId(null)}
                                    className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-50"
                                  >
                                    No
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setCancelConfirmId(t.id)}
                                  className="inline-flex items-center gap-1 rounded border border-red-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-red-600 hover:bg-red-50"
                                >
                                  <XCircle className="h-3 w-3" />
                                  Cancelar solicitud
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
