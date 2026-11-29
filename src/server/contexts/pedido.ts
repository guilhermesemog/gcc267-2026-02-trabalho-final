import { randomBytes } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Pool } from 'pg';
import {
  Cardapio,
  CategoriaComensal,
  CategoriaRefeicao,
  Comanda,
  ItemComanda,
  derivarCategoriaComensal,
  PrecosPorCategoria,
  Prato,
  Refeicao,
  RefeicaoCardapio,
  StatusComanda,
} from '../../types/ru';
import { getContextPool, waitForPoolReady } from '../db/pools';
import { SQL_CRIAR_OUTBOX } from '../readmodel/outbox';

/**
 * ADR-013 / BR-05: estado retomável da SAGA no banco do Pedido. `saga.execucoes`
 * continua sendo apenas auditoria; esta tabela registra passo, estado e tentativas.
 */
export const SQL_CRIAR_SAGA_PEDIDO = `
  CREATE TABLE IF NOT EXISTS saga_pedido (
    pedido_id TEXT PRIMARY KEY,
    correlation_id TEXT NOT NULL UNIQUE,
    estado TEXT NOT NULL,
    passo_atual TEXT,
    tentativas INTEGER NOT NULL DEFAULT 0,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    motivo TEXT,
    criado_em TIMESTAMPTZ NOT NULL,
    atualizado_em TIMESTAMPTZ NOT NULL
  );
`;

// Armazenamento isolado em memória (fallback quando DATABASE_URL_PEDIDO não estiver definida)
const cardapioStore = new Map<string, Refeicao>();
const comandasStore = new Map<string, Comanda>();
// BR-02: modelo canônico em memória, espelhando pratos/cardapios/cardapio_itens/precos.
const pratosStore = new Map<string, Prato>();
const cardapiosStore = new Map<string, Cardapio>();
const itensCardapioStore = new Map<string, Map<string, boolean>>();
const precosCardapioStore = new Map<string, PrecosPorCategoria>();
let sequenciaComanda = 104;

/**
 * BR-02: o orquestrador da SAGA não conhece categorias. A rota HTTP informa o vínculo e a
 * data/refeição em um contexto assíncrono, e `montarItensComanda` o consulta. Evita estado
 * global entre requisições (AsyncLocalStorage) e mantém a fronteira dos contextos intacta.
 */
interface ContextoComensalPedido {
  vinculo?: string;
  data?: string;
  refeicao?: RefeicaoCardapio;
}

const contextoComensal = new AsyncLocalStorage<ContextoComensalPedido>();

export function executarComContextoPedido<T>(
  contexto: ContextoComensalPedido,
  executar: () => Promise<T>
): Promise<T> {
  return contextoComensal.run(contexto, executar);
}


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
const hojeIso = () => new Date().toISOString().slice(0, 10);
/** ID determinístico: permite seed e reexecuções idempotentes sem duplicar o cardápio do dia. */
const idCardapio = (data: string, refeicao: RefeicaoCardapio) =>
  `cardapio-${data}-${refeicao === 'almoço' ? 'almoco' : 'jantar'}`;

function semearModeloCardapioMemoria(): void {
  for (const item of seedCardapio) {
    pratosStore.set(item.id, {
      id: item.id,
      nome: item.nome,
      descricao: item.descricao,
      categoria: item.categoria,
      disponivel: item.disponivel,
      calorias: item.calorias,
      imagemUrl: item.imagemUrl,
    });
  }

  const data = hojeIso();
  for (const refeicao of ['almoço', 'jantar'] as const) {
    const id = idCardapio(data, refeicao);
    cardapiosStore.set(id, { id, data, refeicao, criadoEm: agoraIso() });
    const itens = new Map<string, boolean>();
    for (const item of seedCardapio) {
      itens.set(item.id, true);
    }
    itensCardapioStore.set(id, itens);
    // ADR-012: um preço explícito por categoria no cardápio; o seed preserva os valores atuais.
    precosCardapioStore.set(id, {
      ALUNO: 11.5,
      SERVIDOR: 11.5,
      VISITANTE: 11.5,
    });
  }
}

semearModeloCardapioMemoria();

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

interface PratoRow {
  id: string;
  nome: string;
  descricao: string;
  categoria: CategoriaRefeicao;
  disponivel: boolean;
  calorias: number | null;
  imagem_url: string | null;
}

