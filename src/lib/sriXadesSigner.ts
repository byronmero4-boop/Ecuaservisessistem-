import crypto from 'node:crypto';
import forge from 'node-forge';

export interface SignXmlResult {
  ok: true;
  signedXml: string;
  signerSubject: string;
  signerSerialDecimal: string;
  signingTime: string;
  validTo: string;
  expired: boolean;
}

export interface SignXmlError {
  ok: false;
  error: string;
}

interface ParsedKeyAndCert {
  privateKey: forge.pki.rsa.PrivateKey;
  cert: forge.pki.Certificate;
  certChain: forge.pki.Certificate[];
}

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

function escapeRfc2253Value(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/,/g, '\\,')
    .replace(/\+/g, '\\+')
    .replace(/"/g, '\\"')
    .replace(/</g, '\\<')
    .replace(/>/g, '\\>')
    .replace(/;/g, '\\;')
    .replace(/=/g, '\\=')
    .replace(/^ /g, '\\ ')
    .replace(/ $/g, '\\ ');
}

function formatIssuerNameRfc2253(attrs: forge.pki.CertificateField[]): string {
  // XAdES-BES / XMLDSig requires X509IssuerName in RFC 2253 reverse RDN order (leaf-to-root)
  const parts: string[] = [];
  for (const attr of [...attrs].reverse()) {
    const key = attr.shortName || attr.type || attr.name || '';
    const val = typeof attr.value === 'string' ? attr.value.trim() : '';
    if (!key || !val) continue;
    const mappedKey =
      key === 'emailAddress'
        ? 'E'
        : key === 'ST'
        ? 'S'
        : key;
    parts.push(`${mappedKey}=${escapeRfc2253Value(val)}`);
  }
  return parts.join(',');
}

function hexToDecimalSerial(hexRaw: string): string {
  const clean = String(hexRaw || '').replace(/[^0-9a-fA-F]/g, '');
  if (!clean) return '0';
  return BigInt(`0x${clean}`).toString(10);
}

function bigIntToBase64Unsigned(bi: forge.jsbn.BigInteger): string {
  let hex = bi.toString(16);
  if (hex.length % 2 !== 0) hex = `0${hex}`;
  // Strip any leading 00 padding bytes added for sign representation
  while (hex.length > 2 && hex.startsWith('00')) {
    hex = hex.slice(2);
  }
  return Buffer.from(hex, 'hex').toString('base64');
}

function wrapBase64(b64: string, width = 76): string {
  const clean = b64.replace(/\s+/g, '');
  const lines: string[] = [];
  for (let i = 0; i < clean.length; i += width) {
    lines.push(clean.slice(i, i + width));
  }
  return lines.join('\n');
}

