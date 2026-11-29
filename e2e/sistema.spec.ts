import { expect, test } from '@playwright/test';

const SENHA = 'E2E123!';
const GESTOR = 'gestor@ru.ufla.br';
const ALUNO = 'ana.clara@estudante.ufla.br';
const COZINHA = 'cozinha@ru.ufla.br';
const DOCENTE = 'carlos.eduardo@ufla.br';

const nav = (page: import('@playwright/test').Page) =>
  page.getByRole('navigation', { name: 'Navegação do sistema' });

async function entrar(
  page: import('@playwright/test').Page,
  request: import('@playwright/test').APIRequestContext,
  email: string
) {
  await request.post('/api/auth/claim-password', {
    data: { email, senha: SENHA },
  });
  await page.goto('/');
  await page.getByRole('button', { name: new RegExp(email.replace(/\./g, '\\.')) }).click();
  await page.locator('#login-senha').fill(SENHA);
  const confirmar = page.locator('#login-confirmar-senha');
  if (await confirmar.count()) await confirmar.fill(SENHA);
  await page.getByRole('button', { name: /Entrar|Salvar senha e entrar/ }).last().click();
  await expect(nav(page)).toBeVisible();
}

async function fazerPedidoNaTela(page: import('@playwright/test').Page) {
  await page.getByRole('button', { name: 'Adicionar' }).first().click();
  await page.getByRole('button', { name: 'Fazer Pedido' }).click();
}

async function tokenApi(
  request: import('@playwright/test').APIRequestContext,
  email: string
) {
  const res = await request.post('/api/auth/login', { data: { email, senha: SENHA } });
  expect(res.ok()).toBeTruthy();
  return (await res.json()).token as string;
}

