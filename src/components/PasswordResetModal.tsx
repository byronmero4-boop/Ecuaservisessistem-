import { ChangeEvent, FormEvent, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  Upload,
  X,
} from 'lucide-react';
import {
  fileToBase64,
  requestPasswordResetByEmailApi,
  resetPasswordWithP12Api,
  resetPasswordWithTokenApi,
} from '../utils/cloudApi';

export type PasswordResetMethod = 'p12' | 'email' | 'token';
export type PasswordResetScope = 'all' | 'single' | 'portfolio';

interface PasswordResetModalProps {
  initialMethod?: PasswordResetMethod;
  initialTargetScope?: PasswordResetScope;
  initialRuc?: string;
  initialEmail?: string;
  initialToken?: string;
  onClose: () => void;
  onResetSuccess: (info: {
    message: string;
    ruc?: string;
    email?: string;
    updatedSingle?: boolean;
    updatedPortfolio?: boolean;
    updatedEmail?: string;
  }) => void;
}

export function PasswordResetModal({
  initialMethod = 'p12',
  initialTargetScope = 'all',
  initialRuc = '',
  initialEmail = '',
  initialToken = '',
  onClose,
  onResetSuccess,
}: PasswordResetModalProps) {
  const [method, setMethod] = useState<PasswordResetMethod>(
    initialToken ? 'token' : initialMethod
  );
  const [targetScope, setTargetScope] = useState<PasswordResetScope>(initialTargetScope);

  // Instant .p12 recovery state
  const [ruc, setRuc] = useState(initialRuc.replace(/\D/g, '').slice(0, 13));
  const [p12File, setP12File] = useState<File | null>(null);
  const [p12Password, setP12Password] = useState('');
  const [showP12Password, setShowP12Password] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const p12Ref = useRef<HTMLInputElement | null>(null);

  // Email link request state
  const [email, setEmail] = useState(initialEmail);
  const [emailInfo, setEmailInfo] = useState<{
    configured: boolean;
    message: string;
  } | null>(null);

  // Token completion state
  const [token] = useState(initialToken);
  const [tokenNewPassword, setTokenNewPassword] = useState('');
  const [tokenConfirmPassword, setTokenConfirmPassword] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    setP12File(file);
    setError('');
  };

  const handleSubmitP12 = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    const cleanRuc = ruc.replace(/\D/g, '');
    if (cleanRuc.length !== 13) {
      setError('Ingresa el RUC de 13 dígitos.');
      return;
    }
    if (!p12File) {
      setError('Selecciona tu archivo de firma electrónica (.p12 o .pfx).');
      return;
    }
    if (!p12Password) {
      setError('Ingresa la contraseña del archivo .p12.');
      return;
    }
    const cleanNewEmail = newEmail.trim().toLowerCase();
    if (!cleanNewEmail && !newPassword) {
      setError('Ingresa el correo corregido o una nueva contraseña.');
      return;
    }
    if (cleanNewEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanNewEmail)) {
      setError('Ingresa un correo electrónico válido.');
      return;
    }
    if (newPassword && newPassword.length < 6) {
      setError('La nueva contraseña debe tener al menos 6 caracteres.');
      return;
    }
    if (newPassword && newPassword !== confirmPassword) {
      setError('Las contraseñas no coinciden.');
      return;
    }

    setLoading(true);
    try {
      const p12Base64 = await fileToBase64(p12File);
      const res = await resetPasswordWithP12Api({
        ruc: cleanRuc,
        p12Base64,
        p12Password,
        fileName: p12File.name,
        targetScope,
        ...(newPassword ? { newPassword } : {}),
        ...(cleanNewEmail ? { newEmail: cleanNewEmail } : {}),
      });
      setP12Password('');
      setNewEmail('');
      setNewPassword('');
      setConfirmPassword('');
      setSuccess(res.message);
      onResetSuccess({
        message: res.message,
        ruc: cleanRuc,
        updatedSingle: res.updatedSingle,
        updatedPortfolio: res.updatedPortfolio,
        updatedEmail: res.updatedEmail,
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'No se pudo actualizar los datos con la firma electrónica.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleRequestEmail = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setEmailInfo(null);
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setError('Ingresa un correo electrónico válido.');
      return;
    }
    setLoading(true);
    try {
      const res = await requestPasswordResetByEmailApi(cleanEmail);
      setEmailInfo({ configured: res.emailConfigured, message: res.message });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'No se pudo enviar el enlace de recuperación.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleSubmitToken = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    if (tokenNewPassword.length < 6) {
      setError('La nueva contraseña debe tener al menos 6 caracteres.');
      return;
    }
    if (tokenNewPassword !== tokenConfirmPassword) {
      setError('Las contraseñas no coinciden.');
      return;
    }
    setLoading(true);
    try {
      const res = await resetPasswordWithTokenApi({
        token,
        newPassword: tokenNewPassword,
      });
      setTokenNewPassword('');
      setTokenConfirmPassword('');
      setSuccess(res.message);
      onResetSuccess({ message: res.message });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar la contraseña.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pwd-reset-title"
    >
      <div className="w-full max-w-md overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl">
        <div className="flex items-start justify-between border-b border-slate-200 bg-slate-50 px-5 py-4">
          <div>
            <h2 id="pwd-reset-title" className="text-sm font-bold text-slate-900">
              Recuperar contraseña
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {method === 'token'
                ? 'Define tu nueva contraseña para volver a ingresar.'
                : 'Verifica tu identidad para establecer una nueva contraseña.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="rounded-md p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {method !== 'token' && (
          <div className="grid grid-cols-2 border-b border-slate-200">
            <button
              type="button"
              onClick={() => {
                setMethod('p12');
                setError('');
                setSuccess('');
              }}
              className={`flex items-center justify-center gap-1.5 border-b-2 py-3 text-xs font-semibold transition-colors ${
                method === 'p12'
                  ? 'border-fiscal-700 bg-white text-fiscal-700'
                  : 'border-transparent bg-slate-50 text-slate-500 hover:text-slate-800'
              }`}
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>Con firma .p12</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMethod('email');
                setError('');
                setSuccess('');
              }}
              className={`flex items-center justify-center gap-1.5 border-b-2 py-3 text-xs font-semibold transition-colors ${
                method === 'email'
                  ? 'border-fiscal-700 bg-white text-fiscal-700'
                  : 'border-transparent bg-slate-50 text-slate-500 hover:text-slate-800'
              }`}
            >
              <Mail className="h-3.5 w-3.5" />
              <span>Por correo</span>
            </button>
          </div>
        )}

        <div className="p-5">
          {success ? (
            <div className="space-y-4">
              <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-3 text-xs text-emerald-900">
                <div className="flex items-start gap-2 font-medium">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
                  <span>{success}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-full rounded-md bg-fiscal-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-fiscal-800"
              >
                Volver a iniciar sesión
              </button>
            </div>
          ) : method === 'token' ? (
            <form onSubmit={handleSubmitToken} className="space-y-3.5">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Nueva contraseña
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={tokenNewPassword}
                  onChange={(e) => setTokenNewPassword(e.target.value)}
                  placeholder="Mínimo 6 caracteres"
                  className="w-full rounded-md border border-slate-300 px-3 py-2.5 text-sm focus:border-fiscal-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Confirmar nueva contraseña
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={tokenConfirmPassword}
                  onChange={(e) => setTokenConfirmPassword(e.target.value)}
                  placeholder="Repite tu nueva contraseña"
                  className="w-full rounded-md border border-slate-300 px-3 py-2.5 text-sm focus:border-fiscal-700 focus:outline-none"
                />
              </div>

              {error && (
                <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-md bg-fiscal-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-fiscal-800 disabled:opacity-60"
              >
                {loading ? 'Actualizando...' : 'Guardar nueva contraseña'}
              </button>
            </form>
          ) : method === 'p12' ? (
            <form onSubmit={handleSubmitP12} className="space-y-3.5">
              <p className="text-[11px] leading-relaxed text-slate-600">
                Validamos tu archivo de firma electrónica{' '}
                <span className="font-semibold text-slate-800">.p12 / .pfx</span> para permitirte{' '}
                <span className="font-semibold text-slate-800">corregir tu correo</span> y/o{' '}
                <span className="font-semibold text-slate-800">restablecer tu contraseña</span> al instante.
              </p>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  ¿Qué cuenta deseas actualizar?
                </label>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                  {(
                    [
                      { id: 'single', label: 'Solo empresa' },
                      { id: 'portfolio', label: 'Solo contador' },
                      { id: 'all', label: 'Ambas cuentas' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setTargetScope(opt.id);
                        setError('');
                      }}
                      className={`rounded-md border px-2 py-2 text-[11px] font-semibold transition-colors ${
                        targetScope === opt.id
                          ? 'border-fiscal-700 bg-fiscal-50 text-fiscal-800'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <p className="mt-1 text-[10px] text-slate-500">
                  {targetScope === 'single'
                    ? 'Solo se actualiza tu acceso de RUC único; tu cuenta de contador no se toca.'
                    : targetScope === 'portfolio'
                      ? 'Solo se actualiza tu cuenta de contador (Multiempresa); tu empresa registrada aparte no se toca.'
                      : 'Se actualizan tanto tu cuenta de empresa como tu cuenta de contador vinculadas a este RUC.'}
                </p>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  RUC de la cuenta (13 dígitos)
                </label>
                <input
                  type="text"
                  required
                  maxLength={13}
                  inputMode="numeric"
                  value={ruc}
                  onChange={(e) => setRuc(e.target.value.replace(/\D/g, '').slice(0, 13))}
                  placeholder="1790012345001"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums focus:border-fiscal-700 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Archivo de firma electrónica (.p12 / .pfx)
                </label>
                <input
                  ref={p12Ref}
                  type="file"
                  accept=".p12,.pfx,application/x-pkcs12"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => p12Ref.current?.click()}
                  className="flex w-full items-center justify-center gap-2 rounded-md border border-dashed border-slate-300 bg-slate-50 px-3 py-2.5 text-xs font-medium text-slate-700 hover:border-fiscal-700 hover:bg-slate-100"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span className="truncate">
                    {p12File ? p12File.name : 'Seleccionar archivo .p12 / .pfx'}
                  </span>
                </button>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Contraseña del archivo .p12
                </label>
                <div className="relative">
                  <input
                    type={showP12Password ? 'text' : 'password'}
                    required
                    value={p12Password}
                    onChange={(e) => setP12Password(e.target.value)}
                    placeholder="Clave del certificado"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 pr-10 text-sm focus:border-fiscal-700 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowP12Password((v) => !v)}
                    aria-label={showP12Password ? 'Ocultar' : 'Mostrar'}
                    className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-400 hover:text-slate-600"
                  >
                    {showP12Password ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Corregir correo electrónico (opcional)
                </label>
                <input
                  type="email"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="tucorreo@dominio.com"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-fiscal-700 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Nueva contraseña {newEmail.trim() ? '(opcional)' : ''}
                  </label>
                  <div className="relative">
                    <input
                      type={showNewPassword ? 'text' : 'password'}
                      required={!newEmail.trim()}
                      minLength={newPassword ? 6 : undefined}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Mínimo 6 caracteres"
                      className="w-full rounded-md border border-slate-300 px-3 py-2 pr-9 text-sm focus:border-fiscal-700 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword((v) => !v)}
                      aria-label={showNewPassword ? 'Ocultar' : 'Mostrar'}
                      className="absolute inset-y-0 right-0 flex items-center px-2.5 text-slate-400 hover:text-slate-600"
                    >
                      {showNewPassword ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Confirmar clave
                  </label>
                  <input
                    type={showNewPassword ? 'text' : 'password'}
                    required={Boolean(newPassword)}
                    minLength={newPassword ? 6 : undefined}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Repite la clave"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-fiscal-700 focus:outline-none"
                  />
                </div>
              </div>

              {error && (
                <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-md bg-fiscal-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-fiscal-800 disabled:opacity-60"
              >
                <KeyRound className="h-3.5 w-3.5" />
                {loading ? 'Verificando firma...' : 'Guardar cambios'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleRequestEmail} className="space-y-3.5">
              <p className="text-[11px] leading-relaxed text-slate-600">
                Ingresa el correo electrónico registrado en tu cuenta de contador, colaborador o RUC para recibir un enlace temporal de un solo uso (válido por 15 minutos).
              </p>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Correo electrónico registrado
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="contador@estudio.ec"
                  className="w-full rounded-md border border-slate-300 px-3 py-2.5 text-sm focus:border-fiscal-700 focus:outline-none"
                />
              </div>

              {emailInfo && (
                <div
                  className={`rounded-md border px-3 py-2.5 text-xs ${
                    emailInfo.configured
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : 'border-amber-200 bg-amber-50 text-amber-900'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    {emailInfo.configured ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
                    ) : (
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
                    )}
                    <span>{emailInfo.message}</span>
                  </div>
                </div>
              )}

              {error && (
                <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-md bg-fiscal-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-fiscal-800 disabled:opacity-60"
              >
                <Mail className="h-3.5 w-3.5" />
                {loading ? 'Enviando solicitud...' : 'Enviar enlace de recuperación'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
