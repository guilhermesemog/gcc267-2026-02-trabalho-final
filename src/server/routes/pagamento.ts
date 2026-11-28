import { Express } from 'express';
import { pagamentoContext } from '../contexts/pagamento';
import { AuthenticatedRequest, requireAuth, requireRole } from '../http/autenticacao';

/** Contexto Pagamento: rotas inalteradas, montadas somente no perfil `pagamento`. */
export function registrarRotasPagamento(app: Express): void {
  app.get(
    '/api/pagamento/carteira',
    requireAuth,
    requireRole('aluno'),
    async (req: AuthenticatedRequest, res) => {
      const snapshot = await pagamentoContext.obterCarteira(req.authUser!.id);
      if (!snapshot) {
        return res.status(404).json({ error: 'Carteira não encontrada.' });
      }
      return res.json(snapshot);
    }
  );

  app.post(
    '/api/pagamento/carteira/recarga',
    requireAuth,
    requireRole('aluno'),
    async (req: AuthenticatedRequest, res) => {
      const { valor } = req.body as { valor?: number };
      try {
        const snapshot = await pagamentoContext.recarregarCarteira(
          req.authUser!.id,
          Number(valor)
        );
        return res.status(200).json(snapshot);
      } catch (err) {
        const status = (err as { status?: number })?.status || 422;
        const code = (err as { code?: string })?.code || 'ERRO_RECARGA';
        const msg = err instanceof Error ? err.message : 'Erro ao processar recarga.';
        return res.status(status).json({ error: msg, code });
      }
    }
  );

  app.get(
    '/api/pagamento/servico-status',
    requireAuth,
    requireRole('gestao'),
    async (_req, res) => {
      res.json({ pagamentoIndisponivel: await pagamentoContext.isServicoIndisponivel() });
    }
  );

  app.post(
    '/api/pagamento/simulacao-falha',
    requireAuth,
    requireRole('gestao'),
    async (req, res) => {
      const { indisponivel } = req.body as { indisponivel?: boolean };
      const ativo = await pagamentoContext.setSimulacaoIndisponibilidade(Boolean(indisponivel));
      return res.json({ pagamentoIndisponivel: ativo });
    }
  );

  // ADR-015: replay do saldo do ledger. Registrada aqui para valer nos entry points
  // de produção (`services/nucleo.ts` e `services/pagamento.ts`), não só no `server.ts`.
  app.post(
    '/api/pagamento/carteira/:usuarioId/reconstruir',
    requireAuth,
    requireRole('gestao'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const resultado = await pagamentoContext.reconstruirSaldoCarteira(
          String(req.params.usuarioId)
        );
        return res.status(200).json(resultado);
      } catch (err) {
        const status = (err as { status?: number })?.status ?? 500;
        const code = (err as { code?: string })?.code ?? 'ERRO_REPLAY_CARTEIRA';
        const mensagem = err instanceof Error ? err.message : 'Falha ao reconstruir o saldo.';
        return res.status(status).json({ error: mensagem, code });
      }
    }
  );
}
