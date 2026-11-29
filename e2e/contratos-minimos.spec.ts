import { expect, test, type APIRequestContext } from '@playwright/test';

// BR-10 / ADR-017: os quatro aliases da spec reduzida funcionam sem login, usando
// o cabeçalho comensalId. O comensal docente-01 não é usado pelas outras suítes E2E.

const COMENSAL = 'docente-01';
const EMAIL_DOCENTE = 'carlos.eduardo@ufla.br';
const SENHA = 'E2E123!';

async function token(request: APIRequestContext, email: string): Promise<string> {
  await request.post('/api/auth/claim-password', { data: { email, senha: SENHA } });
  const login = await request.post('/api/auth/login', { data: { email, senha: SENHA } });
  expect(login.ok()).toBeTruthy();
  return (await login.json()).token as string;
}

async function falha(
  request: APIRequestContext,
  modo: 'normal' | 'recusar' | 'timeout'
) {
  const resposta = await request.post('/admin/gateway/falha', { data: { modo } });
  expect(resposta.ok()).toBeTruthy();
  expect((await resposta.json()).modo).toBe(modo);
}

async function fazerPedido(request: APIRequestContext) {
  const resposta = await request.post('/pedidos', {
    headers: { comensalId: COMENSAL },
    data: {},
  });
  expect(resposta.status()).toBe(202);
  const pedidoId = (await resposta.json()).pedidoId as string;
  expect(pedidoId).toBeTruthy();
  return pedidoId;
}

test.describe.serial('RU Digital — contratos mínimos da spec reduzida', () => {
  test('pedido assíncrono, leitura agregada e fila da cozinha sem autenticação', async ({
    request,
  }) => {
    await falha(request, 'normal');
    const pedidoId = await fazerPedido(request);

    const meus = await request.get('/bff/meus-pedidos', {
      headers: { comensalId: COMENSAL },
    });
    expect(meus.status()).toBe(200);
    const pedidos = (await meus.json()).pedidos as Array<{
      pedidoId: string;
      statusPedido: string;
    }>;
    const alvo = pedidos.find((p) => p.pedidoId === pedidoId);
    expect(alvo?.statusPedido).toBe('CONFIRMADO');

    const fila = await request.get('/cozinha/fila');
    expect(fila.status()).toBe(200);
    const itens = (await fila.json()).fila as Array<{ comandaId: string }>;
    expect(itens.some((item) => item.comandaId === pedidoId)).toBe(true);
  });

  test('modo recusar compensa a SAGA e não cobra o comensal', async ({ request }) => {
    const bearer = `Bearer ${await token(request, EMAIL_DOCENTE)}`;
    const carteiraAntes = await request.get('/api/pagamento/carteira', {
      headers: { Authorization: bearer },
    });
    expect(carteiraAntes.ok()).toBeTruthy();
    const saldoAntes = (await carteiraAntes.json()).perfil.saldo as number;

    try {
      await falha(request, 'recusar');
      const pedidoId = await fazerPedido(request);

      const meus = await request.get('/bff/meus-pedidos', {
        headers: { comensalId: COMENSAL },
      });
      const pedidos = (await meus.json()).pedidos as Array<{
        pedidoId: string;
        statusPedido: string;
        statusPagamento?: string;
        statusPreparo?: string;
      }>;
      const alvo = pedidos.find((p) => p.pedidoId === pedidoId);
      expect(alvo?.statusPedido).toBe('CANCELADO');
      expect(alvo?.statusPagamento).toBe('RECUSADO');
      expect(alvo?.statusPreparo).toBe('liberado');

      const fila = await request.get('/cozinha/fila');
      const itens = (await fila.json()).fila as Array<{ comandaId: string }>;
      expect(itens.some((item) => item.comandaId === pedidoId)).toBe(false);
    } finally {
      await falha(request, 'normal');
    }

    const carteiraDepois = await request.get('/api/pagamento/carteira', {
      headers: { Authorization: bearer },
    });
    expect((await carteiraDepois.json()).perfil.saldo).toBe(saldoAntes);
  });
});
