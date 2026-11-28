import {
  AlertTriangle,
  CheckCircle2,
  Pencil,
  PlusCircle,
  RotateCcw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatApiError } from '../api/client';
import { CategoriaRefeicao, Comanda, ExecucaoSaga, Refeicao } from '../types/ru';
import {
  CATEGORIA_LABEL,
  formatBRL,
  formatTime,
  STATUS_COMANDA_META,
} from '../utils/format';
import { FeedbackBanner } from './FeedbackBanner';

interface GestaoSagaViewProps {
  subAba: 'cardapio' | 'operacao';
  cardapio: Refeicao[];
  comandas: Comanda[];
  execucoes: ExecucaoSaga[];
  pagamentoIndisponivel: boolean;
  onCadastrarRefeicao: (input: {
    nome: string;
    descricao: string;
    categoria: CategoriaRefeicao;
    preco: number;
    calorias?: number;
  }) => Promise<void>;
  onEditarRefeicao: (
    id: string,
    input: {
      nome: string;
      descricao: string;
      categoria: CategoriaRefeicao;
      preco: number;
      calorias?: number;
    }
  ) => Promise<void>;
  onRemoverRefeicao: (id: string) => Promise<void>;
  onAlternarDisponibilidade: (id: string) => Promise<void>;
  onToggleSimulacaoFalha: (indisponivel: boolean) => Promise<void>;
}

