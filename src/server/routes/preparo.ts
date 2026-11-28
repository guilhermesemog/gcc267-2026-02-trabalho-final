import { Express } from 'express';
import { StatusPreparo } from '../../types/ru';
import type { EntradaEnfileirarHttp, EntradaReservaHttp } from '../clients/preparo';
import { preparoContext } from '../contexts/preparo';
import { AuthenticatedRequest, requireAuth, requireRole } from '../http/autenticacao';

/** ADR-018: validação das chamadas de serviço para serviço (Núcleo → Preparo). */
function textoValido(valor: unknown): valor is string {
  return typeof valor === 'string' && valor.trim().length > 0;
}

function entradaReservaValida(entrada: unknown): entrada is EntradaReservaHttp {
  const valor = entrada as Partial<EntradaReservaHttp> | null;
  return (
    !!valor &&
    typeof valor === 'object' &&
    textoValido(valor.pedidoId) &&
    textoValido(valor.correlationId) &&
    (valor.turnoId === undefined || textoValido(valor.turnoId))
  );
}

function entradaPedidoValida(entrada: unknown): entrada is { pedidoId: string; correlationId: string } {
  const valor = entrada as { pedidoId?: unknown; correlationId?: unknown } | null;
  return (
    !!valor && typeof valor === 'object' && textoValido(valor.pedidoId) && textoValido(valor.correlationId)
  );
}

function entradaEnfileirarValida(entrada: unknown): entrada is EntradaEnfileirarHttp {
  const valor = entrada as Partial<EntradaEnfileirarHttp> | null;
  return (
    !!valor &&
    typeof valor === 'object' &&
    [valor.codigoPedido, valor.comandaId, valor.usuarioId, valor.usuarioNome, valor.correlationId].every(
      textoValido
    ) &&
    Array.isArray(valor.itens)
  );
}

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

  // ADR-018 (BR-12): API interna do serviço Preparo. `pedidoId` é a chave de
  // idempotência da reserva; nenhuma outra regra de domínio é reescrita aqui.
  app.post('/internal/preparo/reservar', async (req, res) => {
    if (!entradaReservaValida(req.body)) {
      return res.status(400).json({ error: 'Dados de reserva inválidos.', code: 'RESERVA_INVALIDA' });
    }
    try {
      return res.json(await preparoContext.reservarPorcao(req.body));
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Falha ao reservar a porção.',
        code: 'ERRO_RESERVA',
      });
    }
  });

  app.post('/internal/preparo/liberar', async (req, res) => {
    if (!entradaPedidoValida(req.body)) {
      return res.status(400).json({ error: 'Dados de liberação inválidos.', code: 'LIBERACAO_INVALIDA' });
    }
    try {
      return res.json({ liberada: await preparoContext.liberarReserva(req.body.pedidoId) });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Falha ao liberar a reserva.',
        code: 'ERRO_LIBERACAO',
      });
    }
  });

  app.post('/internal/preparo/confirmar', async (req, res) => {
    if (!entradaPedidoValida(req.body)) {
      return res.status(400).json({ error: 'Dados de confirmação inválidos.', code: 'CONFIRMACAO_INVALIDA' });
    }
    try {
      return res.json({ confirmada: await preparoContext.confirmarReserva(req.body.pedidoId) });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Falha ao confirmar a reserva.',
        code: 'ERRO_CONFIRMACAO',
      });
    }
  });

  app.get('/internal/preparo/reserva/:pedidoId', async (req, res) => {
    const reserva = await preparoContext.obterReserva(String(req.params.pedidoId));
    return reserva
      ? res.json(reserva)
      : res.status(404).json({ error: 'Reserva não encontrada.', code: 'RESERVA_NAO_ENCONTRADA' });
  });

  app.post('/internal/preparo/enfileirar', async (req, res) => {
    if (!entradaEnfileirarValida(req.body)) {
      return res.status(400).json({ error: 'Dados de enfileiramento inválidos.', code: 'ENFILEIRAMENTO_INVALIDO' });
    }
    try {
      return res.status(201).json(await preparoContext.enfileirarPedido(req.body));
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Falha ao enfileirar o pedido.',
        code: 'ERRO_ENFILEIRAMENTO',
      });
    }
  });

  app.get('/internal/preparo/fila', async (_req, res) => {
    res.json({ fila: await preparoContext.listarFila() });
  });
}
