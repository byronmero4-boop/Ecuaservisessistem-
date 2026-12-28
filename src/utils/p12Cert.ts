import forge from 'node-forge';
import { P12CertificateInfo } from '../types/sri';

export interface CertStatusInfo {
  state: 'missing' | 'valid' | 'expiring' | 'expired';
  daysRemaining: number;
  label: string;
}

function getAttrValue(
  attrs: forge.pki.CertificateField[],
  shortNames: string[]
): string {
  for (const name of shortNames) {
    const found = attrs.find(
      (a) => a.shortName === name || a.name === name
    );
    if (found && typeof found.value === 'string' && found.value.trim()) {
      return found.value.trim();
    }
  }
  return '';
}

function extractEcuadorRuc(attrs: forge.pki.CertificateField[]): string | undefined {
  const joined = attrs
    .map((a) => (typeof a.value === 'string' ? a.value : ''))
    .join(' ');
  const rucMatch = joined.match(/\b(\d{13})\b/);
  if (rucMatch) return rucMatch[1];
  const cedMatch = joined.match(/\b(\d{10})\b/);
  if (cedMatch) return `${cedMatch[1]}001`;
  return undefined;
}

/**
 * Inspects a .p12 / .pfx binary file strictly in browser memory.
 * Returns only non-sensitive public certificate metadata — never stores
 * the private key bytes or the certificate password.
 */
export async function inspectP12File(
  file: File,
  password: string
): Promise<{ ok: true; info: P12CertificateInfo } | { ok: false; error: string }> {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (ext !== 'p12' && ext !== 'pfx') {
    return { ok: false, error: 'El archivo debe tener extensión .p12 o .pfx.' };
  }
  if (!password) {
    return { ok: false, error: 'Ingresa la contraseña de la firma electrónica.' };
  }
  if (file.size > 5 * 1024 * 1024) {
    return { ok: false, error: 'El archivo .p12 supera el tamaño máximo permitido (5 MB).' };
  }

  try {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }

    const asn1 = forge.asn1.fromDer(binary);
    const p12 = forge.pkcs12.pkcs12FromAsn1(asn1, false, password);

    const certBags = p12.getBags({ bagType: forge.pki.oids.certBag });
    const bags = certBags[forge.pki.oids.certBag] || [];

    if (bags.length === 0) {
      return { ok: false, error: 'No se encontró un certificado válido dentro del archivo .p12.' };
    }

    // Prefer the end-entity certificate (usually first or with the latest validity / non-CA)
    const certs = bags
      .map((b) => b.cert)
      .filter((c): c is forge.pki.Certificate => Boolean(c));

    if (certs.length === 0) {
      return { ok: false, error: 'No se pudo leer el certificado público del archivo .p12.' };
    }

    // Pick signing leaf cert if multiple exist (non-CA / has RUC or longest match)
    const leaf =
      certs.find((c) => {
        const bc = c.getExtension('basicConstraints') as { cA?: boolean } | undefined;
        return !bc?.cA;
      }) || certs[0];

    const subjectName =
      getAttrValue(leaf.subject.attributes, ['CN', 'O', 'OU']) || 'TITULAR DEL CERTIFICADO';
    const issuerName =
      getAttrValue(leaf.issuer.attributes, ['O', 'CN']) || 'ENTIDAD CERTIFICADORA';
    const rucDetected = extractEcuadorRuc(leaf.subject.attributes);

    const info: P12CertificateInfo = {
      fileName: file.name,
      subjectName: subjectName.toUpperCase(),
      issuerName: issuerName.toUpperCase(),
      serialNumber: (leaf.serialNumber || '').toUpperCase(),
      rucDetected,
      validFrom: leaf.validity.notBefore.toISOString(),
      validTo: leaf.validity.notAfter.toISOString(),
      uploadedAt: new Date().toISOString(),
    };

    return { ok: true, info };
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (msg.includes('mac') || msg.includes('password') || msg.includes('decrypt')) {
      return { ok: false, error: 'Contraseña incorrecta para el archivo .p12 seleccionado.' };
    }
    return {
      ok: false,
      error: 'No se pudo validar el archivo .p12. Verifica que no esté dañado y que la clave sea correcta.',
    };
  }
}

export function getCertificateStatus(cert?: P12CertificateInfo): CertStatusInfo {
  if (!cert) {
    return { state: 'missing', daysRemaining: 0, label: 'Sin firma .p12' };
  }
  const expiresMs = new Date(cert.validTo).getTime();
  if (!Number.isFinite(expiresMs)) {
    return { state: 'missing', daysRemaining: 0, label: 'Fecha inválida' };
  }
  const diffDays = Math.ceil((expiresMs - Date.now()) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) {
    return {
      state: 'expired',
      daysRemaining: diffDays,
      label: `Firma vencida hace ${Math.abs(diffDays)} día(s)`,
    };
  }
  if (diffDays <= 30) {
    return {
      state: 'expiring',
      daysRemaining: diffDays,
      label: `Vence en ${diffDays} día(s)`,
    };
  }
  return {
    state: 'valid',
    daysRemaining: diffDays,
    label: `Vigente (${diffDays} días)`,
  };
}

// --- Client-side PBKDF2-SHA256 Password Hashing (Web Crypto API) ---

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const clean = hex.length % 2 === 0 ? hex : `0${hex}`;
  const out = new Uint8Array(new ArrayBuffer(clean.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export async function hashPassword(
  password: string,
  existingSaltHex?: string
): Promise<{ hashHex: string; saltHex: string }> {
  const enc = new TextEncoder();
  const saltBytes: Uint8Array<ArrayBuffer> = existingSaltHex
    ? hexToBytes(existingSaltHex)
    : crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)));

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );

  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations: 100_000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );

  return {
    hashHex: bytesToHex(new Uint8Array(derived)),
    saltHex: bytesToHex(saltBytes),
  };
}

export async function verifyPassword(
  password: string,
  saltHex: string,
  expectedHashHex: string
): Promise<boolean> {
  if (!saltHex || !expectedHashHex) return false;
  const { hashHex } = await hashPassword(password, saltHex);
  if (hashHex.length !== expectedHashHex.length) return false;
  let diff = 0;
  for (let i = 0; i < hashHex.length; i++) {
    diff |= hashHex.charCodeAt(i) ^ expectedHashHex.charCodeAt(i);
  }
  return diff === 0;
}
