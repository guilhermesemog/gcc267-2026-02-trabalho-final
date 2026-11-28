import { Minus, Plus, Search, ShoppingBag, Trash2, UtensilsCrossed } from 'lucide-react';
import { useMemo, useState } from 'react';
import { FazerPedidoResponse, formatApiError } from '../api/client';
import {
  CategoriaRefeicao,
  derivarCategoriaComensal,
  ExecucaoSaga,
  PerfilUsuario,
  precoParaCategoria,
  Refeicao,
} from '../types/ru';
import { CATEGORIA_LABEL, formatBRL } from '../utils/format';
import { FeedbackBanner } from './FeedbackBanner';
import { SagaTracePanel } from './SagaTracePanel';

export interface ErroPedidoState {
  status?: number;
  titulo?: string;
  message: string;
}

interface CardapioPedidoViewProps {
  cardapio: Refeicao[];
  perfilAtivo: PerfilUsuario;
  pagamentoIndisponivel: boolean;
  quantidades: Record<string, number>;
  observacao: string;
  erroEnvio: ErroPedidoState | null;
  ultimaExecucao: ExecucaoSaga | null;
  onChangeQuantidades: (updater: (prev: Record<string, number>) => Record<string, number>) => void;
  onChangeObservacao: (valor: string) => void;
  onChangeErroEnvio: (erro: ErroPedidoState | null) => void;
  onChangeUltimaExecucao: (execucao: ExecucaoSaga | null) => void;
  onEnviarPedido: (itens: Array<{ refeicaoId: string; quantidade: number }>, observacao?: string) => Promise<FazerPedidoResponse>;
  onIrParaCarteira: () => void;
  onIrParaPreparo: () => void;
}

type FiltroCategoria = 'todas' | CategoriaRefeicao;

function MealThumbnail({ refeicao }: { refeicao: Refeicao }) {
  const [imgFailed, setImgFailed] = useState(false);

  if (!refeicao.imagemUrl || imgFailed) {
    return null;
  }

  return (
    <div className="aspect-[4/3] w-full overflow-hidden rounded-t-xl bg-slate-100 border-b border-slate-100">
      <img
        src={refeicao.imagemUrl}
        alt={refeicao.nome}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
      />
    </div>
  );
}

