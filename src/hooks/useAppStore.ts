import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Client,
  Comprobante,
  ComprobanteRecibido,
  DocumentoComercial,
  EstadoComercialDoc,
  InventarioMovimiento,
  IssuerConfig,
  Product,
  UserAccount,
} from '../types/sri';
import {
  buildSeedComprobantes,
  buildSeedRecibidos,
  DEFAULT_ISSUER,
  SEED_CLIENTS,
  SEED_PRODUCTS,
} from '../data/seedData';
import {
  calculateTotals,
  cleanNombreComercial,
  downloadTextFile,
  normalizeClientRecord,
  normalizeComprobanteRecord,
  todayISO,
} from '../utils/sri';
import { DEMO_RUC } from '../utils/authStore';
import type { IvaManualAdjustments } from '../utils/sriTax';
import type { ContabilidadData } from '../types/accounting';
import {
  CloudWorkspacePayload,
  WorkspaceSliceName,
  saveCloudFullWorkspace,
  saveCloudSlice,
  updateCloudWorkspaceMeta,
} from '../utils/cloudApi';

function getStorageKeys(ruc: string) {
  if (ruc === DEMO_RUC) {
    return {
      issuer: 'factuec_issuer_v1',
      clients: 'factuec_clients_v1',
      products: 'factuec_products_v1',
      comprobantes: 'factuec_comprobantes_v1',
      recibidos: 'factuec_recibidos_v1',
      comercial: 'factuec_comercial_v1',
      movimientos: 'factuec_movimientos_v1',
      ivaAdj: 'factuec_iva_adj_v1',
      initialized: 'factuec_initialized_v1',
      recibidosSeeded: 'factuec_recibidos_seeded_v1',
      comercialSeeded: 'factuec_comercial_seeded_v1',
    };
  }
  const prefix = `factuec_ws_${ruc}`;
  return {
    issuer: `${prefix}_issuer`,
    clients: `${prefix}_clients`,
    products: `${prefix}_products`,
    comprobantes: `${prefix}_comprobantes`,
    recibidos: `${prefix}_recibidos`,
    comercial: `${prefix}_comercial`,
    movimientos: `${prefix}_movimientos`,
    ivaAdj: `${prefix}_iva_adj`,
    initialized: `${prefix}_initialized`,
    recibidosSeeded: `${prefix}_recibidos_seeded`,
    comercialSeeded: `${prefix}_comercial_seeded`,
  };
}

function buildDemoProductsWithStock(): Product[] {
  return SEED_PRODUCTS.map((p, idx) => ({
    ...p,
    stock: p.stock ?? (idx % 3 === 0 ? 18 : idx % 2 === 0 ? 35 : 50),
    stockMinimo: p.stockMinimo ?? 10,
    manejaInventario: true,
    costoPromedio: p.costoPromedio ?? Number((p.precioUnitario * 0.65).toFixed(2)),
    bodega: p.bodega ?? 'MATRIZ',
  }));
}

function buildSeedComercial(products: Product[]): DocumentoComercial[] {
  const today = todayISO();
  const sampleItem1 = products[0];
  const sampleItem2 = products[1];
  if (!sampleItem1) return [];

  const cotItems = [
    {
      id: 'cot-it-1',
      codigoPrincipal: sampleItem1.codigoPrincipal,
      codigoAuxiliar: sampleItem1.codigoAuxiliar,
      descripcion: sampleItem1.descripcion,
      unidad: sampleItem1.unidad,
      cantidad: 4,
      precioUnitario: sampleItem1.precioUnitario,
      descuentoPorcentaje: 0,
      descuentoValor: 0,
      ivaCodigo: sampleItem1.ivaCodigo,
      iceValor: 0,
    },
    ...(sampleItem2
      ? [
          {
            id: 'cot-it-2',
            codigoPrincipal: sampleItem2.codigoPrincipal,
            codigoAuxiliar: sampleItem2.codigoAuxiliar,
            descripcion: sampleItem2.descripcion,
            unidad: sampleItem2.unidad,
            cantidad: 6,
            precioUnitario: sampleItem2.precioUnitario,
            descuentoPorcentaje: 0,
            descuentoValor: 0,
            ivaCodigo: sampleItem2.ivaCodigo,
            iceValor: 0,
          },
        ]
      : []),
  ];

  const neItems = [
    {
      id: 'ne-it-1',
      codigoPrincipal: sampleItem1.codigoPrincipal,
      codigoAuxiliar: sampleItem1.codigoAuxiliar,
      descripcion: sampleItem1.descripcion,
      unidad: sampleItem1.unidad,
      cantidad: 2,
      precioUnitario: sampleItem1.precioUnitario,
      descuentoPorcentaje: 0,
      descuentoValor: 0,
      ivaCodigo: sampleItem1.ivaCodigo,
      iceValor: 0,
    },
  ];

  const client = SEED_CLIENTS[0];
  const validUntil = new Date();
  validUntil.setDate(validUntil.getDate() + 15);
  const validIso = validUntil.toISOString().slice(0, 10);

  return [
    {
      id: 'cot-seed-1',
      tipo: 'COT',
      secuencial: 1,
      numero: 'COT-000001',
      estado: 'PENDIENTE',
      fechaEmision: today,
      fechaValidez: validIso,
      cliente: {
        id: client?.id,
        tipoIdentificacion: client?.tipoIdentificacion || '04',
        identificacion: client?.identificacion || '0925632556001',
        razonSocial: client?.razonSocial || 'CLIENTE DE EJEMPLO',
        direccion: client?.direccion || '',
        telefono: client?.telefono || '',
        email: client?.email || '',
      },
      items: cotItems,
      totales: calculateTotals(cotItems, 0),
      observaciones: 'Precios vigentes por 15 días. Sujeto a disponibilidad de bodega.',
      responsable: 'VENTAS',
      descuentaInventario: false,
      createdAt: new Date().toISOString(),
    },
    {
      id: 'ne-seed-1',
      tipo: 'NE',
      secuencial: 1,
      numero: 'NE-000001',
      estado: 'ENTREGADA',
      fechaEmision: today,
      cliente: {
        id: client?.id,
        tipoIdentificacion: client?.tipoIdentificacion || '04',
        identificacion: client?.identificacion || '0925632556001',
        razonSocial: client?.razonSocial || 'CLIENTE DE EJEMPLO',
        direccion: client?.direccion || '',
        telefono: client?.telefono || '',
        email: client?.email || '',
      },
      items: neItems,
      totales: calculateTotals(neItems, 0),
      observaciones: 'Despacho parcial en bodega principal pendiente de facturación.',
      responsable: 'BODEGA',
      descuentaInventario: true,
      createdAt: new Date().toISOString(),
    },
  ];
}

