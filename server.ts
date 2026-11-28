import './src/server/db/env';
import express, { NextFunction, Request, Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { authContext } from './src/server/auth/authContext';
import { pagamentoContext } from './src/server/contexts/pagamento';
import { executarComContextoPedido, pedidoContext } from './src/server/contexts/pedido';
import { preparoContext } from './src/server/contexts/preparo';
import { log, middlewareObservabilidade } from './src/server/db/observabilidade';
import {
  checkDatabasesHealth,
  comporRespostaPronto,
  comporRespostaVivo,
} from './src/server/db/pools';
import {
  obterMeusPedidosBff,
  obterPainelTurnoBff,
} from './src/server/readmodel/bff';
import {
  initReadModel,
  reconstruirReadModel,
} from './src/server/readmodel/readModel';
import {
  executarFazerPedidoSaga,
  initSagaStore,
  listarExecucoesSaga,
  retomarSagasPendentes,
} from './src/server/saga/fazerPedidoSaga';
import { executarCancelarPedidoSaga } from './src/server/saga/cancelarPedidoSaga';
import { circuitoPagamento } from './src/server/saga/fazerPedidoSaga';
import {
  CategoriaComensal,
  CategoriaRefeicao,
  PrecosPorCategoria,
  RefeicaoCardapio,
  RoleUsuario,
  StatusPreparo,
  UsuarioAutenticado,
} from './src/types/ru';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface AuthenticatedRequest extends Request {
  authUser?: UsuarioAutenticado;
  authJti?: string;
}

async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const verified = await authContext.verifyBearerToken(req.headers.authorization);
  if (!verified) {
    return res.status(401).json({ error: 'Sessão expirada ou não autenticada. Faça login.' });
  }
  req.authUser = verified.usuario;
  req.authJti = verified.jti;
  next();
}

function requireRole(...roles: RoleUsuario[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.authUser) {
      return res.status(401).json({ error: 'Não autenticado.' });
    }
    if (!roles.includes(req.authUser.role)) {
      return res.status(403).json({
        error: 'Acesso negado: sua conta não possui permissão para esta funcionalidade.',
      });
    }
    next();
  };
}

const CATEGORIAS_REFEICAO: CategoriaRefeicao[] = [
  'principal',
  'vegetariano',
  'sobremesa',
  'bebida',
  'acompanhamento',
];
const REFEICOES_CARDAPIO: RefeicaoCardapio[] = ['almoço', 'jantar'];
const CATEGORIAS_COMENSAL: CategoriaComensal[] = ['ALUNO', 'SERVIDOR', 'VISITANTE'];

function dataValida(data: unknown): data is string {
  return (
    typeof data === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(data) &&
    !Number.isNaN(new Date(`${data}T12:00:00Z`).getTime())
  );
}

/** Preços são explícitos por categoria; valores ausentes são permitidos e recusam o pedido depois. */
function validarPrecos(input: unknown): PrecosPorCategoria | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const precos: PrecosPorCategoria = {};
  for (const [categoria, valor] of Object.entries(input)) {
    if (!CATEGORIAS_COMENSAL.includes(categoria as CategoriaComensal)) return null;
    const numero = Number(valor);
    if (!Number.isFinite(numero) || numero < 0) return null;
    precos[categoria as CategoriaComensal] = Number(numero.toFixed(2));
  }
  return Object.keys(precos).length > 0 ? precos : null;
}

