import {
  ChefHat,
  ClipboardList,
  GitBranch,
  LogOut,
  Menu,
  RefreshCw,
  SlidersHorizontal,
  UtensilsCrossed,
  Wallet,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  api,
  AuthSessionResponse,
  formatApiError,
  getAuthToken,
  setAuthToken,
} from './api/client';
import { CardapioCozinhaView } from './components/CardapioCozinhaView';
import { CardapioPedidoView, ErroPedidoState } from './components/CardapioPedidoView';
import { CarteiraView } from './components/CarteiraView';
import { FeedbackBanner } from './components/FeedbackBanner';
import { GestaoSagaView } from './components/GestaoSagaView';
import { LoginView } from './components/LoginView';
import { PedidoCozinhaDetalhesView } from './components/PedidoCozinhaDetalhesView';
import { PreparoView } from './components/PreparoView';
import {
  CarteiraSnapshot,
  CategoriaRefeicao,
  Comanda,
  ExecucaoSaga,
  ItemPreparo,
  Refeicao,
  RoleUsuario,
  StatusPreparo,
  UsuarioAutenticado,
} from './types/ru';
import { formatBRL } from './utils/format';

type Aba =
  | 'aluno_cardapio'
  | 'aluno_pedidos'
  | 'aluno_carteira'
  | 'cozinha_fila'
  | 'cozinha_cardapio'
  | 'gestao_cardapio'
  | 'gestao_operacao';

const ROLE_LABEL: Record<RoleUsuario, string> = {
  aluno: 'Aluno',
  cozinha: 'Cozinha',
  gestao: 'Gestão',
};

const ABA_DEFAULT_POR_ROLE: Record<RoleUsuario, Aba> = {
  aluno: 'aluno_cardapio',
  cozinha: 'cozinha_fila',
  gestao: 'gestao_cardapio',
};

const ABA_TITULO: Record<Aba, string> = {
  aluno_cardapio: 'Cardápio & Pedido',
  aluno_pedidos: 'Meus Pedidos',
  aluno_carteira: 'Carteira Digital',
  cozinha_fila: 'Fila de Preparo',
  cozinha_cardapio: 'Cardápio do Turno',
  gestao_cardapio: 'Cardápio & Preços',
  gestao_operacao: 'Comandas & SAGA',
};

