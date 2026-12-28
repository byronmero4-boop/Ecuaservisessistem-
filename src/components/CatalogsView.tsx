import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import {
  Client,
  CodigoPorcentajeIVA,
  Product,
  TARIFAS_IVA_SRI,
  TIPOS_IDENTIFICACION,
  TipoIdentificacionSRI,
} from '../types/sri';
import {
  detectTipoIdentificacion,
  formatDecimal,
  getTarifaInfo,
  normalizeEcuadorId,
} from '../utils/sri';
import { lookupIdentificacionApi } from '../utils/cloudApi';

interface CatalogsViewProps {
  clients: Client[];
  products: Product[];
  onSaveClient: (client: Client) => void;
  onDeleteClient: (id: string) => void;
  onRepairClientZeros?: () => number;
  onSaveProduct: (product: Product) => void;
  onDeleteProduct: (id: string) => void;
}

export function CatalogsView({
  clients,
  products,
  onSaveClient,
  onDeleteClient,
  onRepairClientZeros,
  onSaveProduct,
  onDeleteProduct,
}: CatalogsViewProps) {
  const [tab, setTab] = useState<'clientes' | 'productos'>('clientes');
  const [editingClient, setEditingClient] = useState<Client | null>(null);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupMsg, setLookupMsg] = useState<{
    tone: 'ok' | 'warn' | 'err';
    text: string;
  } | null>(null);
  const [repairNotice, setRepairNotice] = useState('');
  const lastLookedUpRef = useRef('');

  const missingZeroCount = useMemo(
    () =>
      clients.filter((c) => {
        const clean = c.identificacion.trim();
        return /^\d+$/.test(clean) && (clean.length === 9 || clean.length === 12);
      }).length,
    [clients]
  );

  const runClientLookup = async (rawId: string, forceSri = false) => {
    const normalized = normalizeEcuadorId(rawId);
    if (!/^\d{10}$/.test(normalized) && !/^\d{13}$/.test(normalized)) {
      if (forceSri) {
        setLookupMsg({ tone: 'err', text: 'Ingresa una cédula (10 dígitos) o RUC (13 dígitos).' });
      }
      return;
    }
    if (!forceSri && lastLookedUpRef.current === normalized) return;
    lastLookedUpRef.current = normalized;
    setLookupLoading(true);
    setLookupMsg(null);
    try {
      const res = await lookupIdentificacionApi(normalized, { forceSri });
      setEditingClient((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          identificacion: res.identificacion,
          tipoIdentificacion: res.tipo,
          razonSocial: res.razonSocial || prev.razonSocial,
          direccion: res.direccion || prev.direccion,
          provincia: res.provincia || prev.provincia,
          ciudad: res.ciudad || prev.ciudad,
          email: res.email || prev.email,
          celular: res.celular || prev.celular,
          telefono: res.telefono || prev.telefono,
        };
      });
      if (res.source === 'SRI') {
        setLookupMsg({ tone: 'ok', text: res.mensaje });
      } else if (res.source === 'LOCAL_DB') {
        setLookupMsg({ tone: res.validFormat ? 'ok' : 'warn', text: res.mensaje });
      } else if (res.source === 'VALIDATION_ONLY') {
        setLookupMsg({ tone: 'warn', text: res.mensaje });
      } else {
        setLookupMsg({ tone: 'err', text: res.mensaje });
      }
    } catch (err) {
      setLookupMsg({
        tone: 'err',
        text: err instanceof Error ? err.message : 'No se pudo consultar el SRI.',
      });
    } finally {
      setLookupLoading(false);
    }
  };

  useEffect(() => {
    if (!editingClient) return;
    const digits = editingClient.identificacion.trim();
    if (!/^\d{10}$/.test(digits) && !/^\d{13}$/.test(digits)) return;
    if (digits === '9999999999999') return;
    if (editingClient.razonSocial.trim() && lastLookedUpRef.current === '') {
      // Editing an existing saved client: wait for user to change ID or click Consultar SRI
      lastLookedUpRef.current = digits;
      return;
    }
    const timer = setTimeout(() => {
      runClientLookup(digits, false);
    }, 400);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingClient?.identificacion]);

  const openNewClient = () => {
    lastLookedUpRef.current = '';
    setLookupMsg(null);
    setEditingClient({
      id: `cli-${Date.now()}`,
      tipoIdentificacion: '04',
      identificacion: '',
      razonSocial: '',
      direccion: '',
      telefono: '',
      celular: '',
      email: '',
      provincia: '',
      ciudad: '',
      plaza: '',
    });
  };

  const openNewProduct = () =>
    setEditingProduct({
      id: `prod-${Date.now()}`,
      codigoPrincipal: '',
      codigoAuxiliar: '',
      descripcion: '',
      unidad: 'UN',
      precioUnitario: 0,
      ivaCodigo: '4',
      iceValor: 0,
    });

  const submitClient = (e: FormEvent) => {
    e.preventDefault();
    if (!editingClient || !editingClient.identificacion.trim() || !editingClient.razonSocial.trim()) return;
    const fixedId = normalizeEcuadorId(editingClient.identificacion);
    onSaveClient({
      ...editingClient,
      identificacion: fixedId,
      tipoIdentificacion:
        /^\d{10}$/.test(fixedId) || /^\d{13}$/.test(fixedId)
          ? detectTipoIdentificacion(fixedId)
          : editingClient.tipoIdentificacion,
      razonSocial: editingClient.razonSocial.trim().toUpperCase(),
      direccion: editingClient.direccion.trim().toUpperCase(),
      provincia: editingClient.provincia.trim().toUpperCase(),
      ciudad: editingClient.ciudad.trim().toUpperCase(),
      plaza: editingClient.plaza.trim().toUpperCase(),
    });
    setEditingClient(null);
    setLookupMsg(null);
  };

  const submitProduct = (e: FormEvent) => {
    e.preventDefault();
    if (!editingProduct || !editingProduct.descripcion.trim()) return;
    onSaveProduct({
      ...editingProduct,
      codigoPrincipal: editingProduct.codigoPrincipal.trim() || 'ITEM',
      codigoAuxiliar: editingProduct.codigoAuxiliar.trim() || editingProduct.codigoPrincipal.trim() || 'ITEM',
      descripcion: editingProduct.descripcion.trim().toUpperCase(),
      unidad: editingProduct.unidad.trim() || 'UN',
    });
    setEditingProduct(null);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Catálogos</h1>
          <p className="mt-1 text-sm text-slate-500">
            Administra clientes frecuentes y productos o servicios para agilizar la facturación
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {tab === 'clientes' && missingZeroCount > 0 && onRepairClientZeros && (
            <button
              type="button"
              onClick={() => {
                const fixed = onRepairClientZeros();
                setRepairNotice(
                  `Se restauró el 0 inicial en ${fixed} registro(s) y se guardó correctamente.`
                );
                setTimeout(() => setRepairNotice(''), 3500);
              }}
              className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 hover:bg-amber-100 whitespace-nowrap"
            >
              Corregir 0 inicial ({missingZeroCount})
            </button>
          )}
          <button
            type="button"
            onClick={tab === 'clientes' ? openNewClient : openNewProduct}
            className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-4 py-2 text-xs font-medium text-white hover:bg-fiscal-800 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            {tab === 'clientes' ? 'Nuevo cliente' : 'Nuevo producto'}
          </button>
        </div>
      </div>
      {repairNotice && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs text-emerald-800">
          {repairNotice}
        </div>
      )}

      {/* Tabs */}
      <div className="inline-flex items-center gap-1 rounded-md bg-slate-200/70 p-0.5">
        <button
          type="button"
          onClick={() => setTab('clientes')}
          className={`rounded px-4 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
            tab === 'clientes' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Clientes ({clients.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('productos')}
          className={`rounded px-4 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
            tab === 'productos' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Productos y servicios ({products.length})
        </button>
      </div>

      {/* Inline editor modals */}
      {editingClient && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={submitClient}
            className="w-full max-w-xl rounded-lg border border-slate-200 bg-white p-6"
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Datos del cliente</h2>
              <button
                type="button"
                onClick={() => setEditingClient(null)}
                className="rounded p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Tipo ID</label>
                <select
                  value={editingClient.tipoIdentificacion}
                  onChange={(e) =>
                    setEditingClient({
                      ...editingClient,
                      tipoIdentificacion: e.target.value as TipoIdentificacionSRI,
                    })
                  }
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  {TIPOS_IDENTIFICACION.map((t) => (
                    <option key={t.codigo} value={t.codigo}>
                      {t.codigo} · {t.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Identificación *
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    required
                    value={editingClient.identificacion}
                    onChange={(e) => {
                      const val = e.target.value.trim();
                      lastLookedUpRef.current = '';
                      setLookupMsg(null);
                      setEditingClient({
                        ...editingClient,
                        identificacion: val,
                        tipoIdentificacion:
                          val.length === 10 || val.length === 13
                            ? detectTipoIdentificacion(val)
                            : editingClient.tipoIdentificacion,
                      });
                    }}
                    onBlur={() => {
                      const fixed = normalizeEcuadorId(editingClient.identificacion);
                      if (fixed !== editingClient.identificacion) {
                        setEditingClient((prev) =>
                          prev
                            ? {
                                ...prev,
                                identificacion: fixed,
                                tipoIdentificacion: detectTipoIdentificacion(fixed),
                              }
                            : prev
                        );
                        runClientLookup(fixed, false);
                      }
                    }}
                    placeholder="0912345678001"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={() => runClientLookup(editingClient.identificacion, true)}
                    disabled={lookupLoading}
                    title="Validar y autocompletar datos desde el SRI"
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-300 bg-slate-50 px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                  >
                    {lookupLoading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Search className="h-3.5 w-3.5" />
                    )}
                    SRI
                  </button>
                </div>
                {lookupMsg && (
                  <p
                    className={`mt-1 text-[11px] leading-snug ${
                      lookupMsg.tone === 'ok'
                        ? 'text-emerald-700'
                        : lookupMsg.tone === 'warn'
                        ? 'text-amber-700'
                        : 'text-red-700'
                    }`}
                  >
                    {lookupMsg.text}
                  </p>
                )}
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-600">Razón Social *</label>
                <input
                  type="text"
                  required
                  value={editingClient.razonSocial}
                  onChange={(e) =>
                    setEditingClient({ ...editingClient, razonSocial: e.target.value })
                  }
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs uppercase"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-600">Dirección</label>
                <input
                  type="text"
                  value={editingClient.direccion}
                  onChange={(e) =>
                    setEditingClient({ ...editingClient, direccion: e.target.value })
                  }
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs uppercase"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Correo</label>
                <input
                  type="email"
                  value={editingClient.email}
                  onChange={(e) => setEditingClient({ ...editingClient, email: e.target.value })}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Teléfono / Celular</label>
                <input
                  type="text"
                  value={editingClient.celular}
                  onChange={(e) => setEditingClient({ ...editingClient, celular: e.target.value })}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Provincia</label>
                <input
                  type="text"
                  value={editingClient.provincia}
                  onChange={(e) =>
                    setEditingClient({ ...editingClient, provincia: e.target.value })
                  }
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs uppercase"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Ciudad</label>
                <input
                  type="text"
                  value={editingClient.ciudad}
                  onChange={(e) => setEditingClient({ ...editingClient, ciudad: e.target.value })}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs uppercase"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingClient(null)}
                className="rounded-md border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-md bg-fiscal-700 px-4 py-2 text-xs font-medium text-white hover:bg-fiscal-800"
              >
                Guardar cliente
              </button>
            </div>
          </form>
        </div>
      )}

      {editingProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={submitProduct}
            className="w-full max-w-lg rounded-lg border border-slate-200 bg-white p-6"
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Datos del producto / servicio</h2>
              <button
                type="button"
                onClick={() => setEditingProduct(null)}
                className="rounded p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Código principal *</label>
                <input
                  type="text"
                  required
                  value={editingProduct.codigoPrincipal}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, codigoPrincipal: e.target.value })
                  }
                  className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Unidad</label>
                <input
                  type="text"
                  value={editingProduct.unidad}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, unidad: e.target.value })
                  }
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-600">Descripción *</label>
                <input
                  type="text"
                  required
                  value={editingProduct.descripcion}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, descripcion: e.target.value })
                  }
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs uppercase"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Precio unitario sin IVA ($)
                </label>
                <input
                  type="number"
                  step="0.000001"
                  min="0"
                  required
                  value={editingProduct.precioUnitario}
                  onChange={(e) =>
                    setEditingProduct({
                      ...editingProduct,
                      precioUnitario: parseFloat(e.target.value) || 0,
                    })
                  }
                  className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Tarifa IVA</label>
                <select
                  value={editingProduct.ivaCodigo}
                  onChange={(e) =>
                    setEditingProduct({
                      ...editingProduct,
                      ivaCodigo: e.target.value as CodigoPorcentajeIVA,
                    })
                  }
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  {TARIFAS_IVA_SRI.map((t) => (
                    <option key={t.codigo} value={t.codigo}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Stock actual
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={editingProduct.stock ?? 0}
                  onChange={(e) =>
                    setEditingProduct({
                      ...editingProduct,
                      stock: parseFloat(e.target.value) || 0,
                    })
                  }
                  className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Stock mínimo (alerta)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={editingProduct.stockMinimo ?? 0}
                  onChange={(e) =>
                    setEditingProduct({
                      ...editingProduct,
                      stockMinimo: parseFloat(e.target.value) || 0,
                    })
                  }
                  className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingProduct(null)}
                className="rounded-md border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-md bg-fiscal-700 px-4 py-2 text-xs font-medium text-white hover:bg-fiscal-800"
              >
                Guardar producto
              </button>
            </div>
          </form>
        </div>
      )}

      {/* List table */}
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        {tab === 'clientes' ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left font-medium text-slate-600">
                  <th className="px-4 py-2.5">Identificación</th>
                  <th className="px-4 py-2.5">Razón Social</th>
                  <th className="px-4 py-2.5">Correo</th>
                  <th className="px-4 py-2.5">Ciudad</th>
                  <th className="px-4 py-2.5 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {clients.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 font-mono tabular-nums text-slate-800">
                      {normalizeEcuadorId(c.identificacion)}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-900">{c.razonSocial}</td>
                    <td className="px-4 py-2.5 text-slate-600">{c.email || '-'}</td>
                    <td className="px-4 py-2.5 text-slate-600">{c.ciudad || '-'}</td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          lastLookedUpRef.current = '';
                          setLookupMsg(null);
                          setEditingClient({
                            ...c,
                            identificacion: normalizeEcuadorId(c.identificacion),
                          });
                        }}
                        className="rounded p-1.5 text-slate-600 hover:bg-slate-100"
                        title="Editar"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteClient(c.id)}
                        className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                        title="Eliminar"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left font-medium text-slate-600">
                  <th className="px-4 py-2.5">Código</th>
                  <th className="px-4 py-2.5">Descripción</th>
                  <th className="px-4 py-2.5 text-center">Unidad</th>
                  <th className="px-4 py-2.5 text-center">Tarifa IVA</th>
                  <th className="px-4 py-2.5 text-right">Stock</th>
                  <th className="px-4 py-2.5 text-right">Precio Unit.</th>
                  <th className="px-4 py-2.5 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {products.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 font-mono tabular-nums text-slate-800">
                      {p.codigoPrincipal}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-900">{p.descripcion}</td>
                    <td className="px-4 py-2.5 text-center text-slate-600">{p.unidad}</td>
                    <td className="px-4 py-2.5 text-center text-slate-600">
                      {getTarifaInfo(p.ivaCodigo).label}
                    </td>
                    <td
                      className={`px-4 py-2.5 text-right font-mono tabular-nums ${
                        typeof p.stock === 'number' &&
                        typeof p.stockMinimo === 'number' &&
                        p.stock <= p.stockMinimo
                          ? 'font-semibold text-red-700'
                          : 'text-slate-700'
                      }`}
                    >
                      {typeof p.stock === 'number' ? p.stock : '-'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900">
                      ${formatDecimal(p.precioUnitario, 6)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => setEditingProduct({ ...p })}
                        className="rounded p-1.5 text-slate-600 hover:bg-slate-100"
                        title="Editar"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteProduct(p.id)}
                        className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                        title="Eliminar"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
