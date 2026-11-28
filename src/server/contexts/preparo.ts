import { Pool } from 'pg';
import { ItemComanda, ItemPreparo, StatusPreparo } from '../../types/ru';
import { getContextPool, waitForPoolReady } from '../db/pools';

// Armazenamento isolado em memória (fallback quando DATABASE_URL_PREPARO não estiver definida)
const filaPreparoStore = new Map<string, ItemPreparo>();
let seqPreparo = 4;

const seedFila: ItemPreparo[] = [
  {
    id: 'prep-1',
    codigoPedido: 'RU-0101',
    comandaId: 'cmd-101',
    usuarioId: 'docente-01',
    usuarioNome: 'Prof. Carlos Eduardo',
    itensResumo: '1x Prato Tradicional do Dia, 1x Suco Natural de Maracujá (300 ml)',
    itens: [
      { refeicaoId: 'ref-01', nome: 'Prato Tradicional do Dia', quantidade: 1, precoUnitario: 11.5, subtotal: 11.5 },
      { refeicaoId: 'ref-04', nome: 'Suco Natural de Maracujá (300 ml)', quantidade: 1, precoUnitario: 3.5, subtotal: 3.5 },
    ],
    status: 'pronto',
    correlationId: 'SAGA-0101',
    criadoEm: new Date(Date.now() - 18 * 60000).toISOString(),
    atualizadoEm: new Date(Date.now() - 2 * 60000).toISOString(),
  },
  {
    id: 'prep-2',
    codigoPedido: 'RU-0102',
    comandaId: 'cmd-102',
    usuarioId: 'aluno-01',
    usuarioNome: 'Ana Clara Mendes',
    itensResumo: '1x Opção Vegetariana — Grão-de-Bico',
    itens: [
      { refeicaoId: 'ref-02', nome: 'Opção Vegetariana — Grão-de-Bico', quantidade: 1, precoUnitario: 11.5, subtotal: 11.5 },
    ],
    observacao: 'Sem cebola na salada, por favor.',
    status: 'em_preparo',
    correlationId: 'SAGA-0102',
    criadoEm: new Date(Date.now() - 9 * 60000).toISOString(),
    atualizadoEm: new Date(Date.now() - 5 * 60000).toISOString(),
  },
  {
    id: 'prep-3',
    codigoPedido: 'RU-0103',
    comandaId: 'cmd-103',
    usuarioId: 'servidor-01',
    usuarioNome: 'Marcos Vinícius',
    itensResumo: '1x Prato Tradicional do Dia, 1x Salada de Frutas Tropicais',
    itens: [
      { refeicaoId: 'ref-01', nome: 'Prato Tradicional do Dia', quantidade: 1, precoUnitario: 11.5, subtotal: 11.5 },
      { refeicaoId: 'ref-03', nome: 'Salada de Frutas Tropicais', quantidade: 1, precoUnitario: 4.5, subtotal: 4.5 },
    ],
    status: 'recebido',
    correlationId: 'SAGA-0103',
    criadoEm: new Date(Date.now() - 3 * 60000).toISOString(),
    atualizadoEm: new Date(Date.now() - 3 * 60000).toISOString(),
  },
];

for (const item of seedFila) {
  filaPreparoStore.set(item.id, item);
}

const transicoesValidas: Record<StatusPreparo, StatusPreparo[]> = {
  recebido: ['em_preparo'],
  em_preparo: ['pronto'],
  pronto: ['retirado'],
  retirado: [],
};

interface PreparoRow {
  id: string;
  codigo_pedido: string;
  comanda_id: string;
  usuario_id: string;
  usuario_nome: string;
  itens_resumo: string;
  observacao: string | null;
  status: StatusPreparo;
  correlation_id: string;
  criado_em: Date | string;
  atualizado_em: Date | string;
}

interface PreparoItemRow {
  preparo_id: string;
  refeicao_id: string;
  nome: string;
  quantidade: number;
  preco_unitario: number;
  subtotal: number;
}

function mapItemPreparo(row: PreparoRow, itens: ItemComanda[]): ItemPreparo {
  return {
    id: row.id,
    codigoPedido: row.codigo_pedido,
    comandaId: row.comanda_id,
    usuarioId: row.usuario_id,
    usuarioNome: row.usuario_nome,
    itensResumo: row.itens_resumo,
    itens,
    observacao: row.observacao || undefined,
    status: row.status,
    correlationId: row.correlation_id,
    criadoEm: new Date(row.criado_em).toISOString(),
    atualizadoEm: new Date(row.atualizado_em).toISOString(),
  };
}

