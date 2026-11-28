import { Express } from 'express';
import { RefeicaoCardapio } from '../../types/ru';
import { preparoContext } from '../contexts/preparo';
import { executarComContextoPedido } from '../contexts/pedido';
import { AuthenticatedRequest, requireAuth, requireRole } from '../http/autenticacao';
import { REFEICOES_CARDAPIO, dataValida } from '../http/validacao';
import {
  executarFazerPedidoSaga,
  listarExecucoesSaga,
  retomarSagasPendentes,
} from '../saga/fazerPedidoSaga';

/** ADR-005/013: orquestração e retomada permanecem no núcleo. */
export function registrarRotasSaga(app: Express): void {
  app.get('/api/saga/execucoes', requireAuth, requireRole('gestao'), async (_req, res) => {
    res.json({ execucoes: await listarExecucoesSaga() });
  });

  // ADR-013: retomada sob demanda; somente gestão pode acionar.
  app.post('/api/saga/retomar', requireAuth, requireRole('gestao'), async (_req, res) => {
    try {
      const resumo = await retomarSagasPendentes();
      return res.json({ ok: true, ...resumo });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Não foi possível retomar as SAGAs.';
      return res.status(500).json({ error: msg, code: 'ERRO_RETOMADA' });
    }
  });

  app.post(
    '/api/saga/fazer-pedido',
    requireAuth,
    requireRole('aluno'),
    async (req: AuthenticatedRequest, res) => {
      const { itens, observacao, turnoId, data, refeicao } = req.body as {
        itens?: Array<{ refeicaoId: string; quantidade: number }>;
        observacao?: string;
        turnoId?: string;
        data?: string;
        refeicao?: string;
      };

      if (data !== undefined && !dataValida(data)) {
        return res.status(400).json({ error: 'Data inválida. Use YYYY-MM-DD.', code: 'DATA_INVALIDA' });
      }
      if (refeicao !== undefined && !REFEICOES_CARDAPIO.includes(refeicao as RefeicaoCardapio)) {
        return res.status(400).json({
          error: 'Refeição inválida. Use "almoço" ou "jantar".',
          code: 'REFEICAO_INVALIDA',
        });
      }
      if (!Array.isArray(itens) || itens.length === 0) {
        return res.status(400).json({
          error: 'Informe ao menos um item na comanda.',
          code: 'COMANDA_VAZIA',
        });
      }

      try {
        // Sem data/refeição explícitas, o cardápio é o do turno informado (ou o de hoje).
        let dataCardapio = data;
        let refeicaoCardapio = refeicao as RefeicaoCardapio | undefined;
        if ((!dataCardapio || !refeicaoCardapio) && turnoId) {
          const turno = await preparoContext.obterTurno(turnoId);
          if (turno) {
            dataCardapio = dataCardapio || turno.data;
            refeicaoCardapio = refeicaoCardapio || (turno.refeicao as RefeicaoCardapio);
          }
        }

        // ADR-012: Pedido deriva a categoria do vínculo e calcula o preço antes da reserva/cobrança.
        const resultado = await executarComContextoPedido(
          { vinculo: req.authUser!.vinculo, data: dataCardapio, refeicao: refeicaoCardapio },
          () =>
            executarFazerPedidoSaga({
              usuarioId: req.authUser!.id,
              itens,
              observacao,
              turnoId,
            })
        );
        if (!resultado.ok) {
          const httpStatus = resultado.codigoErro === 'SERVICO_INDISPONIVEL' ? 503 : 422;
          return res.status(httpStatus).json(resultado);
        }
        return res.status(201).json(resultado);
      } catch (err) {
        const httpStatus = (err as { status?: number })?.status || 400;
        const code = (err as { code?: string })?.code || 'ERRO_PEDIDO';
        const msg = err instanceof Error ? err.message : 'Erro ao executar pedido.';
        return res.status(httpStatus).json({ error: msg, code });
      }
    }
  );
}
