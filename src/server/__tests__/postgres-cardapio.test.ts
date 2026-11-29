import { beforeAll, describe, expect, it } from 'vitest';
import { pagamentoContext } from '../contexts/pagamento';
import { executarComContextoPedido, pedidoContext } from '../contexts/pedido';
import { preparoContext } from '../contexts/preparo';
import { executarFazerPedidoSaga } from '../saga/fazerPedidoSaga';

const comBanco = Boolean(process.env.DATABASE_URL_PEDIDO);
const sufixo = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
const dataUnica = (offset: number) =>
  new Date(Date.now() + offset * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

async function criarUsuario(vinculo: string): Promise<string> {
  const id = `pg-cat-${sufixo}`;
  await pagamentoContext.criarCarteiraUsuario({ id, nome: 'Comensal PG', vinculo, unidade: 'RU' });
  await pagamentoContext.recarregarCarteira(id, 100);
  return id;
}

/** BR-02 no PostgreSQL: tabelas pratos/cardapios/cardapio_itens/precos e a regra de preço na SAGA. */
describe.skipIf(!comBanco)('BR-02 — cardápio e preço por categoria no PostgreSQL', () => {
  beforeAll(async () => {
    await Promise.all([
      pedidoContext.init(),
      pagamentoContext.init(),
      preparoContext.init(),
    ]);
  });

  it('seed idempotente preserva o cardápio do dia com preços para as três categorias', async () => {
    const itens = await pedidoContext.listarCardapio();
    expect(itens.length).toBeGreaterThan(0);
    const principal = itens.find((item) => item.id === 'ref-01');
    expect(principal?.precos).toMatchObject({ ALUNO: 11.5, SERVIDOR: 11.5, VISITANTE: 11.5 });

    // Uma segunda inicialização não duplica nem apaga os itens do dia.
    await pedidoContext.init();
    expect((await pedidoContext.listarCardapio()).length).toBe(itens.length);
  });

  it('filtra por data/refeição e aplica preço por categoria na montagem da comanda', async () => {
    const prato = await pedidoContext.cadastrarPrato({
      nome: `Prato PG ${sufixo}`,
      descricao: 'Validação SQL do modelo BR-02.',
      categoria: 'principal',
      calorias: 480,
    });
    const data = dataUnica(31);
    await pedidoContext.criarCardapio({
      data,
      refeicao: 'jantar',
      itens: [prato.id],
      precos: { ALUNO: 12, SERVIDOR: 17, VISITANTE: 21.5 },
    });

    const itens = await pedidoContext.listarCardapio({ data, refeicao: 'jantar' });
    expect(itens.map((item) => item.id)).toEqual([prato.id]);
    expect(await pedidoContext.listarCardapio({ data, refeicao: 'almoço' })).toEqual([]);

    const aluno = await pedidoContext.montarItensComanda(
      [{ refeicaoId: prato.id, quantidade: 1 }],
      { categoriaComensal: 'ALUNO', data, refeicao: 'jantar' }
    );
    const servidor = await pedidoContext.montarItensComanda(
      [{ refeicaoId: prato.id, quantidade: 1 }],
      { categoriaComensal: 'SERVIDOR', data, refeicao: 'jantar' }
    );
    expect(aluno.total).toBe(12);
    expect(servidor.total).toBe(17);

    await expect(
      pedidoContext.montarItensComanda([{ refeicaoId: prato.id, quantidade: 1 }], {
        categoriaComensal: 'ALUNO',
        data: dataUnica(32),
        refeicao: 'jantar',
      })
    ).rejects.toMatchObject({ code: 'ITEM_FORA_DO_CARDAPIO' });
  });

  it('categoria sem preço recusa antes de reservar e debitar', async () => {
    const prato = await pedidoContext.cadastrarPrato({
      nome: `Prato PG sem preço ${sufixo}`,
      descricao: 'Somente aluno possui preço.',
      categoria: 'sobremesa',
    });
    const data = dataUnica(37);
    await pedidoContext.criarCardapio({
      data,
      refeicao: 'almoço',
      itens: [prato.id],
      precos: { ALUNO: 9 },
    });
    const turno = await preparoContext.criarTurno({
      data,
      refeicao: 'almoço',
      inicio: '13:00',
      fim: '13:30',
      capacidade: 3,
    });
    const servidor = await criarUsuario('Docente · UFLA');

    await expect(
      executarComContextoPedido({ vinculo: 'Docente · UFLA', data, refeicao: 'almoço' }, () =>
        executarFazerPedidoSaga({
          usuarioId: servidor,
          itens: [{ refeicaoId: prato.id, quantidade: 1 }],
          turnoId: turno.id,
        })
      )
    ).rejects.toMatchObject({ code: 'PRECO_NAO_CADASTRADO', status: 422 });

    expect((await pagamentoContext.obterCarteira(servidor))?.perfil.saldo).toBe(100);
    expect((await preparoContext.listarTurnos()).find((t) => t.id === turno.id)?.vagasDisponiveis).toBe(3);
    expect((await pedidoContext.listarComandas()).some((c) => c.usuarioId === servidor)).toBe(false);
  });
});
