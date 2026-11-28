import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErroTransiente } from '../db/resiliencia';
import { pagamentoContext } from '../contexts/pagamento';
import { circuitoPagamento, executarFazerPedidoSaga } from '../saga/fazerPedidoSaga';

// D7 — integração: retry idempotente na cobrança e circuit breaker na SAGA.

const itens = [{ refeicaoId: 'ref-01', quantidade: 1 }];

async function usuarioComSaldo(saldo: number) {
  const id = `saga-resiliencia-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  await pagamentoContext.criarCarteiraUsuario({
    id,
    nome: 'Teste resiliência SAGA',
    vinculo: 'Teste',
    unidade: 'RU',
  });
  if (saldo > 0) await pagamentoContext.recarregarCarteira(id, saldo);
  return id;
}

afterEach(async () => {
  vi.restoreAllMocks();
  await pagamentoContext.setSimulacaoIndisponibilidade(false);
  circuitoPagamento.reset();
});

describe('resiliência na SAGA de fazer pedido', () => {
  it('retry transitório não duplica a cobrança (chave de idempotência estável)', async () => {
    const usuarioId = await usuarioComSaldo(100);
    const original = pagamentoContext.cobrarPedido.bind(pagamentoContext);
    let tentativas = 0;
    const spy = vi.spyOn(pagamentoContext, 'cobrarPedido').mockImplementation((input) => {
      tentativas++;
      if (tentativas === 1) return Promise.reject(new ErroTransiente('timeout simulado'));
      return original(input);
    });

    const resultado = await executarFazerPedidoSaga({ usuarioId, itens });
    expect(resultado.ok).toBe(true);
    expect(tentativas).toBe(2);
    expect(spy).toHaveBeenCalledTimes(2);
    expect((await pagamentoContext.obterCarteira(usuarioId))?.perfil.saldo).toBe(88.5);
    const debitos = (await pagamentoContext.obterLedger(usuarioId)).filter(
      (evento) => evento.tipo === 'DEBITO_EFETUADO'
    );
    expect(debitos).toHaveLength(1);
    expect(circuitoPagamento.estado).toBe('closed');
  });

  it('após 5 falhas o circuito abre e a SAGA compensa sem chamar o Pagamento', async () => {
    const usuarioId = await usuarioComSaldo(100);
    await pagamentoContext.setSimulacaoIndisponibilidade(true);
    for (let i = 0; i < 5; i++) {
      const falha = await executarFazerPedidoSaga({ usuarioId, itens });
      expect(falha.ok).toBe(false);
    }
    expect(circuitoPagamento.estado).toBe('open');

    const spy = vi.spyOn(pagamentoContext, 'cobrarPedido');
    const bloqueada = await executarFazerPedidoSaga({ usuarioId, itens });
    expect(bloqueada.ok).toBe(false);
    expect(spy).not.toHaveBeenCalled();
    expect(circuitoPagamento.metricas.chamadasSuprimidas).toBeGreaterThan(0);
    expect((await pagamentoContext.obterCarteira(usuarioId))?.perfil.saldo).toBe(100);
  });
});
