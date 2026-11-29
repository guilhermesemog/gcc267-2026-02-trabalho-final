import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { pagamentoContext } from '../contexts/pagamento';
import { pedidoContext } from '../contexts/pedido';
import { preparoContext } from '../contexts/preparo';
import {
  obterReservaHttp,
  reservarPorcaoHttp,
  resetCircuitosPreparo,
} from '../clients/preparo';
import { executarFazerPedidoSaga, initSagaStore } from '../saga/fazerPedidoSaga';
import { subirServidorPreparoFalso, type ServidorPreparoFalso } from './helpers/servidorPreparoFalso';

const comBanco = Boolean(process.env.DATABASE_URL_PREPARO && process.env.DATABASE_URL_PAGAMENTO);

/** BR-12: as mesmas regras de capacidade/idempotência, agora observadas pela API HTTP. */
describe.skipIf(!comBanco)('BR-12 — Preparo HTTP com PostgreSQL isolado', () => {
  let servidor: ServidorPreparoFalso | undefined;
  const urlAnterior = process.env.PREPARO_URL;

  beforeAll(async () => {
    await Promise.all([
      pedidoContext.init(),
      pagamentoContext.init(),
      preparoContext.init(),
    ]);
    // Este arquivo executa a SAGA: o schema saga.* (inclusive saga.seq_saga) deve
    // ser criado aqui, sem depender da ordem em que outros testes PG rodam.
    await initSagaStore();
  });

  beforeEach(async () => {
    servidor = await subirServidorPreparoFalso();
    process.env.PREPARO_URL = servidor.base;
    resetCircuitosPreparo();
    await pagamentoContext.setModoFalhaGateway('normal');
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await pagamentoContext.setModoFalhaGateway('normal');
    resetCircuitosPreparo();
    if (urlAnterior === undefined) delete process.env.PREPARO_URL;
    else process.env.PREPARO_URL = urlAnterior;
    await servidor?.fechar();
  });

  it(
    '200 reservas concorrentes por HTTP para 150 vagas nunca estouram a capacidade',
    async () => {
      const turno = await preparoContext.criarTurno({
        data: new Date().toISOString().slice(0, 10),
        refeicao: 'almoço',
        inicio: `17:${String(Math.floor(Math.random() * 60)).padStart(2, '0')}`,
        fim: '17:59',
        capacidade: 150,
      });
      const prefixo = `br12-pg-http-${Date.now()}`;

      const resultados = await Promise.all(
        Array.from({ length: 200 }, (_, i) =>
          reservarPorcaoHttp({
            pedidoId: `${prefixo}-${i}`,
            turnoId: turno.id,
            correlationId: `${prefixo}-CORR-${i}`,
          })
        )
      );

      expect(resultados.filter((r) => r.ok)).toHaveLength(150);
      expect(resultados.filter((r) => !r.ok && r.codigoErro === 'SEM_VAGAS')).toHaveLength(50);
      expect(
        (await preparoContext.listarTurnos()).find((t) => t.id === turno.id)?.vagasDisponiveis
      ).toBe(0);
    },
    120_000
  );

  it('pagamento recusado libera a reserva remota e devolve a vaga no banco', async () => {
    const turno = await preparoContext.criarTurno({
      data: new Date().toISOString().slice(0, 10),
      refeicao: 'almoço',
      inicio: `18:${String(Math.floor(Math.random() * 60)).padStart(2, '0')}`,
      fim: '18:59',
      capacidade: 1,
    });
    const usuarioId = `br12-pg-comp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    await pagamentoContext.criarCarteiraUsuario({
      id: usuarioId,
      nome: 'BR-12 compensação PG',
      vinculo: 'Discente · Teste',
      unidade: 'RU',
    });
    await pagamentoContext.recarregarCarteira(usuarioId, 100);
    await pagamentoContext.setModoFalhaGateway('recusar');

    const resultado = await executarFazerPedidoSaga({
      usuarioId,
      itens: [{ refeicaoId: 'ref-01', quantidade: 1 }],
      turnoId: turno.id,
    });

    expect(resultado).toMatchObject({ ok: false, codigoErro: 'SALDO_INSUFICIENTE' });
    if (resultado.ok) return;
    expect((await obterReservaHttp(resultado.comanda.id))?.estado).toBe('LIBERADA');
    expect((await preparoContext.listarTurnos()).find((t) => t.id === turno.id)?.vagasDisponiveis).toBe(
      1
    );
    expect(
      servidor!.chamadas.filter((c) => c.caminho === '/internal/preparo/liberar')
    ).toHaveLength(1);
  }, 60_000);
});