export function buildDemoWorkspaceSeed() {
  const products = buildDemoProductsWithStock();
  return {
    issuer: DEFAULT_ISSUER,
    clients: SEED_CLIENTS,
    products,
    comprobantes: buildSeedComprobantes(),
    recibidos: buildSeedRecibidos(),
    comercialDocs: buildSeedComercial(products),
    movimientos: [] as InventarioMovimiento[],
    ivaAdjustments: {} as Record<string, IvaManualAdjustments>,
  };
}

export function buildBlankIssuerForUser(params: {
  ruc: string;
  razonSocial: string;
  nombreComercial?: string;
  email?: string;
  tipoActividad?: IssuerConfig['tipoActividad'];
  llevaInventario?: boolean;
}): IssuerConfig {
  const tipoActividad = params.tipoActividad ?? 'SERVICIOS';
  const llevaInventario =
    typeof params.llevaInventario === 'boolean'
      ? params.llevaInventario
      : tipoActividad !== 'SERVICIOS';
  return {
    razonSocial: params.razonSocial.trim().toUpperCase(),
    nombreComercial:
      cleanNombreComercial(params.nombreComercial) || params.razonSocial.trim().toUpperCase(),
    ruc: params.ruc,
    dirMatriz: 'ECUADOR',
    dirEstablecimiento: '',
    establecimiento: '001',
    puntoEmision: '001',
    secuencialFactura: 1,
    secuencialNotaCredito: 1,
    ambiente: '2',
    obligadoContabilidad: 'NO',
    contribuyenteEspecial: '',
    agenteRetencion: '',
    contribuyenteRimpe: '',
    telefono: '',
    email: (params.email || '').trim().toLowerCase(),
    sitioWeb: '',
    provincia: '',
    ciudad: '',
    plaza: '',
    logoDataUrl: '',
    camposAdicionalesBase: [],
    tipoActividad,
    llevaInventario,
  };
}

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeStorage<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota failures gracefully
  }
}

export function readLocalWorkspaceForMigration(ruc: string) {
  const keys = getStorageKeys(ruc);
  const initialized = Boolean(localStorage.getItem(keys.initialized));
  const comprobantes = readStorage<Comprobante[]>(keys.comprobantes, []);
  const recibidos = readStorage<ComprobanteRecibido[]>(keys.recibidos, []);
  const clients = readStorage<Client[]>(keys.clients, []);
  const products = readStorage<Product[]>(keys.products, []);
  const comercialDocs = readStorage<DocumentoComercial[]>(keys.comercial, []);
  const movimientos = readStorage<InventarioMovimiento[]>(keys.movimientos, []);
  const issuer = readStorage<IssuerConfig | null>(keys.issuer, null);
  const ivaAdjustments = readStorage<Record<string, IvaManualAdjustments>>(keys.ivaAdj, {});
  const totalRecords =
    comprobantes.length +
    recibidos.length +
    clients.length +
    products.length +
    comercialDocs.length +
    movimientos.length;

  return {
    hasData: initialized && totalRecords > 0,
    totalRecords,
    issuer,
    clients,
    products,
    comprobantes,
    recibidos,
    comercialDocs,
    movimientos,
    ivaAdjustments,
  };
}

