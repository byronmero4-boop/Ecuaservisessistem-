import { useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, DatabaseBackup, Download, Loader2, Upload } from 'lucide-react';
import {
  PlatformBackupImportResult,
  PlatformBackupPayload,
  exportPlatformBackupApi,
  importPlatformBackupApi,
} from '../utils/cloudApi';

interface PlatformBackupPanelProps {
  onImported: () => void;
}

const KEY_TABLES: Array<{ key: string; label: string }> = [
  { key: 'users', label: 'Usuarios' },
  { key: 'ruc_accounts', label: 'Empresas (RUCs)' },
  { key: 'ruc_memberships', label: 'Accesos / Contador' },
  { key: 'clients', label: 'Clientes' },
  { key: 'products', label: 'Productos' },
  { key: 'comprobantes', label: 'Ventas emitidas' },
  { key: 'recibidos', label: 'Compras recibidas' },
  { key: 'comprobante_retenciones', label: 'Retenciones' },
  { key: 'guias_remision', label: 'Guías de remisión' },
  { key: 'asientos_contables', label: 'Asientos contables' },
  { key: 'cuentas_documentos', label: 'Cartera CxC/CxP' },
  { key: 'empleados', label: 'Empleados' },
];

export function PlatformBackupPanel({ onImported }: PlatformBackupPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');
  const [exportSummary, setExportSummary] = useState<string>('');
  const [pendingPayload, setPendingPayload] = useState<PlatformBackupPayload | null>(null);
  const [confirmText, setConfirmText] = useState('');
  const [importResult, setImportResult] = useState<PlatformBackupImportResult | null>(null);

  const handleExport = async () => {
    setError('');
    setExportSummary('');
    setImportResult(null);
    setExporting(true);
    try {
      const payload = await exportPlatformBackupApi();
      const dateStamp = new Date().toISOString().slice(0, 10);
      const fileName = `Ecuaservises_Plataforma_Completa_${dateStamp}.json`;
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);

      setExportSummary(
        `Respaldo descargado: ${payload.counts.users ?? 0} usuarios, ${payload.counts.ruc_accounts ?? 0} RUCs, ${payload.counts.ruc_memberships ?? 0} accesos, ${payload.counts.comprobantes ?? 0} ventas y ${payload.counts.recibidos ?? 0} compras.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo exportar el respaldo completo.');
    } finally {
      setExporting(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setError('');
    setImportResult(null);
    setConfirmText('');
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '')) as PlatformBackupPayload;
        if (
          !parsed ||
          parsed.format !== 'ecuaservises-platform-backup' ||
          parsed.version !== 1 ||
          !parsed.tables ||
          typeof parsed.tables !== 'object'
        ) {
          setPendingPayload(null);
          setError('El archivo seleccionado no es un respaldo completo válido de Ecuaservises.');
          return;
        }
        setPendingPayload(parsed);
      } catch {
        setPendingPayload(null);
        setError('No se pudo leer el archivo JSON.');
      }
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleConfirmImport = async () => {
    if (!pendingPayload) return;
    if (confirmText.trim().toUpperCase() !== 'IMPORTAR') {
      setError('Escribe IMPORTAR para confirmar la restauración.');
      return;
    }
    setError('');
    setImporting(true);
    try {
      const result = await importPlatformBackupApi(pendingPayload, confirmText.trim().toUpperCase());
      setImportResult(result);
      setPendingPayload(null);
      setConfirmText('');
      onImported();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo importar el respaldo completo.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
        <div className="flex items-start gap-2.5">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
            <DatabaseBackup className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Migración y Respaldo Completo de Plataforma
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Exporta en un solo JSON todos los usuarios (con sus contraseñas cifradas), empresas (RUCs),
              accesos de contador, suscripciones, comprobantes, compras, retenciones, guías y registros ERP.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleExport()}
            disabled={exporting || importing}
            className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            Exportar respaldo completo
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={exporting || importing}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5" />
            Importar respaldo JSON
          </button>
        </div>
      </div>

      <p className="mt-3 text-[11px] text-slate-500">
        Por seguridad se omiten las sesiones activas, las credenciales de administrador de plataforma y la bóveda{' '}
        <span className="font-mono">p12_vault</span> (vuelve a subir cada firma <span className="font-mono">.p12</span>{' '}
        después de definir tu clave definitiva).
      </p>

      {error && (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {exportSummary && (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{exportSummary}</span>
        </div>
      )}

      {pendingPayload && (
        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold text-amber-900">
                Vista previa del respaldo listo para importar
              </h3>
              <p className="text-[11px] text-amber-800">
                Generado el {new Date(pendingPayload.exportedAt).toLocaleString('es-EC')} · Importar reemplazará
                los datos operativos actuales de esta base de datos en una sola transacción segura.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setPendingPayload(null);
                setConfirmText('');
              }}
              className="rounded-md border border-amber-300 bg-white px-2 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100"
            >
              Cancelar
            </button>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
            {KEY_TABLES.map(({ key, label }) => {
              const count = Array.isArray(pendingPayload.tables[key])
                ? pendingPayload.tables[key].length
                : 0;
              return (
                <div
                  key={key}
                  className="rounded-md border border-amber-200 bg-white px-2.5 py-2"
                >
                  <div className="text-[10px] font-medium text-slate-500">{label}</div>
                  <div className="text-sm font-bold text-slate-900">{count}</div>
                </div>
              );
            })}
          </div>

          <div className="mt-4 flex flex-wrap items-end gap-2">
            <div>
              <label className="block text-[11px] font-semibold text-amber-900">
                Escribe <span className="font-mono">IMPORTAR</span> para confirmar
              </label>
              <input
                type="text"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder="IMPORTAR"
                className="mt-1 w-44 rounded-md border border-amber-300 bg-white px-2.5 py-1.5 text-xs font-semibold uppercase tracking-wide text-slate-900 focus:border-amber-600 focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => void handleConfirmImport()}
              disabled={importing || confirmText.trim().toUpperCase() !== 'IMPORTAR'}
              className="inline-flex items-center gap-1.5 rounded-md bg-amber-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
            >
              {importing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              Confirmar e importar todo
            </button>
          </div>
        </div>
      )}

      {importResult && (
        <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-900">
          <div className="flex items-center gap-2 font-bold">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
            Migración completada correctamente
          </div>
          <p className="mt-1 text-[11px] text-emerald-800">
            Importados: {importResult.counts.users ?? 0} usuarios, {importResult.counts.ruc_accounts ?? 0} RUCs,{' '}
            {importResult.counts.ruc_memberships ?? 0} accesos, {importResult.counts.clients ?? 0} clientes,{' '}
            {importResult.counts.products ?? 0} productos, {importResult.counts.comprobantes ?? 0} ventas,{' '}
            {importResult.counts.recibidos ?? 0} compras y {importResult.counts.comprobante_retenciones ?? 0}{' '}
            retenciones.
          </p>
          {importResult.warnings.length > 0 && (
            <ul className="mt-2 list-disc space-y-0.5 pl-4 text-[11px] text-emerald-800">
              {importResult.warnings.map((w, idx) => (
                <li key={idx}>{w}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
