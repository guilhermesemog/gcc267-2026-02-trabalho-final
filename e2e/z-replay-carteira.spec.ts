import { expect, test, type APIRequestContext } from '@playwright/test';

// BR-07/ADR-015 — endpoint de replay do saldo exposto no servidor (porta isolada 3100).

const SENHA = 'E2E123!';
const ALUNO = 'ana.clara@estudante.ufla.br';
const GESTOR = 'gestor@ru.ufla.br';

async function tokenApi(request: APIRequestContext, email: string): Promise<string> {
  await request.post('/api/auth/claim-password', { data: { email, senha: SENHA } });
  const login = await request.post('/api/auth/login', { data: { email, senha: SENHA } });
  expect(login.ok()).toBeTruthy();
  return (await login.json()).token as string;
}

test.describe.serial('Replay do saldo da carteira', () => {
  test('replay exige sessão e papel de gestão', async ({ request }) => {
    const semToken = await request.post('/api/pagamento/carteira/aluno-01/reconstruir');
    expect(semToken.status()).toBe(401);

    const alunoToken = await tokenApi(request, ALUNO);
    const semPermissao = await request.post('/api/pagamento/carteira/aluno-01/reconstruir', {
      headers: { Authorization: `Bearer ${alunoToken}` },
    });
    expect(semPermissao.status()).toBe(403);

    const gestorToken = await tokenApi(request, GESTOR);
    const autorizado = await request.post('/api/pagamento/carteira/aluno-01/reconstruir', {
      headers: { Authorization: `Bearer ${gestorToken}` },
    });
    expect(autorizado.ok()).toBeTruthy();
    const corpo = (await autorizado.json()) as {
      usuarioId: string;
      saldo: number;
      eventosReplayados: number;
    };
    expect(corpo.usuarioId).toBe('aluno-01');
    expect(corpo.eventosReplayados).toBeGreaterThan(0);
    expect(corpo.saldo).toBe((await (await request.get('/api/pagamento/carteira', {
      headers: { Authorization: `Bearer ${alunoToken}` },
    })).json()).perfil.saldo);
  });

  test('replay preserva o extrato da carteira', async ({ request }) => {
    const alunoToken = await tokenApi(request, ALUNO);
    const gestorToken = await tokenApi(request, GESTOR);
    const antes = await request.get('/api/pagamento/carteira', {
      headers: { Authorization: `Bearer ${alunoToken}` },
    });
    const extratoAntes = ((await antes.json()) as { transacoes: Array<{ id: string }> }).transacoes;
    const replay = await request.post('/api/pagamento/carteira/aluno-01/reconstruir', {
      headers: { Authorization: `Bearer ${gestorToken}` },
    });
    expect(replay.ok()).toBeTruthy();
    const depois = await request.get('/api/pagamento/carteira', {
      headers: { Authorization: `Bearer ${alunoToken}` },
    });
    const extratoDepois = ((await depois.json()) as { transacoes: Array<{ id: string }> }).transacoes;
    expect(extratoDepois).toEqual(extratoAntes);
  });
});
