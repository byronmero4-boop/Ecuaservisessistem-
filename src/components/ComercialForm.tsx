import { FormEvent, useMemo, useState } from 'react';
import { ArrowLeft, Plus, Save, Trash2 } from 'lucide-react';
import {
  Client,
  CodigoPorcentajeIVA,
  DocumentItem,
  DocumentoComercial,
  Product,
  TARIFAS_IVA_SRI,
  TIPOS_IDENTIFICACION,
  TipoComercialDoc,
  TipoIdentificacionSRI,
} from '../types/sri';
import {
  calculateItemLine,
  calculateTotals,
  formatMoney,
  padLeft,
  todayISO,
} from '../utils/sri';

interface ComercialFormProps {
  tipo: TipoComercialDoc;
  nextSecuencial: number;
  clients: Client[];
  products: Product[];
  editingDoc?: DocumentoComercial | null;
  fromCotizacion?: DocumentoComercial | null;
  onSave: (doc: DocumentoComercial) => void;
  onCancel: () => void;
}

function makeEmptyLine(): DocumentItem {
  return {
    id: `cl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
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

export function ComercialForm({
  tipo,
  nextSecuencial,
  clients,
  products,
  editingDoc,
  fromCotizacion,
  onSave,
  onCancel,
}: ComercialFormProps) {
  const isQuote = tipo === 'COT';
  const source = editingDoc || fromCotizacion || null;

  const defaultValidDate = () => {
    const d = new Date();
    d.setDate(d.getDate() + 15);
    return d.toISOString().slice(0, 10);
  };

  const [secuencial] = useState<number>(editingDoc ? editingDoc.secuencial : nextSecuencial);
  const numero = `${tipo}-${padLeft(secuencial, 6)}`;

  const [fechaEmision, setFechaEmision] = useState(
    editingDoc?.fechaEmision || todayISO()
  );
  const [fechaValidez, setFechaValidez] = useState(
    editingDoc?.fechaValidez || defaultValidDate()
  );

  const [tipoId, setTipoId] = useState<TipoIdentificacionSRI>(
    source?.cliente.tipoIdentificacion || '04'
  );
  const [identificacion, setIdentificacion] = useState(source?.cliente.identificacion || '');
  const [razonSocial, setRazonSocial] = useState(source?.cliente.razonSocial || '');
  const [direccion, setDireccion] = useState(source?.cliente.direccion || '');
  const [telefono, setTelefono] = useState(source?.cliente.telefono || '');
  const [email, setEmail] = useState(source?.cliente.email || '');
  const [responsable, setResponsable] = useState(
    editingDoc?.responsable || (isQuote ? 'VENTAS' : 'BODEGA')
  );
  const [observaciones, setObservaciones] = useState(
    source?.observaciones || ''
  );
  const [descuentaInventario, setDescuentaInventario] = useState<boolean>(
    editingDoc ? editingDoc.descuentaInventario : !isQuote
  );

  const [items, setItems] = useState<DocumentItem[]>(() => {
    if (source && source.items.length > 0) {
      return source.items.map((it) => ({
        ...it,
        id: `cl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      }));
    }
    return [makeEmptyLine()];
  });

  const [errorMsg, setErrorMsg] = useState('');

  const totales = useMemo(() => calculateTotals(items, 0), [items]);

  const handleSelectClient = (clientId: string) => {
    const c = clients.find((item) => item.id === clientId);
    if (!c) return;
    setTipoId(c.tipoIdentificacion);
    setIdentificacion(c.identificacion);
    setRazonSocial(c.razonSocial);
    setDireccion(c.direccion);
    setTelefono(c.telefono || c.celular || '');
    setEmail(c.email);
  };

  const handlePickProduct = (idx: number, prodId: string) => {
    const p = products.find((item) => item.id === prodId);
    if (!p) return;
    setItems((prev) =>
      prev.map((line, i) =>
        i === idx
          ? {
              ...line,
              codigoPrincipal: p.codigoPrincipal,
              codigoAuxiliar: p.codigoAuxiliar,
              descripcion: p.descripcion,
              unidad: p.unidad,
              precioUnitario: p.precioUnitario,
              ivaCodigo: p.ivaCodigo,
            }
          : line
      )
    );
  };

  const updateItem = (idx: number, patch: Partial<DocumentItem>) => {
    setItems((prev) => prev.map((line, i) => (i === idx ? { ...line, ...patch } : line)));
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    const validItems = items.filter((it) => it.descripcion.trim() && it.cantidad > 0);
    if (validItems.length === 0) {
      setErrorMsg('Agrega al menos un producto o servicio con cantidad mayor a 0.');
      return;
    }

    const doc: DocumentoComercial = {
      id: editingDoc?.id || `${tipo.toLowerCase()}-${Date.now()}`,
      tipo,
      secuencial,
      numero,
      estado: editingDoc?.estado || (isQuote ? 'PENDIENTE' : 'ENTREGADA'),
      fechaEmision,
      fechaValidez: isQuote ? fechaValidez : undefined,
      cliente: {
        tipoIdentificacion: tipoId,
        identificacion: identificacion.trim() || '9999999999999',
        razonSocial: (razonSocial.trim() || 'CONSUMIDOR FINAL').toUpperCase(),
        direccion: direccion.trim().toUpperCase(),
        telefono: telefono.trim(),
        email: email.trim(),
      },
      items: validItems,
      totales: calculateTotals(validItems, 0),
      observaciones: observaciones.trim(),
      responsable: responsable.trim().toUpperCase(),
      descuentaInventario: isQuote ? false : descuentaInventario,
      origenCotizacionId: editingDoc?.origenCotizacionId || fromCotizacion?.id,
      origenCotizacionNumero: editingDoc?.origenCotizacionNumero || fromCotizacion?.numero,
      facturaId: editingDoc?.facturaId,
      facturaNumero: editingDoc?.facturaNumero,
      createdAt: editingDoc?.createdAt || new Date().toISOString(),
    };

    onSave(doc);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50"
            aria-label="Volver"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900">
              {editingDoc
                ? `Editar ${numero}`
                : isQuote
                ? `Nueva cotización (${numero})`
                : `Nueva nota de entrega (${numero})`}
            </h1>
            <p className="text-xs text-slate-500">
              {fromCotizacion
                ? `Generada desde ${fromCotizacion.numero}`
                : isQuote
                ? 'Documento informativo para cotizar inventario sin descontar existencias.'
                : 'Registra la salida física de inventario y queda lista para cruzar con factura.'}
            </p>
          </div>
        </div>

        <button
          type="submit"
          className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-4 py-2 text-xs font-medium text-white hover:bg-fiscal-800"
        >
          <Save className="h-3.5 w-3.5" />
          {editingDoc ? 'Guardar cambios' : isQuote ? 'Guardar cotización' : 'Guardar nota de entrega'}
        </button>
      </div>

      {errorMsg && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700">
          {errorMsg}
        </div>
      )}

      {/* Dates & Client */}
      <section className="rounded-lg border border-slate-200 bg-white p-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Fecha de emisión</label>
            <input
              type="date"
              required
              value={fechaEmision}
              onChange={(e) => setFechaEmision(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums"
            />
          </div>
          {isQuote ? (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Válida hasta</label>
              <input
                type="date"
                value={fechaValidez}
                onChange={(e) => setFechaValidez(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums"
              />
            </div>
          ) : (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Responsable</label>
              <input
                type="text"
                value={responsable}
                onChange={(e) => setResponsable(e.target.value)}
                placeholder="BODEGA / DESPACHO"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs uppercase"
              />
            </div>
          )}
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Cargar cliente del catálogo
            </label>
            <select
              defaultValue=""
              onChange={(e) => handleSelectClient(e.target.value)}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="">Seleccionar cliente registrado...</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.identificacion} — {c.razonSocial}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Tipo ID</label>
            <select
              value={tipoId}
              onChange={(e) => setTipoId(e.target.value as TipoIdentificacionSRI)}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              {TIPOS_IDENTIFICACION.map((t) => (
                <option key={t.codigo} value={t.codigo}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">RUC / Cédula</label>
            <input
              type="text"
              value={identificacion}
              onChange={(e) => setIdentificacion(e.target.value)}
              placeholder="9999999999999"
              className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Cliente / Razón Social
            </label>
            <input
              type="text"
              required
              value={razonSocial}
              onChange={(e) => setRazonSocial(e.target.value)}
              placeholder="NOMBRE O RAZÓN SOCIAL"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs uppercase"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-600">Dirección</label>
            <input
              type="text"
              value={direccion}
              onChange={(e) => setDireccion(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs uppercase"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Teléfono</label>
            <input
              type="text"
              value={telefono}
              onChange={(e) => setTelefono(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Correo</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
            />
          </div>
        </div>

        {!isQuote && !editingDoc && (
          <label className="mt-4 flex items-center gap-2 border-t border-slate-100 pt-3 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={descuentaInventario}
              onChange={(e) => setDescuentaInventario(e.target.checked)}
              className="rounded border-slate-300"
            />
            Descontar automáticamente estas cantidades del inventario al guardar
          </label>
        )}
      </section>

      {/* Items */}
      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
          <h2 className="text-sm font-semibold text-slate-900">Detalle de productos / inventario</h2>
          <button
            type="button"
            onClick={() => setItems((prev) => [...prev, makeEmptyLine()])}
            className="inline-flex items-center gap-1 text-xs font-medium text-fiscal-700 hover:underline"
          >
            <Plus className="h-3.5 w-3.5" />
            Agregar línea
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                <th className="w-40 px-3 py-2">Catálogo</th>
                <th className="w-24 px-3 py-2">Código</th>
                <th className="px-3 py-2">Descripción</th>
                <th className="w-20 px-3 py-2 text-right">Stock</th>
                <th className="w-20 px-3 py-2 text-right">Cant.</th>
                <th className="w-28 px-3 py-2 text-right">Precio Unit.</th>
                <th className="w-24 px-3 py-2">IVA</th>
                <th className="w-24 px-3 py-2 text-right">Subtotal</th>
                <th className="w-10 px-2 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((item, idx) => {
                const line = calculateItemLine(item);
                const prodMatch = products.find(
                  (p) =>
                    item.codigoPrincipal &&
                    p.codigoPrincipal.toUpperCase() === item.codigoPrincipal.toUpperCase()
                );
                const stockNum = prodMatch?.stock;
                const lowStock =
                  !isQuote &&
                  descuentaInventario &&
                  typeof stockNum === 'number' &&
                  item.cantidad > stockNum;

                return (
                  <tr key={item.id}>
                    <td className="px-3 py-2">
                      <select
                        defaultValue=""
                        onChange={(e) => handlePickProduct(idx, e.target.value)}
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                      >
                        <option value="">Elegir...</option>
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.codigoPrincipal} · {p.descripcion}
                            {typeof p.stock === 'number' ? ` (${p.stock})` : ''}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="text"
                        value={item.codigoPrincipal}
                        onChange={(e) => updateItem(idx, { codigoPrincipal: e.target.value })}
                        className="w-full rounded border border-slate-300 px-2 py-1 font-mono text-[11px]"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="text"
                        required
                        value={item.descripcion}
                        onChange={(e) => updateItem(idx, { descripcion: e.target.value })}
                        placeholder="Producto o servicio"
                        className="w-full rounded border border-slate-300 px-2 py-1 text-[11px] uppercase"
                      />
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-mono text-[11px] tabular-nums ${
                        lowStock ? 'font-bold text-red-600' : 'text-slate-500'
                      }`}
                    >
                      {typeof stockNum === 'number' ? stockNum : '-'}
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        value={item.cantidad}
                        onChange={(e) =>
                          updateItem(idx, { cantidad: parseFloat(e.target.value) || 0 })
                        }
                        className="w-full rounded border border-slate-300 px-2 py-1 text-right font-mono text-[11px] tabular-nums"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="number"
                        step="0.0001"
                        min="0"
                        value={item.precioUnitario}
                        onChange={(e) =>
                          updateItem(idx, { precioUnitario: parseFloat(e.target.value) || 0 })
                        }
                        className="w-full rounded border border-slate-300 px-2 py-1 text-right font-mono text-[11px] tabular-nums"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <select
                        value={item.ivaCodigo}
                        onChange={(e) =>
                          updateItem(idx, { ivaCodigo: e.target.value as CodigoPorcentajeIVA })
                        }
                        className="w-full rounded border border-slate-300 bg-white px-1.5 py-1 text-[11px]"
                      >
                        {TARIFAS_IVA_SRI.map((t) => (
                          <option key={t.codigo} value={t.codigo}>
                            {t.shortLabel}%
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-medium tabular-nums text-slate-900">
                      {formatMoney(line.baseImponible)}
                    </td>
                    <td className="px-2 py-2 text-center">
                      {items.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                          className="rounded p-1 text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Footer Totals + Observations */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7">
          <label className="mb-1 block text-xs font-medium text-slate-600">
            Observaciones / condiciones de entrega
          </label>
          <textarea
            rows={4}
            value={observaciones}
            onChange={(e) => setObservaciones(e.target.value)}
            placeholder={
              isQuote
                ? 'Ej. Precios válidos por 15 días. Entrega inmediata según stock.'
                : 'Ej. Entregado en bodega del cliente, pendiente emisión de factura.'
            }
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
          />
        </section>

        <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
          <dl className="space-y-1.5 text-xs">
            <div className="flex justify-between">
              <dt className="text-slate-600">Subtotal IVA 15%</dt>
              <dd className="font-mono tabular-nums text-slate-900">
                {formatMoney(totales.subtotalIva15)}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-600">Subtotal IVA 0%</dt>
              <dd className="font-mono tabular-nums text-slate-900">
                {formatMoney(totales.subtotalIva0)}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-600">Subtotal sin impuestos</dt>
              <dd className="font-mono tabular-nums text-slate-900">
                {formatMoney(totales.totalSinImpuestos)}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-600">IVA total</dt>
              <dd className="font-mono tabular-nums text-slate-900">
                {formatMoney(totales.totalIva)}
              </dd>
            </div>
            <div className="flex justify-between border-t border-slate-200 pt-2 text-sm font-bold">
              <dt className="text-slate-900">Total USD</dt>
              <dd className="font-mono tabular-nums text-fiscal-700">
                {formatMoney(totales.importeTotal)}
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </form>
  );
}
