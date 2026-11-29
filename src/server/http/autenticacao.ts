import { NextFunction, Request, Response } from 'express';
import { RoleUsuario, UsuarioAutenticado } from '../../types/ru';
import { authContext } from '../auth/authContext';

export interface AuthenticatedRequest extends Request {
  authUser?: UsuarioAutenticado;
  authJti?: string;
}

export async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const verified = await authContext.verifyBearerToken(req.headers.authorization);
  if (!verified) {
    return res.status(401).json({ error: 'Sessão expirada ou não autenticada. Faça login.' });
  }
  req.authUser = verified.usuario;
  req.authJti = verified.jti;
  next();
}

export function requireRole(...roles: RoleUsuario[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.authUser) {
      return res.status(401).json({ error: 'Não autenticado.' });
    }
    if (!roles.includes(req.authUser.role)) {
      return res.status(403).json({
        error: 'Acesso negado: sua conta não possui permissão para esta funcionalidade.',
      });
    }
    next();
  };
}
