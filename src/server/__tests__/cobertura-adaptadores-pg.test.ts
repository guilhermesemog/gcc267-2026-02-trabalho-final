import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PayloadSagaPedido } from '../../types/ru';
import { pagamentoContext } from '../contexts/pagamento';
import { pedidoContext } from '../contexts/pedido';
import { preparoContext } from '../contexts/preparo';
import { initSagaStore, listarExecucoesSaga } from '../saga/fazerPedidoSaga';
import {
  gravarSagaPedido,
  initSagaPedidoStore,
  listarSagasPendentes,
  obterSagaPedido,
} from '../saga/sagaPedidoStore';

/**
 * Cobertura (RNF-08 / ADR-016) dos adaptadores PostgreSQL dos contextos e da SAGA.
 * O pool é simulado: nenhum banco, rede ou credencial real é necessário para
 * `npm run test:coverage`. As suítes de integração reais continuam em `test:pg`.
 */
type Linha = Record<string, unknown>;

const banco = vi.hoisted(() => {
  type Linha = Record<string, unknown>;
  type Resposta = { rows: Linha[]; rowCount?: number; erro?: Error };
  type Regra = { trecho: string; resposta: Resposta; restante: number };

  const consultas: string[] = [];
  let regras: Regra[] = [];
  const normalizar = (sql: string) => sql.replace(/\s+/g, ' ').trim();

  const consultar = async (sql: unknown): Promise<Resposta> => {
    const texto = normalizar(String(sql));
    consultas.push(texto);
    const indice = regras.findIndex(
      (regra) => regra.restante > 0 && texto.includes(regra.trecho)
    );
    if (indice >= 0) {
      const regra = regras[indice];
      regra.restante -= 1;
      if (regra.restante === 0) regras.splice(indice, 1);
      if (regra.resposta.erro) throw regra.resposta.erro;
      return regra.resposta;
    }

    const inicio = texto.toUpperCase();
    if (
      inicio.startsWith('UPDATE ') ||
      inicio.startsWith('INSERT ') ||
      inicio.startsWith('DELETE ')
    ) {
      return { rows: [], rowCount: 1 };
    }

    if (texto.includes('COUNT(*)::int AS total FROM carteiras')) return { rows: [{ total: 0 }] };
    if (texto.includes('COUNT(*)::int AS total FROM refeicoes')) return { rows: [{ total: 0 }] };
    if (texto.includes('COUNT(*)::int AS total FROM comandas')) return { rows: [{ total: 0 }] };
    if (texto.includes('COUNT(*)::int AS total FROM fila_preparo')) return { rows: [{ total: 0 }] };
    if (texto.includes('COUNT(*)::int AS total FROM pagamento_config')) {
      return { rows: [{ total: 1 }] };
    }
    if (texto.includes('COUNT(*)::int AS total FROM saga.execucoes')) {
      return { rows: [{ total: 0 }] };
    }
    if (texto.includes('SELECT valor FROM pagamento_config')) return { rows: [{ valor: false }] };
    if (texto.includes("SELECT nextval('saga.seq_saga')")) return { rows: [{ num: '104' }] };
    if (texto.includes('SELECT id FROM carteiras ORDER BY id ASC')) {
      return { rows: [{ id: 'u-db' }] };
    }
    if (texto.includes('FROM carteiras WHERE id = $1')) {
      return {
        rows: [
          {
            id: 'u-db',
            nome: 'Aluno DB',
            vinculo: 'Discente',
            unidade: 'RU',
            saldo: 100,
            snapshot_evento_id: null,
          },
        ],
      };
    }
    if (texto.includes('FROM pagamentos WHERE chave_idempotencia')) return { rows: [] };
    if (texto.includes('FROM ledger')) return { rows: [] };
    if (texto.includes('FROM transacoes_carteira')) return { rows: [] };
    if (texto.includes('COUNT(*)::int AS total FROM reservas')) {
      return { rows: [{ total: 0 }] };
    }
    if (texto.includes('FROM pratos WHERE id = $1')) {
      return {
        rows: [
          {
            id: 'prato-01',
            nome: 'Feijão',
            descricao: 'Feijão com arroz',
            categoria: 'principal',
            disponivel: true,
            calorias: 320,
            imagem_url: null,
          },
        ],
      };
    }
    if (texto.includes('FROM refeicoes WHERE id = $1')) {
      return {
        rows: [
          {
            id: 'ref-01',
            nome: 'Feijão',
            descricao: 'Feijão com arroz',
            categoria: 'PRINCIPAL',
            preco: 11.5,
            disponivel: true,
            calorias: 320,
            imagem_url: null,
          },
        ],
      };
    }
    if (texto.includes('FROM pratos ORDER BY')) {
      return {
        rows: [
          {
            id: 'prato-01',
            nome: 'Feijão',
            descricao: 'Feijão com arroz',
            categoria: 'PRINCIPAL',
            disponivel: true,
            calorias: 320,
            imagem_url: null,
          },
        ],
      };
    }
    if (texto.includes('FROM cardapios WHERE data = $1 AND refeicao = $2')) {
      return {
        rows: [
          {
            id: 'card-2026-11-28-almoço',
            data: '2026-11-28',
            refeicao: 'almoço',
            criado_em: '2026-11-28T12:00:00.000Z',
          },
        ],
      };
    }
    if (texto.includes('FROM precos WHERE cardapio_id = $1')) {
      return {
        rows: [
          { categoria: 'ALUNO', valor: 11.5 },
          { categoria: 'SERVIDOR', valor: 15 },
          { categoria: 'OUTRO', valor: 99 },
        ],
      };
    }
    if (texto.includes('FROM cardapio_itens ci')) {
      return {
        rows: [
          {
            id: 'prato-01',
            nome: 'Feijão',
            descricao: 'Feijão com arroz',
            categoria: 'PRINCIPAL',
            disponivel: true,
            calorias: 320,
            imagem_url: null,
            disponivel_item: true,
          },
        ],
      };
    }
    if (texto.includes('FROM turnos')) {
      return {
        rows: [
          {
            id: 'turno-01',
            data: '2026-11-28',
            refeicao: 'almoço',
            inicio: '11:00',
            fim: '13:00',
            capacidade: 10,
            criado_em: '2026-11-28T12:00:00.000Z',
          },
        ],
      };
    }
    if (texto.includes('FROM reservas')) return { rows: [] };
    if (texto.includes('FROM fila_preparo')) return { rows: [] };
    return { rows: [], rowCount: 0 };
  };

  const pools = Object.fromEntries(
    ['pedido', 'pagamento', 'preparo'].map((nome) => [
      nome,
      {
        query: consultar,
        connect: async () => ({ query: consultar, release: () => undefined }),
      },
    ])
  );

  return {
    consultas,
    pools,
    definir(trecho: string, resposta: Resposta, vezes = 1) {
      regras.push({ trecho: normalizar(trecho), resposta, restante: vezes });
    },
    limpar() {
      consultas.length = 0;
      regras = [];
    },
  };
});

