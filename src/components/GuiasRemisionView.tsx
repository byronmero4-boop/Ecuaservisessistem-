import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Truck,
} from 'lucide-react';
import type { Client, Comprobante, IssuerConfig, Product } from '../types/sri';
import {
  detectTipoIdentificacion,
  downloadTextFile,
  formatDisplayDecimal,
  isoToSriDate,
  normalizeEcuadorId,
  padLeft,
  parseFlexibleNumber,
  todayISO,
} from '../utils/sri';
import { buildGuiaRemisionXml, MOTIVOS_TRASLADO_SUGERIDOS } from '../utils/sriGuias';
import { createGuiaApi, listGuiasApi, lookupIdentificacionApi } from '../utils/cloudApi';

type GuiaTab = 'emitir' | 'emitidas';

interface GuiaLineDraft {
  id: string;
  codigoInterno: string;
  descripcion: string;
  cantidadText: string;
}

interface GuiasRemisionViewProps {
  issuer: IssuerConfig;
  clients: Client[];
  products: Product[];
  facturas: Comprobante[];
}

function makeLine(codigoInterno = '', descripcion = '', cantidad = 1): GuiaLineDraft {
  return {
    id: `gl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    codigoInterno,
    descripcion,
    cantidadText: String(cantidad),
  };
}

export function GuiasRemisionView({
  issuer,
  clients,
  products,
  facturas,
}: GuiasRemisionViewProps) {
  const ruc = issuer.ruc.replace(/\D/g, '');
  const [tab, setTab] = useState<GuiaTab>('emitir');
  const [rows, setRows] = useState<Awaited<ReturnType<typeof listGuiasApi>>>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [lastXml, setLastXml] = useState<{
    filename: string;
    content: string;
    numero: string;
    clave: string;
  } | null>(null);

  // Header & emission fields
  const [estab, setEstab] = useState(issuer.establecimiento || '001');
  const [ptoEmi, setPtoEmi] = useState(issuer.puntoEmision || '001');
  const [dirPartida, setDirPartida] = useState(
    issuer.dirEstablecimiento || issuer.dirMatriz || ''
  );
  const [fechaIniTransporte, setFechaIniTransporte] = useState(todayISO());
  const [fechaFinTransporte, setFechaFinTransporte] = useState(todayISO());
  const [ruta, setRuta] = useState('');

  // Carrier fields
  const [tipoIdTransp, setTipoIdTransp] = useState('04');
  const [idTransportista, setIdTransportista] = useState('');
  const [razonSocialTransp, setRazonSocialTransp] = useState('');
  const [placa, setPlaca] = useState('');

  // Destination & supporting document fields
  const [identificacionDest, setIdentificacionDest] = useState('');
  const [razonSocialDest, setRazonSocialDest] = useState('');
  const [dirDestinatario, setDirDestinatario] = useState('');
  const [motivoTraslado, setMotivoTraslado] = useState(MOTIVOS_TRASLADO_SUGERIDOS[0]);
  const [codDocSustento, setCodDocSustento] = useState('01');
  const [numDocSustento, setNumDocSustento] = useState('');
  const [fechaEmisionSustento, setFechaEmisionSustento] = useState(todayISO());

  // Details
  const [lines, setLines] = useState<GuiaLineDraft[]>([makeLine()]);

  // Lookup state for carrier & destination
  const [transpLoading, setTranspLoading] = useState(false);
  const [transpMsg, setTranspMsg] = useState<{ tone: 'ok' | 'warn' | 'err'; text: string } | null>(null);
  const lastTranspRef = useRef('');
  const [destLoading, setDestLoading] = useState(false);
  const [destMsg, setDestMsg] = useState<{ tone: 'ok' | 'warn' | 'err'; text: string } | null>(null);
  const lastDestRef = useRef('');

  const runGuiaLookup = async (
    target: 'transp' | 'dest',
    rawId: string,
    forceSri = false
  ) => {
    const normalized = normalizeEcuadorId(rawId);
    const setMsg = target === 'transp' ? setTranspMsg : setDestMsg;
    const setBusy = target === 'transp' ? setTranspLoading : setDestLoading;
    const lastRef = target === 'transp' ? lastTranspRef : lastDestRef;

    if (!/^\d{10}$/.test(normalized) && !/^\d{13}$/.test(normalized)) {
      if (forceSri) {
        setMsg({ tone: 'err', text: 'Ingresa una cédula (10 dígitos) o RUC (13 dígitos).' });
      }
      return;
    }
    if (normalized === '9999999999999') return;
    if (!forceSri && lastRef.current === normalized) return;
    lastRef.current = normalized;

    if (target === 'dest' && !forceSri) {
      const localMatch = clients.find((c) => normalizeEcuadorId(c.identificacion) === normalized);
      if (localMatch) {
        setIdentificacionDest(normalized);
        setRazonSocialDest(localMatch.razonSocial);
        if (localMatch.direccion) setDirDestinatario(localMatch.direccion);
        setMsg({ tone: 'ok', text: 'Cargado automáticamente desde tu catálogo.' });
        return;
      }
    }

    setBusy(true);
    setMsg(null);
    try {
      const res = await lookupIdentificacionApi(normalized, { forceSri });
      if (target === 'transp') {
        setIdTransportista(res.identificacion);
        if (res.tipo === '04' || res.tipo === '05' || res.tipo === '06') {
          setTipoIdTransp(res.tipo);
        }
        if (res.razonSocial) setRazonSocialTransp(res.razonSocial);
      } else {
        setIdentificacionDest(res.identificacion);
        if (res.razonSocial) setRazonSocialDest(res.razonSocial);
        if (res.direccion) setDirDestinatario(res.direccion);
      }
      setMsg({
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
      setMsg({
        tone: 'err',
        text: err instanceof Error ? err.message : 'No se pudo consultar el SRI.',
      });
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const clean = idTransportista.trim();
    if (!/^\d{10}$/.test(clean) && !/^\d{13}$/.test(clean)) return;
    if (lastTranspRef.current === clean) return;
    const t = setTimeout(() => runGuiaLookup('transp', clean, false), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idTransportista]);

  useEffect(() => {
    const clean = identificacionDest.trim();
    if (!/^\d{10}$/.test(clean) && !/^\d{13}$/.test(clean)) return;
    if (clean === '9999999999999' || lastDestRef.current === clean) return;
    const t = setTimeout(() => runGuiaLookup('dest', clean, false), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identificacionDest]);

  const loadGuias = useCallback(async () => {
    if (!ruc) return;
    setLoading(true);
    setError('');
    try {
      const items = await listGuiasApi(ruc);
      setRows(items);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'No se pudieron cargar las guías de remisión.'
      );
    } finally {
      setLoading(false);
    }
  }, [ruc]);

  useEffect(() => {
    loadGuias();
  }, [loadGuias]);

  const applyFactura = (facturaId: string) => {
    const f = facturas.find((item) => item.id === facturaId);
    if (!f) return;
    setIdentificacionDest(f.comprador.identificacion || '');
    setRazonSocialDest(f.comprador.razonSocial || '');
    setDirDestinatario(f.comprador.direccion || '');
    setCodDocSustento('01');
    setNumDocSustento(f.numeroCompleto || '');
    setFechaEmisionSustento(f.fechaEmision || todayISO());
    setMotivoTraslado('Venta de mercadería');
    if (f.items.length > 0) {
      setLines(
        f.items.map((it) => makeLine(it.codigoPrincipal, it.descripcion, it.cantidad))
      );
    }
    setNotice(`Datos y productos cargados desde la factura ${f.numeroCompleto}.`);
    setTimeout(() => setNotice(''), 3500);
  };

  const applyClient = (clientId: string) => {
    const c = clients.find((item) => item.id === clientId);
    if (!c) return;
    setIdentificacionDest(c.identificacion || '');
    setRazonSocialDest(c.razonSocial || '');
    setDirDestinatario(c.direccion || '');
  };

  const applyProductToLine = (lineId: string, productId: string) => {
    const p = products.find((item) => item.id === productId);
    if (!p) return;
    setLines((prev) =>
      prev.map((l) =>
        l.id === lineId
          ? {
              ...l,
              codigoInterno: p.codigoPrincipal,
              descripcion: p.descripcion,
            }
          : l
      )
    );
  };

  const updateLine = (id: string, patch: Partial<GuiaLineDraft>) => {
    setLines((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  };

  const removeLine = (id: string) => {
    setLines((prev) => (prev.length > 1 ? prev.filter((l) => l.id !== id) : prev));
  };

  const totalUnidades = useMemo(
    () => lines.reduce((sum, l) => sum + Math.max(parseFlexibleNumber(l.cantidadText), 0), 0),
    [lines]
  );

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');

    if (!dirPartida.trim()) {
      setError('Ingresa la dirección de partida.');
      return;
    }
    if (!razonSocialTransp.trim() || !idTransportista.trim() || !placa.trim()) {
      setError('Completa razón social, identificación y placa del transportista.');
      return;
    }
    if (!identificacionDest.trim() || !razonSocialDest.trim() || !dirDestinatario.trim()) {
      setError('Completa identificación, razón social y dirección del destinatario.');
      return;
    }
    if (fechaFinTransporte < fechaIniTransporte) {
      setError('La fecha final de traslado no puede ser anterior a la inicial.');
      return;
    }

    const detalles = lines
      .map((l) => ({
        codigoInterno: (l.codigoInterno || 'ITEM').trim(),
        descripcion: l.descripcion.trim(),
        cantidad: parseFlexibleNumber(l.cantidadText),
      }))
      .filter((d) => d.descripcion && d.cantidad > 0);

    if (detalles.length === 0) {
      setError('Agrega al menos un producto o bien con descripción y cantidad mayor a cero.');
      return;
    }

    const fixedTranspId = normalizeEcuadorId(idTransportista);
    const fixedDestId = normalizeEcuadorId(identificacionDest);
    setSubmitting(true);
    try {
      const res = await createGuiaApi(ruc, {
        estab: padLeft(estab || '001', 3),
        ptoEmi: padLeft(ptoEmi || '001', 3),
        ambiente: issuer.ambiente === '2' ? '2' : '1',
        dirPartida: dirPartida.trim(),
        razonSocialTransp: razonSocialTransp.trim().toUpperCase(),
        tipoIdTransp:
          /^\d{10}$/.test(fixedTranspId) || /^\d{13}$/.test(fixedTranspId)
            ? detectTipoIdentificacion(fixedTranspId)
            : tipoIdTransp,
        idTransportista: fixedTranspId,
        placa: placa.trim().toUpperCase(),
        fechaIniTransporte,
        fechaFinTransporte,
        identificacionDest: fixedDestId,
        razonSocialDest: razonSocialDest.trim().toUpperCase(),
        dirDestinatario: dirDestinatario.trim(),
        motivoTraslado: motivoTraslado.trim(),
        codDocSustento: numDocSustento.trim() ? codDocSustento : undefined,
        numDocSustento: numDocSustento.trim() || undefined,
        fechaEmisionSustento: numDocSustento.trim() ? fechaEmisionSustento : undefined,
        ruta: ruta.trim() || undefined,
        detalles,
      });

      const created = res.guia;
      const xml = buildGuiaRemisionXml({
        issuer,
        estab: padLeft(estab || '001', 3),
        ptoEmi: padLeft(ptoEmi || '001', 3),
        secuencial: String(created.secuencial || created.numeroCompleto.split('-')[2] || '1'),
        claveAcceso: created.claveAcceso || '',
        dirPartida: dirPartida.trim(),
        razonSocialTransp: razonSocialTransp.trim().toUpperCase(),
        tipoIdTransp:
          /^\d{10}$/.test(fixedTranspId) || /^\d{13}$/.test(fixedTranspId)
            ? detectTipoIdentificacion(fixedTranspId)
            : tipoIdTransp,
        idTransportista: fixedTranspId,
        placa: placa.trim().toUpperCase(),
        fechaIniTransporteISO: fechaIniTransporte,
        fechaFinTransporteISO: fechaFinTransporte,
        identificacionDest: fixedDestId,
        razonSocialDest: razonSocialDest.trim().toUpperCase(),
        dirDestinatario: dirDestinatario.trim(),
        motivoTraslado: motivoTraslado.trim(),
        codDocSustento: numDocSustento.trim() ? codDocSustento : undefined,
        numDocSustento: numDocSustento.trim() || undefined,
        fechaEmisionSustentoISO: numDocSustento.trim() ? fechaEmisionSustento : undefined,
        ruta: ruta.trim() || undefined,
        detalles,
      });

      setLastXml({
        filename: `GUIA_REMISION_${created.numeroCompleto}.xml`,
        content: xml,
        numero: created.numeroCompleto,
        clave: created.claveAcceso || '',
      });
      setNotice(
        `Guía de remisión ${created.numeroCompleto} registrada con clave de acceso SRI y lista para descargar en XML.`
      );
      setNumDocSustento('');
      setLines([makeLine()]);
      await loadGuias();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo emitir la guía de remisión.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownloadExistingXml = (g: (typeof rows)[number]) => {
    const parts = g.numeroCompleto.split('-');
    const xml = buildGuiaRemisionXml({
      issuer,
      estab: g.estab || parts[0] || '001',
      ptoEmi: g.ptoEmi || parts[1] || '001',
      secuencial: g.secuencial || parts[2] || '1',
      claveAcceso: g.claveAcceso || '',
      dirPartida: g.dirPartida || issuer.dirEstablecimiento || issuer.dirMatriz,
      razonSocialTransp: g.razonSocialTransp,
      tipoIdTransp: g.tipoIdTransp || '04',
      idTransportista: g.idTransportista || '',
      placa: g.placa,
      fechaIniTransporteISO: g.fechaIniTransporte,
      fechaFinTransporteISO: g.fechaFinTransporte,
      identificacionDest: g.identificacionDest || '',
      razonSocialDest: g.razonSocialDest,
      dirDestinatario: g.dirDestinatario || '',
      motivoTraslado: g.motivoTraslado,
      codDocSustento: g.codDocSustento || undefined,
      numDocSustento: g.numDocSustento || undefined,
      fechaEmisionSustentoISO: g.fechaEmisionSustento || undefined,
      ruta: g.ruta || undefined,
      detalles: g.detalles,
    });
    downloadTextFile(`GUIA_REMISION_${g.numeroCompleto}.xml`, xml);
  };

  const handleExportCsv = () => {
    const header = [
      'Numero',
      'FechaInicio',
      'FechaFin',
      'Placa',
      'Transportista',
      'Destinatario',
      'Motivo',
      'Sustento',
      'EstadoSRI',
      'ClaveAcceso',
    ].join(',');
    const body = rows.map((g) =>
      [
        g.numeroCompleto,
        g.fechaIniTransporte,
        g.fechaFinTransporte,
        g.placa,
        `"${(g.razonSocialTransp || '').replace(/"/g, '""')}"`,
        `"${(g.razonSocialDest || '').replace(/"/g, '""')}"`,
        `"${(g.motivoTraslado || '').replace(/"/g, '""')}"`,
        g.numDocSustento || '',
        g.estadoSri,
        g.claveAcceso || '',
      ].join(',')
    );
    downloadTextFile(
      `Guias_Remision_${ruc}_${todayISO()}.csv`,
      [header, ...body].join('\n'),
      'text/csv;charset=utf-8'
    );
  };

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (g) =>
        g.numeroCompleto.toLowerCase().includes(q) ||
        g.placa.toLowerCase().includes(q) ||
        g.razonSocialTransp.toLowerCase().includes(q) ||
        g.razonSocialDest.toLowerCase().includes(q) ||
        (g.numDocSustento || '').toLowerCase().includes(q)
    );
  }, [rows, search]);

  const totalDetallesEmitidos = useMemo(
    () => rows.reduce((sum, g) => sum + g.detalles.length, 0),
    [rows]
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            Guías de remisión (06)
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Sustenta el traslado de mercadería con datos de transportista, ruta, factura de apoyo y
            generación XML v1.1.0 del SRI.
          </p>
        </div>
        <button
          type="button"
          onClick={loadGuias}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Actualizar
        </button>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Guías emitidas</div>
          <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {rows.length}
          </div>
          <div className="mt-0.5 text-xs text-slate-500">
            Secuencial automático por establecimiento y ambiente
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Líneas de mercadería registradas</div>
          <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {totalDetallesEmitidos}
          </div>
          <div className="mt-0.5 text-xs text-slate-500">
            Ambiente actual: {issuer.ambiente === '2' ? 'Producción' : 'Pruebas'}
          </div>
        </div>
      </div>

      {/* Alerts */}
      {error && (
        <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
            <span>{notice}</span>
          </div>
          {lastXml && (
            <button
              type="button"
              onClick={() => downloadTextFile(lastXml.filename, lastXml.content)}
              className="inline-flex items-center gap-1.5 rounded-md border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
            >
              <Download className="h-3.5 w-3.5" />
              Descargar XML {lastXml.numero}
            </button>
          )}
        </div>
      )}

      {/* Tabs */}
      <div className="flex items-center gap-1 border-b border-slate-200">
        <button
          type="button"
          onClick={() => setTab('emitir')}
          className={`border-b-2 px-4 py-2.5 text-sm font-medium transition-colors ${
            tab === 'emitir'
              ? 'border-fiscal-700 text-fiscal-700'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          Emitir guía (06)
        </button>
        <button
          type="button"
          onClick={() => setTab('emitidas')}
          className={`border-b-2 px-4 py-2.5 text-sm font-medium transition-colors ${
            tab === 'emitidas'
              ? 'border-fiscal-700 text-fiscal-700'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          Emitidas ({rows.length})
        </button>
      </div>

      {tab === 'emitir' ? (
        <form onSubmit={handleSubmit} className="space-y-6 rounded-lg border border-slate-200 bg-white p-5">
          {/* Quick-fill from invoice */}
          {facturas.length > 0 && (
            <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5">
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                Cargar datos desde una factura emitida (opcional)
              </label>
              <select
                defaultValue=""
                onChange={(e) => {
                  if (e.target.value) applyFactura(e.target.value);
                }}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs sm:max-w-lg"
              >
                <option value="">Selecciona una factura para autocompletar...</option>
                {facturas
                  .filter((f) => f.estado !== 'ANULADO')
                  .slice(0, 40)
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.numeroCompleto} · {isoToSriDate(f.fechaEmision)} · {f.comprador.razonSocial}
                    </option>
                  ))}
              </select>
            </div>
          )}

          {/* Serie y traslado */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Establecimiento
              </label>
              <input
                type="text"
                value={estab}
                onChange={(e) => setEstab(e.target.value.replace(/\D/g, '').slice(0, 3))}
                placeholder="001"
                className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums focus:border-fiscal-700 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Punto de emisión
              </label>
              <input
                type="text"
                value={ptoEmi}
                onChange={(e) => setPtoEmi(e.target.value.replace(/\D/g, '').slice(0, 3))}
                placeholder="001"
                className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums focus:border-fiscal-700 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Inicio de traslado
              </label>
              <input
                type="date"
                value={fechaIniTransporte}
                onChange={(e) => setFechaIniTransporte(e.target.value)}
                required
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-fiscal-700 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Fin de traslado
              </label>
              <input
                type="date"
                value={fechaFinTransporte}
                onChange={(e) => setFechaFinTransporte(e.target.value)}
                required
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-fiscal-700 focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Dirección de partida
              </label>
              <input
                type="text"
                value={dirPartida}
                onChange={(e) => setDirPartida(e.target.value)}
                required
                placeholder="Calle principal y número, ciudad"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-fiscal-700 focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Ruta (opcional)
              </label>
              <input
                type="text"
                value={ruta}
                onChange={(e) => setRuta(e.target.value)}
                placeholder="Ej. Quito - Guayaquil vía Alóag"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-fiscal-700 focus:outline-none"
              />
            </div>
          </div>

          {/* Transportista */}
          <div className="border-t border-slate-100 pt-5">
            <h2 className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-700">
              <Truck className="h-3.5 w-3.5" />
              Datos del transportista
            </h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Tipo de identificación
                </label>
                <select
                  value={tipoIdTransp}
                  onChange={(e) => setTipoIdTransp(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="04">RUC (04)</option>
                  <option value="05">Cédula (05)</option>
                  <option value="06">Pasaporte (06)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  RUC / Cédula transportista
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={idTransportista}
                    onChange={(e) => {
                      const val = e.target.value.trim();
                      setIdTransportista(val);
                      lastTranspRef.current = '';
                      setTranspMsg(null);
                      if (val.length === 10 || val.length === 13) {
                        setTipoIdTransp(detectTipoIdentificacion(val));
                      }
                    }}
                    onBlur={() => {
                      const fixed = normalizeEcuadorId(idTransportista);
                      if (fixed !== idTransportista) {
                        setIdTransportista(fixed);
                        setTipoIdTransp(detectTipoIdentificacion(fixed));
                        runGuiaLookup('transp', fixed, false);
                      }
                    }}
                    required
                    placeholder="0990000000001"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums focus:border-fiscal-700 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => runGuiaLookup('transp', idTransportista, true)}
                    disabled={transpLoading}
                    title="Consultar transportista en el SRI"
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-300 bg-slate-50 px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                  >
                    {transpLoading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Search className="h-3.5 w-3.5" />
                    )}
                    SRI
                  </button>
                </div>
                {transpMsg && (
                  <p
                    className={`mt-1 text-[11px] leading-snug ${
                      transpMsg.tone === 'ok'
                        ? 'text-emerald-700'
                        : transpMsg.tone === 'warn'
                        ? 'text-amber-700'
                        : 'text-red-700'
                    }`}
                  >
                    {transpMsg.text}
                  </p>
                )}
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Razón social / Nombre
                </label>
                <input
                  type="text"
                  value={razonSocialTransp}
                  onChange={(e) => setRazonSocialTransp(e.target.value)}
                  required
                  placeholder="TRANSPORTES S.A."
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs uppercase focus:border-fiscal-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Placa</label>
                <input
                  type="text"
                  value={placa}
                  onChange={(e) => setPlaca(e.target.value.toUpperCase())}
                  required
                  placeholder="PBA-1234"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs uppercase tabular-nums focus:border-fiscal-700 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Destinatario y documento de sustento */}
          <div className="border-t border-slate-100 pt-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                Destinatario y documento de sustento
              </h2>
              {clients.length > 0 && (
                <select
                  defaultValue=""
                  onChange={(e) => {
                    if (e.target.value) applyClient(e.target.value);
                  }}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="">Elegir cliente del catálogo...</option>
                  {clients.slice(0, 60).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.identificacion} · {c.razonSocial}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Identificación destinatario
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={identificacionDest}
                    onChange={(e) => {
                      setIdentificacionDest(e.target.value.trim());
                      lastDestRef.current = '';
                      setDestMsg(null);
                    }}
                    onBlur={() => {
                      const fixed = normalizeEcuadorId(identificacionDest);
                      if (fixed !== identificacionDest) {
                        setIdentificacionDest(fixed);
                        runGuiaLookup('dest', fixed, false);
                      }
                    }}
                    required
                    placeholder="RUC o Cédula"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums focus:border-fiscal-700 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => runGuiaLookup('dest', identificacionDest, true)}
                    disabled={destLoading}
                    title="Consultar destinatario en el SRI"
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-300 bg-slate-50 px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                  >
                    {destLoading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Search className="h-3.5 w-3.5" />
                    )}
                    SRI
                  </button>
                </div>
                {destMsg && (
                  <p
                    className={`mt-1 text-[11px] leading-snug ${
                      destMsg.tone === 'ok'
                        ? 'text-emerald-700'
                        : destMsg.tone === 'warn'
                        ? 'text-amber-700'
                        : 'text-red-700'
                    }`}
                  >
                    {destMsg.text}
                  </p>
                )}
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Razón social destinatario
                </label>
                <input
                  type="text"
                  value={razonSocialDest}
                  onChange={(e) => setRazonSocialDest(e.target.value)}
                  required
                  placeholder="CLIENTE DESTINO S.A."
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs uppercase focus:border-fiscal-700 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Dirección de destino
                </label>
                <input
                  type="text"
                  value={dirDestinatario}
                  onChange={(e) => setDirDestinatario(e.target.value)}
                  required
                  placeholder="Dirección exacta de entrega"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-fiscal-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Motivo de traslado
                </label>
                <input
                  type="text"
                  list="motivos-traslado-list"
                  value={motivoTraslado}
                  onChange={(e) => setMotivoTraslado(e.target.value)}
                  required
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-fiscal-700 focus:outline-none"
                />
                <datalist id="motivos-traslado-list">
                  {MOTIVOS_TRASLADO_SUGERIDOS.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Doc. sustento (opcional)
                </label>
                <select
                  value={codDocSustento}
                  onChange={(e) => setCodDocSustento(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="01">Factura (01)</option>
                  <option value="03">Liquidación de compra (03)</option>
                  <option value="04">Nota de crédito (04)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Nro. documento sustento
                </label>
                <input
                  type="text"
                  value={numDocSustento}
                  onChange={(e) => setNumDocSustento(e.target.value)}
                  placeholder="001-001-000000123"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums focus:border-fiscal-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Fecha doc. sustento
                </label>
                <input
                  type="date"
                  value={fechaEmisionSustento}
                  onChange={(e) => setFechaEmisionSustento(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-fiscal-700 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Detalle de mercadería */}
          <div className="border-t border-slate-100 pt-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                Detalle de mercadería a trasladar
              </h2>
              <button
                type="button"
                onClick={() => setLines((prev) => [...prev, makeLine()])}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Agregar ítem
              </button>
            </div>
            <div className="overflow-x-auto rounded-md border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-3 py-2 font-medium w-32">Código</th>
                    <th className="px-3 py-2 font-medium">Descripción</th>
                    <th className="px-3 py-2 font-medium text-right w-28">Cantidad</th>
                    {products.length > 0 && (
                      <th className="px-3 py-2 font-medium w-44">Del catálogo</th>
                    )}
                    <th className="px-3 py-2 w-10" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {lines.map((l) => (
                    <tr key={l.id}>
                      <td className="px-2 py-2">
                        <input
                          type="text"
                          value={l.codigoInterno}
                          onChange={(e) => updateLine(l.id, { codigoInterno: e.target.value })}
                          placeholder="COD-01"
                          className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono text-xs focus:border-fiscal-700 focus:outline-none"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          type="text"
                          value={l.descripcion}
                          onChange={(e) => updateLine(l.id, { descripcion: e.target.value })}
                          required
                          placeholder="Descripción de la mercadería"
                          className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs focus:border-fiscal-700 focus:outline-none"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={l.cantidadText}
                          onChange={(e) => updateLine(l.id, { cantidadText: e.target.value })}
                          className="w-full rounded border border-slate-300 px-2 py-1.5 text-right font-mono text-xs tabular-nums focus:border-fiscal-700 focus:outline-none"
                        />
                      </td>
                      {products.length > 0 && (
                        <td className="px-2 py-2">
                          <select
                            defaultValue=""
                            onChange={(e) => {
                              if (e.target.value) applyProductToLine(l.id, e.target.value);
                            }}
                            className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                          >
                            <option value="">Elegir...</option>
                            {products.slice(0, 60).map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.codigoPrincipal} · {p.descripcion}
                              </option>
                            ))}
                          </select>
                        </td>
                      )}
                      <td className="px-2 py-2 text-center">
                        <button
                          type="button"
                          onClick={() => removeLine(l.id)}
                          disabled={lines.length === 1}
                          className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30"
                          aria-label="Eliminar fila"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Submit bar */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-4">
            <div className="text-xs text-slate-600">
              Total de unidades:{' '}
              <span className="font-mono font-bold tabular-nums text-slate-900">
                {formatDisplayDecimal(totalUnidades, 2)}
              </span>
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 rounded-md bg-fiscal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-fiscal-800 disabled:opacity-60"
            >
              <Truck className="h-4 w-4" />
              {submitting ? 'Registrando guía...' : 'Emitir guía de remisión (06)'}
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative w-full max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar por número, placa, destinatario..."
                className="w-full rounded-md border border-slate-300 py-2 pl-8 pr-3 text-xs focus:border-fiscal-700 focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={rows.length === 0}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              Exportar CSV
            </button>
          </div>

          {filteredRows.length === 0 ? (
            <div className="rounded-md border border-dashed border-slate-200 py-10 text-center text-xs text-slate-500">
              {rows.length === 0
                ? 'Aún no has emitido guías de remisión en este RUC.'
                : 'No hay resultados para la búsqueda actual.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-3 py-2.5 font-medium">Número</th>
                    <th className="px-3 py-2.5 font-medium">Traslado</th>
                    <th className="px-3 py-2.5 font-medium">Transportista / Placa</th>
                    <th className="px-3 py-2.5 font-medium">Destinatario</th>
                    <th className="px-3 py-2.5 font-medium">Motivo / Sustento</th>
                    <th className="px-3 py-2.5 font-medium text-right">Ítems</th>
                    <th className="px-3 py-2.5 font-medium">Estado</th>
                    <th className="px-3 py-2.5 font-medium text-right">XML</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRows.map((g) => (
                    <tr key={g.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2.5 font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                        {g.numeroCompleto}
                      </td>
                      <td className="px-3 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {isoToSriDate(g.fechaIniTransporte)}
                        {g.fechaFinTransporte !== g.fechaIniTransporte && (
                          <span className="block text-[10px] text-slate-400">
                            al {isoToSriDate(g.fechaFinTransporte)}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-medium text-slate-800">{g.razonSocialTransp}</div>
                        <div className="font-mono text-[11px] text-slate-500">Placa: {g.placa}</div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-medium text-slate-800">{g.razonSocialDest}</div>
                        {g.dirDestinatario && (
                          <div className="max-w-[200px] truncate text-[11px] text-slate-500">
                            {g.dirDestinatario}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="text-slate-700">{g.motivoTraslado}</div>
                        {g.numDocSustento && (
                          <div className="font-mono text-[11px] text-slate-500">
                            Doc: {g.numDocSustento}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                        {g.detalles.length}
                      </td>
                      <td className="px-3 py-2.5 font-medium text-slate-700 whitespace-nowrap">
                        {g.estadoSri}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => handleDownloadExistingXml(g)}
                          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Download className="h-3 w-3" />
                          XML
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
