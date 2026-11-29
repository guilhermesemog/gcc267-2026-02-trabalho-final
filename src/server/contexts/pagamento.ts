import { Pool } from 'pg';
import {
  CarteiraSnapshot,
  EstadoSnapshotCarteira,
  EventoLedger,
  ModoFalhaGateway,
  PerfilUsuario,
  ResultadoCobranca,
  ResultadoReplayCarteira,
  TipoEventoLedger,
  TipoTransacaoCarteira,
  TransacaoCarteira,
  isModoFalhaGateway,
} from '../../types/ru';
import { getContextPool, waitForPoolReady } from '../db/pools';
import { SQL_CRIAR_OUTBOX } from '../readmodel/outbox';

// Armazenamento isolado em memória (fallback quando DATABASE_URL_PAGAMENTO não estiver definida)
const carteirasStore = new Map<string, PerfilUsuario>();
const transacoesStore = new Map<string, TransacaoCarteira[]>();
// ADR-015: o perfil em memória materializa o snapshot; o saldo derivado vem do ledger.
const snapshotEventoIdStore = new Map<string, string | null>();
// Controle de idempotência (RF-15) e lançamentos contábeis imutáveis (RF-16).
const pagamentosStore = new Map<string, RegistroPagamento>();
const ledgerStore: EventoLedger[] = [];
let servicoIndisponivel = false;

/**
 * ADR-017/spec reduzida RF-4: modo do gateway simulado. A variável de ambiente é o
 * valor inicial; `POST /admin/gateway/falha` passa a ser a interface administrativa
 * (a flag booleana legada continua valendo como alias de `timeout`/`normal`).
 */
const modoFalhaDoAmbiente = (): ModoFalhaGateway => {
  const valor = (process.env.GATEWAY_FALHA_MODE ?? '').trim().toLowerCase();
  return isModoFalhaGateway(valor) ? valor : 'normal';
};
let modoFalhaGateway = modoFalhaDoAmbiente();

/** ADR-015: a cada 10 eventos desde o último snapshot o estado é compactado. */
const LIMIAR_SNAPSHOT = 10;
/** Migração idempotente uma única vez: bitmap de snapshot para bancos já existentes. */
const CHAVE_MIGRACAO_SNAPSHOT = 'snapshot_carteira_v1';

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

/** ADR-015: crédito e estorno somam; débito subtrai. */
const sinalEvento = (tipo: TipoEventoLedger): 1 | -1 =>
  tipo === 'DEBITO_EFETUADO' ? -1 : 1;

const arredondarSaldo = (valor: number): number => Number(valor.toFixed(2));

/** IDs monotonicamente únicos no fallback em memória (evita colisão no mesmo milissegundo). */
let contadorTransacao = 0;
const novoIdTransacao = (prefixo = 'tx') =>
  `${prefixo}-${Date.now().toString(36)}-${(contadorTransacao++).toString(36)}`;

/** Ordem de append do ledger em memória (sequência de inserção, sem UPDATE/DELETE). */
const eventosLedgerMemoria = (usuarioId: string) =>
  ledgerStore.filter((evento) => evento.usuarioId === usuarioId);

function eventosAposSnapshotMemoria(
  usuarioId: string,
  snapshotEventoId: string | null
): EventoLedger[] {
  const eventos = eventosLedgerMemoria(usuarioId);
  if (!snapshotEventoId) return eventos;
  const indice = eventos.findIndex((evento) => evento.id === snapshotEventoId);
  return indice < 0 ? eventos : eventos.slice(indice + 1);
}

