import { Pool } from 'pg';
import {
  CarteiraSnapshot,
  EventoLedger,
  PerfilUsuario,
  ResultadoCobranca,
  TipoEventoLedger,
  TipoTransacaoCarteira,
  TransacaoCarteira,
} from '../../types/ru';
import { getContextPool, waitForPoolReady } from '../db/pools';
import { SQL_CRIAR_OUTBOX } from '../readmodel/outbox';

// Armazenamento isolado em memória (fallback quando DATABASE_URL_PAGAMENTO não estiver definida)
const carteirasStore = new Map<string, PerfilUsuario>();
const transacoesStore = new Map<string, TransacaoCarteira[]>();
// Controle de idempotência (RF-15) e lançamentos contábeis imutáveis (RF-16).
const pagamentosStore = new Map<string, RegistroPagamento>();
const ledgerStore: EventoLedger[] = [];
let servicoIndisponivel = false;

type EstadoPagamento = 'APROVADO' | 'RECUSADO' | 'ESTORNADO';

interface RegistroPagamento {
  chave: string;
  pedidoId: string;
  tentativaId: string;
  usuarioId: string;
  valor: number;
  estado: EstadoPagamento;
  saldoApos: number | null;
  codigoErro: string | null;
  motivo: string | null;
  correlationId: string;
  criadoEm: string;
}

/** Chave única de idempotência: o mesmo pedido nunca é cobrado duas vezes pela mesma tentativa. */
const chaveIdempotencia = (pedidoId: string, tentativaId: string) =>
  `${pedidoId}::${tentativaId}`;

const tipoLedger = (tipo: TipoTransacaoCarteira): TipoEventoLedger =>
  tipo === 'RECARGA'
    ? 'CREDITO_RECARREGADO'
    : tipo === 'DEBITO_PEDIDO'
      ? 'DEBITO_EFETUADO'
      : 'ESTORNO_EFETUADO';

const pedidoNaDescricao = (descricao: string) => descricao.match(/RU-\d+/)?.[0];

function resultadoDoRegistro(registro: RegistroPagamento): ResultadoCobranca {
  if (registro.estado === 'APROVADO') {
    return { ok: true, saldoApos: registro.saldoApos ?? 0, idempotente: true };
  }
  if (registro.estado === 'ESTORNADO') {
    return {
      ok: false,
      codigoErro: 'ESTORNADO',
      motivo: 'Esta tentativa de cobrança já foi estornada.',
      idempotente: true,
    };
  }
  return {
    ok: false,
    codigoErro:
      registro.codigoErro === 'SALDO_INSUFICIENTE'
        ? 'SALDO_INSUFICIENTE'
        : 'SERVICO_INDISPONIVEL',
    motivo: registro.motivo ?? 'Cobrança recusada anteriormente.',
    idempotente: true,
  };
}

const seedPerfis: PerfilUsuario[] = [
  {
    id: 'aluno-01',
    nome: 'Ana Clara Mendes',
    vinculo: 'Discente · Ciência da Computação',
    unidade: 'RU Campus Histórico',
    saldo: 18.5,
  },
  {
    id: 'docente-01',
    nome: 'Prof. Carlos Eduardo',
    vinculo: 'Docente · DCC / UFLA',
    unidade: 'RU Campus Histórico',
    saldo: 45.0,
  },
  {
    id: 'servidor-01',
    nome: 'Marcos Vinícius',
    vinculo: 'Técnico Administrativo · PRAEC',
    unidade: 'RU Campus Histórico',
    saldo: 6.0,
  },
];

for (const perfil of seedPerfis) {
  carteirasStore.set(perfil.id, perfil);
}