vi.mock('../db/pools', () => ({
  getContextPool: (nome: 'pedido' | 'pagamento' | 'preparo') => banco.pools[nome] ?? null,
  waitForPoolReady: async () => undefined,
}));

const AGORA = '2026-11-28T12:00:00.000Z';
const carteiraRow: Linha = {
  id: 'u-db',
  nome: 'Aluno DB',
  vinculo: 'Discente',
  unidade: 'RU',
  saldo: 100,
  snapshot_evento_id: null,
};
const ledgerRow: Linha = {
  id: 'led-1',
  usuario_id: 'u-db',
  tipo: 'DEBITO_EFETUADO',
  valor: 20,
  saldo_apos: 80,
  descricao: 'Cobrança do pedido RU-DB-1',
  correlation_id: 'corr-db',
  pedido_id: 'RU-DB-1',
  criado_em: AGORA,
};
const transacaoRow: Linha = {
  id: 'tx-1',
  usuario_id: 'u-db',
  tipo: 'DEBITO_PEDIDO',
  valor: 20,
  saldo_apos: 80,
  descricao: 'Cobrança do pedido RU-DB-1',
  correlation_id: 'corr-db',
  criado_em: AGORA,
};
const pagamentoRow: Linha = {
  id: 'pag-1',
  pedido_id: 'RU-DB-1',
  tentativa_id: 'T1',
  usuario_id: 'u-db',
  valor: 20,
  estado: 'APROVADO',
  saldo_apos: 80,
  codigo_erro: null,
  motivo: null,
  correlation_id: 'corr-db',
  chave_idempotencia: 'RU-DB-1::T1',
  criado_em: AGORA,
};
const payloadSaga = {
  dados: { correlationId: 'SAGA-DB-1', usuarioId: 'u-db' },
  etapas: [],
} as unknown as PayloadSagaPedido;
const sagaRow: Linha = {
  pedido_id: 'cmd-db',
  correlation_id: 'SAGA-DB-1',
  estado: 'AGUARDANDO',
  passo_atual: 'Pagamento',
  tentativas: 1,
  payload: payloadSaga,
  motivo: null,
  criado_em: AGORA,
  atualizado_em: AGORA,
};

