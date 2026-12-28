import { pool } from '../db/index.ts';
import { getSchemaCapabilities } from '../db/schemaCompat.ts';
import {
  hashServerPassword,
  passwordFingerprint,
  signPasswordResetToken,
  verifyPasswordResetToken,
  verifyServerPassword,
} from './authCrypto.ts';
import { verifyP12BufferOnServer } from './p12Server.ts';

interface AuditMeta {
  ipAddress?: string | null;
  userAgent?: string | null;
}

function getSafeBaseUrl(): string | null {
  const raw = (process.env.APP_URL || '').trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.origin;
  } catch {
    return null;
  }
}

function escapeHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function isEmailResetConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim() && process.env.MAIL_FROM?.trim());
}

async function sendResetEmailViaResend(params: {
  toEmail: string;
  displayName: string;
  resetUrl: string;
}): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const fromAddr = process.env.MAIL_FROM?.trim();
  if (!apiKey || !fromAddr) return false;

  const safeName = escapeHtml(params.displayName || 'Usuario');
  const safeUrl = escapeHtml(params.resetUrl);

  const html = `
    <div style="font-family: Arial, sans-serif; color: #1e293b; max-width: 520px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 8px;">
      <div style="border-bottom: 3px solid #1e3a5f; padding-bottom: 12px; margin-bottom: 16px;">
        <strong style="font-size: 16px; color: #1e3a5f;">Ecuaservises Sistem</strong>
        <div style="font-size: 12px; color: #64748b;">Sistema Contable y Facturación Electrónica SRI</div>
      </div>
      <p style="font-size: 14px;">Hola <strong>${safeName}</strong>,</p>
      <p style="font-size: 13px; line-height: 1.5;">
        Recibimos una solicitud para restablecer tu contraseña. Haz clic en el siguiente botón para elegir una nueva clave (este enlace vence en <strong>15 minutos</strong> y solo se puede usar una vez):
      </p>
      <p style="margin: 22px 0;">
        <a href="${safeUrl}" style="display: inline-block; background-color: #1e3a5f; color: #ffffff; text-decoration: none; font-size: 13px; font-weight: bold; padding: 10px 18px; border-radius: 6px;">
          Restablecer contraseña
        </a>
      </p>
      <p style="font-size: 12px; color: #64748b; line-height: 1.4;">
        Si no solicitaste este cambio, puedes ignorar este correo de forma segura. Tu contraseña actual no será modificada.
      </p>
    </div>
  `;

  const text = [
    `Hola ${params.displayName || 'Usuario'},`,
    '',
    'Recibimos una solicitud para restablecer tu contraseña en Ecuaservises Sistem.',
    'Abre este enlace para crear una nueva contraseña (vence en 15 minutos y solo sirve una vez):',
    params.resetUrl,
    '',
    'Si no solicitaste este cambio, puedes ignorar este mensaje.',
  ].join('\n');

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromAddr,
        to: [params.toEmail],
        subject: 'Recuperar contraseña · Ecuaservises Sistem',
        html,
        text,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function revokeUserSessionsAndAudit(params: {
  userId: number;
  rucAccountId: number | null;
  method: 'EMAIL_TOKEN' | 'P12_CERTIFICATE';
  meta?: AuditMeta;
}): Promise<void> {
  try {
    await pool.query(
      `UPDATE sessions
       SET revoked_at = now(), revoke_reason = 'PASSWORD_RESET'
       WHERE user_id = $1 AND revoked_at IS NULL`,
      [params.userId]
    );
  } catch {
    // Do not block password reset if optional session revoke fails on legacy schema
  }

  try {
    await pool.query(
      `INSERT INTO audit_log (actor_user_id, ruc_account_id, tabla, registro_id, accion, despues_json, ip_address, user_agent)
       VALUES ($1, $2, 'users', $3, 'UPDATE', $4::jsonb, $5, $6)`,
      [
        params.userId,
        params.rucAccountId,
        String(params.userId),
        JSON.stringify({ event: 'PASSWORD_RESET', method: params.method }),
        params.meta?.ipAddress ? params.meta.ipAddress.slice(0, 64) : null,
        params.meta?.userAgent ? params.meta.userAgent.slice(0, 300) : null,
      ]
    );
  } catch {
    // Keep reset resilient if audit_log table isn't initialized yet
  }
}