const seedTransacoes: TransacaoCarteira[] = [
  {
    id: 'tx-a1',
    usuarioId: 'aluno-01',
    tipo: 'RECARGA',
    valor: 30.0,
    saldoApos: 30.0,
    descricao: 'Recarga na carteira digital',
    criadoEm: new Date(Date.now() - 120 * 60000).toISOString(),
  },
  {
    id: 'tx-a2',
    usuarioId: 'aluno-01',
    tipo: 'DEBITO_PEDIDO',
    valor: 11.5,
    saldoApos: 18.5,
    descricao: 'Cobrança do pedido RU-0102',
    correlationId: 'SAGA-0102',
    criadoEm: new Date(Date.now() - 9 * 60000).toISOString(),
  },
  {
    id: 'tx-d1',
    usuarioId: 'docente-01',
    tipo: 'RECARGA',
    valor: 60.0,
    saldoApos: 60.0,
    descricao: 'Recarga na carteira digital',
    criadoEm: new Date(Date.now() - 240 * 60000).toISOString(),
  },
  {
    id: 'tx-d2',
    usuarioId: 'docente-01',
    tipo: 'DEBITO_PEDIDO',
    valor: 15.0,
    saldoApos: 45.0,
    descricao: 'Cobrança do pedido RU-0101',
    correlationId: 'SAGA-0101',
    criadoEm: new Date(Date.now() - 18 * 60000).toISOString(),
  },
  {
    id: 'tx-s1',
    usuarioId: 'servidor-01',
    tipo: 'RECARGA',
    valor: 22.0,
    saldoApos: 22.0,
    descricao: 'Recarga na carteira digital',
    criadoEm: new Date(Date.now() - 90 * 60000).toISOString(),
  },
  {
    id: 'tx-s2',
    usuarioId: 'servidor-01',
    tipo: 'DEBITO_PEDIDO',
    valor: 16.0,
    saldoApos: 6.0,
    descricao: 'Cobrança do pedido RU-0103',
    correlationId: 'SAGA-0103',
    criadoEm: new Date(Date.now() - 3 * 60000).toISOString(),
  },
];

for (const tx of seedTransacoes) {
  const arr = transacoesStore.get(tx.usuarioId) || [];
  arr.push(tx);
  transacoesStore.set(tx.usuarioId, arr);
  ledgerStore.push({
    id: `led-${tx.id}`,
    usuarioId: tx.usuarioId,
    tipo: tipoLedger(tx.tipo),
    valor: tx.valor,
    saldoApos: tx.saldoApos,
    descricao: tx.descricao,
    correlationId: tx.correlationId,
    pedidoId: pedidoNaDescricao(tx.descricao),
    criadoEm: tx.criadoEm,
  });
}

interface PagamentoRow {
  id: string;
  pedido_id: string;
  tentativa_id: string;
  usuario_id: string;
  valor: number;
  estado: EstadoPagamento;
  saldo_apos: number | null;
  codigo_erro: string | null;
  motivo: string | null;
  correlation_id: string;
  chave_idempotencia: string;
  criado_em: Date | string;
}

interface LedgerRow {
  id: string;
  usuario_id: string;
  tipo: TipoEventoLedger;
  valor: number;
  saldo_apos: number;
  descricao: string;
  correlation_id: string | null;
  pedido_id: string | null;
  criado_em: Date | string;
}

interface CarteiraRow {
  id: string;
  nome: string;
  vinculo: string;
  unidade: string;
  saldo: number;
}

interface TransacaoRow {
  id: string;
  usuario_id: string;
  tipo: TipoTransacaoCarteira;
  valor: number;
  saldo_apos: number;
  descricao: string;
  correlation_id: string | null;
  criado_em: Date | string;
}

function mapPagamento(row: PagamentoRow): RegistroPagamento {
  return {
    chave: row.chave_idempotencia,
    pedidoId: row.pedido_id,
    tentativaId: row.tentativa_id,
    usuarioId: row.usuario_id,
    valor: Number(row.valor),
    estado: row.estado,
    saldoApos: row.saldo_apos !== null ? Number(row.saldo_apos) : null,
    codigoErro: row.codigo_erro,
    motivo: row.motivo,
    correlationId: row.correlation_id,
    criadoEm: new Date(row.criado_em).toISOString(),
  };
}

function mapEventoLedger(row: LedgerRow): EventoLedger {
  return {
    id: row.id,
    usuarioId: row.usuario_id,
    tipo: row.tipo,
    valor: Number(row.valor),
    saldoApos: Number(row.saldo_apos),
    descricao: row.descricao,
    correlationId: row.correlation_id || undefined,
    pedidoId: row.pedido_id || undefined,
    criadoEm: new Date(row.criado_em).toISOString(),
  };
}

function mapPerfil(row: CarteiraRow): PerfilUsuario {
  return {
    id: row.id,
    nome: row.nome,
    vinculo: row.vinculo,
    unidade: row.unidade,
    saldo: Number(row.saldo),
  };
}

function mapTransacao(row: TransacaoRow): TransacaoCarteira {
  return {
    id: row.id,
    usuarioId: row.usuario_id,
    tipo: row.tipo,
    valor: Number(row.valor),
    saldoApos: Number(row.saldo_apos),
    descricao: row.descricao,
    correlationId: row.correlation_id || undefined,
    criadoEm: new Date(row.criado_em).toISOString(),
  };
}

