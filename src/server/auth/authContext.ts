import crypto from 'node:crypto';
import { ContaAcessoInfo, RoleUsuario, UsuarioAutenticado } from '../../types/ru';
import { pagamentoContext } from '../contexts/pagamento';
import { getContextPool, waitForPoolReady } from '../db/pools';

interface StoredAccount {
  id: string;
  nome: string;
  email: string;
  role: RoleUsuario;
  vinculo: string;
  unidade: string;
  passwordHash: string | null; // format: saltHex:hashHex
}

interface TokenPayload {
  jti: string;
  sub: string;
  role: RoleUsuario;
  exp: number;
}

const SESSION_SIGNING_KEY =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length > 0
    ? Buffer.from(process.env.SESSION_SECRET, 'utf8')
    : crypto.randomBytes(32);

const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const activeSessions = new Set<string>();
const accountsByEmail = new Map<string, StoredAccount>();
const accountsById = new Map<string, StoredAccount>();

const seedAccounts: StoredAccount[] = [
  {
    id: 'aluno-01',
    nome: 'Ana Clara Mendes',
    email: 'ana.clara@estudante.ufla.br',
    role: 'aluno',
    vinculo: 'Discente · Ciência da Computação',
    unidade: 'RU Campus Histórico',
    passwordHash: null,
  },
  {
    id: 'docente-01',
    nome: 'Prof. Carlos Eduardo',
    email: 'carlos.eduardo@ufla.br',
    role: 'aluno',
    vinculo: 'Docente · DCC / UFLA',
    unidade: 'RU Campus Histórico',
    passwordHash: null,
  },
  {
    id: 'servidor-01',
    nome: 'Marcos Vinícius',
    email: 'marcos.vinicius@ufla.br',
    role: 'aluno',
    vinculo: 'Técnico Administrativo · PRAEC',
    unidade: 'RU Campus Histórico',
    passwordHash: null,
  },
  {
    id: 'cozinha-01',
    nome: 'Equipe de Cozinha',
    email: 'cozinha@ru.ufla.br',
    role: 'cozinha',
    vinculo: 'Cozinha e Balcão · Turno Diário',
    unidade: 'RU Campus Histórico',
    passwordHash: null,
  },
  {
    id: 'gestor-01',
    nome: 'Gestão do RU',
    email: 'gestor@ru.ufla.br',
    role: 'gestao',
    vinculo: 'Coordenação e Auditoria · PRAEC',
    unidade: 'RU Campus Histórico',
    passwordHash: null,
  },
];

for (const acc of seedAccounts) {
  accountsByEmail.set(acc.email, acc);
  accountsById.set(acc.id, acc);
}

interface ContaRow {
  id: string;
  nome: string;
  email: string;
  role: RoleUsuario;
  vinculo: string;
  unidade: string;
  password_hash: string | null;
}

