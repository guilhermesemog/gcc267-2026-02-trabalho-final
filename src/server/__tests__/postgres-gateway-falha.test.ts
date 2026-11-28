import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { pagamentoContext } from '../contexts/pagamento';

// BR-10/ADR-017: a configuração do gateway é persistida no banco do Pagamento,
// para que todos os perfis de serviço vejam o mesmo modo.
const comBanco = Boolean(process.env.DATABASE_URL_PAGAMENTO);

const criarCarteira = async (): Promise<string> => {
  const id = `pg-falha-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  await pagamentoContext.criarCarteiraUsuario({
    id,
    nome: 'Teste Gateway',
    vinculo: 'Discente · Teste',
    unidade: 'RU',
  });
  await pagamentoContext.recarregarCarteira(id, 100);
  return id;
};

describe.skipIf(!comBanco)('BR-10 — modo de falha do gateway no PostgreSQL', () => {
  beforeAll(async () => {
    await pagamentoContext.init();
  });

  afterEach(async () => {
    await pagamentoContext.setModoFalhaGateway('normal');
  });

  it('persiste normal/recusar/timeout e mantém a flag legada como alias', async () => {
    expect(await pagamentoContext.obterModoFalhaGateway()).toBe('normal');

    await pagamentoContext.setModoFalhaGateway('recusar');
    expect(await pagamentoContext.obterModoFalhaGateway()).toBe('recusar');
    expect(await pagamentoContext.isServicoIndisponivel()).toBe(false);

    await pagamentoContext.setModoFalhaGateway('timeout');
    expect(await pagamentoContext.obterModoFalhaGateway()).toBe('timeout');
    expect(await pagamentoContext.isServicoIndisponivel()).toBe(true);

    await pagamentoContext.setModoFalhaGateway('normal');
    expect(await pagamentoContext.isServicoIndisponivel()).toBe(false);
  });

  it('modo recusar não debita a carteira', async () => {
    const usuarioId = await criarCarteira();
    await pagamentoContext.setModoFalhaGateway('recusar');

    const resultado = await pagamentoContext.cobrarPedido({
      usuarioId,
      codigoPedido: `RU-PG-FALHA-${Date.now()}`,
      paymentAttemptId: 'TENTATIVA-RECUSA',
      valor: 11.5,
      correlationId: 'CORR-PG-RECUSA',
    });

    expect(resultado.ok).toBe(false);
    if (resultado.ok) return;
    expect(resultado.codigoErro).toBe('SALDO_INSUFICIENTE');
    expect(resultado.motivo).toMatch(/modo recusar/i);
    expect((await pagamentoContext.obterCarteira(usuarioId))?.perfil.saldo).toBe(100);
  });
});
