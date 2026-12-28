import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Loader2,
  Plus,
  Save,
  Search,
  Trash2,
  UserPlus,
} from 'lucide-react';
import {
  AdditionalField,
  Client,
  CodigoPorcentajeIVA,
  Comprobante,
  DocumentItem,
  DocumentoComercial,
  FORMAS_PAGO_SRI,
  FormaPagoCodigoSRI,
  IssuerConfig,
  Product,
  TARIFAS_IVA_SRI,
  TIPOS_IDENTIFICACION,
  TipoDocumentoSRI,
  TipoIdentificacionSRI,
} from '../types/sri';
import {
  calculateItemLine,
  calculateTotals,
  cleanNombreComercial,
  detectTipoIdentificacion,
  formatDecimal,
  formatMoney,
  formatNumeroCompleto,
  generarClaveAcceso,
  normalizeEcuadorId,
  nowEcuadorISO,
  padLeft,
  round2,
  todayISO,
  validarIdentificacion,
} from '../utils/sri';
import { getIssuerEstablecimientos } from '../utils/sriCertParser';
import { lookupIdentificacionApi } from '../utils/cloudApi';

interface DocumentFormProps {
  tipoDocumento: TipoDocumentoSRI;
  issuer: IssuerConfig;
  clients: Client[];
  products: Product[];
  facturas: Comprobante[];
  sourceFactura?: Comprobante | null;
  sourceComercial?: DocumentoComercial | null;
  duplicateFrom?: Comprobante | null;
  onSaveClient: (client: Client) => void;
  onSaveDocument: (doc: Comprobante, openPreview: boolean) => void;
  onCancel: () => void;
}

