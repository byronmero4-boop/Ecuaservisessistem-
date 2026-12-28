import { FormEvent, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, FileText, Loader2, Search, X } from 'lucide-react';
import type { ComprobanteRecibido, TipoComprobanteRecibido } from '../types/sri';
import { formatMoney, round2, todayISO } from '../utils/sri';
import { lookupIdentificacionApi } from '../utils/cloudApi';
import { CREDITO_TRIBUTARIO_SUSTENTOS } from '../utils/sriTax';

interface PhysicalDocModalProps {
  open: boolean;
  issuerRuc: string;
  initialDoc?: ComprobanteRecibido | null;
  defaultOrigin?: 'FISICO' | 'DIGITAL';
  onClose: () => void;
  onSave: (record: ComprobanteRecibido) => { added: number; updated?: number; duplicates: number };
  onUpdate?: (record: ComprobanteRecibido) => void;
}

type PurchaseDocType = Exclude<TipoComprobanteRecibido, '07'>;

const DOC_TYPE_OPTIONS: { code: PurchaseDocType; label: string; hint: string }[] = [
  { code: '01', label: '01 · Factura', hint: 'Preimpresa (imprenta) o electrónica (con o sin IVA)' },
  { code: '02', label: '02 · Nota de venta (RIMPE)', hint: 'RIMPE Negocio Popular / preimpresa (no desglosa IVA)' },
  { code: '03', label: '03 · Liquidación de compra', hint: 'Liquidación física o electrónica de bienes o servicios' },
  { code: '04', label: '04 · Nota de crédito', hint: 'Nota de crédito de proveedor (resta del total de compras)' },
  { code: '05', label: '05 · Nota de débito', hint: 'Nota de débito de proveedor (suma al total de compras)' },
];

const SUSTENTO_OPTIONS: { code: string; label: string }[] = [
  { code: '01', label: '01 · Crédito tributario para declaración de IVA' },
  { code: '02', label: '02 · Costo o gasto para declaración de IR (sin crédito IVA)' },
  { code: '03', label: '03 · Activo fijo — Crédito tributario para IVA' },
  { code: '04', label: '04 · Activo fijo — Costo o gasto para IR (sin crédito IVA)' },
  { code: '06', label: '06 · Inventario — Crédito tributario para IVA' },
  { code: '07', label: '07 · Inventario — Costo o gasto para IR (sin crédito IVA)' },
  { code: '00', label: '00 · Casos especiales / No sustenta crédito IVA' },
];

const FORMA_PAGO_OPTIONS: { code: string; label: string }[] = [
  { code: '01', label: '01 · Efectivo / sin utilización del sist. financiero' },
  { code: '20', label: '20 · Transferencia / otros con sist. financiero' },
  { code: '16', label: '16 · Tarjeta de débito' },
  { code: '19', label: '19 · Tarjeta de crédito' },
];

function parseMoney(raw: string): number {
  const normalized = raw.replace(',', '.').replace(/[^0-9.]/g, '');
  const n = Number(normalized);
  return Number.isFinite(n) && n >= 0 ? round2(n) : 0;
}

function splitSerie(num: string): { estab: string; ptoEmi: string; secuencial: string } {
  const parts = String(num || '').split('-');
  if (parts.length === 3) {
    return {
      estab: parts[0].replace(/\D/g, '').padStart(3, '0').slice(0, 3),
      ptoEmi: parts[1].replace(/\D/g, '').padStart(3, '0').slice(0, 3),
      secuencial: parts[2].replace(/\D/g, '').padStart(9, '0').slice(-9),
    };
  }
  return { estab: '001', ptoEmi: '001', secuencial: '' };
}

