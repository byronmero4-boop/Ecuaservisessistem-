import crypto from 'crypto';

const SCRYPT_KEYLEN = 32;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };
const VAULT_ALGO = 'aes-256-gcm';

const globalForVault = globalThis as unknown as {
  contaEcFallbackVaultKey?: Buffer;
};

function getVaultMasterKey(): Buffer {
  const configured = process.env.P12_ENCRYPTION_KEY?.trim();
  if (configured && configured.length >= 16) {
    return crypto.createHash('sha256').update(configured, 'utf8').digest();
  }
  if (!globalForVault.contaEcFallbackVaultKey) {
    globalForVault.contaEcFallbackVaultKey = crypto.randomBytes(32);
  }
  return globalForVault.contaEcFallbackVaultKey;
}

export function getVaultKeyVersion(): string {
  const raw = (process.env.P12_KEY_VERSION || 'v1').trim();
  return raw ? raw.slice(0, 32) : 'v1';
}

export interface EncryptedBlob {
  ciphertext: string;
  iv: string;
  tag: string;
}

export function encryptVaultSecret(plaintext: string): EncryptedBlob {
  const key = getVaultMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(VAULT_ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
  };
}

export function decryptVaultSecret(blob: EncryptedBlob): string {
  const key = getVaultMasterKey();
  const iv = Buffer.from(blob.iv, 'base64');
  const tag = Buffer.from(blob.tag, 'base64');
  const ciphertext = Buffer.from(blob.ciphertext, 'base64');
  const decipher = crypto.createDecipheriv(VAULT_ALGO, key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

export async function hashServerPassword(
  password: string,
  existingSaltHex?: string
): Promise<{ hashHex: string; saltHex: string }> {
  const saltHex = existingSaltHex || crypto.randomBytes(16).toString('hex');
  const saltBuf = Buffer.from(saltHex, 'hex');
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, saltBuf, SCRYPT_KEYLEN, SCRYPT_PARAMS, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  return { hashHex: derived.toString('hex'), saltHex };
}

export async function verifyServerPassword(
  password: string,
  saltHex: string,
  expectedHashHex: string
): Promise<boolean> {
  if (!saltHex || !expectedHashHex) return false;
  try {
    const { hashHex } = await hashServerPassword(password, saltHex);
    const actual = Buffer.from(hashHex, 'hex');
    const expected = Buffer.from(expectedHashHex, 'hex');
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function generateSessionToken(): { token: string; tokenHash: string } {
  const token = crypto.randomBytes(32).toString('hex');
  return { token, tokenHash: hashSessionToken(token) };
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

const PORTFOLIO_TOKEN_PREFIX = 'port_';
const globalForPortfolio = globalThis as unknown as {
  contaEcPortfolioSecret?: Buffer;
};

function getPortfolioTokenSecret(): Buffer {
  const configured =
    process.env.PORTFOLIO_TOKEN_SECRET?.trim() || process.env.P12_ENCRYPTION_KEY?.trim();
  if (configured && configured.length >= 16) {
    return crypto.createHash('sha256').update(`portfolio:${configured}`, 'utf8').digest();
  }
  if (!globalForPortfolio.contaEcPortfolioSecret) {
    globalForPortfolio.contaEcPortfolioSecret = crypto.randomBytes(32);
  }
  return globalForPortfolio.contaEcPortfolioSecret;
}

export function passwordFingerprint(passwordHash: string): string {
  return crypto.createHash('sha256').update(passwordHash).digest('hex').slice(0, 12);
}

export function signPortfolioToken(payload: {
  userId: number;
  pwdTag: string;
  ttlMs?: number;
}): string {
  const ttlMs = payload.ttlMs ?? 1000 * 60 * 60 * 24 * 14;
  const body = {
    uid: payload.userId,
    pwd: payload.pwdTag,
    exp: Date.now() + ttlMs,
    jti: crypto.randomBytes(12).toString('hex'),
  };
  const encoded = Buffer.from(JSON.stringify(body), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getPortfolioTokenSecret())
    .update(encoded)
    .digest('base64url');
  return `${PORTFOLIO_TOKEN_PREFIX}${encoded}.${sig}`;
}

export function verifyPortfolioToken(
  rawToken: string
): { userId: number; pwdTag: string; tokenHash: string } | null {
  if (!rawToken.startsWith(PORTFOLIO_TOKEN_PREFIX)) return null;
  const rest = rawToken.slice(PORTFOLIO_TOKEN_PREFIX.length);
  const dotIdx = rest.indexOf('.');
  if (dotIdx <= 0) return null;
  const encoded = rest.slice(0, dotIdx);
  const sigB64 = rest.slice(dotIdx + 1);
  if (!encoded || !sigB64) return null;

  const expectedSig = crypto
    .createHmac('sha256', getPortfolioTokenSecret())
    .update(encoded)
    .digest();
  let actualSig: Buffer;
  try {
    actualSig = Buffer.from(sigB64, 'base64url');
  } catch {
    return null;
  }
  if (actualSig.length !== expectedSig.length) return null;
  if (!crypto.timingSafeEqual(actualSig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      uid?: unknown;
      pwd?: unknown;
      exp?: unknown;
    };
    if (
      typeof parsed.uid !== 'number' ||
      !Number.isInteger(parsed.uid) ||
      parsed.uid <= 0 ||
      typeof parsed.pwd !== 'string' ||
      !parsed.pwd ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= Date.now()
    ) {
      return null;
    }
    return {
      userId: parsed.uid,
      pwdTag: parsed.pwd,
      tokenHash: hashSessionToken(rawToken),
    };
  } catch {
    return null;
  }
}

const RESET_TOKEN_PREFIX = 'rst_';
const globalForReset = globalThis as unknown as {
  contaEcResetSecret?: Buffer;
};

function getPasswordResetSecret(): Buffer {
  const configured =
    process.env.PASSWORD_RESET_SECRET?.trim() ||
    process.env.PORTFOLIO_TOKEN_SECRET?.trim() ||
    process.env.P12_ENCRYPTION_KEY?.trim();
  if (configured && configured.length >= 16) {
    return crypto.createHash('sha256').update(`pwd-reset:${configured}`, 'utf8').digest();
  }
  if (!globalForReset.contaEcResetSecret) {
    globalForReset.contaEcResetSecret = crypto.randomBytes(32);
  }
  return globalForReset.contaEcResetSecret;
}

export function signPasswordResetToken(payload: {
  userId: number;
  pwdTag: string;
  ttlMs?: number;
}): string {
  const ttlMs = payload.ttlMs ?? 15 * 60 * 1000;
  const body = {
    uid: payload.userId,
    pwd: payload.pwdTag,
    exp: Date.now() + ttlMs,
    jti: crypto.randomBytes(12).toString('hex'),
  };
  const encoded = Buffer.from(JSON.stringify(body), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getPasswordResetSecret())
    .update(encoded)
    .digest('base64url');
  return `${RESET_TOKEN_PREFIX}${encoded}.${sig}`;
}

export function verifyPasswordResetToken(
  rawToken: string
): { userId: number; pwdTag: string } | null {
  if (!rawToken || !rawToken.startsWith(RESET_TOKEN_PREFIX)) return null;
  const rest = rawToken.slice(RESET_TOKEN_PREFIX.length);
  const dotIdx = rest.indexOf('.');
  if (dotIdx <= 0) return null;
  const encoded = rest.slice(0, dotIdx);
  const sigB64 = rest.slice(dotIdx + 1);
  if (!encoded || !sigB64) return null;

  const expectedSig = crypto
    .createHmac('sha256', getPasswordResetSecret())
    .update(encoded)
    .digest();
  let actualSig: Buffer;
  try {
    actualSig = Buffer.from(sigB64, 'base64url');
  } catch {
    return null;
  }
  if (actualSig.length !== expectedSig.length) return null;
  if (!crypto.timingSafeEqual(actualSig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      uid?: unknown;
      pwd?: unknown;
      exp?: unknown;
    };
    if (
      typeof parsed.uid !== 'number' ||
      !Number.isInteger(parsed.uid) ||
      parsed.uid <= 0 ||
      typeof parsed.pwd !== 'string' ||
      !parsed.pwd ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= Date.now()
    ) {
      return null;
    }
    return {
      userId: parsed.uid,
      pwdTag: parsed.pwd,
    };
  } catch {
    return null;
  }
}