function makeEmptyItem(): DocumentItem {
  return {
    id: `line-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    codigoPrincipal: '',
    codigoAuxiliar: '',
    descripcion: '',
    unidad: 'UN',
    cantidad: 1,
    precioUnitario: 0,
    descuentoPorcentaje: 0,
    descuentoValor: 0,
    ivaCodigo: '4',
    iceValor: 0,
  };
}

export function DocumentForm({
  tipoDocumento,
  issuer,
  clients,
  products,
  facturas,
  sourceFactura,
  sourceComercial,
  duplicateFrom,
  onSaveClient,
  onSaveDocument,
  onCancel,
}: DocumentFormProps) {
  const isFactura = tipoDocumento === '01';
  const baseDoc = sourceFactura || duplicateFrom || null;
  const allEstablecimientos = useMemo(() => getIssuerEstablecimientos(issuer), [issuer]);
  const openEstablecimientos = useMemo(() => {
    const open = allEstablecimientos.filter((e) => e.estado === 'ABIERTO');
    return open.length > 0 ? open : allEstablecimientos;
  }, [allEstablecimientos]);

  const initialEstab = useMemo(() => {
    if (sourceFactura) {
      const match = openEstablecimientos.find(
        (e) =>
          padLeft(e.codigo, 3) === padLeft(sourceFactura.estab, 3) &&
          padLeft(e.puntoEmision, 3) === padLeft(sourceFactura.ptoEmi, 3)
      );
      if (match) return match;
    }
    const primary = openEstablecimientos.find(
      (e) =>
        padLeft(e.codigo, 3) === padLeft(issuer.establecimiento, 3) &&
        padLeft(e.puntoEmision, 3) === padLeft(issuer.puntoEmision, 3)
    );
    return primary || openEstablecimientos[0];
  }, [openEstablecimientos, sourceFactura, issuer.establecimiento, issuer.puntoEmision]);

  const [selectedEstabId, setSelectedEstabId] = useState(initialEstab.id);
  const activeEstab =
    openEstablecimientos.find((e) => e.id === selectedEstabId) || initialEstab;

  const defaultSeq = isFactura
    ? activeEstab.secuencialFactura || issuer.secuencialFactura
    : activeEstab.secuencialNotaCredito || issuer.secuencialNotaCredito;

  const [secuencial, setSecuencial] = useState(padLeft(defaultSeq, 9));
  const [fechaEmision, setFechaEmision] = useState(todayISO());
  const [fechaVencimiento, setFechaVencimiento] = useState(todayISO());

  // Buyer state
  const [selectedClientId, setSelectedClientId] = useState('');
  const [tipoId, setTipoId] = useState<TipoIdentificacionSRI>(
    sourceComercial?.cliente.tipoIdentificacion || baseDoc?.comprador.tipoIdentificacion || '04'
  );
  const [identificacion, setIdentificacion] = useState(
    sourceComercial?.cliente.identificacion || baseDoc?.comprador.identificacion || ''
  );
  const [razonSocial, setRazonSocial] = useState(
    sourceComercial?.cliente.razonSocial || baseDoc?.comprador.razonSocial || ''
  );
  const [direccion, setDireccion] = useState(
    sourceComercial?.cliente.direccion || baseDoc?.comprador.direccion || ''
  );
  const [telefono, setTelefono] = useState(
    sourceComercial?.cliente.telefono || baseDoc?.comprador.telefono || ''
  );
  const [celular, setCelular] = useState(baseDoc?.comprador.celular || '');
  const [email, setEmail] = useState(
    sourceComercial?.cliente.email || baseDoc?.comprador.email || ''
  );
  const [provincia, setProvincia] = useState(baseDoc?.comprador.provincia || issuer.provincia);
  const [ciudad, setCiudad] = useState(baseDoc?.comprador.ciudad || issuer.ciudad);
  const [plaza, setPlaza] = useState(baseDoc?.comprador.plaza || issuer.plaza);

  // Payment (Factura)
  const [formaPago, setFormaPago] = useState<FormaPagoCodigoSRI>(
    baseDoc?.pagos[0]?.formaPago || '01'
  );
  const [formaPagoEtiqueta, setFormaPagoEtiqueta] = useState(
    baseDoc?.formaPagoEtiqueta || 'EFECTIVO'
  );
  const [plazo, setPlazo] = useState(baseDoc?.pagos[0]?.plazo || 0);
  const [unidadTiempo, setUnidadTiempo] = useState<'Dias' | 'Meses' | 'Años'>(
    baseDoc?.pagos[0]?.unidadTiempo || 'Dias'
  );

  // Credit Note modified doc
  const [linkedFacturaId, setLinkedFacturaId] = useState(sourceFactura?.id || '');
  const [numDocModificado, setNumDocModificado] = useState(
    sourceFactura?.numeroCompleto || ''
  );
  const [fechaDocModificado, setFechaDocModificado] = useState(
    sourceFactura?.fechaEmision || todayISO()
  );
  const [motivo, setMotivo] = useState(
    sourceFactura ? 'Devolución parcial de mercadería' : ''
  );

  // Items
  const [items, setItems] = useState<DocumentItem[]>(() => {
    if (sourceComercial && sourceComercial.items.length > 0) {
      return sourceComercial.items.map((it) => ({
        ...it,
        id: `line-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      }));
    }
    if (baseDoc && baseDoc.items.length > 0) {
      return baseDoc.items.map((it) => ({
        ...it,
        id: `line-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      }));
    }
    return [makeEmptyItem()];
  });

  const [propina, setPropina] = useState(baseDoc?.propina || 0);
  const [camposAdicionales, setCamposAdicionales] = useState<AdditionalField[]>(() => {
    if (sourceComercial) {
      return [
        ...issuer.camposAdicionalesBase.map((f) => ({ ...f })),
        {
          nombre: sourceComercial.tipo === 'COT' ? 'COTIZACION' : 'NOTA ENTREGA',
          valor: sourceComercial.numero,
        },
      ];
    }
    if (baseDoc) return baseDoc.camposAdicionales.map((f) => ({ ...f }));
    return issuer.camposAdicionalesBase.map((f) => ({ ...f }));
  });

  const [errorMsg, setErrorMsg] = useState('');
  const [clientSavedToast, setClientSavedToast] = useState(false);
  const [idLookupLoading, setIdLookupLoading] = useState(false);
  const [idLookupMsg, setIdLookupMsg] = useState<{
    tone: 'ok' | 'warn' | 'err';
    text: string;
  } | null>(null);
  const lastLookedUpIdRef = useRef('');

  const totales = useMemo(() => calculateTotals(items, isFactura ? propina : 0), [items, propina, isFactura]);
  const idValidation = useMemo(() => validarIdentificacion(tipoId, normalizeEcuadorId(identificacion)), [tipoId, identificacion]);
  const numeroCompleto = formatNumeroCompleto(
    activeEstab.codigo,
    activeEstab.puntoEmision,
    secuencial
  );

  const runBuyerLookup = async (rawId: string, forceSri = false) => {
    const normalized = normalizeEcuadorId(rawId);
    if (!/^\d{10}$/.test(normalized) && !/^\d{13}$/.test(normalized)) {
      if (forceSri) {
        setIdLookupMsg({ tone: 'err', text: 'Ingresa una cédula (10 dígitos) o RUC (13 dígitos).' });
      }
      return;
    }
    if (normalized === '9999999999999') return;
    if (!forceSri && lastLookedUpIdRef.current === normalized) return;
    lastLookedUpIdRef.current = normalized;

    // 1. Instant local catalog match (also recovers missing leading zeros)
    const localMatch = clients.find((c) => normalizeEcuadorId(c.identificacion) === normalized);
    if (localMatch && !forceSri) {
      setSelectedClientId(localMatch.id);
      setTipoId(detectTipoIdentificacion(normalized));
      setIdentificacion(normalized);
      setRazonSocial(localMatch.razonSocial);
      setDireccion(localMatch.direccion);
      setTelefono(localMatch.telefono);
      setCelular(localMatch.celular);
      setEmail(localMatch.email);
      if (localMatch.provincia) setProvincia(localMatch.provincia);
      if (localMatch.ciudad) setCiudad(localMatch.ciudad);
      if (localMatch.plaza) setPlaza(localMatch.plaza);
      setIdLookupMsg({ tone: 'ok', text: 'Datos cargados automáticamente desde tu catálogo.' });
      return;
    }

    // 2. Real backend lookup (company history + official SRI Ecuador catastro)
    setIdLookupLoading(true);
    setIdLookupMsg(null);
    try {
      const res = await lookupIdentificacionApi(normalized, { forceSri });
      setIdentificacion(res.identificacion);
      setTipoId(res.tipo);
      if (res.razonSocial) setRazonSocial(res.razonSocial);
      if (res.direccion) setDireccion(res.direccion);
      if (res.provincia) setProvincia(res.provincia);
      if (res.ciudad) setCiudad(res.ciudad);
      if (res.email) setEmail(res.email);
      if (res.telefono) setTelefono(res.telefono);
      if (res.celular) setCelular(res.celular);
      setIdLookupMsg({
        tone:
          res.source === 'SRI'
            ? 'ok'
            : res.source === 'LOCAL_DB'
            ? res.validFormat
              ? 'ok'
              : 'warn'
            : res.source === 'VALIDATION_ONLY'
            ? 'warn'
            : 'err',
        text: res.mensaje,
      });
    } catch (err) {
      setIdLookupMsg({
        tone: 'err',
        text: err instanceof Error ? err.message : 'No se pudo consultar el SRI.',
      });
    } finally {
      setIdLookupLoading(false);
    }
  };

  useEffect(() => {
    const clean = identificacion.trim();
    if (!/^\d{10}$/.test(clean) && !/^\d{13}$/.test(clean)) return;
    if (clean === '9999999999999') return;
    if (lastLookedUpIdRef.current === clean) return;
    const timer = setTimeout(() => {
      runBuyerLookup(clean, false);
    }, 350);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identificacion]);

  const handleSelectEstab = (estabId: string) => {
    setSelectedEstabId(estabId);
    const next = openEstablecimientos.find((e) => e.id === estabId);
    if (!next) return;
    const seq = isFactura ? next.secuencialFactura : next.secuencialNotaCredito;
    setSecuencial(padLeft(seq || 1, 9));
  };

  const handleSelectClient = (clientId: string) => {
    setSelectedClientId(clientId);
    const c = clients.find((item) => item.id === clientId);
    if (!c) return;
    const fixedId = normalizeEcuadorId(c.identificacion);
    lastLookedUpIdRef.current = fixedId;
    setTipoId(detectTipoIdentificacion(fixedId));
    setIdentificacion(fixedId);
    setRazonSocial(c.razonSocial);
    setDireccion(c.direccion);
    setTelefono(c.telefono);
    setCelular(c.celular);
    setEmail(c.email);
    setProvincia(c.provincia || issuer.provincia);
    setCiudad(c.ciudad || issuer.ciudad);
    setPlaza(c.plaza || issuer.plaza);
    setIdLookupMsg({ tone: 'ok', text: 'Cliente cargado desde tu catálogo.' });
  };

  const handleQuickSaveClient = () => {
    if (!identificacion.trim() || !razonSocial.trim()) {
      setErrorMsg('Ingrese identificación y razón social para guardar el cliente.');
      return;
    }
    const fixedId = normalizeEcuadorId(identificacion);
    setIdentificacion(fixedId);
    onSaveClient({
      id: `cli-${Date.now()}`,
      tipoIdentificacion:
        /^\d{10}$/.test(fixedId) || /^\d{13}$/.test(fixedId)
          ? detectTipoIdentificacion(fixedId)
          : tipoId,
      identificacion: fixedId,
      razonSocial: razonSocial.trim().toUpperCase(),
      direccion: direccion.trim().toUpperCase(),
      telefono: telefono.trim(),
      celular: celular.trim(),
      email: email.trim(),
      provincia: provincia.trim().toUpperCase(),
      ciudad: ciudad.trim().toUpperCase(),
      plaza: plaza.trim().toUpperCase(),
    });
    setClientSavedToast(true);
    setTimeout(() => setClientSavedToast(false), 2000);
  };

  const handleLinkFactura = (facturaId: string) => {
    setLinkedFacturaId(facturaId);
    const f = facturas.find((doc) => doc.id === facturaId);
    if (!f) return;
    setNumDocModificado(f.numeroCompleto);
    setFechaDocModificado(f.fechaEmision);
    setTipoId(f.comprador.tipoIdentificacion);
    setIdentificacion(f.comprador.identificacion);
    setRazonSocial(f.comprador.razonSocial);
    setDireccion(f.comprador.direccion);
    setTelefono(f.comprador.telefono);
    setCelular(f.comprador.celular);
    setEmail(f.comprador.email);
    setProvincia(f.comprador.provincia);
    setCiudad(f.comprador.ciudad);
    setPlaza(f.comprador.plaza);
    setItems(
      f.items.map((it) => ({
        ...it,
        id: `line-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      }))
    );
  };

  const updateItem = (id: string, patch: Partial<DocumentItem>) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  };

  const applyProductToRow = (lineId: string, productId: string) => {
    const p = products.find((item) => item.id === productId);
    if (!p) return;
    updateItem(lineId, {
      codigoPrincipal: p.codigoPrincipal,
      codigoAuxiliar: p.codigoAuxiliar || p.codigoPrincipal,
      descripcion: p.descripcion,
      unidad: p.unidad || 'UN',
      precioUnitario: p.precioUnitario,
      ivaCodigo: p.ivaCodigo,
      iceValor: p.iceValor || 0,
    });
  };

  const addProductRow = () => {
    setItems((prev) => [...prev, makeEmptyItem()]);
  };

  const removeItem = (id: string) => {
    setItems((prev) => (prev.length > 1 ? prev.filter((it) => it.id !== id) : prev));
  };

  const handleSetConsumidorFinal = () => {
    setTipoId('07');
    setIdentificacion('9999999999999');
    setRazonSocial('CONSUMIDOR FINAL');
    setDireccion('ECUADOR');
  };

  const handleFormaPagoChange = (code: FormaPagoCodigoSRI) => {
    setFormaPago(code);
    const shortMap: Record<FormaPagoCodigoSRI, string> = {
      '01': 'EFECTIVO',
      '16': 'TARJETA DE DÉBITO',
      '19': 'TARJETA DE CRÉDITO',
      '20': 'TRANSFERENCIA / SIST. FIN.',
      '15': 'COMPENSACIÓN',
      '17': 'DINERO ELECTRÓNICO',
      '18': 'TARJETA PREPAGO',
      '21': 'ENDOSO DE TÍTULOS',
    };
    setFormaPagoEtiqueta(shortMap[code]);
  };

  const handleSubmit = (e: FormEvent, openPreview = true) => {
    e.preventDefault();
    setErrorMsg('');

    if (!identificacion.trim() || !razonSocial.trim()) {
      setErrorMsg('Complete la identificación y el nombre o razón social del cliente.');
      return;
    }

    if (!idValidation.valid) {
      setErrorMsg(idValidation.warning || 'Identificación no válida.');
      return;
    }

    if (isFactura && tipoId === '07' && totales.importeTotal > 50) {
      setErrorMsg('Según normativa del SRI, las facturas a Consumidor Final no pueden superar los $50.00.');
      return;
    }

    const validItems = items.filter((it) => it.descripcion.trim() && it.cantidad > 0);
    if (validItems.length === 0) {
      setErrorMsg('Agregue al menos un producto o servicio con descripción y cantidad mayor a 0.');
      return;
    }

    if (!isFactura) {
      if (!/^\d{3}-\d{3}-\d{9}$/.test(numDocModificado.trim())) {
        setErrorMsg('El número de factura modificada debe tener el formato 001-020-000079057.');
        return;
      }
      if (!motivo.trim()) {
        setErrorMsg('Ingrese el motivo o razón de modificación de la Nota de Crédito.');
        return;
      }
    }

    const finalTotals = calculateTotals(validItems, isFactura ? propina : 0);
    const claveAcceso = generarClaveAcceso({
      fechaEmisionISO: fechaEmision,
      codDoc: tipoDocumento,
      ruc: issuer.ruc,
      ambiente: issuer.ambiente,
      estab: activeEstab.codigo,
      ptoEmi: activeEstab.puntoEmision,
      secuencial,
    });

    const normalizedAdditional: AdditionalField[] = [
      ...(direccion.trim() ? [{ nombre: 'DIRECCION', valor: direccion.trim().toUpperCase() }] : []),
      ...(isFactura ? [{ nombre: 'FORMA PAGO', valor: formaPagoEtiqueta.trim().toUpperCase() }] : []),
      ...(email.trim() ? [{ nombre: 'EMAIL', valor: email.trim() }] : []),
      ...camposAdicionales.filter(
        (f) =>
          f.nombre.trim() &&
          f.valor.trim() &&
          !['DIRECCION', 'FORMA PAGO', 'EMAIL'].includes(f.nombre.trim().toUpperCase())
      ),
    ];

    const newDoc: Comprobante = {
      id: `comp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      tipoDocumento,
      estado: 'REGISTRADO',
      emisor: {
        razonSocial: issuer.razonSocial,
        nombreComercial:
          cleanNombreComercial(activeEstab.nombreComercial) ||
          cleanNombreComercial(issuer.nombreComercial),
        ruc: issuer.ruc,
        dirMatriz: issuer.dirMatriz,
        dirEstablecimiento: activeEstab.direccion || issuer.dirEstablecimiento,
        obligadoContabilidad: issuer.obligadoContabilidad,
        contribuyenteEspecial: issuer.contribuyenteEspecial,
        agenteRetencion: issuer.agenteRetencion,
        contribuyenteRimpe: issuer.contribuyenteRimpe,
        sitioWeb: issuer.sitioWeb,
        logoDataUrl: issuer.logoDataUrl,
      },
      ambiente: issuer.ambiente,
      tipoEmision: '1',
      estab: padLeft(activeEstab.codigo, 3),
      ptoEmi: padLeft(activeEstab.puntoEmision, 3),
      secuencial: padLeft(secuencial, 9),
      numeroCompleto,
      claveAcceso,
      numeroAutorizacion: claveAcceso,
      fechaEmision,
      fechaVencimiento: fechaVencimiento || fechaEmision,
      fechaAutorizacionISO: nowEcuadorISO(),
      comprador: {
        tipoIdentificacion: tipoId,
        identificacion: normalizeEcuadorId(identificacion),
        razonSocial: razonSocial.trim().toUpperCase(),
        direccion: direccion.trim().toUpperCase(),
        telefono: telefono.trim(),
        celular: celular.trim(),
        email: email.trim(),
        provincia: provincia.trim().toUpperCase(),
        ciudad: ciudad.trim().toUpperCase(),
        plaza: plaza.trim().toUpperCase(),
        lugar: ciudad.trim().toUpperCase(),
      },
      formaPagoEtiqueta: isFactura ? formaPagoEtiqueta.trim().toUpperCase() : 'NOTA DE CRÉDITO',
      pagos: isFactura
        ? [
            {
              formaPago,
              total: finalTotals.importeTotal,
              plazo: Number(plazo) || 0,
              unidadTiempo,
            },
          ]
        : [],
      items: validItems.map((it) => ({
        ...it,
        codigoPrincipal: it.codigoPrincipal.trim() || 'ITEM',
        codigoAuxiliar: it.codigoAuxiliar.trim() || it.codigoPrincipal.trim() || 'ITEM',
        descripcion: it.descripcion.trim().toUpperCase(),
        unidad: it.unidad.trim() || 'UN',
      })),
      propina: isFactura ? round2(Number(propina) || 0) : 0,
      totales: finalTotals,
      camposAdicionales: normalizedAdditional,
      ...(isFactura
        ? {}
        : {
            docModificado: {
              facturaId: linkedFacturaId || undefined,
              codDocModificado: '01',
              numDocModificado: numDocModificado.trim(),
              fechaEmisionDocSustento: fechaDocModificado,
              motivo: motivo.trim(),
            },
          }),
      createdAt: new Date().toISOString(),
    };

    onSaveDocument(newDoc, openPreview);
  };

  return (
    <form onSubmit={(e) => handleSubmit(e, true)} className="space-y-6">
      {/* Form header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            aria-label="Volver"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div>
            <h1 className="text-xl font-semibold text-slate-900">
              {isFactura ? 'Nueva Factura Electrónica' : 'Nueva Nota de Crédito'}
            </h1>
            <p className="text-xs text-slate-500">
              Emisor: {issuer.razonSocial} · RUC{' '}
              <span className="font-mono tabular-nums">{issuer.ruc}</span> · Ambiente{' '}
              {issuer.ambiente === '2' ? 'Producción' : 'Pruebas'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancelar
          </button>
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-4 py-2 text-xs font-medium text-white hover:bg-fiscal-800 whitespace-nowrap"
          >
            <Save className="h-3.5 w-3.5" />
            Guardar y generar PDF / XML
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-800">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Document Identification & Dates */}
      <section className="rounded-lg border border-slate-200 bg-white p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">Datos del Comprobante</h2>
          {openEstablecimientos.length > 0 && (
            <div className="flex items-center gap-2 text-xs">
              <label className="font-medium text-slate-500">Establecimiento:</label>
              {openEstablecimientos.length > 1 ? (
                <select
                  value={activeEstab.id}
                  onChange={(e) => handleSelectEstab(e.target.value)}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-fiscal-700 focus:outline-none"
                >
                  {openEstablecimientos.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.codigo}-{e.puntoEmision} · {cleanNombreComercial(e.nombreComercial) || e.direccion || 'Sucursal'}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="font-mono text-slate-700 tabular-nums">
                  {activeEstab.codigo}-{activeEstab.puntoEmision} · {cleanNombreComercial(activeEstab.nombreComercial) || 'Matriz'}
                </span>
              )}
            </div>
          )}
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Número de comprobante</label>
            <div className="flex items-center gap-1.5">
              <span className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-2 font-mono text-xs text-slate-600 tabular-nums">
                {activeEstab.codigo}-{activeEstab.puntoEmision}-
              </span>
              <input
                type="text"
                value={secuencial}
                onChange={(e) => setSecuencial(e.target.value.replace(/\D/g, '').slice(0, 9))}
                onBlur={() => setSecuencial(padLeft(secuencial, 9))}
                className="w-full rounded-md border border-slate-300 px-2.5 py-2 font-mono text-xs tabular-nums focus:border-fiscal-700 focus:outline-none"
                placeholder="000000001"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Fecha de emisión</label>
            <input
              type="date"
              value={fechaEmision}
              onChange={(e) => setFechaEmision(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs font-mono tabular-nums focus:border-fiscal-700 focus:outline-none"
              required
            />
          </div>
          {isFactura ? (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Fecha de vencimiento</label>
              <input
                type="date"
                value={fechaVencimiento}
                onChange={(e) => setFechaVencimiento(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs font-mono tabular-nums focus:border-fiscal-700 focus:outline-none"
              />
            </div>
          ) : (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Cargar desde factura registrada
              </label>
              <select
                value={linkedFacturaId}
                onChange={(e) => handleLinkFactura(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs focus:border-fiscal-700 focus:outline-none"
              >
                <option value="">Seleccionar factura...</option>
                {facturas
                  .filter((f) => f.estado !== 'ANULADO')
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.numeroCompleto} · {f.comprador.razonSocial.slice(0, 26)} ({formatMoney(f.totales.importeTotal)})
                    </option>
                  ))}
              </select>
            </div>
          )}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Código SRI</label>
            <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 font-mono">
              {tipoDocumento} · {isFactura ? 'Factura v1.1.0' : 'Nota Crédito v1.1.0'}
            </div>
          </div>
        </div>

        {/* Credit Note Modified Document Details */}
        {!isFactura && (
          <div className="mt-4 grid grid-cols-1 gap-4 border-t border-slate-100 pt-4 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Factura que se modifica *
              </label>
              <input
                type="text"
                value={numDocModificado}
                onChange={(e) => setNumDocModificado(e.target.value)}
                placeholder="001-020-000079057"
                className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums focus:border-fiscal-700 focus:outline-none"
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Fecha emisión factura modificada *
              </label>
              <input
                type="date"
                value={fechaDocModificado}
                onChange={(e) => setFechaDocModificado(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums focus:border-fiscal-700 focus:outline-none"
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Razón / Motivo de modificación *
              </label>
              <input
                type="text"
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
                placeholder="Devolución de mercadería, descuento..."
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-fiscal-700 focus:outline-none"
                required
              />
            </div>
          </div>
        )}
      </section>

      {/* Buyer / Client Data */}
      <section className="rounded-lg border border-slate-200 bg-white p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-900">Datos del Cliente / Adquirente</h2>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedClientId}
              onChange={(e) => handleSelectClient(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs focus:border-fiscal-700 focus:outline-none"
            >
              <option value="">Buscar cliente guardado...</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.identificacion} · {c.razonSocial}
                </option>
              ))}
            </select>
            {isFactura && (
              <button
                type="button"
                onClick={handleSetConsumidorFinal}
                className="rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
              >
                Consumidor Final
              </button>
            )}
            <button
              type="button"
              onClick={handleQuickSaveClient}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <UserPlus className="h-3.5 w-3.5" />
              {clientSavedToast ? 'Guardado' : 'Guardar cliente'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Tipo de identificación</label>
            <select
              value={tipoId}
              onChange={(e) => setTipoId(e.target.value as TipoIdentificacionSRI)}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs focus:border-fiscal-700 focus:outline-none"
            >
              {TIPOS_IDENTIFICACION.map((t) => (
                <option key={t.codigo} value={t.codigo}>
                  {t.codigo} · {t.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">CI / RUC / Pasaporte *</label>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={identificacion}
                onChange={(e) => {
                  const v = e.target.value.trim();
                  setIdentificacion(v);
                  lastLookedUpIdRef.current = '';
                  setIdLookupMsg(null);
                  if (v.length === 10 || v.length === 13) {
                    setTipoId(detectTipoIdentificacion(v));
                  }
                }}
                onBlur={() => {
                  const fixed = normalizeEcuadorId(identificacion);
                  if (fixed !== identificacion) {
                    setIdentificacion(fixed);
                    setTipoId(detectTipoIdentificacion(fixed));
                    runBuyerLookup(fixed, false);
                  }
                }}
                placeholder="0925632556001"
                className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums focus:border-fiscal-700 focus:outline-none"
                required
              />
              <button
                type="button"
                onClick={() => runBuyerLookup(identificacion, true)}
                disabled={idLookupLoading}
                title="Consultar y autocompletar datos desde el SRI"
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-300 bg-slate-50 px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              >
                {idLookupLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Search className="h-3.5 w-3.5" />
                )}
                SRI
              </button>
            </div>
            {idLookupMsg ? (
              <p
                className={`mt-1 text-[11px] leading-snug ${
                  idLookupMsg.tone === 'ok'
                    ? 'text-emerald-700'
                    : idLookupMsg.tone === 'warn'
                    ? 'text-amber-700'
                    : 'text-red-700'
                }`}
              >
                {idLookupMsg.text}
              </p>
            ) : idValidation.warning ? (
              <p className="mt-1 text-[11px] text-amber-700">{idValidation.warning}</p>
            ) : null}
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Nombres y Apellidos / Razón Social *
            </label>
            <input
              type="text"
              value={razonSocial}
              onChange={(e) => setRazonSocial(e.target.value)}
              placeholder="MERO SALAVARRIA BYRON PAUL"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs uppercase focus:border-fiscal-700 focus:outline-none"
              required
            />
          </div>

          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-600">Dirección</label>
            <input
              type="text"
              value={direccion}
              onChange={(e) => setDireccion(e.target.value)}
              placeholder="GUAYAS GUAYAQUIL TARQUI"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs uppercase focus:border-fiscal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Correo electrónico</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="cliente@correo.ec"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-fiscal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Teléfono / Celular</label>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={telefono}
                onChange={(e) => setTelefono(e.target.value)}
                placeholder="Teléfono"
                className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs focus:border-fiscal-700 focus:outline-none"
              />
              <input
                type="text"
                value={celular}
                onChange={(e) => setCelular(e.target.value)}
                placeholder="Celular"
                className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs focus:border-fiscal-700 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Provincia</label>
            <input
              type="text"
              value={provincia}
              onChange={(e) => setProvincia(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs uppercase focus:border-fiscal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Ciudad</label>
            <input
              type="text"
              value={ciudad}
              onChange={(e) => setCiudad(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs uppercase focus:border-fiscal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Plaza / Parroquia</label>
            <input
              type="text"
              value={plaza}
              onChange={(e) => setPlaza(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs uppercase focus:border-fiscal-700 focus:outline-none"
            />
          </div>
        </div>
      </section>

      {/* Items / Details */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-slate-900">Detalle de Productos / Servicios</h2>
          <button
            type="button"
            onClick={addProductRow}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Agregar ítem
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left font-medium text-slate-600">
                <th className="w-40 px-3 py-2.5">Catálogo / Código</th>
                <th className="px-3 py-2.5">Descripción</th>
                <th className="w-20 px-2 py-2.5 text-center">Uni</th>
                <th className="w-20 px-2 py-2.5 text-right">Cant.</th>
                <th className="w-28 px-2 py-2.5 text-right">P. Unit ($)</th>
                <th className="w-20 px-2 py-2.5 text-right">Desc %</th>
                <th className="w-28 px-2 py-2.5">Tarifa IVA</th>
                <th className="w-24 px-3 py-2.5 text-right">Subtotal</th>
                <th className="w-10 px-2 py-2.5"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((item) => {
                const calc = calculateItemLine(item);
                return (
                  <tr key={item.id} className="align-top hover:bg-slate-50/60">
                    <td className="px-3 py-2 space-y-1">
                      <select
                        value=""
                        onChange={(e) => applyProductToRow(item.id, e.target.value)}
                        className="w-full rounded border border-slate-200 bg-slate-50 px-1.5 py-1 text-[11px] text-slate-600 focus:border-fiscal-700 focus:outline-none"
                      >
                        <option value="">Elegir producto...</option>
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.codigoPrincipal} · {p.descripcion.slice(0, 26)}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={item.codigoPrincipal}
                        onChange={(e) => updateItem(item.id, { codigoPrincipal: e.target.value })}
                        placeholder="Código"
                        className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono text-[11px] focus:border-fiscal-700 focus:outline-none"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="text"
                        value={item.descripcion}
                        onChange={(e) => updateItem(item.id, { descripcion: e.target.value })}
                        placeholder="Descripción del bien o servicio"
                        className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs uppercase focus:border-fiscal-700 focus:outline-none"
                        required
                      />
                    </td>
                    <td className="px-2 py-2">
                      <input
                        type="text"
                        value={item.unidad}
                        onChange={(e) => updateItem(item.id, { unidad: e.target.value })}
                        className="w-full rounded border border-slate-300 px-2 py-1.5 text-center text-xs focus:border-fiscal-700 focus:outline-none"
                      />
                    </td>
                    <td className="px-2 py-2">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={item.cantidad}
                        onChange={(e) =>
                          updateItem(item.id, { cantidad: parseFloat(e.target.value) || 0 })
                        }
                        className="w-full rounded border border-slate-300 px-2 py-1.5 text-right font-mono text-xs tabular-nums focus:border-fiscal-700 focus:outline-none"
                      />
                    </td>
                    <td className="px-2 py-2">
                      <input
                        type="number"
                        step="0.000001"
                        min="0"
                        value={item.precioUnitario}
                        onChange={(e) =>
                          updateItem(item.id, { precioUnitario: parseFloat(e.target.value) || 0 })
                        }
                        className="w-full rounded border border-slate-300 px-2 py-1.5 text-right font-mono text-xs tabular-nums focus:border-fiscal-700 focus:outline-none"
                      />
                    </td>
                    <td className="px-2 py-2">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        max="100"
                        value={item.descuentoPorcentaje}
                        onChange={(e) =>
                          updateItem(item.id, {
                            descuentoPorcentaje: parseFloat(e.target.value) || 0,
                            descuentoValor: 0,
                          })
                        }
                        className="w-full rounded border border-slate-300 px-2 py-1.5 text-right font-mono text-xs tabular-nums focus:border-fiscal-700 focus:outline-none"
                      />
                    </td>
                    <td className="px-2 py-2">
                      <select
                        value={item.ivaCodigo}
                        onChange={(e) =>
                          updateItem(item.id, { ivaCodigo: e.target.value as CodigoPorcentajeIVA })
                        }
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs focus:border-fiscal-700 focus:outline-none"
                      >
                        {TARIFAS_IVA_SRI.map((t) => (
                          <option key={t.codigo} value={t.codigo}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-3 py-3 text-right font-mono font-medium text-slate-900 tabular-nums">
                      {formatDecimal(calc.baseImponible, 2)}
                    </td>
                    <td className="px-2 py-2 text-center">
                      <button
                        type="button"
                        onClick={() => removeItem(item.id)}
                        disabled={items.length === 1}
                        className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30"
                        aria-label="Eliminar línea"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Bottom split: Payment + Info Adicional | Totals */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-7">
          {isFactura && (
            <section className="rounded-lg border border-slate-200 bg-white p-5">
              <h2 className="mb-4 text-sm font-semibold text-slate-900">Forma de Pago (SRI)</h2>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    Método de pago XML (Tabla 24 SRI)
                  </label>
                  <select
                    value={formaPago}
                    onChange={(e) => handleFormaPagoChange(e.target.value as FormaPagoCodigoSRI)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs focus:border-fiscal-700 focus:outline-none"
                  >
                    {FORMAS_PAGO_SRI.map((f) => (
                      <option key={f.codigo} value={f.codigo}>
                        {f.codigo} · {f.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    Etiqueta en RIDE (cabecera)
                  </label>
                  <input
                    type="text"
                    value={formaPagoEtiqueta}
                    onChange={(e) => setFormaPagoEtiqueta(e.target.value)}
                    placeholder="EFECTIVO"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs uppercase focus:border-fiscal-700 focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">Plazo</label>
                    <input
                      type="number"
                      min="0"
                      value={plazo}
                      onChange={(e) => setPlazo(parseInt(e.target.value, 10) || 0)}
                      className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums focus:border-fiscal-700 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">Unidad</label>
                    <select
                      value={unidadTiempo}
                      onChange={(e) => setUnidadTiempo(e.target.value as 'Dias' | 'Meses' | 'Años')}
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs focus:border-fiscal-700 focus:outline-none"
                    >
                      <option value="Dias">Días</option>
                      <option value="Meses">Meses</option>
                      <option value="Años">Años</option>
                    </select>
                  </div>
                </div>
              </div>
            </section>
          )}

          <section className="rounded-lg border border-slate-200 bg-white p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Información Adicional</h2>
              <button
                type="button"
                onClick={() => setCamposAdicionales((prev) => [...prev, { nombre: '', valor: '' }])}
                className="inline-flex items-center gap-1 text-xs font-medium text-fiscal-700 hover:underline"
              >
                <Plus className="h-3.5 w-3.5" />
                Agregar campo
              </button>
            </div>
            <div className="space-y-2">
              {camposAdicionales.map((field, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2">
                  <input
                    type="text"
                    value={field.nombre}
                    onChange={(e) =>
                      setCamposAdicionales((prev) =>
                        prev.map((f, i) => (i === idx ? { ...f, nombre: e.target.value } : f))
                      )
                    }
                    placeholder="Nombre (ej. RESPONSABLE)"
                    className="col-span-4 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs uppercase focus:border-fiscal-700 focus:outline-none"
                  />
                  <input
                    type="text"
                    value={field.valor}
                    onChange={(e) =>
                      setCamposAdicionales((prev) =>
                        prev.map((f, i) => (i === idx ? { ...f, valor: e.target.value } : f))
                      )
                    }
                    placeholder="Valor"
                    className="col-span-7 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs focus:border-fiscal-700 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setCamposAdicionales((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="col-span-1 flex items-center justify-center rounded text-slate-400 hover:text-red-600"
                    aria-label="Eliminar campo"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>

        {/* Totals Panel */}
        <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
          <h2 className="mb-4 text-sm font-semibold text-slate-900">Resumen de Impuestos y Total</h2>
          <dl className="divide-y divide-slate-100 text-xs">
            <div className="flex justify-between py-2">
              <dt className="text-slate-600">Subtotal IVA 15%</dt>
              <dd className="font-mono tabular-nums text-slate-900">{formatMoney(totales.subtotalIva15)}</dd>
            </div>
            {totales.subtotalIva5 > 0 && (
              <div className="flex justify-between py-2">
                <dt className="text-slate-600">Subtotal IVA 5%</dt>
                <dd className="font-mono tabular-nums text-slate-900">{formatMoney(totales.subtotalIva5)}</dd>
              </div>
            )}
            {totales.subtotalIva12 > 0 && (
              <div className="flex justify-between py-2">
                <dt className="text-slate-600">Subtotal IVA 12%</dt>
                <dd className="font-mono tabular-nums text-slate-900">{formatMoney(totales.subtotalIva12)}</dd>
              </div>
            )}
            <div className="flex justify-between py-2">
              <dt className="text-slate-600">Subtotal 0%</dt>
              <dd className="font-mono tabular-nums text-slate-900">{formatMoney(totales.subtotalIva0)}</dd>
            </div>
            <div className="flex justify-between py-2">
              <dt className="font-medium text-slate-700">Subtotal sin impuestos</dt>
              <dd className="font-mono font-medium tabular-nums text-slate-900">
                {formatMoney(totales.totalSinImpuestos)}
              </dd>
            </div>
            <div className="flex justify-between py-2">
              <dt className="text-slate-600">Total descuento</dt>
              <dd className="font-mono tabular-nums text-slate-900">{formatMoney(totales.totalDescuento)}</dd>
            </div>
            <div className="flex justify-between py-2">
              <dt className="text-slate-600">IVA 15%</dt>
              <dd className="font-mono tabular-nums text-slate-900">{formatMoney(totales.iva15)}</dd>
            </div>
            {totales.iva5 > 0 && (
              <div className="flex justify-between py-2">
                <dt className="text-slate-600">IVA 5%</dt>
                <dd className="font-mono tabular-nums text-slate-900">{formatMoney(totales.iva5)}</dd>
              </div>
            )}
            {totales.iva12 > 0 && (
              <div className="flex justify-between py-2">
                <dt className="text-slate-600">IVA 12%</dt>
                <dd className="font-mono tabular-nums text-slate-900">{formatMoney(totales.iva12)}</dd>
              </div>
            )}
            {isFactura && (
              <div className="flex items-center justify-between py-2">
                <dt className="text-slate-600">Propina</dt>
                <dd>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={propina}
                    onChange={(e) => setPropina(parseFloat(e.target.value) || 0)}
                    className="w-24 rounded border border-slate-300 px-2 py-1 text-right font-mono text-xs tabular-nums focus:border-fiscal-700 focus:outline-none"
                  />
                </dd>
              </div>
            )}
            <div className="flex justify-between pt-3 text-base font-bold text-slate-900">
              <dt>{isFactura ? 'VALOR TOTAL' : 'VALOR MODIFICACIÓN'}</dt>
              <dd className="font-mono tabular-nums">{formatMoney(totales.importeTotal)}</dd>
            </div>
          </dl>

          <p className="mt-4 rounded-md border border-slate-200 bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-600">
            El sistema genera la Clave de Acceso de 49 dígitos (Módulo 11), el XML v1.1.0 y el RIDE
            en PDF. Luego puedes firmarlo con tu .p12 y enviarlo directamente al SRI desde la vista
            previa o el listado de comprobantes.
          </p>

          <div className="mt-4 flex flex-col gap-2">
            <button
              type="submit"
              className="w-full rounded-md bg-fiscal-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-fiscal-800"
            >
              Guardar y ver RIDE / XML
            </button>
            <button
              type="button"
              onClick={(e) => handleSubmit(e, false)}
              className="w-full rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Solo registrar comprobante
            </button>
          </div>
        </section>
      </div>
    </form>
  );
}
