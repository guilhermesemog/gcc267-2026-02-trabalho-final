import { randomBytes } from 'node:crypto';
import { Pool } from 'pg';
import { CategoriaRefeicao, Comanda, ItemComanda, Refeicao, StatusComanda } from '../../types/ru';
import { getContextPool, waitForPoolReady } from '../db/pools';
import { SQL_CRIAR_OUTBOX } from '../readmodel/outbox';

// Armazenamento isolado em memória (fallback quando DATABASE_URL_PEDIDO não estiver definida)
const cardapioStore = new Map<string, Refeicao>();
const comandasStore = new Map<string, Comanda>();
let sequenciaComanda = 104;

const seedCardapio: Refeicao[] = [
  {
    id: 'ref-01',
    nome: 'Prato Tradicional do Dia',
    descricao: 'Arroz branco, feijão carioca, filé de frango grelhado com ervas, farofa crocante e salada de alface com tomate.',
    categoria: 'principal',
    preco: 11.5,
    disponivel: true,
    calorias: 680,
    imagemUrl: '/src/assets/images/meal_tradicional_ru_1795874983477.jpg',
  },
  {
    id: 'ref-02',
    nome: 'Opção Vegetariana — Grão-de-Bico',
    descricao: 'Arroz integral, ensopado de grão-de-bico com tomate, abóbora assada, couve refogada e salada de cenoura.',
    categoria: 'vegetariano',
    preco: 11.5,
    disponivel: true,
    calorias: 590,
    imagemUrl: '/src/assets/images/meal_vegetariano_ru_1795874984149.jpg',
  },
  {
    id: 'ref-03',
    nome: 'Salada de Frutas Tropicais',
    descricao: 'Mix fresco de manga, mamão, abacaxi, morango e folhas de hortelã preparado na manhã do turno.',
    categoria: 'sobremesa',
    preco: 4.5,
    disponivel: true,
    calorias: 145,
    imagemUrl: '/src/assets/images/meal_sobremesa_frutas_1795874984286.jpg',
  },
  {
    id: 'ref-04',
    nome: 'Suco Natural de Maracujá (300 ml)',
    descricao: 'Suco da polpa natural preparado sem conservantes, servido gelado no balcão de bebidas.',
    categoria: 'bebida',
    preco: 3.5,
    disponivel: true,
    calorias: 95,
    imagemUrl: '/src/assets/images/meal_suco_natural_1795874985212.jpg',
  },
  {
    id: 'ref-05',
    nome: 'Porção Extra de Arroz e Feijão',
    descricao: 'Reposição adicional de arroz branco ou integral e feijão carioca em cumbuca separada.',
    categoria: 'acompanhamento',
    preco: 4.0,
    disponivel: true,
    calorias: 280,
  },
  {
    id: 'ref-06',
    nome: 'Chá Mate Gelado com Limão (300 ml)',
    descricao: 'Infusão gelada de erva-mate tostada com limão tahiti espremido na hora.',
    categoria: 'bebida',
    preco: 3.0,
    disponivel: true,
    calorias: 45,
  },
];

for (const item of seedCardapio) {
  cardapioStore.set(item.id, item);
}

const agoraIso = () => new Date().toISOString();