const cobrar = {
  usuarioId: 'u-db',
  codigoPedido: 'RU-DB-1',
  paymentAttemptId: 'T1',
  valor: 20,
  correlationId: 'corr-db',
};

beforeEach(() => banco.limpar());

describe('adaptadores PostgreSQL — inicialização e auditoria da SAGA', () => {
  it('cria schemas, tabelas e sementes via transação e lê a auditoria mapeada', async () => {
    await Promise.all([pedidoContext.init(), pagamentoContext.init(), preparoContext.init()]);
    await initSagaStore();

    expect(banco.consultas.filter((sql) => sql === 'BEGIN').length).toBeGreaterThanOrEqual(4);
    expect(banco.consultas.filter((sql) => sql === 'COMMIT').length).toBeGreaterThanOrEqual(4);
    expect(banco.consultas.some((sql) => sql.includes('CREATE TABLE IF NOT EXISTS carteiras'))).toBe(
      true
    );
    expect(banco.consultas.some((sql) => sql.includes('CREATE TABLE IF NOT EXISTS saga.execucoes'))).toBe(
      true
    );
    expect(
      banco.consultas.some((sql) => sql.includes('INSERT INTO saga.execucoes'))
    ).toBe(true);
    await expect(listarExecucoesSaga()).resolves.toEqual([]);
  });
});

describe('adaptador PostgreSQL — pagamento (carteira, ledger e cobrança)', () => {
  it('deriva o saldo do snapshot + eventos e mapeia perfis, carteira, transações e ledger', async () => {
    banco.definir('FROM ledger WHERE usuario_id = $1 AND seq > $2', { rows: [ledgerRow] }, 5);
    banco.definir(
      'FROM ledger WHERE usuario_id = $1 ORDER BY seq ASC, criado_em ASC',
      { rows: [ledgerRow] },
      5
    );
    banco.definir('SELECT COUNT(*)::int AS total FROM ledger WHERE usuario_id = $1', {
      rows: [{ total: 2 }],
    });
    banco.definir('FROM transacoes_carteira', { rows: [transacaoRow] }, 5);

    await expect(pagamentoContext.listarPerfis()).resolves.toEqual([
      { id: 'u-db', nome: 'Aluno DB', vinculo: 'Discente', unidade: 'RU', saldo: 80 },
    ]);
    const carteira = await pagamentoContext.obterCarteira('u-db');
    expect(carteira?.perfil.saldo).toBe(80);
    expect(carteira?.transacoes[0]).toMatchObject({ id: 'tx-1', tipo: 'DEBITO_PEDIDO' });
    expect(carteira?.eventosAposSnapshot).toBe(1);
    const estado = await pagamentoContext.obterEstadoSnapshotCarteira('u-db');
    expect(estado).toMatchObject({ saldoSnapshot: 100, saldoDerivado: 80, totalEventos: 2 });
    await expect(pagamentoContext.obterLedger('u-db')).resolves.toEqual([
      {
        id: 'led-1',
        usuarioId: 'u-db',
        tipo: 'DEBITO_EFETUADO',
        valor: 20,
        saldoApos: 80,
        descricao: 'Cobrança do pedido RU-DB-1',
        correlationId: 'corr-db',
        pedidoId: 'RU-DB-1',
        criadoEm: AGORA,
      },
    ]);
  });

  it('persiste configuração, recarga e cobrança, respeitando idempotência e falhas simuladas', async () => {
    expect(await pagamentoContext.setSimulacaoIndisponibilidade(true)).toBe(true);
    expect(
      banco.consultas.some((sql) => sql.includes('INSERT INTO pagamento_config'))
    ).toBe(true);
    expect(await pagamentoContext.isServicoIndisponivel()).toBe(false);

    const recarga = await pagamentoContext.recarregarCarteira('u-db', 50);
    expect(recarga.perfil.id).toBe('u-db');
    expect(banco.consultas.some((sql) => sql.includes('INSERT INTO ledger'))).toBe(true);

    await expect(pagamentoContext.cobrarPedido(cobrar)).resolves.toMatchObject({
      ok: true,
      saldoApos: 80,
    });

    banco.definir('FROM pagamentos WHERE chave_idempotencia', { rows: [pagamentoRow] });
    await expect(pagamentoContext.cobrarPedido(cobrar)).resolves.toMatchObject({
      ok: true,
      saldoApos: 80,
      idempotente: true,
    });

    banco.definir('SELECT valor FROM pagamento_config', { rows: [{ valor: true }] });
    await expect(pagamentoContext.cobrarPedido(cobrar)).resolves.toMatchObject({
      ok: false,
      codigoErro: 'SERVICO_INDISPONIVEL',
    });
  });

  it('recupera cobrança concorrente, recusa saldo insuficiente e estorna apenas uma vez', async () => {
    banco.definir('FROM pagamentos WHERE chave_idempotencia = $1 FOR UPDATE', { rows: [] });
    banco.definir('INSERT INTO pagamentos (id, pedido_id', {
      rows: [],
      erro: Object.assign(new Error('duplicada'), { code: '23505' }),
    });
    banco.definir('FROM pagamentos WHERE chave_idempotencia = $1', { rows: [pagamentoRow] });
    await expect(pagamentoContext.cobrarPedido(cobrar)).resolves.toMatchObject({
      ok: true,
      idempotente: true,
    });

    banco.definir('FROM carteiras WHERE id = $1 FOR UPDATE', {
      rows: [{ ...carteiraRow, saldo: 0 }],
    });
    await expect(pagamentoContext.cobrarPedido(cobrar)).resolves.toMatchObject({
      ok: false,
      codigoErro: 'SALDO_INSUFICIENTE',
    });

    await expect(
      pagamentoContext.estornarCobranca({ ...cobrar, motivo: 'teste' })
    ).resolves.toBe(120);
    banco.definir('FROM pagamentos WHERE chave_idempotencia', {
      rows: [{ ...pagamentoRow, estado: 'ESTORNADO' }],
    });
    await expect(
      pagamentoContext.estornarCobranca({ ...cobrar, motivo: 'teste' })
    ).resolves.toBe(80);
  });

  it('recalcula o saldo pelo ledger e grava novo snapshot', async () => {
    banco.definir('FROM ledger WHERE usuario_id = $1 ORDER BY seq ASC', {
      rows: [ledgerRow, { ...ledgerRow, id: 'led-2', tipo: 'CREDITO_RECARREGADO', valor: 5 }],
    });
    await expect(pagamentoContext.reconstruirSaldoCarteira('u-db')).resolves.toEqual({
      usuarioId: 'u-db',
      saldo: -15,
      eventosReplayados: 2,
      snapshotEventoId: 'led-2',
    });
    expect(banco.consultas.some((sql) => sql.includes('UPDATE carteiras SET saldo'))).toBe(true);
  });
});

