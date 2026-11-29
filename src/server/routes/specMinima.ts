import { Express } from 'express';
import { isModoFalhaGateway } from '../../types/ru';
import { obterPerfilHttp, urlPagamento } from '../clients/pagamento';
import {
  circuitoFilaHttp,
  listarFilaHttp,
  urlPreparo,
} from '../clients/preparo';
import { authContext } from '../auth/authContext';
import { pagamentoContext } from '../contexts/pagamento';
import { executarComContextoPedido } from '../contexts/pedido';
import { preparoContext } from '../contexts/preparo';
import { obterContexto, log } from '../db/observabilidade';
import { TIMEOUT_PADRAO_MS, withTimeout } from '../db/resiliencia';
import { obterMeusPedidosBff } from '../readmodel/bff';
import { executarFazerPedidoSaga } from '../saga/fazerPedidoSaga';

/**
 * ADR-017 (BR-10): aliases dos caminhos mínimos da spec reduzida. Nenhuma regra de
 * domínio é reescrita — as rotas apenas adaptam a entrada/saída das operações já
 * existentes. Os caminhos `/api/...` legados permanecem intactos.
 */

/** Sem cabeçalho, vale a sessão legada (quando enviada) ou o comensal seed. */
const COMENSAL_LEGADO = 'aluno-01';
/** Pedido mínimo da spec: um prato do cardápio fixo de seed (preço por categoria). */
const PRATO_SEED = 'ref-01';

async function resolverComensal(req: {
  header: (nome: string) => string | undefined;
}): Promise<string> {
  const cabecalho = req.header('comensalId')?.trim();
  if (cabecalho) return cabecalho;

  const autorizacao = req.header('authorization');
  if (autorizacao) {
    const verificado = await authContext.verifyBearerToken(autorizacao);
    if (verificado) return verificado.usuario.id;
  }
  return COMENSAL_LEGADO;
}

/** Alias administrativo: também montado no perfil pagamento, onde a configuração vive. */
export function registrarAdminGatewaySpecMinima(app: Express): void {
  app.post('/admin/gateway/falha', async (req, res) => {
    const { modo } = (req.body ?? {}) as { modo?: unknown };
    if (!isModoFalhaGateway(modo)) {
      return res.status(400).json({
        error: 'Modo de falha inválido. Use "normal", "recusar" ou "timeout".',
        code: 'MODO_FALHA_INVALIDO',
      });
    }
    const ativo = await pagamentoContext.setModoFalhaGateway(modo);
    return res.json({
      modo: ativo,
      pagamentoIndisponivel: await pagamentoContext.isServicoIndisponivel(),
    });
  });
}

/**
 * ADR-018 (BR-12): alias `/cozinha/fila` da spec reduzida. No Núcleo, com
 * `PREPARO_URL`, a fila vem da API do serviço; sem a URL permanece local. O mesmo
 * alias é montado no perfil `preparo`, onde a variável não existe (dono da fila).
 */
export function registrarFilaSpecMinima(app: Express): void {
  app.get('/cozinha/fila', async (_req, res) => {
    try {
      const correlationId = obterContexto()?.correlationId;
      const fila = urlPreparo()
        ? await circuitoFilaHttp.executar(() =>
            withTimeout(
              () => listarFilaHttp(correlationId),
              TIMEOUT_PADRAO_MS,
              'preparo.listarFila'
            )
          )
        : await preparoContext.listarFila();
      return res.json({ fila });
    } catch (err) {
      log('warn', 'cozinha.fila.indisponivel', {
        motivo: err instanceof Error ? err.message : String(err),
      });
      return res
        .status(503)
        .json({ error: 'Fila da cozinha indisponível.', code: 'PREPARO_INDISPONIVEL' });
    }
  });
}

/** Quatro aliases da spec reduzida, montados no perfil núcleo (entrada única). */
export function registrarAliasesSpecMinima(app: Express): void {
  registrarAdminGatewaySpecMinima(app);

  app.post('/pedidos', async (req, res) => {
    try {
      const comensalId = await resolverComensal(req);
      const perfil = urlPagamento()
        ? await obterPerfilHttp(comensalId)
        : await pagamentoContext.obterPerfil(comensalId);
      if (!perfil) {
        return res.status(404).json({
          error: `Comensal ${comensalId} não encontrado.`,
          code: 'COMENSAL_NAO_ENCONTRADO',
        });
      }

      // O valor vem do cardápio/categoria do comensal; o corpo da requisição é opcional.
      const resultado = await executarComContextoPedido({ vinculo: perfil.vinculo }, () =>
        executarFazerPedidoSaga({
          usuarioId: comensalId,
          itens: [{ refeicaoId: PRATO_SEED, quantidade: 1 }],
        })
      );

      // 202 = pedido recebido; o desfecho (confirmado ou compensado) está no read model.
      return res.status(202).json({ pedidoId: resultado.comanda.id });
    } catch (err) {
      const status = (err as { status?: number })?.status || 400;
      const code = (err as { code?: string })?.code || 'ERRO_PEDIDO';
      const msg = err instanceof Error ? err.message : 'Não foi possível registrar o pedido.';
      return res.status(status).json({ error: msg, code });
    }
  });

  app.get('/bff/meus-pedidos', async (req, res) => {
    const comensalId = await resolverComensal(req);
    res.json(await obterMeusPedidosBff(comensalId));
  });

  registrarFilaSpecMinima(app);
}