/** Sends a short-lived single-use reset link if email delivery is configured. */
export async function requestPasswordResetByEmail(input: {
  email: string;
}): Promise<{ ok: true; emailConfigured: boolean; message: string } | { ok: false; status: number; error: string }> {
  const cleanEmail = String(input.email || '').trim().toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { ok: false, status: 400, error: 'Ingresa un correo electrónico válido.' };
  }

  if (!isEmailResetConfigured()) {
    return {
      ok: true,
      emailConfigured: false,
      message:
        'El envío automático de correos aún no está configurado en este servidor. Si eres propietario de un RUC, puedes restablecer tu contraseña al instante con tu firma electrónica .p12.',
    };
  }

  const neutralMsg =
    'Si el correo está registrado, enviaremos un enlace temporal (válido por 15 minutos) para restablecer tu contraseña.';

  const userRes = await pool.query<{
    id: number;
    email: string;
    display_name: string | null;
    password_hash: string;
  }>(
    `SELECT id, email, display_name, password_hash
     FROM users
     WHERE lower(email) = $1
     ORDER BY id ASC
     LIMIT 1`,
    [cleanEmail]
  );

  const user = userRes.rows[0];
  if (!user || !user.password_hash) {
    return { ok: true, emailConfigured: true, message: neutralMsg };
  }

  const baseUrl = getSafeBaseUrl();
  if (!baseUrl) {
    return {
      ok: true,
      emailConfigured: false,
      message:
        'Falta configurar la dirección base del servidor para generar enlaces de correo. Si eres propietario de un RUC, usa la opción de firma electrónica .p12.',
    };
  }

  const token = signPasswordResetToken({
    userId: user.id,
    pwdTag: passwordFingerprint(user.password_hash),
  });
  const resetUrl = `${baseUrl}/#reset=${encodeURIComponent(token)}`;

  await sendResetEmailViaResend({
    toEmail: user.email,
    displayName: user.display_name || user.email,
    resetUrl,
  });

  return { ok: true, emailConfigured: true, message: neutralMsg };
}

/** Completes a password reset using a signed single-use token from email. */
export async function resetPasswordWithToken(input: {
  token: string;
  newPassword: string;
  meta?: AuditMeta;
}): Promise<{ ok: true; message: string } | { ok: false; status: number; error: string }> {
  const newPassword = String(input.newPassword || '');
  if (newPassword.length < 6) {
    return { ok: false, status: 400, error: 'La nueva contraseña debe tener al menos 6 caracteres.' };
  }

  const verified = verifyPasswordResetToken(String(input.token || '').trim());
  if (!verified) {
    return {
      ok: false,
      status: 400,
      error: 'El enlace de recuperación no es válido o ya expiró. Solicita uno nuevo.',
    };
  }

  const uRes = await pool.query<{ id: number; password_hash: string }>(
    `SELECT id, password_hash FROM users WHERE id = $1 LIMIT 1`,
    [verified.userId]
  );
  const user = uRes.rows[0];
  if (!user || !user.password_hash) {
    return {
      ok: false,
      status: 400,
      error: 'El enlace de recuperación no es válido o ya fue utilizado.',
    };
  }
  if (passwordFingerprint(user.password_hash) !== verified.pwdTag) {
    return {
      ok: false,
      status: 400,
      error: 'Este enlace ya fue utilizado anteriormente. Solicita uno nuevo si lo necesitas.',
    };
  }

  const { hashHex, saltHex } = await hashServerPassword(newPassword);
  await pool.query(
    `UPDATE users SET password_hash = $1, password_salt = $2 WHERE id = $3`,
    [hashHex, saltHex, user.id]
  );

  await revokeUserSessionsAndAudit({
    userId: user.id,
    rucAccountId: null,
    method: 'EMAIL_TOKEN',
    meta: input.meta,
  });

  return {
    ok: true,
    message: 'Contraseña actualizada correctamente. Ya puedes iniciar sesión con tu nueva clave.',
  };
}

/**
 * Cryptographic self-service password reset for RUC owners using their .p12 electronic signature.
 * Proves ownership by verifying the uploaded certificate password and matching either the embedded
 * RUC or the stored certificate serial number in p12_vault.
 */
