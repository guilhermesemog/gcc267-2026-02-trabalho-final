import {
  CarteiraSnapshot,
  CategoriaRefeicao,
  Comanda,
  ContaAcessoInfo,
  ExecucaoSaga,
  ItemPreparo,
  PrecosPorCategoria,
  Prato,
  Cardapio,
  Refeicao,
  RefeicaoCardapio,
  StatusPreparo,
  UsuarioAutenticado,
} from '../types/ru';

// A sessão sobrevive a recarregamentos da página (HMR do Vite, F5 ou reconexão).
// sessionStorage evita que o token fique preso em outra aba após fechar o navegador.
const TOKEN_STORAGE_KEY = 'ru-digital-token';

function lerTokenSalvo(): string | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

let inMemoryToken: string | null = lerTokenSalvo();

export function setAuthToken(token: string | null) {
  inMemoryToken = token;
  try {
    if (typeof window === 'undefined') return;
    if (token) {
      window.sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ambiente sem storage: o token continua válido apenas em memória.
  }
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  payload?: unknown;

  constructor(message: string, status: number, code?: string, payload?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.payload = payload;
  }
}

export function formatApiError(err: unknown, fallbackMessage: string): {
  status?: number;
  message: string;
} {
  if (err instanceof ApiError) {
    return { status: err.status > 0 ? err.status : undefined, message: err.message };
  }
  if (err instanceof Error) {
    const status = (err as { status?: number })?.status;
    return { status, message: err.message };
  }
  return { message: fallbackMessage };
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init?.headers as Record<string, string> | undefined),
  };

  if (inMemoryToken) {
    headers.Authorization = `Bearer ${inMemoryToken}`;
  }

  let res: Response;
  try {
    res = await fetch(url, { ...init, headers });
  } catch {
    throw new ApiError(
      'Falha de conexão com o servidor. Nenhuma alteração foi aplicada.',
      0,
      'NETWORK_ERROR'
    );
  }

  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    throw new ApiError(
      `Resposta inesperada do servidor (HTTP ${res.status}).`,
      res.status,
      'INVALID_RESPONSE'
    );
  }

  if (!res.ok) {
    const message =
      (typeof data.error === 'string' && data.error) ||
      (typeof data.motivo === 'string' && data.motivo) ||
      `Erro na operação (HTTP ${res.status}).`;
    const code = typeof data.code === 'string' ? data.code : undefined;
    throw new ApiError(message, res.status, code, data);
  }

  return data as T;
}

export interface AuthSessionResponse {
  token: string;
  usuario: UsuarioAutenticado;
}

export interface FazerPedidoResponse {
  ok: boolean;
  httpStatus?: number;
  codigoErro?:
    | 'SERVICO_INDISPONIVEL'
    | 'SALDO_INSUFICIENTE'
    | 'SEM_VAGAS'
    | 'ESTORNADO'
    | 'PRECO_NAO_CADASTRADO';
  motivo?: string;
  comanda: Comanda;
  preparo?: ItemPreparo;
  execucao: ExecucaoSaga;
}

