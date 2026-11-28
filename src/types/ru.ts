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

export type StatusComanda =
  | 'PENDENTE'
  | 'CONFIRMADO'
  | 'CANCELADO_COMPENSADO'
  | 'CANCELADO_USUARIO'
  | 'FALHOU';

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
  /** RF-10: código único de retirada, gerado no momento da confirmação. */
  codigoRetirada?: string;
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

/** Eventos contábeis imutáveis do ledger (RF-16 / base do Event Sourcing do D6). */
export type TipoEventoLedger = 'CREDITO_RECARREGADO' | 'DEBITO_EFETUADO' | 'ESTORNO_EFETUADO';

export interface EventoLedger {
  id: string;
  usuarioId: string;
  tipo: TipoEventoLedger;
  valor: number;
  saldoApos: number;
  descricao: string;
  correlationId?: string;
  pedidoId?: string;
  criadoEm: string;
}

export type CodigoErroCobranca = 'SERVICO_INDISPONIVEL' | 'SALDO_INSUFICIENTE' | 'ESTORNADO';

export type ResultadoCobranca =
  | { ok: true; saldoApos: number; idempotente?: boolean }
  | {
      ok: false;
      codigoErro: CodigoErroCobranca;
      motivo: string;
      idempotente?: boolean;
    };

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
  codigoRetirada?: string;
  correlationId: string;
  criadoEm: string;
  atualizadoEm: string;
}

/** RF-17: capacidade de porções por turno de retirada. */
export interface Turno {
  id: string;
  data: string;
  refeicao: string;
  inicio: string;
  fim: string;
  capacidade: number;
  vagasDisponiveis: number;
  criadoEm: string;
}

export type EstadoReserva = 'RESERVADA' | 'CONFIRMADA' | 'LIBERADA';

/** RF-18: reserva de porção, com expiração enquanto o pagamento não é confirmado. */
export interface Reserva {
  id: string;
  pedidoId: string;
  turnoId: string;
  estado: EstadoReserva;
  expiraEm: string;
  correlationId: string;
  criadoEm: string;
}

export type ResultadoReserva =
  | { ok: true; reserva: Reserva }
  | {
      ok: false;
      codigoErro: 'SEM_VAGAS' | 'TURNO_NAO_ENCONTRADO';
      motivo: string;
    };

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
