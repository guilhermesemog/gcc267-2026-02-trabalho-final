import { Pool, PoolClient } from 'pg';
import {
  ItemComanda,
  ItemPreparo,
  Reserva,
  ResultadoReserva,
  StatusPreparo,
  Turno,
} from '../../types/ru';
import { getContextPool, waitForPoolReady } from '../db/pools';
import { drenarOutbox, SQL_CRIAR_OUTBOX } from '../readmodel/outbox';
import { publicarEvento } from '../readmodel/readModel';

// Armazenamento isolado em memória (fallback quando DATABASE_URL_PREPARO não estiver definida)
const filaPreparoStore = new Map<string, ItemPreparo>();
const turnosStore = new Map<string, Turno>();
const reservasStore = new Map<string, Reserva>();
let seqPreparo = 4;
let seqReserva = 1;

/** Uma reserva não paga expira após 10 minutos (RF-18). */
const VALIDADE_RESERVA_MS = 10 * 60 * 1000;

const seedTurno: Turno = {
  id: 'turno-almoco',
  data: new Date().toISOString().slice(0, 10),
  refeicao: 'almoço',
  inicio: '11:30',
  fim: '12:00',
  capacidade: 150,
  vagasDisponiveis: 150,
  criadoEm: new Date().toISOString(),
};
turnosStore.set(seedTurno.id, seedTurno);

/** Contagem usada tanto em memória como no SQL: reservas não liberadas contam como demanda. */
function reservasAtivas(turnoId: string, agora: number): Reserva[] {
  return Array.from(reservasStore.values()).filter(
    (r) =>
      r.turnoId === turnoId &&
      r.estado !== 'LIBERADA' &&
      (r.estado === 'CONFIRMADA' || new Date(r.expiraEm).getTime() > agora)
  );
}

function liberarExpiradas(turnoId: string, agora: number): void {
  for (const reserva of reservasStore.values()) {
    if (
      reserva.turnoId === turnoId &&
      reserva.estado === 'RESERVADA' &&
      new Date(reserva.expiraEm).getTime() <= agora
    ) {
      reservasStore.set(reserva.id, { ...reserva, estado: 'LIBERADA' });
    }
  }
}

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

interface TurnoRow {
  id: string;
  data: string | Date;
  refeicao: string;
  inicio: string;
  fim: string;
  capacidade: number;
  criado_em: Date | string;
}

interface ReservaRow {
  id: string;
  pedido_id: string;
  turno_id: string;
  estado: Reserva['estado'];
  expira_em: Date | string;
  correlation_id: string;
  criado_em: Date | string;
}

