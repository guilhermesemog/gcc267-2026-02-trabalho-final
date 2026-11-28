import { Pool } from 'pg';
import { EtapaSaga, ExecucaoSaga } from '../../types/ru';
import { pagamentoContext } from '../contexts/pagamento';
import { pedidoContext } from '../contexts/pedido';
import { preparoContext } from '../contexts/preparo';
import { getContextPool, waitForPoolReady } from '../db/pools';

const seedExecucoes: ExecucaoSaga[] = [
  {
    correlationId: 'SAGA-0103',
    usuarioId: 'servidor-01',
    usuarioNome: 'Marcos Vinícius',
    comandaId: 'cmd-103',
    codigoPedido: 'RU-0103',
    valorTotal: 16.0,
    statusFinal: 'CONCLUIDA',
    etapas: [
      {
        ordem: 1,
        contexto: 'Pedido',
        acao: 'Registrar comanda RU-0103 (PENDENTE)',
        status: 'SUCESSO',
        detalhe: '2 itens · total R$ 16,00',
        timestamp: new Date(Date.now() - 3 * 60000).toISOString(),
      },
      {
        ordem: 2,
        contexto: 'Pagamento',
        acao: 'Debitar R$ 16,00 da carteira digital',
        status: 'SUCESSO',
        detalhe: 'Saldo restante: R$ 6,00',
        timestamp: new Date(Date.now() - 3 * 60000 + 80).toISOString(),
      },
      {
        ordem: 3,
        contexto: 'Preparo',
        acao: 'Confirmar comanda e enviar para fila da cozinha',
        status: 'SUCESSO',
        detalhe: 'Status inicial: recebido',
        timestamp: new Date(Date.now() - 3 * 60000 + 140).toISOString(),
      },
    ],
    criadoEm: new Date(Date.now() - 3 * 60000).toISOString(),
  },
  {
    correlationId: 'SAGA-0102',
    usuarioId: 'aluno-01',
    usuarioNome: 'Ana Clara Mendes',
    comandaId: 'cmd-102',
    codigoPedido: 'RU-0102',
    valorTotal: 11.5,
    statusFinal: 'CONCLUIDA',
    etapas: [
      {
        ordem: 1,
        contexto: 'Pedido',
        acao: 'Registrar comanda RU-0102 (PENDENTE)',
        status: 'SUCESSO',
        detalhe: '1 item · total R$ 11,50',
        timestamp: new Date(Date.now() - 9 * 60000).toISOString(),
      },
      {
        ordem: 2,
        contexto: 'Pagamento',
        acao: 'Debitar R$ 11,50 da carteira digital',
        status: 'SUCESSO',
        detalhe: 'Saldo restante: R$ 18,50',
        timestamp: new Date(Date.now() - 9 * 60000 + 65).toISOString(),
      },
      {
        ordem: 3,
        contexto: 'Preparo',
        acao: 'Confirmar comanda e enviar para fila da cozinha',
        status: 'SUCESSO',
        detalhe: 'Status inicial: recebido',
        timestamp: new Date(Date.now() - 9 * 60000 + 120).toISOString(),
      },
    ],
    criadoEm: new Date(Date.now() - 9 * 60000).toISOString(),
  },
];

const execucoesSagaStore: ExecucaoSaga[] = [...seedExecucoes];
let sagaSeq = 104;

interface SagaRow {
  correlation_id: string;
  usuario_id: string;
  usuario_nome: string;
  comanda_id: string;
  codigo_pedido: string;
  valor_total: number;
  status_final: 'CONCLUIDA' | 'COMPENSADA';
  motivo_falha: string | null;
  criado_em: Date | string;
}

interface SagaEtapaRow {
  correlation_id: string;
  ordem: number;
  contexto: 'Pedido' | 'Pagamento' | 'Preparo';
  acao: string;
  status: 'SUCESSO' | 'FALHA' | 'COMPENSADO';
  detalhe: string;
  timestamp: Date | string;
}