const seedComandas: Comanda[] = [
  {
    id: 'cmd-101',
    codigo: 'RU-0101',
    usuarioId: 'docente-01',
    usuarioNome: 'Prof. Carlos Eduardo',
    itens: [
      { refeicaoId: 'ref-01', nome: 'Prato Tradicional do Dia', quantidade: 1, precoUnitario: 11.5, subtotal: 11.5 },
      { refeicaoId: 'ref-04', nome: 'Suco Natural de Maracujá (300 ml)', quantidade: 1, precoUnitario: 3.5, subtotal: 3.5 },
    ],
    total: 15.0,
    status: 'CONFIRMADO',
    correlationId: 'SAGA-0101',
    criadoEm: new Date(Date.now() - 18 * 60000).toISOString(),
    atualizadoEm: new Date(Date.now() - 18 * 60000).toISOString(),
  },
  {
    id: 'cmd-102',
    codigo: 'RU-0102',
    usuarioId: 'aluno-01',
    usuarioNome: 'Ana Clara Mendes',
    itens: [
      { refeicaoId: 'ref-02', nome: 'Opção Vegetariana — Grão-de-Bico', quantidade: 1, precoUnitario: 11.5, subtotal: 11.5 },
    ],
    total: 11.5,
    observacao: 'Sem cebola na salada, por favor.',
    status: 'CONFIRMADO',
    correlationId: 'SAGA-0102',
    criadoEm: new Date(Date.now() - 9 * 60000).toISOString(),
    atualizadoEm: new Date(Date.now() - 9 * 60000).toISOString(),
  },
  {
    id: 'cmd-103',
    codigo: 'RU-0103',
    usuarioId: 'servidor-01',
    usuarioNome: 'Marcos Vinícius',
    itens: [
      { refeicaoId: 'ref-01', nome: 'Prato Tradicional do Dia', quantidade: 1, precoUnitario: 11.5, subtotal: 11.5 },
      { refeicaoId: 'ref-03', nome: 'Salada de Frutas Tropicais', quantidade: 1, precoUnitario: 4.5, subtotal: 4.5 },
    ],
    total: 16.0,
    status: 'CONFIRMADO',
    correlationId: 'SAGA-0103',
    criadoEm: new Date(Date.now() - 3 * 60000).toISOString(),
    atualizadoEm: new Date(Date.now() - 3 * 60000).toISOString(),
  },
];

for (const cmd of seedComandas) {
  comandasStore.set(cmd.id, cmd);
}

interface RefeicaoRow {
  id: string;
  nome: string;
  descricao: string;
  categoria: CategoriaRefeicao;
  preco: number;
  disponivel: boolean;
  calorias: number | null;
  imagem_url: string | null;
}

interface ComandaRow {
  id: string;
  codigo: string;
  usuario_id: string;
  usuario_nome: string;
  total: number;
  observacao: string | null;
  status: StatusComanda;
  correlation_id: string;
  motivo_cancelamento: string | null;
  codigo_retirada: string | null;
  criado_em: Date | string;
  atualizado_em: Date | string;
}

interface ComandaItemRow {
  comanda_id: string;
  refeicao_id: string;
  nome: string;
  quantidade: number;
  preco_unitario: number;
  subtotal: number;
}

function mapRefeicao(row: RefeicaoRow): Refeicao {
  return {
    id: row.id,
    nome: row.nome,
    descricao: row.descricao,
    categoria: row.categoria,
    preco: Number(row.preco),
    disponivel: Boolean(row.disponivel),
    calorias: row.calorias !== null ? Number(row.calorias) : undefined,
    imagemUrl: row.imagem_url || undefined,
  };
}

function mapComanda(row: ComandaRow, itens: ItemComanda[]): Comanda {
  return {
    id: row.id,
    codigo: row.codigo,
    usuarioId: row.usuario_id,
    usuarioNome: row.usuario_nome,
    itens,
    total: Number(row.total),
    observacao: row.observacao || undefined,
    status: row.status,
    correlationId: row.correlation_id,
    motivoCancelamento: row.motivo_cancelamento || undefined,
    codigoRetirada: row.codigo_retirada || undefined,
    criadoEm: new Date(row.criado_em).toISOString(),
    atualizadoEm: new Date(row.atualizado_em).toISOString(),
  };
}

