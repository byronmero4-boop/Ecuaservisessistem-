import { FormEvent, useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  Ban,
  Download,
  FileText,
  Link2,
  Package,
  Pencil,
  Plus,
  Search,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import {
  Client,
  Comprobante,
  DocumentoComercial,
  EstadoComercialDoc,
  InventarioMovimiento,
  IssuerConfig,
  Product,
  TipoComercialDoc,
} from '../types/sri';
import { formatMoney, isoToSriDate, round2 } from '../utils/sri';
import { generateComercialPdf } from '../utils/comercialPdf';
import { ComercialForm } from './ComercialForm';

interface ComercialViewProps {
  issuer: IssuerConfig;
  clients: Client[];
  products: Product[];
  facturas: Comprobante[];
  comercialDocs: DocumentoComercial[];
  movimientos: InventarioMovimiento[];
  onSaveDoc: (doc: DocumentoComercial) => void;
  onUpdateStatus: (id: string, estado: EstadoComercialDoc) => void;
  onDeleteDoc: (id: string) => void;
  onLinkFactura: (comercialId: string, factura: Pick<Comprobante, 'id' | 'numeroCompleto'>) => void;
  onConvertToFactura: (doc: DocumentoComercial) => void;
  onAdjustStock: (params: {
    productId: string;
    tipo: 'ENTRADA' | 'SALIDA' | 'AJUSTE';
    cantidad: number;
    referencia: string;
    nota?: string;
  }) => void;
  onViewFactura: (doc: Comprobante) => void;
}

type ComercialTab = 'cotizaciones' | 'notas-entrega' | 'inventario';

export function ComercialView({
  issuer,
  clients,
  products,
  facturas,
  comercialDocs,
  movimientos,
  onSaveDoc,
  onUpdateStatus,
  onDeleteDoc,
  onLinkFactura,
  onConvertToFactura,
  onAdjustStock,
  onViewFactura,
}: ComercialViewProps) {
  const [tab, setTab] = useState<ComercialTab>('cotizaciones');
  const [search, setSearch] = useState('');
  const [editorTipo, setEditorTipo] = useState<TipoComercialDoc | null>(null);
  const [editingDoc, setEditingDoc] = useState<DocumentoComercial | null>(null);
  const [fromCotizacion, setFromCotizacion] = useState<DocumentoComercial | null>(null);

  // Link to existing factura modal
  const [linkingDoc, setLinkingDoc] = useState<DocumentoComercial | null>(null);
  const [selectedFacturaId, setSelectedFacturaId] = useState('');

  // Manual stock adjustment modal
  const [stockModalOpen, setStockModalOpen] = useState(false);
  const [adjProductId, setAdjProductId] = useState(products[0]?.id || '');
  const [adjTipo, setAdjTipo] = useState<'ENTRADA' | 'SALIDA' | 'AJUSTE'>('ENTRADA');
  const [adjCantidad, setAdjCantidad] = useState('1');
  const [adjRef, setAdjRef] = useState('');
  const [adjNota, setAdjNota] = useState('');

  const cotizaciones = useMemo(
    () => comercialDocs.filter((d) => d.tipo === 'COT'),
    [comercialDocs]
  );
  const notasEntrega = useMemo(
    () => comercialDocs.filter((d) => d.tipo === 'NE'),
    [comercialDocs]
  );

  const nextSeq = (tipo: TipoComercialDoc) => {
    const same = comercialDocs.filter((d) => d.tipo === tipo);
    const max = same.reduce((m, d) => Math.max(m, d.secuencial || 0), 0);
    return max + 1;
  };

  const activeList = useMemo(() => {
    const base = tab === 'cotizaciones' ? cotizaciones : notasEntrega;
    const q = search.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (d) =>
        d.numero.toLowerCase().includes(q) ||
        d.cliente.razonSocial.toLowerCase().includes(q) ||
        d.cliente.identificacion.toLowerCase().includes(q) ||
        (d.facturaNumero || '').toLowerCase().includes(q)
    );
  }, [tab, cotizaciones, notasEntrega, search]);

  const lowStockCount = products.filter(
    (p) => typeof p.stock === 'number' && typeof p.stockMinimo === 'number' && p.stock <= p.stockMinimo
  ).length;

  const pendingToInvoiceAmount = round2(
    notasEntrega
      .filter((n) => n.estado !== 'FACTURADA' && n.estado !== 'ANULADA')
      .reduce((s, n) => s + n.totales.importeTotal, 0)
  );

  if (editorTipo) {
    return (
      <ComercialForm
        tipo={editorTipo}
        nextSecuencial={nextSeq(editorTipo)}
        clients={clients}
        products={products}
        editingDoc={editingDoc}
        fromCotizacion={fromCotizacion}
        onSave={(doc) => {
          onSaveDoc(doc);
          setTab(doc.tipo === 'COT' ? 'cotizaciones' : 'notas-entrega');
          setEditorTipo(null);
          setEditingDoc(null);
          setFromCotizacion(null);
        }}
        onCancel={() => {
          setEditorTipo(null);
          setEditingDoc(null);
          setFromCotizacion(null);
        }}
      />
    );
  }

  const handleConfirmLink = () => {
    if (!linkingDoc || !selectedFacturaId) return;
    const f = facturas.find((doc) => doc.id === selectedFacturaId);
    if (!f) return;
    onLinkFactura(linkingDoc.id, { id: f.id, numeroCompleto: f.numeroCompleto });
    setLinkingDoc(null);
    setSelectedFacturaId('');
  };

  const handleStockSubmit = (e: FormEvent) => {
    e.preventDefault();
    const targetId = adjProductId || products[0]?.id;
    if (!targetId) return;
    onAdjustStock({
      productId: targetId,
      tipo: adjTipo,
      cantidad: parseFloat(adjCantidad) || 0,
      referencia: adjRef || (adjTipo === 'ENTRADA' ? 'Ingreso a bodega' : adjTipo === 'SALIDA' ? 'Salida manual' : 'Toma física'),
      nota: adjNota,
    });
    setStockModalOpen(false);
    setAdjCantidad('1');
    setAdjRef('');
    setAdjNota('');
  };

  const statusColor = (estado: EstadoComercialDoc) => {
    if (estado === 'FACTURADA') return 'font-semibold text-emerald-700';
    if (estado === 'ANULADA') return 'font-medium text-red-700';
    if (estado === 'APROBADA' || estado === 'ENTREGADA') return 'font-medium text-fiscal-700';
    return 'text-slate-600';
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            Cotizaciones, notas de entrega e inventario
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Cotiza existencias, registra salidas de bodega con notas de entrega y crúzalas o
            conviértelas en facturas SRI.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setEditingDoc(null);
              setFromCotizacion(null);
              setEditorTipo('COT');
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Nueva cotización
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingDoc(null);
              setFromCotizacion(null);
              setEditorTipo('NE');
            }}
            className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-fiscal-800 whitespace-nowrap"
          >
            <Truck className="h-3.5 w-3.5" />
            Nueva nota de entrega
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Cotizaciones activas
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {cotizaciones.filter((c) => c.estado !== 'ANULADA' && c.estado !== 'FACTURADA').length}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Total registradas: {cotizaciones.length}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Notas de entrega por facturar
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-fiscal-700">
            {formatMoney(pendingToInvoiceAmount)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {notasEntrega.filter((n) => n.estado !== 'FACTURADA' && n.estado !== 'ANULADA').length}{' '}
            entrega(s) pendiente(s) de cruce
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Productos en catálogo
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {products.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">{movimientos.length} movimientos kardex</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Alertas de stock bajo
          </div>
          <div
            className={`mt-1.5 font-mono text-2xl font-bold tabular-nums ${
              lowStockCount > 0 ? 'text-amber-700' : 'text-slate-900'
            }`}
          >
            {lowStockCount}
          </div>
          <div className="mt-1 text-xs text-slate-500">Productos en o bajo mínimo</div>
        </div>
      </div>

      {/* Tabs Container */}
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-3">
          <div className="flex overflow-x-auto">
            {([
              { id: 'cotizaciones' as const, label: 'Cotizaciones', count: cotizaciones.length },
              { id: 'notas-entrega' as const, label: 'Notas de entrega', count: notasEntrega.length },
              { id: 'inventario' as const, label: 'Inventario y kardex', count: products.length },
            ]).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`border-b-2 px-4 py-3 text-xs font-medium whitespace-nowrap ${
                  tab === t.id
                    ? 'border-fiscal-700 text-fiscal-700'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                {t.label}
                <span className="ml-1.5 font-mono text-[11px] tabular-nums text-slate-400">
                  ({t.count})
                </span>
              </button>
            ))}
          </div>

          {tab !== 'inventario' ? (
            <div className="relative my-2 w-full sm:w-64">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar número, cliente o factura..."
                className="w-full rounded-md border border-slate-300 py-1.5 pl-8 pr-3 text-xs focus:border-fiscal-700 focus:outline-none"
              />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setAdjProductId(products[0]?.id || '');
                setStockModalOpen(true);
              }}
              disabled={products.length === 0}
              className="my-2 inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-fiscal-800 disabled:opacity-50"
            >
              <Package className="h-3.5 w-3.5" />
              Entrada / ajuste stock
            </button>
          )}
        </div>

        {tab !== 'inventario' ? (
          activeList.length === 0 ? (
            <div className="px-6 py-12 text-center text-xs text-slate-500">
              No hay {tab === 'cotizaciones' ? 'cotizaciones' : 'notas de entrega'} registradas todavía.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[920px] text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                    <th className="px-4 py-2.5">Número</th>
                    <th className="px-4 py-2.5">Fecha</th>
                    <th className="px-4 py-2.5">Cliente</th>
                    <th className="px-4 py-2.5">Estado</th>
                    <th className="px-4 py-2.5">Factura cruzada</th>
                    <th className="px-4 py-2.5 text-right">Total</th>
                    <th className="px-4 py-2.5 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeList.map((doc) => {
                    const linkedFactura = doc.facturaId
                      ? facturas.find((f) => f.id === doc.facturaId)
                      : undefined;
                    return (
                      <tr key={doc.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 font-mono font-semibold tabular-nums text-fiscal-700 whitespace-nowrap">
                          {doc.numero}
                          {doc.origenCotizacionNumero && (
                            <div className="font-mono text-[10px] font-normal text-slate-400">
                              de {doc.origenCotizacionNumero}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {isoToSriDate(doc.fechaEmision)}
                        </td>
                        <td className="max-w-[220px] truncate px-4 py-2.5 text-slate-800">
                          {doc.cliente.razonSocial}
                        </td>
                        <td className={`px-4 py-2.5 whitespace-nowrap ${statusColor(doc.estado)}`}>
                          {doc.estado}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11px] tabular-nums whitespace-nowrap">
                          {doc.facturaNumero ? (
                            linkedFactura ? (
                              <button
                                type="button"
                                onClick={() => onViewFactura(linkedFactura)}
                                className="text-emerald-700 hover:underline font-semibold"
                              >
                                {doc.facturaNumero}
                              </button>
                            ) : (
                              <span className="text-emerald-700 font-semibold">
                                {doc.facturaNumero}
                              </span>
                            )
                          ) : (
                            <span className="text-slate-400">Pendiente</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                          {formatMoney(doc.totales.importeTotal)}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => generateComercialPdf(doc, issuer)}
                              title="Descargar PDF"
                              className="rounded p-1.5 text-slate-600 hover:bg-slate-100 hover:text-fiscal-700"
                            >
                              <Download className="h-3.5 w-3.5" />
                            </button>
                            {doc.tipo === 'COT' && doc.estado !== 'ANULADA' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingDoc(null);
                                  setFromCotizacion(doc);
                                  setEditorTipo('NE');
                                }}
                                title="Convertir a Nota de Entrega"
                                className="rounded p-1.5 text-slate-600 hover:bg-fiscal-50 hover:text-fiscal-700"
                              >
                                <Truck className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {doc.estado !== 'ANULADA' && doc.estado !== 'FACTURADA' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onConvertToFactura(doc)}
                                  title="Facturar (convertir a Factura SRI)"
                                  className="rounded p-1.5 text-emerald-700 hover:bg-emerald-50"
                                >
                                  <FileText className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setLinkingDoc(doc);
                                    setSelectedFacturaId(facturas[0]?.id || '');
                                  }}
                                  title="Cruzar con factura existente"
                                  className="rounded p-1.5 text-slate-600 hover:bg-slate-100 hover:text-fiscal-700"
                                >
                                  <Link2 className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setFromCotizacion(null);
                                setEditingDoc(doc);
                                setEditorTipo(doc.tipo);
                              }}
                              title="Editar"
                              className="rounded p-1.5 text-slate-600 hover:bg-slate-100"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateStatus(
                                  doc.id,
                                  doc.estado === 'ANULADA'
                                    ? doc.tipo === 'COT'
                                      ? 'PENDIENTE'
                                      : 'ENTREGADA'
                                    : 'ANULADA'
                                )
                              }
                              title={doc.estado === 'ANULADA' ? 'Reactivar' : 'Anular'}
                              className="rounded p-1.5 text-slate-600 hover:bg-amber-50 hover:text-amber-700"
                            >
                              <Ban className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteDoc(doc.id)}
                              title="Eliminar"
                              className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : (
          <div className="grid grid-cols-1 divide-y divide-slate-200 lg:grid-cols-12 lg:divide-x lg:divide-y-0">
            {/* Stock Table */}
            <div className="overflow-x-auto lg:col-span-7">
              <div className="border-b border-slate-100 bg-slate-50 px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Existencias actuales por producto
              </div>
              {products.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  Agrega productos en Catálogos para controlar sus existencias aquí.
                </div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] font-medium text-slate-500">
                      <th className="px-4 py-2">Código</th>
                      <th className="px-4 py-2">Producto</th>
                      <th className="px-4 py-2 text-right">Stock</th>
                      <th className="px-4 py-2 text-right">Mín.</th>
                      <th className="px-4 py-2 text-right">Precio</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {products.map((p) => {
                      const stockVal = Number(p.stock ?? 0);
                      const minVal = p.stockMinimo ?? 0;
                      const isLow = typeof p.stock === 'number' && stockVal <= minVal;
                      return (
                        <tr key={p.id} className="hover:bg-slate-50">
                          <td className="px-4 py-2 font-mono text-slate-700">{p.codigoPrincipal}</td>
                          <td className="px-4 py-2 text-slate-800">{p.descripcion}</td>
                          <td
                            className={`px-4 py-2 text-right font-mono font-semibold tabular-nums ${
                              isLow ? 'text-red-700' : 'text-slate-900'
                            }`}
                          >
                            {stockVal}
                          </td>
                          <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-500">
                            {minVal || '-'}
                          </td>
                          <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-700">
                            {formatMoney(p.precioUnitario)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {/* Kardex Log */}
            <div className="lg:col-span-5">
              <div className="border-b border-slate-100 bg-slate-50 px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Movimientos recientes (Kardex)
              </div>
              {movimientos.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  Las salidas por notas de entrega y entradas manuales aparecerán aquí.
                </div>
              ) : (
                <ul className="max-h-[420px] divide-y divide-slate-100 overflow-y-auto text-xs">
                  {movimientos.slice(0, 40).map((m) => (
                    <li key={m.id} className="px-4 py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium text-slate-800">
                          {m.codigoPrincipal} · {m.descripcion}
                        </span>
                        <span
                          className={`shrink-0 font-mono font-semibold tabular-nums ${
                            m.tipo === 'SALIDA' ? 'text-red-700' : 'text-emerald-700'
                          }`}
                        >
                          {m.tipo === 'SALIDA' ? '-' : '+'}
                          {m.cantidad}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center justify-between text-[11px] text-slate-500">
                        <span>
                          {m.tipo} · {m.referencia}
                        </span>
                        <span className="font-mono tabular-nums">Saldo: {m.stockResultante}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Link to Existing Factura Modal */}
      {linkingDoc && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <ArrowRightLeft className="h-4 w-4 text-fiscal-700" />
                Cruzar {linkingDoc.numero} con factura
              </h2>
              <button
                type="button"
                onClick={() => setLinkingDoc(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Total del documento:{' '}
              <span className="font-mono font-semibold text-slate-800">
                {formatMoney(linkingDoc.totales.importeTotal)}
              </span>
            </p>

            <div className="mt-4">
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Selecciona la factura emitida
              </label>
              <select
                value={selectedFacturaId}
                onChange={(e) => setSelectedFacturaId(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                <option value="">Elegir factura...</option>
                {facturas
                  .filter((f) => f.estado !== 'ANULADO')
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.numeroCompleto} · {f.comprador.razonSocial} ({formatMoney(f.totales.importeTotal)})
                    </option>
                  ))}
              </select>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setLinkingDoc(null)}
                className="rounded-md border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmLink}
                disabled={!selectedFacturaId}
                className="rounded-md bg-fiscal-700 px-4 py-2 text-xs font-medium text-white hover:bg-fiscal-800 disabled:opacity-50"
              >
                Confirmar cruce
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Stock Adjustment Modal */}
      {stockModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleStockSubmit}
            className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Movimiento de inventario</h2>
              <button
                type="button"
                onClick={() => setStockModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Producto</label>
              <select
                value={adjProductId}
                onChange={(e) => setAdjProductId(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.codigoPrincipal} — {p.descripcion} (Stock: {p.stock ?? 0})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Tipo</label>
                <select
                  value={adjTipo}
                  onChange={(e) =>
                    setAdjTipo(e.target.value as 'ENTRADA' | 'SALIDA' | 'AJUSTE')
                  }
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="ENTRADA">Entrada (+)</option>
                  <option value="SALIDA">Salida (-)</option>
                  <option value="AJUSTE">Fijar stock exacto</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Cantidad</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={adjCantidad}
                  onChange={(e) => setAdjCantidad(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Referencia</label>
              <input
                type="text"
                value={adjRef}
                onChange={(e) => setAdjRef(e.target.value)}
                placeholder="Ej. Compra #001-002-000012345"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setStockModalOpen(false)}
                className="rounded-md border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-md bg-fiscal-700 px-4 py-2 text-xs font-medium text-white hover:bg-fiscal-800"
              >
                Registrar movimiento
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
