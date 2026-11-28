import { afterEach, describe, expect, it, vi } from 'vitest';
import { CategoriaComensal, derivarCategoriaComensal, RefeicaoCardapio } from '../../types/ru';
import { pagamentoContext } from '../contexts/pagamento';
import { executarComContextoPedido, pedidoContext } from '../contexts/pedido';
import { preparoContext } from '../contexts/preparo';
import { executarFazerPedidoSaga } from '../saga/fazerPedidoSaga';

// BR-02 / ADR-012: cardápio por data+refeição e preço explícito por categoria do comensal.
// Serviços externos (Pagamento/Preparo) são observados por spies; nenhuma rede é utilizada.

const hoje = () => new Date().toISOString().slice(0, 10);
const dataFutura = (offset = 7) =>
  new Date(Date.now() + offset * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

async function criarUsuario(vinculo: string, saldo = 100): Promise<string> {
  const id = `cat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  await pagamentoContext.criarCarteiraUsuario({
    id,
    nome: `Comensal ${vinculo.split(' ')[0]}`,
    vinculo,
    unidade: 'RU',
  });
  if (saldo > 0) {
    await pagamentoContext.recarregarCarteira(id, saldo);
  }
  return id;
}

/** A rota HTTP é quem informa vínculo/data/refeição ao contexto Pedido; no teste, simulamos isso. */
async function executarPedido(input: {
  usuarioId: string;
  vinculo: string;
  itens: Array<{ refeicaoId: string; quantidade: number }>;
  data?: string;
  refeicao?: RefeicaoCardapio;
  turnoId?: string;
}) {
  return executarComContextoPedido(
    { vinculo: input.vinculo, data: input.data, refeicao: input.refeicao },
    () =>
      executarFazerPedidoSaga({
        usuarioId: input.usuarioId,
        itens: input.itens,
        turnoId: input.turnoId,
      })
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ADR-012 — categoria derivada do vínculo', () => {
  it('deriva ALUNO, SERVIDOR e VISITANTE de forma determinística e case-insensitive', () => {
    expect(derivarCategoriaComensal('Discente · Ciência da Computação')).toBe('ALUNO');
    expect(derivarCategoriaComensal('  dIscEnTe · UFLA ')).toBe('ALUNO');
    expect(derivarCategoriaComensal('Docente · DCC / UFLA')).toBe('SERVIDOR');
    expect(derivarCategoriaComensal('Técnico Administrativo · PRAEC')).toBe('SERVIDOR');
    expect(derivarCategoriaComensal('tÉcNiCo administrativo')).toBe('SERVIDOR');
    expect(derivarCategoriaComensal('Visitante')).toBe('VISITANTE');
    expect(derivarCategoriaComensal('Coordenação e Auditoria · PRAEC')).toBe('VISITANTE');
  });
});

describe('cardápio por data e refeição', () => {
  it('cadastra prato, monta cardápio de uma data/refeição e filtra a consulta', async () => {
    const prato = await pedidoContext.cadastrarPrato({
      nome: `Prato do cardápio ${Date.now()}`,
      descricao: 'Preparação exclusiva do teste BR-02.',
      categoria: 'principal',
      calorias: 520,
    });
    expect(prato).toMatchObject({ nome: prato.nome, disponivel: true });

    const data = dataFutura(11);
    const cardapio = await pedidoContext.criarCardapio({
      data,
      refeicao: 'jantar',
      itens: [prato.id],
      precos: { ALUNO: 20, SERVIDOR: 25, VISITANTE: 30 },
    });
    expect(cardapio).toMatchObject({ data, refeicao: 'jantar' });

    const itens = await pedidoContext.listarCardapio({ data, refeicao: 'jantar' });
    expect(itens.map((item) => item.id)).toEqual([prato.id]);
    expect(itens[0].precos).toMatchObject({ ALUNO: 20, SERVIDOR: 25, VISITANTE: 30 });

    expect(await pedidoContext.listarCardapio({ data, refeicao: 'almoço' })).toEqual([]);
    expect(await pedidoContext.listarCardapio({ data: dataFutura(12), refeicao: 'jantar' })).toEqual(
      []
    );
    // Compatibilidade: sem filtro, o cardápio do dia continua disponível para a UI atual.
    expect((await pedidoContext.listarCardapio()).length).toBeGreaterThan(0);
    expect(hoje()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('cobra preço diferente para aluno, servidor e visitante', async () => {
    const prato = await pedidoContext.cadastrarPrato({
      nome: `Prato precificado ${Date.now()}`,
      descricao: 'Cardápio com três preços distintos.',
      categoria: 'principal',
    });
    const data = dataFutura(13);
    await pedidoContext.criarCardapio({
      data,
      refeicao: 'almoço',
      itens: [prato.id],
      precos: { ALUNO: 11.5, SERVIDOR: 15.75, VISITANTE: 22.4 },
    });

    const casos: Array<[CategoriaComensal, number]> = [
      ['ALUNO', 11.5],
      ['SERVIDOR', 15.75],
      ['VISITANTE', 22.4],
    ];
    for (const [categoriaComensal, preco] of casos) {
      const { itens, total } = await pedidoContext.montarItensComanda(
        [{ refeicaoId: prato.id, quantidade: 2 }],
        { categoriaComensal, data, refeicao: 'almoço' }
      );
      expect(itens[0].precoUnitario).toBe(preco);
      expect(itens[0].subtotal).toBe(Number((preco * 2).toFixed(2)));
      expect(total).toBe(Number((preco * 2).toFixed(2)));
    }
  });

  it('recusa item fora da data/refeição e item indisponível', async () => {
    const prato = await pedidoContext.cadastrarPrato({
      nome: `Prato restrito ${Date.now()}`,
      descricao: 'Disponível apenas em uma data específica.',
      categoria: 'vegetariano',
    });
    const data = dataFutura(17);
    await pedidoContext.criarCardapio({
      data,
      refeicao: 'jantar',
      itens: [prato.id],
      precos: { ALUNO: 10 },
    });

    await expect(
      pedidoContext.montarItensComanda([{ refeicaoId: prato.id, quantidade: 1 }], {
        categoriaComensal: 'ALUNO',
        data: hoje(),
        refeicao: 'almoço',
      })
    ).rejects.toMatchObject({ code: 'ITEM_FORA_DO_CARDAPIO', status: 409 });

    try {
      await pedidoContext.alternarDisponibilidade(prato.id);
      await expect(
        pedidoContext.montarItensComanda([{ refeicaoId: prato.id, quantidade: 1 }], {
          categoriaComensal: 'ALUNO',
          data,
          refeicao: 'jantar',
        })
      ).rejects.toMatchObject({ code: 'ITEM_INDISPONIVEL', status: 409 });
    } finally {
      await pedidoContext.alternarDisponibilidade(prato.id);
    }
  });
});

describe('SAGA — precificação e recusa antes de reservar/cobrar', () => {
  it('usa a categoria do vínculo e cobra o preço da categoria no pedido', async () => {
    const prato = await pedidoContext.cadastrarPrato({
      nome: `Prato SAGA ${Date.now()}`,
      descricao: 'Preços distintos por categoria.',
      categoria: 'principal',
    });
    const data = dataFutura(19);
    await pedidoContext.criarCardapio({
      data,
      refeicao: 'almoço',
      itens: [prato.id],
      precos: { ALUNO: 10, SERVIDOR: 14, VISITANTE: 18 },
    });
    const turno = await preparoContext.criarTurno({
      data,
      refeicao: 'almoço',
      inicio: '13:00',
      fim: '13:30',
      capacidade: 5,
    });
    const aluno = await criarUsuario('Discente · UFLA');
    const servidor = await criarUsuario('Docente · DCC / UFLA');
    const visitante = await criarUsuario('Visitante');

    const casos: Array<[string, string, number]> = [
      [aluno, 'Discente · UFLA', 10],
      [servidor, 'Docente · DCC / UFLA', 14],
      [visitante, 'Visitante', 18],
    ];
    for (const [usuarioId, vinculo, valor] of casos) {
      const resultado = await executarPedido({
        usuarioId,
        vinculo,
        itens: [{ refeicaoId: prato.id, quantidade: 1 }],
        data,
        refeicao: 'almoço',
        turnoId: turno.id,
      });
      expect(resultado.ok).toBe(true);
      if (!resultado.ok) continue;
      expect(resultado.comanda.total).toBe(valor);
      expect(resultado.comanda.itens[0].precoUnitario).toBe(valor);
      expect((await pagamentoContext.obterCarteira(usuarioId))?.perfil.saldo).toBe(100 - valor);
    }
  });

  it('sem preço para a categoria recusa antes de reservar e cobrar', async () => {
    const prato = await pedidoContext.cadastrarPrato({
      nome: `Prato sem preço ${Date.now()}`,
      descricao: 'Somente o preço de aluno foi cadastrado.',
      categoria: 'principal',
    });
    const data = dataFutura(23);
    await pedidoContext.criarCardapio({
      data,
      refeicao: 'jantar',
      itens: [prato.id],
      precos: { ALUNO: 10 },
    });
    const turno = await preparoContext.criarTurno({
      data,
      refeicao: 'jantar',
      inicio: '19:00',
      fim: '19:30',
      capacidade: 5,
    });
    const servidor = await criarUsuario('Técnico Administrativo · PRAEC');
    const cobrarSpy = vi.spyOn(pagamentoContext, 'cobrarPedido');
    const reservarSpy = vi.spyOn(preparoContext, 'reservarPorcao');

    await expect(
      executarPedido({
        usuarioId: servidor,
        vinculo: 'Técnico Administrativo · PRAEC',
        itens: [{ refeicaoId: prato.id, quantidade: 1 }],
        data,
        refeicao: 'jantar',
        turnoId: turno.id,
      })
    ).rejects.toMatchObject({ code: 'PRECO_NAO_CADASTRADO', status: 422 });

    expect(cobrarSpy).not.toHaveBeenCalled();
    expect(reservarSpy).not.toHaveBeenCalled();
    expect((await pagamentoContext.obterCarteira(servidor))?.perfil.saldo).toBe(100);
    expect((await pedidoContext.listarComandas()).some((c) => c.usuarioId === servidor)).toBe(
      false
    );
  });

  it('item fora da data/refeição do turno é recusado sem cobrança nem reserva', async () => {
    const prato = await pedidoContext.cadastrarPrato({
      nome: `Prato de outra data ${Date.now()}`,
      descricao: 'Cardápio de data diferente do turno.',
      categoria: 'sobremesa',
    });
    const dataCardapio = dataFutura(29);
    const dataTurno = dataFutura(30);
    await pedidoContext.criarCardapio({
      data: dataCardapio,
      refeicao: 'almoço',
      itens: [prato.id],
      precos: { ALUNO: 8 },
    });
    const turno = await preparoContext.criarTurno({
      data: dataTurno,
      refeicao: 'almoço',
      inicio: '13:00',
      fim: '13:30',
      capacidade: 5,
    });
    const aluno = await criarUsuario('Discente · UFLA');
    const cobrarSpy = vi.spyOn(pagamentoContext, 'cobrarPedido');
    const reservarSpy = vi.spyOn(preparoContext, 'reservarPorcao');

    await expect(
      executarPedido({
        usuarioId: aluno,
        vinculo: 'Discente · UFLA',
        itens: [{ refeicaoId: prato.id, quantidade: 1 }],
        data: dataTurno,
        refeicao: 'almoço',
        turnoId: turno.id,
      })
    ).rejects.toMatchObject({ code: 'ITEM_FORA_DO_CARDAPIO', status: 409 });

    expect(cobrarSpy).not.toHaveBeenCalled();
    expect(reservarSpy).not.toHaveBeenCalled();
    expect((await pagamentoContext.obterCarteira(aluno))?.perfil.saldo).toBe(100);
    expect((await pedidoContext.listarComandas()).some((c) => c.usuarioId === aluno)).toBe(false);
  });
});
