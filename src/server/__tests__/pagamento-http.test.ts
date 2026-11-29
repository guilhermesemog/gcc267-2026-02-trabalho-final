import { createServer, type Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PerfilUsuario, ResultadoCobranca } from '../../types/ru';
import {
  circuitoPagamentoHttp,
  cobrarPedidoHttp,
  estornarCobrancaHttp,
  obterPerfilHttp,
} from '../clients/pagamento';
import { pagamentoContext } from '../contexts/pagamento';
import { pedidoContext } from '../contexts/pedido';
import { preparoContext } from '../contexts/preparo';
import { circuitoPagamento, executarFazerPedidoSaga } from '../saga/fazerPedidoSaga';

/**
 * BR-11/ADR-018 — pagamento como serviço HTTP. O servidor falso simula o processo
 * `web-pagamento` usando o próprio contexto (sem rede externa nem credenciais).
 */

interface ChamadaHttp {
  metodo: string;
  caminho: string;
  cabecalhos: Record<string, string | string[] | undefined>;
  corpo: unknown;
}

interface ServidorPagamentoFalso {
  base: string;
  chamadas: ChamadaHttp[];
  atrasarCobranca: boolean;
  fechar(): Promise<void>;
}

type EntradaCobranca = Parameters<typeof pagamentoContext.cobrarPedido>[0];
type EntradaEstorno = Parameters<typeof pagamentoContext.estornarCobranca>[0];

async function subirServidorPagamento(): Promise<ServidorPagamentoFalso> {
  const chamadas: ChamadaHttp[] = [];
  const estado = { atrasarCobranca: false };
  const servidor: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const pedacos: Buffer[] = [];
    for await (const pedaco of req) pedacos.push(pedaco as Buffer);
    const texto = Buffer.concat(pedacos).toString('utf8');
    const corpo = texto ? JSON.parse(texto) : undefined;
    chamadas.push({
      metodo: req.method ?? '',
      caminho: url.pathname,
      cabecalhos: req.headers,
      corpo,
    });
    const json = (status: number, valor: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(valor));
    };

    if (req.method === 'POST' && url.pathname === '/internal/pagamento/cobrar') {
      if (estado.atrasarCobranca) await new Promise((resolve) => setTimeout(resolve, 400));
      return json(200, await pagamentoContext.cobrarPedido(corpo as EntradaCobranca));
    }
    if (req.method === 'POST' && url.pathname === '/internal/pagamento/estornar') {
      const entrada = corpo as EntradaEstorno;
      return json(200, { saldo: await pagamentoContext.estornarCobranca(entrada) });
    }
    if (req.method === 'GET' && url.pathname.startsWith('/internal/pagamento/perfil/')) {
      const id = decodeURIComponent(url.pathname.slice('/internal/pagamento/perfil/'.length));
      const perfil = await pagamentoContext.obterPerfil(id);
      return perfil ? json(200, perfil) : json(404, { error: 'Perfil não encontrado.' });
    }
    return json(404, { error: 'Rota não encontrada.' });
  });
  await new Promise<void>((resolve) => servidor.listen(0, '127.0.0.1', resolve));
  const endereco = servidor.address();
  if (!endereco || typeof endereco === 'string') throw new Error('Porta de teste indisponível.');
  return {
    base: `http://127.0.0.1:${endereco.port}`,
    chamadas,
    get atrasarCobranca() {
      return estado.atrasarCobranca;
    },
    set atrasarCobranca(valor: boolean) {
      estado.atrasarCobranca = valor;
    },
    async fechar() {
      servidor.closeAllConnections?.();
      await new Promise<void>((resolve) => servidor.close(() => resolve()));
    },
  };
}