export function PhysicalDocModal({
  open,
  issuerRuc,
  initialDoc = null,
  defaultOrigin = 'FISICO',
  onClose,
  onSave,
  onUpdate,
}: PhysicalDocModalProps) {
  const isEditing = Boolean(initialDoc);

  const [origen, setOrigen] = useState<'FISICO' | 'DIGITAL'>(defaultOrigin);
  const [tipo, setTipo] = useState<PurchaseDocType>('01');
  const [rucEmisor, setRucEmisor] = useState('');
  const [razonSocialEmisor, setRazonSocialEmisor] = useState('');
  const [estab, setEstab] = useState('001');
  const [ptoEmi, setPtoEmi] = useState('001');
  const [secuencial, setSecuencial] = useState('');
  const [numeroAutorizacion, setNumeroAutorizacion] = useState('');
  const [fechaEmision, setFechaEmision] = useState(todayISO());
  const [sustento, setSustento] = useState('01');
  const [formaPago, setFormaPago] = useState('01');
  const [base0Raw, setBase0Raw] = useState('');
  const [baseGravRaw, setBaseGravRaw] = useState('');
  const [tarifaIva, setTarifaIva] = useState<'15' | '5' | '12'>('15');
  const [ivaManualRaw, setIvaManualRaw] = useState<string | null>(null);
  const [totalNotaVentaRaw, setTotalNotaVentaRaw] = useState('');
  const [numDocModificado, setNumDocModificado] = useState('');
  const [observacion, setObservacion] = useState('');

  const [lookingUp, setLookingUp] = useState(false);
  const [lookupMsg, setLookupMsg] = useState('');
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const isNotaVenta = tipo === '02';
  const needsDocMod = tipo === '04' || tipo === '05';

  useEffect(() => {
    if (!open) return;
    setError('');
    setSuccessMsg('');
    setLookupMsg('');

    if (initialDoc) {
      const safeTipo: PurchaseDocType =
        initialDoc.tipo === '07' ? '01' : initialDoc.tipo;
      const isFis = Boolean(initialDoc.esFisico || safeTipo === '02');
      const serie = splitSerie(initialDoc.numeroComprobante);
      const hasSplit =
        initialDoc.baseIva0 !== undefined || initialDoc.baseIvaGravada !== undefined;
      const base0 = hasSplit
        ? initialDoc.baseIva0 || 0
        : initialDoc.iva > 0
          ? 0
          : initialDoc.valorSinImpuestos;
      const baseGrav = hasSplit
        ? initialDoc.baseIvaGravada || 0
        : initialDoc.iva > 0
          ? initialDoc.valorSinImpuestos
          : 0;

      setOrigen(isFis ? 'FISICO' : 'DIGITAL');
      setTipo(safeTipo);
      setRucEmisor(initialDoc.rucEmisor || '');
      setRazonSocialEmisor(initialDoc.razonSocialEmisor || '');
      setEstab(serie.estab);
      setPtoEmi(serie.ptoEmi);
      setSecuencial(serie.secuencial);
      setNumeroAutorizacion(initialDoc.numeroAutorizacion || initialDoc.claveAcceso || '');
      setFechaEmision(initialDoc.fechaEmision || todayISO());
      setSustento(initialDoc.sustentoTributario || (safeTipo === '02' ? '02' : '01'));
      setFormaPago(initialDoc.formaPago || '01');
      if (safeTipo === '02') {
        setTotalNotaVentaRaw(initialDoc.importeTotal ? initialDoc.importeTotal.toFixed(2) : '');
        setBase0Raw('');
        setBaseGravRaw('');
        setIvaManualRaw(null);
      } else {
        setBase0Raw(base0 > 0 ? base0.toFixed(2) : '');
        setBaseGravRaw(baseGrav > 0 ? baseGrav.toFixed(2) : '');
        if (baseGrav > 0 && initialDoc.iva > 0) {
          const pct = Math.round((initialDoc.iva / baseGrav) * 100);
          setTarifaIva(pct === 5 ? '5' : pct === 12 ? '12' : '15');
        } else {
          setTarifaIva('15');
        }
        setIvaManualRaw(initialDoc.iva > 0 ? initialDoc.iva.toFixed(2) : null);
        setTotalNotaVentaRaw('');
      }
      setNumDocModificado(initialDoc.numDocModificado || '');
      setObservacion(initialDoc.observacion || '');
    } else {
      setOrigen(defaultOrigin);
      setTipo('01');
      setRucEmisor('');
      setRazonSocialEmisor('');
      setEstab('001');
      setPtoEmi('001');
      setSecuencial('');
      setNumeroAutorizacion('');
      setFechaEmision(todayISO());
      setSustento('01');
      setFormaPago('01');
      setBase0Raw('');
      setBaseGravRaw('');
      setTarifaIva('15');
      setIvaManualRaw(null);
      setTotalNotaVentaRaw('');
      setNumDocModificado('');
      setObservacion('');
    }
  }, [open, initialDoc, defaultOrigin]);

  const handleChangeTipo = (next: PurchaseDocType) => {
    setTipo(next);
    setError('');
    if (next === '02') {
      setOrigen('FISICO');
      setSustento('02');
      setBaseGravRaw('');
      setIvaManualRaw(null);
    } else if (sustento === '02' && next === '01') {
      setSustento('01');
    }
  };

  const amounts = useMemo(() => {
    if (isNotaVenta) {
      const total = parseMoney(totalNotaVentaRaw);
      return {
        base0: total,
        baseGrav: 0,
        subtotal: total,
        iva: 0,
        total,
      };
    }
    const base0 = parseMoney(base0Raw);
    const baseGrav = parseMoney(baseGravRaw);
    const rate = Number(tarifaIva) / 100;
    const ivaCalc = round2(baseGrav * rate);
    const iva = ivaManualRaw !== null ? parseMoney(ivaManualRaw) : ivaCalc;
    const subtotal = round2(base0 + baseGrav);
    const total = round2(subtotal + iva);
    return { base0, baseGrav, subtotal, iva, total };
  }, [isNotaVenta, totalNotaVentaRaw, base0Raw, baseGravRaw, tarifaIva, ivaManualRaw]);

  if (!open) return null;

  const handleLookupRuc = async () => {
    const clean = rucEmisor.replace(/\D/g, '');
    if (clean.length !== 13) {
      setError('Ingresa los 13 dígitos del RUC del proveedor para consultar en el SRI.');
      return;
    }
    setLookingUp(true);
    setError('');
    setLookupMsg('');
    try {
      const res = await lookupIdentificacionApi(clean, { forceSri: true });
      if (res.found && res.razonSocial) {
        setRazonSocialEmisor(res.razonSocial.toUpperCase());
        const reg = (res.regimen || '').toUpperCase();
        if (reg.includes('NEGOCIO POPULAR') && tipo === '01') {
          setLookupMsg(
            'Proveedor en RIMPE Negocio Popular (usualmente emite Nota de venta 02).'
          );
        } else {
          setLookupMsg(
            `RUC verificado: ${res.estadoContribuyente || 'ACTIVO'}${res.regimen ? ` · ${res.regimen}` : ''}.`
          );
        }
      } else {
        setLookupMsg('No encontrado en el catastro público; escribe la razón social manualmente.');
      }
    } catch {
      setLookupMsg('No se pudo conectar con el SRI; puedes escribir la razón social manualmente.');
    } finally {
      setLookingUp(false);
    }
  };

  const resetForNext = () => {
    setSecuencial('');
    setBase0Raw('');
    setBaseGravRaw('');
    setIvaManualRaw(null);
    setTotalNotaVentaRaw('');
    setNumDocModificado('');
    setObservacion('');
    setError('');
    if (origen === 'DIGITAL') setNumeroAutorizacion('');
  };

  const submitDoc = (keepOpen: boolean) => {
    setError('');
    setSuccessMsg('');

    const cleanRuc = rucEmisor.replace(/\D/g, '');
    if (cleanRuc.length !== 13) {
      setError('El RUC del proveedor debe tener exactamente 13 dígitos.');
      return;
    }
    const cleanRazon = razonSocialEmisor.trim();
    if (cleanRazon.length < 2) {
      setError('Ingresa la razón social o nombre del proveedor.');
      return;
    }
    const cleanEstab = estab.replace(/\D/g, '').padStart(3, '0').slice(0, 3);
    const cleanPto = ptoEmi.replace(/\D/g, '').padStart(3, '0').slice(0, 3);
    const cleanSecDigits = secuencial.replace(/\D/g, '');
    if (!cleanSecDigits || Number(cleanSecDigits) <= 0) {
      setError('Ingresa el número secuencial del comprobante (ej. 123).');
      return;
    }
    const cleanSec = cleanSecDigits.padStart(9, '0').slice(-9);
    const numeroComprobante = `${cleanEstab}-${cleanPto}-${cleanSec}`;

    const cleanAuth = numeroAutorizacion.replace(/\D/g, '');
    if (origen === 'FISICO') {
      if (cleanAuth.length < 10 || cleanAuth.length > 49) {
        setError('La autorización SRI de imprenta debe tener 10 dígitos (o hasta 49).');
        return;
      }
    } else if (cleanAuth.length < 10 || cleanAuth.length > 49) {
      setError('Ingresa la clave de acceso o número de autorización electrónica (10 a 49 dígitos).');
      return;
    }

    if (!fechaEmision || !/^\d{4}-\d{2}-\d{2}$/.test(fechaEmision)) {
      setError('Selecciona una fecha de emisión válida.');
      return;
    }

    if (amounts.total <= 0) {
      setError('El monto total del comprobante debe ser mayor a $0.00.');
      return;
    }

    const receptorDigits = (issuerRuc || '').replace(/\D/g, '');
    if (receptorDigits.length !== 13) {
      setError('Configura primero el RUC de 13 dígitos de tu empresa en Configuración.');
      return;
    }

    const isFisico = origen === 'FISICO';
    const record: ComprobanteRecibido = {
      id: initialDoc?.id || `${isFisico ? 'fisico' : 'digital'}-${tipo}-${cleanRuc}-${numeroComprobante}-${Date.now()}`,
      tipo,
      rucEmisor: cleanRuc,
      razonSocialEmisor: cleanRazon.toUpperCase(),
      numeroComprobante,
      claveAcceso: cleanAuth,
      numeroAutorizacion: cleanAuth,
      esFisico: isFisico,
      fechaEmision,
      fechaAutorizacion: initialDoc?.fechaAutorizacion,
      identificacionReceptor: receptorDigits,
      valorSinImpuestos: amounts.subtotal,
      baseIva0: amounts.base0,
      baseIvaGravada: amounts.baseGrav,
      iva: amounts.iva,
      importeTotal: amounts.total,
      sustentoTributario: sustento,
      formaPago,
      ...(needsDocMod && numDocModificado.trim()
        ? { numDocModificado: numDocModificado.trim() }
        : {}),
      valorRetencionRenta: initialDoc?.valorRetencionRenta ?? 0,
      valorRetencionIva: initialDoc?.valorRetencionIva ?? 0,
      detallesRetencion: initialDoc?.detallesRetencion,
      ...(observacion.trim() ? { observacion: observacion.trim() } : {}),
      origenArchivo:
        initialDoc?.origenArchivo ||
        (isFisico ? 'Compra física manual' : 'Compra digital manual'),
      importedAt: initialDoc?.importedAt || new Date().toISOString(),
    };

    if (isEditing && onUpdate) {
      onUpdate(record);
      onClose();
      return;
    }

    const result = onSave(record);
    if (result.added === 0 && result.duplicates > 0) {
      setError(
        `Ya existe registrado el comprobante ${numeroComprobante} del proveedor ${cleanRuc}.`
      );
      return;
    }

    if (keepOpen) {
      resetForNext();
      setSuccessMsg(
        `Compra ${numeroComprobante} (${formatMoney(amounts.total)}) guardada. Puedes ingresar la siguiente.`
      );
    } else {
      onClose();
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    submitDoc(false);
  };

  const selectedDocHint = DOC_TYPE_OPTIONS.find((d) => d.code === tipo)?.hint || '';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label={isEditing ? 'Editar compra' : 'Registrar compra manual'}
    >
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-fiscal-50 text-fiscal-700">
              <FileText className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                {isEditing ? 'Editar compra registrada' : 'Registrar compra manual'}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Ingresa facturas y notas de venta preimpresas o digitales. Se incluyen automáticamente en Cruce SRI, F104 y ATS.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {successMsg && (
            <div className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {error && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}

          {/* Origin selector */}
          <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-1">
            <button
              type="button"
              onClick={() => setOrigen('FISICO')}
              className={`rounded-md px-3 py-2 text-xs font-medium transition-colors ${
                origen === 'FISICO'
                  ? 'bg-white text-fiscal-700 shadow-xs ring-1 ring-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Física / preimpresa
            </button>
            <button
              type="button"
              disabled={isNotaVenta}
              onClick={() => setOrigen('DIGITAL')}
              className={`rounded-md px-3 py-2 text-xs font-medium transition-colors disabled:opacity-45 ${
                origen === 'DIGITAL'
                  ? 'bg-white text-fiscal-700 shadow-xs ring-1 ring-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Digital / electrónica
            </button>
          </div>

          {/* Document Type & Supplier */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Tipo de comprobante *
              </label>
              <select
                value={tipo}
                onChange={(e) => handleChangeTipo(e.target.value as PurchaseDocType)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-fiscal-700 focus:outline-none"
              >
                {DOC_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-[11px] text-slate-500">{selectedDocHint}</p>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                RUC del proveedor (13 dígitos) *
              </label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={13}
                  value={rucEmisor}
                  onChange={(e) => setRucEmisor(e.target.value.replace(/\D/g, '').slice(0, 13))}
                  placeholder="0991234567001"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums focus:border-fiscal-700 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={lookingUp || rucEmisor.length !== 13}
                  onClick={() => void handleLookupRuc()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-300 bg-slate-50 px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                  title="Consultar proveedor en el SRI"
                >
                  {lookingUp ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Search className="h-3.5 w-3.5" />
                  )}
                  SRI
                </button>
              </div>
              {lookupMsg && <p className="mt-1 text-[11px] text-fiscal-700">{lookupMsg}</p>}
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Razón social / nombre proveedor *
              </label>
              <input
                type="text"
                value={razonSocialEmisor}
                onChange={(e) => setRazonSocialEmisor(e.target.value)}
                placeholder="Ej. COMERCIAL JUAN PEREZ"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs uppercase focus:border-fiscal-700 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Número de comprobante (Serie y secuencial) *
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={3}
                  value={estab}
                  onChange={(e) => setEstab(e.target.value.replace(/\D/g, '').slice(0, 3))}
                  onBlur={() => setEstab(estab.padStart(3, '0').slice(0, 3))}
                  placeholder="001"
                  className="w-16 rounded-md border border-slate-300 px-2 py-2 text-center font-mono text-xs tabular-nums focus:border-fiscal-700 focus:outline-none"
                />
                <span className="text-slate-400">-</span>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={3}
                  value={ptoEmi}
                  onChange={(e) => setPtoEmi(e.target.value.replace(/\D/g, '').slice(0, 3))}
                  onBlur={() => setPtoEmi(ptoEmi.padStart(3, '0').slice(0, 3))}
                  placeholder="001"
                  className="w-16 rounded-md border border-slate-300 px-2 py-2 text-center font-mono text-xs tabular-nums focus:border-fiscal-700 focus:outline-none"
                />
                <span className="text-slate-400">-</span>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={9}
                  value={secuencial}
                  onChange={(e) => setSecuencial(e.target.value.replace(/\D/g, '').slice(0, 9))}
                  onBlur={() => {
                    if (secuencial) setSecuencial(secuencial.padStart(9, '0').slice(-9));
                  }}
                  placeholder="000000123"
                  className="flex-1 rounded-md border border-slate-300 px-2.5 py-2 font-mono text-xs tabular-nums focus:border-fiscal-700 focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Fecha de emisión *
              </label>
              <input
                type="date"
                value={fechaEmision}
                onChange={(e) => setFechaEmision(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs focus:border-fiscal-700 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-700">
                {origen === 'FISICO'
                  ? 'N.º autorización SRI (imprenta autorizada, 10 dígitos) *'
                  : 'Clave de acceso o autorización electrónica (hasta 49 dígitos) *'}
              </label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={49}
                value={numeroAutorizacion}
                onChange={(e) =>
                  setNumeroAutorizacion(e.target.value.replace(/\D/g, '').slice(0, 49))
                }
                placeholder={
                  origen === 'FISICO'
                    ? '1122334455'
                    : '49 dígitos de clave de acceso o número de autorización'
                }
                className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums focus:border-fiscal-700 focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                {origen === 'FISICO'
                  ? 'En documentos físicos consta impreso en la parte superior o pie de imprenta (10 dígitos).'
                  : 'Copia los 49 dígitos de la clave de acceso/autorización del PDF o XML recibido.'}
              </p>
            </div>

            {needsDocMod && (
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Documento que modifica (opcional, ej. 001-001-000000045)
                </label>
                <input
                  type="text"
                  value={numDocModificado}
                  onChange={(e) => setNumDocModificado(e.target.value)}
                  placeholder="001-001-000000045"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs focus:border-fiscal-700 focus:outline-none"
                />
              </div>
            )}
          </div>

          {/* Amounts section */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <div className="text-xs font-semibold text-slate-800">
              Valores del comprobante (para F104 y ATS)
            </div>

            {isNotaVenta ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:items-end">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Total Nota de Venta (USD) *
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={totalNotaVentaRaw}
                    onChange={(e) => setTotalNotaVentaRaw(e.target.value)}
                    placeholder="0.00"
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-sm font-semibold tabular-nums focus:border-fiscal-700 focus:outline-none"
                  />
                </div>
                <div className="text-[11px] text-slate-500 pb-2">
                  Las notas de venta RIMPE Negocio Popular no desglosan IVA ($0.00); el total se registra como base tarifa 0% / no gravada.
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Base 0% / No IVA
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={base0Raw}
                    onChange={(e) => setBase0Raw(e.target.value)}
                    placeholder="0.00"
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs tabular-nums focus:border-fiscal-700 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Base gravada IVA
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={baseGravRaw}
                    onChange={(e) => {
                      setBaseGravRaw(e.target.value);
                      setIvaManualRaw(null);
                    }}
                    placeholder="0.00"
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs tabular-nums focus:border-fiscal-700 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Tarifa IVA
                  </label>
                  <select
                    value={tarifaIva}
                    onChange={(e) => {
                      setTarifaIva(e.target.value as '15' | '5' | '12');
                      setIvaManualRaw(null);
                    }}
                    className="w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-xs focus:border-fiscal-700 focus:outline-none"
                  >
                    <option value="15">15%</option>
                    <option value="5">5%</option>
                    <option value="12">12%</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    IVA (USD)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={ivaManualRaw !== null ? ivaManualRaw : amounts.iva.toFixed(2)}
                    onChange={(e) => setIvaManualRaw(e.target.value)}
                    placeholder="0.00"
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs tabular-nums focus:border-fiscal-700 focus:outline-none"
                  />
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 text-xs">
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-600">
                <span>
                  Subtotal:{' '}
                  <strong className="font-mono tabular-nums text-slate-900">
                    {formatMoney(amounts.subtotal)}
                  </strong>
                </span>
                <span>
                  IVA:{' '}
                  <strong className="font-mono tabular-nums text-slate-900">
                    {formatMoney(amounts.iva)}
                  </strong>
                </span>
              </div>
              <div className="text-sm font-semibold text-slate-900">
                Total:{' '}
                <span className="font-mono tabular-nums text-fiscal-700">
                  {formatMoney(amounts.total)}
                </span>
              </div>
            </div>
          </div>

          {/* ATS classification */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Sustento tributario (ATS)
              </label>
              <select
                value={sustento}
                onChange={(e) => setSustento(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs focus:border-fiscal-700 focus:outline-none"
              >
                {SUSTENTO_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <p
                className={`mt-1 text-[11px] font-medium ${
                  CREDITO_TRIBUTARIO_SUSTENTOS.has(sustento)
                    ? 'text-emerald-700'
                    : 'text-amber-700'
                }`}
              >
                {CREDITO_TRIBUTARIO_SUSTENTOS.has(sustento)
                  ? 'Con derecho a crédito tributario IVA (F104 casilleros 500 / 510 / 520).'
                  : 'Sin crédito tributario: el IVA se registra al gasto / costo IR (F104 casilleros 501 / 511 / 521).'}
              </p>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Forma de pago (ATS)
              </label>
              <select
                value={formaPago}
                onChange={(e) => setFormaPago(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs focus:border-fiscal-700 focus:outline-none"
              >
                {FORMA_PAGO_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Observación / concepto (opcional)
              </label>
              <input
                type="text"
                value={observacion}
                onChange={(e) => setObservacion(e.target.value)}
                placeholder="Ej. Compra de suministros, combustible, mantenimiento..."
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-fiscal-700 focus:outline-none"
              />
            </div>
          </div>
        </form>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancelar
          </button>
          {!isEditing && (
            <button
              type="button"
              onClick={() => submitDoc(true)}
              className="rounded-md border border-fiscal-300 bg-fiscal-50 px-3.5 py-2 text-xs font-medium text-fiscal-700 hover:bg-fiscal-100"
            >
              Guardar y registrar otro
            </button>
          )}
          <button
            type="button"
            onClick={() => submitDoc(false)}
            className="rounded-md bg-fiscal-700 px-4 py-2 text-xs font-medium text-white hover:bg-fiscal-800"
          >
            {isEditing ? 'Guardar cambios' : 'Guardar compra'}
          </button>
        </div>
      </div>
    </div>
  );
}