function loadWorkspaceData(user: UserAccount | null, cloudData?: CloudWorkspacePayload | null) {
  if (!user) {
    return {
      issuer: DEFAULT_ISSUER,
      clients: [] as Client[],
      products: [] as Product[],
      comprobantes: [] as Comprobante[],
      recibidos: [] as ComprobanteRecibido[],
      comercialDocs: [] as DocumentoComercial[],
      movimientos: [] as InventarioMovimiento[],
      ivaAdjustments: {} as Record<string, IvaManualAdjustments>,
    };
  }
  if (cloudData && cloudData.summary.ruc === user.ruc) {
    return {
      issuer: cloudData.issuer,
      clients: (cloudData.clients || []).map((c) => normalizeClientRecord(c)),
      products: cloudData.products,
      comprobantes: (cloudData.comprobantes || []).map((doc) => normalizeComprobanteRecord(doc)),
      recibidos: cloudData.recibidos,
      comercialDocs: cloudData.comercialDocs,
      movimientos: cloudData.movimientos,
      ivaAdjustments: cloudData.ivaAdjustments || {},
    };
  }

  const keys = getStorageKeys(user.ruc);
  const isDemo = user.ruc === DEMO_RUC;
  const initialized = Boolean(localStorage.getItem(keys.initialized));

  if (!initialized) {
    if (isDemo) {
      const demo = buildDemoWorkspaceSeed();
      localStorage.setItem(keys.initialized, '1');
      localStorage.setItem(keys.recibidosSeeded, '1');
      localStorage.setItem(keys.comercialSeeded, '1');
      writeStorage(keys.issuer, demo.issuer);
      writeStorage(keys.clients, demo.clients);
      writeStorage(keys.products, demo.products);
      writeStorage(keys.comprobantes, demo.comprobantes);
      writeStorage(keys.recibidos, demo.recibidos);
      writeStorage(keys.comercial, demo.comercialDocs);
      writeStorage(keys.movimientos, demo.movimientos);
      return demo;
    }
    const blankIssuer = buildBlankIssuerForUser(user);
    localStorage.setItem(keys.initialized, '1');
    localStorage.setItem(keys.recibidosSeeded, '1');
    localStorage.setItem(keys.comercialSeeded, '1');
    writeStorage(keys.issuer, blankIssuer);
    writeStorage(keys.clients, []);
    writeStorage(keys.products, []);
    writeStorage(keys.comprobantes, []);
    writeStorage(keys.recibidos, []);
    writeStorage(keys.comercial, []);
    writeStorage(keys.movimientos, []);
    return {
      issuer: blankIssuer,
      clients: [] as Client[],
      products: [] as Product[],
      comprobantes: [] as Comprobante[],
      recibidos: [] as ComprobanteRecibido[],
      comercialDocs: [] as DocumentoComercial[],
      movimientos: [] as InventarioMovimiento[],
      ivaAdjustments: {} as Record<string, IvaManualAdjustments>,
    };
  }

  let products = readStorage<Product[]>(keys.products, isDemo ? buildDemoProductsWithStock() : []);
  if (isDemo && products.length > 0 && products.every((p) => p.stock === undefined)) {
    products = products.map((p, idx) => ({
      ...p,
      stock: idx % 3 === 0 ? 18 : idx % 2 === 0 ? 35 : 50,
      stockMinimo: 10,
    }));
    writeStorage(keys.products, products);
  }

  let comercialDocs = readStorage<DocumentoComercial[]>(keys.comercial, []);
  if (isDemo && !localStorage.getItem(keys.comercialSeeded)) {
    comercialDocs = buildSeedComercial(products);
    localStorage.setItem(keys.comercialSeeded, '1');
    writeStorage(keys.comercial, comercialDocs);
  }

  return {
    issuer: readStorage<IssuerConfig>(
      keys.issuer,
      isDemo ? DEFAULT_ISSUER : buildBlankIssuerForUser(user)
    ),
    clients: readStorage<Client[]>(keys.clients, isDemo ? SEED_CLIENTS : []).map((c) =>
      normalizeClientRecord(c)
    ),
    products,
    comprobantes: readStorage<Comprobante[]>(keys.comprobantes, []).map((doc) =>
      normalizeComprobanteRecord(doc)
    ),
    recibidos: (() => {
      if (!localStorage.getItem(keys.recibidosSeeded) && isDemo) {
        const seedRec = buildSeedRecibidos();
        localStorage.setItem(keys.recibidosSeeded, '1');
        writeStorage(keys.recibidos, seedRec);
        return seedRec;
      }
      return readStorage<ComprobanteRecibido[]>(keys.recibidos, []);
    })(),
    comercialDocs,
    movimientos: readStorage<InventarioMovimiento[]>(keys.movimientos, []),
    ivaAdjustments: readStorage<Record<string, IvaManualAdjustments>>(keys.ivaAdj, {}),
  };
}