export async function resetPasswordWithP12(input: {
  ruc: string;
  p12Base64: string;
  p12Password: string;
  fileName: string;
  newPassword?: string;
  newEmail?: string;
  targetScope?: 'all' | 'single' | 'portfolio';
  meta?: AuditMeta;
}): Promise<
  | {
      ok: true;
      message: string;
      updatedSingle: boolean;
      updatedPortfolio: boolean;
      updatedEmail?: string;
    }
  | { ok: false; status: number; error: string }
> {
  const cleanRuc = String(input.ruc || '').replace(/\D/g, '');
  if (!/^\d{13}$/.test(cleanRuc)) {
    return { ok: false, status: 400, error: 'Ingresa un RUC válido de 13 dígitos.' };
  }
  if (!input.p12Base64 || !input.p12Password) {
    return {
      ok: false,
      status: 400,
      error: 'Selecciona tu archivo .p12 y escribe la contraseña del certificado.',
    };
  }
  const newPassword = String(input.newPassword || '');
  const cleanNewEmail = String(input.newEmail || '').trim().toLowerCase();
  const targetScope: 'all' | 'single' | 'portfolio' =
    input.targetScope === 'single' || input.targetScope === 'portfolio'
      ? input.targetScope
      : 'all';

  if (!newPassword && !cleanNewEmail) {
    return {
      ok: false,
      status: 400,
      error: 'Ingresa una nueva contraseña o el correo electrónico corregido.',
    };
  }
  if (newPassword && newPassword.length < 6) {
    return { ok: false, status: 400, error: 'La nueva contraseña debe tener al menos 6 caracteres.' };
  }
  if (cleanNewEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanNewEmail)) {
    return { ok: false, status: 400, error: 'Ingresa un correo electrónico válido.' };
  }

  const certCheck = verifyP12BufferOnServer({
    p12Base64: input.p12Base64,
    password: input.p12Password,
    fileName: input.fileName || 'firma.p12',
  });
  if (!certCheck.ok) {
    return { ok: false, status: 400, error: certCheck.error };
  }

  const accRes = await pool.query<{
    account_id: number;
    user_id: number;
    uid: string;
  }>(
    `SELECT ra.id AS account_id, ra.user_id, u.uid
     FROM ruc_accounts ra
     INNER JOIN users u ON u.id = ra.user_id
     WHERE ra.ruc = $1 AND ra.is_demo = false
     ORDER BY (u.uid = $2) DESC, ra.id ASC
     LIMIT 10`,
    [cleanRuc, `ruc:${cleanRuc}`]
  );

  // Also include multi-company accountant accounts registered with this exact RUC (even with 0 companies yet)
  const caps = await getSchemaCapabilities();
  let portfolioUsers: Array<{ id: number; uid: string }> = [];
  if (caps.hasUsersRucCol) {
    try {
      const uRes = await pool.query<{ id: number; uid: string }>(
        `SELECT id, uid FROM users WHERE ruc = $1 LIMIT 10`,
        [cleanRuc]
      );
      portfolioUsers = uRes.rows;
    } catch {
      portfolioUsers = [];
    }
  }

  if (accRes.rows.length === 0 && portfolioUsers.length === 0) {
    return {
      ok: false,
      status: 404,
      error: 'No se encontró una cuenta registrada con ese RUC.',
    };
  }

  const detectedRuc = String(certCheck.info.rucDetected || '').replace(/\D/g, '');
  const uploadedSerial = String(certCheck.info.serialNumber || '').trim();
  const rucMatches = Boolean(detectedRuc && detectedRuc === cleanRuc);

  let serialMatches = false;
  if (!rucMatches && accRes.rows.length > 0 && uploadedSerial) {
    try {
      const accountIds = accRes.rows.map((r) => r.account_id);
      const vRes = await pool.query<{ cert_serial: string | null }>(
        `SELECT cert_serial FROM p12_vault WHERE ruc_account_id = ANY($1::int[])`,
        [accountIds]
      );
      serialMatches = vRes.rows.some(
        (v) => v.cert_serial && v.cert_serial.trim() === uploadedSerial
      );
    } catch {
      serialMatches = false;
    }
  }

  if (!rucMatches && !serialMatches) {
    return {
      ok: false,
      status: 403,
      error:
        'La firma electrónica .p12 cargada no corresponde a este RUC. Verifica que sea el certificado correcto.',
    };
  }

  const allUserMap = new Map<number, { uid: string; rucAccountId: number | null; isSingle: boolean }>();
  for (const row of accRes.rows) {
    if (!allUserMap.has(row.user_id)) {
      allUserMap.set(row.user_id, {
        uid: row.uid,
        rucAccountId: row.account_id,
        isSingle: row.uid.startsWith('ruc:'),
      });
    }
  }
  for (const pu of portfolioUsers) {
    if (!allUserMap.has(pu.id)) {
      allUserMap.set(pu.id, {
        uid: pu.uid,
        rucAccountId: null,
        isSingle: pu.uid.startsWith('ruc:'),
      });
    }
  }

  // Strictly honor targetScope so recovering one account never accidentally alters the separate account
  const targetUserMap = new Map<number, { uid: string; rucAccountId: number | null }>();
  for (const [uidNum, info] of allUserMap.entries()) {
    if (targetScope === 'single' && !info.isSingle) continue;
    if (targetScope === 'portfolio' && info.isSingle) continue;
    targetUserMap.set(uidNum, { uid: info.uid, rucAccountId: info.rucAccountId });
  }

  if (targetUserMap.size === 0) {
    if (targetScope === 'portfolio') {
      return {
        ok: false,
        status: 404,
        error:
          'No se encontró una cuenta independiente de contador para ese RUC; solo existe una cuenta de empresa (RUC único). Elige "Solo empresa (RUC único)" si deseas actualizarla.',
      };
    }
    if (targetScope === 'single') {
      return {
        ok: false,
        status: 404,
        error:
          'No se encontró una cuenta independiente de empresa (RUC único) para ese RUC; solo existe una cuenta de contador. Elige "Solo contador (Multiempresa)" si deseas actualizarla.',
      };
    }
    return { ok: false, status: 404, error: 'No se encontró una cuenta registrada con ese RUC.' };
  }

  const targetIds = Array.from(targetUserMap.keys());

  if (cleanNewEmail) {
    const takenRes = await pool.query<{ id: number }>(
      `SELECT id FROM users WHERE lower(email) = $1 AND NOT (id = ANY($2::int[])) LIMIT 1`,
      [cleanNewEmail, targetIds]
    );
    if (takenRes.rows.length > 0) {
      return {
        ok: false,
        status: 409,
        error: 'Ese correo electrónico ya está registrado en otra cuenta. Elige otro correo.',
      };
    }
  }

  // Pick the preferred user row for users.email update (portfolio account first when both are targeted)
  let emailTargetUserId: number | null = null;
  if (cleanNewEmail) {
    for (const [uidNum, info] of targetUserMap.entries()) {
      if (!info.uid.startsWith('ruc:')) {
        emailTargetUserId = uidNum;
        break;
      }
    }
    if (emailTargetUserId === null) {
      emailTargetUserId = targetIds[0];
    }
  }

  const hashed = newPassword ? await hashServerPassword(newPassword) : null;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (hashed) {
      await client.query(
        `UPDATE users SET password_hash = $1, password_salt = $2 WHERE id = ANY($3::int[])`,
        [hashed.hashHex, hashed.saltHex, targetIds]
      );
    }
    if (cleanNewEmail && emailTargetUserId !== null) {
      await client.query(`UPDATE users SET email = $1 WHERE id = $2`, [
        cleanNewEmail,
        emailTargetUserId,
      ]);
      // Only sync ruc_accounts.email for accounts owned by the targeted user(s)
      const scopedAccountIds = accRes.rows
        .filter((r) => targetUserMap.has(r.user_id))
        .map((r) => r.account_id);
      if (scopedAccountIds.length > 0) {
        await client.query(
          `UPDATE ruc_accounts SET email = $1, updated_at = now() WHERE id = ANY($2::int[])`,
          [cleanNewEmail, scopedAccountIds]
        );
      }
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }

  let updatedSingle = false;
  let updatedPortfolio = false;
  for (const [uidNum, info] of targetUserMap.entries()) {
    if (info.uid.startsWith('ruc:')) updatedSingle = true;
    else updatedPortfolio = true;
    await revokeUserSessionsAndAudit({
      userId: uidNum,
      rucAccountId: info.rucAccountId,
      method: 'P12_CERTIFICATE',
      meta: input.meta,
    });
  }

  let message =
    'Contraseña restablecida con éxito mediante tu firma electrónica. Ya puedes iniciar sesión.';
  if (cleanNewEmail && newPassword) {
    message =
      'Correo y contraseña actualizados con éxito mediante tu firma electrónica. Ya puedes iniciar sesión.';
  } else if (cleanNewEmail && !newPassword) {
    message =
      'Correo electrónico actualizado con éxito mediante tu firma electrónica. Ya puedes iniciar sesión con tu nuevo correo.';
  } else if (updatedSingle && updatedPortfolio) {
    message =
      'Contraseña restablecida con éxito mediante tu firma electrónica. Ya puedes iniciar sesión con tu RUC o con tu correo de contador.';
  } else if (updatedPortfolio && !updatedSingle) {
    message =
      'Contraseña de contador restablecida con éxito mediante tu firma electrónica. Ya puedes ingresar con tu correo.';
  }

  return {
    ok: true,
    message,
    updatedSingle,
    updatedPortfolio,
    ...(cleanNewEmail ? { updatedEmail: cleanNewEmail } : {}),
  };
}