function mapConta(row: ContaRow): StoredAccount {
  return {
    id: row.id,
    nome: row.nome,
    email: row.email,
    role: row.role,
    vinculo: row.vinculo,
    unidade: row.unidade,
    passwordHash: row.password_hash,
  };
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPasswordHash(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, hashHex] = parts;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

function getEnvPasscodeForRole(role: RoleUsuario): string | null {
  if (role === 'cozinha') {
    const val = process.env.COZINHA_PASSCODE?.trim();
    return val ? val : null;
  }
  if (role === 'gestao') {
    const val = process.env.GESTOR_PASSCODE?.trim();
    return val ? val : null;
  }
  return null;
}

function verifyEnvPasscode(input: string, envPasscode: string): boolean {
  const a = crypto.createHash('sha256').update(input, 'utf8').digest();
  const b = crypto.createHash('sha256').update(envPasscode, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

function toPublicUser(acc: StoredAccount): UsuarioAutenticado {
  return {
    id: acc.id,
    nome: acc.nome,
    email: acc.email,
    role: acc.role,
    vinculo: acc.vinculo,
    unidade: acc.unidade,
  };
}

async function signSession(acc: StoredAccount): Promise<string> {
  const payload: TokenPayload = {
    jti: crypto.randomUUID(),
    sub: acc.id,
    role: acc.role,
    exp: Date.now() + SESSION_TTL_MS,
  };

  const pool = getContextPool('pedido');
  if (!pool) {
    activeSessions.add(payload.jti);
  } else {
    await pool.query(
      `INSERT INTO auth.sessoes (jti, usuario_id, expires_at) VALUES ($1, $2, $3)`,
      [payload.jti, acc.id, new Date(payload.exp).toISOString()]
    );
  }

  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${signature}`;
}

export const authContext = {
  async init(): Promise<void> {
    const pool = getContextPool('pedido');
    if (!pool) return;

    await waitForPoolReady(pool, 'pedido');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`CREATE SCHEMA IF NOT EXISTS auth;`);
      await client.query(`
        CREATE TABLE IF NOT EXISTS auth.contas (
          id TEXT PRIMARY KEY,
          nome TEXT NOT NULL,
          email TEXT NOT NULL UNIQUE,
          role TEXT NOT NULL,
          vinculo TEXT NOT NULL,
          unidade TEXT NOT NULL,
          password_hash TEXT,
          criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS auth.sessoes (
          jti TEXT PRIMARY KEY,
          usuario_id TEXT NOT NULL REFERENCES auth.contas(id) ON DELETE CASCADE,
          expires_at TIMESTAMPTZ NOT NULL
        );
      `);

      for (const acc of seedAccounts) {
        await client.query(
          `INSERT INTO auth.contas (id, nome, email, role, vinculo, unidade, password_hash)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (id) DO NOTHING`,
          [acc.id, acc.nome, acc.email, acc.role, acc.vinculo, acc.unidade, acc.passwordHash]
        );
      }
      await client.query(`DELETE FROM auth.sessoes WHERE expires_at < NOW()`);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  },

  async listarContasParaLogin(): Promise<ContaAcessoInfo[]> {
    const pool = getContextPool('pedido');
    const contas: StoredAccount[] = pool
      ? (
          await pool.query<ContaRow>(
            `SELECT id, nome, email, role, vinculo, unidade, password_hash
             FROM auth.contas
             ORDER BY criado_em ASC, id ASC`
          )
        ).rows.map(mapConta)
      : Array.from(accountsById.values());

    return contas.map((acc) => {
      const envPass = getEnvPasscodeForRole(acc.role);
      const gerenciadaPorAmbiente = Boolean(envPass);
      const precisaDefinirSenha = !gerenciadaPorAmbiente && !acc.passwordHash;
      return {
        id: acc.id,
        nome: acc.nome,
        email: acc.email,
        role: acc.role,
        vinculo: acc.vinculo,
        precisaDefinirSenha,
        gerenciadaPorAmbiente,
      };
    });
  },

  async login(
    emailInput: string,
    senhaInput: string
  ): Promise<{ token: string; usuario: UsuarioAutenticado }> {
    const email = emailInput.trim().toLowerCase();
    const pool = getContextPool('pedido');

    let acc: StoredAccount | undefined;
    if (!pool) {
      acc = accountsByEmail.get(email);
    } else {
      const res = await pool.query<ContaRow>(
        `SELECT id, nome, email, role, vinculo, unidade, password_hash
         FROM auth.contas
         WHERE LOWER(email) = $1`,
        [email]
      );
      acc = res.rows[0] ? mapConta(res.rows[0]) : undefined;
    }

    if (!acc) {
      throw new Error('E-mail ou senha inválidos.');
    }

    const envPass = getEnvPasscodeForRole(acc.role);
    if (envPass) {
      if (!verifyEnvPasscode(senhaInput, envPass)) {
        throw new Error('E-mail ou senha inválidos.');
      }
      return { token: await signSession(acc), usuario: toPublicUser(acc) };
    }

    if (!acc.passwordHash) {
      throw new Error('Esta conta ainda não definiu uma senha de acesso. Use o primeiro acesso.');
    }

    if (!verifyPasswordHash(senhaInput, acc.passwordHash)) {
      throw new Error('E-mail ou senha inválidos.');
    }

    return { token: await signSession(acc), usuario: toPublicUser(acc) };
  },

  async claimInitialPassword(
    emailInput: string,
    senhaInput: string
  ): Promise<{ token: string; usuario: UsuarioAutenticado }> {
    const email = emailInput.trim().toLowerCase();
    const pool = getContextPool('pedido');

    if (senhaInput.length < 4) {
      throw new Error('A senha deve ter pelo menos 4 caracteres.');
    }

    if (!pool) {
      const acc = accountsByEmail.get(email);
      if (!acc) {
        throw new Error('Conta não encontrada.');
      }
      if (getEnvPasscodeForRole(acc.role)) {
        throw new Error('Esta conta utiliza senha configurada no ambiente do servidor.');
      }
      if (acc.passwordHash) {
        throw new Error('Esta conta já possui senha definida. Faça login normalmente.');
      }
      acc.passwordHash = hashPassword(senhaInput);
      return { token: await signSession(acc), usuario: toPublicUser(acc) };
    }

    const client = await pool.connect();
    let updatedAcc: StoredAccount;
    try {
      await client.query('BEGIN');
      const res = await client.query<ContaRow>(
        `SELECT id, nome, email, role, vinculo, unidade, password_hash
         FROM auth.contas
         WHERE LOWER(email) = $1
         FOR UPDATE`,
        [email]
      );
      const row = res.rows[0];
      if (!row) {
        throw new Error('Conta não encontrada.');
      }
      const acc = mapConta(row);
      if (getEnvPasscodeForRole(acc.role)) {
        throw new Error('Esta conta utiliza senha configurada no ambiente do servidor.');
      }
      if (acc.passwordHash) {
        throw new Error('Esta conta já possui senha definida. Faça login normalmente.');
      }

      const newHash = hashPassword(senhaInput);
      await client.query(`UPDATE auth.contas SET password_hash = $2 WHERE id = $1`, [
        acc.id,
        newHash,
      ]);
      await client.query('COMMIT');
      updatedAcc = { ...acc, passwordHash: newHash };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    return { token: await signSession(updatedAcc), usuario: toPublicUser(updatedAcc) };
  },

  async registerAluno(input: {
    nome: string;
    email: string;
    vinculo: string;
    senha: string;
  }): Promise<{ token: string; usuario: UsuarioAutenticado }> {
    const nome = input.nome.trim();
    const email = input.email.trim().toLowerCase();
    const vinculo = input.vinculo.trim() || 'Discente · UFLA';

    if (!nome || nome.length < 2) {
      throw new Error('Informe seu nome completo.');
    }
    if (!email || !email.includes('@')) {
      throw new Error('Informe um e-mail institucional válido.');
    }
    if (input.senha.length < 4) {
      throw new Error('A senha deve ter pelo menos 4 caracteres.');
    }

    const id = `aluno-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
    const novo: StoredAccount = {
      id,
      nome,
      email,
      role: 'aluno',
      vinculo,
      unidade: 'RU Campus Histórico',
      passwordHash: hashPassword(input.senha),
    };

    const pool = getContextPool('pedido');
    if (!pool) {
      if (accountsByEmail.has(email)) {
        throw new Error('Já existe uma conta cadastrada com este e-mail.');
      }
      accountsByEmail.set(email, novo);
      accountsById.set(id, novo);
    } else {
      const existe = await pool.query<{ id: string }>(
        `SELECT id FROM auth.contas WHERE LOWER(email) = $1 LIMIT 1`,
        [email]
      );
      if (existe.rows.length > 0) {
        throw new Error('Já existe uma conta cadastrada com este e-mail.');
      }
      await pool.query(
        `INSERT INTO auth.contas (id, nome, email, role, vinculo, unidade, password_hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [novo.id, novo.nome, novo.email, novo.role, novo.vinculo, novo.unidade, novo.passwordHash]
      );
    }

    // Cria carteira correspondente no contexto Pagamento (saldo inicial R$ 0,00)
    await pagamentoContext.criarCarteiraUsuario({
      id: novo.id,
      nome: novo.nome,
      vinculo: novo.vinculo,
      unidade: novo.unidade,
    });

    return { token: await signSession(novo), usuario: toPublicUser(novo) };
  },

  async verifyBearerToken(
    authHeader?: string
  ): Promise<{ usuario: UsuarioAutenticado; jti: string } | null> {
    if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.slice('Bearer '.length).trim();
    const parts = token.split('.');
    if (parts.length !== 2) return null;

    const [encoded, signature] = parts;
    const expectedSig = crypto
      .createHmac('sha256', SESSION_SIGNING_KEY)
      .update(encoded)
      .digest('base64url');

    const sigBuf = Buffer.from(signature, 'utf8');
    const expBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }

    try {
      const payload = JSON.parse(
        Buffer.from(encoded, 'base64url').toString('utf8')
      ) as TokenPayload;

      if (!payload.jti || typeof payload.exp !== 'number') return null;

      const pool = getContextPool('pedido');
      if (!pool) {
        if (!activeSessions.has(payload.jti)) return null;
        if (Date.now() > payload.exp) {
          activeSessions.delete(payload.jti);
          return null;
        }
        const acc = accountsById.get(payload.sub);
        if (!acc) return null;
        return { usuario: toPublicUser(acc), jti: payload.jti };
      }

      if (Date.now() > payload.exp) {
        await pool.query(`DELETE FROM auth.sessoes WHERE jti = $1`, [payload.jti]);
        return null;
      }

      const sessRes = await pool.query<ContaRow & { expires_at: Date | string }>(
        `SELECT c.id, c.nome, c.email, c.role, c.vinculo, c.unidade, c.password_hash, s.expires_at
         FROM auth.sessoes s
         JOIN auth.contas c ON c.id = s.usuario_id
         WHERE s.jti = $1`,
        [payload.jti]
      );
      const row = sessRes.rows[0];
      if (!row) return null;
      if (new Date(row.expires_at).getTime() <= Date.now()) {
        await pool.query(`DELETE FROM auth.sessoes WHERE jti = $1`, [payload.jti]);
        return null;
      }

      return { usuario: toPublicUser(mapConta(row)), jti: payload.jti };
    } catch {
      return null;
    }
  },

  async logout(jti: string): Promise<void> {
    const pool = getContextPool('pedido');
    if (!pool) {
      activeSessions.delete(jti);
      return;
    }
    await pool.query(`DELETE FROM auth.sessoes WHERE jti = $1`, [jti]);
  },
};
