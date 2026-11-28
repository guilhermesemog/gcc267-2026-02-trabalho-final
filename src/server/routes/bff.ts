import { Express } from 'express';
import { AuthenticatedRequest, requireAuth, requireRole } from '../http/autenticacao';
import {
  obterMeusPedidosBff,
  obterPainelTurnoBff,
} from '../readmodel/bff';
import { reconstruirReadModel } from '../readmodel/readModel';

/** ADR-004: BFF permanece no perfil núcleo, sem mudança nos contratos já publicados. */
export function registrarRotasBff(app: Express): void {
  app.get('/api/bff/meus-pedidos', requireAuth, requireRole('aluno'), async (req: AuthenticatedRequest, res) => {
    // BFF degradado: aviso em vez de 500 quando uma dependência falha.
    res.json(await obterMeusPedidosBff(req.authUser!.id));
  });

  app.get('/api/bff/painel-turno/:turnoId', requireAuth, requireRole('cozinha', 'gestao'), async (req, res) => {
    res.json(await obterPainelTurnoBff(String(req.params.turnoId)));
  });

  app.post('/api/bff/reconstruir', requireAuth, requireRole('gestao'), async (_req, res) => {
    const processados = await reconstruirReadModel();
    res.json({ ok: true, eventosProcessados: processados });
  });
}
