import type { Server } from 'node:http';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { pagamentoContext } from '../contexts/pagamento';
import { criarApp, inicializarContextos } from '../http/app';
import { circuitoPagamento } from '../saga/fazerPedidoSaga';
import type { PedidoConsulta } from '../readmodel/readModel';

// BR-10 / ADR-017: aliases da spec reduzida convivendo com as rotas /api/ legadas.

interface Resposta {
  status: number;
  body: Record<string, unknown>;
}

async function request(
  base: string,
  metodo: string,
  caminho: string,
  corpo?: unknown,
  cabecalhos: Record<string, string> = {}
): Promise<Resposta> {
  const resposta = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers: {
      ...cabecalhos,
      ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}),
  });
  const texto = await resposta.text();
  let json: unknown = null;
  if (texto) {
    try {
      json = JSON.parse(texto);
    } catch {
      json = texto;
    }
  }
  return { status: resposta.status, body: (json ?? {}) as Record<string, unknown> };
}

/** Comensal isolado com saldo para o pedido de R$ 11,50 do cardápio seed. */
async function novoComensal(): Promise<string> {
  const id = `br10-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  await pagamentoContext.criarCarteiraUsuario({
    id,
    nome: 'Comensal BR-10',
    vinculo: 'Discente · Teste',
    unidade: 'RU',
  });
  await pagamentoContext.recarregarCarteira(id, 100);
  return id;
}

const pedidos = (resposta: Resposta) => resposta.body.pedidos as PedidoConsulta[];

describe('BR-10 — contratos mínimos da spec reduzida', () => {
  let servidor: Server;
  let base: string;

  beforeAll(async () => {
    await inicializarContextos();
    const app = await criarApp({ withFrontend: false });
    servidor = await new Promise<Server>((resolve) => {
      const ouvindo = app.listen(0, '127.0.0.1', () => resolve(ouvindo));
    });
    const endereco = servidor.address();
    if (!endereco || typeof endereco === 'string') throw new Error('Porta de teste indisponível.');
    base = `http://127.0.0.1:${endereco.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) =>
      servidor.close((err) => (err ? reject(err) : resolve()))
    );
  });

  afterEach(async () => {
    await pagamentoContext.setModoFalhaGateway('normal');
    await pagamentoContext.setSimulacaoIndisponibilidade(false);
    circuitoPagamento.reset();
  });

  it('POST /pedidos responde 202 com pedidoId e usa o comensalId do cabeçalho', async () => {
    const comensalId = await novoComensal();
    const resposta = await request(base, 'POST', '/pedidos', {}, { comensalId });

    expect(resposta.status).toBe(202);
    expect(typeof resposta.body.pedidoId).toBe('string');
    const pedidoId = resposta.body.pedidoId as string;

    const consulta = await request(base, 'GET', '/bff/meus-pedidos', undefined, { comensalId });
    expect(consulta.status).toBe(200);
    const alvo = pedidos(consulta).find((p) => p.pedidoId === pedidoId);
    expect(alvo).toBeTruthy();
    expect(alvo!.statusPedido).toBe('CONFIRMADO');
    expect(alvo!.valor).toBe(11.5);

    // O valor vem do cardápio/categoria do comensal, não do corpo da requisição.
    expect((await pagamentoContext.obterCarteira(comensalId))?.perfil.saldo).toBe(88.5);
  });

  it('GET /cozinha/fila devolve a fila da cozinha pelo novo caminho', async () => {
    const comensalId = await novoComensal();
    const pedido = await request(base, 'POST', '/pedidos', {}, { comensalId });
    expect(pedido.status).toBe(202);
    const pedidoId = pedido.body.pedidoId as string;

    const fila = await request(base, 'GET', '/cozinha/fila');
    expect(fila.status).toBe(200);
    expect(Array.isArray(fila.body.fila)).toBe(true);
    expect(
      (fila.body.fila as Array<{ comandaId: string }>).some((item) => item.comandaId === pedidoId)
    ).toBe(true);
  });

  it('modo recusar compensa: reserva liberada, pedido CANCELADO e nenhuma cobrança', async () => {
    const comensalId = await novoComensal();
    const saldoAntes = (await pagamentoContext.obterCarteira(comensalId))?.perfil.saldo;

    const falha = await request(base, 'POST', '/admin/gateway/falha', { modo: 'recusar' });
    expect(falha.status).toBe(200);
    expect(falha.body).toMatchObject({ modo: 'recusar' });

    const pedido = await request(base, 'POST', '/pedidos', {}, { comensalId });
    expect(pedido.status).toBe(202);
    const pedidoId = pedido.body.pedidoId as string;

    const consulta = await request(base, 'GET', '/bff/meus-pedidos', undefined, { comensalId });
    expect(consulta.status).toBe(200);
    const alvo = pedidos(consulta).find((p) => p.pedidoId === pedidoId);
    expect(alvo).toBeTruthy();
    expect(alvo!.statusPedido).toBe('CANCELADO');
    expect(alvo!.statusPagamento).toBe('RECUSADO');
    expect(alvo!.statusPreparo).toBe('liberado');

    expect((await pagamentoContext.obterCarteira(comensalId))?.perfil.saldo).toBe(saldoAntes);
    const fila = await request(base, 'GET', '/cozinha/fila');
    expect(
      (fila.body.fila as Array<{ comandaId: string }>).some((item) => item.comandaId === pedidoId)
    ).toBe(false);
  });

  it('modo timeout degrada o gateway/BFF sem devolver 500', async () => {
    const comensalId = await novoComensal();
    const falha = await request(base, 'POST', '/admin/gateway/falha', { modo: 'timeout' });
    expect(falha.status).toBe(200);
    expect(falha.body).toMatchObject({ modo: 'timeout', pagamentoIndisponivel: true });

    const pronto = await request(base, 'GET', '/health/ready');
    expect(pronto.status).toBe(503);

    const bff = await request(base, 'GET', '/bff/meus-pedidos', undefined, { comensalId });
    expect(bff.status).toBe(200);
    expect(bff.body).toMatchObject({ degradado: true });
  });

  it('recusa um modo de falha desconhecido', async () => {
    const falha = await request(base, 'POST', '/admin/gateway/falha', { modo: 'inexistente' });
    expect(falha.status).toBe(400);
    expect(falha.body).toMatchObject({ code: 'MODO_FALHA_INVALIDO' });
  });

  it('mantém disponíveis os caminhos legados e a flag booleana como alias', async () => {
    expect((await request(base, 'GET', '/api/health')).status).toBe(200);
    expect((await request(base, 'GET', '/api/preparo/fila')).status).toBe(401);

    const legado = await request(base, 'POST', '/api/pagamento/simulacao-falha', {
      indisponivel: true,
    });
    expect(legado.status).toBe(401); // a rota legada continua exigindo autenticação
    expect(await pagamentoContext.isServicoIndisponivel()).toBe(false);
  });
});