/** Authenticated email change requiring current password verification. */
export async function changeAuthenticatedUserEmail(input: {
  userId: number;
  currentPassword: string;
  newEmail: string;
  meta?: AuditMeta;
}): Promise<{ ok: true; email: string; message: string } | { ok: false; status: number; error: string }> {
  const cleanEmail = String(input.newEmail || '').trim().toLowerCase();
  const currentPassword = String(input.currentPassword || '');

  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { ok: false, status: 400, error: 'Ingresa un correo electrónico válido.' };
  }
  if (!currentPassword) {
    return { ok: false, status: 400, error: 'Ingresa tu contraseña actual para confirmar el cambio.' };
  }

  const userRes = await pool.query<{
    id: number;
    email: string;
    password_hash: string;
    password_salt: string;
  }>(
    `SELECT id, email, password_hash, password_salt FROM users WHERE id = $1 LIMIT 1`,
    [input.userId]
  );
  const user = userRes.rows[0];
  if (!user || !user.password_hash || !user.password_salt) {
    return { ok: false, status: 404, error: 'No se encontró la cuenta de usuario.' };
  }

  const valid = await verifyServerPassword(currentPassword, user.password_salt, user.password_hash);
  if (!valid) {
    return { ok: false, status: 401, error: 'La contraseña actual no es correcta.' };
  }

  if (user.email.trim().toLowerCase() === cleanEmail) {
    return { ok: true, email: cleanEmail, message: 'Ese ya es tu correo electrónico actual.' };
  }

  const takenRes = await pool.query<{ id: number }>(
    `SELECT id FROM users WHERE lower(email) = $1 AND id <> $2 LIMIT 1`,
    [cleanEmail, input.userId]
  );
  if (takenRes.rows.length > 0) {
    return {
      ok: false,
      status: 409,
      error: 'Ese correo electrónico ya está registrado en otra cuenta.',
    };
  }

  const oldEmail = user.email.trim().toLowerCase();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`UPDATE users SET email = $1 WHERE id = $2`, [cleanEmail, input.userId]);
    await client.query(
      `UPDATE ruc_accounts
       SET email = $1, updated_at = now()
       WHERE user_id = $2 AND lower(email) = $3`,
      [cleanEmail, input.userId, oldEmail]
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }

  try {
    await pool.query(
      `INSERT INTO audit_log (actor_user_id, ruc_account_id, tabla, registro_id, accion, despues_json, ip_address, user_agent)
       VALUES ($1, NULL, 'users', $2, 'UPDATE', $3::jsonb, $4, $5)`,
      [
        input.userId,
        String(input.userId),
        JSON.stringify({ event: 'EMAIL_CHANGE' }),
        input.meta?.ipAddress ? input.meta.ipAddress.slice(0, 64) : null,
        input.meta?.userAgent ? input.meta.userAgent.slice(0, 300) : null,
      ]
    );
  } catch {
    // Non-fatal if audit_log isn't initialized yet
  }

  return {
    ok: true,
    email: cleanEmail,
    message: 'Correo electrónico actualizado correctamente. Úsalo en tu próximo inicio de sesión.',
  };
}