async function salvarExecucaoNoBanco(pool: Pool, execucao: ExecucaoSaga): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO saga.execucoes (correlation_id, usuario_id, usuario_nome, comanda_id, codigo_pedido, valor_total, status_final, motivo_falha, criado_em)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (correlation_id) DO NOTHING`,
      [
        execucao.correlationId,
        execucao.usuarioId,
        execucao.usuarioNome,
        execucao.comandaId,
        execucao.codigoPedido,
        execucao.valorTotal,
        execucao.statusFinal,
        execucao.motivoFalha ?? null,
        execucao.criadoEm,
      ]
    );
    for (const etapa of execucao.etapas) {
      await client.query(
        `INSERT INTO saga.etapas (correlation_id, ordem, contexto, acao, status, detalhe, timestamp)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (correlation_id, ordem) DO NOTHING`,
        [
          execucao.correlationId,
          etapa.ordem,
          etapa.contexto,
          etapa.acao,
          etapa.status,
          etapa.detalhe,
          etapa.timestamp,
        ]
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

export async function initSagaStore(): Promise<void> {
  const pool = getContextPool('pedido');
  if (!pool) return;

  await waitForPoolReady(pool, 'pedido');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`CREATE SCHEMA IF NOT EXISTS saga;`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS saga.execucoes (
        correlation_id TEXT PRIMARY KEY,
        usuario_id TEXT NOT NULL,
        usuario_nome TEXT NOT NULL,
        comanda_id TEXT NOT NULL,
        codigo_pedido TEXT NOT NULL,
        valor_total DOUBLE PRECISION NOT NULL,
        status_final TEXT NOT NULL,
        motivo_falha TEXT,
        criado_em TIMESTAMPTZ NOT NULL
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS saga.etapas (
        correlation_id TEXT NOT NULL REFERENCES saga.execucoes(correlation_id) ON DELETE CASCADE,
        ordem INTEGER NOT NULL,
        contexto TEXT NOT NULL,
        acao TEXT NOT NULL,
        status TEXT NOT NULL,
        detalhe TEXT NOT NULL,
        timestamp TIMESTAMPTZ NOT NULL,
        PRIMARY KEY (correlation_id, ordem)
      );
    `);
    await client.query(`CREATE SEQUENCE IF NOT EXISTS saga.seq_saga START WITH 104;`);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  const countRes = await pool.query<{ total: number }>(
    `SELECT COUNT(*)::int AS total FROM saga.execucoes`
  );
  if (countRes.rows[0].total === 0) {
    for (const exec of seedExecucoes) {
      await salvarExecucaoNoBanco(pool, exec);
    }
  }
}

export async function listarExecucoesSaga(): Promise<ExecucaoSaga[]> {
  const pool = getContextPool('pedido');
  if (!pool) {
    return [...execucoesSagaStore].sort(
      (a, b) => new Date(b.criadoEm).getTime() - new Date(a.criadoEm).getTime()
    );
  }

  const [execRes, etapasRes] = await Promise.all([
    pool.query<SagaRow>(
      `SELECT correlation_id, usuario_id, usuario_nome, comanda_id, codigo_pedido, valor_total, status_final, motivo_falha, criado_em
       FROM saga.execucoes
       ORDER BY criado_em DESC`
    ),
    pool.query<SagaEtapaRow>(
      `SELECT correlation_id, ordem, contexto, acao, status, detalhe, timestamp
       FROM saga.etapas
       ORDER BY ordem ASC`
    ),
  ]);

  const etapasMap = new Map<string, EtapaSaga[]>();
  for (const r of etapasRes.rows) {
    const arr = etapasMap.get(r.correlation_id) || [];
    arr.push({
      ordem: Number(r.ordem),
      contexto: r.contexto,
      acao: r.acao,
      status: r.status,
      detalhe: r.detalhe,
      timestamp: new Date(r.timestamp).toISOString(),
    });
    etapasMap.set(r.correlation_id, arr);
  }

  return execRes.rows.map((r) => ({
    correlationId: r.correlation_id,
    usuarioId: r.usuario_id,
    usuarioNome: r.usuario_nome,
    comandaId: r.comanda_id,
    codigoPedido: r.codigo_pedido,
    valorTotal: Number(r.valor_total),
    statusFinal: r.status_final,
    motivoFalha: r.motivo_falha || undefined,
    etapas: etapasMap.get(r.correlation_id) || [],
    criadoEm: new Date(r.criado_em).toISOString(),
  }));
}