export function CardapioPedidoView({
  cardapio,
  perfilAtivo,
  pagamentoIndisponivel,
  quantidades,
  observacao,
  erroEnvio,
  ultimaExecucao,
  onChangeQuantidades,
  onChangeObservacao,
  onChangeErroEnvio,
  onChangeUltimaExecucao,
  onEnviarPedido,
  onIrParaCarteira,
  onIrParaPreparo,
}: CardapioPedidoViewProps) {
  const [filtro, setFiltro] = useState<FiltroCategoria>('todas');
  const [busca, setBusca] = useState('');
  const [enviando, setEnviando] = useState(false);

  // ADR-012: o preço exibido é o da categoria derivada do vínculo do comensal.
  const categoriaComensal = derivarCategoriaComensal(perfilAtivo.vinculo);
  const precoExibido = (item: Refeicao) =>
    precoParaCategoria(item, perfilAtivo.vinculo) ?? item.preco;

  const itensFiltrados = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return cardapio.filter((item) => {
      if (filtro !== 'todas' && item.categoria !== filtro) return false;
      if (q && !item.nome.toLowerCase().includes(q) && !item.descricao.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [cardapio, filtro, busca]);

  const itensComanda = useMemo(() => {
    return cardapio
      .filter((item) => (quantidades[item.id] || 0) > 0)
      .map((item) => ({
        refeicao: item,
        quantidade: quantidades[item.id],
        subtotal: Number((precoExibido(item) * quantidades[item.id]).toFixed(2)),
      }));
  }, [cardapio, quantidades, perfilAtivo.vinculo]);

  const totalComanda = useMemo(
    () => Number(itensComanda.reduce((acc, row) => acc + row.subtotal, 0).toFixed(2)),
    [itensComanda]
  );

  const saldoInsuficiente = totalComanda > 0 && perfilAtivo.saldo < totalComanda;

  function alterarQtd(id: string, delta: number) {
    onChangeErroEnvio(null);
    onChangeQuantidades((prev) => {
      const next = Math.max(0, (prev[id] || 0) + delta);
      if (next === 0) {
        const copy = { ...prev };
        delete copy[id];
        return copy;
      }
      return { ...prev, [id]: next };
    });
  }

  function limparComanda() {
    onChangeQuantidades(() => ({}));
    onChangeObservacao('');
    onChangeErroEnvio(null);
  }

  async function handleFazerPedido() {
    if (itensComanda.length === 0 || enviando) return;
    setEnviando(true);
    onChangeErroEnvio(null);
    try {
      const res = await onEnviarPedido(
        itensComanda.map((row) => ({
          refeicaoId: row.refeicao.id,
          quantidade: row.quantidade,
        })),
        observacao.trim() || undefined
      );
      onChangeUltimaExecucao(res.execucao);
      if (res.ok) {
        onChangeQuantidades(() => ({}));
        onChangeObservacao('');
      } else {
        const titulo =
          res.codigoErro === 'SALDO_INSUFICIENTE'
            ? 'Saldo insuficiente para concluir o pedido'
            : res.codigoErro === 'SERVICO_INDISPONIVEL'
            ? 'Serviço de Pagamento indisponível'
            : 'Pedido não concluído';
        onChangeErroEnvio({
          status: res.httpStatus ?? (res.codigoErro === 'SERVICO_INDISPONIVEL' ? 503 : 422),
          titulo,
          message: `${res.motivo || 'Pagamento recusado.'} A comanda foi cancelada por compensação e nenhuma cobrança foi mantida.`,
        });
      }
    } catch (err) {
      const parsed = formatApiError(
        err,
        'Não foi possível processar o pedido. Nenhuma alteração foi aplicada.'
      );
      onChangeErroEnvio({
        status: parsed.status,
        titulo: 'Pedido não concluído',
        message: parsed.message,
      });
    } finally {
      setEnviando(false);
    }
  }

  const categorias: Array<{ id: FiltroCategoria; label: string }> = [
    { id: 'todas', label: 'Todos' },
    { id: 'principal', label: 'Principal' },
    { id: 'vegetariano', label: 'Vegetariano' },
    { id: 'acompanhamento', label: 'Acompanhamento' },
    { id: 'sobremesa', label: 'Sobremesa' },
    { id: 'bebida', label: 'Bebida' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Cardápio fixo do dia
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Monte sua comanda a partir do cardápio do dia e finalize com cobrança direta na carteira digital.
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Valores da categoria <span className="font-medium text-slate-700">{categoriaComensal}</span>,
            obtida do seu vínculo.
          </p>
        </div>

        <div className="relative w-full lg:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar prato ou bebida..."
            aria-label="Buscar no cardápio"
            className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
          />
        </div>
      </div>

      {/* Filtros segmentados */}
      <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 w-fit">
        {categorias.map((cat) => {
          const ativo = filtro === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => setFiltro(cat.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                ativo
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {cat.label}
            </button>
          );
        })}
      </div>

      {erroEnvio && (
        <FeedbackBanner
          tipo="erro"
          statusHttp={erroEnvio.status}
          titulo={erroEnvio.titulo || 'Pedido não concluído'}
          mensagem={erroEnvio.message}
          onFechar={() => onChangeErroEnvio(null)}
        />
      )}

      {ultimaExecucao && (
        <SagaTracePanel
          execucao={ultimaExecucao}
          onIrParaCarteira={onIrParaCarteira}
          onIrParaPreparo={onIrParaPreparo}
        />
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_360px] items-start">
        {/* Lista do Cardápio */}
        <div>
          {itensFiltrados.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
              <UtensilsCrossed className="mx-auto h-8 w-8 text-slate-300" />
              <p className="mt-3 text-sm font-medium text-slate-900">
                Nenhuma refeição encontrada para este filtro
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Limpe a busca ou selecione outra categoria do cardápio.
              </p>
              <button
                type="button"
                onClick={() => {
                  setFiltro('todas');
                  setBusca('');
                }}
                className="mt-4 rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
              >
                Mostrar todo o cardápio
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {itensFiltrados.map((item) => {
                const qtd = quantidades[item.id] || 0;
                return (
                  <article
                    key={item.id}
                    className={`group flex flex-col justify-between rounded-xl border bg-white transition-colors ${
                      item.disponivel
                        ? 'border-slate-200 hover:border-slate-300'
                        : 'border-slate-200/80 opacity-65'
                    }`}
                  >
                    <div>
                      <MealThumbnail refeicao={item} />
                      <div className="p-5">
                        <div className="flex items-center gap-2 text-xs text-slate-500">
                          <span>{CATEGORIA_LABEL[item.categoria]}</span>
                          {item.calorias ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">{item.calorias} kcal</span>
                            </>
                          ) : null}
                          {!item.disponivel && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-medium text-red-700">Esgotado hoje</span>
                            </>
                          )}
                        </div>
                        <h2 className="mt-1.5 text-base font-semibold text-slate-900">
                          {item.nome}
                        </h2>
                        <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                          {item.descricao}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-4 border-t border-slate-100 px-5 py-3.5">
                      <span className="font-mono text-base font-semibold text-slate-900 tabular-nums">
                        {formatBRL(precoExibido(item))}
                      </span>

                      {!item.disponivel ? (
                        <span className="text-xs font-medium text-slate-400">Indisponível</span>
                      ) : qtd === 0 ? (
                        <button
                          type="button"
                          onClick={() => alterarQtd(item.id, 1)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-800 hover:border-teal-600 hover:text-teal-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Adicionar
                        </button>
                      ) : (
                        <div className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-1.5 py-1">
                          <button
                            type="button"
                            onClick={() => alterarQtd(item.id, -1)}
                            aria-label={`Remover um ${item.nome}`}
                            className="flex h-7 w-7 items-center justify-center rounded-md text-slate-700 hover:bg-white transition-colors cursor-pointer"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <span className="min-w-[1.25rem] text-center font-mono text-xs font-semibold text-slate-900 tabular-nums">
                            {qtd}
                          </span>
                          <button
                            type="button"
                            onClick={() => alterarQtd(item.id, 1)}
                            aria-label={`Adicionar mais um ${item.nome}`}
                            className="flex h-7 w-7 items-center justify-center rounded-md text-slate-700 hover:bg-white transition-colors cursor-pointer"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>

        {/* Comanda lateral */}
        <aside className="rounded-xl border border-slate-200 bg-white p-5 xl:sticky xl:top-6">
          <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="flex items-center gap-2">
              <ShoppingBag className="h-4 w-4 text-slate-700" />
              <h2 className="text-base font-semibold text-slate-900">Sua comanda</h2>
            </div>
            {itensComanda.length > 0 && (
              <button
                type="button"
                onClick={limparComanda}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-red-700 transition-colors cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Limpar
              </button>
            )}
          </div>

          {itensComanda.length === 0 ? (
            <div className="py-8 text-center">
              <p className="text-sm font-medium text-slate-700">Comanda vazia</p>
              <p className="mt-1 text-xs text-slate-500">
                Selecione refeições ou bebidas no cardápio ao lado para montar seu pedido.
              </p>
            </div>
          ) : (
            <div className="mt-4 space-y-4">
              <ul className="divide-y divide-slate-100">
                {itensComanda.map(({ refeicao, quantidade, subtotal }) => (
                  <li key={refeicao.id} className="flex items-start justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">
                        {refeicao.nome}
                      </p>
                      <p className="text-xs text-slate-500 font-mono tabular-nums">
                        {quantidade} × {formatBRL(precoExibido(refeicao))}
                      </p>
                    </div>
                    <span className="font-mono text-sm font-medium text-slate-900 tabular-nums shrink-0">
                      {formatBRL(subtotal)}
                    </span>
                  </li>
                ))}
              </ul>

              <div>
                <label
                  htmlFor="obs-comanda"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Observação para a cozinha (opcional)
                </label>
                <input
                  id="obs-comanda"
                  type="text"
                  value={observacao}
                  onChange={(e) => onChangeObservacao(e.target.value)}
                  maxLength={120}
                  placeholder="Ex: sem cebola na salada"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
                />
              </div>

              <div className="space-y-2 border-t border-slate-100 pt-4 text-sm">
                <div className="flex items-center justify-between text-slate-600">
                  <span>Saldo na carteira</span>
                  <span className="font-mono tabular-nums font-medium text-slate-900">
                    {formatBRL(perfilAtivo.saldo)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-base font-semibold text-slate-900">
                  <span>Total do pedido</span>
                  <span className="font-mono tabular-nums">{formatBRL(totalComanda)}</span>
                </div>
              </div>

              {saldoInsuficiente && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  <p className="font-medium">Saldo insuficiente para este pedido.</p>
                  <p className="mt-0.5 text-amber-800">
                    Você pode recarregar na carteira ou clicar em Fazer Pedido para testar a compensação automática da SAGA.
                  </p>
                </div>
              )}

              {pagamentoIndisponivel && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-900">
                  <p className="font-medium">Simulação de falha ativa no Pagamento.</p>
                  <p className="mt-0.5 text-red-800">
                    Ao enviar o pedido, a cobrança falhará e a comanda será compensada automaticamente.
                  </p>
                </div>
              )}

              {erroEnvio && (
                <FeedbackBanner
                  tipo="erro"
                  statusHttp={erroEnvio.status}
                  titulo={erroEnvio.titulo || 'Pedido não concluído'}
                  mensagem={erroEnvio.message}
                  onFechar={() => onChangeErroEnvio(null)}
                />
              )}

              <button
                type="button"
                onClick={handleFazerPedido}
                disabled={enviando}
                className="w-full rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
              >
                {enviando ? 'Processando pedido...' : 'Fazer Pedido'}
              </button>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