export function useAppStore(
  activeUser: UserAccount | null,
  cloudData?: CloudWorkspacePayload | null,
  cloudEnabled = false
) {
  const activeRuc = activeUser?.ruc || '';
  const keys = getStorageKeys(activeRuc || DEMO_RUC);

  const [issuer, setIssuerState] = useState<IssuerConfig>(
    () => loadWorkspaceData(activeUser, cloudData).issuer
  );
  const [clients, setClientsState] = useState<Client[]>(
    () => loadWorkspaceData(activeUser, cloudData).clients
  );
  const [products, setProductsState] = useState<Product[]>(
    () => loadWorkspaceData(activeUser, cloudData).products
  );
  const [comprobantes, setComprobantesState] = useState<Comprobante[]>(
    () => loadWorkspaceData(activeUser, cloudData).comprobantes
  );
  const [recibidos, setRecibidosState] = useState<ComprobanteRecibido[]>(
    () => loadWorkspaceData(activeUser, cloudData).recibidos
  );
  const [comercialDocs, setComercialDocsState] = useState<DocumentoComercial[]>(
    () => loadWorkspaceData(activeUser, cloudData).comercialDocs
  );
  const [movimientos, setMovimientosState] = useState<InventarioMovimiento[]>(
    () => loadWorkspaceData(activeUser, cloudData).movimientos
  );
  const [ivaAdjustments, setIvaAdjustmentsState] = useState<Record<string, IvaManualAdjustments>>(
    () => loadWorkspaceData(activeUser, cloudData).ivaAdjustments
  );
  const [syncError, setSyncError] = useState<string | null>(null);

  const activeRucRef = useRef(activeRuc);
  const cloudEnabledRef = useRef(cloudEnabled);
  activeRucRef.current = activeRuc;
  cloudEnabledRef.current = cloudEnabled;

  const pushSlice = useCallback((slice: WorkspaceSliceName, items: unknown[]) => {
    const ruc = activeRucRef.current;
    if (!cloudEnabledRef.current || !ruc) return;
    saveCloudSlice(ruc, slice, items)
      .then(() => setSyncError(null))
      .catch((err) => {
        setSyncError(err instanceof Error ? err.message : 'Error al guardar los cambios.');
      });
  }, []);

  const pushMeta = useCallback(
    (patch: {
      issuerConfig?: IssuerConfig;
      ivaAdjustments?: Record<string, IvaManualAdjustments>;
    }) => {
      const ruc = activeRucRef.current;
      if (!cloudEnabledRef.current || !ruc) return;
      updateCloudWorkspaceMeta(ruc, patch)
        .then(() => setSyncError(null))
        .catch((err) => {
          setSyncError(err instanceof Error ? err.message : 'Error al guardar la configuración.');
        });
    },
    []
  );

  // Reload isolated workspace whenever active RUC or cloud payload changes
  useEffect(() => {
    const data = loadWorkspaceData(activeUser, cloudData);
    setIssuerState(data.issuer);
    setClientsState(data.clients);
    setProductsState(data.products);
    setComprobantesState(data.comprobantes);
    setRecibidosState(data.recibidos);
    setComercialDocsState(data.comercialDocs);
    setMovimientosState(data.movimientos);
    setIvaAdjustmentsState(data.ivaAdjustments);
    setSyncError(null);
    if (activeUser && cloudData && cloudData.summary.ruc === activeUser.ruc) {
      const k = getStorageKeys(activeUser.ruc);
      localStorage.setItem(k.initialized, '1');
      writeStorage(k.issuer, data.issuer);
      writeStorage(k.clients, data.clients);
      writeStorage(k.products, data.products);
      writeStorage(k.comprobantes, data.comprobantes);
      writeStorage(k.recibidos, data.recibidos);
      writeStorage(k.comercial, data.comercialDocs);
      writeStorage(k.movimientos, data.movimientos);
      writeStorage(k.ivaAdj, data.ivaAdjustments);
    }
  }, [activeRuc, cloudData]); // eslint-disable-line react-hooks/exhaustive-deps

  const applyStockDelta = useCallback(
    (
      deltas: { codigoPrincipal: string; qtyDelta: number; nota?: string }[],
      movTipo: InventarioMovimiento['tipo'],
      referencia: string,
      fecha: string
    ) => {
      if (deltas.length === 0) return;
      const newMovs: InventarioMovimiento[] = [];
      const updatedProducts = products.map((p) => {
        const match = deltas.filter(
          (d) =>
            d.codigoPrincipal &&
            d.codigoPrincipal.toUpperCase() === p.codigoPrincipal.toUpperCase()
        );
        if (match.length === 0) return p;
        const totalDelta = match.reduce((s, m) => s + m.qtyDelta, 0);
        const currentStock = Number(p.stock ?? 0);
        const nextStock = Number((currentStock + totalDelta).toFixed(2));
        newMovs.push({
          id: `mov-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          productId: p.id,
          codigoPrincipal: p.codigoPrincipal,
          descripcion: p.descripcion,
          tipo: movTipo,
          cantidad: Math.abs(Number(totalDelta.toFixed(2))),
          stockResultante: nextStock,
          referencia,
          fecha,
          nota: match[0].nota,
          createdAt: new Date().toISOString(),
        });
        return { ...p, stock: nextStock };
      });
      if (newMovs.length > 0) {
        setProductsState(updatedProducts);
        writeStorage(keys.products, updatedProducts);
        pushSlice('products', updatedProducts);
        const nextMovs = [...newMovs, ...movimientos].slice(0, 500);
        setMovimientosState(nextMovs);
        writeStorage(keys.movimientos, nextMovs);
        pushSlice('movimientos', nextMovs);
      }
    },
    [products, movimientos, keys.products, keys.movimientos, pushSlice]
  );

  const setIssuer = useCallback(
    (next: IssuerConfig) => {
      setIssuerState((prev) => {
        const merged: IssuerConfig = {
          ...next,
          ...(next.contabilidad !== undefined
            ? { contabilidad: next.contabilidad }
            : prev.contabilidad
              ? { contabilidad: prev.contabilidad }
              : {}),
        };
        writeStorage(keys.issuer, merged);
        pushMeta({ issuerConfig: merged });
        return merged;
      });
    },
    [keys.issuer, pushMeta]
  );

  const saveContabilidad = useCallback(
    (next: ContabilidadData) => {
      setIssuerState((prev) => {
        const merged: IssuerConfig = {
          ...prev,
          contabilidad: next,
        };
        writeStorage(keys.issuer, merged);
        pushMeta({ issuerConfig: merged });
        return merged;
      });
    },
    [keys.issuer, pushMeta]
  );

  const saveIvaAdjustments = useCallback(
    (next: Record<string, IvaManualAdjustments>) => {
      setIvaAdjustmentsState(next);
      writeStorage(keys.ivaAdj, next);
      pushMeta({ ivaAdjustments: next });
    },
    [keys.ivaAdj, pushMeta]
  );

  const saveClient = useCallback(
    (client: Client) => {
      const normalized = normalizeClientRecord(client);
      setClientsState((prev) => {
        const exists = prev.some(
          (c) => c.id === normalized.id || c.identificacion === normalized.identificacion
        );
        const next = exists
          ? prev.map((c) =>
              c.id === normalized.id || c.identificacion === normalized.identificacion
                ? { ...c, ...normalized, id: c.id }
                : c
            )
          : [normalized, ...prev];
        writeStorage(keys.clients, next);
        pushSlice('clients', next);
        return next;
      });
    },
    [keys.clients, pushSlice]
  );

  const repairClientLeadingZeros = useCallback(() => {
    let fixedCount = 0;
    setClientsState((prev) => {
      const next = prev.map((c) => {
        const fixed = normalizeClientRecord(c);
        if (fixed.identificacion !== c.identificacion) fixedCount += 1;
        return fixed;
      });
      writeStorage(keys.clients, next);
      pushSlice('clients', next);
      return next;
    });
    return fixedCount;
  }, [keys.clients, pushSlice]);

  const deleteClient = useCallback(
    (id: string) => {
      setClientsState((prev) => {
        const next = prev.filter((c) => c.id !== id);
        writeStorage(keys.clients, next);
        pushSlice('clients', next);
        return next;
      });
    },
    [keys.clients, pushSlice]
  );

  const saveProduct = useCallback(
    (product: Product) => {
      setProductsState((prev) => {
        const exists = prev.some((p) => p.id === product.id);
        const next = exists
          ? prev.map((p) => (p.id === product.id ? product : p))
          : [product, ...prev];
        writeStorage(keys.products, next);
        pushSlice('products', next);
        return next;
      });
    },
    [keys.products, pushSlice]
  );

  const deleteProduct = useCallback(
    (id: string) => {
      setProductsState((prev) => {
        const next = prev.filter((p) => p.id !== id);
        writeStorage(keys.products, next);
        pushSlice('products', next);
        return next;
      });
    },
    [keys.products, pushSlice]
  );

  const registerStockAdjustment = useCallback(
    (params: {
      productId: string;
      tipo: 'ENTRADA' | 'SALIDA' | 'AJUSTE';
      cantidad: number;
      referencia: string;
      nota?: string;
      costoUnitario?: number;
      fecha?: string;
    }) => {
      const target = products.find((p) => p.id === params.productId);
      if (!target) return;
      const qty = Math.max(0, Number(params.cantidad) || 0);
      const current = Number(target.stock ?? 0);
      const currentCost = Number(target.costoPromedio ?? 0);
      const inputCost =
        params.costoUnitario !== undefined && Number.isFinite(params.costoUnitario) && params.costoUnitario >= 0
          ? Number(params.costoUnitario)
          : undefined;
      const nextStock =
        params.tipo === 'ENTRADA'
          ? Number((current + qty).toFixed(2))
          : params.tipo === 'SALIDA'
          ? Number((current - qty).toFixed(2))
          : Number(qty.toFixed(2));

      // Weighted average cost on ENTRADA when a unit cost is provided
      let nextCost = currentCost;
      if (params.tipo === 'ENTRADA' && inputCost !== undefined && nextStock > 0) {
        const baseStock = Math.max(0, current);
        const totalValue = baseStock * currentCost + qty * inputCost;
        nextCost = Number((totalValue / (baseStock + qty)).toFixed(4));
      } else if (params.tipo === 'AJUSTE' && inputCost !== undefined) {
        nextCost = Number(inputCost.toFixed(4));
      }

      const updatedProducts = products.map((p) =>
        p.id === target.id
          ? {
              ...p,
              stock: nextStock,
              manejaInventario: true,
              ...(nextCost > 0 || inputCost !== undefined ? { costoPromedio: nextCost } : {}),
            }
          : p
      );
      setProductsState(updatedProducts);
      writeStorage(keys.products, updatedProducts);
      pushSlice('products', updatedProducts);

      const mov: InventarioMovimiento = {
        id: `mov-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        productId: target.id,
        codigoPrincipal: target.codigoPrincipal,
        descripcion: target.descripcion,
        tipo: params.tipo,
        cantidad: params.tipo === 'AJUSTE' ? Number(Math.abs(nextStock - current).toFixed(2)) : qty,
        stockAnterior: current,
        stockResultante: nextStock,
        costoUnitario: inputCost !== undefined ? inputCost : currentCost > 0 ? currentCost : undefined,
        referencia: params.referencia.trim() || 'Ajuste manual',
        fecha: params.fecha?.trim() || todayISO(),
        nota: params.nota?.trim() || undefined,
        createdAt: new Date().toISOString(),
      };
      const nextMovs = [mov, ...movimientos].slice(0, 1000);
      setMovimientosState(nextMovs);
      writeStorage(keys.movimientos, nextMovs);
      pushSlice('movimientos', nextMovs);
    },
    [products, movimientos, keys.products, keys.movimientos, pushSlice]
  );

  // --- Commercial Documents (Cotizaciones & Notas de Entrega) ---

  const saveComercialDoc = useCallback(
    (doc: DocumentoComercial) => {
      const existing = comercialDocs.find((d) => d.id === doc.id);
      let nextDocs = existing
        ? comercialDocs.map((d) => (d.id === doc.id ? doc : d))
        : [doc, ...comercialDocs];

      if (!existing && doc.origenCotizacionId) {
        nextDocs = nextDocs.map((d) =>
          d.id === doc.origenCotizacionId && d.estado === 'PENDIENTE'
            ? { ...d, estado: 'APROBADA' as EstadoComercialDoc }
            : d
        );
      }

      setComercialDocsState(nextDocs);
      writeStorage(keys.comercial, nextDocs);
      pushSlice('comercialDocs', nextDocs);

      if (!existing && doc.tipo === 'NE' && doc.descuentaInventario && doc.estado !== 'ANULADA') {
        applyStockDelta(
          doc.items.map((it) => ({
            codigoPrincipal: it.codigoPrincipal,
            qtyDelta: -Math.abs(Number(it.cantidad) || 0),
            nota: `Salida por ${doc.numero}`,
          })),
          'SALIDA',
          doc.numero,
          doc.fechaEmision
        );
      }
    },
    [comercialDocs, keys.comercial, applyStockDelta, pushSlice]
  );

  const updateComercialStatus = useCallback(
    (id: string, nextEstado: EstadoComercialDoc) => {
      const target = comercialDocs.find((d) => d.id === id);
      if (!target) return;
      const nextDocs = comercialDocs.map((d) => (d.id === id ? { ...d, estado: nextEstado } : d));
      setComercialDocsState(nextDocs);
      writeStorage(keys.comercial, nextDocs);
      pushSlice('comercialDocs', nextDocs);

      if (target.tipo === 'NE' && target.descuentaInventario) {
        if (target.estado !== 'ANULADA' && nextEstado === 'ANULADA') {
          applyStockDelta(
            target.items.map((it) => ({
              codigoPrincipal: it.codigoPrincipal,
              qtyDelta: Math.abs(Number(it.cantidad) || 0),
              nota: `Reversión por anulación de ${target.numero}`,
            })),
            'REVERSION',
            target.numero,
            todayISO()
          );
        }
        if (target.estado === 'ANULADA' && nextEstado !== 'ANULADA') {
          applyStockDelta(
            target.items.map((it) => ({
              codigoPrincipal: it.codigoPrincipal,
              qtyDelta: -Math.abs(Number(it.cantidad) || 0),
              nota: `Reactivación de ${target.numero}`,
            })),
            'SALIDA',
            target.numero,
            todayISO()
          );
        }
      }
    },
    [comercialDocs, keys.comercial, applyStockDelta, pushSlice]
  );

  const deleteComercialDoc = useCallback(
    (id: string) => {
      const target = comercialDocs.find((d) => d.id === id);
      if (!target) return;
      const nextDocs = comercialDocs.filter((d) => d.id !== id);
      setComercialDocsState(nextDocs);
      writeStorage(keys.comercial, nextDocs);
      pushSlice('comercialDocs', nextDocs);

      if (target.tipo === 'NE' && target.descuentaInventario && target.estado !== 'ANULADA') {
        applyStockDelta(
          target.items.map((it) => ({
            codigoPrincipal: it.codigoPrincipal,
            qtyDelta: Math.abs(Number(it.cantidad) || 0),
            nota: `Reversión por eliminación de ${target.numero}`,
          })),
          'REVERSION',
          target.numero,
          todayISO()
        );
      }
    },
    [comercialDocs, keys.comercial, applyStockDelta, pushSlice]
  );

  const markComercialAsInvoiced = useCallback(
    (comercialId: string, factura: Pick<Comprobante, 'id' | 'numeroCompleto'>) => {
      const nextDocs = comercialDocs.map((d) =>
        d.id === comercialId
          ? {
              ...d,
              estado: 'FACTURADA' as EstadoComercialDoc,
              facturaId: factura.id,
              facturaNumero: factura.numeroCompleto,
            }
          : d
      );
      setComercialDocsState(nextDocs);
      writeStorage(keys.comercial, nextDocs);
      pushSlice('comercialDocs', nextDocs);
    },
    [comercialDocs, keys.comercial, pushSlice]
  );

  // --- Emitted SRI Documents ---

  const addComprobante = useCallback(
    (rawDoc: Comprobante, incrementSequential = true) => {
      const doc = normalizeComprobanteRecord(rawDoc);
      setComprobantesState((prev) => {
        const next = [doc, ...prev];
        writeStorage(keys.comprobantes, next);
        pushSlice('comprobantes', next);
        return next;
      });
      if (incrementSequential) {
        const num = parseInt(doc.secuencial, 10);
        const nextNum = (Number.isFinite(num) ? num : 0) + 1;
        setIssuerState((prev) => {
          const isFact = doc.tipoDocumento === '01';
          const matchesPrimary =
            prev.establecimiento.padStart(3, '0') === doc.estab.padStart(3, '0') &&
            prev.puntoEmision.padStart(3, '0') === doc.ptoEmi.padStart(3, '0');

          const updatedEstabs = prev.establecimientos?.map((e) => {
            if (
              e.codigo.padStart(3, '0') === doc.estab.padStart(3, '0') &&
              e.puntoEmision.padStart(3, '0') === doc.ptoEmi.padStart(3, '0')
            ) {
              return isFact
                ? { ...e, secuencialFactura: Math.max(e.secuencialFactura, nextNum) }
                : { ...e, secuencialNotaCredito: Math.max(e.secuencialNotaCredito, nextNum) };
            }
            return e;
          });

          const updated: IssuerConfig = {
            ...prev,
            secuencialFactura:
              isFact && (matchesPrimary || !prev.establecimientos?.length)
                ? Math.max(prev.secuencialFactura, nextNum)
                : prev.secuencialFactura,
            secuencialNotaCredito:
              !isFact && (matchesPrimary || !prev.establecimientos?.length)
                ? Math.max(prev.secuencialNotaCredito, nextNum)
                : prev.secuencialNotaCredito,
            ...(updatedEstabs ? { establecimientos: updatedEstabs } : {}),
          };
          writeStorage(keys.issuer, updated);
          pushMeta({ issuerConfig: updated });
          return updated;
        });
      }
    },
    [keys.comprobantes, keys.issuer, pushSlice, pushMeta]
  );

  const importComprobantes = useCallback(
    (
      incomingDocs: Comprobante[],
      incomingClients: Client[] = []
    ): { added: number; duplicates: number; clientsAdded: number } => {
      const existingKeys = new Set(
        comprobantes.map((c) => `${c.tipoDocumento}|${c.claveAcceso || c.numeroCompleto}`)
      );
      const existingNums = new Set(comprobantes.map((c) => `${c.tipoDocumento}|${c.numeroCompleto}`));
      const uniqueNew: Comprobante[] = [];
      let duplicates = 0;

      for (const rawDoc of incomingDocs) {
        const doc = normalizeComprobanteRecord(rawDoc);
        const k = `${doc.tipoDocumento}|${doc.claveAcceso || doc.numeroCompleto}`;
        const nk = `${doc.tipoDocumento}|${doc.numeroCompleto}`;
        if (existingKeys.has(k) || existingNums.has(nk)) {
          duplicates++;
        } else {
          existingKeys.add(k);
          existingNums.add(nk);
          uniqueNew.push(doc);
        }
      }

      if (uniqueNew.length > 0) {
        const nextDocs = [...uniqueNew, ...comprobantes].sort((a, b) =>
          b.fechaEmision.localeCompare(a.fechaEmision)
        );
        setComprobantesState(nextDocs);
        writeStorage(keys.comprobantes, nextDocs);
        pushSlice('comprobantes', nextDocs);
      }

      let clientsAdded = 0;
      if (incomingClients.length > 0) {
        const existingIds = new Set(clients.map((c) => normalizeClientRecord(c).identificacion));
        const toAdd = incomingClients
          .map((c) => normalizeClientRecord(c))
          .filter((c) => {
            if (existingIds.has(c.identificacion)) return false;
            existingIds.add(c.identificacion);
            return true;
          });
        clientsAdded = toAdd.length;
        if (toAdd.length > 0) {
          const nextClients = [...toAdd, ...clients];
          setClientsState(nextClients);
          writeStorage(keys.clients, nextClients);
          pushSlice('clients', nextClients);
        }
      }

      return { added: uniqueNew.length, duplicates, clientsAdded };
    },
    [comprobantes, clients, keys.comprobantes, keys.clients, pushSlice]
  );

  const updateComprobanteStatus = useCallback(
    (id: string, estado: Comprobante['estado']) => {
      setComprobantesState((prev) => {
        const next = prev.map((c) => (c.id === id ? { ...c, estado } : c));
        writeStorage(keys.comprobantes, next);
        pushSlice('comprobantes', next);
        return next;
      });
    },
    [keys.comprobantes, pushSlice]
  );

  const replaceComprobanteLocal = useCallback(
    (rawUpdated: Comprobante) => {
      const updated = normalizeComprobanteRecord(rawUpdated);
      setComprobantesState((prev) => {
        const next = prev.map((c) => (c.id === updated.id ? updated : c));
        writeStorage(keys.comprobantes, next);
        return next;
      });
    },
    [keys.comprobantes]
  );

  const deleteComprobante = useCallback(
    (id: string) => {
      setComprobantesState((prev) => {
        const next = prev.filter((c) => c.id !== id);
        writeStorage(keys.comprobantes, next);
        pushSlice('comprobantes', next);
        return next;
      });
    },
    [keys.comprobantes, pushSlice]
  );

  // --- Received SRI Documents (Cruce SRI) ---

  const importRecibidos = useCallback(
    (incoming: ComprobanteRecibido[]): { added: number; updated: number; duplicates: number } => {
      const working = [...recibidos];
      const baseLen = working.length;
      const indexByKey = new Map<string, number>();
      const indexByNum = new Map<string, number>();

      working.forEach((r, idx) => {
        const key = `${r.tipo}|${r.claveAcceso || `${r.rucEmisor}|${r.numeroComprobante}`}`;
        const numKey = `${r.tipo}|${r.rucEmisor}|${r.numeroComprobante}`;
        indexByKey.set(key, idx);
        indexByNum.set(numKey, idx);
      });

      let added = 0;
      let updated = 0;
      let duplicates = 0;

      const isRicher = (existing: ComprobanteRecibido, candidate: ComprobanteRecibido): boolean => {
        const existingHasRetDetails = Boolean(existing.detallesRetencion?.length);
        const candidateHasRetDetails = Boolean(candidate.detallesRetencion?.length);
        if (!existingHasRetDetails && candidateHasRetDetails) return true;

        if (existing.tipo === '07') {
          const existingRetSum = existing.valorRetencionRenta + existing.valorRetencionIva;
          const candidateRetSum = candidate.valorRetencionRenta + candidate.valorRetencionIva;
          if (existingRetSum === 0 && candidateRetSum > 0) return true;
        }

        if (!existing.numDocModificado && candidate.numDocModificado) return true;

        if (
          existing.importeTotal === 0 &&
          existing.valorSinImpuestos === 0 &&
          (candidate.importeTotal > 0 || candidate.valorSinImpuestos > 0)
        ) {
          return true;
        }

        return false;
      };

      for (const item of incoming) {
        const receptorDigits = String(item.identificacionReceptor || '').replace(/\D/g, '');
        if (receptorDigits.length !== 13) {
          continue;
        }
        const key = `${item.tipo}|${item.claveAcceso || `${item.rucEmisor}|${item.numeroComprobante}`}`;
        const numKey = `${item.tipo}|${item.rucEmisor}|${item.numeroComprobante}`;
        const existingIdx = indexByKey.get(key) ?? indexByNum.get(numKey);

        if (existingIdx !== undefined) {
          const existing = working[existingIdx];
          if (isRicher(existing, item)) {
            working[existingIdx] = {
              ...existing,
              ...item,
              id: existing.id,
              valorSinImpuestos: item.valorSinImpuestos || existing.valorSinImpuestos,
              iva: item.iva || existing.iva,
              importeTotal: item.importeTotal || existing.importeTotal,
              numDocModificado: item.numDocModificado || existing.numDocModificado,
              valorRetencionRenta: item.valorRetencionRenta || existing.valorRetencionRenta,
              valorRetencionIva: item.valorRetencionIva || existing.valorRetencionIva,
              detallesRetencion: item.detallesRetencion?.length
                ? item.detallesRetencion
                : existing.detallesRetencion,
              fechaAutorizacion: item.fechaAutorizacion || existing.fechaAutorizacion,
              identificacionReceptor: item.identificacionReceptor || existing.identificacionReceptor,
            };
            updated++;
          } else {
            duplicates++;
          }
        } else {
          const nextIdx = working.length;
          indexByKey.set(key, nextIdx);
          indexByNum.set(numKey, nextIdx);
          working.push(item);
          added++;
        }
      }

      if (added > 0 || updated > 0) {
        const merged = [...working.slice(baseLen), ...working.slice(0, baseLen)];
        setRecibidosState(merged);
        writeStorage(keys.recibidos, merged);
        pushSlice('recibidos', merged);
      }

      return { added, updated, duplicates };
    },
    [recibidos, keys.recibidos, pushSlice]
  );

  const deleteRecibido = useCallback(
    (id: string) => {
      setRecibidosState((prev) => {
        const next = prev.filter((r) => r.id !== id);
        writeStorage(keys.recibidos, next);
        pushSlice('recibidos', next);
        return next;
      });
    },
    [keys.recibidos, pushSlice]
  );

  const updateRecibido = useCallback(
    (record: ComprobanteRecibido) => {
      setRecibidosState((prev) => {
        const idx = prev.findIndex((r) => r.id === record.id);
        const next =
          idx >= 0
            ? prev.map((r, i) => (i === idx ? record : r))
            : [record, ...prev];
        writeStorage(keys.recibidos, next);
        pushSlice('recibidos', next);
        return next;
      });
    },
    [keys.recibidos, pushSlice]
  );

  const updateRecibidosBatch = useCallback(
    (records: ComprobanteRecibido[]) => {
      if (records.length === 0) return;
      const byId = new Map<string, ComprobanteRecibido>();
      for (const rec of records) byId.set(rec.id, rec);
      setRecibidosState((prev) => {
        const next = prev.map((r) => byId.get(r.id) ?? r);
        writeStorage(keys.recibidos, next);
        pushSlice('recibidos', next);
        return next;
      });
    },
    [keys.recibidos, pushSlice]
  );

  const clearRecibidos = useCallback(() => {
    setRecibidosState([]);
    writeStorage(keys.recibidos, []);
    pushSlice('recibidos', []);
  }, [keys.recibidos, pushSlice]);

  const exportBackupJson = useCallback(() => {
    const payload = {
      app: 'Sistema Contable y Facturación Ecuaservises',
      version: 4,
      ruc: activeRuc,
      exportedAt: new Date().toISOString(),
      issuer,
      clients,
      products,
      comprobantes,
      recibidos,
      comercialDocs,
      movimientos,
      ivaAdjustments,
    };
    downloadTextFile(
      `Ecuaservises_${activeRuc || 'Respaldo'}_${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(payload, null, 2),
      'application/json;charset=utf-8'
    );
  }, [
    activeRuc,
    issuer,
    clients,
    products,
    comprobantes,
    recibidos,
    comercialDocs,
    movimientos,
    ivaAdjustments,
  ]);

  const importBackupJson = useCallback(
    (rawText: string): { ok: boolean; message: string } => {
      try {
        const parsed = JSON.parse(rawText);
        if (!parsed || typeof parsed !== 'object') {
          return { ok: false, message: 'Archivo de respaldo no válido.' };
        }
        const cloudPatch: Parameters<typeof saveCloudFullWorkspace>[1] = {};
        if (parsed.issuer) {
          setIssuerState(parsed.issuer);
          writeStorage(keys.issuer, parsed.issuer);
          cloudPatch.issuer = parsed.issuer;
        }
        if (Array.isArray(parsed.clients)) {
          setClientsState(parsed.clients);
          writeStorage(keys.clients, parsed.clients);
          cloudPatch.clients = parsed.clients;
        }
        if (Array.isArray(parsed.products)) {
          setProductsState(parsed.products);
          writeStorage(keys.products, parsed.products);
          cloudPatch.products = parsed.products;
        }
        if (Array.isArray(parsed.comprobantes)) {
          setComprobantesState(parsed.comprobantes);
          writeStorage(keys.comprobantes, parsed.comprobantes);
          cloudPatch.comprobantes = parsed.comprobantes;
        }
        if (Array.isArray(parsed.recibidos)) {
          setRecibidosState(parsed.recibidos);
          writeStorage(keys.recibidos, parsed.recibidos);
          cloudPatch.recibidos = parsed.recibidos;
        }
        if (Array.isArray(parsed.comercialDocs)) {
          setComercialDocsState(parsed.comercialDocs);
          writeStorage(keys.comercial, parsed.comercialDocs);
          cloudPatch.comercialDocs = parsed.comercialDocs;
        }
        if (Array.isArray(parsed.movimientos)) {
          setMovimientosState(parsed.movimientos);
          writeStorage(keys.movimientos, parsed.movimientos);
          cloudPatch.movimientos = parsed.movimientos;
        }
        if (parsed.ivaAdjustments && typeof parsed.ivaAdjustments === 'object') {
          setIvaAdjustmentsState(parsed.ivaAdjustments);
          writeStorage(keys.ivaAdj, parsed.ivaAdjustments);
          cloudPatch.ivaAdjustments = parsed.ivaAdjustments;
        }
        if (cloudEnabledRef.current && activeRucRef.current) {
          saveCloudFullWorkspace(activeRucRef.current, cloudPatch)
            .then(() => setSyncError(null))
            .catch((err) => {
              setSyncError(
                err instanceof Error ? err.message : 'No se pudo sincronizar el respaldo.'
              );
            });
        }
        return { ok: true, message: 'Respaldo importado correctamente.' };
      } catch {
        return { ok: false, message: 'No se pudo leer el archivo JSON.' };
      }
    },
    [keys]
  );

  const resetToSampleData = useCallback(() => {
    const demo = buildDemoWorkspaceSeed();
    setIssuerState(demo.issuer);
    setClientsState(demo.clients);
    setProductsState(demo.products);
    setComprobantesState(demo.comprobantes);
    setRecibidosState(demo.recibidos);
    setComercialDocsState(demo.comercialDocs);
    setMovimientosState(demo.movimientos);
    setIvaAdjustmentsState(demo.ivaAdjustments);
    writeStorage(keys.issuer, demo.issuer);
    writeStorage(keys.clients, demo.clients);
    writeStorage(keys.products, demo.products);
    writeStorage(keys.comprobantes, demo.comprobantes);
    writeStorage(keys.recibidos, demo.recibidos);
    writeStorage(keys.comercial, demo.comercialDocs);
    writeStorage(keys.movimientos, demo.movimientos);
    writeStorage(keys.ivaAdj, demo.ivaAdjustments);
    if (cloudEnabledRef.current && activeRucRef.current) {
      saveCloudFullWorkspace(activeRucRef.current, demo)
        .then(() => setSyncError(null))
        .catch((err) => {
          setSyncError(
            err instanceof Error ? err.message : 'No se pudieron restaurar los datos de ejemplo.'
          );
        });
    }
  }, [keys]);

  return {
    issuer,
    setIssuer,
    saveContabilidad,
    clients,
    saveClient,
    deleteClient,
    repairClientLeadingZeros,
    products,
    saveProduct,
    deleteProduct,
    registerStockAdjustment,
    comprobantes,
    addComprobante,
    importComprobantes,
    updateComprobanteStatus,
    replaceComprobanteLocal,
    deleteComprobante,
    recibidos,
    importRecibidos,
    updateRecibido,
    updateRecibidosBatch,
    deleteRecibido,
    clearRecibidos,
    comercialDocs,
    movimientos,
    ivaAdjustments,
    saveIvaAdjustments,
    syncError,
    dismissSyncError: () => setSyncError(null),
    saveComercialDoc,
    updateComercialStatus,
    deleteComercialDoc,
    markComercialAsInvoiced,
    exportBackupJson,
    importBackupJson,
    resetToSampleData,
  };
}