async function gerarCorrelationId(): Promise<string> {
  const pool = getContextPool('pedido');
  if (!pool) {
    return `SAGA-${String(sagaSeq++).padStart(4, '0')}`;
  }
  const seqRes = await pool.query<{ num: string }>(`SELECT nextval('saga.seq_saga') AS num`);
  return `SAGA-${String(Number(seqRes.rows[0].num)).padStart(4, '0')}`;
}

async function registrarExecucao(execucao: ExecucaoSaga): Promise<void> {
  const pool = getContextPool('pedido');
  if (!pool) {
    execucoesSagaStore.unshift(execucao);
    return;
  }
  await salvarExecucaoNoBanco(pool, execucao);
}

export async function executarFazerPedidoSaga(input: {
  usuarioId: string;
  itens: Array<{ refeicaoId: string; quantidade: number }>;
  observacao?: string;
}) {
  const perfil = await pagamentoContext.obterPerfil(input.usuarioId);
  if (!perfil) {
    throw Object.assign(new Error('Perfil de usuário não encontrado.'), {
      status: 404,
      code: 'PERFIL_NAO_ENCONTRADO',
    });
  }

  const { itens, total } = await pedidoContext.montarItensComanda(input.itens);
  const correlationId = await gerarCorrelationId();
  const etapas: EtapaSaga[] = [];

  // Passo 1: Contexto Pedido cria comanda pendente
  const comandaPendente = await pedidoContext.criarComandaPendente({
    usuarioId: perfil.id,
    usuarioNome: perfil.nome,
    itens,
    total,
    observacao: input.observacao,
    correlationId,
  });

  etapas.push({
    ordem: 1,
    contexto: 'Pedido',
    acao: `Registrar comanda ${comandaPendente.codigo} (PENDENTE)`,
    status: 'SUCESSO',
    detalhe: `${itens.reduce((acc, i) => acc + i.quantidade, 0)} item(ns) · total R$ ${total.toFixed(2).replace('.', ',')}`,
    timestamp: new Date().toISOString(),
  });

  // Passo 2: Contexto Pagamento tenta debitar a carteira do usuário
  const cobranca = await pagamentoContext.cobrarPedido({
    usuarioId: perfil.id,
    codigoPedido: comandaPendente.codigo,
    valor: total,
    correlationId,
  });

  if (!cobranca.ok) {
    etapas.push({
      ordem: 2,
      contexto: 'Pagamento',
      acao: `Cobrar R$ ${total.toFixed(2).replace('.', ',')} na carteira digital`,
      status: 'FALHA',
      detalhe: cobranca.motivo,
      timestamp: new Date().toISOString(),
    });

    // Compensação obrigatória no contexto Pedido
    const comandaCancelada = await pedidoContext.cancelarComandaPorCompensacao(
      comandaPendente.id,
      cobranca.motivo
    );

    etapas.push({
      ordem: 3,
      contexto: 'Pedido',
      acao: `Compensação: cancelar comanda ${comandaPendente.codigo}`,
      status: 'COMPENSADO',
      detalhe: 'Comanda liberada/cancelada automaticamente; nenhum pedido enviado para a cozinha.',
      timestamp: new Date().toISOString(),
    });

    const execucao: ExecucaoSaga = {
      correlationId,
      usuarioId: perfil.id,
      usuarioNome: perfil.nome,
      comandaId: comandaCancelada.id,
      codigoPedido: comandaCancelada.codigo,
      valorTotal: total,
      statusFinal: 'COMPENSADA',
      motivoFalha: cobranca.motivo,
      etapas,
      criadoEm: new Date().toISOString(),
    };
    await registrarExecucao(execucao);

    return {
      ok: false as const,
      codigoErro: cobranca.codigoErro,
      motivo: cobranca.motivo,
      comanda: comandaCancelada,
      execucao,
    };
  }

  etapas.push({
    ordem: 2,
    contexto: 'Pagamento',
    acao: `Cobrar R$ ${total.toFixed(2).replace('.', ',')} na carteira digital`,
    status: 'SUCESSO',
    detalhe: `Pagamento aprovado · saldo restante R$ ${cobranca.saldoApos.toFixed(2).replace('.', ',')}`,
    timestamp: new Date().toISOString(),
  });

  // Passo 3: Confirmar comanda em Pedido e enviar para fila do Preparo
  try {
    const preparo = await preparoContext.enfileirarPedido({
      codigoPedido: comandaPendente.codigo,
      comandaId: comandaPendente.id,
      usuarioId: perfil.id,
      usuarioNome: perfil.nome,
      itens,
      observacao: comandaPendente.observacao,
      correlationId,
    });
    const comandaConfirmada = await pedidoContext.confirmarComanda(comandaPendente.id);

    etapas.push({
      ordem: 3,
      contexto: 'Preparo',
      acao: `Enviar pedido ${comandaConfirmada.codigo} para a fila da cozinha`,
      status: 'SUCESSO',
      detalhe: 'Comanda confirmada · status inicial na cozinha: recebido',
      timestamp: new Date().toISOString(),
    });

    const execucao: ExecucaoSaga = {
      correlationId,
      usuarioId: perfil.id,
      usuarioNome: perfil.nome,
      comandaId: comandaConfirmada.id,
      codigoPedido: comandaConfirmada.codigo,
      valorTotal: total,
      statusFinal: 'CONCLUIDA',
      etapas,
      criadoEm: new Date().toISOString(),
    };
    await registrarExecucao(execucao);

    return {
      ok: true as const,
      comanda: comandaConfirmada,
      preparo,
      execucao,
    };
  } catch (err) {
    const motivoPreparo =
      err instanceof Error ? err.message : 'Falha ao encaminhar pedido para a fila de preparo.';

    etapas.push({
      ordem: 3,
      contexto: 'Preparo',
      acao: `Enviar pedido ${comandaPendente.codigo} para a fila da cozinha`,
      status: 'FALHA',
      detalhe: motivoPreparo,
      timestamp: new Date().toISOString(),
    });

    // Compensa Pagamento (estorno) e Pedido (cancelamento)
    const saldoEstornado = await pagamentoContext.estornarCobranca({
      usuarioId: perfil.id,
      codigoPedido: comandaPendente.codigo,
      valor: total,
      correlationId,
      motivo: motivoPreparo,
    });
    const comandaCancelada = await pedidoContext.cancelarComandaPorCompensacao(
      comandaPendente.id,
      motivoPreparo
    );

    etapas.push({
      ordem: 4,
      contexto: 'Pagamento',
      acao: `Compensação: estornar R$ ${total.toFixed(2).replace('.', ',')} para a carteira`,
      status: 'COMPENSADO',
      detalhe: `Valor estornado · saldo restaurado para R$ ${saldoEstornado.toFixed(2).replace('.', ',')}`,
      timestamp: new Date().toISOString(),
    });

    etapas.push({
      ordem: 5,
      contexto: 'Pedido',
      acao: `Compensação: cancelar comanda ${comandaPendente.codigo}`,
      status: 'COMPENSADO',
      detalhe: 'Comanda cancelada automaticamente após falha no envio à cozinha.',
      timestamp: new Date().toISOString(),
    });

    const execucao: ExecucaoSaga = {
      correlationId,
      usuarioId: perfil.id,
      usuarioNome: perfil.nome,
      comandaId: comandaCancelada.id,
      codigoPedido: comandaCancelada.codigo,
      valorTotal: total,
      statusFinal: 'COMPENSADA',
      motivoFalha: motivoPreparo,
      etapas,
      criadoEm: new Date().toISOString(),
    };
    await registrarExecucao(execucao);

    return {
      ok: false as const,
      codigoErro: 'SERVICO_INDISPONIVEL' as const,
      motivo: motivoPreparo,
      comanda: comandaCancelada,
      execucao,
    };
  }
}