describe('adaptador PostgreSQL — pedido (cardápio e gestão)', () => {
  it('mapeia pratos, cardápio e preços por categoria vindos do banco', async () => {
    await expect(pedidoContext.listarPratos()).resolves.toEqual([
      {
        id: 'prato-01',
        nome: 'Feijão',
        descricao: 'Feijão com arroz',
        categoria: 'PRINCIPAL',
        disponivel: true,
        calorias: 320,
      },
    ]);
    const cardapio = await pedidoContext.listarCardapio({ data: '2026-11-28', refeicao: 'almoço' });
    expect(cardapio[0]).toMatchObject({
      id: 'prato-01',
      preco: 11.5,
      precos: { ALUNO: 11.5, SERVIDOR: 15 },
      data: '2026-11-28',
    });
    await expect(pedidoContext.obterRefeicao('ref-01')).resolves.toMatchObject({
      id: 'ref-01',
      preco: 11.5,
    });
  });

  it('cadastra, edita e remove itens e cardápios no banco', async () => {
    banco.definir('FROM pratos ORDER BY', { rows: [] });
    banco.definir('INSERT INTO pratos', {
      rows: [
        {
          id: 'prato-novo',
          nome: 'Novo prato',
          descricao: 'Descrição',
          categoria: 'principal',
          disponivel: true,
          calorias: null,
          imagem_url: null,
        },
      ],
    });
    await expect(
      pedidoContext.cadastrarPrato({
        nome: 'Novo prato',
        descricao: 'Descrição',
        categoria: 'principal',
      })
    ).resolves.toMatchObject({ nome: 'Novo prato', disponivel: true });

    banco.definir('SELECT id FROM refeicoes WHERE LOWER(TRIM(nome))', { rows: [] });
    banco.definir('SELECT COUNT(*)::int AS total FROM refeicoes', { rows: [{ total: 1 }] });
    banco.definir('INSERT INTO refeicoes', {
      rows: [
        {
          id: 'ref-02',
          nome: 'Nova refeição',
          descricao: 'Descrição',
          categoria: 'principal',
          preco: 12,
          disponivel: true,
          calorias: null,
          imagem_url: null,
        },
      ],
    });
    await expect(
      pedidoContext.cadastrarRefeicao({
        nome: 'Nova refeição',
        descricao: 'Descrição',
        categoria: 'principal',
        preco: 12,
      })
    ).resolves.toBeDefined();

    banco.definir('SELECT id FROM refeicoes WHERE id <> $1', { rows: [{ id: 'ref-03' }] });
    await expect(
      pedidoContext.editarRefeicao('ref-02', {
        nome: 'Duplicada',
        descricao: 'Descrição',
        categoria: 'principal',
        preco: 12,
      })
    ).rejects.toMatchObject({ code: 'REFEICAO_DUPLICADA' });
    await expect(pedidoContext.removerRefeicao('ref-02')).resolves.toBe(true);
    await expect(pedidoContext.criarCardapio({
      data: '2026-11-28',
      refeicao: 'jantar',
      itens: ['prato-01'],
      precos: { ALUNO: 11.5 },
    })).resolves.toMatchObject({ id: 'cardapio-2026-11-28-jantar' });
  });
});

