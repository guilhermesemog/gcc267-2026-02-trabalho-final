import { Express } from 'express';
import type { EntradaCobrancaHttp, EntradaEstornoHttp } from '../clients/pagamento';
import { pagamentoContext } from '../contexts/pagamento';
import { AuthenticatedRequest, requireAuth, requireRole } from '../http/autenticacao';

/** ADR-018: validação das chamadas de serviço para serviço (Núcleo → Pagamento). */
function entradaCobrancaValida(entrada: unknown): entrada is EntradaCobrancaHttp {
  const valor = entrada as Partial<EntradaCobrancaHttp> | null;
  return (
    !!valor &&
    typeof valor === 'object' &&
    [valor.usuarioId, valor.codigoPedido, valor.paymentAttemptId, valor.correlationId].every(
      (campo) => typeof campo === 'string' && campo.trim().length > 0
    ) &&
    typeof valor.valor === 'number' &&
    Number.isFinite(valor.valor) &&
    valor.valor > 0
  );
}

function entradaEstornoValida(entrada: unknown): entrada is EntradaEstornoHttp {
  return (
    entradaCobrancaValida(entrada) &&
    typeof (entrada as EntradaEstornoHttp).motivo === 'string' &&
    (entrada as EntradaEstornoHttp).motivo.trim().length > 0
  );
}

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

  // ADR-018: API interna do serviço Pagamento. As chaves de idempotência e o
  // correlation-id viajam no corpo/header; nenhum outro contexto é tocado aqui.
  app.post('/internal/pagamento/cobrar', async (req, res) => {
    if (!entradaCobrancaValida(req.body)) {
      return res.status(400).json({
        error: 'Dados de cobrança inválidos.',
        code: 'COBRANCA_INVALIDA',
      });
    }
    try {
      return res.json(await pagamentoContext.cobrarPedido(req.body));
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Falha ao cobrar o pedido.',
        code: 'ERRO_COBRANCA',
      });
    }
  });

  app.post('/internal/pagamento/estornar', async (req, res) => {
    if (!entradaEstornoValida(req.body)) {
      return res.status(400).json({
        error: 'Dados de estorno inválidos.',
        code: 'ESTORNO_INVALIDO',
      });
    }
    try {
      return res.json({ saldo: await pagamentoContext.estornarCobranca(req.body) });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Falha ao estornar a cobrança.',
        code: 'ERRO_ESTORNO',
      });
    }
  });

  app.get('/internal/pagamento/perfil/:usuarioId', async (req, res) => {
    const perfil = await pagamentoContext.obterPerfil(String(req.params.usuarioId));
    return perfil
      ? res.json(perfil)
      : res.status(404).json({ error: 'Perfil não encontrado.', code: 'PERFIL_NAO_ENCONTRADO' });
  });
}