async function startServer() {
  // Inicializa os bancos isolados (Database per Service) antes de aceitar requisições
  await Promise.all([
    pedidoContext.init(),
    pagamentoContext.init(),
    preparoContext.init(),
  ]);
  await Promise.all([authContext.init(), initSagaStore(), initReadModel()]);

  // ADR-013: retoma no bootstrap, mas uma falha na retomada não impede a subida.
  try {
    await retomarSagasPendentes();
  } catch (err) {
    log('warn', 'saga.retomada.bootstrap', {
      motivo: err instanceof Error ? err.message : String(err),
    });
  }

  const app = express();
  const port = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  app.use(express.json());
  // D7: correlationId, span raiz e log JSON para toda requisição.
  app.use(middlewareObservabilidade());

  // Healthchecks separados (D7): liveness × readiness por contexto.
  app.get('/health/live', (_req, res) => {
    res.status(200).json(comporRespostaVivo());
  });

  app.get('/health/ready', async (_req, res) => {
    const [dbHealth, pagamentoIndisponivel] = await Promise.all([
      checkDatabasesHealth(),
      pagamentoContext.isServicoIndisponivel().catch(() => true),
    ]);
    const resposta = comporRespostaPronto(
      dbHealth,
      circuitoPagamento.estado === 'open',
      pagamentoIndisponivel
    );
    res.status(resposta.ok ? 200 : 503).json(resposta);
  });

  // Healthcheck público legado — contrato mantido para compatibilidade.
  app.get('/api/health', async (_req, res) => {
    const dbHealth = await checkDatabasesHealth();
    res.status(dbHealth.ok ? 200 : 503).json({
      status: dbHealth.ok ? 'ok' : 'degraded',
      service: 'ru-digital',
      persistence: dbHealth.mode,
      databases: dbHealth.contexts,
    });
  });

  // --- Autenticação ---
  app.get('/api/auth/contas', async (_req, res) => {
    res.json({ contas: await authContext.listarContasParaLogin() });
  });

  app.post('/api/auth/login', async (req, res) => {
    const { email, senha } = req.body as { email?: string; senha?: string };
    if (!email || !senha) {
      return res.status(400).json({ error: 'Informe e-mail e senha.' });
    }
    try {
      const session = await authContext.login(email, senha);
      return res.json(session);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Credenciais inválidas.';
      return res.status(401).json({ error: msg });
    }
  });

  app.post('/api/auth/claim-password', async (req, res) => {
    const { email, senha } = req.body as { email?: string; senha?: string };
    if (!email || !senha) {
      return res.status(400).json({ error: 'Informe o e-mail da conta e a nova senha.' });
    }
    try {
      const session = await authContext.claimInitialPassword(email, senha);
      return res.status(200).json(session);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Não foi possível definir a senha.';
      return res.status(409).json({ error: msg });
    }
  });

  app.post('/api/auth/register-aluno', async (req, res) => {
    const { nome, email, vinculo, senha } = req.body as {
      nome?: string;
      email?: string;
      vinculo?: string;
      senha?: string;
    };
    if (!nome || !email || !senha) {
      return res.status(400).json({ error: 'Nome, e-mail e senha são obrigatórios.' });
    }
    try {
      const session = await authContext.registerAluno({
        nome,
        email,
        vinculo: vinculo || 'Discente · UFLA',
        senha,
      });
      return res.status(201).json(session);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao criar conta de aluno.';
      return res.status(400).json({ error: msg });
    }
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ usuario: req.authUser });
  });

  app.post('/api/auth/logout', requireAuth, async (req: AuthenticatedRequest, res) => {
    if (req.authJti) {
      await authContext.logout(req.authJti);
    }
    res.json({ ok: true });
  });

  // --- Contexto Pedido ---
  // BR-02: aceita ?data=YYYY-MM-DD&refeicao=almoço|jantar; sem filtro mantém o cardápio do dia.
  app.get('/api/pedido/cardapio', requireAuth, async (req, res) => {
    const { data, refeicao } = req.query as { data?: string; refeicao?: string };
    if (data !== undefined && !dataValida(data)) {
      return res.status(400).json({ error: 'Data inválida. Use YYYY-MM-DD.', code: 'DATA_INVALIDA' });
    }
    if (refeicao !== undefined && !REFEICOES_CARDAPIO.includes(refeicao as RefeicaoCardapio)) {
      return res.status(400).json({
        error: 'Refeição inválida. Use "almoço" ou "jantar".',
        code: 'REFEICAO_INVALIDA',
      });
    }
    const itens = await pedidoContext.listarCardapio({
      ...(data ? { data } : {}),
      ...(refeicao ? { refeicao: refeicao as RefeicaoCardapio } : {}),
    });
    return res.json({ items: itens });
  });

  app.get('/api/pedido/cardapio/pratos', requireAuth, requireRole('gestao'), async (_req, res) => {
    res.json({ pratos: await pedidoContext.listarPratos() });
  });

  app.post('/api/pedido/cardapio/pratos', requireAuth, requireRole('gestao'), async (req, res) => {
    const { nome, descricao, categoria, calorias, imagemUrl } = req.body as {
      nome?: string;
      descricao?: string;
      categoria?: CategoriaRefeicao;
      calorias?: number;
      imagemUrl?: string;
    };
    if (!nome || !nome.trim() || !descricao || !descricao.trim()) {
      return res.status(400).json({ error: 'Nome e descrição do prato são obrigatórios.' });
    }
    if (!categoria || !CATEGORIAS_REFEICAO.includes(categoria)) {
      return res.status(400).json({ error: 'Categoria inválida.' });
    }
    const caloriasNum =
      calorias !== undefined && calorias !== null && String(calorias).trim() !== ''
        ? Number(calorias)
        : undefined;
    if (caloriasNum !== undefined && (!Number.isFinite(caloriasNum) || caloriasNum < 0)) {
      return res.status(400).json({
        error: 'Valor energético inválido.',
        code: 'CALORIAS_INVALIDAS',
      });
    }
    try {
      const prato = await pedidoContext.cadastrarPrato({
        nome,
        descricao,
        categoria,
        calorias: caloriasNum,
        imagemUrl,
      });
      return res.status(201).json({ prato });
    } catch (err) {
      const status = (err as { status?: number })?.status || 400;
      const code = (err as { code?: string })?.code || 'ERRO_CADASTRO';
      const msg = err instanceof Error ? err.message : 'Erro ao cadastrar prato.';
      return res.status(status).json({ error: msg, code });
    }
  });

  // ADR-012: precos(cardapio_id, categoria, valor) — um valor explícito por categoria do cardápio.
  app.post('/api/pedido/cardapio/montar', requireAuth, requireRole('gestao'), async (req, res) => {
    const { data, refeicao, itens, precos } = req.body as {
      data?: string;
      refeicao?: string;
      itens?: string[];
      precos?: unknown;
    };
    if (!dataValida(data)) {
      return res.status(400).json({ error: 'Data inválida. Use YYYY-MM-DD.', code: 'DATA_INVALIDA' });
    }
    if (!REFEICOES_CARDAPIO.includes(refeicao as RefeicaoCardapio)) {
      return res.status(400).json({
        error: 'Refeição inválida. Use "almoço" ou "jantar".',
        code: 'REFEICAO_INVALIDA',
      });
    }
    if (!Array.isArray(itens) || itens.some((id) => typeof id !== 'string' || !id.trim())) {
      return res.status(400).json({
        error: 'Informe ao menos um prato válido no cardápio.',
        code: 'ITENS_INVALIDOS',
      });
    }
    const precosValidos = validarPrecos(precos);
    if (!precosValidos) {
      return res.status(400).json({
        error: 'Informe preços válidos (maiores ou iguais a zero) por categoria.',
        code: 'PRECO_INVALIDO',
      });
    }
    try {
      const cardapio = await pedidoContext.criarCardapio({
        data,
        refeicao: refeicao as RefeicaoCardapio,
        itens,
        precos: precosValidos,
      });
      return res.status(201).json({ cardapio });
    } catch (err) {
      const status = (err as { status?: number })?.status || 400;
      const code = (err as { code?: string })?.code || 'ERRO_CARDAPIO';
      const msg = err instanceof Error ? err.message : 'Erro ao montar o cardápio.';
      return res.status(status).json({ error: msg, code });
    }
  });

  app.post('/api/pedido/cardapio', requireAuth, requireRole('gestao'), async (req, res) => {
    const { nome, descricao, categoria, preco, calorias } = req.body as {
      nome?: string;
      descricao?: string;
      categoria?: CategoriaRefeicao;
      preco?: number;
      calorias?: number;
    };

    if (!nome || !nome.trim() || !descricao || !descricao.trim()) {
      return res.status(400).json({ error: 'Nome e descrição da refeição são obrigatórios.' });
    }
    const categoriasValidas: CategoriaRefeicao[] = [
      'principal',
      'vegetariano',
      'sobremesa',
      'bebida',
      'acompanhamento',
    ];
    if (!categoria || !categoriasValidas.includes(categoria)) {
      return res.status(400).json({ error: 'Categoria inválida.' });
    }
    const precoNum = Number(preco);
    if (!Number.isFinite(precoNum) || precoNum <= 0) {
      return res.status(400).json({
        error: 'Informe um preço válido maior que zero.',
        code: 'PRECO_INVALIDO',
      });
    }
    const caloriasNum =
      calorias !== undefined && calorias !== null && String(calorias).trim() !== ''
        ? Number(calorias)
        : undefined;
    if (caloriasNum !== undefined && (!Number.isFinite(caloriasNum) || caloriasNum < 0)) {
      return res.status(400).json({
        error: 'Valor energético inválido. Informe um número maior ou igual a zero.',
        code: 'CALORIAS_INVALIDAS',
      });
    }

    try {
      const nova = await pedidoContext.cadastrarRefeicao({
        nome,
        descricao,
        categoria,
        preco: precoNum,
        calorias: caloriasNum,
      });
      return res.status(201).json({ item: nova });
    } catch (err) {
      const status = (err as { status?: number })?.status || 400;
      const code = (err as { code?: string })?.code || 'ERRO_CADASTRO';
      const msg = err instanceof Error ? err.message : 'Erro ao cadastrar refeição.';
      return res.status(status).json({ error: msg, code });
    }
  });

  app.patch(
    '/api/pedido/cardapio/:id/disponibilidade',
    requireAuth,
    requireRole('gestao'),
    async (req, res) => {
      const atualizado = await pedidoContext.alternarDisponibilidade(String(req.params.id));
      if (!atualizado) {
        return res.status(404).json({ error: 'Refeição não encontrada.' });
      }
      return res.json({ item: atualizado });
    }
  );

  app.put('/api/pedido/cardapio/:id', requireAuth, requireRole('gestao'), async (req, res) => {
    const { nome, descricao, categoria, preco, calorias, disponivel } = req.body as {
      nome?: string;
      descricao?: string;
      categoria?: CategoriaRefeicao;
      preco?: number;
      calorias?: number;
      disponivel?: boolean;
    };

    if (!nome || !nome.trim() || !descricao || !descricao.trim()) {
      return res.status(400).json({ error: 'Nome e descrição da refeição são obrigatórios.' });
    }
    const categoriasValidas: CategoriaRefeicao[] = [
      'principal',
      'vegetariano',
      'sobremesa',
      'bebida',
      'acompanhamento',
    ];
    if (!categoria || !categoriasValidas.includes(categoria)) {
      return res.status(400).json({ error: 'Categoria inválida.' });
    }
    const precoNum = Number(preco);
    if (!Number.isFinite(precoNum) || precoNum <= 0) {
      return res.status(400).json({ error: 'Informe um preço válido maior que zero.' });
    }
    const caloriasNum =
      calorias !== undefined && calorias !== null && String(calorias).trim() !== ''
        ? Number(calorias)
        : undefined;
    if (caloriasNum !== undefined && (!Number.isFinite(caloriasNum) || caloriasNum < 0)) {
      return res.status(400).json({ error: 'Valor energético inválido.' });
    }

    try {
      const atualizado = await pedidoContext.editarRefeicao(String(req.params.id), {
        nome,
        descricao,
        categoria,
        preco: precoNum,
        calorias: caloriasNum,
        disponivel,
      });
      if (!atualizado) {
        return res.status(404).json({
          error: 'Refeição não encontrada no cardápio. Nenhuma alteração foi aplicada.',
          code: 'REFEICAO_NAO_ENCONTRADA',
        });
      }
      return res.json({ item: atualizado });
    } catch (err) {
      const status = (err as { status?: number })?.status || 400;
      const code = (err as { code?: string })?.code || 'ERRO_EDICAO';
      const msg = err instanceof Error ? err.message : 'Erro ao atualizar refeição.';
      return res.status(status).json({ error: msg, code });
    }
  });

  app.delete('/api/pedido/cardapio/:id', requireAuth, requireRole('gestao'), async (req, res) => {
    const id = String(req.params.id);
    const removido = await pedidoContext.removerRefeicao(id);
    if (!removido) {
      return res.status(404).json({ error: 'Refeição não encontrada.' });
    }
    return res.json({ ok: true, id });
  });

  app.get('/api/pedido/comandas', requireAuth, requireRole('gestao'), async (_req, res) => {
    res.json({ comandas: await pedidoContext.listarComandas() });
  });

  app.post(
    '/api/pedido/comandas/:id/cancelar',
    requireAuth,
    requireRole('aluno'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const resultado = await executarCancelarPedidoSaga({
          comandaId: String(req.params.id),
          usuarioId: req.authUser!.id,
        });
        return res.json(resultado);
      } catch (err) {
        const status = (err as { status?: number })?.status || 422;
        const code = (err as { code?: string })?.code || 'ERRO_CANCELAMENTO';
        const msg = err instanceof Error ? err.message : 'Não foi possível cancelar o pedido.';
        return res.status(status).json({ error: msg, code });
      }
    }
  );

  // --- Contexto Pagamento ---
  app.get(
    '/api/pagamento/carteira',
    requireAuth,
    requireRole('aluno'),
    async (req: AuthenticatedRequest, res) => {
      const snapshot = await pagamentoContext.obterCarteira(req.authUser!.id);
      if (!snapshot) {
        return res.status(404).json({ error: 'Carteira não encontrada.' });
      }
      return res.json(snapshot);
    }
  );

  app.post(
    '/api/pagamento/carteira/recarga',
    requireAuth,
    requireRole('aluno'),
    async (req: AuthenticatedRequest, res) => {
      const { valor } = req.body as { valor?: number };
      try {
        const snapshot = await pagamentoContext.recarregarCarteira(
          req.authUser!.id,
          Number(valor)
        );
        return res.status(200).json(snapshot);
      } catch (err) {
        const status = (err as { status?: number })?.status || 422;
        const code = (err as { code?: string })?.code || 'ERRO_RECARGA';
        const msg = err instanceof Error ? err.message : 'Erro ao processar recarga.';
        return res.status(status).json({ error: msg, code });
      }
    }
  );

  app.get(
    '/api/pagamento/servico-status',
    requireAuth,
    requireRole('gestao'),
    async (_req, res) => {
      res.json({ pagamentoIndisponivel: await pagamentoContext.isServicoIndisponivel() });
    }
  );

  app.post(
    '/api/pagamento/simulacao-falha',
    requireAuth,
    requireRole('gestao'),
    async (req, res) => {
      const { indisponivel } = req.body as { indisponivel?: boolean };
      const ativo = await pagamentoContext.setSimulacaoIndisponibilidade(Boolean(indisponivel));
      return res.json({ pagamentoIndisponivel: ativo });
    }
  );

  // --- Contexto Preparo ---
  app.get('/api/preparo/turnos', requireAuth, async (req, res) => {
    const { data, refeicao } = req.query as { data?: string; refeicao?: string };
    res.json({ turnos: await preparoContext.listarTurnos(data, refeicao) });
  });

  app.post('/api/preparo/turnos', requireAuth, requireRole('gestao'), async (req, res) => {
    const { data, refeicao, inicio, fim, capacidade } = req.body as {
      data?: string;
      refeicao?: string;
      inicio?: string;
      fim?: string;
      capacidade?: number;
    };
    if (!data || !refeicao || !inicio || !fim || capacidade === undefined) {
      return res.status(400).json({
        error: 'Informe data, refeição, início, fim e capacidade do turno.',
        code: 'TURNO_INCOMPLETO',
      });
    }
    try {
      const turno = await preparoContext.criarTurno({
        data,
        refeicao,
        inicio,
        fim,
        capacidade: Number(capacidade),
      });
      return res.status(201).json({ turno });
    } catch (err) {
      const status = (err as { status?: number })?.status || 400;
      const code = (err as { code?: string })?.code || 'ERRO_TURNO';
      const msg = err instanceof Error ? err.message : 'Não foi possível criar o turno.';
      return res.status(status).json({ error: msg, code });
    }
  });

  app.get(
    '/api/preparo/meus-pedidos',
    requireAuth,
    requireRole('aluno'),
    async (req: AuthenticatedRequest, res) => {
      const fila = (await preparoContext.listarFila()).filter(
        (item) => item.usuarioId === req.authUser!.id
      );
      res.json({ fila });
    }
  );

  app.get('/api/preparo/fila', requireAuth, requireRole('cozinha'), async (_req, res) => {
    res.json({ fila: await preparoContext.listarFila() });
  });

  app.get('/api/preparo/fila/:id', requireAuth, requireRole('cozinha'), async (req, res) => {
    const item = await preparoContext.obterPedido(String(req.params.id));
    if (!item) {
      return res.status(404).json({ error: 'Pedido não encontrado na fila da cozinha.' });
    }
    return res.json({ item });
  });

  app.patch(
    '/api/preparo/fila/:id/status',
    requireAuth,
    requireRole('cozinha'),
    async (req, res) => {
      const { status } = req.body as { status?: StatusPreparo };
      const validos: StatusPreparo[] = ['recebido', 'em_preparo', 'pronto', 'retirado'];
      if (!status || !validos.includes(status)) {
        return res.status(400).json({
          error: 'Status de preparo inválido.',
          code: 'STATUS_INVALIDO',
        });
      }
      try {
        const atualizado = await preparoContext.atualizarStatus(String(req.params.id), status);
        return res.json({ item: atualizado });
      } catch (err) {
        const httpStatus = (err as { status?: number })?.status || 422;
        const code = (err as { code?: string })?.code || 'ERRO_PREPARO';
        const msg = err instanceof Error ? err.message : 'Não foi possível atualizar o preparo.';
        return res.status(httpStatus).json({ error: msg, code });
      }
    }
  );

  app.post('/api/preparo/balcao/retirada', requireAuth, requireRole('cozinha'), async (req, res) => {
    const { codigo } = req.body as { codigo?: string };
    if (!codigo || !codigo.trim()) {
      return res.status(400).json({ error: 'Informe o código de retirada.', code: 'CODIGO_AUSENTE' });
    }
    try {
      const item = await preparoContext.retirarPorCodigo(codigo.trim());
      return res.json({ item });
    } catch (err) {
      const status = (err as { status?: number })?.status || 422;
      const code = (err as { code?: string })?.code || 'ERRO_RETIRADA';
      const msg = err instanceof Error ? err.message : 'Não foi possível concluir a retirada.';
      return res.status(status).json({ error: msg, code });
    }
  });

  // --- BFF / Read model (CQRS) ---
  app.get('/api/bff/meus-pedidos', requireAuth, requireRole('aluno'), async (req: AuthenticatedRequest, res) => {
    // BFF degradado: aviso em vez de 500 quando uma dependência falha.
    res.json(await obterMeusPedidosBff(req.authUser!.id));
  });

  app.get('/api/bff/painel-turno/:turnoId', requireAuth, requireRole('cozinha', 'gestao'), async (req, res) => {
    res.json(await obterPainelTurnoBff(String(req.params.turnoId)));
  });

  app.post('/api/bff/reconstruir', requireAuth, requireRole('gestao'), async (_req, res) => {
    const processados = await reconstruirReadModel();
    res.json({ ok: true, eventosProcessados: processados });
  });

  // --- SAGA: Fazer Pedido ---
  app.get('/api/saga/execucoes', requireAuth, requireRole('gestao'), async (_req, res) => {
    res.json({ execucoes: await listarExecucoesSaga() });
  });

  // ADR-013: retomada sob demanda; somente gestão pode acionar.
  app.post('/api/saga/retomar', requireAuth, requireRole('gestao'), async (_req, res) => {
    try {
      const resumo = await retomarSagasPendentes();
      return res.json({ ok: true, ...resumo });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Não foi possível retomar as SAGAs.';
      return res.status(500).json({ error: msg, code: 'ERRO_RETOMADA' });
    }
  });

  app.post(
    '/api/saga/fazer-pedido',
    requireAuth,
    requireRole('aluno'),
    async (req: AuthenticatedRequest, res) => {
      const { itens, observacao, turnoId, data, refeicao } = req.body as {
        itens?: Array<{ refeicaoId: string; quantidade: number }>;
        observacao?: string;
        turnoId?: string;
        data?: string;
        refeicao?: string;
      };

      if (data !== undefined && !dataValida(data)) {
        return res.status(400).json({ error: 'Data inválida. Use YYYY-MM-DD.', code: 'DATA_INVALIDA' });
      }
      if (refeicao !== undefined && !REFEICOES_CARDAPIO.includes(refeicao as RefeicaoCardapio)) {
        return res.status(400).json({
          error: 'Refeição inválida. Use "almoço" ou "jantar".',
          code: 'REFEICAO_INVALIDA',
        });
      }
      if (!Array.isArray(itens) || itens.length === 0) {
        return res.status(400).json({
          error: 'Informe ao menos um item na comanda.',
          code: 'COMANDA_VAZIA',
        });
      }

      try {
        // Sem data/refeição explícitas, o cardápio é o do turno informado (ou o de hoje).
        let dataCardapio = data;
        let refeicaoCardapio = refeicao as RefeicaoCardapio | undefined;
        if ((!dataCardapio || !refeicaoCardapio) && turnoId) {
          const turno = await preparoContext.obterTurno(turnoId);
          if (turno) {
            dataCardapio = dataCardapio || turno.data;
            refeicaoCardapio = refeicaoCardapio || (turno.refeicao as RefeicaoCardapio);
          }
        }

        // ADR-012: Pedido deriva a categoria do vínculo e calcula o preço antes da reserva/cobrança.
        const resultado = await executarComContextoPedido(
          { vinculo: req.authUser!.vinculo, data: dataCardapio, refeicao: refeicaoCardapio },
          () =>
            executarFazerPedidoSaga({
              usuarioId: req.authUser!.id,
              itens,
              observacao,
              turnoId,
            })
        );
        if (!resultado.ok) {
          const httpStatus = resultado.codigoErro === 'SERVICO_INDISPONIVEL' ? 503 : 422;
          return res.status(httpStatus).json(resultado);
        }
        return res.status(201).json(resultado);
      } catch (err) {
        const httpStatus = (err as { status?: number })?.status || 400;
        const code = (err as { code?: string })?.code || 'ERRO_PEDIDO';
        const msg = err instanceof Error ? err.message : 'Erro ao executar pedido.';
        return res.status(httpStatus).json({ error: msg, code });
      }
    }
  );

  // Tratamento de JSON malformado e erros internos inesperados em rotas /api/*
  app.use('/api', (err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof SyntaxError) {
      return res.status(400).json({
        error: 'Formato de dados inválido na requisição. Nenhuma alteração foi realizada.',
        code: 'JSON_INVALIDO',
      });
    }
    if (err) {
      return res.status(500).json({
        error: 'Erro interno inesperado no servidor. Nenhuma alteração foi confirmada.',
        code: 'ERRO_INTERNO',
      });
    }
    next();
  });

  if (isProd) {
    const distPath = path.resolve(__dirname, 'dist');
    const imagesPath = path.resolve(__dirname, 'src', 'assets', 'images');
    app.use('/src/assets/images', express.static(imagesPath));
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`RU Digital server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start RU Digital server:', err);
  process.exit(1);
});
