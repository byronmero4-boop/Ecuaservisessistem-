import forge from 'node-forge';
import type { P12CertificateInfo } from '../types/sri.ts';

function getAttrValue(
  attrs: forge.pki.CertificateField[],
  shortNames: string[]
): string {
  for (const name of shortNames) {
    const found = attrs.find((a) => a.shortName === name || a.name === name);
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
 * Validates a base64-encoded .p12/.pfx binary + password strictly in server memory.
 * Never returns the password or private key bytes.
 */
export function verifyP12BufferOnServer(params: {
  p12Base64: string;
  password: string;
  fileName: string;
}): { ok: true; info: P12CertificateInfo } | { ok: false; error: string } {
  const cleanName = String(params.fileName || 'firma.p12').slice(0, 200);
  if (!params.p12Base64 || typeof params.p12Base64 !== 'string') {
    return { ok: false, error: 'El archivo .p12 está vacío.' };
  }
  if (!params.password || typeof params.password !== 'string') {
    return { ok: false, error: 'Ingresa la contraseña de la firma electrónica.' };
  }

  let buf: Buffer;
  try {
    buf = Buffer.from(params.p12Base64, 'base64');
  } catch {
    return { ok: false, error: 'No se pudo decodificar el archivo .p12.' };
  }

  if (buf.length === 0 || buf.length > 5 * 1024 * 1024) {
    return { ok: false, error: 'El archivo .p12 debe pesar menos de 5 MB.' };
  }

  try {
    const binary = buf.toString('binary');
    const asn1 = forge.asn1.fromDer(binary);
    const p12 = forge.pkcs12.pkcs12FromAsn1(asn1, false, params.password);

    const certBags = p12.getBags({ bagType: forge.pki.oids.certBag });
    const bags = certBags[forge.pki.oids.certBag] || [];
    const certs = bags
      .map((b) => b.cert)
      .filter((c): c is forge.pki.Certificate => Boolean(c));

    if (certs.length === 0) {
      return { ok: false, error: 'No se encontró un certificado válido dentro del archivo .p12.' };
    }

    const leaf =
      certs.find((c) => {
        const bc = c.getExtension('basicConstraints') as { cA?: boolean } | undefined;
        return !bc?.cA;
      }) || certs[0];

    const subjectName =
      getAttrValue(leaf.subject.attributes, ['CN', 'O', 'OU']) || 'TITULAR DEL CERTIFICADO';
    const issuerName =
      getAttrValue(leaf.issuer.attributes, ['O', 'CN']) || 'ENTIDAD CERTIFICADORA';

    return {
      ok: true,
      info: {
        fileName: cleanName,
        subjectName: subjectName.toUpperCase(),
        issuerName: issuerName.toUpperCase(),
        serialNumber: (leaf.serialNumber || '').toUpperCase(),
        rucDetected: extractEcuadorRuc(leaf.subject.attributes),
        validFrom: leaf.validity.notBefore.toISOString(),
        validTo: leaf.validity.notAfter.toISOString(),
        uploadedAt: new Date().toISOString(),
        hasStoredCredential: true,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (msg.includes('mac') || msg.includes('password') || msg.includes('decrypt')) {
      return { ok: false, error: 'Contraseña incorrecta para el archivo .p12.' };
    }
    return { ok: false, error: 'No se pudo autenticar el archivo .p12 en el servidor.' };
  }
}