test.describe.serial('RU Digital — fluxo ponta a ponta', () => {
  test('primeiro acesso do gestor e sessão sobrevive a recarregar a página', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: new RegExp(GESTOR.replace(/\./g, '\\.')) }).click();
    await page.locator('#login-senha').fill(SENHA);
    await page.locator('#login-confirmar-senha').fill(SENHA);
    await page.getByRole('button', { name: 'Salvar senha e entrar' }).click();

    await expect(nav(page)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Comandas & SAGA' })).toBeVisible();

    // Regressão do bug encontrado na revisão manual: o token era apenas em memória.
    await page.reload();
    await expect(nav(page)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Comandas & SAGA' })).toBeVisible();
  });

  test('aluno faz pedido e consulta o código de retirada em Meus Pedidos', async ({
    page,
    request,
  }) => {
    await entrar(page, request, ALUNO);
    await fazerPedidoNaTela(page);

    await page.getByRole('button', { name: 'Meus Pedidos' }).click();
    await expect(page.getByText(/RET-[0-9A-F]{8}/).first()).toBeVisible();
    await expect(nav(page)).toBeVisible();
  });

  test('gestão simula falha no pagamento e a comanda é compensada', async ({ page, request }) => {
    await entrar(page, request, GESTOR);
    await page.getByRole('button', { name: 'Comandas & SAGA' }).click();
    await page.getByRole('button', { name: 'Simular indisponibilidade' }).click();
    await expect(page.getByRole('button', { name: 'Restaurar serviço' })).toBeVisible();

    await page.getByRole('button', { name: 'Sair da conta' }).click();
    await entrar(page, request, ALUNO);
    await fazerPedidoNaTela(page);
    await expect(page.getByText(/compensada/i).first()).toBeVisible();

    await page.getByRole('button', { name: 'Sair da conta' }).click();
    await entrar(page, request, GESTOR);
    await page.getByRole('button', { name: 'Comandas & SAGA' }).click();
    await page.getByRole('button', { name: 'Restaurar serviço' }).click();
    await expect(page.getByRole('button', { name: 'Simular indisponibilidade' })).toBeVisible();
  });

  test('cozinha avança o preparo, balcão retira e BFF reconstrói o read model', async ({
    page,
    request,
  }) => {
    await entrar(page, request, COZINHA);
    await expect(nav(page)).toBeVisible();

    const token = await tokenApi(request, COZINHA);
    const headers = { Authorization: `Bearer ${token}` };
    const filaRes = await request.get('/api/preparo/fila', { headers });
    expect(filaRes.ok()).toBeTruthy();
    const fila = (await filaRes.json()).fila as Array<{
      id: string;
      status: string;
      codigoRetirada?: string;
    }>;
    const item = fila.find((p) => p.codigoRetirada);
    expect(item).toBeTruthy();

    await request.patch(`/api/preparo/fila/${item!.id}/status`, {
      headers,
      data: { status: 'em_preparo' },
    });
    await request.patch(`/api/preparo/fila/${item!.id}/status`, {
      headers,
      data: { status: 'pronto' },
    });
    const retirada = await request.post('/api/preparo/balcao/retirada', {
      headers,
      data: { codigo: item!.codigoRetirada },
    });
    expect(retirada.ok()).toBeTruthy();
    const duplicada = await request.post('/api/preparo/balcao/retirada', {
      headers,
      data: { codigo: item!.codigoRetirada },
    });
    expect(duplicada.status()).toBe(409);

    const gestorToken = await tokenApi(request, GESTOR);
    const replay = await request.post('/api/bff/reconstruir', {
      headers: { Authorization: `Bearer ${gestorToken}` },
    });
    expect(replay.ok()).toBeTruthy();
    expect(((await replay.json()) as { eventosProcessados: number }).eventosProcessados).toBeGreaterThan(0);
  });

  test('health checks separados e BFF degradado sem 500 com Pagamento indisponível', async ({
    request,
  }) => {
    const vivo = await request.get('/health/live');
    expect(vivo.status()).toBe(200);
    expect((await vivo.json()) as { status: string }).toMatchObject({ status: 'ok' });

    const pronto = await request.get('/health/ready');
    expect(pronto.status()).toBe(200);
    const prontoJson = (await pronto.json()) as {
      contexts: Record<string, { status: string }>;
    };
    for (const contexto of ['pedido', 'pagamento', 'preparo']) {
      expect(prontoJson.contexts[contexto].status).toBe('up');
    }

    // Compatibilidade: /api/health continua respondendo como antes.
    expect((await request.get('/api/health')).ok()).toBeTruthy();

    const gestorToken = await tokenApi(request, GESTOR);
    const headersGestor = { Authorization: `Bearer ${gestorToken}` };
    await request.post('/api/pagamento/simulacao-falha', {
      headers: headersGestor,
      data: { indisponivel: true },
    });

    try {
      const degradado = await request.get('/health/ready');
      expect(degradado.status()).toBe(503);
      const degradadoJson = (await degradado.json()) as {
        contexts: Record<string, { status: string }>;
      };
      expect(degradadoJson.contexts.pagamento.status).toBe('degraded');
      expect(degradadoJson.contexts.pedido.status).toBe('up');

      const alunoToken = await tokenApi(request, ALUNO);
      const bff = await request.get('/api/bff/meus-pedidos', {
        headers: { Authorization: `Bearer ${alunoToken}` },
      });
      expect(bff.status()).toBe(200);
      expect((await bff.json()) as { degradado: boolean; pedidos: unknown[] }).toMatchObject({
        degradado: true,
      });
    } finally {
      await request.post('/api/pagamento/simulacao-falha', {
        headers: headersGestor,
        data: { indisponivel: false },
      });
    }
  });

  test('retomada de SAGA sob demanda exige papel de gestão', async ({ request }) => {
    const semToken = await request.post('/api/saga/retomar');
    expect(semToken.status()).toBe(401);

    const alunoToken = await tokenApi(request, ALUNO);
    const semPermissao = await request.post('/api/saga/retomar', {
      headers: { Authorization: `Bearer ${alunoToken}` },
    });
    expect(semPermissao.status()).toBe(403);

    const gestorToken = await tokenApi(request, GESTOR);
    const retomada = await request.post('/api/saga/retomar', {
      headers: { Authorization: `Bearer ${gestorToken}` },
    });
    expect(retomada.ok()).toBeTruthy();
    const corpo = (await retomada.json()) as {
      ok: boolean;
      encontradas: number;
      concluidas: number;
      compensadas: number;
    };
    expect(corpo.ok).toBe(true);
    expect(corpo.encontradas).toBeGreaterThanOrEqual(0);
    expect(corpo.concluidas).toBeGreaterThanOrEqual(0);
    expect(corpo.compensadas).toBeGreaterThanOrEqual(0);
  });

  test('API interna de Pagamento cobra e estorna com idempotência (BR-11)', async ({ request }) => {
    await request.post('/api/auth/claim-password', {
      data: { email: DOCENTE, senha: SENHA },
    });
    const token = await tokenApi(request, DOCENTE);
    const headers = { Authorization: `Bearer ${token}` };
    const carteira = await request.get('/api/pagamento/carteira', { headers });
    expect(carteira.ok()).toBeTruthy();
    const saldoInicial = ((await carteira.json()) as { perfil: { saldo: number } }).perfil.saldo;

    const chave = `BR11-E2E-${Date.now()}`;
    const entrada = {
      usuarioId: 'docente-01',
      codigoPedido: `RU-${chave}`,
      paymentAttemptId: chave,
      valor: 1,
      correlationId: `E2E-${chave}`,
    };
    const primeira = await request.post('/internal/pagamento/cobrar', { data: entrada });
    expect(primeira.ok()).toBeTruthy();
    expect((await primeira.json()) as { ok: boolean }).toMatchObject({ ok: true });

    const repetida = await request.post('/internal/pagamento/cobrar', { data: entrada });
    expect(repetida.ok()).toBeTruthy();
    expect((await repetida.json()) as { idempotente?: boolean }).toMatchObject({
      idempotente: true,
    });

    const estorno = { ...entrada, motivo: 'Estorno E2E BR-11' };
    const primeiroEstorno = await request.post('/internal/pagamento/estornar', {
      data: estorno,
    });
    expect(primeiroEstorno.ok()).toBeTruthy();
    const segundoEstorno = await request.post('/internal/pagamento/estornar', {
      data: estorno,
    });
    expect(segundoEstorno.ok()).toBeTruthy();
    expect(await segundoEstorno.json()).toEqual(await primeiroEstorno.json());

    const carteiraFinal = await request.get('/api/pagamento/carteira', { headers });
    expect(
      ((await carteiraFinal.json()) as { perfil: { saldo: number } }).perfil.saldo
    ).toBe(saldoInicial);
  });
});
