import type { NextFunction, Request, Response } from 'express';
import type { RucMembershipRole } from '../db/schema.ts';
import { VerifiedSession, verifySessionToken } from '../db/repository.ts';
import { checkAccountSuspensionById } from '../db/platformAdminRepository.ts';

export interface AuthenticatedRequest extends Request {
  authSession?: VerifiedSession;
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'No autorizado. Inicia sesión con tu RUC.' });
    return;
  }

  const token = header.slice('Bearer '.length).trim();
  if (!token || token.length < 32) {
    res.status(401).json({ error: 'Sesión inválida.' });
    return;
  }

  try {
    const session = await verifySessionToken(token);
    if (!session) {
      res.status(401).json({ error: 'Sesión expirada o revocada. Vuelve a iniciar sesión.' });
      return;
    }
    // Enforce payment suspension server-side on all workspace mutations
    if (
      !session.isDemo &&
      !session.isPortfolioOnly &&
      req.method !== 'GET' &&
      req.method !== 'HEAD' &&
      (req.originalUrl || req.path || '').startsWith('/api/workspaces/')
    ) {
      const susp = await checkAccountSuspensionById(session.rucAccountId);
      if (susp.suspended) {
        const msg = susp.pruebaExpirada
          ? susp.motivo || 'Tu periodo de prueba de 7 días ha finalizado. Sube tu comprobante de pago para habilitar el sistema.'
          : `Cuenta suspendida por falta de pago (${susp.motivo || 'Pago pendiente'}). Sube tu comprobante de pago para reactivarla.`;
        res.status(402).json({ error: msg });
        return;
      }
    }
    req.authSession = session;
    next();
  } catch {
    res.status(500).json({ error: 'No se pudo validar tu sesión.' });
  }
}

export function requireRole(...allowedRoles: RucMembershipRole[]) {
  const allowed = new Set<RucMembershipRole>(allowedRoles);
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const session = req.authSession;
    if (!session) {
      res.status(401).json({ error: 'No autorizado.' });
      return;
    }
    if (!allowed.has(session.role)) {
      res.status(403).json({
        error: `Tu rol (${session.role}) no tiene permiso para ejecutar esta acción.`,
      });
      return;
    }
    next();
  };
}
