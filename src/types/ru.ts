export type CategoriaRefeicao = 'principal' | 'vegetariano' | 'sobremesa' | 'bebida' | 'acompanhamento';

/** BR-02 / ADR-012: categoria do comensal, derivada do `vinculo` (não da role). */
export type CategoriaComensal = 'ALUNO' | 'SERVIDOR' | 'VISITANTE';

/** BR-02: um cardápio é sempre de uma data e de uma das duas refeições. */
export type RefeicaoCardapio = 'almoço' | 'jantar';

export type PrecosPorCategoria = Partial<Record<CategoriaComensal, number>>;

/**
 * Regra determinística e case-insensitive aprovada no ADR-012.
 * "Discente" → ALUNO; "Docente"/"Técnico" → SERVIDOR; demais → VISITANTE.
 */
export function derivarCategoriaComensal(vinculo: string | undefined): CategoriaComensal {
  const texto = (vinculo || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
  if (texto.startsWith('discente')) return 'ALUNO';
  if (texto.startsWith('docente') || texto.startsWith('tecnico')) return 'SERVIDOR';
  return 'VISITANTE';
}

/** Preço published no cardápio para a categoria; `undefined` significa "sem preço cadastrado". */
export function precoParaCategoria(
  item: Pick<Refeicao, 'preco' | 'precos'>,
  vinculo: string | undefined
): number | undefined {
  const valor = item.precos?.[derivarCategoriaComensal(vinculo)];
  return typeof valor === 'number' ? valor : undefined;
}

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

/** BR-02: prato é o cadastro base; o preço pertence ao cardápio, não ao prato. */
export interface Prato {
  id: string;
  nome: string;
  descricao: string;
  categoria: CategoriaRefeicao;
  disponivel: boolean;
  calorias?: number;
  imagemUrl?: string;
}

/** BR-02: cardápio de uma data/refeição (almoço ou jantar). */
export interface Cardapio {
  id: string;
  data: string;
  refeicao: RefeicaoCardapio;
  criadoEm: string;
}

export interface Refeicao {
  id: string;
  nome: string;
  descricao: string;
  categoria: CategoriaRefeicao;
  /** Preço legado de referência (mantém compatibilidade com a UI e os contratos antigos). */
  preco: number;
  disponivel: boolean;
  calorias?: number;
  imagemUrl?: string;
  /** BR-02: preços explícitos por categoria do comensal neste cardápio. */
  precos?: PrecosPorCategoria;
  data?: string;
  refeicao?: RefeicaoCardapio;
  cardapioId?: string;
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
  /** ADR-015: evento do ledger compactado no snapshot (null = nenhuma compactação). */
  snapshotEventoId?: string | null;
  /** ADR-015: quantidade de eventos lidos após o snapshot para derivar o saldo. */
  eventosAposSnapshot?: number;
}

/** Estado materializado do snapshot da carteira (ADR-015). */
export interface EstadoSnapshotCarteira {
  usuarioId: string;
  /** Perfil com o saldo já derivado de snapshot + eventos posteriores. */
  perfil: PerfilUsuario;
  saldoSnapshot: number;
  snapshotEventoId: string | null;
  eventosAposSnapshot: number;
  totalEventos: number;
  saldoDerivado: number;
}

/** Resultado do replay explícito do saldo a partir do ledger (ADR-015). */
export interface ResultadoReplayCarteira {
  usuarioId: string;
  saldo: number;
  eventosReplayados: number;
  snapshotEventoId: string | null;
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

/** ADR-017/spec reduzida RF-4: modos do gateway simulado de pagamento. */
export type ModoFalhaGateway = 'normal' | 'recusar' | 'timeout';

export const MODOS_FALHA_GATEWAY: ModoFalhaGateway[] = ['normal', 'recusar', 'timeout'];

export function isModoFalhaGateway(valor: unknown): valor is ModoFalhaGateway {
  return MODOS_FALHA_GATEWAY.includes(valor as ModoFalhaGateway);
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
  statusFinal: 'CONCLUIDA' | 'COMPENSADA' | 'AGUARDANDO';
  motivoFalha?: string;
  etapas: EtapaSaga[];
  criadoEm: string;
}

/** ADR-013: máquina de estados persistida da SAGA de fazer pedido (distinta da auditoria). */
export type EstadoSagaPedido =
  | 'INICIADA'
  | 'RESERVANDO'
  | 'COBRANDO'
  | 'CONFIRMANDO'
  | 'CONCLUIDA'
  | 'COMPENSANDO'
  | 'COMPENSADA'
  | 'FALHOU'
  | 'AGUARDANDO';

/** Dados necessários para reexecutar um passo com as mesmas chaves idempotentes. */
export interface DadosSagaPedido {
  correlationId: string;
  usuarioId: string;
  usuarioNome: string;
  comanda: Comanda;
  itens: ItemComanda[];
  total: number;
  observacao?: string;
  turnoId?: string;
  reserva?: Reserva;
  /** Compensação de um passo já cobrado precisa estornar; evita reestorno duplicado. */
  cobrancaAprovada?: boolean;
}

export interface PayloadSagaPedido {
  dados: DadosSagaPedido;
  etapas: EtapaSaga[];
}

export interface RegistroSagaPedido {
  pedidoId: string;
  correlationId: string;
  estado: EstadoSagaPedido;
  passoAtual?: string;
  tentativas: number;
  payload: PayloadSagaPedido;
  motivo?: string;
  criadoEm: string;
  atualizadoEm: string;
}
