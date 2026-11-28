import { Express } from 'express';
import { CategoriaRefeicao, RefeicaoCardapio } from '../../types/ru';
import { pedidoContext } from '../contexts/pedido';
import { AuthenticatedRequest, requireAuth, requireRole } from '../http/autenticacao';
import {
  CATEGORIAS_REFEICAO,
  REFEICOES_CARDAPIO,
  dataValida,
  validarPrecos,
} from '../http/validacao';
import { executarCancelarPedidoSaga } from '../saga/cancelarPedidoSaga';

/** Contexto Pedido/Cardápio (Núcleo): rotas inalteradas, apenas extraídas para a fábrica. */
export function registrarRotasPedido(app: Express): void {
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
    if (!categoria || !CATEGORIAS_REFEICAO.includes(categoria)) {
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
    if (!categoria || !CATEGORIAS_REFEICAO.includes(categoria)) {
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
}