export const api = {
  // Autenticação
  listarContasLogin: () => requestJson<{ contas: ContaAcessoInfo[] }>('/api/auth/contas'),

  login: (email: string, senha: string) =>
    requestJson<AuthSessionResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, senha }),
    }),

  claimInitialPassword: (email: string, senha: string) =>
    requestJson<AuthSessionResponse>('/api/auth/claim-password', {
      method: 'POST',
      body: JSON.stringify({ email, senha }),
    }),

  registerAluno: (body: {
    nome: string;
    email: string;
    vinculo: string;
    senha: string;
  }) =>
    requestJson<AuthSessionResponse>('/api/auth/register-aluno', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  obterMe: () => requestJson<{ usuario: UsuarioAutenticado }>('/api/auth/me'),

  logout: () =>
    requestJson<{ ok: boolean }>('/api/auth/logout', {
      method: 'POST',
    }),

  // Cardápio
  listarCardapio: (filtro?: { data?: string; refeicao?: RefeicaoCardapio }) => {
    const params = new URLSearchParams();
    if (filtro?.data) params.set('data', filtro.data);
    if (filtro?.refeicao) params.set('refeicao', filtro.refeicao);
    const query = params.toString();
    return requestJson<{ items: Refeicao[] }>(
      `/api/pedido/cardapio${query ? `?${query}` : ''}`
    );
  },

  /** BR-02 / ADR-012: endpoints administrativos (RBAC de gestão no servidor). */
  listarPratos: () => requestJson<{ pratos: Prato[] }>('/api/pedido/cardapio/pratos'),

  cadastrarPrato: (body: {
    nome: string;
    descricao: string;
    categoria: CategoriaRefeicao;
    calorias?: number;
    imagemUrl?: string;
  }) =>
    requestJson<{ prato: Prato }>('/api/pedido/cardapio/pratos', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  montarCardapio: (body: {
    data: string;
    refeicao: RefeicaoCardapio;
    itens: string[];
    precos: PrecosPorCategoria;
  }) =>
    requestJson<{ cardapio: Cardapio }>('/api/pedido/cardapio/montar', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  cadastrarRefeicao: (body: {
    nome: string;
    descricao: string;
    categoria: CategoriaRefeicao;
    preco: number;
    calorias?: number;
  }) =>
    requestJson<{ item: Refeicao }>('/api/pedido/cardapio', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  alternarDisponibilidade: (id: string) =>
    requestJson<{ item: Refeicao }>(`/api/pedido/cardapio/${encodeURIComponent(id)}/disponibilidade`, {
      method: 'PATCH',
    }),

  editarRefeicao: (
    id: string,
    body: {
      nome: string;
      descricao: string;
      categoria: CategoriaRefeicao;
      preco: number;
      calorias?: number;
      disponivel?: boolean;
    }
  ) =>
    requestJson<{ item: Refeicao }>(`/api/pedido/cardapio/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  removerRefeicao: (id: string) =>
    requestJson<{ ok: boolean; id: string }>(`/api/pedido/cardapio/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Gestão
  listarComandas: () => requestJson<{ comandas: Comanda[] }>('/api/pedido/comandas'),
  listarExecucoesSaga: () => requestJson<{ execucoes: ExecucaoSaga[] }>('/api/saga/execucoes'),
  obterStatusServicoPagamento: () =>
    requestJson<{ pagamentoIndisponivel: boolean }>('/api/pagamento/servico-status'),
  setSimulacaoFalha: (indisponivel: boolean) =>
    requestJson<{ pagamentoIndisponivel: boolean }>('/api/pagamento/simulacao-falha', {
      method: 'POST',
      body: JSON.stringify({ indisponivel }),
    }),

  // Aluno
  obterCarteira: () => requestJson<CarteiraSnapshot>('/api/pagamento/carteira'),

  recarregarCarteira: (valor: number) =>
    requestJson<CarteiraSnapshot>('/api/pagamento/carteira/recarga', {
      method: 'POST',
      body: JSON.stringify({ valor }),
    }),

  listarMeusPedidos: () => requestJson<{ fila: ItemPreparo[] }>('/api/preparo/meus-pedidos'),

  async fazerPedido(body: {
    itens: Array<{ refeicaoId: string; quantidade: number }>;
    observacao?: string;
    data?: string;
    refeicao?: RefeicaoCardapio;
  }): Promise<FazerPedidoResponse> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (inMemoryToken) {
      headers.Authorization = `Bearer ${inMemoryToken}`;
    }

    let res: Response;
    try {
      res = await fetch('/api/saga/fazer-pedido', {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });
    } catch {
      throw new ApiError(
        'Falha de conexão ao enviar pedido. Nenhuma cobrança ou pedido foi registrado.',
        0,
        'NETWORK_ERROR'
      );
    }

    let data: Record<string, unknown> = {};
    try {
      data = (await res.json()) as Record<string, unknown>;
    } catch {
      throw new ApiError(
        `Resposta inesperada do servidor (HTTP ${res.status}).`,
        res.status,
        'INVALID_RESPONSE'
      );
    }

    // SAGA compensada retorna 422 ou 503 com o objeto completo de execução
    if ((res.status === 422 || res.status === 503) && data.execucao) {
      return {
        ...(data as unknown as FazerPedidoResponse),
        httpStatus: res.status,
      };
    }

    if (!res.ok) {
      const message =
        (typeof data.error === 'string' && data.error) ||
        (typeof data.motivo === 'string' && data.motivo) ||
        `Erro ao processar pedido (HTTP ${res.status}).`;
      const code = typeof data.code === 'string' ? data.code : undefined;
      throw new ApiError(message, res.status, code, data);
    }

    return {
      ...(data as unknown as FazerPedidoResponse),
      httpStatus: res.status,
    };
  },

  // Cozinha
  listarFilaPreparo: () => requestJson<{ fila: ItemPreparo[] }>('/api/preparo/fila'),

  obterPedidoCozinha: (id: string) =>
    requestJson<{ item: ItemPreparo }>(`/api/preparo/fila/${encodeURIComponent(id)}`),

  atualizarStatusPreparo: (id: string, status: StatusPreparo) =>
    requestJson<{ item: ItemPreparo }>(`/api/preparo/fila/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),
};
