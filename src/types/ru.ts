export type CategoriaRefeicao = 'principal' | 'vegetariano' | 'sobremesa' | 'bebida' | 'acompanhamento';

export type RoleUsuario = 'aluno' | 'cozinha' | 'gestao';

export interface UsuarioAutenticado {
  id: string;
  nome: string;
  email: string;
  role: RoleUsuario;
  vinculo: string;
  unidade: string;
}

export interface ContaAcessoInfo {
  id: string;
  nome: string;
  email: string;
  role: RoleUsuario;
  vinculo: string;
  precisaDefinirSenha: boolean;
  gerenciadaPorAmbiente: boolean;
}

export interface Refeicao {
  id: string;
  nome: string;
  descricao: string;
  categoria: CategoriaRefeicao;
  preco: number;
  disponivel: boolean;
  calorias?: number;
  imagemUrl?: string;
}

export interface ItemComanda {
  refeicaoId: string;
  nome: string;
  quantidade: number;
  precoUnitario: number;
  subtotal: number;
}

export type StatusComanda = 'PENDENTE' | 'CONFIRMADO' | 'CANCELADO_COMPENSADO';

export interface Comanda {
  id: string;
  codigo: string;
  usuarioId: string;
  usuarioNome: string;
  itens: ItemComanda[];
  total: number;
  observacao?: string;
  status: StatusComanda;
  motivoCancelamento?: string;
  correlationId: string;
  criadoEm: string;
  atualizadoEm: string;
}

export interface PerfilUsuario {
  id: string;
  nome: string;
  vinculo: string;
  unidade: string;
  saldo: number;
}

export type TipoTransacaoCarteira = 'RECARGA' | 'DEBITO_PEDIDO' | 'ESTORNO_COMPENSACAO';

export interface TransacaoCarteira {
  id: string;
  usuarioId: string;
  tipo: TipoTransacaoCarteira;
  valor: number;
  saldoApos: number;
  descricao: string;
  correlationId?: string;
  criadoEm: string;
}

export interface CarteiraSnapshot {
  perfil: PerfilUsuario;
  transacoes: TransacaoCarteira[];
  pagamentoIndisponivel: boolean;
}

export type StatusPreparo = 'recebido' | 'em_preparo' | 'pronto' | 'retirado';

export interface ItemPreparo {
  id: string;
  codigoPedido: string;
  comandaId: string;
  usuarioId: string;
  usuarioNome: string;
  itensResumo: string;
  itens: ItemComanda[];
  observacao?: string;
  status: StatusPreparo;
  correlationId: string;
  criadoEm: string;
  atualizadoEm: string;
}

export type StatusEtapaSaga = 'SUCESSO' | 'FALHA' | 'COMPENSADO';

export interface EtapaSaga {
  ordem: number;
  contexto: 'Pedido' | 'Pagamento' | 'Preparo';
  acao: string;
  status: StatusEtapaSaga;
  detalhe: string;
  timestamp: string;
}

export interface ExecucaoSaga {
  correlationId: string;
  usuarioId: string;
  usuarioNome: string;
  comandaId: string;
  codigoPedido: string;
  valorTotal: number;
  statusFinal: 'CONCLUIDA' | 'COMPENSADA';
  motivoFalha?: string;
  etapas: EtapaSaga[];
  criadoEm: string;
}
