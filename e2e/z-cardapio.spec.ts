import { expect, test, type APIRequestContext } from '@playwright/test';

// BR-02 / ADR-012 — cadastro administrativo, filtro por data/refeição e preço por categoria.
// Os serviços externos continuam simulados: Pagamento é a carteira local e Preparo usa turnos locais.

const SENHA = 'E2E123!';
const GESTOR = 'gestor@ru.ufla.br';
const ALUNO = 'ana.clara@estudante.ufla.br';
const DOCENTE = 'carlos.eduardo@ufla.br';

const sufixo = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
const dataUnica = (offset: number) =>
  new Date(Date.now() + offset * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

async function tokenApi(request: APIRequestContext, email: string): Promise<string> {
  await request.post('/api/auth/claim-password', { data: { email, senha: SENHA } });
  const res = await request.post('/api/auth/login', { data: { email, senha: SENHA } });
  expect(res.ok()).toBeTruthy();
  return (await res.json()).token as string;
}

async function criarPratoGestor(
  request: APIRequestContext,
  token: string,
  nome: string
): Promise<string> {
  const res = await request.post('/api/pedido/cardapio/pratos', {
    headers: auth(token),
    data: { nome, descricao: 'Prato cadastrado pelo teste E2E de cardápio.', categoria: 'principal', calorias: 500 },
  });
  expect(res.status()).toBe(201);
  return ((await res.json()) as { prato: { id: string } }).prato.id;
}

test.describe.serial('RU Digital — BR-02 cardápio por data/refeição e categoria', () => {
  test('RBAC de gestão nos endpoints administrativos e filtro por data/refeição', async ({
    request,
  }) => {
    const alunoToken = await tokenApi(request, ALUNO);
    const gestorToken = await tokenApi(request, GESTOR);

    const pratoBody = {
      nome: `Prato RBAC ${sufixo}`,
      descricao: 'Prato usado para validar as permissões de gestão.',
      categoria: 'principal' as const,
      calorias: 500,
    };

    const criacaoAluno = await request.post('/api/pedido/cardapio/pratos', {
      headers: auth(alunoToken),
      data: pratoBody,
    });
    expect(criacaoAluno.status()).toBe(403);

    const criacaoGestor = await request.post('/api/pedido/cardapio/pratos', {
      headers: auth(gestorToken),
      data: pratoBody,
    });
    expect(criacaoGestor.status()).toBe(201);
    const pratoId = ((await criacaoGestor.json()) as { prato: { id: string } }).prato.id;

    const listaAluno = await request.get('/api/pedido/cardapio/pratos', {
      headers: auth(alunoToken),
    });
    expect(listaAluno.status()).toBe(403);
    const listaGestor = await request.get('/api/pedido/cardapio/pratos', {
      headers: auth(gestorToken),
    });
    expect(listaGestor.status()).toBe(200);
    expect(
      ((await listaGestor.json()) as { pratos: Array<{ id: string }> }).pratos.map((p) => p.id)
    ).toContain(pratoId);

    const data = dataUnica(41);
    const cardapioBody = {
      data,
      refeicao: 'jantar',
      itens: [pratoId],
      precos: { ALUNO: 10, SERVIDOR: 14, VISITANTE: 18 },
    };
    const montagemAluno = await request.post('/api/pedido/cardapio/montar', {
      headers: auth(alunoToken),
      data: cardapioBody,
    });
    expect(montagemAluno.status()).toBe(403);

    const montagemGestor = await request.post('/api/pedido/cardapio/montar', {
      headers: auth(gestorToken),
      data: cardapioBody,
    });
    expect(montagemGestor.status()).toBe(201);

    const filtrado = await request.get(`/api/pedido/cardapio?data=${data}&refeicao=jantar`, {
      headers: auth(alunoToken),
    });
    expect(filtrado.status()).toBe(200);
    const itens = ((await filtrado.json()) as { items: Array<{ id: string }> }).items;
    expect(itens.map((item) => item.id)).toEqual([pratoId]);

    const outraRefeicao = await request.get(`/api/pedido/cardapio?data=${data}&refeicao=almoço`, {
      headers: auth(alunoToken),
    });
    expect(((await outraRefeicao.json()) as { items: unknown[] }).items).toEqual([]);
  });

  test('preço por categoria, recusa sem cobrança/reserva e item fora da data', async ({
    request,
  }) => {
    const [alunoToken, docenteToken, gestorToken] = await Promise.all([
      tokenApi(request, ALUNO),
      tokenApi(request, DOCENTE),
      tokenApi(request, GESTOR),
    ]);

    const pratoId = await criarPratoGestor(request, gestorToken, `Prato preços ${sufixo}`);
    const data = dataUnica(43);
    const montagem = await request.post('/api/pedido/cardapio/montar', {
      headers: auth(gestorToken),
      data: {
        data,
        refeicao: 'almoço',
        itens: [pratoId],
        // Valores baixos: a carteira do aluno já foi debitada pelos testes de sistema.
        precos: { ALUNO: 5, SERVIDOR: 7, VISITANTE: 9 },
      },
    });
    expect(montagem.status()).toBe(201);

    const pedidoAluno = await request.post('/api/saga/fazer-pedido', {
      headers: auth(alunoToken),
      data: { itens: [{ refeicaoId: pratoId, quantidade: 1 }], data, refeicao: 'almoço' },
    });
    expect(pedidoAluno.status()).toBe(201);
    expect(((await pedidoAluno.json()) as { comanda: { total: number } }).comanda.total).toBe(5);

    const pedidoDocente = await request.post('/api/saga/fazer-pedido', {
      headers: auth(docenteToken),
      data: { itens: [{ refeicaoId: pratoId, quantidade: 1 }], data, refeicao: 'almoço' },
    });
    expect(pedidoDocente.status()).toBe(201);
    expect(((await pedidoDocente.json()) as { comanda: { total: number } }).comanda.total).toBe(7);

    const saldoAntes = (
      (await (await request.get('/api/pagamento/carteira', { headers: auth(docenteToken) })).json()) as {
        perfil: { saldo: number };
      }
    ).perfil.saldo;
    const comandasAntes = (
      (await (await request.get('/api/pedido/comandas', { headers: auth(gestorToken) })).json()) as {
        comandas: unknown[];
      }
    ).comandas.length;

    const dataSemPreco = dataUnica(47);
    const pratoSemPreco = await criarPratoGestor(
      request,
      gestorToken,
      `Prato sem preço ${sufixo}`
    );
    const montagemSemPreco = await request.post('/api/pedido/cardapio/montar', {
      headers: auth(gestorToken),
      data: {
        data: dataSemPreco,
        refeicao: 'jantar',
        itens: [pratoSemPreco],
        precos: { ALUNO: 10 },
      },
    });
    expect(montagemSemPreco.status()).toBe(201);

    const recusado = await request.post('/api/saga/fazer-pedido', {
      headers: auth(docenteToken),
      data: {
        itens: [{ refeicaoId: pratoSemPreco, quantidade: 1 }],
        data: dataSemPreco,
        refeicao: 'jantar',
      },
    });
    expect(recusado.status()).toBe(422);
    expect(((await recusado.json()) as { code: string }).code).toBe('PRECO_NAO_CADASTRADO');

    const saldoDepois = (
      (await (await request.get('/api/pagamento/carteira', { headers: auth(docenteToken) })).json()) as {
        perfil: { saldo: number };
      }
    ).perfil.saldo;
    const comandasDepois = (
      (await (await request.get('/api/pedido/comandas', { headers: auth(gestorToken) })).json()) as {
        comandas: unknown[];
      }
    ).comandas.length;
    expect(saldoDepois).toBe(saldoAntes);
    expect(comandasDepois).toBe(comandasAntes);

    const foraDaData = await request.post('/api/saga/fazer-pedido', {
      headers: auth(alunoToken),
      data: {
        itens: [{ refeicaoId: pratoId, quantidade: 1 }],
        data: dataUnica(53),
        refeicao: 'almoço',
      },
    });
    expect(foraDaData.status()).toBe(409);
    expect(((await foraDaData.json()) as { code: string }).code).toBe('ITEM_FORA_DO_CARDAPIO');

    const indisponibilizado = await request.patch(
      `/api/pedido/cardapio/${encodeURIComponent(pratoId)}/disponibilidade`,
      { headers: auth(gestorToken) }
    );
    expect(indisponibilizado.status()).toBe(200);
    try {
      const recusadoIndisponivel = await request.post('/api/saga/fazer-pedido', {
        headers: auth(alunoToken),
        data: { itens: [{ refeicaoId: pratoId, quantidade: 1 }], data, refeicao: 'almoço' },
      });
      expect(recusadoIndisponivel.status()).toBe(409);
      expect(((await recusadoIndisponivel.json()) as { code: string }).code).toBe(
        'ITEM_INDISPONIVEL'
      );
    } finally {
      await request.patch(`/api/pedido/cardapio/${encodeURIComponent(pratoId)}/disponibilidade`, {
        headers: auth(gestorToken),
      });
    }
  });
});
