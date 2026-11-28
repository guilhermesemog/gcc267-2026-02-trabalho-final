import { Express } from 'express';
import { pagamentoContext } from '../contexts/pagamento';
import { checkDatabasesHealth, comporRespostaPronto, comporRespostaVivo } from '../db/pools';
import { circuitoPagamento } from '../saga/fazerPedidoSaga';

/** D7/ADR-014: health checks comuns a todos os perfis de serviço. */
export function registrarRotasSaude(app: Express): void {
  app.get('/health/live', (_req, res) => {
    res.status(200).json(comporRespostaVivo());
  });

  app.get('/health/ready', async (_req, res) => {
    const [dbHealth, pagamentoIndisponivel] = await Promise.all([
      checkDatabasesHealth(),
      pagamentoContext.isServicoIndisponivel().catch(() => true),
    ]);
    const resposta = comporRespostaPronto(
      dbHealth,
      circuitoPagamento.estado === 'open',
      pagamentoIndisponivel
    );
    res.status(resposta.ok ? 200 : 503).json(resposta);
  });

  // Healthcheck público legado — contrato mantido para compatibilidade.
  app.get('/api/health', async (_req, res) => {
    const dbHealth = await checkDatabasesHealth();
    res.status(dbHealth.ok ? 200 : 503).json({
      status: dbHealth.ok ? 'ok' : 'degraded',
      service: 'ru-digital',
      persistence: dbHealth.mode,
      databases: dbHealth.contexts,
    });
  });
}