async function initSchemaAndSeed(pool: Pool): Promise<void> {
  await waitForPoolReady(pool, 'pagamento');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`
      CREATE TABLE IF NOT EXISTS carteiras (
        id TEXT PRIMARY KEY,
        nome TEXT NOT NULL,
        vinculo TEXT NOT NULL,
        unidade TEXT NOT NULL,
        saldo DOUBLE PRECISION NOT NULL DEFAULT 0
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS transacoes_carteira (
        id TEXT PRIMARY KEY,
        usuario_id TEXT NOT NULL REFERENCES carteiras(id) ON DELETE CASCADE,
        tipo TEXT NOT NULL,
        valor DOUBLE PRECISION NOT NULL,
        saldo_apos DOUBLE PRECISION NOT NULL,
        descricao TEXT NOT NULL,
        correlation_id TEXT,
        criado_em TIMESTAMPTZ NOT NULL
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS pagamento_config (
        chave TEXT PRIMARY KEY,
        valor BOOLEAN NOT NULL
      );
    `);

    // RF-15: a restrição única garante idempotência mesmo sob requisições concorrentes.
    await client.query(`
      CREATE TABLE IF NOT EXISTS pagamentos (
        id TEXT PRIMARY KEY,
        pedido_id TEXT NOT NULL,
        tentativa_id TEXT NOT NULL,
        usuario_id TEXT NOT NULL,
        valor DOUBLE PRECISION NOT NULL,
        estado TEXT NOT NULL,
        saldo_apos DOUBLE PRECISION,
        codigo_erro TEXT,
        motivo TEXT,
        correlation_id TEXT NOT NULL,
        chave_idempotencia TEXT NOT NULL UNIQUE,
        criado_em TIMESTAMPTZ NOT NULL
      );
    `);

    // RF-16: ledger append-only; o saldo da carteira é o resultado consolidado destes eventos.
    await client.query(`
      CREATE TABLE IF NOT EXISTS ledger (
        id TEXT PRIMARY KEY,
        usuario_id TEXT NOT NULL,
        tipo TEXT NOT NULL,
        valor DOUBLE PRECISION NOT NULL,
        saldo_apos DOUBLE PRECISION NOT NULL,
        descricao TEXT NOT NULL,
        correlation_id TEXT,
        pedido_id TEXT,
        criado_em TIMESTAMPTZ NOT NULL
      );
    `);

    // BR-01: outbox no mesmo banco do agregado (eventos gravados na transação do comando).
    await client.query(SQL_CRIAR_OUTBOX);

    await client.query(
      `INSERT INTO pagamento_config (chave, valor)
       VALUES ('servico_indisponivel', FALSE)
       ON CONFLICT (chave) DO NOTHING`
    );

    const countCart = await client.query<{ total: number }>(
      'SELECT COUNT(*)::int AS total FROM carteiras'
    );
    if (countCart.rows[0].total === 0) {
      for (const perfil of seedPerfis) {
        await client.query(
          `INSERT INTO carteiras (id, nome, vinculo, unidade, saldo)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (id) DO NOTHING`,
          [perfil.id, perfil.nome, perfil.vinculo, perfil.unidade, perfil.saldo]
        );
      }

      for (const tx of seedTransacoes) {
        await client.query(
          `INSERT INTO transacoes_carteira (id, usuario_id, tipo, valor, saldo_apos, descricao, correlation_id, criado_em)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (id) DO NOTHING`,
          [
            tx.id,
            tx.usuarioId,
            tx.tipo,
            tx.valor,
            tx.saldoApos,
            tx.descricao,
            tx.correlationId ?? null,
            tx.criadoEm,
          ]
        );
        await client.query(
          `INSERT INTO ledger (id, usuario_id, tipo, valor, saldo_apos, descricao, correlation_id, pedido_id, criado_em)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           ON CONFLICT (id) DO NOTHING`,
          [
            `led-${tx.id}`,
            tx.usuarioId,
            tipoLedger(tx.tipo),
            tx.valor,
            tx.saldoApos,
            tx.descricao,
            tx.correlationId ?? null,
            pedidoNaDescricao(tx.descricao) ?? null,
            tx.criadoEm,
          ]
        );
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

export const pagamentoContext = {
  async init(): Promise<void> {
    const pool = getContextPool('pagamento');
    if (pool) {
      await initSchemaAndSeed(pool);
    }
  },

  async listarPerfis(): Promise<PerfilUsuario[]> {
    const pool = getContextPool('pagamento');
    if (!pool) {
      return Array.from(carteirasStore.values());
    }
    const res = await pool.query<CarteiraRow>(
      `SELECT id, nome, vinculo, unidade, saldo FROM carteiras ORDER BY id ASC`
    );
    return res.rows.map(mapPerfil);
  },

  async obterPerfil(usuarioId: string): Promise<PerfilUsuario | undefined> {
    const pool = getContextPool('pagamento');
    if (!pool) {
      return carteirasStore.get(usuarioId);
    }
    const res = await pool.query<CarteiraRow>(
      `SELECT id, nome, vinculo, unidade, saldo FROM carteiras WHERE id = $1`,
      [usuarioId]
    );
    return res.rows[0] ? mapPerfil(res.rows[0]) : undefined;
  },

  async obterCarteira(usuarioId: string): Promise<CarteiraSnapshot | null> {
    const pool = getContextPool('pagamento');
    if (!pool) {
      const perfil = carteirasStore.get(usuarioId);
      if (!perfil) return null;
      const txs = [...(transacoesStore.get(usuarioId) || [])].sort(
        (a, b) => new Date(b.criadoEm).getTime() - new Date(a.criadoEm).getTime()
      );
      return {
        perfil,
        transacoes: txs,
        pagamentoIndisponivel: servicoIndisponivel,
      };
    }

    const [perfilRes, txRes, cfgRes] = await Promise.all([
      pool.query<CarteiraRow>(
        `SELECT id, nome, vinculo, unidade, saldo FROM carteiras WHERE id = $1`,
        [usuarioId]
      ),
      pool.query<TransacaoRow>(
        `SELECT id, usuario_id, tipo, valor, saldo_apos, descricao, correlation_id, criado_em
         FROM transacoes_carteira
         WHERE usuario_id = $1
         ORDER BY criado_em DESC`,
        [usuarioId]
      ),
      pool.query<{ valor: boolean }>(
        `SELECT valor FROM pagamento_config WHERE chave = 'servico_indisponivel'`
      ),
    ]);

    if (!perfilRes.rows[0]) return null;
    return {
      perfil: mapPerfil(perfilRes.rows[0]),
      transacoes: txRes.rows.map(mapTransacao),
      pagamentoIndisponivel: Boolean(cfgRes.rows[0]?.valor),
    };
  },

  /** Ledger somente-leitura: usado pelo extrato e, no D6, pela reconstrução do saldo por replay. */
  async obterLedger(usuarioId: string): Promise<EventoLedger[]> {
    const pool = getContextPool('pagamento');
    if (!pool) {
      return ledgerStore
        .filter((evento) => evento.usuarioId === usuarioId)
        .sort((a, b) => new Date(a.criadoEm).getTime() - new Date(b.criadoEm).getTime())
        .map((evento) => ({ ...evento }));
    }

    const res = await pool.query<LedgerRow>(
      `SELECT id, usuario_id, tipo, valor, saldo_apos, descricao, correlation_id, pedido_id, criado_em
       FROM ledger
       WHERE usuario_id = $1
       ORDER BY criado_em ASC, id ASC`,
      [usuarioId]
    );
    return res.rows.map(mapEventoLedger);
  },

  async criarCarteiraUsuario(input: {
    id: string;
    nome: string;
    vinculo: string;
    unidade: string;
  }): Promise<PerfilUsuario> {
    const pool = getContextPool('pagamento');
    if (!pool) {
      const existente = carteirasStore.get(input.id);
      if (existente) return existente;
      const perfil: PerfilUsuario = {
        id: input.id,
        nome: input.nome,
        vinculo: input.vinculo,
        unidade: input.unidade,
        saldo: 0,
      };
      carteirasStore.set(input.id, perfil);
      transacoesStore.set(input.id, []);
      return perfil;
    }

    await pool.query(
      `INSERT INTO carteiras (id, nome, vinculo, unidade, saldo)
       VALUES ($1, $2, $3, $4, 0)
       ON CONFLICT (id) DO NOTHING`,
      [input.id, input.nome, input.vinculo, input.unidade]
    );
    return (await this.obterPerfil(input.id))!;
  },

  async setSimulacaoIndisponibilidade(indisponivel: boolean): Promise<boolean> {
    const pool = getContextPool('pagamento');
    if (!pool) {
      servicoIndisponivel = indisponivel;
      return servicoIndisponivel;
    }
    await pool.query(
      `INSERT INTO pagamento_config (chave, valor)
       VALUES ('servico_indisponivel', $1)
       ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor`,
      [indisponivel]
    );
    return indisponivel;
  },

  async isServicoIndisponivel(): Promise<boolean> {
    const pool = getContextPool('pagamento');
    if (!pool) {
      return servicoIndisponivel;
    }
    const res = await pool.query<{ valor: boolean }>(
      `SELECT valor FROM pagamento_config WHERE chave = 'servico_indisponivel'`
    );
    return Boolean(res.rows[0]?.valor);
  },

  async recarregarCarteira(usuarioId: string, valor: number): Promise<CarteiraSnapshot> {
    if (!Number.isFinite(valor) || valor <= 0 || valor > 1000) {
      throw Object.assign(
        new Error('Informe um valor de recarga válido entre R$ 0,01 e R$ 1.000,00.'),
        { status: 400, code: 'VALOR_INVALIDO' }
      );
    }

    const pool = getContextPool('pagamento');
    if (!pool) {
      if (servicoIndisponivel) {
        throw Object.assign(
          new Error('Serviço de Pagamento temporariamente indisponível para recargas. Nenhuma alteração foi feita no saldo.'),
          { status: 503, code: 'SERVICO_INDISPONIVEL' }
        );
      }
      const perfil = carteirasStore.get(usuarioId);
      if (!perfil) {
        throw Object.assign(new Error(`Usuário ${usuarioId} não encontrado.`), {
          status: 404,
          code: 'CARTEIRA_NAO_ENCONTRADA',
        });
      }
      const novoSaldo = Number((perfil.saldo + valor).toFixed(2));
      const atualizado: PerfilUsuario = { ...perfil, saldo: novoSaldo };
      carteirasStore.set(usuarioId, atualizado);

      const agora = new Date().toISOString();
      const txId = `tx-${Date.now().toString(36)}`;
      const lista = transacoesStore.get(usuarioId) || [];
      lista.push({
        id: txId,
        usuarioId,
        tipo: 'RECARGA',
        valor: Number(valor.toFixed(2)),
        saldoApos: novoSaldo,
        descricao: 'Recarga na carteira digital',
        criadoEm: agora,
      });
      transacoesStore.set(usuarioId, lista);
      ledgerStore.push({
        id: `led-${txId}`,
        usuarioId,
        tipo: 'CREDITO_RECARREGADO',
        valor: Number(valor.toFixed(2)),
        saldoApos: novoSaldo,
        descricao: 'Recarga na carteira digital',
        criadoEm: agora,
      });

      return (await this.obterCarteira(usuarioId))!;
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const cfg = await client.query<{ valor: boolean }>(
        `SELECT valor FROM pagamento_config WHERE chave = 'servico_indisponivel'`
      );
      if (cfg.rows[0]?.valor) {
        throw Object.assign(
          new Error('Serviço de Pagamento temporariamente indisponível para recargas. Nenhuma alteração foi feita no saldo.'),
          { status: 503, code: 'SERVICO_INDISPONIVEL' }
        );
      }

      const valorFixo = Number(valor.toFixed(2));
      const upd = await client.query<CarteiraRow>(
        `UPDATE carteiras
         SET saldo = ROUND((saldo + $1)::numeric, 2)::double precision
         WHERE id = $2
         RETURNING id, nome, vinculo, unidade, saldo`,
        [valorFixo, usuarioId]
      );

      if (!upd.rows[0]) {
        throw Object.assign(new Error(`Usuário ${usuarioId} não encontrado.`), {
          status: 404,
          code: 'CARTEIRA_NAO_ENCONTRADA',
        });
      }

      const novoSaldo = Number(upd.rows[0].saldo);
      const agora = new Date().toISOString();
      const txId = `tx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      await client.query(
        `INSERT INTO transacoes_carteira (id, usuario_id, tipo, valor, saldo_apos, descricao, criado_em)
         VALUES ($1, $2, 'RECARGA', $3, $4, 'Recarga na carteira digital', $5)`,
        [txId, usuarioId, valorFixo, novoSaldo, agora]
      );
      await client.query(
        `INSERT INTO ledger (id, usuario_id, tipo, valor, saldo_apos, descricao, criado_em)
         VALUES ($1, $2, 'CREDITO_RECARREGADO', $3, $4, 'Recarga na carteira digital', $5)`,
        [`led-${txId}`, usuarioId, valorFixo, novoSaldo, agora]
      );

      await client.query('COMMIT');
      return (await this.obterCarteira(usuarioId))!;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  },

  async cobrarPedido(input: {
    usuarioId: string;
    codigoPedido: string;
    paymentAttemptId: string;
    valor: number;
    correlationId: string;
  }): Promise<ResultadoCobranca> {
    const chave = chaveIdempotencia(input.codigoPedido, input.paymentAttemptId);
    const pool = getContextPool('pagamento');

    if (!pool) {
      const anterior = pagamentosStore.get(chave);
      if (anterior) return resultadoDoRegistro(anterior);

      const registrar = (
        estado: EstadoPagamento,
        saldoApos: number | null,
        codigoErro: string | null,
        motivo: string | null
      ) => {
        pagamentosStore.set(chave, {
          chave,
          pedidoId: input.codigoPedido,
          tentativaId: input.paymentAttemptId,
          usuarioId: input.usuarioId,
          valor: input.valor,
          estado,
          saldoApos,
          codigoErro,
          motivo,
          correlationId: input.correlationId,
          criadoEm: new Date().toISOString(),
        });
      };

      if (servicoIndisponivel) {
        const motivo = 'Serviço de Pagamento temporariamente indisponível (falha simulada).';
        registrar('RECUSADO', null, 'SERVICO_INDISPONIVEL', motivo);
        return { ok: false, codigoErro: 'SERVICO_INDISPONIVEL', motivo };
      }

      const perfil = carteirasStore.get(input.usuarioId);
      if (!perfil) {
        const motivo = `Carteira do usuário ${input.usuarioId} não encontrada.`;
        registrar('RECUSADO', null, 'SERVICO_INDISPONIVEL', motivo);
        return { ok: false, codigoErro: 'SERVICO_INDISPONIVEL', motivo };
      }

      if (perfil.saldo < input.valor) {
        const motivo = `Saldo insuficiente (R$ ${perfil.saldo.toFixed(2).replace('.', ',')} disponível para cobrança de R$ ${input.valor.toFixed(2).replace('.', ',')}).`;
        registrar('RECUSADO', null, 'SALDO_INSUFICIENTE', motivo);
        return { ok: false, codigoErro: 'SALDO_INSUFICIENTE', motivo };
      }

      const saldoApos = Number((perfil.saldo - input.valor).toFixed(2));
      carteirasStore.set(input.usuarioId, { ...perfil, saldo: saldoApos });

      const agora = new Date().toISOString();
      const txId = `tx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const descricao = `Cobrança do pedido ${input.codigoPedido}`;
      const lista = transacoesStore.get(input.usuarioId) || [];
      lista.push({
        id: txId,
        usuarioId: input.usuarioId,
        tipo: 'DEBITO_PEDIDO',
        valor: input.valor,
        saldoApos,
        descricao,
        correlationId: input.correlationId,
        criadoEm: agora,
      });
      transacoesStore.set(input.usuarioId, lista);
      ledgerStore.push({
        id: `led-${txId}`,
        usuarioId: input.usuarioId,
        tipo: 'DEBITO_EFETUADO',
        valor: input.valor,
        saldoApos,
        descricao,
        correlationId: input.correlationId,
        pedidoId: input.codigoPedido,
        criadoEm: agora,
      });
      registrar('APROVADO', saldoApos, null, null);

      return { ok: true, saldoApos };
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const registroAnterior = await client.query<PagamentoRow>(
        `SELECT id, pedido_id, tentativa_id, usuario_id, valor, estado, saldo_apos, codigo_erro, motivo, correlation_id, chave_idempotencia, criado_em
         FROM pagamentos WHERE chave_idempotencia = $1 FOR UPDATE`,
        [chave]
      );
      if (registroAnterior.rows[0]) {
        await client.query('COMMIT');
        return resultadoDoRegistro(mapPagamento(registroAnterior.rows[0]));
      }

      const registrarBanco = (
        estado: EstadoPagamento,
        saldoApos: number | null,
        codigoErro: string | null,
        motivo: string | null
      ) =>
        client.query(
          `INSERT INTO pagamentos (id, pedido_id, tentativa_id, usuario_id, valor, estado, saldo_apos, codigo_erro, motivo, correlation_id, chave_idempotencia, criado_em)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [
            `pag-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
            input.codigoPedido,
            input.paymentAttemptId,
            input.usuarioId,
            Number(input.valor.toFixed(2)),
            estado,
            saldoApos,
            codigoErro,
            motivo,
            input.correlationId,
            chave,
            new Date().toISOString(),
          ]
        );

      const cfg = await client.query<{ valor: boolean }>(
        `SELECT valor FROM pagamento_config WHERE chave = 'servico_indisponivel'`
      );
      if (cfg.rows[0]?.valor) {
        const motivo = 'Serviço de Pagamento temporariamente indisponível (falha simulada).';
        await registrarBanco('RECUSADO', null, 'SERVICO_INDISPONIVEL', motivo);
        await client.query('COMMIT');
        return { ok: false, codigoErro: 'SERVICO_INDISPONIVEL', motivo };
      }

      const valorFixo = Number(input.valor.toFixed(2));
      const deb = await client.query<{ saldo: number }>(
        `UPDATE carteiras
         SET saldo = ROUND((saldo - $1)::numeric, 2)::double precision
         WHERE id = $2 AND saldo >= $1
         RETURNING saldo`,
        [valorFixo, input.usuarioId]
      );

      if (!deb.rows[0]) {
        const existe = await client.query<{ saldo: number }>(
          `SELECT saldo FROM carteiras WHERE id = $1`,
          [input.usuarioId]
        );
        if (!existe.rows[0]) {
          const motivo = `Carteira do usuário ${input.usuarioId} não encontrada.`;
          await registrarBanco('RECUSADO', null, 'SERVICO_INDISPONIVEL', motivo);
          await client.query('COMMIT');
          return { ok: false, codigoErro: 'SERVICO_INDISPONIVEL', motivo };
        }
        const saldoAtual = Number(existe.rows[0].saldo);
        const motivo = `Saldo insuficiente (R$ ${saldoAtual.toFixed(2).replace('.', ',')} disponível para cobrança de R$ ${valorFixo.toFixed(2).replace('.', ',')}).`;
        await registrarBanco('RECUSADO', null, 'SALDO_INSUFICIENTE', motivo);
        await client.query('COMMIT');
        return { ok: false, codigoErro: 'SALDO_INSUFICIENTE', motivo };
      }

      const saldoApos = Number(deb.rows[0].saldo);
      const agora = new Date().toISOString();
      const txId = `tx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const descricao = `Cobrança do pedido ${input.codigoPedido}`;
      await client.query(
        `INSERT INTO transacoes_carteira (id, usuario_id, tipo, valor, saldo_apos, descricao, correlation_id, criado_em)
         VALUES ($1, $2, 'DEBITO_PEDIDO', $3, $4, $5, $6, $7)`,
        [txId, input.usuarioId, valorFixo, saldoApos, descricao, input.correlationId, agora]
      );
      await client.query(
        `INSERT INTO ledger (id, usuario_id, tipo, valor, saldo_apos, descricao, correlation_id, pedido_id, criado_em)
         VALUES ($1, $2, 'DEBITO_EFETUADO', $3, $4, $5, $6, $7, $8)`,
        [`led-${txId}`, input.usuarioId, valorFixo, saldoApos, descricao, input.correlationId, input.codigoPedido, agora]
      );
      await registrarBanco('APROVADO', saldoApos, null, null);

      await client.query('COMMIT');
      return { ok: true, saldoApos };
    } catch (err) {
      await client.query('ROLLBACK');
      // Concorrência: outra requisição gravou a mesma chave primeiro; devolve o resultado dela.
      if ((err as { code?: string }).code === '23505') {
        const registroConcorrente = await pool.query<PagamentoRow>(
          `SELECT id, pedido_id, tentativa_id, usuario_id, valor, estado, saldo_apos, codigo_erro, motivo, correlation_id, chave_idempotencia, criado_em
           FROM pagamentos WHERE chave_idempotencia = $1`,
          [chave]
        );
        if (registroConcorrente.rows[0]) {
          return resultadoDoRegistro(mapPagamento(registroConcorrente.rows[0]));
        }
      }
      throw err;
    } finally {
      client.release();
    }
  },

  async estornarCobranca(input: {
    usuarioId: string;
    codigoPedido: string;
    paymentAttemptId: string;
    valor: number;
    correlationId: string;
    motivo: string;
  }): Promise<number> {
    const chave = chaveIdempotencia(input.codigoPedido, input.paymentAttemptId);
    const pool = getContextPool('pagamento');

    if (!pool) {
      const registro = pagamentosStore.get(chave);
      // Compensação repetida não credita duas vezes.
      if (registro?.estado === 'ESTORNADO') return registro.saldoApos ?? 0;

      const perfil = carteirasStore.get(input.usuarioId);
      if (!perfil) {
        throw new Error(`Carteira ${input.usuarioId} não encontrada para estorno.`);
      }
      const saldoApos = Number((perfil.saldo + input.valor).toFixed(2));
      carteirasStore.set(input.usuarioId, { ...perfil, saldo: saldoApos });

      const agora = new Date().toISOString();
      const txId = `tx-est-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const descricao = `Estorno automático do pedido ${input.codigoPedido} (${input.motivo})`;
      const lista = transacoesStore.get(input.usuarioId) || [];
      lista.push({
        id: txId,
        usuarioId: input.usuarioId,
        tipo: 'ESTORNO_COMPENSACAO',
        valor: input.valor,
        saldoApos,
        descricao,
        correlationId: input.correlationId,
        criadoEm: agora,
      });
      transacoesStore.set(input.usuarioId, lista);
      ledgerStore.push({
        id: `led-${txId}`,
        usuarioId: input.usuarioId,
        tipo: 'ESTORNO_EFETUADO',
        valor: input.valor,
        saldoApos,
        descricao,
        correlationId: input.correlationId,
        pedidoId: input.codigoPedido,
        criadoEm: agora,
      });
      pagamentosStore.set(chave, {
        chave,
        pedidoId: input.codigoPedido,
        tentativaId: input.paymentAttemptId,
        usuarioId: input.usuarioId,
        valor: input.valor,
        estado: 'ESTORNADO',
        saldoApos,
        codigoErro: null,
        motivo: input.motivo,
        correlationId: input.correlationId,
        criadoEm: agora,
      });

      return saldoApos;
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const registroRes = await client.query<PagamentoRow>(
        `SELECT id, pedido_id, tentativa_id, usuario_id, valor, estado, saldo_apos, codigo_erro, motivo, correlation_id, chave_idempotencia, criado_em
         FROM pagamentos WHERE chave_idempotencia = $1 FOR UPDATE`,
        [chave]
      );
      if (registroRes.rows[0]?.estado === 'ESTORNADO') {
        await client.query('COMMIT');
        return Number(registroRes.rows[0].saldo_apos ?? 0);
      }

      const valorFixo = Number(input.valor.toFixed(2));
      const upd = await client.query<{ saldo: number }>(
        `UPDATE carteiras
         SET saldo = ROUND((saldo + $1)::numeric, 2)::double precision
         WHERE id = $2
         RETURNING saldo`,
        [valorFixo, input.usuarioId]
      );
      if (!upd.rows[0]) {
        throw new Error(`Carteira ${input.usuarioId} não encontrada para estorno.`);
      }

      const saldoApos = Number(upd.rows[0].saldo);
      const agora = new Date().toISOString();
      const txId = `tx-est-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const descricao = `Estorno automático do pedido ${input.codigoPedido} (${input.motivo})`;
      await client.query(
        `INSERT INTO transacoes_carteira (id, usuario_id, tipo, valor, saldo_apos, descricao, correlation_id, criado_em)
         VALUES ($1, $2, 'ESTORNO_COMPENSACAO', $3, $4, $5, $6, $7)`,
        [txId, input.usuarioId, valorFixo, saldoApos, descricao, input.correlationId, agora]
      );
      await client.query(
        `INSERT INTO ledger (id, usuario_id, tipo, valor, saldo_apos, descricao, correlation_id, pedido_id, criado_em)
         VALUES ($1, $2, 'ESTORNO_EFETUADO', $3, $4, $5, $6, $7, $8)`,
        [`led-${txId}`, input.usuarioId, valorFixo, saldoApos, descricao, input.correlationId, input.codigoPedido, agora]
      );

      if (registroRes.rows[0]) {
        await client.query(
          `UPDATE pagamentos SET estado = 'ESTORNADO', saldo_apos = $2 WHERE chave_idempotencia = $1`,
          [chave, saldoApos]
        );
      } else {
        await client.query(
          `INSERT INTO pagamentos (id, pedido_id, tentativa_id, usuario_id, valor, estado, saldo_apos, codigo_erro, motivo, correlation_id, chave_idempotencia, criado_em)
           VALUES ($1, $2, $3, $4, $5, 'ESTORNADO', $6, NULL, $7, $8, $9, $10)`,
          [
            `pag-est-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
            input.codigoPedido,
            input.paymentAttemptId,
            input.usuarioId,
            valorFixo,
            saldoApos,
            input.motivo,
            input.correlationId,
            chave,
            agora,
          ]
        );
      }

      await client.query('COMMIT');
      return saldoApos;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  },
};