function estadoSnapshotMemoria(usuarioId: string): EstadoSnapshotCarteira | null {
  const perfil = carteirasStore.get(usuarioId);
  if (!perfil) return null;
  const snapshotEventoId = snapshotEventoIdStore.get(usuarioId) ?? null;
  const posteriores = eventosAposSnapshotMemoria(usuarioId, snapshotEventoId);
  const saldoDerivado = arredondarSaldo(
    perfil.saldo + posteriores.reduce((soma, e) => soma + sinalEvento(e.tipo) * e.valor, 0)
  );
  return {
    usuarioId,
    perfil: { ...perfil, saldo: saldoDerivado },
    saldoSnapshot: perfil.saldo,
    snapshotEventoId,
    eventosAposSnapshot: posteriores.length,
    totalEventos: eventosLedgerMemoria(usuarioId).length,
    saldoDerivado,
  };
}

/** Grava o evento e compacta o snapshot ao atingir 10 eventos desde o último. */
function anexarEventoMemoria(
  usuarioId: string,
  evento: EventoLedger,
  saldoApos: number
): boolean {
  ledgerStore.push(evento);
  const total = eventosAposSnapshotMemoria(
    usuarioId,
    snapshotEventoIdStore.get(usuarioId) ?? null
  ).length;
  if (total < LIMIAR_SNAPSHOT) return false;
  const perfil = carteirasStore.get(usuarioId);
  if (perfil) carteirasStore.set(usuarioId, { ...perfil, saldo: saldoApos });
  snapshotEventoIdStore.set(usuarioId, evento.id);
  return true;
}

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
  // Os eventos de seed já estão consolidados no saldo inicial: são o snapshot inicial.
  snapshotEventoIdStore.set(tx.usuarioId, `led-${tx.id}`);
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
  seq?: string | number;
}

interface CarteiraRow {
  id: string;
  nome: string;
  vinculo: string;
  unidade: string;
  saldo: number;
  snapshot_evento_id?: string | null;
}

/** Estado lido do banco já com o saldo derivado de snapshot + eventos posteriores. */
interface EstadoCarteira {
  perfil: PerfilUsuario;
  perfilSnapshot: PerfilUsuario;
  snapshotEventoId: string | null;
  snapshotSeq: number;
  eventos: EventoLedger[];
  saldoDerivado: number;
}

type QueryableCarteira = Pool | import('pg').PoolClient;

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

const COLUNAS_LEDGER = `id, usuario_id, tipo, valor, saldo_apos, descricao, correlation_id, pedido_id, criado_em`;

/** Lê o snapshot e deriva o saldo somente dos eventos posteriores a ele (ADR-015). */
async function lerEstadoCarteira(
  q: QueryableCarteira,
  usuarioId: string,
  bloquear = false
): Promise<EstadoCarteira | null> {
  const res = await q.query<CarteiraRow>(
    `SELECT id, nome, vinculo, unidade, saldo, snapshot_evento_id
     FROM carteiras WHERE id = $1 ${bloquear ? 'FOR UPDATE' : ''}`,
    [usuarioId]
  );
  const row = res.rows[0];
  if (!row) return null;

  const snapshotEventoId = row.snapshot_evento_id ?? null;
  let snapshotSeq = 0;
  if (snapshotEventoId) {
    const seqRes = await q.query<{ seq: string | number }>(
      `SELECT seq FROM ledger WHERE id = $1 AND usuario_id = $2`,
      [snapshotEventoId, usuarioId]
    );
    if (seqRes.rows[0]) snapshotSeq = Number(seqRes.rows[0].seq);
  }

  const eventosRes = await q.query<LedgerRow>(
    `SELECT ${COLUNAS_LEDGER} FROM ledger
     WHERE usuario_id = $1 AND seq > $2
     ORDER BY seq ASC`,
    [usuarioId, snapshotSeq]
  );
  const eventos = eventosRes.rows.map(mapEventoLedger);
  const perfilSnapshot = mapPerfil(row);
  const saldoDerivado = arredondarSaldo(
    Number(row.saldo) + eventos.reduce((soma, e) => soma + sinalEvento(e.tipo) * e.valor, 0)
  );

  return {
    perfil: { ...perfilSnapshot, saldo: saldoDerivado },
    perfilSnapshot,
    snapshotEventoId,
    snapshotSeq,
    eventos,
    saldoDerivado,
  };
}

