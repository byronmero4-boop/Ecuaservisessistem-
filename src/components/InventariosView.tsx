import { FormEvent, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Boxes,
  Download,
  Edit3,
  PackagePlus,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import {
  CodigoPorcentajeIVA,
  InventarioMovimiento,
  IssuerConfig,
  Product,
  TARIFAS_IVA_SRI,
} from '../types/sri';
import {
  downloadTextFile,
  formatDecimal,
  formatDisplayDecimal,
  formatMoney,
  isoToSriDate,
  parseFlexibleNumber,
  round2,
  todayISO,
} from '../utils/sri';

interface InventariosViewProps {
  issuer: IssuerConfig;
  products: Product[];
  movimientos: InventarioMovimiento[];
  onSaveProduct: (product: Product) => void;
  onDeleteProduct: (id: string) => void;
  onAdjustStock: (params: {
    productId: string;
    tipo: 'ENTRADA' | 'SALIDA' | 'AJUSTE';
    cantidad: number;
    referencia: string;
    nota?: string;
    costoUnitario?: number;
    fecha?: string;
  }) => void;
}

type InventoryTab = 'existencias' | 'kardex' | 'valorizacion';
type StockFilter = 'ALL' | 'OK' | 'LOW' | 'OUT';

const ACTIVIDAD_LABEL: Record<NonNullable<IssuerConfig['tipoActividad']>, string> = {
  BIENES: 'Venta de bienes',
  SERVICIOS: 'Servicios',
  MIXTO: 'Bienes y servicios',
};

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  if (/[",\n;]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

function getStockStatus(p: Product): 'OUT' | 'LOW' | 'OK' {
  const stock = Number(p.stock ?? 0);
  const min = Number(p.stockMinimo ?? 0);
  if (stock <= 0) return 'OUT';
  if (min > 0 && stock <= min) return 'LOW';
  return 'OK';
}

export function InventariosView({
  issuer,
  products,
  movimientos,
  onSaveProduct,
  onDeleteProduct,
  onAdjustStock,
}: InventariosViewProps) {
  const [tab, setTab] = useState<InventoryTab>('existencias');
  const [search, setSearch] = useState('');
  const [stockFilter, setStockFilter] = useState<StockFilter>('ALL');
  const [bodegaFilter, setBodegaFilter] = useState('ALL');

  // Kardex filters
  const [kardexProductId, setKardexProductId] = useState('ALL');
  const [kardexTipo, setKardexTipo] = useState<'ALL' | InventarioMovimiento['tipo']>('ALL');
  const [kardexDesde, setKardexDesde] = useState('');
  const [kardexHasta, setKardexHasta] = useState('');

  // Item modal (create/edit strictly inside Inventarios)
  const [editingItem, setEditingItem] = useState<Product | null>(null);
  const [itemModalOpen, setItemModalOpen] = useState(false);

  // Movement modal
  const [movOpen, setMovOpen] = useState(false);
  const [movProductId, setMovProductId] = useState('');
  const [movTipo, setMovTipo] = useState<'ENTRADA' | 'SALIDA' | 'AJUSTE'>('ENTRADA');
  const [movCantidad, setMovCantidad] = useState('1');
  const [movCosto, setMovCosto] = useState('');
  const [movFecha, setMovFecha] = useState(todayISO());
  const [movRef, setMovRef] = useState('');
  const [movNota, setMovNota] = useState('');

  // Bring existing product from Catálogos modal
  const [importCatOpen, setImportCatOpen] = useState(false);
  const [importCatSelected, setImportCatSelected] = useState<Record<string, boolean>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Separate tracked inventory items from catalog-only services/entries
  const inventoryItems = useMemo(
    () => products.filter((p) => p.manejaInventario === true),
    [products]
  );

  const catalogOnlyItems = useMemo(
    () => products.filter((p) => p.manejaInventario !== true),
    [products]
  );

  const bodegas = useMemo(() => {
    const set = new Set<string>();
    for (const p of inventoryItems) {
      if (p.bodega?.trim()) set.add(p.bodega.trim().toUpperCase());
    }
    return Array.from(set).sort();
  }, [inventoryItems]);

  const kpis = useMemo(() => {
    let totalUnits = 0;
    let valorCosto = 0;
    let valorVenta = 0;
    let lowCount = 0;
    let outCount = 0;
    for (const p of inventoryItems) {
      const stock = Math.max(0, Number(p.stock ?? 0));
      const cost = Number(p.costoPromedio ?? 0);
      totalUnits += stock;
      valorCosto += stock * cost;
      valorVenta += stock * Number(p.precioUnitario ?? 0);
      const st = getStockStatus(p);
      if (st === 'OUT') outCount += 1;
      else if (st === 'LOW') lowCount += 1;
    }
    return {
      totalItems: inventoryItems.length,
      totalUnits: round2(totalUnits),
      valorCosto: round2(valorCosto),
      valorVenta: round2(valorVenta),
      lowCount,
      outCount,
      alertCount: lowCount + outCount,
    };
  }, [inventoryItems]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return inventoryItems
      .filter((p) => {
        if (stockFilter === 'ALL') return true;
        return getStockStatus(p) === stockFilter;
      })
      .filter((p) => {
        if (bodegaFilter === 'ALL') return true;
        return (p.bodega || '').trim().toUpperCase() === bodegaFilter;
      })
      .filter((p) => {
        if (!q) return true;
        return (
          p.codigoPrincipal.toLowerCase().includes(q) ||
          p.descripcion.toLowerCase().includes(q) ||
          (p.categoria || '').toLowerCase().includes(q) ||
          (p.bodega || '').toLowerCase().includes(q)
        );
      });
  }, [inventoryItems, search, stockFilter, bodegaFilter]);

  const filteredMovimientos = useMemo(() => {
    return movimientos
      .filter((m) => (kardexProductId === 'ALL' ? true : m.productId === kardexProductId))
      .filter((m) => (kardexTipo === 'ALL' ? true : m.tipo === kardexTipo))
      .filter((m) => (kardexDesde ? m.fecha >= kardexDesde : true))
      .filter((m) => (kardexHasta ? m.fecha <= kardexHasta : true));
  }, [movimientos, kardexProductId, kardexTipo, kardexDesde, kardexHasta]);

  const openNewItem = () => {
    setEditingItem({
      id: `inv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      codigoPrincipal: '',
      codigoAuxiliar: '',
      descripcion: '',
      unidad: 'UN',
      precioUnitario: 0,
      costoPromedio: 0,
      ivaCodigo: '4',
      iceValor: 0,
      stock: 0,
      stockMinimo: 5,
      categoria: '',
      bodega: 'MATRIZ',
      manejaInventario: true,
    });
    setItemModalOpen(true);
  };

  const openEditItem = (item: Product) => {
    setEditingItem({
      ...item,
      manejaInventario: true,
      stock: item.stock ?? 0,
      stockMinimo: item.stockMinimo ?? 0,
      costoPromedio: item.costoPromedio ?? 0,
      categoria: item.categoria ?? '',
      bodega: item.bodega ?? 'MATRIZ',
    });
    setItemModalOpen(true);
  };

  const handleSaveItem = (e: FormEvent) => {
    e.preventDefault();
    if (!editingItem || !editingItem.codigoPrincipal.trim() || !editingItem.descripcion.trim()) {
      return;
    }
    const saved: Product = {
      ...editingItem,
      codigoPrincipal: editingItem.codigoPrincipal.trim().toUpperCase(),
      codigoAuxiliar: (editingItem.codigoAuxiliar || '').trim().toUpperCase(),
      descripcion: editingItem.descripcion.trim().toUpperCase(),
      unidad: (editingItem.unidad || 'UN').trim().toUpperCase(),
      categoria: (editingItem.categoria || '').trim().toUpperCase(),
      bodega: (editingItem.bodega || 'MATRIZ').trim().toUpperCase(),
      stock: round2(Number(editingItem.stock ?? 0)),
      stockMinimo: round2(Math.max(0, Number(editingItem.stockMinimo ?? 0))),
      costoPromedio: round2(Math.max(0, Number(editingItem.costoPromedio ?? 0))),
      precioUnitario: round2(Math.max(0, Number(editingItem.precioUnitario ?? 0))),
      manejaInventario: true,
    };
    onSaveProduct(saved);
    setItemModalOpen(false);
    setEditingItem(null);
  };

  const openMovementModal = (product?: Product, tipo: 'ENTRADA' | 'SALIDA' | 'AJUSTE' = 'ENTRADA') => {
    const target = product || inventoryItems[0];
    setMovProductId(target?.id || '');
    setMovTipo(tipo);
    setMovCantidad(tipo === 'AJUSTE' ? String(target?.stock ?? 0) : '1');
    setMovCosto(
      tipo === 'ENTRADA' && target?.costoPromedio !== undefined
        ? String(target.costoPromedio)
        : ''
    );
    setMovFecha(todayISO());
    setMovRef('');
    setMovNota('');
    setMovOpen(true);
  };

  const selectedMovProduct = useMemo(
    () => inventoryItems.find((p) => p.id === movProductId),
    [inventoryItems, movProductId]
  );

  const movPreview = useMemo(() => {
    if (!selectedMovProduct) return null;
    const currentStock = Number(selectedMovProduct.stock ?? 0);
    const currentCost = Number(selectedMovProduct.costoPromedio ?? 0);
    const qty = Math.max(0, parseFlexibleNumber(movCantidad));
    const costInput = movCosto.trim() !== '' ? Math.max(0, parseFlexibleNumber(movCosto)) : undefined;

    const nextStock =
      movTipo === 'ENTRADA'
        ? round2(currentStock + qty)
        : movTipo === 'SALIDA'
        ? round2(currentStock - qty)
        : round2(qty);

    let nextCost = currentCost;
    if (movTipo === 'ENTRADA' && costInput !== undefined && nextStock > 0) {
      const baseStock = Math.max(0, currentStock);
      nextCost = round2((baseStock * currentCost + qty * costInput) / (baseStock + qty));
    } else if (movTipo === 'AJUSTE' && costInput !== undefined) {
      nextCost = round2(costInput);
    }

    return { currentStock, nextStock, currentCost, nextCost };
  }, [selectedMovProduct, movTipo, movCantidad, movCosto]);

  const handleSubmitMovement = (e: FormEvent) => {
    e.preventDefault();
    if (!movProductId) return;
    const qty = Math.max(0, parseFlexibleNumber(movCantidad));
    const costoVal =
      movCosto.trim() !== '' ? Math.max(0, parseFlexibleNumber(movCosto)) : undefined;
    onAdjustStock({
      productId: movProductId,
      tipo: movTipo,
      cantidad: qty,
      costoUnitario: costoVal,
      fecha: movFecha || todayISO(),
      referencia: movRef.trim() || (movTipo === 'ENTRADA' ? 'Ingreso a bodega' : movTipo === 'SALIDA' ? 'Salida manual' : 'Ajuste físico'),
      nota: movNota.trim() || undefined,
    });
    setMovOpen(false);
  };

  const handleBringFromCatalog = () => {
    const ids = Object.entries(importCatSelected)
      .filter(([, checked]) => checked)
      .map(([id]) => id);
    for (const id of ids) {
      const item = catalogOnlyItems.find((p) => p.id === id);
      if (!item) continue;
      onSaveProduct({
        ...item,
        manejaInventario: true,
        stock: item.stock ?? 0,
        stockMinimo: item.stockMinimo ?? 5,
        costoPromedio: item.costoPromedio ?? round2(item.precioUnitario * 0.65),
        bodega: item.bodega || 'MATRIZ',
      });
    }
    setImportCatSelected({});
    setImportCatOpen(false);
  };

  const handleExportCsv = () => {
    if (tab === 'kardex') {
      const headers = [
        'Fecha',
        'Tipo',
        'Código',
        'Producto',
        'Referencia',
        'Cantidad',
        'Costo Unitario',
        'Stock Anterior',
        'Stock Resultante',
        'Nota',
      ];
      const rows = filteredMovimientos.map((m) =>
        [
          isoToSriDate(m.fecha),
          m.tipo,
          m.codigoPrincipal,
          m.descripcion,
          m.referencia,
          formatDecimal(m.cantidad, 2),
          m.costoUnitario !== undefined ? formatDecimal(m.costoUnitario, 2) : '',
          m.stockAnterior !== undefined ? formatDecimal(m.stockAnterior, 2) : '',
          formatDecimal(m.stockResultante, 2),
          m.nota || '',
        ].map(escapeCsvCell)
      );
      const csv =
        '\uFEFF' + [headers.map(escapeCsvCell).join(','), ...rows.map((r) => r.join(','))].join('\r\n');
      downloadTextFile(`KARDEX_${todayISO()}.csv`, csv, 'text/csv;charset=utf-8');
      return;
    }

    const headers = [
      'Código',
      'Descripción',
      'Categoría',
      'Bodega',
      'Unidad',
      'Stock Actual',
      'Stock Mínimo',
      'Costo Promedio',
      'Valor Costo',
      'Precio Venta',
      'Valor Venta Est.',
    ];
    const rows = filteredItems.map((p) => {
      const stock = Number(p.stock ?? 0);
      const cost = Number(p.costoPromedio ?? 0);
      const price = Number(p.precioUnitario ?? 0);
      return [
        p.codigoPrincipal,
        p.descripcion,
        p.categoria || '',
        p.bodega || '',
        p.unidad,
        formatDecimal(stock, 2),
        formatDecimal(Number(p.stockMinimo ?? 0), 2),
        formatDecimal(cost, 2),
        formatDecimal(stock * cost, 2),
        formatDecimal(price, 2),
        formatDecimal(stock * price, 2),
      ].map(escapeCsvCell);
    });
    const csv =
      '\uFEFF' + [headers.map(escapeCsvCell).join(','), ...rows.map((r) => r.join(','))].join('\r\n');
    downloadTextFile(`INVENTARIO_${todayISO()}.csv`, csv, 'text/csv;charset=utf-8');
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Inventarios y Kardex
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Control independiente de existencias, entradas, salidas y costo promedio · Actividad del RUC:{' '}
            <strong className="text-slate-700">
              {ACTIVIDAD_LABEL[issuer.tipoActividad || 'MIXTO']}
            </strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {catalogOnlyItems.length > 0 && (
            <button
              type="button"
              onClick={() => setImportCatOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <PackagePlus className="h-3.5 w-3.5 text-fiscal-700" />
              Traer de Catálogos ({catalogOnlyItems.length})
            </button>
          )}
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Exportar CSV
          </button>
          {inventoryItems.length > 0 && (
            <button
              type="button"
              onClick={() => openMovementModal(undefined, 'ENTRADA')}
              className="inline-flex items-center gap-1.5 rounded-md border border-fiscal-300 bg-fiscal-50 px-3.5 py-2 text-xs font-medium text-fiscal-700 hover:bg-fiscal-100 whitespace-nowrap"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Registrar movimiento
            </button>
          )}
          <button
            type="button"
            onClick={openNewItem}
            className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-fiscal-800 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Nuevo ítem
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Ítems en inventario</div>
          <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {kpis.totalItems}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            Separados de Catálogos
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Unidades en stock</div>
          <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {formatDisplayDecimal(kpis.totalUnits, 2)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {bodegas.length > 0 ? `${bodegas.length} bodega(s) activa(s)` : 'Bodega principal'}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Valorización al costo</div>
          <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-fiscal-700">
            {formatMoney(kpis.valorCosto)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            Venta est.: {formatMoney(kpis.valorVenta)}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Alertas de reposición</div>
          <div
            className={`mt-1 font-mono text-2xl font-bold tabular-nums ${
              kpis.alertCount > 0 ? 'text-brand-red-600' : 'text-emerald-700'
            }`}
          >
            {kpis.alertCount}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {kpis.outCount} agotado(s) · {kpis.lowCount} bajo mínimo
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-1 border-b border-slate-200">
        {(
          [
            { id: 'existencias', label: `Existencias (${inventoryItems.length})` },
            { id: 'kardex', label: `Kardex / Movimientos (${movimientos.length})` },
            { id: 'valorizacion', label: 'Valorización' },
          ] as const
        ).map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`border-b-2 px-4 py-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                active
                  ? 'border-fiscal-700 text-fiscal-700'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Tab: Existencias */}
      {tab === 'existencias' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3">
            <div className="relative min-w-[220px] flex-1 max-w-md">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar código, descripción, categoría o bodega..."
                className="w-full rounded-md border border-slate-300 py-1.5 pl-8 pr-3 text-xs focus:border-fiscal-700 focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {bodegas.length > 0 && (
                <select
                  value={bodegaFilter}
                  onChange={(e) => setBodegaFilter(e.target.value)}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
                >
                  <option value="ALL">Todas las bodegas</option>
                  {bodegas.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              )}
              <select
                value={stockFilter}
                onChange={(e) => setStockFilter(e.target.value as StockFilter)}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
              >
                <option value="ALL">Todos los estados</option>
                <option value="OK">Stock normal</option>
                <option value="LOW">Bajo stock mínimo</option>
                <option value="OUT">Agotados</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            {filteredItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
                <Boxes className="h-8 w-8 text-slate-300" />
                <p className="mt-2 text-sm font-medium text-slate-700">
                  {inventoryItems.length === 0
                    ? 'Aún no has agregado ítems a tu inventario'
                    : 'No se encontraron ítems con los filtros actuales'}
                </p>
                <p className="mt-1 max-w-md text-xs text-slate-500">
                  Este módulo funciona aparte de Catálogos para que solo controles existencias y costos de los bienes que realmente manejas en bodega.
                </p>
                {inventoryItems.length === 0 && (
                  <div className="mt-4 flex flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      onClick={openNewItem}
                      className="inline-flex items-center gap-1.5 rounded-md bg-fiscal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-fiscal-800"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Crear primer ítem
                    </button>
                    {catalogOnlyItems.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setImportCatOpen(true)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <PackagePlus className="h-3.5 w-3.5" />
                        Traer desde Catálogos
                      </button>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <table className="w-full min-w-[820px] text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5">Código</th>
                    <th className="px-4 py-2.5">Descripción</th>
                    <th className="px-4 py-2.5">Bodega</th>
                    <th className="px-4 py-2.5 text-right">Stock</th>
                    <th className="px-4 py-2.5 text-right">Mín.</th>
                    <th className="px-4 py-2.5 text-right">Costo prom.</th>
                    <th className="px-4 py-2.5 text-right">Precio vta.</th>
                    <th className="px-4 py-2.5">Estado</th>
                    <th className="px-4 py-2.5 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredItems.map((p) => {
                    const st = getStockStatus(p);
                    return (
                      <tr key={p.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {p.codigoPrincipal}
                        </td>
                        <td className="px-4 py-2.5 text-slate-900">
                          <div className="font-medium">{p.descripcion}</div>
                          {p.categoria && (
                            <div className="text-[10px] text-slate-500">{p.categoria}</div>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">
                          {p.bodega || 'MATRIZ'}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                          {formatDisplayDecimal(Number(p.stock ?? 0), 2)}{' '}
                          <span className="text-[10px] font-normal text-slate-500">{p.unidad}</span>
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                          {formatDisplayDecimal(Number(p.stockMinimo ?? 0), 2)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {formatMoney(Number(p.costoPromedio ?? 0))}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {formatMoney(Number(p.precioUnitario ?? 0))}
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          {st === 'OUT' ? (
                            <span className="inline-flex items-center gap-1 font-medium text-brand-red-600">
                              <AlertTriangle className="h-3 w-3" />
                              Agotado
                            </span>
                          ) : st === 'LOW' ? (
                            <span className="inline-flex items-center gap-1 font-medium text-amber-700">
                              <AlertTriangle className="h-3 w-3" />
                              Bajo
                            </span>
                          ) : (
                            <span className="font-medium text-emerald-700">Normal</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openMovementModal(p, 'ENTRADA')}
                              title="Registrar entrada"
                              className="rounded border border-slate-200 bg-white p-1 text-emerald-700 hover:bg-emerald-50"
                            >
                              <ArrowDownLeft className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openMovementModal(p, 'SALIDA')}
                              title="Registrar salida"
                              className="rounded border border-slate-200 bg-white p-1 text-brand-red-600 hover:bg-red-50"
                            >
                              <ArrowUpRight className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openMovementModal(p, 'AJUSTE')}
                              title="Ajustar stock"
                              className="rounded border border-slate-200 bg-white p-1 text-fiscal-700 hover:bg-fiscal-50"
                            >
                              <SlidersHorizontal className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditItem(p)}
                              title="Editar ítem"
                              className="rounded border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-100"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            {confirmDeleteId === p.id ? (
                              <button
                                type="button"
                                onClick={() => {
                                  onDeleteProduct(p.id);
                                  setConfirmDeleteId(null);
                                }}
                                title="Confirmar eliminación"
                                className="rounded border border-red-300 bg-red-600 px-1.5 py-0.5 text-[10px] font-medium text-white hover:bg-red-700"
                              >
                                Borrar
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmDeleteId(p.id);
                                  setTimeout(() => {
                                    setConfirmDeleteId((cur) => (cur === p.id ? null : cur));
                                  }, 3500);
                                }}
                                title="Eliminar"
                                className="rounded border border-slate-200 bg-white p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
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
            )}
          </div>
        </div>
      )}

      {/* Tab: Kardex / Movimientos */}
      {tab === 'kardex' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white p-3">
            <select
              value={kardexProductId}
              onChange={(e) => setKardexProductId(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
            >
              <option value="ALL">Todos los ítems</option>
              {inventoryItems.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.codigoPrincipal} · {p.descripcion}
                </option>
              ))}
            </select>
            <select
              value={kardexTipo}
              onChange={(e) =>
                setKardexTipo(e.target.value as 'ALL' | InventarioMovimiento['tipo'])
              }
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
            >
              <option value="ALL">Todos los movimientos</option>
              <option value="ENTRADA">Entradas</option>
              <option value="SALIDA">Salidas</option>
              <option value="AJUSTE">Ajustes</option>
              <option value="REVERSION">Reversiones</option>
            </select>
            <input
              type="date"
              value={kardexDesde}
              onChange={(e) => setKardexDesde(e.target.value)}
              className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-700"
            />
            <span className="text-xs text-slate-400">a</span>
            <input
              type="date"
              value={kardexHasta}
              onChange={(e) => setKardexHasta(e.target.value)}
              className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-700"
            />
          </div>

          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            {filteredMovimientos.length === 0 ? (
              <div className="px-6 py-12 text-center text-xs text-slate-500">
                No hay movimientos de Kardex registrados para el filtro seleccionado.
              </div>
            ) : (
              <table className="w-full min-w-[820px] text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5">Fecha</th>
                    <th className="px-4 py-2.5">Tipo</th>
                    <th className="px-4 py-2.5">Producto</th>
                    <th className="px-4 py-2.5">Referencia</th>
                    <th className="px-4 py-2.5 text-right">Cantidad</th>
                    <th className="px-4 py-2.5 text-right">Costo unit.</th>
                    <th className="px-4 py-2.5 text-right">Stock result.</th>
                    <th className="px-4 py-2.5">Nota</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredMovimientos.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {isoToSriDate(m.fecha)}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <span
                          className={`font-semibold ${
                            m.tipo === 'ENTRADA' || m.tipo === 'REVERSION'
                              ? 'text-emerald-700'
                              : m.tipo === 'SALIDA'
                              ? 'text-brand-red-600'
                              : 'text-fiscal-700'
                          }`}
                        >
                          {m.tipo}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-slate-900">
                        <span className="font-mono text-[11px] text-slate-500 mr-1.5">
                          {m.codigoPrincipal}
                        </span>
                        {m.descripcion}
                      </td>
                      <td className="px-4 py-2.5 text-slate-700 whitespace-nowrap">
                        {m.referencia}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                        {formatDisplayDecimal(m.cantidad, 2)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {m.costoUnitario !== undefined ? formatMoney(m.costoUnitario) : '-'}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                        {m.stockAnterior !== undefined
                          ? `${formatDisplayDecimal(m.stockAnterior, 2)} → `
                          : ''}
                        {formatDisplayDecimal(m.stockResultante, 2)}
                      </td>
                      <td className="px-4 py-2.5 text-slate-500 max-w-[200px] truncate">
                        {m.nota || '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* Tab: Valorización */}
      {tab === 'valorizacion' && (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full min-w-[780px] text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
              <tr>
                <th className="px-4 py-2.5">Código</th>
                <th className="px-4 py-2.5">Descripción</th>
                <th className="px-4 py-2.5 text-right">Stock</th>
                <th className="px-4 py-2.5 text-right">Costo prom.</th>
                <th className="px-4 py-2.5 text-right">Valor costo</th>
                <th className="px-4 py-2.5 text-right">Precio vta.</th>
                <th className="px-4 py-2.5 text-right">Valor vta. est.</th>
                <th className="px-4 py-2.5 text-right">Margen est.</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {inventoryItems.map((p) => {
                const stock = Math.max(0, Number(p.stock ?? 0));
                const cost = Number(p.costoPromedio ?? 0);
                const price = Number(p.precioUnitario ?? 0);
                const totalCost = round2(stock * cost);
                const totalSale = round2(stock * price);
                const margin = round2(totalSale - totalCost);
                const marginPct = totalSale > 0 ? round2((margin / totalSale) * 100) : 0;
                return (
                  <tr key={p.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {p.codigoPrincipal}
                    </td>
                    <td className="px-4 py-2.5 text-slate-900">{p.descripcion}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                      {formatDisplayDecimal(stock, 2)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {formatMoney(cost)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-fiscal-700 whitespace-nowrap">
                      {formatMoney(totalCost)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {formatMoney(price)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                      {formatMoney(totalSale)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                      {formatMoney(margin)} ({formatDisplayDecimal(marginPct, 1)}%)
                    </td>
                  </tr>
                );
              })}
            </tbody>
            {inventoryItems.length > 0 && (
              <tfoot className="border-t-2 border-slate-200 bg-slate-50 font-semibold text-xs">
                <tr>
                  <td colSpan={4} className="px-4 py-2.5 text-right text-slate-700">
                    Totales
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-fiscal-700">
                    {formatMoney(kpis.valorCosto)}
                  </td>
                  <td />
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900">
                    {formatMoney(kpis.valorVenta)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                    {formatMoney(round2(kpis.valorVenta - kpis.valorCosto))}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}

      {/* Modal: Create / Edit Inventory Item */}
      {itemModalOpen && editingItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 no-print"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveItem}
            className="w-full max-w-2xl overflow-hidden rounded-lg border border-slate-200 bg-white"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <h2 className="text-sm font-semibold text-slate-900">
                {products.some((p) => p.id === editingItem.id)
                  ? 'Editar ítem de inventario'
                  : 'Nuevo ítem de inventario'}
              </h2>
              <button
                type="button"
                onClick={() => {
                  setItemModalOpen(false);
                  setEditingItem(null);
                }}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 p-5 sm:grid-cols-3 text-xs">
              <div>
                <label className="mb-1 block font-medium text-slate-700">Código principal *</label>
                <input
                  type="text"
                  required
                  value={editingItem.codigoPrincipal}
                  onChange={(e) =>
                    setEditingItem({ ...editingItem, codigoPrincipal: e.target.value })
                  }
                  placeholder="PROD-001"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono uppercase focus:border-fiscal-700 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block font-medium text-slate-700">Descripción *</label>
                <input
                  type="text"
                  required
                  value={editingItem.descripcion}
                  onChange={(e) =>
                    setEditingItem({ ...editingItem, descripcion: e.target.value })
                  }
                  placeholder="NOMBRE DEL PRODUCTO O BIEN"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 uppercase focus:border-fiscal-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Categoría</label>
                <input
                  type="text"
                  value={editingItem.categoria || ''}
                  onChange={(e) =>
                    setEditingItem({ ...editingItem, categoria: e.target.value })
                  }
                  placeholder="REPUESTOS / INSUMOS"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 uppercase focus:border-fiscal-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Bodega</label>
                <input
                  type="text"
                  value={editingItem.bodega || ''}
                  onChange={(e) =>
                    setEditingItem({ ...editingItem, bodega: e.target.value })
                  }
                  placeholder="MATRIZ"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 uppercase focus:border-fiscal-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Unidad</label>
                <input
                  type="text"
                  value={editingItem.unidad}
                  onChange={(e) =>
                    setEditingItem({ ...editingItem, unidad: e.target.value })
                  }
                  placeholder="UN"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 uppercase focus:border-fiscal-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Stock actual</label>
                <input
                  type="number"
                  step="0.01"
                  value={editingItem.stock ?? 0}
                  onChange={(e) =>
                    setEditingItem({
                      ...editingItem,
                      stock: parseFlexibleNumber(e.target.value),
                    })
                  }
                  className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono tabular-nums focus:border-fiscal-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Stock mínimo</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={editingItem.stockMinimo ?? 0}
                  onChange={(e) =>
                    setEditingItem({
                      ...editingItem,
                      stockMinimo: parseFlexibleNumber(e.target.value),
                    })
                  }
                  className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono tabular-nums focus:border-fiscal-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">IVA</label>
                <select
                  value={editingItem.ivaCodigo}
                  onChange={(e) =>
                    setEditingItem({
                      ...editingItem,
                      ivaCodigo: e.target.value as CodigoPorcentajeIVA,
                    })
                  }
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 focus:border-fiscal-700 focus:outline-none"
                >
                  {TARIFAS_IVA_SRI.map((t) => (
                    <option key={t.codigo} value={t.codigo}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Costo promedio ($)</label>
                <input
                  type="number"
                  min="0"
                  step="0.0001"
                  value={editingItem.costoPromedio ?? 0}
                  onChange={(e) =>
                    setEditingItem({
                      ...editingItem,
                      costoPromedio: parseFlexibleNumber(e.target.value),
                    })
                  }
                  className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono tabular-nums focus:border-fiscal-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  Precio venta ref. ($)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.0001"
                  value={editingItem.precioUnitario}
                  onChange={(e) =>
                    setEditingItem({
                      ...editingItem,
                      precioUnitario: parseFlexibleNumber(e.target.value),
                    })
                  }
                  className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono tabular-nums focus:border-fiscal-700 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
              <button
                type="button"
                onClick={() => {
                  setItemModalOpen(false);
                  setEditingItem(null);
                }}
                className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-md bg-fiscal-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-fiscal-800"
              >
                Guardar ítem
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Register Stock Movement */}
      {movOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 no-print"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSubmitMovement}
            className="w-full max-w-lg overflow-hidden rounded-lg border border-slate-200 bg-white"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <h2 className="text-sm font-semibold text-slate-900">
                Registrar movimiento de inventario
              </h2>
              <button
                type="button"
                onClick={() => setMovOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 p-5 text-xs">
              <div>
                <label className="mb-1 block font-medium text-slate-700">Tipo de movimiento</label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'ENTRADA', label: 'Entrada / Compra' },
                      { id: 'SALIDA', label: 'Salida / Venta' },
                      { id: 'AJUSTE', label: 'Ajuste físico' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setMovTipo(opt.id);
                        if (opt.id === 'AJUSTE' && selectedMovProduct) {
                          setMovCantidad(String(selectedMovProduct.stock ?? 0));
                        }
                      }}
                      className={`rounded-md border px-2 py-2 font-medium transition-colors ${
                        movTipo === opt.id
                          ? 'border-fiscal-700 bg-fiscal-50 text-fiscal-700'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-1 block font-medium text-slate-700">Ítem *</label>
                <select
                  required
                  value={movProductId}
                  onChange={(e) => setMovProductId(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 focus:border-fiscal-700 focus:outline-none"
                >
                  {inventoryItems.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.codigoPrincipal} · {p.descripcion} (Stock: {p.stock ?? 0})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-medium text-slate-700">
                    {movTipo === 'AJUSTE' ? 'Nuevo stock total *' : 'Cantidad *'}
                  </label>
                  <input
                    type="number"
                    required
                    min="0"
                    step="0.01"
                    value={movCantidad}
                    onChange={(e) => setMovCantidad(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono tabular-nums focus:border-fiscal-700 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Fecha</label>
                  <input
                    type="date"
                    value={movFecha}
                    onChange={(e) => setMovFecha(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-3 py-2 focus:border-fiscal-700 focus:outline-none"
                  />
                </div>
              </div>

              {movTipo !== 'SALIDA' && (
                <div>
                  <label className="mb-1 block font-medium text-slate-700">
                    Costo unitario ($) {movTipo === 'ENTRADA' ? '(recalcula costo promedio)' : '(opcional)'}
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.0001"
                    value={movCosto}
                    onChange={(e) => setMovCosto(e.target.value)}
                    placeholder="Dejar vacío para mantener costo actual"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono tabular-nums focus:border-fiscal-700 focus:outline-none"
                  />
                </div>
              )}

              <div>
                <label className="mb-1 block font-medium text-slate-700">Referencia / Factura</label>
                <input
                  type="text"
                  value={movRef}
                  onChange={(e) => setMovRef(e.target.value)}
                  placeholder="Ej. FAC 001-002-000001234"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 focus:border-fiscal-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Observación</label>
                <input
                  type="text"
                  value={movNota}
                  onChange={(e) => setMovNota(e.target.value)}
                  placeholder="Motivo o detalle adicional"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 focus:border-fiscal-700 focus:outline-none"
                />
              </div>

              {movPreview && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-700">
                  <span>
                    Stock:{' '}
                    <strong className="font-mono">{formatDisplayDecimal(movPreview.currentStock, 2)}</strong>{' '}
                    →{' '}
                    <strong className="font-mono text-fiscal-700">
                      {formatDisplayDecimal(movPreview.nextStock, 2)}
                    </strong>
                  </span>
                  <span>
                    Costo prom.:{' '}
                    <strong className="font-mono">{formatMoney(movPreview.currentCost)}</strong> →{' '}
                    <strong className="font-mono text-slate-900">
                      {formatMoney(movPreview.nextCost)}
                    </strong>
                  </span>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
              <button
                type="button"
                onClick={() => setMovOpen(false)}
                className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-md bg-fiscal-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-fiscal-800"
              >
                Aplicar movimiento
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Bring existing goods from Catálogos */}
      {importCatOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 no-print"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-xl overflow-hidden rounded-lg border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Traer productos desde Catálogos
                </h2>
                <p className="text-[11px] text-slate-500">
                  Selecciona solo los bienes que deseas controlar en Inventarios (deja sin marcar los servicios).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setImportCatOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
              {catalogOnlyItems.map((p) => (
                <label
                  key={p.id}
                  className="flex items-center gap-3 px-5 py-2.5 text-xs hover:bg-slate-50 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={Boolean(importCatSelected[p.id])}
                    onChange={(e) =>
                      setImportCatSelected((prev) => ({ ...prev, [p.id]: e.target.checked }))
                    }
                    className="rounded border-slate-300"
                  />
                  <span className="font-mono text-slate-500 whitespace-nowrap">
                    {p.codigoPrincipal}
                  </span>
                  <span className="flex-1 truncate font-medium text-slate-800">
                    {p.descripcion}
                  </span>
                  <span className="font-mono tabular-nums text-slate-600">
                    {formatMoney(p.precioUnitario)}
                  </span>
                </label>
              ))}
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
              <button
                type="button"
                onClick={() => setImportCatOpen(false)}
                className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={!Object.values(importCatSelected).some(Boolean)}
                onClick={handleBringFromCatalog}
                className="rounded-md bg-fiscal-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-fiscal-800 disabled:opacity-50"
              >
                Activar en Inventarios
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