async function usuarioComSaldo(saldo: number): Promise<string> {
  const id = `br11-http-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  await pagamentoContext.criarCarteiraUsuario({ id, nome: 'Teste BR-11', vinculo: 'Teste', unidade: 'RU' });
  await pagamentoContext.recarregarCarteira(id, saldo);
  return id;
}

const itens = [{ refeicaoId: 'ref-01', quantidade: 1 }];

async function debitos(usuarioId: string) {
  return (await pagamentoContext.obterLedger(usuarioId)).filter(
    (evento) => evento.tipo === 'DEBITO_EFETUADO'
  );
}

async function estornos(usuarioId: string) {
  return (await pagamentoContext.obterLedger(usuarioId)).filter(
    (evento) => evento.tipo === 'ESTORNO_EFETUADO'
  );
}

describe('BR-11 — cobrança e estorno por HTTP no serviço Pagamento', () => {
  let servidor: ServidorPagamentoFalso | undefined;
  const urlAnterior = process.env.PAGAMENTO_URL;
  const timeoutAnterior = process.env.PAGAMENTO_TIMEOUT_MS;

  beforeEach(async () => {
    servidor = await subirServidorPagamento();
    process.env.PAGAMENTO_URL = servidor.base;
    delete process.env.PAGAMENTO_TIMEOUT_MS;
    await pagamentoContext.setModoFalhaGateway('normal');
    circuitoPagamento.reset();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await pagamentoContext.setModoFalhaGateway('normal');
    circuitoPagamento.reset();
    if (urlAnterior === undefined) delete process.env.PAGAMENTO_URL;
    else process.env.PAGAMENTO_URL = urlAnterior;
    if (timeoutAnterior === undefined) delete process.env.PAGAMENTO_TIMEOUT_MS;
    else process.env.PAGAMENTO_TIMEOUT_MS = timeoutAnterior;
    await servidor?.fechar();
  });

  it('cobra e estorna por API com paymentAttemptId igual ao correlationId e efeito único', async () => {
    const usuarioId = await usuarioComSaldo(100);
    const resultado = await executarFazerPedidoSaga({ usuarioId, itens });
    expect(resultado.ok).toBe(true);

    const cobrancas = servidor!.chamadas.filter((c) => c.caminho === '/internal/pagamento/cobrar');
    expect(cobrancas).toHaveLength(1);
    const enviado = cobrancas[0].corpo as EntradaCobranca;
    expect(enviado.paymentAttemptId).toBe(enviado.correlationId);
    expect(enviado.correlationId).toBe(resultado.execucao.correlationId);
    expect(enviado.codigoPedido).toBe(resultado.comanda.codigo);
    expect(cobrancas[0].cabecalhos['x-correlation-id']).toBe(enviado.correlationId);
    expect(
      servidor!.chamadas.some((c) => c.caminho.startsWith('/internal/pagamento/perfil/'))
    ).toBe(true);
    expect(await debitos(usuarioId)).toHaveLength(1);

    // Mensagem duplicada: mesma chave no serviço não debita duas vezes.
    const primeira = await cobrarPedidoHttp(enviado);
    const repetida = await cobrarPedidoHttp(enviado);
    expect(primeira.ok).toBe(true);
    expect(repetida.ok).toBe(true);
    expect((repetida as ResultadoCobranca & { idempotente?: boolean }).idempotente).toBe(true);
    expect(await debitos(usuarioId)).toHaveLength(1);

    // Compensação repetida: o estorno é idempotente pela mesma chave.
    const estorno: EntradaEstorno = {
      ...enviado,
      valor: enviado.valor,
      motivo: 'Teste de estorno duplicado',
    };
    const primeiroEstorno = await estornarCobrancaHttp(estorno);
    const segundoEstorno = await estornarCobrancaHttp(estorno);
    expect(segundoEstorno).toBe(primeiroEstorno);
    expect(await estornos(usuarioId)).toHaveLength(1);
  });

  it('sem PAGAMENTO_URL permanece em processo e não chama a API', async () => {
    delete process.env.PAGAMENTO_URL;
    const usuarioId = await usuarioComSaldo(100);
    const spyCobrar = vi.spyOn(pagamentoContext, 'cobrarPedido');
    const spyEstornar = vi.spyOn(pagamentoContext, 'estornarCobranca');
    vi.spyOn(preparoContext, 'enfileirarPedido').mockRejectedValueOnce(
      new Error('Fila temporariamente indisponível')
    );

    const resultado = await executarFazerPedidoSaga({ usuarioId, itens });
    expect(resultado.ok).toBe(false);
    expect(spyCobrar).toHaveBeenCalledTimes(1);
    expect(spyEstornar).toHaveBeenCalledTimes(1);
    expect(servidor!.chamadas).toHaveLength(0);
    expect((await pagamentoContext.obterCarteira(usuarioId))?.perfil.saldo).toBe(100);
  });

  it('modo recusar via HTTP libera a reserva, cancela o pedido e não estorna', async () => {
    const usuarioId = await usuarioComSaldo(100);
    await pagamentoContext.setModoFalhaGateway('recusar');

    const resultado = await executarFazerPedidoSaga({ usuarioId, itens });
    expect(resultado).toMatchObject({ ok: false, codigoErro: 'SALDO_INSUFICIENTE' });
    expect(servidor!.chamadas.filter((c) => c.caminho === '/internal/pagamento/estornar')).toHaveLength(0);
    expect(await debitos(usuarioId)).toHaveLength(0);
    expect(await estornos(usuarioId)).toHaveLength(0);
    expect((await pedidoContext.obterComanda(resultado.comanda.id))?.status).toBe(
      'CANCELADO_COMPENSADO'
    );

    // Reenvio da mesma tentativa recusada não cria novo efeito.
    const recusada = servidor!.chamadas.find((c) => c.caminho === '/internal/pagamento/cobrar');
    expect(recusada).toBeTruthy();
    const repetida = await cobrarPedidoHttp(recusada!.corpo as EntradaCobranca);
    expect(repetida.ok).toBe(false);
    if (repetida.ok) return;
    expect(repetida.codigoErro).toBe('SALDO_INSUFICIENTE');
    expect(await debitos(usuarioId)).toHaveLength(0);
  });

  it('timeout no gateway via HTTP vira falha transitória sem 500 e abre o circuito', async () => {
    process.env.PAGAMENTO_TIMEOUT_MS = '80';
    // Aquece a conexão HTTP antes de medir o timeout da cobrança.
    expect((await obterPerfilHttp('aluno-01'))?.id).toBe('aluno-01');
    servidor!.atrasarCobranca = true;
    const usuarioId = await usuarioComSaldo(100);

    const resultado = await executarFazerPedidoSaga({ usuarioId, itens });
    expect(resultado).toMatchObject({ ok: false, codigoErro: 'SERVICO_INDISPONIVEL' });
    expect(servidor!.chamadas.filter((c) => c.caminho === '/internal/pagamento/cobrar')).toHaveLength(3);

    // Mantém o gateway lento para que as falhas se acumulem no circuito.
    for (let tentativa = 0; tentativa < 4; tentativa++) {
      await executarFazerPedidoSaga({ usuarioId, itens });
    }
    expect(circuitoPagamentoHttp.estado).toBe('open');
    expect(circuitoPagamento.estado).toBe('open');

    // Drena as respostas lentas pendentes antes de medir a supressão.
    await new Promise((resolve) => setTimeout(resolve, 450));
    const suprimida = await executarFazerPedidoSaga({ usuarioId, itens });
    expect(suprimida.ok).toBe(false);
    const correlationIdSuprimida = suprimida.execucao.correlationId;
    expect(
      servidor!.chamadas.some(
        (c) =>
          (c.corpo as EntradaCobranca)?.correlationId === correlationIdSuprimida
      )
    ).toBe(false);
  });

  it('obterPerfilHttp usa X-Correlation-Id e devolve undefined para perfil inexistente', async () => {
    const perfil = (await obterPerfilHttp('aluno-01', 'CORR-BR11-PERFIL')) as PerfilUsuario;
    expect(perfil.id).toBe('aluno-01');
    const chamada = servidor!.chamadas.find((c) => c.caminho.includes('/perfil/'));
    expect(chamada?.cabecalhos['x-correlation-id']).toBe('CORR-BR11-PERFIL');
    expect(await obterPerfilHttp('inexistente', 'CORR-BR11-PERFIL')).toBeUndefined();
  });
});