interface NovoEventoCarteira {
  txId: string;
  tipo: TipoEventoLedger;
  valor: number;
  saldoApos: number;
  descricao: string;
  correlationId?: string;
  pedidoId?: string;
  criadoEm: string;
}

/** Append-only no ledger; compacta o snapshot na mesma transação ao atingir 10 eventos. */
async function anexarEventoPg(
  client: import('pg').PoolClient,
  estado: EstadoCarteira,
  entrada: NovoEventoCarteira
): Promise<string> {
  const eventoId = `led-${entrada.txId}`;
  await client.query(
    `INSERT INTO ledger (id, usuario_id, tipo, valor, saldo_apos, descricao, correlation_id, pedido_id, criado_em)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      eventoId,
      estado.perfil.id,
      entrada.tipo,
      entrada.valor,
      entrada.saldoApos,
      entrada.descricao,
      entrada.correlationId ?? null,
      entrada.pedidoId ?? null,
      entrada.criadoEm,
    ]
  );
  if (estado.eventos.length + 1 >= LIMIAR_SNAPSHOT) {
    await client.query(`UPDATE carteiras SET saldo = $1, snapshot_evento_id = $2 WHERE id = $3`, [
      entrada.saldoApos,
      eventoId,
      estado.perfil.id,
    ]);
  }
  return eventoId;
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

    // ADR-017: configuração do modo do gateway, separada da flag booleana legada.
    await client.query(`
      CREATE TABLE IF NOT EXISTS gateway_falha_config (
        chave TEXT PRIMARY KEY,
        modo TEXT NOT NULL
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

    // ADR-015: migração idempotente do snapshot (coluna nova) e da ordem sequencial dos eventos.
    await client.query(`ALTER TABLE carteiras ADD COLUMN IF NOT EXISTS snapshot_evento_id TEXT`);
    await client.query(`ALTER TABLE ledger ADD COLUMN IF NOT EXISTS seq BIGSERIAL`);

    // BR-01: outbox no mesmo banco do agregado (eventos gravados na transação do comando).
    await client.query(SQL_CRIAR_OUTBOX);

    await client.query(
      `INSERT INTO pagamento_config (chave, valor)
       VALUES ('servico_indisponivel', FALSE)
       ON CONFLICT (chave) DO NOTHING`
    );
    await client.query(
      `INSERT INTO gateway_falha_config (chave, modo) VALUES ('modo', $1)
       ON CONFLICT (chave) DO NOTHING`,
      [modoFalhaGateway]
    );
    const modoPersistido = await client.query<{ modo: string }>(
      `SELECT modo FROM gateway_falha_config WHERE chave = 'modo'`
    );
    if (isModoFalhaGateway(modoPersistido?.rows?.[0]?.modo)) {
      modoFalhaGateway = modoPersistido.rows[0].modo;
    }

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

    // ADR-015: uma única vez, consolida bancos já existentes como snapshot do ledger.
    // O replay é a origem da verdade; nenhum evento é alterado ou removido.
    const migrado = await client.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM pagamento_config WHERE chave = $1`,
      [CHAVE_MIGRACAO_SNAPSHOT]
    );
    if (migrado.rows[0].total === 0) {
      await client.query(
        `UPDATE carteiras c
         SET saldo = COALESCE((
               SELECT ROUND(SUM(CASE WHEN l.tipo = 'DEBITO_EFETUADO' THEN -l.valor ELSE l.valor END)::numeric, 2)::double precision
               FROM ledger l WHERE l.usuario_id = c.id
             ), 0),
             snapshot_evento_id = (
               SELECT l2.id FROM ledger l2 WHERE l2.usuario_id = c.id ORDER BY l2.seq DESC LIMIT 1
             )`
      );
      await client.query(
        `INSERT INTO pagamento_config (chave, valor) VALUES ($1, TRUE)
         ON CONFLICT (chave) DO NOTHING`,
        [CHAVE_MIGRACAO_SNAPSHOT]
      );
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Flag booleana legada: continua sendo a origem de `timeout`/`normal`. */
async function definirIndisponibilidade(indisponivel: boolean): Promise<boolean> {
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
}

/** Lê o modo persistido para que todos os perfis de serviço vejam a mesma configuração. */
async function obterModoFalhaGateway(): Promise<ModoFalhaGateway> {
  const pool = getContextPool('pagamento');
  if (!pool) return modoFalhaGateway;
  const res = await pool.query<{ modo: string }>(
    `SELECT modo FROM gateway_falha_config WHERE chave = 'modo'`
  );
  const modo = res?.rows?.[0]?.modo;
  return isModoFalhaGateway(modo) ? modo : modoFalhaGateway;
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
      return Array.from(carteirasStore.keys()).map((id) => estadoSnapshotMemoria(id)!.perfil);
    }
    const ids = await pool.query<{ id: string }>(`SELECT id FROM carteiras ORDER BY id ASC`);
    const perfis: PerfilUsuario[] = [];
    for (const row of ids.rows) {
      const estado = await lerEstadoCarteira(pool, row.id);
      if (estado) perfis.push(estado.perfil);
    }
    return perfis;
  },

  async obterPerfil(usuarioId: string): Promise<PerfilUsuario | undefined> {
    const pool = getContextPool('pagamento');
    if (!pool) {
      return estadoSnapshotMemoria(usuarioId)?.perfil;
    }
    return (await lerEstadoCarteira(pool, usuarioId))?.perfil;
  },

  async obterCarteira(usuarioId: string): Promise<CarteiraSnapshot | null> {
    const pool = getContextPool('pagamento');
    if (!pool) {
      const estado = estadoSnapshotMemoria(usuarioId);
      if (!estado) return null;
      const txs = [...(transacoesStore.get(usuarioId) || [])].sort(
        (a, b) => new Date(b.criadoEm).getTime() - new Date(a.criadoEm).getTime()
      );
      return {
        perfil: estado.perfil,
        transacoes: txs,
        pagamentoIndisponivel: servicoIndisponivel,
        snapshotEventoId: estado.snapshotEventoId,
        eventosAposSnapshot: estado.eventosAposSnapshot,
      };
    }

    const estado = await lerEstadoCarteira(pool, usuarioId);
    if (!estado) return null;
    const [txRes, cfgRes] = await Promise.all([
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

    return {
      perfil: estado.perfil,
      transacoes: txRes.rows.map(mapTransacao),
      pagamentoIndisponivel: Boolean(cfgRes.rows[0]?.valor),
      snapshotEventoId: estado.snapshotEventoId,
      eventosAposSnapshot: estado.eventos.length,
    };
  },

  /** ADR-015: estado do snapshot e quantidade de eventos lidos para derivar o saldo. */
  async obterEstadoSnapshotCarteira(usuarioId: string): Promise<EstadoSnapshotCarteira | null> {
    const pool = getContextPool('pagamento');
    if (!pool) return estadoSnapshotMemoria(usuarioId);

    const estado = await lerEstadoCarteira(pool, usuarioId);
    if (!estado) return null;
    const total = await pool.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM ledger WHERE usuario_id = $1`,
      [usuarioId]
    );
    return {
      usuarioId,
      perfil: estado.perfil,
      saldoSnapshot: estado.perfilSnapshot.saldo,
      snapshotEventoId: estado.snapshotEventoId,
      eventosAposSnapshot: estado.eventos.length,
      totalEventos: total.rows[0].total,
      saldoDerivado: estado.saldoDerivado,
    };
  },

  /** Ledger somente-leitura: event store da carteira (ADR-015). */
  async obterLedger(usuarioId: string): Promise<EventoLedger[]> {
    const pool = getContextPool('pagamento');
    if (!pool) {
      return eventosLedgerMemoria(usuarioId).map((evento) => ({ ...evento }));
    }

    const res = await pool.query<LedgerRow>(
      `SELECT ${COLUNAS_LEDGER} FROM ledger
       WHERE usuario_id = $1
       ORDER BY seq ASC, criado_em ASC`,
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
      snapshotEventoIdStore.set(input.id, null);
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

  setSimulacaoIndisponibilidade(indisponivel: boolean): Promise<boolean> {
    return definirIndisponibilidade(indisponivel);
  },

  /** ADR-017: alterna o modo do gateway; `timeout` reusa a indisponibilidade transitória. */
  async setModoFalhaGateway(modo: ModoFalhaGateway): Promise<ModoFalhaGateway> {
    const pool = getContextPool('pagamento');
    if (pool) {
      await pool.query(
        `INSERT INTO gateway_falha_config (chave, modo) VALUES ('modo', $1)
         ON CONFLICT (chave) DO UPDATE SET modo = EXCLUDED.modo`,
        [modo]
      );
    }
    modoFalhaGateway = modo;
    await definirIndisponibilidade(modo === 'timeout');
    return modo;
  },

  obterModoFalhaGateway(): Promise<ModoFalhaGateway> {
    return obterModoFalhaGateway();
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
      const estado = estadoSnapshotMemoria(usuarioId);
      if (!estado) {
        throw Object.assign(new Error(`Usuário ${usuarioId} não encontrado.`), {
          status: 404,
          code: 'CARTEIRA_NAO_ENCONTRADA',
        });
      }

      const valorFixo = Number(valor.toFixed(2));
      const novoSaldo = arredondarSaldo(estado.saldoDerivado + valorFixo);
      const agora = new Date().toISOString();
      const txId = novoIdTransacao();
      const lista = transacoesStore.get(usuarioId) || [];
      lista.push({
        id: txId,
        usuarioId,
        tipo: 'RECARGA',
        valor: valorFixo,
        saldoApos: novoSaldo,
        descricao: 'Recarga na carteira digital',
        criadoEm: agora,
      });
      transacoesStore.set(usuarioId, lista);
      anexarEventoMemoria(
        usuarioId,
        {
          id: `led-${txId}`,
          usuarioId,
          tipo: 'CREDITO_RECARREGADO',
          valor: valorFixo,
          saldoApos: novoSaldo,
          descricao: 'Recarga na carteira digital',
          criadoEm: agora,
        },
        novoSaldo
      );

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

      const estado = await lerEstadoCarteira(client, usuarioId, true);
      if (!estado) {
        throw Object.assign(new Error(`Usuário ${usuarioId} não encontrado.`), {
          status: 404,
          code: 'CARTEIRA_NAO_ENCONTRADA',
        });
      }

      const valorFixo = Number(valor.toFixed(2));
      const novoSaldo = arredondarSaldo(estado.saldoDerivado + valorFixo);
      const agora = new Date().toISOString();
      const txId = `tx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      await client.query(
        `INSERT INTO transacoes_carteira (id, usuario_id, tipo, valor, saldo_apos, descricao, criado_em)
         VALUES ($1, $2, 'RECARGA', $3, $4, 'Recarga na carteira digital', $5)`,
        [txId, usuarioId, valorFixo, novoSaldo, agora]
      );
      await anexarEventoPg(client, estado, {
        txId,
        tipo: 'CREDITO_RECARREGADO',
        valor: valorFixo,
        saldoApos: novoSaldo,
        descricao: 'Recarga na carteira digital',
        criadoEm: agora,
      });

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

      if ((await obterModoFalhaGateway()) === 'recusar') {
        const motivo = 'Pagamento recusado pelo gateway simulado (modo recusar).';
        // Reusa o código de recusa existente: a SAGA compensa sem estorno nem cobrança.
        registrar('RECUSADO', null, 'SALDO_INSUFICIENTE', motivo);
        return { ok: false, codigoErro: 'SALDO_INSUFICIENTE', motivo };
      }

      const estado = estadoSnapshotMemoria(input.usuarioId);
      if (!estado) {
        const motivo = `Carteira do usuário ${input.usuarioId} não encontrada.`;
        registrar('RECUSADO', null, 'SERVICO_INDISPONIVEL', motivo);
        return { ok: false, codigoErro: 'SERVICO_INDISPONIVEL', motivo };
      }

      if (estado.saldoDerivado < input.valor) {
        const motivo = `Saldo insuficiente (R$ ${estado.saldoDerivado.toFixed(2).replace('.', ',')} disponível para cobrança de R$ ${input.valor.toFixed(2).replace('.', ',')}).`;
        registrar('RECUSADO', null, 'SALDO_INSUFICIENTE', motivo);
        return { ok: false, codigoErro: 'SALDO_INSUFICIENTE', motivo };
      }

      const saldoApos = arredondarSaldo(estado.saldoDerivado - input.valor);
      const agora = new Date().toISOString();
      const txId = novoIdTransacao();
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
      anexarEventoMemoria(
        input.usuarioId,
        {
          id: `led-${txId}`,
          usuarioId: input.usuarioId,
          tipo: 'DEBITO_EFETUADO',
          valor: input.valor,
          saldoApos,
          descricao,
          correlationId: input.correlationId,
          pedidoId: input.codigoPedido,
          criadoEm: agora,
        },
        saldoApos
      );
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

      if ((await obterModoFalhaGateway()) === 'recusar') {
        const motivo = 'Pagamento recusado pelo gateway simulado (modo recusar).';
        await registrarBanco('RECUSADO', null, 'SALDO_INSUFICIENTE', motivo);
        await client.query('COMMIT');
        return { ok: false, codigoErro: 'SALDO_INSUFICIENTE', motivo };
      }

      const valorFixo = Number(input.valor.toFixed(2));
      const estado = await lerEstadoCarteira(client, input.usuarioId, true);
      if (!estado) {
        const motivo = `Carteira do usuário ${input.usuarioId} não encontrada.`;
        await registrarBanco('RECUSADO', null, 'SERVICO_INDISPONIVEL', motivo);
        await client.query('COMMIT');
        return { ok: false, codigoErro: 'SERVICO_INDISPONIVEL', motivo };
      }
      if (estado.saldoDerivado < valorFixo) {
        const motivo = `Saldo insuficiente (R$ ${estado.saldoDerivado.toFixed(2).replace('.', ',')} disponível para cobrança de R$ ${valorFixo.toFixed(2).replace('.', ',')}).`;
        await registrarBanco('RECUSADO', null, 'SALDO_INSUFICIENTE', motivo);
        await client.query('COMMIT');
        return { ok: false, codigoErro: 'SALDO_INSUFICIENTE', motivo };
      }

      const saldoApos = arredondarSaldo(estado.saldoDerivado - valorFixo);
      const agora = new Date().toISOString();
      const txId = `tx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const descricao = `Cobrança do pedido ${input.codigoPedido}`;
      await client.query(
        `INSERT INTO transacoes_carteira (id, usuario_id, tipo, valor, saldo_apos, descricao, correlation_id, criado_em)
         VALUES ($1, $2, 'DEBITO_PEDIDO', $3, $4, $5, $6, $7)`,
        [txId, input.usuarioId, valorFixo, saldoApos, descricao, input.correlationId, agora]
      );
      await anexarEventoPg(client, estado, {
        txId,
        tipo: 'DEBITO_EFETUADO',
        valor: valorFixo,
        saldoApos,
        descricao,
        correlationId: input.correlationId,
        pedidoId: input.codigoPedido,
        criadoEm: agora,
      });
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

      const estado = estadoSnapshotMemoria(input.usuarioId);
      if (!estado) {
        throw new Error(`Carteira ${input.usuarioId} não encontrada para estorno.`);
      }
      const saldoApos = arredondarSaldo(estado.saldoDerivado + input.valor);

      const agora = new Date().toISOString();
      const txId = novoIdTransacao('tx-est');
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
      anexarEventoMemoria(
        input.usuarioId,
        {
          id: `led-${txId}`,
          usuarioId: input.usuarioId,
          tipo: 'ESTORNO_EFETUADO',
          valor: input.valor,
          saldoApos,
          descricao,
          correlationId: input.correlationId,
          pedidoId: input.codigoPedido,
          criadoEm: agora,
        },
        saldoApos
      );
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
      const estado = await lerEstadoCarteira(client, input.usuarioId, true);
      if (!estado) {
        throw new Error(`Carteira ${input.usuarioId} não encontrada para estorno.`);
      }

      const saldoApos = arredondarSaldo(estado.saldoDerivado + valorFixo);
      const agora = new Date().toISOString();
      const txId = `tx-est-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const descricao = `Estorno automático do pedido ${input.codigoPedido} (${input.motivo})`;
      await client.query(
        `INSERT INTO transacoes_carteira (id, usuario_id, tipo, valor, saldo_apos, descricao, correlation_id, criado_em)
         VALUES ($1, $2, 'ESTORNO_COMPENSACAO', $3, $4, $5, $6, $7)`,
        [txId, input.usuarioId, valorFixo, saldoApos, descricao, input.correlationId, agora]
      );
      await anexarEventoPg(client, estado, {
        txId,
        tipo: 'ESTORNO_EFETUADO',
        valor: valorFixo,
        saldoApos,
        descricao,
        correlationId: input.correlationId,
        pedidoId: input.codigoPedido,
        criadoEm: agora,
      });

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

  /**
   * ADR-015: recalcula o saldo do zero a partir do ledger e regrava o snapshot.
   * Não apaga nem reescreve `transacoes_carteira` (projeção incremental do extrato).
   */
  async reconstruirSaldoCarteira(usuarioId: string): Promise<ResultadoReplayCarteira> {
    const naoEncontrado = () =>
      Object.assign(new Error(`Carteira ${usuarioId} não encontrada para reconstrução.`), {
        status: 404,
        code: 'CARTEIRA_NAO_ENCONTRADA',
      });

    const pool = getContextPool('pagamento');
    if (!pool) {
      const perfil = carteirasStore.get(usuarioId);
      if (!perfil) throw naoEncontrado();
      const eventos = eventosLedgerMemoria(usuarioId);
      const saldo = arredondarSaldo(
        eventos.reduce((soma, e) => soma + sinalEvento(e.tipo) * e.valor, 0)
      );
      const snapshotEventoId = eventos.length ? eventos[eventos.length - 1].id : null;
      carteirasStore.set(usuarioId, { ...perfil, saldo });
      snapshotEventoIdStore.set(usuarioId, snapshotEventoId);
      return { usuarioId, saldo, eventosReplayados: eventos.length, snapshotEventoId };
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const carteira = await client.query<{ id: string }>(
        `SELECT id FROM carteiras WHERE id = $1 FOR UPDATE`,
        [usuarioId]
      );
      if (!carteira.rows[0]) throw naoEncontrado();

      const eventosRes = await client.query<LedgerRow>(
        `SELECT ${COLUNAS_LEDGER} FROM ledger WHERE usuario_id = $1 ORDER BY seq ASC`,
        [usuarioId]
      );
      const eventos = eventosRes.rows;
      const saldo = arredondarSaldo(
        eventos.reduce((soma, e) => soma + sinalEvento(e.tipo) * Number(e.valor), 0)
      );
      const snapshotEventoId = eventos.length ? eventos[eventos.length - 1].id : null;
      await client.query(`UPDATE carteiras SET saldo = $1, snapshot_evento_id = $2 WHERE id = $3`, [
        saldo,
        snapshotEventoId,
        usuarioId,
      ]);
      await client.query('COMMIT');
      return { usuarioId, saldo, eventosReplayados: eventos.length, snapshotEventoId };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  },
};