interface CardapioRow {
  id: string;
  data: Date | string;
  refeicao: RefeicaoCardapio;
  criado_em: Date | string;
}

interface PrecoRow {
  categoria: CategoriaComensal;
  valor: number;
}

function dataIso(value: Date | string): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function mapPrato(row: PratoRow): Prato {
  return {
    id: row.id,
    nome: row.nome,
    descricao: row.descricao,
    categoria: row.categoria,
    disponivel: Boolean(row.disponivel),
    calorias: row.calorias !== null ? Number(row.calorias) : undefined,
    imagemUrl: row.imagem_url || undefined,
  };
}

function mapCardapio(row: CardapioRow): Cardapio {
  return {
    id: row.id,
    data: dataIso(row.data),
    refeicao: row.refeicao,
    criadoEm: new Date(row.criado_em).toISOString(),
  };
}

/** Converte as linhas de `precos` no mapa exposto aos clientes. */
function mapPrecos(rows: PrecoRow[]): PrecosPorCategoria {
  const precos: PrecosPorCategoria = {};
  for (const row of rows) {
    if (row.categoria === 'ALUNO' || row.categoria === 'SERVIDOR' || row.categoria === 'VISITANTE') {
      precos[row.categoria] = Number(row.valor);
    }
  }
  return precos;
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

    // BR-02 / ADR-012: cardápio por data+refeição, pratos e preço explícito por categoria.
    await client.query(`
      CREATE TABLE IF NOT EXISTS pratos (
        id TEXT PRIMARY KEY,
        nome TEXT NOT NULL,
        descricao TEXT NOT NULL,
        categoria TEXT NOT NULL,
        disponivel BOOLEAN NOT NULL DEFAULT TRUE,
        calorias INTEGER,
        imagem_url TEXT,
        criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS cardapios (
        id TEXT PRIMARY KEY,
        data DATE NOT NULL,
        refeicao TEXT NOT NULL,
        criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (data, refeicao)
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS cardapio_itens (
        id SERIAL PRIMARY KEY,
        cardapio_id TEXT NOT NULL REFERENCES cardapios(id) ON DELETE CASCADE,
        prato_id TEXT NOT NULL REFERENCES pratos(id) ON DELETE CASCADE,
        disponivel BOOLEAN NOT NULL DEFAULT TRUE,
        UNIQUE (cardapio_id, prato_id)
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS precos (
        cardapio_id TEXT NOT NULL REFERENCES cardapios(id) ON DELETE CASCADE,
        categoria TEXT NOT NULL,
        valor DOUBLE PRECISION NOT NULL CHECK (valor >= 0),
        PRIMARY KEY (cardapio_id, categoria)
      );
    `);

    // Seed idempotente: ON CONFLICT DO NOTHING preserva alterações feitas pelo operador.
    for (const prato of seedCardapio) {
      await client.query(
        `INSERT INTO pratos (id, nome, descricao, categoria, disponivel, calorias, imagem_url)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (id) DO NOTHING`,
        [
          prato.id,
          prato.nome,
          prato.descricao,
          prato.categoria,
          prato.disponivel,
          prato.calorias ?? null,
          prato.imagemUrl ?? null,
        ]
      );
    }
    const hoje = hojeIso();
    for (const refeicao of ['almoço', 'jantar'] as const) {
      const cardapioId = idCardapio(hoje, refeicao);
      await client.query(
        `INSERT INTO cardapios (id, data, refeicao) VALUES ($1, $2, $3)
         ON CONFLICT (id) DO NOTHING`,
        [cardapioId, hoje, refeicao]
      );
      for (const prato of seedCardapio) {
        await client.query(
          `INSERT INTO cardapio_itens (cardapio_id, prato_id, disponivel)
           VALUES ($1, $2, TRUE) ON CONFLICT (cardapio_id, prato_id) DO NOTHING`,
          [cardapioId, prato.id]
        );
      }
      for (const categoria of ['ALUNO', 'SERVIDOR', 'VISITANTE'] as CategoriaComensal[]) {
        await client.query(
          `INSERT INTO precos (cardapio_id, categoria, valor) VALUES ($1, $2, $3)
           ON CONFLICT (cardapio_id, categoria) DO NOTHING`,
          [cardapioId, categoria, 11.5]
        );
      }
    }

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

    // ADR-013: máquina de estados da SAGA (separada da auditoria em saga.execucoes).
    await client.query(SQL_CRIAR_SAGA_PEDIDO);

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

/** Prato → visão de cardápio usada pela UI e pelos contratos antigos. */
function pratoParaRefeicao(
  prato: Prato,
  precos: PrecosPorCategoria,
  cardapioId: string,
  data: string,
  refeicao: RefeicaoCardapio,
  disponivelNoCardapio = true
): Refeicao {
  return {
    id: prato.id,
    nome: prato.nome,
    descricao: prato.descricao,
    categoria: prato.categoria,
    preco: precos.ALUNO ?? Object.values(precos)[0] ?? 0,
    disponivel: prato.disponivel && disponivelNoCardapio,
    calorias: prato.calorias,
    imagemUrl: prato.imagemUrl,
    precos: { ...precos },
    data,
    refeicao,
    cardapioId,
  };
}

async function obterCardapioAlvo(data: string, refeicao: RefeicaoCardapio): Promise<Cardapio | undefined> {
  const pool = getContextPool('pedido');
  if (!pool) return cardapiosStore.get(idCardapio(data, refeicao));
  const res = await pool.query<CardapioRow>(
    `SELECT id, data, refeicao, criado_em FROM cardapios WHERE data = $1 AND refeicao = $2`,
    [data, refeicao]
  );
  return res.rows[0] ? mapCardapio(res.rows[0]) : undefined;
}

async function obterPrato(pratoId: string): Promise<Prato | undefined> {
  const pool = getContextPool('pedido');
  if (!pool) return pratosStore.get(pratoId);
  const res = await pool.query<PratoRow>(
    `SELECT id, nome, descricao, categoria, disponivel, calorias, imagem_url
     FROM pratos WHERE id = $1`,
    [pratoId]
  );
  return res.rows[0] ? mapPrato(res.rows[0]) : undefined;
}

async function obterPrecosCardapio(cardapioId: string): Promise<PrecosPorCategoria> {
  const pool = getContextPool('pedido');
  if (!pool) return { ...(precosCardapioStore.get(cardapioId) || {}) };
  const res = await pool.query<PrecoRow>(
    `SELECT categoria, valor FROM precos WHERE cardapio_id = $1`,
    [cardapioId]
  );
  return mapPrecos(res.rows);
}

async function obterItemCardapio(
  cardapioId: string,
  pratoId: string
): Promise<{ prato: Prato; disponivel: boolean } | undefined> {
  const pool = getContextPool('pedido');
  if (!pool) {
    const prato = pratosStore.get(pratoId);
    const itens = itensCardapioStore.get(cardapioId);
    if (!prato || !itens?.has(pratoId)) return undefined;
    return { prato, disponivel: itens.get(pratoId) !== false };
  }
  const res = await pool.query<PratoRow & { disponivel_item: boolean }>(
    `SELECT p.id, p.nome, p.descricao, p.categoria, p.disponivel, p.calorias, p.imagem_url,
            ci.disponivel AS disponivel_item
     FROM cardapio_itens ci
     JOIN pratos p ON p.id = ci.prato_id
     WHERE ci.cardapio_id = $1 AND ci.prato_id = $2`,
    [cardapioId, pratoId]
  );
  if (!res.rows[0]) return undefined;
  return { prato: mapPrato(res.rows[0]), disponivel: Boolean(res.rows[0].disponivel_item) };
}

async function definirDisponibilidadePrato(pratoId: string, disponivel: boolean): Promise<Prato | undefined> {
  const pool = getContextPool('pedido');
  if (!pool) {
    const prato = pratosStore.get(pratoId);
    if (!prato) return undefined;
    const atualizado = { ...prato, disponivel };
    pratosStore.set(pratoId, atualizado);
    return atualizado;
  }
  const res = await pool.query<PratoRow>(
    `UPDATE pratos SET disponivel = $2 WHERE id = $1
     RETURNING id, nome, descricao, categoria, disponivel, calorias, imagem_url`,
    [pratoId, disponivel]
  );
  return res.rows[0] ? mapPrato(res.rows[0]) : undefined;
}

/** Espelha o cadastro legado no modelo BR-02 para que a UI gestora continue funcionando. */
async function adicionarPratoAosCardapiosDoDia(pratoId: string, preco: number): Promise<void> {
  const data = hojeIso();
  const ids = (['almoço', 'jantar'] as const).map((refeicao) => idCardapio(data, refeicao));
  const pool = getContextPool('pedido');
  if (!pool) {
    for (const id of ids) {
      if (!cardapiosStore.has(id)) {
        cardapiosStore.set(id, {
          id,
          data,
          refeicao: id.includes('jantar') ? 'jantar' : 'almoço',
          criadoEm: agoraIso(),
        });
        precosCardapioStore.set(id, { ALUNO: preco, SERVIDOR: preco, VISITANTE: preco });
      }
      const itens = itensCardapioStore.get(id) || new Map<string, boolean>();
      itens.set(pratoId, true);
      itensCardapioStore.set(id, itens);
    }
    return;
  }
  for (const refeicao of ['almoço', 'jantar'] as const) {
    const id = idCardapio(data, refeicao);
    await pool.query(
      `INSERT INTO cardapios (id, data, refeicao) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING`,
      [id, data, refeicao]
    );
    for (const categoria of ['ALUNO', 'SERVIDOR', 'VISITANTE'] as CategoriaComensal[]) {
      await pool.query(
        `INSERT INTO precos (cardapio_id, categoria, valor) VALUES ($1, $2, $3)
         ON CONFLICT (cardapio_id, categoria) DO NOTHING`,
        [id, categoria, preco]
      );
    }
    await pool.query(
      `INSERT INTO cardapio_itens (cardapio_id, prato_id, disponivel) VALUES ($1, $2, TRUE)
       ON CONFLICT (cardapio_id, prato_id) DO NOTHING`,
      [id, pratoId]
    );
  }
}

async function definirPrecoNosCardapiosDoDia(preco: number): Promise<void> {
  const ids = (['almoço', 'jantar'] as const).map((refeicao) =>
    idCardapio(hojeIso(), refeicao)
  );
  const pool = getContextPool('pedido');
  if (!pool) {
    for (const id of ids) {
      const precos = precosCardapioStore.get(id);
      if (precos) {
        precosCardapioStore.set(id, { ALUNO: preco, SERVIDOR: preco, VISITANTE: preco });
      }
    }
    return;
  }
  await pool.query(`UPDATE precos SET valor = $1 WHERE cardapio_id = ANY($2::text[])`, [preco, ids]);
}

async function atualizarPratoLegado(
  pratoId: string,
  input: {
    nome: string;
    descricao: string;
    categoria: CategoriaRefeicao;
    calorias?: number;
    disponivel?: boolean;
  }
): Promise<void> {
  const pool = getContextPool('pedido');
  if (!pool) {
    const prato = pratosStore.get(pratoId);
    if (prato) {
      pratosStore.set(pratoId, {
        ...prato,
        nome: input.nome,
        descricao: input.descricao,
        categoria: input.categoria,
        calorias: input.calorias,
        disponivel: typeof input.disponivel === 'boolean' ? input.disponivel : prato.disponivel,
      });
    }
    return;
  }
  await pool.query(
    `UPDATE pratos SET nome = $2, descricao = $3, categoria = $4, calorias = $5,
            disponivel = COALESCE($6, disponivel)
     WHERE id = $1`,
    [
      pratoId,
      input.nome,
      input.descricao,
      input.categoria,
      input.calorias ?? null,
      typeof input.disponivel === 'boolean' ? input.disponivel : null,
    ]
  );
}

async function removerPrato(pratoId: string): Promise<boolean> {
  const pool = getContextPool('pedido');
  if (!pool) {
    if (!pratosStore.delete(pratoId)) return false;
    for (const itens of itensCardapioStore.values()) {
      itens.delete(pratoId);
    }
    return true;
  }
  const res = await pool.query(`DELETE FROM pratos WHERE id = $1`, [pratoId]);
  return (res.rowCount ?? 0) > 0;
}

export const pedidoContext = {
  async init(): Promise<void> {
    const pool = getContextPool('pedido');
    if (pool) {
      await initSchemaAndSeed(pool);
    }
  },

  /** Sem filtro devolve o cardápio de hoje (almoço), contrato mantido para a UI atual. */
  async listarCardapio(
    filtro: { data?: string; refeicao?: RefeicaoCardapio } = {}
  ): Promise<Refeicao[]> {
    const data = filtro.data || hojeIso();
    const refeicao = filtro.refeicao || 'almoço';
    const cardapio = await obterCardapioAlvo(data, refeicao);
    if (!cardapio) return [];
    const precos = await obterPrecosCardapio(cardapio.id);

    const pool = getContextPool('pedido');
    if (!pool) {
      const itens = itensCardapioStore.get(cardapio.id) || new Map<string, boolean>();
      return Array.from(itens.entries())
        .map(([pratoId, disponivelItem]) => {
          const prato = pratosStore.get(pratoId);
          return prato
            ? pratoParaRefeicao(prato, precos, cardapio.id, data, refeicao, disponivelItem)
            : undefined;
        })
        .filter((item): item is Refeicao => Boolean(item));
    }

    const res = await pool.query<PratoRow & { disponivel_item: boolean }>(
      `SELECT p.id, p.nome, p.descricao, p.categoria, p.disponivel, p.calorias, p.imagem_url,
              ci.disponivel AS disponivel_item
       FROM cardapio_itens ci
       JOIN pratos p ON p.id = ci.prato_id
       WHERE ci.cardapio_id = $1
       ORDER BY ci.id ASC, p.id ASC`,
      [cardapio.id]
    );
    return res.rows.map((row) =>
      pratoParaRefeicao(
        mapPrato(row),
        precos,
        cardapio.id,
        cardapio.data,
        cardapio.refeicao,
        Boolean(row.disponivel_item)
      )
    );
  },

  async listarPratos(): Promise<Prato[]> {
    const pool = getContextPool('pedido');
    if (!pool) {
      return Array.from(pratosStore.values()).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    }
    const res = await pool.query<PratoRow>(
      `SELECT id, nome, descricao, categoria, disponivel, calorias, imagem_url
       FROM pratos ORDER BY criado_em ASC, id ASC`
    );
    return res.rows.map(mapPrato);
  },

  async cadastrarPrato(input: {
    nome: string;
    descricao: string;
    categoria: CategoriaRefeicao;
    calorias?: number;
    imagemUrl?: string;
  }): Promise<Prato> {
    const nomeLimpo = input.nome.trim();
    const existentes = await this.listarPratos();
    if (existentes.some((p) => p.nome.trim().toLowerCase() === nomeLimpo.toLowerCase())) {
      throw Object.assign(new Error(`Já existe um prato chamado "${nomeLimpo}".`), {
        status: 409,
        code: 'PRATO_DUPLICADO',
      });
    }

    const id = `prato-${String(existentes.length + 1).padStart(2, '0')}-${Date.now().toString(36).slice(-4)}`;
    const prato: Prato = {
      id,
      nome: nomeLimpo,
      descricao: input.descricao.trim(),
      categoria: input.categoria,
      disponivel: true,
      calorias: input.calorias,
      imagemUrl: input.imagemUrl,
    };
    const pool = getContextPool('pedido');
    if (!pool) {
      pratosStore.set(id, prato);
      return prato;
    }
    const res = await pool.query<PratoRow>(
      `INSERT INTO pratos (id, nome, descricao, categoria, disponivel, calorias, imagem_url)
       VALUES ($1, $2, $3, $4, TRUE, $5, $6)
       RETURNING id, nome, descricao, categoria, disponivel, calorias, imagem_url`,
      [id, prato.nome, prato.descricao, prato.categoria, prato.calorias ?? null, prato.imagemUrl ?? null]
    );
    return mapPrato(res.rows[0]);
  },

  /** Cria (ou remonta, de forma idempotente) o cardápio de uma data/refeição. */
  async criarCardapio(input: {
    data: string;
    refeicao: RefeicaoCardapio;
    itens: string[];
    precos: PrecosPorCategoria;
  }): Promise<Cardapio> {
    const precos: PrecosPorCategoria = {};
    for (const [categoria, valor] of Object.entries(input.precos)) {
      if (
        (categoria === 'ALUNO' || categoria === 'SERVIDOR' || categoria === 'VISITANTE') &&
        typeof valor === 'number' &&
        Number.isFinite(valor) &&
        valor >= 0
      ) {
        precos[categoria as CategoriaComensal] = Number(valor.toFixed(2));
      }
    }
    const itens = Array.from(new Set(input.itens));
    for (const pratoId of itens) {
      if (!(await obterPrato(pratoId))) {
        throw Object.assign(new Error(`Prato ${pratoId} não encontrado.`), {
          status: 404,
          code: 'PRATO_NAO_ENCONTRADO',
        });
      }
    }

    const cardapio: Cardapio = {
      id: idCardapio(input.data, input.refeicao),
      data: input.data,
      refeicao: input.refeicao,
      criadoEm: agoraIso(),
    };
    const pool = getContextPool('pedido');
    if (!pool) {
      cardapiosStore.set(cardapio.id, cardapio);
      itensCardapioStore.set(
        cardapio.id,
        new Map(itens.map((pratoId) => [pratoId, true]))
      );
      precosCardapioStore.set(cardapio.id, precos);
      return cardapio;
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO cardapios (id, data, refeicao) VALUES ($1, $2, $3)
         ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, refeicao = EXCLUDED.refeicao`,
        [cardapio.id, cardapio.data, cardapio.refeicao]
      );
      await client.query('DELETE FROM cardapio_itens WHERE cardapio_id = $1', [cardapio.id]);
      await client.query('DELETE FROM precos WHERE cardapio_id = $1', [cardapio.id]);
      for (const pratoId of itens) {
        await client.query(
          `INSERT INTO cardapio_itens (cardapio_id, prato_id, disponivel) VALUES ($1, $2, TRUE)`,
          [cardapio.id, pratoId]
        );
      }
      for (const [categoria, valor] of Object.entries(precos)) {
        await client.query(
          `INSERT INTO precos (cardapio_id, categoria, valor) VALUES ($1, $2, $3)`,
          [cardapio.id, categoria, valor]
        );
      }
      await client.query('COMMIT');
      return cardapio;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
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
      pratosStore.set(id, {
        id,
        nome: nova.nome,
        descricao: nova.descricao,
        categoria: nova.categoria,
        disponivel: true,
        calorias: nova.calorias,
        imagemUrl: nova.imagemUrl,
      });
      await adicionarPratoAosCardapiosDoDia(id, nova.preco);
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
    await pool.query(
      `INSERT INTO pratos (id, nome, descricao, categoria, disponivel, calorias, imagem_url)
       VALUES ($1, $2, $3, $4, TRUE, $5, NULL) ON CONFLICT (id) DO NOTHING`,
      [
        id,
        res.rows[0].nome,
        res.rows[0].descricao,
        res.rows[0].categoria,
        res.rows[0].calorias ?? null,
      ]
    );
    await adicionarPratoAosCardapiosDoDia(id, Number(res.rows[0].preco));
    return mapRefeicao(res.rows[0]);
  },

  async alternarDisponibilidade(id: string): Promise<Refeicao | null> {
    const prato = await obterPrato(id);
    const disponivelPrato = prato
      ? (await definirDisponibilidadePrato(id, !prato.disponivel))?.disponivel
      : undefined;
    const pool = getContextPool('pedido');

    if (!pool) {
      const item = cardapioStore.get(id);
      if (!item) {
        if (!prato || typeof disponivelPrato !== 'boolean') return null;
        return {
          id: prato.id,
          nome: prato.nome,
          descricao: prato.descricao,
          categoria: prato.categoria,
          preco: 0,
          disponivel: disponivelPrato,
          calorias: prato.calorias,
          imagemUrl: prato.imagemUrl,
        };
      }
      const atualizado: Refeicao = {
        ...item,
        disponivel: typeof disponivelPrato === 'boolean' ? disponivelPrato : !item.disponivel,
      };
      cardapioStore.set(id, atualizado);
      return atualizado;
    }

    const res = await pool.query<RefeicaoRow>(
      `UPDATE refeicoes
       SET disponivel = COALESCE($2, NOT disponivel)
       WHERE id = $1
       RETURNING id, nome, descricao, categoria, preco, disponivel, calorias, imagem_url`,
      [id, typeof disponivelPrato === 'boolean' ? disponivelPrato : null]
    );
    if (res.rows[0]) return mapRefeicao(res.rows[0]);
    if (prato && typeof disponivelPrato === 'boolean') {
      return {
        id: prato.id,
        nome: prato.nome,
        descricao: prato.descricao,
        categoria: prato.categoria,
        preco: 0,
        disponivel: disponivelPrato,
        calorias: prato.calorias,
        imagemUrl: prato.imagemUrl,
      };
    }
    return null;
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
      await atualizarPratoLegado(id, {
        nome: nomeLimpo,
        descricao: input.descricao.trim(),
        categoria: input.categoria,
        calorias: input.calorias,
        disponivel: input.disponivel,
      });
      await definirPrecoNosCardapiosDoDia(atualizado.preco);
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
    if (res.rows[0]) {
      await atualizarPratoLegado(id, {
        nome: nomeLimpo,
        descricao: input.descricao.trim(),
        categoria: input.categoria,
        calorias: input.calorias,
        disponivel: input.disponivel,
      });
      await definirPrecoNosCardapiosDoDia(Number(res.rows[0].preco));
      return mapRefeicao(res.rows[0]);
    }
    return null;
  },

  async removerRefeicao(id: string): Promise<boolean> {
    const pool = getContextPool('pedido');
    if (!pool) {
      const removida = cardapioStore.delete(id);
      await removerPrato(id);
      return removida;
    }
    const res = await pool.query(`DELETE FROM refeicoes WHERE id = $1`, [id]);
    if ((res.rowCount ?? 0) > 0) {
      await removerPrato(id);
      return true;
    }
    return false;
  },

  /**
   * BR-02: valida cada item contra o cardápio da data/refeição e aplica o preço da categoria.
   * Chamado antes de criar a comanda, reservar porção ou cobrar — a recusa não tem efeito colateral.
   */
  async montarItensComanda(
    solicitados: Array<{ refeicaoId: string; quantidade: number }>,
    opcoes: {
      categoriaComensal?: CategoriaComensal;
      data?: string;
      refeicao?: RefeicaoCardapio;
    } = {}
  ): Promise<{
    itens: ItemComanda[];
    total: number;
  }> {
    const contexto = contextoComensal.getStore() || {};
    const data = opcoes.data || contexto.data || hojeIso();
    const refeicao = opcoes.refeicao || contexto.refeicao || 'almoço';
    const categoria =
      opcoes.categoriaComensal ||
      (contexto.vinculo ? derivarCategoriaComensal(contexto.vinculo) : 'ALUNO');
    const cardapio = await obterCardapioAlvo(data, refeicao);
    const precos = cardapio ? await obterPrecosCardapio(cardapio.id) : {};
    const itens: ItemComanda[] = [];

    for (const sol of solicitados) {
      if (!Number.isInteger(sol.quantidade) || sol.quantidade <= 0 || sol.quantidade > 50) {
        throw Object.assign(
          new Error('Quantidade inválida na comanda. Selecione entre 1 e 50 unidades por item.'),
          { status: 400, code: 'QUANTIDADE_INVALIDA' }
        );
      }

      const itemCardapio = cardapio
        ? await obterItemCardapio(cardapio.id, sol.refeicaoId)
        : undefined;
      if (!itemCardapio) {
        const pratoExiste = Boolean(await obterPrato(sol.refeicaoId));
        throw Object.assign(
          new Error(
            pratoExiste
              ? 'Este item não está no cardápio da data/refeição selecionada. Nenhuma cobrança foi realizada.'
              : 'Um ou mais itens selecionados foram removidos do cardápio. Atualize a página e revise sua comanda.'
          ),
          { status: 409, code: pratoExiste ? 'ITEM_FORA_DO_CARDAPIO' : 'ITEM_REMOVIDO' }
        );
      }
      if (!itemCardapio.prato.disponivel || !itemCardapio.disponivel) {
        throw Object.assign(
          new Error(`"${itemCardapio.prato.nome}" ficou indisponível no cardápio. Nenhuma cobrança foi realizada.`),
          { status: 409, code: 'ITEM_INDISPONIVEL' }
        );
      }

      const preco = precos[categoria];
      if (typeof preco !== 'number' || !Number.isFinite(preco)) {
        throw Object.assign(
          new Error(
            `Não há preço cadastrado para a categoria ${categoria} neste cardápio. Nenhuma porção foi reservada e nenhuma cobrança foi realizada.`
          ),
          { status: 422, code: 'PRECO_NAO_CADASTRADO' }
        );
      }

      const subtotal = Number((preco * sol.quantidade).toFixed(2));
      itens.push({
        refeicaoId: itemCardapio.prato.id,
        nome: itemCardapio.prato.nome,
        quantidade: sol.quantidade,
        precoUnitario: preco,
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
