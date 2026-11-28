import { Express } from 'express';
import { StatusPreparo } from '../../types/ru';
import { preparoContext } from '../contexts/preparo';
import { AuthenticatedRequest, requireAuth, requireRole } from '../http/autenticacao';

/** Contexto Preparo: rotas inalteradas, montadas somente no perfil `preparo`. */
export function registrarRotasPreparo(app: Express): void {
  app.get('/api/preparo/turnos', requireAuth, async (req, res) => {
    const { data, refeicao } = req.query as { data?: string; refeicao?: string };
    res.json({ turnos: await preparoContext.listarTurnos(data, refeicao) });
  });

  app.post('/api/preparo/turnos', requireAuth, requireRole('gestao'), async (req, res) => {
    const { data, refeicao, inicio, fim, capacidade } = req.body as {
      data?: string;
      refeicao?: string;
      inicio?: string;
      fim?: string;
      capacidade?: number;
    };
    if (!data || !refeicao || !inicio || !fim || capacidade === undefined) {
      return res.status(400).json({
        error: 'Informe data, refeição, início, fim e capacidade do turno.',
        code: 'TURNO_INCOMPLETO',
      });
    }
    try {
      const turno = await preparoContext.criarTurno({
        data,
        refeicao,
        inicio,
        fim,
        capacidade: Number(capacidade),
      });
      return res.status(201).json({ turno });
    } catch (err) {
      const status = (err as { status?: number })?.status || 400;
      const code = (err as { code?: string })?.code || 'ERRO_TURNO';
      const msg = err instanceof Error ? err.message : 'Não foi possível criar o turno.';
      return res.status(status).json({ error: msg, code });
    }
  });

  app.get(
    '/api/preparo/meus-pedidos',
    requireAuth,
    requireRole('aluno'),
    async (req: AuthenticatedRequest, res) => {
      const fila = (await preparoContext.listarFila()).filter(
        (item) => item.usuarioId === req.authUser!.id
      );
      res.json({ fila });
    }
  );

  app.get('/api/preparo/fila', requireAuth, requireRole('cozinha'), async (_req, res) => {
    res.json({ fila: await preparoContext.listarFila() });
  });

  app.get('/api/preparo/fila/:id', requireAuth, requireRole('cozinha'), async (req, res) => {
    const item = await preparoContext.obterPedido(String(req.params.id));
    if (!item) {
      return res.status(404).json({ error: 'Pedido não encontrado na fila da cozinha.' });
    }
    return res.json({ item });
  });

  app.patch(
    '/api/preparo/fila/:id/status',
    requireAuth,
    requireRole('cozinha'),
    async (req, res) => {
      const { status } = req.body as { status?: StatusPreparo };
      const validos: StatusPreparo[] = ['recebido', 'em_preparo', 'pronto', 'retirado'];
      if (!status || !validos.includes(status)) {
        return res.status(400).json({
          error: 'Status de preparo inválido.',
          code: 'STATUS_INVALIDO',
        });
      }
      try {
        const atualizado = await preparoContext.atualizarStatus(String(req.params.id), status);
        return res.json({ item: atualizado });
      } catch (err) {
        const httpStatus = (err as { status?: number })?.status || 422;
        const code = (err as { code?: string })?.code || 'ERRO_PREPARO';
        const msg = err instanceof Error ? err.message : 'Não foi possível atualizar o preparo.';
        return res.status(httpStatus).json({ error: msg, code });
      }
    }
  );

  app.post('/api/preparo/balcao/retirada', requireAuth, requireRole('cozinha'), async (req, res) => {
    const { codigo } = req.body as { codigo?: string };
    if (!codigo || !codigo.trim()) {
      return res.status(400).json({ error: 'Informe o código de retirada.', code: 'CODIGO_AUSENTE' });
    }
    try {
      const item = await preparoContext.retirarPorCodigo(codigo.trim());
      return res.json({ item });
    } catch (err) {
      const status = (err as { status?: number })?.status || 422;
      const code = (err as { code?: string })?.code || 'ERRO_RETIRADA';
      const msg = err instanceof Error ? err.message : 'Não foi possível concluir a retirada.';
      return res.status(status).json({ error: msg, code });
    }
  });
}
