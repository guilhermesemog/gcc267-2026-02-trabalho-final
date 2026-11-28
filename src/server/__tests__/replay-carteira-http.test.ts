import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pagamentoContext } from '../contexts/pagamento';
import {
  criarApp,
  inicializarContextos,
  type ServiceRole,
} from '../http/app';

// BR-07/ADR-015 — RBAC do endpoint de replay pelo entry point de produção `criarApp()`.
// O mesmo app é montado por services/nucleo.ts e services/pagamento.ts.

const SENHA = 'Replay123!';
const ALUNO = 'ana.clara@estudante.ufla.br';
const GESTOR = 'gestor@ru.ufla.br';
const PERFIS = ['nucleo', 'pagamento'] as const;

async function request(
  base: string,
  metodo: string,
  caminho: string,
  token?: string,
  corpo?: unknown
): Promise<{ status: number; body: unknown }> {
  const resposta = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}),
  });
  const texto = await resposta.text();
  return { status: resposta.status, body: texto ? JSON.parse(texto) : null };
}

async function token(base: string, email: string): Promise<string> {
  await request(base, 'POST', '/api/auth/claim-password', undefined, {
    email,
    senha: SENHA,
  });
  const login = await request(base, 'POST', '/api/auth/login', undefined, {
    email,
    senha: SENHA,
  });
  expect(login.status).toBe(200);
  return (login.body as { token: string }).token;
}

describe('POST /api/pagamento/carteira/:usuarioId/reconstruir', () => {
  const servidores: Partial<Record<ServiceRole, Server>> = {};
  const bases: Partial<Record<ServiceRole, string>> = {};
  let tokens: { aluno: string; gestor: string };

  beforeAll(async () => {
    await inicializarContextos();
    for (const papel of PERFIS) {
      const app = await criarApp({ role: papel, withFrontend: false });
      const ouvindo = await new Promise<Server>((resolve) => {
        const instancia = app.listen(0, '127.0.0.1', () => resolve(instancia));
      });
      const endereco = ouvindo.address();
      if (!endereco || typeof endereco === 'string') throw new Error('Porta de teste indisponível.');
      servidores[papel] = ouvindo;
      bases[papel] = `http://127.0.0.1:${endereco.port}`;
    }
    tokens = {
      aluno: await token(bases.nucleo!, ALUNO),
      gestor: await token(bases.nucleo!, GESTOR),
    };
  });

  afterAll(async () => {
    await Promise.all(
      PERFIS.map(
        (papel) =>
          new Promise<void>((resolve, reject) => {
            const servidor = servidores[papel];
            if (!servidor) return resolve();
            servidor.close((err) => (err ? reject(err) : resolve()));
          })
      )
    );
  });

  it('exige autenticação e papel de gestão (401/403/200) nos perfis núcleo e pagamento', async () => {
    for (const papel of PERFIS) {
      const caminho = '/api/pagamento/carteira/aluno-01/reconstruir';

      const semToken = await request(bases[papel]!, 'POST', caminho);
      expect(semToken.status, `${papel}: sem token`).toBe(401);

      const semPermissao = await request(bases[papel]!, 'POST', caminho, tokens.aluno);
      expect(semPermissao.status, `${papel}: aluno`).toBe(403);

      const autorizado = await request(bases[papel]!, 'POST', caminho, tokens.gestor);
      expect(autorizado.status, `${papel}: gestor`).toBe(200);
      expect(autorizado.body).toMatchObject({
        usuarioId: 'aluno-01',
        saldo: (await pagamentoContext.obterCarteira('aluno-01'))?.perfil.saldo,
        eventosReplayados: expect.any(Number),
        snapshotEventoId: expect.any(String),
      });
    }
  });

  it('mantém o extrato intacto após o replay via API nos dois perfis', async () => {
    for (const papel of PERFIS) {
      const antes = (await pagamentoContext.obterCarteira('aluno-01'))!.transacoes.map(
        (t) => t.id
      );
      const resposta = await request(
        bases[papel]!,
        'POST',
        '/api/pagamento/carteira/aluno-01/reconstruir',
        tokens.gestor
      );
      expect(resposta.status, `${papel}: replay`).toBe(200);
      const depois = (await pagamentoContext.obterCarteira('aluno-01'))!.transacoes.map(
        (t) => t.id
      );
      expect(depois, `${papel}: extrato`).toEqual(antes);
    }
  });

  it('devolve 404 para carteira inexistente mesmo com papel de gestão nos dois perfis', async () => {
    for (const papel of PERFIS) {
      const resposta = await request(
        bases[papel]!,
        'POST',
        '/api/pagamento/carteira/usuario-inexistente/reconstruir',
        tokens.gestor
      );
      expect(resposta.status, `${papel}: inexistente`).toBe(404);
    }
  });
});
