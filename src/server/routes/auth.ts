import { Express } from 'express';
import { authContext } from '../auth/authContext';
import { AuthenticatedRequest, requireAuth } from '../http/autenticacao';

/** ADR-004/014: autenticação permanece no núcleo; os tokens são validados por todos os perfis. */
export function registrarRotasAuth(app: Express): void {
  app.get('/api/auth/contas', async (_req, res) => {
    res.json({ contas: await authContext.listarContasParaLogin() });
  });

  app.post('/api/auth/login', async (req, res) => {
    const { email, senha } = req.body as { email?: string; senha?: string };
    if (!email || !senha) {
      return res.status(400).json({ error: 'Informe e-mail e senha.' });
    }
    try {
      const session = await authContext.login(email, senha);
      return res.json(session);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Credenciais inválidas.';
      return res.status(401).json({ error: msg });
    }
  });

  app.post('/api/auth/claim-password', async (req, res) => {
    const { email, senha } = req.body as { email?: string; senha?: string };
    if (!email || !senha) {
      return res.status(400).json({ error: 'Informe o e-mail da conta e a nova senha.' });
    }
    try {
      const session = await authContext.claimInitialPassword(email, senha);
      return res.status(200).json(session);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Não foi possível definir a senha.';
      return res.status(409).json({ error: msg });
    }
  });

  app.post('/api/auth/register-aluno', async (req, res) => {
    const { nome, email, vinculo, senha } = req.body as {
      nome?: string;
      email?: string;
      vinculo?: string;
      senha?: string;
    };
    if (!nome || !email || !senha) {
      return res.status(400).json({ error: 'Nome, e-mail e senha são obrigatórios.' });
    }
    try {
      const session = await authContext.registerAluno({
        nome,
        email,
        vinculo: vinculo || 'Discente · UFLA',
        senha,
      });
      return res.status(201).json(session);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao criar conta de aluno.';
      return res.status(400).json({ error: msg });
    }
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ usuario: req.authUser });
  });

  app.post('/api/auth/logout', requireAuth, async (req: AuthenticatedRequest, res) => {
    if (req.authJti) {
      await authContext.logout(req.authJti);
    }
    res.json({ ok: true });
  });
}
