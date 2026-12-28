import { P12CertificateInfo, UserAccount } from '../types/sri';
import { DEFAULT_ISSUER } from '../data/seedData';
import { hashPassword, verifyPassword } from './p12Cert';
import { cleanNombreComercial } from './sri';

const USERS_KEY = 'factuec_users_v1';
export const DEMO_RUC = DEFAULT_ISSUER.ruc; // 1102919774001

function buildDemoUser(): UserAccount {
  return {
    ruc: DEFAULT_ISSUER.ruc,
    razonSocial: DEFAULT_ISSUER.razonSocial,
    nombreComercial: DEFAULT_ISSUER.nombreComercial,
    email: DEFAULT_ISSUER.email,
    passwordHash: '',
    passwordSalt: '',
    isDemo: true,
    createdAt: '2026-11-13T11:22:20-05:00',
  };
}

export function loadUsers(): UserAccount[] {
  try {
    const raw = localStorage.getItem(USERS_KEY);
    if (!raw) {
      const seeded = [buildDemoUser()];
      localStorage.setItem(USERS_KEY, JSON.stringify(seeded));
      return seeded;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      const seeded = [buildDemoUser()];
      localStorage.setItem(USERS_KEY, JSON.stringify(seeded));
      return seeded;
    }
    return parsed as UserAccount[];
  } catch {
    return [buildDemoUser()];
  }
}

function saveUsers(users: UserAccount[]): void {
  try {
    localStorage.setItem(USERS_KEY, JSON.stringify(users));
  } catch {
    // Ignore storage quota errors
  }
}

export async function registerUser(params: {
  ruc: string;
  razonSocial: string;
  nombreComercial: string;
  email: string;
  password: string;
  certificate?: P12CertificateInfo;
}): Promise<{ ok: true; user: UserAccount; users: UserAccount[] } | { ok: false; error: string }> {
  const cleanRuc = params.ruc.replace(/\D/g, '');
  if (!/^\d{13}$/.test(cleanRuc)) {
    return { ok: false, error: 'El RUC debe tener exactamente 13 dígitos numéricos.' };
  }
  const razon = params.razonSocial.trim().toUpperCase();
  if (razon.length < 3) {
    return { ok: false, error: 'Ingresa la razón social del contribuyente.' };
  }
  if (params.password.length < 6) {
    return { ok: false, error: 'La contraseña debe tener al menos 6 caracteres.' };
  }

  const users = loadUsers();
  if (users.some((u) => u.ruc === cleanRuc)) {
    return { ok: false, error: `Ya existe una cuenta registrada con el RUC ${cleanRuc}.` };
  }

  const { hashHex, saltHex } = await hashPassword(params.password);

  const newUser: UserAccount = {
    ruc: cleanRuc,
    razonSocial: razon,
    nombreComercial: cleanNombreComercial(params.nombreComercial) || razon,
    email: params.email.trim().toLowerCase(),
    passwordHash: hashHex,
    passwordSalt: saltHex,
    isDemo: false,
    certificate: params.certificate,
    createdAt: new Date().toISOString(),
  };

  const next = [newUser, ...users];
  saveUsers(next);
  return { ok: true, user: newUser, users: next };
}

export async function authenticateUser(
  ruc: string,
  password: string
): Promise<{ ok: true; user: UserAccount } | { ok: false; error: string }> {
  const cleanRuc = ruc.replace(/\D/g, '');
  const users = loadUsers();
  const user = users.find((u) => u.ruc === cleanRuc);
  if (!user) {
    return { ok: false, error: 'No existe un usuario registrado con ese RUC.' };
  }
  if (user.isDemo && !user.passwordHash) {
    return { ok: true, user };
  }
  const valid = await verifyPassword(password, user.passwordSalt, user.passwordHash);
  if (!valid) {
    return { ok: false, error: 'Contraseña incorrecta.' };
  }
  return { ok: true, user };
}

export function updateUserCertificate(
  ruc: string,
  certificate: P12CertificateInfo | undefined
): UserAccount[] {
  const users = loadUsers();
  const next = users.map((u) => (u.ruc === ruc ? { ...u, certificate } : u));
  saveUsers(next);
  return next;
}

export function updateUserProfile(
  ruc: string,
  updates: { razonSocial?: string; nombreComercial?: string; email?: string }
): UserAccount[] {
  const users = loadUsers();
  const next = users.map((u) =>
    u.ruc === ruc
      ? {
          ...u,
          ...(updates.razonSocial ? { razonSocial: updates.razonSocial.trim().toUpperCase() } : {}),
          ...(updates.nombreComercial !== undefined
            ? {
                nombreComercial:
                  cleanNombreComercial(updates.nombreComercial) ||
                  updates.razonSocial?.trim().toUpperCase() ||
                  u.razonSocial,
              }
            : {}),
          ...(updates.email !== undefined ? { email: updates.email.trim().toLowerCase() } : {}),
        }
      : u
  );
  saveUsers(next);
  return next;
}

export async function setUserPassword(
  ruc: string,
  newPassword: string
): Promise<{ ok: boolean; error?: string; users?: UserAccount[] }> {
  if (newPassword.length < 6) {
    return { ok: false, error: 'La contraseña debe tener al menos 6 caracteres.' };
  }
  const { hashHex, saltHex } = await hashPassword(newPassword);
  const users = loadUsers();
  const next = users.map((u) =>
    u.ruc === ruc
      ? { ...u, passwordHash: hashHex, passwordSalt: saltHex, isDemo: false }
      : u
  );
  saveUsers(next);
  return { ok: true, users: next };
}