export function GestaoSagaView({
  subAba,
  cardapio,
  comandas,
  execucoes,
  pagamentoIndisponivel,
  onCadastrarRefeicao,
  onEditarRefeicao,
  onRemoverRefeicao,
  onAlternarDisponibilidade,
  onToggleSimulacaoFalha,
}: GestaoSagaViewProps) {
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [confirmandoRemocaoId, setConfirmandoRemocaoId] = useState<string | null>(null);
  const [removendoId, setRemovendoId] = useState<string | null>(null);

  const [nome, setNome] = useState('');
  const [categoria, setCategoria] = useState<CategoriaRefeicao>('principal');
  const [preco, setPreco] = useState('12.00');
  const [calorias, setCalorias] = useState('520');
  const [descricao, setDescricao] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [alternandoId, setAlternandoId] = useState<string | null>(null);
  const [alternandoFalha, setAlternandoFalha] = useState(false);
  const [feedback, setFeedback] = useState<{
    tipo: 'sucesso' | 'erro';
    statusHttp?: number;
    titulo: string;
    texto: string;
  } | null>(null);
  const [feedbackOperacao, setFeedbackOperacao] = useState<{
    tipo: 'sucesso' | 'erro';
    statusHttp?: number;
    titulo: string;
    texto: string;
  } | null>(null);

  const resumo = useMemo(() => {
    const confirmadas = comandas.filter((c) => c.status === 'CONFIRMADO');
    const compensadas = comandas.filter((c) => c.status === 'CANCELADO_COMPENSADO');
    const receita = confirmadas.reduce((acc, c) => acc + c.total, 0);
    return {
      confirmadas: confirmadas.length,
      compensadas: compensadas.length,
      receita,
      itensDisponiveis: cardapio.filter((r) => r.disponivel).length,
    };
  }, [comandas, cardapio]);

  function iniciarEdicao(item: Refeicao) {
    setEditandoId(item.id);
    setConfirmandoRemocaoId(null);
    setNome(item.nome);
    setCategoria(item.categoria);
    setPreco(item.preco.toFixed(2));
    setCalorias(item.calorias !== undefined ? String(item.calorias) : '');
    setDescricao(item.descricao);
    setFeedback(null);
  }

  function cancelarEdicao() {
    setEditandoId(null);
    setNome('');
    setCategoria('principal');
    setPreco('12.00');
    setCalorias('520');
    setDescricao('');
    setFeedback(null);
  }

  async function handleConfirmarRemocao(id: string) {
    if (removendoId) return;
    setRemovendoId(id);
    setFeedback(null);
    try {
      await onRemoverRefeicao(id);
      setConfirmandoRemocaoId(null);
      if (editandoId === id) {
        cancelarEdicao();
      }
      setFeedback({
        tipo: 'sucesso',
        statusHttp: 200,
        titulo: 'Refeição removida',
        texto: 'Item removido do cardápio diário.',
      });
    } catch (err) {
      const parsed = formatApiError(err, 'Não foi possível remover o item.');
      setFeedback({
        tipo: 'erro',
        statusHttp: parsed.status,
        titulo: 'Falha ao remover item',
        texto: parsed.message,
      });
    } finally {
      setRemovendoId(null);
    }
  }

  async function handleAlternarDisponibilidade(item: Refeicao) {
    if (alternandoId) return;
    setAlternandoId(item.id);
    setFeedback(null);
    try {
      await onAlternarDisponibilidade(item.id);
      setFeedback({
        tipo: 'sucesso',
        statusHttp: 200,
        titulo: 'Disponibilidade atualizada',
        texto: `"${item.nome}" marcado como ${item.disponivel ? 'Esgotado' : 'Disponível'}.`,
      });
    } catch (err) {
      const parsed = formatApiError(err, 'Não foi possível alterar a disponibilidade.');
      setFeedback({
        tipo: 'erro',
        statusHttp: parsed.status,
        titulo: 'Falha ao alterar disponibilidade',
        texto: parsed.message,
      });
    } finally {
      setAlternandoId(null);
    }
  }

  async function handleToggleSimulacao(indisponivel: boolean) {
    if (alternandoFalha) return;
    setAlternandoFalha(true);
    setFeedbackOperacao(null);
    try {
      await onToggleSimulacaoFalha(indisponivel);
      setFeedbackOperacao({
        tipo: 'sucesso',
        statusHttp: 200,
        titulo: indisponivel ? 'Simulação de falha ativada' : 'Serviço de Pagamento restaurado',
        texto: indisponivel
          ? 'Novos pedidos serão compensados pela SAGA com HTTP 503 sem debitar ou confirmar comandas.'
          : 'O serviço de Pagamento voltou a operar normalmente.',
      });
    } catch (err) {
      const parsed = formatApiError(err, 'Não foi possível atualizar o estado do serviço.');
      setFeedbackOperacao({
        tipo: 'erro',
        statusHttp: parsed.status,
        titulo: 'Falha ao alterar simulação',
        texto: parsed.message,
      });
    } finally {
      setAlternandoFalha(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (salvando) return;
    const precoNum = Number(preco.replace(',', '.'));
    if (!nome.trim() || !descricao.trim() || !Number.isFinite(precoNum) || precoNum <= 0) {
      setFeedback({
        tipo: 'erro',
        titulo: 'Dados inválidos',
        texto: 'Preencha nome, descrição e um preço válido maior que zero.',
      });
      return;
    }

    const caloriasNum = calorias.trim() !== '' ? Number(calorias) : undefined;
    if (caloriasNum !== undefined && (!Number.isFinite(caloriasNum) || caloriasNum < 0)) {
      setFeedback({
        tipo: 'erro',
        titulo: 'Valor energético inválido',
        texto: 'Informe um valor energético válido maior ou igual a zero.',
      });
      return;
    }

    setSalvando(true);
    setFeedback(null);
    try {
      const payload = {
        nome: nome.trim(),
        descricao: descricao.trim(),
        categoria,
        preco: precoNum,
        calorias: caloriasNum,
      };
      if (editandoId) {
        await onEditarRefeicao(editandoId, payload);
        setEditandoId(null);
        setNome('');
        setDescricao('');
        setFeedback({
          tipo: 'sucesso',
          statusHttp: 200,
          titulo: 'Refeição atualizada',
          texto: 'Alterações salvas no cardápio do dia.',
        });
      } else {
        await onCadastrarRefeicao(payload);
        setNome('');
        setDescricao('');
        setFeedback({
          tipo: 'sucesso',
          statusHttp: 201,
          titulo: 'Refeição cadastrada',
          texto: 'Refeição cadastrada e publicada no cardápio fixo do dia.',
        });
      }
    } catch (err) {
      const parsed = formatApiError(err, 'Erro ao salvar refeição.');
      setFeedback({
        tipo: 'erro',
        statusHttp: parsed.status,
        titulo: editandoId ? 'Não foi possível editar a refeição' : 'Não foi possível cadastrar a refeição',
        texto: parsed.message,
      });
    } finally {
      setSalvando(false);
    }
  }

  if (subAba === 'cardapio') {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Gestão do cardápio diário
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Cadastre novas refeições, edite informações ou remova itens e controle a disponibilidade do dia.
          </p>
        </div>

        {feedback && (
          <FeedbackBanner
            tipo={feedback.tipo}
            statusHttp={feedback.statusHttp}
            titulo={feedback.titulo}
            mensagem={feedback.texto}
            onFechar={() => setFeedback(null)}
          />
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[380px_1fr] items-start">
          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                {editandoId ? (
                  <Pencil className="h-4 w-4 text-teal-700" />
                ) : (
                  <PlusCircle className="h-4 w-4 text-teal-700" />
                )}
                <h2 className="text-base font-semibold text-slate-900">
                  {editandoId ? 'Editar refeição' : 'Cadastrar refeição'}
                </h2>
              </div>
              {editandoId && (
                <button
                  type="button"
                  onClick={cancelarEdicao}
                  className="text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  Cancelar
                </button>
              )}
            </div>

            <form onSubmit={handleSubmit} className="mt-4 space-y-4">
              <div>
                <label htmlFor="ref-nome" className="block text-xs font-medium text-slate-700 mb-1">
                  Nome da refeição
                </label>
                <input
                  id="ref-nome"
                  type="text"
                  value={nome}
                  onChange={(e) => setNome(e.target.value)}
                  placeholder="Ex: Feijoada Universitária"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="ref-cat" className="block text-xs font-medium text-slate-700 mb-1">
                    Categoria
                  </label>
                  <select
                    id="ref-cat"
                    value={categoria}
                    onChange={(e) => setCategoria(e.target.value as CategoriaRefeicao)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                  >
                    <option value="principal">Principal</option>
                    <option value="vegetariano">Vegetariano</option>
                    <option value="acompanhamento">Acompanhamento</option>
                    <option value="sobremesa">Sobremesa</option>
                    <option value="bebida">Bebida</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="ref-preco" className="block text-xs font-medium text-slate-700 mb-1">
                    Preço (R$)
                  </label>
                  <input
                    id="ref-preco"
                    type="text"
                    inputMode="decimal"
                    value={preco}
                    onChange={(e) => setPreco(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm text-slate-900 focus:border-teal-600 focus:outline-none tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="ref-kcal" className="block text-xs font-medium text-slate-700 mb-1">
                  Valor energético aproximado (kcal)
                </label>
                <input
                  id="ref-kcal"
                  type="number"
                  min={0}
                  value={calorias}
                  onChange={(e) => setCalorias(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm text-slate-900 focus:border-teal-600 focus:outline-none tabular-nums"
                />
              </div>

              <div>
                <label htmlFor="ref-desc" className="block text-xs font-medium text-slate-700 mb-1">
                  Descrição dos itens
                </label>
                <textarea
                  id="ref-desc"
                  rows={3}
                  value={descricao}
                  onChange={(e) => setDescricao(e.target.value)}
                  placeholder="Descreva acompanhamentos e preparo..."
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={salvando}
                  className="flex-1 rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60 transition-colors cursor-pointer"
                >
                  {salvando
                    ? 'Salvando...'
                    : editandoId
                    ? 'Salvar alterações'
                    : 'Publicar no cardápio'}
                </button>
                {editandoId && (
                  <button
                    type="button"
                    onClick={cancelarEdicao}
                    className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    Cancelar
                  </button>
                )}
              </div>
            </form>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h2 className="text-base font-semibold text-slate-900">
                Itens cadastrados no cardápio ({cardapio.length})
              </h2>
              <span className="text-xs text-slate-500 font-mono tabular-nums">
                {resumo.itensDisponiveis} disponíveis hoje
              </span>
            </div>

            {cardapio.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                Nenhum item cadastrado no cardápio. Utilize o formulário ao lado para publicar o primeiro prato.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-100 bg-slate-50/70 text-xs font-medium text-slate-500">
                    <tr>
                      <th className="px-5 py-3">Refeição</th>
                      <th className="px-5 py-3">Categoria</th>
                      <th className="px-5 py-3 text-right">Preço</th>
                      <th className="px-5 py-3 text-right">Disponibilidade</th>
                      <th className="px-5 py-3 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {cardapio.map((item) => {
                      const estaEditando = editandoId === item.id;
                      const confirmandoRemocao = confirmandoRemocaoId === item.id;
                      return (
                        <tr
                          key={item.id}
                          className={`transition-colors ${
                            estaEditando ? 'bg-teal-50/40' : 'hover:bg-slate-50/70'
                          }`}
                        >
                          <td className="px-5 py-3">
                            <p className="font-medium text-slate-900">{item.nome}</p>
                            <p className="mt-0.5 text-xs text-slate-500 line-clamp-1 max-w-xs">
                              {item.descricao}
                            </p>
                          </td>
                          <td className="px-5 py-3 text-slate-600 whitespace-nowrap">
                            {CATEGORIA_LABEL[item.categoria]}
                          </td>
                          <td className="px-5 py-3 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                            {formatBRL(item.preco)}
                          </td>
                          <td className="px-5 py-3 text-right whitespace-nowrap">
                            <button
                              type="button"
                              disabled={alternandoId === item.id}
                              onClick={() => handleAlternarDisponibilidade(item)}
                              className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60 ${
                                item.disponivel
                                  ? 'border-emerald-200 bg-emerald-50/60 text-emerald-700 hover:bg-emerald-100/70'
                                  : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                              }`}
                            >
                              {alternandoId === item.id
                                ? 'Atualizando...'
                                : item.disponivel
                                ? 'Disponível'
                                : 'Esgotado'}
                            </button>
                          </td>
                          <td className="px-5 py-3 text-right whitespace-nowrap">
                            {confirmandoRemocao ? (
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  disabled={removendoId === item.id}
                                  onClick={() => handleConfirmarRemocao(item.id)}
                                  className="rounded-md bg-red-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  {removendoId === item.id ? 'Removendo...' : 'Confirmar'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmandoRemocaoId(null)}
                                  className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  Cancelar
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => iniciarEdicao(item)}
                                  aria-label={`Editar ${item.nome}`}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-teal-600 hover:text-teal-700 transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  <Pencil className="h-3 w-3" />
                                  Editar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmandoRemocaoId(item.id)}
                                  aria-label={`Remover ${item.nome}`}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:border-red-300 hover:bg-red-50 transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  <Trash2 className="h-3 w-3" />
                                  Remover
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Operação, comandas & SAGA
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Acompanhe o faturamento do turno, audite as transações distribuídas e teste a compensação do serviço de Pagamento.
        </p>
      </div>

      {feedbackOperacao && (
        <FeedbackBanner
          tipo={feedbackOperacao.tipo}
          statusHttp={feedbackOperacao.statusHttp}
          titulo={feedbackOperacao.titulo}
          mensagem={feedbackOperacao.texto}
          onFechar={() => setFeedbackOperacao(null)}
        />
      )}

      {/* Métricas operacionais */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Receita confirmada</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {formatBRL(resumo.receita)}
          </p>
          <p className="mt-1 text-xs text-slate-500">Comandas pagas no turno</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Comandas confirmadas</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-emerald-700 tabular-nums">
            {resumo.confirmadas}
          </p>
          <p className="mt-1 text-xs text-slate-500">Encaminhadas à cozinha</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Comandas compensadas</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-red-700 tabular-nums">
            {resumo.compensadas}
          </p>
          <p className="mt-1 text-xs text-slate-500">Estornadas por falha na cobrança</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Serviço de Pagamento</span>
            <ShieldAlert className="h-4 w-4 text-slate-400" />
          </div>
          <p
            className={`mt-2 text-base font-semibold ${
              pagamentoIndisponivel ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            {pagamentoIndisponivel ? 'Falha simulada ativa' : 'Operando'}
          </p>
          <button
            type="button"
            disabled={alternandoFalha}
            onClick={() => handleToggleSimulacao(!pagamentoIndisponivel)}
            className="mt-1.5 text-xs font-medium text-teal-700 hover:text-teal-800 underline underline-offset-4 cursor-pointer disabled:opacity-60"
          >
            {alternandoFalha
              ? 'Atualizando...'
              : pagamentoIndisponivel
              ? 'Restaurar serviço'
              : 'Simular indisponibilidade'}
          </button>
        </div>
      </div>

      {/* Histórico de Comandas e SAGA */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-100 px-5 py-4">
            <h2 className="text-base font-semibold text-slate-900">
              Comandas no contexto Pedido
            </h2>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-100 bg-slate-50/70 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-5 py-3">Comanda</th>
                  <th className="px-5 py-3">Usuário</th>
                  <th className="px-5 py-3">Estado</th>
                  <th className="px-5 py-3 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {comandas.map((cmd) => {
                  const meta = STATUS_COMANDA_META[cmd.status];
                  return (
                    <tr key={cmd.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-5 py-3 font-mono text-xs font-semibold text-slate-900 tabular-nums">
                        {cmd.codigo}
                      </td>
                      <td className="px-5 py-3 text-slate-700">{cmd.usuarioNome}</td>
                      <td className="px-5 py-3">
                        <span className={`text-xs font-medium ${meta.colorClass}`}>
                          {meta.label}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-right font-mono tabular-nums text-slate-900">
                        {formatBRL(cmd.total)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-100 px-5 py-4">
            <h2 className="text-base font-semibold text-slate-900">
              Execuções da SAGA (Fazer Pedido)
            </h2>
          </div>

          <div className="divide-y divide-slate-100">
            {execucoes.map((exec) => {
              const ok = exec.statusFinal === 'CONCLUIDA';
              return (
                <div key={exec.correlationId} className="p-5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-mono font-semibold text-slate-900">
                        {exec.correlationId}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="text-slate-600">{exec.codigoPedido}</span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="font-mono tabular-nums text-slate-600">
                        {formatTime(exec.criadoEm)}
                      </span>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 text-xs font-medium ${
                        ok ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {ok ? (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      ) : (
                        <RotateCcw className="h-3.5 w-3.5" />
                      )}
                      {ok ? 'Concluída' : 'Compensada'}
                    </span>
                  </div>

                  <div className="space-y-1">
                    {exec.etapas.map((etapa) => (
                      <div
                        key={`${exec.correlationId}-${etapa.ordem}`}
                        className="flex items-center justify-between gap-3 text-xs text-slate-600"
                      >
                        <span className="truncate">
                          <span className="font-medium text-slate-800">{etapa.contexto}:</span>{' '}
                          {etapa.acao}
                        </span>
                        <span
                          className={`shrink-0 font-medium ${
                            etapa.status === 'SUCESSO'
                              ? 'text-emerald-700'
                              : etapa.status === 'COMPENSADO'
                              ? 'text-amber-700'
                              : 'text-red-700'
                          }`}
                        >
                          {etapa.status === 'SUCESSO'
                            ? 'OK'
                            : etapa.status === 'COMPENSADO'
                            ? 'Compensado'
                            : 'Falha'}
                        </span>
                      </div>
                    ))}
                  </div>

                  {exec.motivoFalha && (
                    <p className="flex items-center gap-1.5 text-xs text-red-700">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      {exec.motivoFalha}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