interface PreparoRow {
  id: string;
  codigo_pedido: string;
  comanda_id: string;
  usuario_id: string;
  usuario_nome: string;
  itens_resumo: string;
  observacao: string | null;
  status: StatusPreparo;
  codigo_retirada: string | null;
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

function mapTurno(row: TurnoRow, vagasDisponiveis: number): Turno {
  // pg devolve colunas DATE como Date; normalizar para YYYY-MM-DD local.
  const data =
    typeof row.data === 'string'
      ? row.data
      : `${row.data.getFullYear()}-${String(row.data.getMonth() + 1).padStart(2, '0')}-${String(
          row.data.getDate()
        ).padStart(2, '0')}`;
  return {
    id: row.id,
    data,
    refeicao: row.refeicao,
    inicio: row.inicio,
    fim: row.fim,
    capacidade: Number(row.capacidade),
    vagasDisponiveis,
    criadoEm: new Date(row.criado_em).toISOString(),
  };
}

function mapReserva(row: ReservaRow): Reserva {
  return {
    id: row.id,
    pedidoId: row.pedido_id,
    turnoId: row.turno_id,
    estado: row.estado,
    expiraEm: new Date(row.expira_em).toISOString(),
    correlationId: row.correlation_id,
    criadoEm: new Date(row.criado_em).toISOString(),
  };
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
    codigoRetirada: row.codigo_retirada || undefined,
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
      CREATE TABLE IF NOT EXISTS turnos (
        id TEXT PRIMARY KEY,
        data DATE NOT NULL,
        refeicao TEXT NOT NULL,
        inicio TEXT NOT NULL,
        fim TEXT NOT NULL,
        capacidade INTEGER NOT NULL,
        criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    // pedido_id única: a reserva de um pedido é idempotente e nunca duplica porção.
    await client.query(`
      CREATE TABLE IF NOT EXISTS reservas (
        id TEXT PRIMARY KEY,
        pedido_id TEXT NOT NULL UNIQUE,
        turno_id TEXT NOT NULL REFERENCES turnos(id) ON DELETE CASCADE,
        estado TEXT NOT NULL,
        expira_em TIMESTAMPTZ NOT NULL,
        correlation_id TEXT NOT NULL,
        criado_em TIMESTAMPTZ NOT NULL
      );
    `);

    await client.query(
      `INSERT INTO turnos (id, data, refeicao, inicio, fim, capacidade)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (id) DO NOTHING`,
      [
        seedTurno.id,
        seedTurno.data,
        seedTurno.refeicao,
        seedTurno.inicio,
        seedTurno.fim,
        seedTurno.capacidade,
      ]
    );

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
        codigo_retirada TEXT UNIQUE,
        correlation_id TEXT NOT NULL,
        criado_em TIMESTAMPTZ NOT NULL,
        atualizado_em TIMESTAMPTZ NOT NULL
      );
    `);

    // Migração idempotente: bancos criados antes do RF-10 não tinham esta coluna.
    await client.query(
      `ALTER TABLE fila_preparo ADD COLUMN IF NOT EXISTS codigo_retirada TEXT UNIQUE`
    );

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

    // BR-01: outbox no mesmo banco do agregado (eventos gravados na transação do comando).
    await client.query(SQL_CRIAR_OUTBOX);

    await client.query(`CREATE SEQUENCE IF NOT EXISTS seq_preparo START WITH 4;`);

    const countRes = await client.query<{ total: number }>(
      'SELECT COUNT(*)::int AS total FROM fila_preparo'
    );
    if (countRes.rows[0].total === 0) {
      for (const item of seedFila) {
        await client.query(
          `INSERT INTO fila_preparo (id, codigo_pedido, comanda_id, usuario_id, usuario_nome, itens_resumo, observacao, status, codigo_retirada, correlation_id, criado_em, atualizado_em)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULL, $9, $10, $11)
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

  async listarTurnos(data?: string, refeicao?: string): Promise<Turno[]> {
    const pool = getContextPool('preparo');
    if (!pool) {
      const agora = Date.now();
      const filtrados = Array.from(turnosStore.values()).filter(
        (turno) =>
          (!data || turno.data === data) && (!refeicao || turno.refeicao === refeicao)
      );
      return filtrados
        .sort((a, b) => a.inicio.localeCompare(b.inicio) || a.id.localeCompare(b.id))
        .map((turno) => {
          liberarExpiradas(turno.id, agora);
          return {
            ...turno,
            vagasDisponiveis: Math.max(
              0,
              turno.capacidade - reservasAtivas(turno.id, agora).length
            ),
          };
        });
    }

    // Expiração preguiçosa: reservas não pagas deixam de ocupar vaga automaticamente.
    await pool.query(
      `UPDATE reservas SET estado = 'LIBERADA' WHERE estado = 'RESERVADA' AND expira_em <= NOW()`
    );
    const params: string[] = [];
    let clausula = '';
    if (data) {
      params.push(data);
      clausula = ` WHERE data = $${params.length}`;
    }
    if (refeicao) {
      params.push(refeicao);
      clausula += `${clausula ? ' AND' : ' WHERE'} refeicao = $${params.length}`;
    }
    const [turnosRes, contagensRes] = await Promise.all([
      pool.query<TurnoRow>(
        `SELECT id, data, refeicao, inicio, fim, capacidade, criado_em
         FROM turnos${clausula} ORDER BY inicio ASC, id ASC`,
        params
      ),
      pool.query<{ turno_id: string; total: number }>(
        `SELECT turno_id, COUNT(*)::int AS total FROM reservas
         WHERE estado IN ('RESERVADA', 'CONFIRMADA') GROUP BY turno_id`
      ),
    ]);
    const usadas = new Map(contagensRes.rows.map((r) => [r.turno_id, Number(r.total)]));
    return turnosRes.rows.map((row) =>
      mapTurno(row, Math.max(0, Number(row.capacidade) - (usadas.get(row.id) ?? 0)))
    );
  },