export function App() {
  const [usuario, setUsuario] = useState<UsuarioAutenticado | null>(null);
  const [abaAtiva, setAbaAtiva] = useState<Aba>('aluno_cardapio');
  const [menuAbertoMobile, setMenuAbertoMobile] = useState(false);

  const [cardapio, setCardapio] = useState<Refeicao[]>([]);
  const [carteira, setCarteira] = useState<CarteiraSnapshot | null>(null);
  const [fila, setFila] = useState<ItemPreparo[]>([]);
  const [pedidoDetalheCozinha, setPedidoDetalheCozinha] = useState<ItemPreparo | null>(null);
  const [comandas, setComandas] = useState<Comanda[]>([]);
  const [execucoes, setExecucoes] = useState<ExecucaoSaga[]>([]);
  const [pagamentoIndisponivelGestao, setPagamentoIndisponivelGestao] = useState(false);
  const [carregando, setCarregando] = useState(false);
  const [erroCarga, setErroCarga] = useState<{ status?: number; message: string } | null>(null);
  const [erroCozinhaDetalhe, setErroCozinhaDetalhe] = useState<{
    status?: number;
    message: string;
  } | null>(null);
  const [quantidadesPedido, setQuantidadesPedido] = useState<Record<string, number>>({});
  const [observacaoPedido, setObservacaoPedido] = useState('');
  const [erroEnvioPedido, setErroEnvioPedido] = useState<ErroPedidoState | null>(null);
  const [ultimaExecucaoPedido, setUltimaExecucaoPedido] = useState<ExecucaoSaga | null>(null);

  const carregarDadosDoPerfil = useCallback(
    async (user: UsuarioAutenticado, options?: { silent?: boolean }) => {
      const silent = Boolean(options?.silent);
      if (!silent) {
        setCarregando(true);
      }
      setErroCarga(null);
    try {
      const cardapioRes = await api.listarCardapio();
      setCardapio(cardapioRes.items);

      if (user.role === 'aluno') {
        const [carteiraRes, meusPedidosRes] = await Promise.all([
          api.obterCarteira(),
          api.listarMeusPedidos(),
        ]);
        setCarteira(carteiraRes);
        setFila(meusPedidosRes.fila);
      } else if (user.role === 'cozinha') {
        const filaRes = await api.listarFilaPreparo();
        setFila(filaRes.fila);
      } else if (user.role === 'gestao') {
        const [comandasRes, sagaRes, statusPagRes] = await Promise.all([
          api.listarComandas(),
          api.listarExecucoesSaga(),
          api.obterStatusServicoPagamento(),
        ]);
        setComandas(comandasRes.comandas);
        setExecucoes(sagaRes.execucoes);
        setPagamentoIndisponivelGestao(statusPagRes.pagamentoIndisponivel);
      }
    } catch (err) {
      const parsed = formatApiError(err, 'Erro ao carregar dados do restaurante.');
      if (parsed.status === 401) {
        setAuthToken(null);
        setUsuario(null);
        return;
      }
      if (!silent) {
        setErroCarga(parsed);
      }
    } finally {
      if (!silent) {
        setCarregando(false);
      }
    }
  }, []);

  // Restaura a sessão salva no sessionStorage após F5/HMR; sem isso o reload deslogava o usuário.
  useEffect(() => {
    if (!getAuthToken()) return;
    let ativo = true;
    void api
      .obterMe()
      .then((res) => {
        if (!ativo) return;
        setUsuario(res.usuario);
        setAbaAtiva(ABA_DEFAULT_POR_ROLE[res.usuario.role]);
      })
      .catch(() => {
        if (ativo) setAuthToken(null);
      });
    return () => {
      ativo = false;
    };
  }, []);

  useEffect(() => {
    if (usuario) {
      void carregarDadosDoPerfil(usuario);
    }
  }, [usuario, carregarDadosDoPerfil]);

  function handleLoginSuccess(session: AuthSessionResponse) {
    setAuthToken(session.token);
    setUsuario(session.usuario);
    setAbaAtiva(ABA_DEFAULT_POR_ROLE[session.usuario.role]);
    setQuantidadesPedido({});
    setObservacaoPedido('');
    setErroEnvioPedido(null);
    setUltimaExecucaoPedido(null);
    setMenuAbertoMobile(false);
  }

  async function handleLogout() {
    try {
      await api.logout();
    } catch {
      // Sessão será limpa localmente mesmo se já expirada
    } finally {
      setAuthToken(null);
      setUsuario(null);
      setCardapio([]);
      setCarteira(null);
      setFila([]);
      setPedidoDetalheCozinha(null);
      setComandas([]);
      setExecucoes([]);
      setErroCarga(null);
      setErroCozinhaDetalhe(null);
      setQuantidadesPedido({});
      setObservacaoPedido('');
      setErroEnvioPedido(null);
      setUltimaExecucaoPedido(null);
      setMenuAbertoMobile(false);
    }
  }

  if (!usuario) {
    return <LoginView onSuccess={handleLoginSuccess} />;
  }

  const role = usuario.role;

  function verificarSessaoExpirada(err: unknown) {
    const status = (err as { status?: number })?.status;
    if (status === 401) {
      setAuthToken(null);
      setUsuario(null);
      return true;
    }
    return false;
  }

  async function handleEnviarPedido(
    itens: Array<{ refeicaoId: string; quantidade: number }>,
    observacao?: string
  ) {
    try {
      const res = await api.fazerPedido({ itens, observacao });
      if (usuario) {
        await carregarDadosDoPerfil(usuario, { silent: true });
      }
      return res;
    } catch (err) {
      if (verificarSessaoExpirada(err)) {
        throw err;
      }
      const status = (err as { status?: number })?.status;
      if (status === 409) {
        try {
          const cardapioRes = await api.listarCardapio();
          setCardapio(cardapioRes.items);
        } catch {
          // Mantém erro original da operação
        }
      }
      throw err;
    }
  }

  async function handleRecarregar(valor: number) {
    try {
      const atualizado = await api.recarregarCarteira(valor);
      setCarteira(atualizado);
      setErroEnvioPedido(null);
    } catch (err) {
      verificarSessaoExpirada(err);
      throw err;
    }
  }

  async function handleToggleSimulacaoFalha(indisponivel: boolean) {
    try {
      const res = await api.setSimulacaoFalha(indisponivel);
      setPagamentoIndisponivelGestao(res.pagamentoIndisponivel);
    } catch (err) {
      verificarSessaoExpirada(err);
      throw err;
    }
  }

  async function handleAvancarStatus(preparoId: string, novoStatus: StatusPreparo) {
    try {
      const res = await api.atualizarStatusPreparo(preparoId, novoStatus);
      const filaRes = await api.listarFilaPreparo();
      setFila(filaRes.fila);
      if (pedidoDetalheCozinha && pedidoDetalheCozinha.id === preparoId) {
        setPedidoDetalheCozinha(res.item);
      }
    } catch (err) {
      if (verificarSessaoExpirada(err)) {
        throw err;
      }
      const status = (err as { status?: number })?.status;
      if (status === 404 || status === 409) {
        try {
          const filaRes = await api.listarFilaPreparo();
          setFila(filaRes.fila);
          const atualizado = filaRes.fila.find((item) => item.id === preparoId);
          if (atualizado && pedidoDetalheCozinha?.id === preparoId) {
            setPedidoDetalheCozinha(atualizado);
          }
        } catch {
          // Mantém erro original da operação
        }
      }
      throw err;
    }
  }

  async function handleAbrirDetalhesCozinha(preparoId: string) {
    setErroCozinhaDetalhe(null);
    const local = fila.find((item) => item.id === preparoId) || null;
    try {
      const res = await api.obterPedidoCozinha(preparoId);
      setPedidoDetalheCozinha(res.item);
    } catch (err) {
      if (verificarSessaoExpirada(err)) return;
      const parsed = formatApiError(
        err,
        'Não foi possível carregar os detalhes deste pedido.'
      );
      setErroCozinhaDetalhe(parsed);
      if (local && parsed.status !== 404) {
        setPedidoDetalheCozinha(local);
      } else if (parsed.status === 404) {
        setPedidoDetalheCozinha(null);
        try {
          const filaRes = await api.listarFilaPreparo();
          setFila(filaRes.fila);
        } catch {
          // Mantém erro principal
        }
      }
    }
  }

  async function handleCadastrarRefeicao(input: {
    nome: string;
    descricao: string;
    categoria: CategoriaRefeicao;
    preco: number;
    calorias?: number;
  }) {
    try {
      await api.cadastrarRefeicao(input);
      const cardapioRes = await api.listarCardapio();
      setCardapio(cardapioRes.items);
    } catch (err) {
      verificarSessaoExpirada(err);
      throw err;
    }
  }

  async function handleAlternarDisponibilidade(id: string) {
    try {
      await api.alternarDisponibilidade(id);
      const cardapioRes = await api.listarCardapio();
      setCardapio(cardapioRes.items);
    } catch (err) {
      if (verificarSessaoExpirada(err)) throw err;
      if ((err as { status?: number })?.status === 404) {
        try {
          const cardapioRes = await api.listarCardapio();
          setCardapio(cardapioRes.items);
        } catch {
          // Mantém erro original
        }
      }
      throw err;
    }
  }

  async function handleEditarRefeicao(
    id: string,
    input: {
      nome: string;
      descricao: string;
      categoria: CategoriaRefeicao;
      preco: number;
      calorias?: number;
    }
  ) {
    try {
      await api.editarRefeicao(id, input);
      const cardapioRes = await api.listarCardapio();
      setCardapio(cardapioRes.items);
    } catch (err) {
      if (verificarSessaoExpirada(err)) throw err;
      if ((err as { status?: number })?.status === 404) {
        try {
          const cardapioRes = await api.listarCardapio();
          setCardapio(cardapioRes.items);
        } catch {
          // Mantém erro original
        }
      }
      throw err;
    }
  }

  async function handleRemoverRefeicao(id: string) {
    try {
      await api.removerRefeicao(id);
      const cardapioRes = await api.listarCardapio();
      setCardapio(cardapioRes.items);
    } catch (err) {
      if (verificarSessaoExpirada(err)) throw err;
      if ((err as { status?: number })?.status === 404) {
        try {
          const cardapioRes = await api.listarCardapio();
          setCardapio(cardapioRes.items);
        } catch {
          // Mantém erro original
        }
      }
      throw err;
    }
  }

  const pedidosAtivosCozinha = fila.filter((i) => i.status !== 'retirado').length;
  const meusPedidosAtivos = fila.filter((i) => i.status !== 'retirado').length;

  const navPorRole: Record<
    RoleUsuario,
    Array<{ id: Aba; label: string; icon: typeof UtensilsCrossed; count?: number }>
  > = {
    aluno: [
      { id: 'aluno_cardapio', label: 'Cardápio & Pedido', icon: UtensilsCrossed },
      {
        id: 'aluno_pedidos',
        label: 'Meus Pedidos',
        icon: ClipboardList,
        count: meusPedidosAtivos,
      },
      { id: 'aluno_carteira', label: 'Carteira Digital', icon: Wallet },
    ],
    cozinha: [
      {
        id: 'cozinha_fila',
        label: 'Fila de Preparo',
        icon: ChefHat,
        count: pedidosAtivosCozinha,
      },
      { id: 'cozinha_cardapio', label: 'Cardápio do Turno', icon: UtensilsCrossed },
    ],
    gestao: [
      { id: 'gestao_cardapio', label: 'Cardápio & Preços', icon: SlidersHorizontal },
      {
        id: 'gestao_operacao',
        label: 'Comandas & SAGA',
        icon: GitBranch,
        count: execucoes.length,
      },
    ],
  };

  const navItems = navPorRole[role];

  const selecionouAba = (aba: Aba) => {
    setAbaAtiva(aba);
    setPedidoDetalheCozinha(null);
    setErroCozinhaDetalhe(null);
    setMenuAbertoMobile(false);
  };

  const saldoAtual = carteira?.perfil.saldo ?? 0;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Overlay mobile */}
      {menuAbertoMobile && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/30 lg:hidden"
          onClick={() => setMenuAbertoMobile(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar Workspace (estritamente escopada pela conta autenticada) */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col justify-between border-r border-slate-200 bg-white transition-transform duration-200 lg:static lg:translate-x-0 ${
          menuAbertoMobile ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div>
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
            <div>
              <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
                RU Digital
              </span>
              <p className="text-xs text-slate-500">
                Acesso {ROLE_LABEL[role]} · UFLA
              </p>
            </div>
            <button
              type="button"
              onClick={() => setMenuAbertoMobile(false)}
              aria-label="Fechar menu"
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 lg:hidden cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <nav aria-label="Navegação do sistema" className="p-3 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const ativa = abaAtiva === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selecionouAba(item.id)}
                  className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    ativa
                      ? 'bg-teal-50 text-teal-800'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        ativa ? 'text-teal-700' : 'text-slate-400'
                      }`}
                    />
                    <span>{item.label}</span>
                  </span>
                  {typeof item.count === 'number' && item.count > 0 && (
                    <span className="font-mono text-xs text-slate-500 tabular-nums">
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Conta autenticada + botão Sair */}
        <div className="border-t border-slate-100 p-4 space-y-3">
          <div className="space-y-0.5">
            <p className="text-xs font-semibold text-slate-900 truncate">
              {usuario.nome}
            </p>
            <p className="text-xs text-slate-500 truncate">
              {ROLE_LABEL[role]} · {usuario.vinculo}
            </p>
            <p className="font-mono text-xs text-slate-400 truncate">
              {usuario.email}
            </p>
          </div>

          <button
            type="button"
            onClick={handleLogout}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sair da conta
          </button>
        </div>
      </aside>

      {/* Conteúdo principal */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-5 py-3.5 lg:px-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMenuAbertoMobile(true)}
              aria-label="Abrir navegação"
              className="rounded-lg border border-slate-200 p-2 text-slate-700 hover:bg-slate-50 lg:hidden cursor-pointer"
            >
              <Menu className="h-4 w-4" />
            </button>

            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 whitespace-nowrap">
                {ROLE_LABEL[role]}
              </span>
              <span aria-hidden="true" className="text-slate-300">/</span>
              <span className="font-semibold text-slate-900 truncate">
                {ABA_TITULO[abaAtiva]}
              </span>
              {role === 'cozinha' && abaAtiva === 'cozinha_fila' && pedidoDetalheCozinha && (
                <>
                  <span aria-hidden="true" className="text-slate-300">/</span>
                  <span className="font-mono font-semibold text-teal-700 whitespace-nowrap">
                    {pedidoDetalheCozinha.codigoPedido}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            {role === 'aluno' && (
              <>
                <div className="hidden sm:flex items-center gap-2 text-xs text-slate-600">
                  <span>Saldo:</span>
                  <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                    {formatBRL(saldoAtual)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setAbaAtiva(
                      abaAtiva === 'aluno_carteira' ? 'aluno_cardapio' : 'aluno_carteira'
                    )
                  }
                  className="rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {abaAtiva === 'aluno_carteira'
                    ? 'Ir para o cardápio'
                    : 'Recarregar saldo'}
                </button>
              </>
            )}

            {role === 'cozinha' && (
              <>
                <div className="hidden sm:flex items-center gap-2 text-xs text-slate-600">
                  <span>Pedidos em aberto:</span>
                  <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                    {pedidosAtivosCozinha}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => carregarDadosDoPerfil(usuario, { silent: true })}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Atualizar fila
                </button>
              </>
            )}

            {role === 'gestao' && (
              <>
                <div className="hidden sm:flex items-center gap-2 text-xs text-slate-600">
                  <span>Comandas:</span>
                  <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                    {comandas.length}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setAbaAtiva(
                      abaAtiva === 'gestao_cardapio'
                        ? 'gestao_operacao'
                        : 'gestao_cardapio'
                    )
                  }
                  className="rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {abaAtiva === 'gestao_cardapio'
                    ? 'Auditar SAGA'
                    : 'Gerenciar cardápio'}
                </button>
              </>
            )}
          </div>
        </header>

        <main className="flex-1 px-5 py-6 lg:px-8 lg:py-8">
          <div className="mx-auto max-w-6xl">
            {erroCarga ? (
              <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-6">
                <FeedbackBanner
                  tipo="erro"
                  statusHttp={erroCarga.status}
                  titulo="Erro ao carregar dados do restaurante"
                  mensagem={erroCarga.message}
                />
                <button
                  type="button"
                  onClick={() => carregarDadosDoPerfil(usuario)}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Tentar novamente
                </button>
              </div>
            ) : carregando ? (
              <div className="space-y-4">
                <div className="h-8 w-64 rounded-lg bg-slate-200/70" />
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="h-64 rounded-xl border border-slate-200 bg-white" />
                  <div className="h-64 rounded-xl border border-slate-200 bg-white" />
                </div>
              </div>
            ) : (
              <>
                {/* Área exclusiva de Alunos */}
                {role === 'aluno' && carteira && abaAtiva === 'aluno_cardapio' && (
                  <CardapioPedidoView
                    cardapio={cardapio}
                    perfilAtivo={carteira.perfil}
                    pagamentoIndisponivel={carteira.pagamentoIndisponivel}
                    quantidades={quantidadesPedido}
                    observacao={observacaoPedido}
                    erroEnvio={erroEnvioPedido}
                    ultimaExecucao={ultimaExecucaoPedido}
                    onChangeQuantidades={setQuantidadesPedido}
                    onChangeObservacao={setObservacaoPedido}
                    onChangeErroEnvio={setErroEnvioPedido}
                    onChangeUltimaExecucao={setUltimaExecucaoPedido}
                    onEnviarPedido={handleEnviarPedido}
                    onIrParaCarteira={() => setAbaAtiva('aluno_carteira')}
                    onIrParaPreparo={() => setAbaAtiva('aluno_pedidos')}
                  />
                )}

                {role === 'aluno' && abaAtiva === 'aluno_pedidos' && (
                  <PreparoView
                    modo="aluno"
                    usuarioId={usuario.id}
                    fila={fila}
                    onIrParaCardapio={() => setAbaAtiva('aluno_cardapio')}
                  />
                )}

                {role === 'aluno' && carteira && abaAtiva === 'aluno_carteira' && (
                  <CarteiraView
                    carteira={carteira}
                    onRecarregar={handleRecarregar}
                  />
                )}

                {/* Área exclusiva da Cozinha */}
                {role === 'cozinha' && abaAtiva === 'cozinha_fila' && (
                  <div className="space-y-4">
                    {erroCozinhaDetalhe && (
                      <FeedbackBanner
                        tipo="erro"
                        statusHttp={erroCozinhaDetalhe.status}
                        titulo="Erro ao carregar detalhes do pedido"
                        mensagem={erroCozinhaDetalhe.message}
                        onFechar={() => setErroCozinhaDetalhe(null)}
                      />
                    )}
                    {pedidoDetalheCozinha ? (
                      <PedidoCozinhaDetalhesView
                        pedido={pedidoDetalheCozinha}
                        onVoltar={() => {
                          setPedidoDetalheCozinha(null);
                          setErroCozinhaDetalhe(null);
                        }}
                        onAvancarStatus={handleAvancarStatus}
                      />
                    ) : (
                      <PreparoView
                        modo="cozinha"
                        fila={fila}
                        onAvancarStatus={handleAvancarStatus}
                        onVerDetalhes={handleAbrirDetalhesCozinha}
                      />
                    )}
                  </div>
                )}

                {role === 'cozinha' && abaAtiva === 'cozinha_cardapio' && (
                  <CardapioCozinhaView cardapio={cardapio} fila={fila} />
                )}

                {/* Área exclusiva da Gestão */}
                {role === 'gestao' && abaAtiva === 'gestao_cardapio' && (
                  <GestaoSagaView
                    subAba="cardapio"
                    cardapio={cardapio}
                    comandas={comandas}
                    execucoes={execucoes}
                    pagamentoIndisponivel={pagamentoIndisponivelGestao}
                    onCadastrarRefeicao={handleCadastrarRefeicao}
                    onEditarRefeicao={handleEditarRefeicao}
                    onRemoverRefeicao={handleRemoverRefeicao}
                    onAlternarDisponibilidade={handleAlternarDisponibilidade}
                    onToggleSimulacaoFalha={handleToggleSimulacaoFalha}
                  />
                )}

                {role === 'gestao' && abaAtiva === 'gestao_operacao' && (
                  <GestaoSagaView
                    subAba="operacao"
                    cardapio={cardapio}
                    comandas={comandas}
                    execucoes={execucoes}
                    pagamentoIndisponivel={pagamentoIndisponivelGestao}
                    onCadastrarRefeicao={handleCadastrarRefeicao}
                    onEditarRefeicao={handleEditarRefeicao}
                    onRemoverRefeicao={handleRemoverRefeicao}
                    onAlternarDisponibilidade={handleAlternarDisponibilidade}
                    onToggleSimulacaoFalha={handleToggleSimulacaoFalha}
                  />
                )}
              </>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

export default App;
