import { CategoriaRefeicao, StatusComanda, StatusPreparo } from '../types/ru';

export function formatBRL(value: number): string {
  return value.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

export function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '--:--';
  return date.toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const CATEGORIA_LABEL: Record<CategoriaRefeicao, string> = {
  principal: 'Principal',
  vegetariano: 'Vegetariano',
  acompanhamento: 'Acompanhamento',
  sobremesa: 'Sobremesa',
  bebida: 'Bebida',
};

export const STATUS_PREPARO_META: Record<
  StatusPreparo,
  { label: string; next?: StatusPreparo; nextLabel?: string; colorClass: string }
> = {
  recebido: {
    label: 'Recebido na cozinha',
    next: 'em_preparo',
    nextLabel: 'Iniciar preparo',
    colorClass: 'text-amber-700',
  },
  em_preparo: {
    label: 'Em preparo',
    next: 'pronto',
    nextLabel: 'Marcar como pronto',
    colorClass: 'text-sky-700',
  },
  pronto: {
    label: 'Pronto para retirada',
    next: 'retirado',
    nextLabel: 'Confirmar retirada',
    colorClass: 'text-emerald-700',
  },
  retirado: {
    label: 'Retirado',
    colorClass: 'text-slate-500',
  },
};

export const STATUS_COMANDA_META: Record<
  StatusComanda,
  { label: string; colorClass: string }
> = {
  PENDENTE: { label: 'Pendente', colorClass: 'text-amber-700' },
  CONFIRMADO: { label: 'Confirmado', colorClass: 'text-emerald-700' },
  CANCELADO_COMPENSADO: { label: 'Cancelado (Compensação SAGA)', colorClass: 'text-red-700' },
  CANCELADO_USUARIO: { label: 'Cancelado pelo comensal', colorClass: 'text-red-700' },
  FALHOU: { label: 'Falhou (sem vagas)', colorClass: 'text-red-700' },
};