async function initSchemaAndSeed(pool: Pool): Promise<void> {
  await waitForPoolReady(pool, 'preparo');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`
      CREATE TABLE IF NOT EXISTS fila_preparo (
        id TEXT PRIMARY KEY,
        codigo_pedido TEXT NOT NULL,
        comanda_id TEXT NOT NULL,
        usuario_id TEXT NOT NULL,
        usuario_nome TEXT NOT NULL,
        itens_resumo TEXT NOT NULL,
        observacao TEXT,
        status TEXT NOT NULL,
        correlation_id TEXT NOT NULL,
        criado_em TIMESTAMPTZ NOT NULL,
        atualizado_em TIMESTAMPTZ NOT NULL
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS fila_preparo_itens (
        id SERIAL PRIMARY KEY,
        preparo_id TEXT NOT NULL REFERENCES fila_preparo(id) ON DELETE CASCADE,
        refeicao_id TEXT NOT NULL,
        nome TEXT NOT NULL,
        quantidade INTEGER NOT NULL,
        preco_unitario DOUBLE PRECISION NOT NULL,
        subtotal DOUBLE PRECISION NOT NULL
      );
    `);

    await client.query(`CREATE SEQUENCE IF NOT EXISTS seq_preparo START WITH 4;`);

    const countRes = await client.query<{ total: number }>(
      'SELECT COUNT(*)::int AS total FROM fila_preparo'
    );
    if (countRes.rows[0].total === 0) {
      for (const item of seedFila) {
        await client.query(
          `INSERT INTO fila_preparo (id, codigo_pedido, comanda_id, usuario_id, usuario_nome, itens_resumo, observacao, status, correlation_id, criado_em, atualizado_em)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           ON CONFLICT (id) DO NOTHING`,
          [
            item.id,
            item.codigoPedido,
            item.comandaId,
            item.usuarioId,
            item.usuarioNome,
            item.itensResumo,
            item.observacao ?? null,
            item.status,
            item.correlationId,
            item.criadoEm,
            item.atualizadoEm,
          ]
        );
        for (const linha of item.itens) {
          await client.query(
            `INSERT INTO fila_preparo_itens (preparo_id, refeicao_id, nome, quantidade, preco_unitario, subtotal)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
              item.id,
              linha.refeicaoId,
              linha.nome,
              linha.quantidade,
              linha.precoUnitario,
              linha.subtotal,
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

export const preparoContext = {
  async init(): Promise<void> {
    const pool = getContextPool('preparo');
    if (pool) {
      await initSchemaAndSeed(pool);
    }
  },

  async listarFila(): Promise<ItemPreparo[]> {
    const pool = getContextPool('preparo');
    if (!pool) {
      return Array.from(filaPreparoStore.values()).sort(
        (a, b) => new Date(b.criadoEm).getTime() - new Date(a.criadoEm).getTime()
      );
    }

    const [filaRes, itensRes] = await Promise.all([
      pool.query<PreparoRow>(
        `SELECT id, codigo_pedido, comanda_id, usuario_id, usuario_nome, itens_resumo, observacao, status, correlation_id, criado_em, atualizado_em
         FROM fila_preparo
         ORDER BY criado_em DESC`
      ),
      pool.query<PreparoItemRow>(
        `SELECT preparo_id, refeicao_id, nome, quantidade, preco_unitario, subtotal
         FROM fila_preparo_itens
         ORDER BY id ASC`
      ),
    ]);

    const itensByPreparo = new Map<string, ItemComanda[]>();
    for (const r of itensRes.rows) {
      const arr = itensByPreparo.get(r.preparo_id) || [];
      arr.push({
        refeicaoId: r.refeicao_id,
        nome: r.nome,
        quantidade: Number(r.quantidade),
        precoUnitario: Number(r.preco_unitario),
        subtotal: Number(r.subtotal),
      });
      itensByPreparo.set(r.preparo_id, arr);
    }

    return filaRes.rows.map((row) => mapItemPreparo(row, itensByPreparo.get(row.id) || []));
  },

  async obterPedido(preparoId: string): Promise<ItemPreparo | undefined> {
    const pool = getContextPool('preparo');
    if (!pool) {
      return filaPreparoStore.get(preparoId);
    }

    const [rowRes, itensRes] = await Promise.all([
      pool.query<PreparoRow>(
        `SELECT id, codigo_pedido, comanda_id, usuario_id, usuario_nome, itens_resumo, observacao, status, correlation_id, criado_em, atualizado_em
         FROM fila_preparo
         WHERE id = $1`,
        [preparoId]
      ),
      pool.query<PreparoItemRow>(
        `SELECT preparo_id, refeicao_id, nome, quantidade, preco_unitario, subtotal
         FROM fila_preparo_itens
         WHERE preparo_id = $1
         ORDER BY id ASC`,
        [preparoId]
      ),
    ]);

    if (!rowRes.rows[0]) return undefined;
    const itens: ItemComanda[] = itensRes.rows.map((r) => ({
      refeicaoId: r.refeicao_id,
      nome: r.nome,
      quantidade: Number(r.quantidade),
      precoUnitario: Number(r.preco_unitario),
      subtotal: Number(r.subtotal),
    }));
    return mapItemPreparo(rowRes.rows[0], itens);
  },

  async enfileirarPedido(input: {
    codigoPedido: string;
    comandaId: string;
    usuarioId: string;
    usuarioNome: string;
    itens: ItemComanda[];
    observacao?: string;
    correlationId: string;
  }): Promise<ItemPreparo> {
    const pool = getContextPool('preparo');
    if (!pool) {
      const id = `prep-${seqPreparo++}`;
      const now = new Date().toISOString();
      const itensResumo = input.itens.map((i) => `${i.quantidade}x ${i.nome}`).join(', ');
      const novo: ItemPreparo = {
        id,
        codigoPedido: input.codigoPedido,
        comandaId: input.comandaId,
        usuarioId: input.usuarioId,
        usuarioNome: input.usuarioNome,
        itensResumo,
        itens: input.itens,
        observacao: input.observacao,
        status: 'recebido',
        correlationId: input.correlationId,
        criadoEm: now,
        atualizadoEm: now,
      };
      filaPreparoStore.set(id, novo);
      return novo;
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const seqRes = await client.query<{ num: string }>(`SELECT nextval('seq_preparo') AS num`);
      const id = `prep-${Number(seqRes.rows[0].num)}`;
      const now = new Date().toISOString();
      const itensResumo = input.itens.map((i) => `${i.quantidade}x ${i.nome}`).join(', ');

      await client.query(
        `INSERT INTO fila_preparo (id, codigo_pedido, comanda_id, usuario_id, usuario_nome, itens_resumo, observacao, status, correlation_id, criado_em, atualizado_em)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'recebido', $8, $9, $10)`,
        [
          id,
          input.codigoPedido,
          input.comandaId,
          input.usuarioId,
          input.usuarioNome,
          itensResumo,
          input.observacao ?? null,
          input.correlationId,
          now,
          now,
        ]
      );

      for (const linha of input.itens) {
        await client.query(
          `INSERT INTO fila_preparo_itens (preparo_id, refeicao_id, nome, quantidade, preco_unitario, subtotal)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [id, linha.refeicaoId, linha.nome, linha.quantidade, linha.precoUnitario, linha.subtotal]
        );
      }

      await client.query('COMMIT');
      return {
        id,
        codigoPedido: input.codigoPedido,
        comandaId: input.comandaId,
        usuarioId: input.usuarioId,
        usuarioNome: input.usuarioNome,
        itensResumo,
        itens: input.itens,
        observacao: input.observacao,
        status: 'recebido',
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

  async atualizarStatus(preparoId: string, novoStatus: StatusPreparo): Promise<ItemPreparo> {
    const pool = getContextPool('preparo');
    if (!pool) {
      const item = filaPreparoStore.get(preparoId);
      if (!item) {
        throw Object.assign(new Error(`Pedido ${preparoId} não encontrado na fila da cozinha.`), {
          status: 404,
          code: 'PEDIDO_NAO_ENCONTRADO',
        });
      }
      const permitidos = transicoesValidas[item.status];
      if (!permitidos.includes(novoStatus)) {
        throw Object.assign(
          new Error(
            `Não é possível alterar o pedido ${item.codigoPedido} de "${item.status}" para "${novoStatus}". Atualize a fila.`
          ),
          { status: 409, code: 'TRANSICAO_INVALIDA' }
        );
      }
      const atualizado: ItemPreparo = {
        ...item,
        status: novoStatus,
        atualizadoEm: new Date().toISOString(),
      };
      filaPreparoStore.set(preparoId, atualizado);
      return atualizado;
    }

    const atual = await this.obterPedido(preparoId);
    if (!atual) {
      throw Object.assign(new Error(`Pedido ${preparoId} não encontrado na fila da cozinha.`), {
        status: 404,
        code: 'PEDIDO_NAO_ENCONTRADO',
      });
    }
    const permitidos = transicoesValidas[atual.status];
    if (!permitidos.includes(novoStatus)) {
      throw Object.assign(
        new Error(
          `Não é possível alterar o pedido ${atual.codigoPedido} de "${atual.status}" para "${novoStatus}". Atualize a fila.`
        ),
        { status: 409, code: 'TRANSICAO_INVALIDA' }
      );
    }

    const now = new Date().toISOString();
    await pool.query(
      `UPDATE fila_preparo SET status = $2, atualizado_em = $3 WHERE id = $1`,
      [preparoId, novoStatus, now]
    );
    return {
      ...atual,
      status: novoStatus,
      atualizadoEm: now,
    };
  },
};