async function initSchemaAndSeed(pool: Pool): Promise<void> {
  await waitForPoolReady(pool, 'pedido');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`
      CREATE TABLE IF NOT EXISTS refeicoes (
        id TEXT PRIMARY KEY,
        nome TEXT NOT NULL,
        descricao TEXT NOT NULL,
        categoria TEXT NOT NULL,
        preco DOUBLE PRECISION NOT NULL,
        disponivel BOOLEAN NOT NULL DEFAULT TRUE,
        calorias INTEGER,
        imagem_url TEXT,
        criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS comandas (
        id TEXT PRIMARY KEY,
        codigo TEXT NOT NULL UNIQUE,
        usuario_id TEXT NOT NULL,
        usuario_nome TEXT NOT NULL,
        total DOUBLE PRECISION NOT NULL,
        observacao TEXT,
        status TEXT NOT NULL,
        correlation_id TEXT NOT NULL,
        motivo_cancelamento TEXT,
        codigo_retirada TEXT UNIQUE,
        criado_em TIMESTAMPTZ NOT NULL,
        atualizado_em TIMESTAMPTZ NOT NULL
      );
    `);

    // Migração idempotente: bancos criados antes do RF-10 não tinham esta coluna.
    await client.query(
      `ALTER TABLE comandas ADD COLUMN IF NOT EXISTS codigo_retirada TEXT UNIQUE`
    );

    await client.query(`
      CREATE TABLE IF NOT EXISTS comanda_itens (
        id SERIAL PRIMARY KEY,
        comanda_id TEXT NOT NULL REFERENCES comandas(id) ON DELETE CASCADE,
        refeicao_id TEXT NOT NULL,
        nome TEXT NOT NULL,
        quantidade INTEGER NOT NULL,
        preco_unitario DOUBLE PRECISION NOT NULL,
        subtotal DOUBLE PRECISION NOT NULL
      );
    `);

    // BR-01: outbox no mesmo banco do agregado (eventos gravados na transação do comando).
    await client.query(SQL_CRIAR_OUTBOX);

    await client.query(`CREATE SEQUENCE IF NOT EXISTS seq_comanda START WITH 104;`);

    const countRef = await client.query<{ total: number }>(
      'SELECT COUNT(*)::int AS total FROM refeicoes'
    );
    if (countRef.rows[0].total === 0) {
      for (const item of seedCardapio) {
        await client.query(
          `INSERT INTO refeicoes (id, nome, descricao, categoria, preco, disponivel, calorias, imagem_url)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (id) DO NOTHING`,
          [
            item.id,
            item.nome,
            item.descricao,
            item.categoria,
            item.preco,
            item.disponivel,
            item.calorias ?? null,
            item.imagemUrl ?? null,
          ]
        );
      }
    }

    const countCmd = await client.query<{ total: number }>(
      'SELECT COUNT(*)::int AS total FROM comandas'
    );
    if (countCmd.rows[0].total === 0) {
      for (const cmd of seedComandas) {
        await client.query(
          `INSERT INTO comandas (id, codigo, usuario_id, usuario_nome, total, observacao, status, correlation_id, motivo_cancelamento, codigo_retirada, criado_em, atualizado_em)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NULL, $10, $11)
           ON CONFLICT (id) DO NOTHING`,
          [
            cmd.id,
            cmd.codigo,
            cmd.usuarioId,
            cmd.usuarioNome,
            cmd.total,
            cmd.observacao ?? null,
            cmd.status,
            cmd.correlationId,
            cmd.motivoCancelamento ?? null,
            cmd.criadoEm,
            cmd.atualizadoEm,
          ]
        );
        for (const item of cmd.itens) {
          await client.query(
            `INSERT INTO comanda_itens (comanda_id, refeicao_id, nome, quantidade, preco_unitario, subtotal)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
              cmd.id,
              item.refeicaoId,
              item.nome,
              item.quantidade,
              item.precoUnitario,
              item.subtotal,
            ]
          );
        }
      }
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export const pedidoContext = {
  async init(): Promise<void> {
    const pool = getContextPool('pedido');
    if (pool) {
      await initSchemaAndSeed(pool);
    }
  },

  async listarCardapio(): Promise<Refeicao[]> {
    const pool = getContextPool('pedido');
    if (!pool) {
      return Array.from(cardapioStore.values());
    }
    const res = await pool.query<RefeicaoRow>(
      `SELECT id, nome, descricao, categoria, preco, disponivel, calorias, imagem_url
       FROM refeicoes
       ORDER BY criado_em ASC, id ASC`
    );
    return res.rows.map(mapRefeicao);
  },

  async obterRefeicao(id: string): Promise<Refeicao | undefined> {
    const pool = getContextPool('pedido');
    if (!pool) {
      return cardapioStore.get(id);
    }
    const res = await pool.query<RefeicaoRow>(
      `SELECT id, nome, descricao, categoria, preco, disponivel, calorias, imagem_url
       FROM refeicoes
       WHERE id = $1`,
      [id]
    );
    return res.rows[0] ? mapRefeicao(res.rows[0]) : undefined;
  },

  async cadastrarRefeicao(input: {
    nome: string;
    descricao: string;
    categoria: CategoriaRefeicao;
    preco: number;
    calorias?: number;
  }): Promise<Refeicao> {
    const nomeLimpo = input.nome.trim();
    const pool = getContextPool('pedido');

    if (!pool) {
      const duplicada = Array.from(cardapioStore.values()).some(
        (r) => r.nome.trim().toLowerCase() === nomeLimpo.toLowerCase()
      );
      if (duplicada) {
        throw Object.assign(
          new Error(`Já existe uma refeição chamada "${nomeLimpo}" no cardápio.`),
          { status: 409, code: 'REFEICAO_DUPLICADA' }
        );
      }

      const id = `ref-${String(cardapioStore.size + 1).padStart(2, '0')}-${Date.now().toString(36).slice(-3)}`;
      const nova: Refeicao = {
        id,
        nome: nomeLimpo,
        descricao: input.descricao.trim(),
        categoria: input.categoria,
        preco: Number(input.preco.toFixed(2)),
        disponivel: true,
        calorias: input.calorias,
      };
      cardapioStore.set(id, nova);
      return nova;
    }

    const dupRes = await pool.query<{ id: string }>(
      `SELECT id FROM refeicoes WHERE LOWER(TRIM(nome)) = LOWER($1) LIMIT 1`,
      [nomeLimpo]
    );
    if (dupRes.rows.length > 0) {
      throw Object.assign(
        new Error(`Já existe uma refeição chamada "${nomeLimpo}" no cardápio.`),
        { status: 409, code: 'REFEICAO_DUPLICADA' }
      );
    }

    const countRes = await pool.query<{ total: number }>(
      'SELECT COUNT(*)::int AS total FROM refeicoes'
    );
    const id = `ref-${String(countRes.rows[0].total + 1).padStart(2, '0')}-${Date.now().toString(36).slice(-3)}`;
    const res = await pool.query<RefeicaoRow>(
      `INSERT INTO refeicoes (id, nome, descricao, categoria, preco, disponivel, calorias)
       VALUES ($1, $2, $3, $4, $5, TRUE, $6)
       RETURNING id, nome, descricao, categoria, preco, disponivel, calorias, imagem_url`,
      [
        id,
        nomeLimpo,
        input.descricao.trim(),
        input.categoria,
        Number(input.preco.toFixed(2)),
        input.calorias ?? null,
      ]
    );
    return mapRefeicao(res.rows[0]);
  },

  async alternarDisponibilidade(id: string): Promise<Refeicao | null> {
    const pool = getContextPool('pedido');
    if (!pool) {
      const item = cardapioStore.get(id);
      if (!item) return null;
      const atualizado: Refeicao = { ...item, disponivel: !item.disponivel };
      cardapioStore.set(id, atualizado);
      return atualizado;
    }

    const res = await pool.query<RefeicaoRow>(
      `UPDATE refeicoes
       SET disponivel = NOT disponivel
       WHERE id = $1
       RETURNING id, nome, descricao, categoria, preco, disponivel, calorias, imagem_url`,
      [id]
    );
    return res.rows[0] ? mapRefeicao(res.rows[0]) : null;
  },

  async editarRefeicao(
    id: string,
    input: {
      nome: string;
      descricao: string;
      categoria: CategoriaRefeicao;
      preco: number;
      calorias?: number;
      disponivel?: boolean;
    }
  ): Promise<Refeicao | null> {
    const nomeLimpo = input.nome.trim();
    const pool = getContextPool('pedido');

    if (!pool) {
      const existente = cardapioStore.get(id);
      if (!existente) return null;

      const duplicada = Array.from(cardapioStore.values()).some(
        (r) => r.id !== id && r.nome.trim().toLowerCase() === nomeLimpo.toLowerCase()
      );
      if (duplicada) {
        throw Object.assign(
          new Error(`Já existe outro item chamado "${nomeLimpo}" no cardápio.`),
          { status: 409, code: 'REFEICAO_DUPLICADA' }
        );
      }

      const atualizado: Refeicao = {
        ...existente,
        nome: nomeLimpo,
        descricao: input.descricao.trim(),
        categoria: input.categoria,
        preco: Number(input.preco.toFixed(2)),
        calorias: input.calorias,
        disponivel: typeof input.disponivel === 'boolean' ? input.disponivel : existente.disponivel,
      };
      cardapioStore.set(id, atualizado);
      return atualizado;
    }

    const dupRes = await pool.query<{ id: string }>(
      `SELECT id FROM refeicoes WHERE id <> $1 AND LOWER(TRIM(nome)) = LOWER($2) LIMIT 1`,
      [id, nomeLimpo]
    );
    if (dupRes.rows.length > 0) {
      throw Object.assign(
        new Error(`Já existe outro item chamado "${nomeLimpo}" no cardápio.`),
        { status: 409, code: 'REFEICAO_DUPLICADA' }
      );
    }

    const res = await pool.query<RefeicaoRow>(
      `UPDATE refeicoes
       SET nome = $2,
           descricao = $3,
           categoria = $4,
           preco = $5,
           calorias = $6,
           disponivel = COALESCE($7, disponivel)
       WHERE id = $1
       RETURNING id, nome, descricao, categoria, preco, disponivel, calorias, imagem_url`,
      [
        id,
        nomeLimpo,
        input.descricao.trim(),
        input.categoria,
        Number(input.preco.toFixed(2)),
        input.calorias ?? null,
        typeof input.disponivel === 'boolean' ? input.disponivel : null,
      ]
    );
    return res.rows[0] ? mapRefeicao(res.rows[0]) : null;
  },

  async removerRefeicao(id: string): Promise<boolean> {
    const pool = getContextPool('pedido');
    if (!pool) {
      return cardapioStore.delete(id);
    }
    const res = await pool.query(`DELETE FROM refeicoes WHERE id = $1`, [id]);
    return (res.rowCount ?? 0) > 0;
  },

  async montarItensComanda(solicitados: Array<{ refeicaoId: string; quantidade: number }>): Promise<{
    itens: ItemComanda[];
    total: number;
  }> {
    const itens: ItemComanda[] = [];
    for (const sol of solicitados) {
      if (!Number.isInteger(sol.quantidade) || sol.quantidade <= 0 || sol.quantidade > 50) {
        throw Object.assign(
          new Error('Quantidade inválida na comanda. Selecione entre 1 e 50 unidades por item.'),
          { status: 400, code: 'QUANTIDADE_INVALIDA' }
        );
      }
      const refeicao = await this.obterRefeicao(sol.refeicaoId);
      if (!refeicao) {
        throw Object.assign(
          new Error('Um ou mais itens selecionados foram removidos do cardápio. Atualize a página e revise sua comanda.'),
          { status: 409, code: 'ITEM_REMOVIDO' }
        );
      }
      if (!refeicao.disponivel) {
        throw Object.assign(
          new Error(`"${refeicao.nome}" ficou indisponível no cardápio de hoje. Nenhuma cobrança foi realizada.`),
          { status: 409, code: 'ITEM_INDISPONIVEL' }
        );
      }
      const subtotal = Number((refeicao.preco * sol.quantidade).toFixed(2));
      itens.push({
        refeicaoId: refeicao.id,
        nome: refeicao.nome,
        quantidade: sol.quantidade,
        precoUnitario: refeicao.preco,
        subtotal,
      });
    }
    if (itens.length === 0) {
      throw Object.assign(new Error('A comanda precisa conter ao menos um item válido.'), {
        status: 400,
        code: 'COMANDA_VAZIA',
      });
    }
    const total = Number(itens.reduce((acc, item) => acc + item.subtotal, 0).toFixed(2));
    return { itens, total };
  },

  async criarComandaPendente(input: {
    usuarioId: string;
    usuarioNome: string;
    itens: ItemComanda[];
    total: number;
    observacao?: string;
    correlationId: string;
  }): Promise<Comanda> {
    const pool = getContextPool('pedido');
    if (!pool) {
      const num = sequenciaComanda++;
      const id = `cmd-${num}`;
      const codigo = `RU-${String(num).padStart(4, '0')}`;
      const now = agoraIso();
      const comanda: Comanda = {
        id,
        codigo,
        usuarioId: input.usuarioId,
        usuarioNome: input.usuarioNome,
        itens: input.itens,
        total: input.total,
        observacao: input.observacao?.trim() || undefined,
        status: 'PENDENTE',
        correlationId: input.correlationId,
        criadoEm: now,
        atualizadoEm: now,
      };
      comandasStore.set(id, comanda);
      return comanda;
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const seqRes = await client.query<{ num: string }>(`SELECT nextval('seq_comanda') AS num`);
      const num = Number(seqRes.rows[0].num);
      const id = `cmd-${num}`;
      const codigo = `RU-${String(num).padStart(4, '0')}`;
      const now = agoraIso();
      const obs = input.observacao?.trim() || null;

      await client.query(
        `INSERT INTO comandas (id, codigo, usuario_id, usuario_nome, total, observacao, status, correlation_id, criado_em, atualizado_em)
         VALUES ($1, $2, $3, $4, $5, $6, 'PENDENTE', $7, $8, $9)`,
        [
          id,
          codigo,
          input.usuarioId,
          input.usuarioNome,
          input.total,
          obs,
          input.correlationId,
          now,
          now,
        ]
      );

      for (const item of input.itens) {
        await client.query(
          `INSERT INTO comanda_itens (comanda_id, refeicao_id, nome, quantidade, preco_unitario, subtotal)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [id, item.refeicaoId, item.nome, item.quantidade, item.precoUnitario, item.subtotal]
        );
      }

      await client.query('COMMIT');
      return {
        id,
        codigo,
        usuarioId: input.usuarioId,
        usuarioNome: input.usuarioNome,
        itens: input.itens,
        total: input.total,
        observacao: obs || undefined,
        status: 'PENDENTE',
        correlationId: input.correlationId,
        criadoEm: now,
        atualizadoEm: now,
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  },

  async obterComanda(comandaId: string): Promise<Comanda | undefined> {
    const pool = getContextPool('pedido');
    if (!pool) return comandasStore.get(comandaId);

    const res = await pool.query<ComandaRow>(
      `SELECT id, codigo, usuario_id, usuario_nome, total, observacao, status, correlation_id, motivo_cancelamento, codigo_retirada, criado_em, atualizado_em
       FROM comandas WHERE id = $1`,
      [comandaId]
    );
    if (!res.rows[0]) return undefined;
    const itensRes = await pool.query<ComandaItemRow>(
      `SELECT comanda_id, refeicao_id, nome, quantidade, preco_unitario, subtotal
       FROM comanda_itens WHERE comanda_id = $1 ORDER BY id ASC`,
      [comandaId]
    );
    const itens: ItemComanda[] = itensRes.rows.map((r) => ({
      refeicaoId: r.refeicao_id,
      nome: r.nome,
      quantidade: Number(r.quantidade),
      precoUnitario: Number(r.preco_unitario),
      subtotal: Number(r.subtotal),
    }));
    return mapComanda(res.rows[0], itens);
  },

  async confirmarComanda(comandaId: string): Promise<Comanda> {
    const pool = getContextPool('pedido');
    const codigoRetirada = `RET-${randomBytes(4).toString('hex').toUpperCase()}`;
    if (!pool) {
      const comanda = comandasStore.get(comandaId);
      if (!comanda) throw new Error(`Comanda ${comandaId} não encontrada.`);
      const atualizada: Comanda = {
        ...comanda,
        status: 'CONFIRMADO',
        codigoRetirada,
        atualizadoEm: agoraIso(),
      };
      comandasStore.set(comandaId, atualizada);
      return atualizada;
    }

    const res = await pool.query<ComandaRow>(
      `UPDATE comandas
       SET status = 'CONFIRMADO', codigo_retirada = $2, atualizado_em = $3
       WHERE id = $1
       RETURNING id, codigo, usuario_id, usuario_nome, total, observacao, status, correlation_id, motivo_cancelamento, codigo_retirada, criado_em, atualizado_em`,
      [comandaId, codigoRetirada, agoraIso()]
    );
    if (!res.rows[0]) {
      throw new Error(`Comanda ${comandaId} não encontrada.`);
    }
    const itensRes = await pool.query<ComandaItemRow>(
      `SELECT comanda_id, refeicao_id, nome, quantidade, preco_unitario, subtotal
       FROM comanda_itens WHERE comanda_id = $1 ORDER BY id ASC`,
      [comandaId]
    );
    const itens: ItemComanda[] = itensRes.rows.map((r) => ({
      refeicaoId: r.refeicao_id,
      nome: r.nome,
      quantidade: Number(r.quantidade),
      precoUnitario: Number(r.preco_unitario),
      subtotal: Number(r.subtotal),
    }));
    return mapComanda(res.rows[0], itens);
  },

  async cancelarComandaPorCompensacao(
    comandaId: string,
    motivo: string,
    statusFinal:
      | 'CANCELADO_COMPENSADO'
      | 'CANCELADO_USUARIO'
      | 'FALHOU' = 'CANCELADO_COMPENSADO'
  ): Promise<Comanda> {
    const pool = getContextPool('pedido');
    if (!pool) {
      const comanda = comandasStore.get(comandaId);
      if (!comanda) throw new Error(`Comanda ${comandaId} não encontrada para compensação.`);
      const cancelada: Comanda = {
        ...comanda,
        status: statusFinal,
        motivoCancelamento: motivo,
        atualizadoEm: agoraIso(),
      };
      comandasStore.set(comandaId, cancelada);
      return cancelada;
    }

    const res = await pool.query<ComandaRow>(
      `UPDATE comandas
       SET status = $2, motivo_cancelamento = $3, atualizado_em = $4
       WHERE id = $1
       RETURNING id, codigo, usuario_id, usuario_nome, total, observacao, status, correlation_id, motivo_cancelamento, codigo_retirada, criado_em, atualizado_em`,
      [comandaId, statusFinal, motivo, agoraIso()]
    );
    if (!res.rows[0]) {
      throw new Error(`Comanda ${comandaId} não encontrada para compensação.`);
    }
    const itensRes = await pool.query<ComandaItemRow>(
      `SELECT comanda_id, refeicao_id, nome, quantidade, preco_unitario, subtotal
       FROM comanda_itens WHERE comanda_id = $1 ORDER BY id ASC`,
      [comandaId]
    );
    const itens: ItemComanda[] = itensRes.rows.map((r) => ({
      refeicaoId: r.refeicao_id,
      nome: r.nome,
      quantidade: Number(r.quantidade),
      precoUnitario: Number(r.preco_unitario),
      subtotal: Number(r.subtotal),
    }));
    return mapComanda(res.rows[0], itens);
  },

  async listarComandas(): Promise<Comanda[]> {
    const pool = getContextPool('pedido');
    if (!pool) {
      return Array.from(comandasStore.values()).sort(
        (a, b) => new Date(b.criadoEm).getTime() - new Date(a.criadoEm).getTime()
      );
    }

    const [cmdRes, itensRes] = await Promise.all([
      pool.query<ComandaRow>(
        `SELECT id, codigo, usuario_id, usuario_nome, total, observacao, status, correlation_id, motivo_cancelamento, codigo_retirada, criado_em, atualizado_em
         FROM comandas
         ORDER BY criado_em DESC`
      ),
      pool.query<ComandaItemRow>(
        `SELECT comanda_id, refeicao_id, nome, quantidade, preco_unitario, subtotal
         FROM comanda_itens
         ORDER BY id ASC`
      ),
    ]);

    const itensByComanda = new Map<string, ItemComanda[]>();
    for (const r of itensRes.rows) {
      const arr = itensByComanda.get(r.comanda_id) || [];
      arr.push({
        refeicaoId: r.refeicao_id,
        nome: r.nome,
        quantidade: Number(r.quantidade),
        precoUnitario: Number(r.preco_unitario),
        subtotal: Number(r.subtotal),
      });
      itensByComanda.set(r.comanda_id, arr);
    }

    return cmdRes.rows.map((row) => mapComanda(row, itensByComanda.get(row.id) || []));
  },
};