describe('adaptador PostgreSQL — preparo (turnos, reservas e fila)', () => {
  it('mapeia turnos com vagas e cria turno com capacidade válida', async () => {
    banco.definir('FROM reservas', { rows: [{ turno_id: 'turno-01', total: 2 }] });
    const turnos = await preparoContext.listarTurnos('2026-11-28', 'almoço');
    expect(turnos[0]).toMatchObject({
      id: 'turno-01',
      data: '2026-11-28',
      capacidade: 10,
      vagasDisponiveis: 8,
    });
    await expect(
      preparoContext.criarTurno({
        data: '2026-11-28',
        refeicao: 'jantar',
        inicio: '18:00',
        fim: '20:00',
        capacidade: 0,
      })
    ).rejects.toMatchObject({ code: 'CAPACIDADE_INVALIDA' });
    banco.definir('INSERT INTO turnos', {
      rows: [
        {
          id: 'turno-02',
          data: '2026-11-28',
          refeicao: 'jantar',
          inicio: '18:00',
          fim: '20:00',
          capacidade: 5,
          criado_em: AGORA,
        },
      ],
    });
    await expect(
      preparoContext.criarTurno({
        data: '2026-11-28',
        refeicao: 'jantar',
        inicio: '18:00',
        fim: '20:00',
        capacidade: 5,
      })
    ).resolves.toMatchObject({ capacidade: 5 });
  });

  it('reserva porção, confirma/libera reservas e lê a fila mapeada', async () => {
    banco.definir('INSERT INTO reservas', {
      rows: [
        {
          id: 'res-01',
          pedido_id: 'cmd-db',
          turno_id: 'turno-01',
          estado: 'RESERVADA',
          expira_em: AGORA,
          correlation_id: 'corr-db',
          criado_em: AGORA,
        },
      ],
    });
    await expect(
      preparoContext.reservarPorcao({
        pedidoId: 'cmd-db',
        turnoId: 'turno-01',
        correlationId: 'corr-db',
      })
    ).resolves.toMatchObject({ ok: true, reserva: { id: 'res-01', estado: 'RESERVADA' } });
    expect(await preparoContext.liberarReserva('cmd-db')).toBe(true);
    expect(await preparoContext.confirmarReserva('cmd-db')).toBe(true);
    expect(await preparoContext.obterReserva('cmd-db')).toBeUndefined();
    expect(await preparoContext.obterTurno('turno-01')).toMatchObject({ id: 'turno-01' });
    expect(await preparoContext.obterPedido('prep-01')).toBeUndefined();
    expect(await preparoContext.listarFila()).toEqual([]);
  });
});

describe('adaptador PostgreSQL — máquina de estados da SAGA', () => {
  it('grava, lê e lista execuções pendentes mapeadas do banco', async () => {
    await initSagaPedidoStore();
    await gravarSagaPedido({
      pedidoId: 'cmd-db',
      correlationId: 'SAGA-DB-1',
      estado: 'AGUARDANDO',
      passoAtual: 'Pagamento',
      tentativas: 1,
      payload: payloadSaga,
      criadoEm: AGORA,
      atualizadoEm: AGORA,
    });
    expect(banco.consultas.some((sql) => sql.includes('INSERT INTO saga_pedido'))).toBe(true);

    banco.definir('FROM saga_pedido WHERE correlation_id = $1', { rows: [sagaRow] });
    await expect(obterSagaPedido('SAGA-DB-1')).resolves.toMatchObject({
      pedidoId: 'cmd-db',
      correlationId: 'SAGA-DB-1',
      tentativas: 1,
      passoAtual: 'Pagamento',
    });
    banco.definir('FROM saga_pedido WHERE estado <> ALL', { rows: [sagaRow] });
    await expect(listarSagasPendentes()).resolves.toHaveLength(1);
  });
});