function nowEcuadorIsoWithOffset(): string {
  // Ecuador continental time is strictly UTC-05:00 (no DST)
  const shifted = new Date(Date.now() - 5 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(
    shifted.getUTCDate()
  )}T${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${pad(
    shifted.getUTCSeconds()
  )}-05:00`;
}

function sha1Base64(utf8Text: string): string {
  return crypto.createHash('sha1').update(utf8Text, 'utf8').digest('base64');
}

function sha1Base64Bytes(buf: Buffer): string {
  return crypto.createHash('sha1').update(buf).digest('base64');
}

function decodeXmlEntities(str: string): string {
  return str.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_m, ent: string) => {
    if (ent === 'amp') return '&';
    if (ent === 'lt') return '<';
    if (ent === 'gt') return '>';
    if (ent === 'quot') return '"';
    if (ent === 'apos') return "'";
    if (ent.startsWith('#x')) return String.fromCodePoint(parseInt(ent.slice(2), 16));
    if (ent.startsWith('#')) return String.fromCodePoint(parseInt(ent.slice(1), 10));
    return _m;
  });
}

function escapeC14nText(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\r/g, '&#xD;');
}

function escapeC14nAttr(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/"/g, '&quot;')
    .replace(/\t/g, '&#x9;')
    .replace(/\n/g, '&#xA;')
    .replace(/\r/g, '&#xD;');
}

/**
 * Canonicalizes a single XML element (W3C C14N 1.0, without comments) so SHA-1 digests
 * match SRI's Java Apache Santuario validator byte-for-byte.
 */
export function canonicalizeXmlC14n(xmlRaw: string): string {
  // Strip XML declaration, BOM, and normalize CRLF / CR to LF
  let src = xmlRaw
    .replace(/^\uFEFF/, '')
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();

  // Simple deterministic tag/text tokenizer sufficient for SRI electronic documents
  const out: string[] = [];
  const nsStack: Array<Map<string, string>> = [new Map()];
  let pos = 0;

  while (pos < src.length) {
    const lt = src.indexOf('<', pos);
    if (lt === -1) {
      const text = src.slice(pos);
      if (text) out.push(escapeC14nText(decodeXmlEntities(text)));
      break;
    }
    if (lt > pos) {
      const text = src.slice(pos, lt);
      out.push(escapeC14nText(decodeXmlEntities(text)));
    }

    if (src.startsWith('<![CDATA[', lt)) {
      const end = src.indexOf(']]>', lt + 9);
      if (end === -1) break;
      const cdata = src.slice(lt + 9, end);
      out.push(escapeC14nText(cdata));
      pos = end + 3;
      continue;
    }

    if (src.startsWith('</', lt)) {
      const gt = src.indexOf('>', lt + 2);
      if (gt === -1) break;
      const tagName = src.slice(lt + 2, gt).trim();
      out.push(`</${tagName}>`);
      nsStack.pop();
      pos = gt + 1;
      continue;
    }

    // Parse opening or self-closing tag respecting quoted attribute values
    let i = lt + 1;
    let inQuote: string | null = null;
    while (i < src.length) {
      const ch = src[i];
      if (inQuote) {
        if (ch === inQuote) inQuote = null;
      } else if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === '>') {
        break;
      }
      i++;
    }
    const rawTag = src.slice(lt + 1, i);
    const selfClosing = rawTag.endsWith('/');
    const body = selfClosing ? rawTag.slice(0, -1).trim() : rawTag.trim();

    const nameMatch = body.match(/^([^\s/]+)/);
    const tagName = nameMatch ? nameMatch[1] : '';
    const attrStr = body.slice(tagName.length);

    const parentNs = nsStack[nsStack.length - 1];
    const currentNs = new Map(parentNs);
    const nsToEmit: Array<[string, string]> = [];
    const attrs: Array<[string, string]> = [];

    const attrRegex = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let m: RegExpExecArray | null;
    while ((m = attrRegex.exec(attrStr)) !== null) {
      const key = m[1];
      const val = decodeXmlEntities(m[2] ?? m[3] ?? '');
      if (key === 'xmlns' || key.startsWith('xmlns:')) {
        if (currentNs.get(key) !== val) {
          currentNs.set(key, val);
          nsToEmit.push([key, val]);
        }
      } else {
        attrs.push([key, val]);
      }
    }

    // C14N 1.0 sorting: default xmlns first, then xmlns:* sorted by prefix, then attrs sorted by name
    nsToEmit.sort((a, b) => {
      if (a[0] === 'xmlns') return -1;
      if (b[0] === 'xmlns') return 1;
      return a[0].localeCompare(b[0]);
    });
    attrs.sort((a, b) => a[0].localeCompare(b[0]));

    const renderedAttrs = [
      ...nsToEmit.map(([k, v]) => ` ${k}="${escapeC14nAttr(v)}"`),
      ...attrs.map(([k, v]) => ` ${k}="${escapeC14nAttr(v)}"`),
    ].join('');

    if (selfClosing) {
      out.push(`<${tagName}${renderedAttrs}></${tagName}>`);
    } else {
      nsStack.push(currentNs);
      out.push(`<${tagName}${renderedAttrs}>`);
    }
    pos = i + 1;
  }

  return out.join('');
}

function extractMatchingKeyAndCert(
  p12Base64: string,
  password: string
): { ok: true; data: ParsedKeyAndCert } | SignXmlError {
  let buf: Buffer;
  try {
    buf = Buffer.from(p12Base64, 'base64');
  } catch {
    return { ok: false, error: 'No se pudo decodificar el archivo .p12.' };
  }
  if (buf.length === 0 || buf.length > 5 * 1024 * 1024) {
    return { ok: false, error: 'El archivo .p12 no es válido o supera 5 MB.' };
  }

  let p12: forge.pkcs12.Pkcs12Pfx;
  try {
    const asn1 = forge.asn1.fromDer(buf.toString('binary'));
    p12 = forge.pkcs12.pkcs12FromAsn1(asn1, false, password);
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (msg.includes('mac') || msg.includes('password') || msg.includes('decrypt')) {
      return { ok: false, error: 'Contraseña incorrecta para el archivo .p12.' };
    }
    return { ok: false, error: 'No se pudo abrir el archivo .p12 en el servidor.' };
  }

  const certBags = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || [];
  const allCerts = certBags
    .map((b) => b.cert)
    .filter((c): c is forge.pki.Certificate => Boolean(c));

  if (allCerts.length === 0) {
    return { ok: false, error: 'El archivo .p12 no contiene ningún certificado X.509.' };
  }

  const shroudedBags =
    p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[
      forge.pki.oids.pkcs8ShroudedKeyBag
    ] || [];
  const plainKeyBags = p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] || [];
  const allKeys = [...shroudedBags, ...plainKeyBags]
    .map((b) => b.key)
    .filter((k): k is forge.pki.rsa.PrivateKey => Boolean(k && 'n' in k && 'd' in k));

  if (allKeys.length === 0) {
    return { ok: false, error: 'El archivo .p12 no contiene una llave privada RSA válida.' };
  }

  // Match the private key modulus (n) with the corresponding leaf certificate (non-CA preferred)
  const nonCaCerts = allCerts.filter((c) => {
    const bc = c.getExtension('basicConstraints') as { cA?: boolean } | undefined;
    return !bc?.cA;
  });
  const candidates = nonCaCerts.length > 0 ? [...nonCaCerts, ...allCerts] : allCerts;

  for (const cert of candidates) {
    const pub = cert.publicKey as forge.pki.rsa.PublicKey;
    if (!pub || !('n' in pub)) continue;
    const certModHex = pub.n.toString(16);
    const matchingKey = allKeys.find((k) => k.n.toString(16) === certModHex);
    if (matchingKey) {
      return {
        ok: true,
        data: {
          privateKey: matchingKey,
          cert,
          certChain: allCerts,
        },
      };
    }
  }

  return {
    ok: false,
    error: 'No se encontró una llave privada que coincida con el certificado de firma en el .p12.',
  };
}

/**
 * Signs an Ecuadorian SRI electronic document XML (factura, notaCredito, comprobanteRetencion,
 * guiaRemision) with XAdES-BES v1.3.2 (RSA-SHA1, enveloped signature) strictly in server memory.
 */
export function signSriXmlXadesBes(params: {
  xml: string;
  p12Base64: string;
  p12Password: string;
  allowExpired?: boolean;
}): SignXmlResult | SignXmlError {
  const extracted = extractMatchingKeyAndCert(params.p12Base64, params.p12Password);
  if (!extracted.ok) return extracted;

  const { privateKey, cert } = extracted.data;
  const validToIso = cert.validity.notAfter.toISOString();
  const expired = cert.validity.notAfter.getTime() < Date.now();
  if (expired && !params.allowExpired) {
    return {
      ok: false,
      error: `Tu firma electrónica (.p12) venció el ${validToIso.slice(0, 10)}. Renueva y actualiza el certificado en Configuración.`,
    };
  }

  // Normalize XML and ensure root element carries id="comprobante"
  const cleanXml = params.xml
    .replace(/^\uFEFF/, '')
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();

  if (!/id\s*=\s*["']comprobante["']/i.test(cleanXml)) {
    return {
      ok: false,
      error: 'El XML no contiene el atributo obligatorio id="comprobante" en la raíz.',
    };
  }

  const canonicalComprobante = canonicalizeXmlC14n(cleanXml);
  const digestComprobante = sha1Base64(canonicalComprobante);

  // Random unique XML IDs per signature (SRI XAdES-BES convention)
  const rnd = () => crypto.randomInt(100000, 999999);
  const signatureId = `Signature${rnd()}`;
  const signedPropertiesId = `${signatureId}-SignedProperties${rnd()}`;
  const signedPropertiesRefId = `SignedPropertiesID${rnd()}`;
  const signedInfoId = `Signature-SignedInfo${rnd()}`;
  const signatureValueId = `SignatureValue${rnd()}`;
  const keyInfoId = `Certificate${rnd()}`;
  const referenceComprobanteId = `Reference-ID-${rnd()}`;
  const objectId = `${signatureId}-Object${rnd()}`;

  const certDerBytes = Buffer.from(
    forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes(),
    'binary'
  );
  const certBase64Wrapped = wrapBase64(certDerBytes.toString('base64'));
  const certDigestSha1 = sha1Base64Bytes(certDerBytes);

  const issuerName = formatIssuerNameRfc2253(cert.issuer.attributes);
  const serialDecimal = hexToDecimalSerial(cert.serialNumber);
  const signingTime = nowEcuadorIsoWithOffset();

  const pubKey = cert.publicKey as forge.pki.rsa.PublicKey;
  const modulusB64 = wrapBase64(bigIntToBase64Unsigned(pubKey.n));
  const exponentB64 = bigIntToBase64Unsigned(pubKey.e);

  const nsDecl =
    'xmlns:ds="http://www.w3.org/2000/09/xmldsig#" xmlns:etsi="http://uri.etsi.org/01903/v1.3.2#"';

  // 1) SignedProperties (canonical form with inherited ns declarations for SHA-1 digest)
  const signedPropertiesInner =
    `<etsi:SignedSignatureProperties>` +
    `<etsi:SigningTime>${signingTime}</etsi:SigningTime>` +
    `<etsi:SigningCertificate>` +
    `<etsi:Cert>` +
    `<etsi:CertDigest>` +
    `<ds:DigestMethod Algorithm="http://www.w3.org/2000/09/xmldsig#sha1"></ds:DigestMethod>` +
    `<ds:DigestValue>${certDigestSha1}</ds:DigestValue>` +
    `</etsi:CertDigest>` +
    `<etsi:IssuerSerial>` +
    `<ds:X509IssuerName>${escapeC14nText(issuerName)}</ds:X509IssuerName>` +
    `<ds:X509SerialNumber>${serialDecimal}</ds:X509SerialNumber>` +
    `</etsi:IssuerSerial>` +
    `</etsi:Cert>` +
    `</etsi:SigningCertificate>` +
    `</etsi:SignedSignatureProperties>` +
    `<etsi:SignedDataObjectProperties>` +
    `<etsi:DataObjectFormat ObjectReference="#${referenceComprobanteId}">` +
    `<etsi:Description>contenido comprobante</etsi:Description>` +
    `<etsi:MimeType>text/xml</etsi:MimeType>` +
    `</etsi:DataObjectFormat>` +
    `</etsi:SignedDataObjectProperties>`;

  const signedPropertiesCanonical =
    `<etsi:SignedProperties ${nsDecl} Id="${signedPropertiesId}">${signedPropertiesInner}</etsi:SignedProperties>`;
  const digestSignedProperties = sha1Base64(canonicalizeXmlC14n(signedPropertiesCanonical));

  // 2) KeyInfo (canonical form with inherited ns declarations for SHA-1 digest)
  const keyInfoInner =
    `<ds:X509Data>` +
    `<ds:X509Certificate>\n${certBase64Wrapped}\n</ds:X509Certificate>` +
    `</ds:X509Data>` +
    `<ds:KeyValue>` +
    `<ds:RSAKeyValue>` +
    `<ds:Modulus>\n${modulusB64}\n</ds:Modulus>` +
    `<ds:Exponent>${exponentB64}</ds:Exponent>` +
    `</ds:RSAKeyValue>` +
    `</ds:KeyValue>`;

  const keyInfoCanonical = `<ds:KeyInfo ${nsDecl} Id="${keyInfoId}">${keyInfoInner}</ds:KeyInfo>`;
  const digestKeyInfo = sha1Base64(canonicalizeXmlC14n(keyInfoCanonical));

  // 3) SignedInfo (exact C14N 1.0 form with inherited ns declarations)
  const signedInfoInner =
    `<ds:CanonicalizationMethod Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"></ds:CanonicalizationMethod>` +
    `<ds:SignatureMethod Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha1"></ds:SignatureMethod>` +
    `<ds:Reference Id="${signedPropertiesRefId}" Type="http://uri.etsi.org/01903#SignedProperties" URI="#${signedPropertiesId}">` +
    `<ds:DigestMethod Algorithm="http://www.w3.org/2000/09/xmldsig#sha1"></ds:DigestMethod>` +
    `<ds:DigestValue>${digestSignedProperties}</ds:DigestValue>` +
    `</ds:Reference>` +
    `<ds:Reference URI="#${keyInfoId}">` +
    `<ds:DigestMethod Algorithm="http://www.w3.org/2000/09/xmldsig#sha1"></ds:DigestMethod>` +
    `<ds:DigestValue>${digestKeyInfo}</ds:DigestValue>` +
    `</ds:Reference>` +
    `<ds:Reference Id="${referenceComprobanteId}" URI="#comprobante">` +
    `<ds:Transforms>` +
    `<ds:Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"></ds:Transform>` +
    `</ds:Transforms>` +
    `<ds:DigestMethod Algorithm="http://www.w3.org/2000/09/xmldsig#sha1"></ds:DigestMethod>` +
    `<ds:DigestValue>${digestComprobante}</ds:DigestValue>` +
    `</ds:Reference>`;

  const signedInfoCanonical = `<ds:SignedInfo ${nsDecl} Id="${signedInfoId}">${signedInfoInner}</ds:SignedInfo>`;
  const signedInfoForSigning = canonicalizeXmlC14n(signedInfoCanonical);

  // Sign canonical <ds:SignedInfo> using RSA-SHA1
  const privateKeyPem = forge.pki.privateKeyToPem(privateKey);
  const signer = crypto.createSign('RSA-SHA1');
  signer.update(signedInfoForSigning, 'utf8');
  const signatureValueB64 = wrapBase64(signer.sign(privateKeyPem, 'base64'));

  // Build final enveloped <ds:Signature> block
  const signatureXml =
    `<ds:Signature ${nsDecl} Id="${signatureId}">` +
    `<ds:SignedInfo Id="${signedInfoId}">${signedInfoInner}</ds:SignedInfo>` +
    `<ds:SignatureValue Id="${signatureValueId}">\n${signatureValueB64}\n</ds:SignatureValue>` +
    `<ds:KeyInfo Id="${keyInfoId}">${keyInfoInner}</ds:KeyInfo>` +
    `<ds:Object Id="${objectId}">` +
    `<etsi:QualifyingProperties Target="#${signatureId}">` +
    `<etsi:SignedProperties Id="${signedPropertiesId}">${signedPropertiesInner}</etsi:SignedProperties>` +
    `</etsi:QualifyingProperties>` +
    `</ds:Object>` +
    `</ds:Signature>`;

  // Insert <ds:Signature> right before the closing root tag
  const lastCloseTagIdx = cleanXml.lastIndexOf('</');
  if (lastCloseTagIdx === -1) {
    return { ok: false, error: 'Estructura XML inválida (sin etiqueta de cierre raíz).' };
  }
  const signedXml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `${cleanXml.slice(0, lastCloseTagIdx)}${signatureXml}${cleanXml.slice(lastCloseTagIdx)}`;

  const signerSubject =
    getAttrValue(cert.subject.attributes, ['CN', 'O', 'OU']) || 'TITULAR DEL CERTIFICADO';

  return {
    ok: true,
    signedXml,
    signerSubject: signerSubject.toUpperCase(),
    signerSerialDecimal: serialDecimal,
    signingTime,
    validTo: validToIso,
    expired,
  };
}