  async criarTurno(input: {
    data: string;
    refeicao: string;
    inicio: string;
    fim: string;
    capacidade: number;
  }): Promise<Turno> {
    if (!Number.isInteger(input.capacidade) || input.capacidade <= 0) {
      throw Object.assign(new Error('A capacidade do turno deve ser um inteiro positivo.'), {
        status: 400,
        code: 'CAPACIDADE_INVALIDA',
      });
    }

    const pool = getContextPool('preparo');
    if (!pool) {
      const turno: Turno = {
        id: `turno-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        data: input.data,
        refeicao: input.refeicao,
        inicio: input.inicio,
        fim: input.fim,
        capacidade: input.capacidade,
        vagasDisponiveis: input.capacidade,
        criadoEm: new Date().toISOString(),
      };
      turnosStore.set(turno.id, turno);
      return turno;
    }

    const res = await pool.query<TurnoRow>(
      `INSERT INTO turnos (id, data, refeicao, inicio, fim, capacidade)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, data, refeicao, inicio, fim, capacidade, criado_em`,
      [
        `turno-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        input.data,
        input.refeicao,
        input.inicio,
        input.fim,
        input.capacidade,
      ]
    );
    return mapTurno(res.rows[0], input.capacidade);
  },

  /**
   * Reserva uma porção. O pedido é a chave de idempotência: repetir a chamada não ocupa outra vaga.
   * No SQL, SELECT ... FOR UPDATE serializa reservas do mesmo turno (nunca estoura a capacidade).
   */
  async reservarPorcao(input: {
    pedidoId: string;
    turnoId?: string;
    correlationId: string;
  }): Promise<ResultadoReserva> {
    const pool = getContextPool('preparo');

    if (!pool) {
      const agora = Date.now();
      const turno = input.turnoId
        ? turnosStore.get(input.turnoId)
        : Array.from(turnosStore.values()).sort(
            (a, b) => a.inicio.localeCompare(b.inicio) || a.id.localeCompare(b.id)
          )[0];
      if (!turno) {
        return {
          ok: false,
          codigoErro: 'TURNO_NAO_ENCONTRADO',
          motivo: 'Turno de retirada não encontrado.',
        };
      }

      liberarExpiradas(turno.id, agora);
      const existente = Array.from(reservasStore.values()).find(
        (r) => r.pedidoId === input.pedidoId && r.estado !== 'LIBERADA'
      );
      if (existente) return { ok: true, reserva: existente };

      if (reservasAtivas(turno.id, agora).length >= turno.capacidade) {
        return {
          ok: false,
          codigoErro: 'SEM_VAGAS',
          motivo: `Não há vagas disponíveis no turno ${turno.inicio}–${turno.fim}.`,
        };
      }

      const reserva: Reserva = {
        id: `res-${seqReserva++}`,
        pedidoId: input.pedidoId,
        turnoId: turno.id,
        estado: 'RESERVADA',
        expiraEm: new Date(agora + VALIDADE_RESERVA_MS).toISOString(),
        correlationId: input.correlationId,
        criadoEm: new Date(agora).toISOString(),
      };
      reservasStore.set(reserva.id, reserva);
      return { ok: true, reserva };
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const turnoRes = await client.query<TurnoRow>(
        input.turnoId
          ? `SELECT id, data, refeicao, inicio, fim, capacidade, criado_em FROM turnos WHERE id = $1 FOR UPDATE`
          : `SELECT id, data, refeicao, inicio, fim, capacidade, criado_em FROM turnos ORDER BY inicio ASC, id ASC LIMIT 1 FOR UPDATE`,
        input.turnoId ? [input.turnoId] : []
      );
      const turnoRow = turnoRes.rows[0];
      if (!turnoRow) {
        await client.query('ROLLBACK');
        return {
          ok: false,
          codigoErro: 'TURNO_NAO_ENCONTRADO',
          motivo: 'Turno de retirada não encontrado.',
        };
      }

      await client.query(
        `UPDATE reservas SET estado = 'LIBERADA'
         WHERE turno_id = $1 AND estado = 'RESERVADA' AND expira_em <= NOW()`,
        [turnoRow.id]
      );

      const existenteRes = await client.query<ReservaRow>(
        `SELECT id, pedido_id, turno_id, estado, expira_em, correlation_id, criado_em
         FROM reservas WHERE pedido_id = $1 AND estado <> 'LIBERADA'`,
        [input.pedidoId]
      );
      if (existenteRes.rows[0]) {
        await client.query('COMMIT');
        return { ok: true, reserva: mapReserva(existenteRes.rows[0]) };
      }

      const contagemRes = await client.query<{ total: number }>(
        `SELECT COUNT(*)::int AS total FROM reservas
         WHERE turno_id = $1 AND estado IN ('RESERVADA', 'CONFIRMADA')`,
        [turnoRow.id]
      );
      if (Number(contagemRes.rows[0].total) >= Number(turnoRow.capacidade)) {
        await client.query('ROLLBACK');
        return {
          ok: false,
          codigoErro: 'SEM_VAGAS',
          motivo: `Não há vagas disponíveis no turno ${turnoRow.inicio}–${turnoRow.fim}.`,
        };
      }

      const agora = new Date();
      const res = await client.query<ReservaRow>(
        `INSERT INTO reservas (id, pedido_id, turno_id, estado, expira_em, correlation_id, criado_em)
         VALUES ($1, $2, $3, 'RESERVADA', $4, $5, $6)
         RETURNING id, pedido_id, turno_id, estado, expira_em, correlation_id, criado_em`,
        [
          `res-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          input.pedidoId,
          turnoRow.id,
          new Date(agora.getTime() + VALIDADE_RESERVA_MS).toISOString(),
          input.correlationId,
          agora.toISOString(),
        ]
      );
      await client.query('COMMIT');
      return { ok: true, reserva: mapReserva(res.rows[0]) };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  },

  /** Compensação da SAGA: devolve a vaga ao turno. Idempotente. */
  async liberarReserva(pedidoId: string): Promise<boolean> {
    const pool = getContextPool('preparo');
    if (!pool) {
      const reserva = Array.from(reservasStore.values()).find(
        (r) => r.pedidoId === pedidoId && r.estado !== 'LIBERADA'
      );
      if (!reserva) return false;
      reservasStore.set(reserva.id, { ...reserva, estado: 'LIBERADA' });
      return true;
    }

    const res = await pool.query(
      `UPDATE reservas SET estado = 'LIBERADA' WHERE pedido_id = $1 AND estado <> 'LIBERADA'`,
      [pedidoId]
    );
    return (res.rowCount ?? 0) > 0;
  },

  /** Após o pagamento aprovado, a reserva deixa de expirar e vira demanda confirmada. */
  async confirmarReserva(pedidoId: string): Promise<boolean> {
    const pool = getContextPool('preparo');
    if (!pool) {
      const reserva = Array.from(reservasStore.values()).find(
        (r) => r.pedidoId === pedidoId && r.estado === 'RESERVADA'
      );
      if (!reserva) return false;
      reservasStore.set(reserva.id, { ...reserva, estado: 'CONFIRMADA' });
      return true;
    }

    const res = await pool.query(
      `UPDATE reservas SET estado = 'CONFIRMADA' WHERE pedido_id = $1 AND estado = 'RESERVADA'`,
      [pedidoId]
    );
    return (res.rowCount ?? 0) > 0;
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
        `SELECT id, codigo_pedido, comanda_id, usuario_id, usuario_nome, itens_resumo, observacao, status, codigo_retirada, correlation_id, criado_em, atualizado_em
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
        `SELECT id, codigo_pedido, comanda_id, usuario_id, usuario_nome, itens_resumo, observacao, status, codigo_retirada, correlation_id, criado_em, atualizado_em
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

  async obterReserva(pedidoId: string): Promise<Reserva | undefined> {
    const pool = getContextPool('preparo');
    if (!pool) {
      return Array.from(reservasStore.values()).find((r) => r.pedidoId === pedidoId);
    }
    const res = await pool.query<ReservaRow>(
      `SELECT id, pedido_id, turno_id, estado, expira_em, correlation_id, criado_em
       FROM reservas WHERE pedido_id = $1`,
      [pedidoId]
    );
    return res.rows[0] ? mapReserva(res.rows[0]) : undefined;
  },

  async obterTurno(turnoId: string): Promise<Turno | undefined> {
    const pool = getContextPool('preparo');
    if (!pool) return turnosStore.get(turnoId);
    const res = await pool.query<TurnoRow>(
      `SELECT id, data, refeicao, inicio, fim, capacidade, criado_em FROM turnos WHERE id = $1`,
      [turnoId]
    );
    if (!res.rows[0]) return undefined;
    const usadas = await pool.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM reservas
       WHERE turno_id = $1 AND estado IN ('RESERVADA', 'CONFIRMADA')`,
      [turnoId]
    );
    return mapTurno(res.rows[0], Math.max(0, Number(res.rows[0].capacidade) - Number(usadas.rows[0].total)));
  },

  /** RF-20: valida o código na retirada e impede que o mesmo código seja usado duas vezes. */
  async retirarPorCodigo(codigo: string): Promise<ItemPreparo> {
    const pool = getContextPool('preparo');
    let item: ItemPreparo | undefined;

    if (!pool) {
      item = Array.from(filaPreparoStore.values()).find((p) => p.codigoRetirada === codigo);
    } else {
      const res = await pool.query<PreparoRow>(
        `SELECT id, codigo_pedido, comanda_id, usuario_id, usuario_nome, itens_resumo, observacao, status, codigo_retirada, correlation_id, criado_em, atualizado_em
         FROM fila_preparo WHERE codigo_retirada = $1`,
        [codigo]
      );
      if (res.rows[0]) item = await this.obterPedido(res.rows[0].id);
    }

    if (!item) {
      throw Object.assign(new Error('Código de retirada inválido.'), {
        status: 404,
        code: 'CODIGO_INVALIDO',
      });
    }
    if (item.status === 'retirado') {
      throw Object.assign(new Error('Este código já foi usado para retirada.'), {
        status: 409,
        code: 'RETIRADA_DUPLICADA',
      });
    }
    if (item.status !== 'pronto') {
      throw Object.assign(new Error('O pedido ainda não está pronto para retirada.'), {
        status: 409,
        code: 'RETIRADA_PREMATURA',
      });
    }
    return this.atualizarStatus(item.id, 'retirado');
  },

  async enfileirarPedido(input: {
    codigoPedido: string;
    comandaId: string;
    usuarioId: string;
    usuarioNome: string;
    itens: ItemComanda[];
    observacao?: string;
    codigoRetirada?: string;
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
        codigoRetirada: input.codigoRetirada,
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
        `INSERT INTO fila_preparo (id, codigo_pedido, comanda_id, usuario_id, usuario_nome, itens_resumo, observacao, status, codigo_retirada, correlation_id, criado_em, atualizado_em)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'recebido', $8, $9, $10, $11)`,
        [
          id,
          input.codigoPedido,
          input.comandaId,
          input.usuarioId,
          input.usuarioNome,
          itensResumo,
          input.observacao ?? null,
          input.codigoRetirada ?? null,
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
        codigoRetirada: input.codigoRetirada,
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
    const emitirEvento = async (item: ItemPreparo, client?: PoolClient) => {
      const eventType =
        item.status === 'em_preparo'
          ? 'PreparoIniciado'
          : item.status === 'pronto'
            ? 'PedidoPronto'
            : item.status === 'retirado'
              ? 'PedidoRetirado'
              : null;
      if (!eventType) return;
      await publicarEvento(
        {
          eventType,
          correlationId: item.correlationId,
          aggregateId: item.comandaId,
          context: 'Preparo',
          payload: { codigo: item.codigoPedido },
        },
        client
      );
    };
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
      await emitirEvento(atualizado);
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
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `UPDATE fila_preparo SET status = $2, atualizado_em = $3 WHERE id = $1`,
        [preparoId, novoStatus, now]
      );
      const atualizado: ItemPreparo = {
        ...atual,
        status: novoStatus,
        atualizadoEm: now,
      };
      // Estado do agregado e evento na mesma transação; publicação acontece após o COMMIT.
      await emitirEvento(atualizado, client);
      await client.query('COMMIT');
      await drenarOutbox();
      return atualizado;
    } catch (erro) {
      await client.query('ROLLBACK');
      throw erro;
    } finally {
      client.release();
    }
  },
};
