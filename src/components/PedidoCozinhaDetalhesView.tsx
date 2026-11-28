import {
  ArrowLeft,
  CheckCircle2,
  ChefHat,
  Clock,
  MessageSquareText,
  PackageCheck,
} from 'lucide-react';
import { useState } from 'react';
import { formatApiError } from '../api/client';
import { ItemPreparo, StatusPreparo } from '../types/ru';
import { formatBRL, formatTime, STATUS_PREPARO_META } from '../utils/format';
import { FeedbackBanner } from './FeedbackBanner';

interface PedidoCozinhaDetalhesViewProps {
  pedido: ItemPreparo;
  onVoltar: () => void;
  onAvancarStatus: (preparoId: string, novoStatus: StatusPreparo) => Promise<void>;
}

const ETAPAS_ORDEM: Array<{ status: StatusPreparo; titulo: string; descricao: string }> = [
  {
    status: 'recebido',
    titulo: 'Recebido',
    descricao: 'Pedido pago e registrado na fila',
  },
  {
    status: 'em_preparo',
    titulo: 'Em preparo',
    descricao: 'Montagem ou aquecimento na cozinha',
  },
  {
    status: 'pronto',
    titulo: 'Pronto',
    descricao: 'Liberado para retirada no balcão',
  },
  {
    status: 'retirado',
    titulo: 'Retirado',
    descricao: 'Entregue ao solicitante',
  },
];

export function PedidoCozinhaDetalhesView({
  pedido,
  onVoltar,
  onAvancarStatus,
}: PedidoCozinhaDetalhesViewProps) {
  const [atualizando, setAtualizando] = useState(false);
  const [erro, setErro] = useState<{ status?: number; message: string } | null>(null);

  const meta = STATUS_PREPARO_META[pedido.status];
  const indiceAtual = ETAPAS_ORDEM.findIndex((e) => e.status === pedido.status);
  const totalUnidades = pedido.itens.reduce((acc, item) => acc + item.quantidade, 0);
  const totalValor = pedido.itens.reduce((acc, item) => acc + item.subtotal, 0);

  async function handleAvancar(next: StatusPreparo) {
    if (atualizando) return;
    setAtualizando(true);
    setErro(null);
    try {
      await onAvancarStatus(pedido.id, next);
    } catch (err) {
      setErro(
        formatApiError(
          err,
          'Não foi possível atualizar o status do pedido. O estado atual foi mantido.'
        )
      );
    } finally {
      setAtualizando(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-2">
          <button
            type="button"
            onClick={onVoltar}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Voltar para a fila de preparo
          </button>

          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-mono text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
              Pedido {pedido.codigoPedido}
            </h1>
            <span className={`inline-flex items-center gap-1.5 text-sm font-medium ${meta.colorClass}`}>
              {pedido.status === 'recebido' && <Clock className="h-4 w-4" />}
              {pedido.status === 'em_preparo' && <ChefHat className="h-4 w-4" />}
              {pedido.status === 'pronto' && <CheckCircle2 className="h-4 w-4" />}
              {pedido.status === 'retirado' && <PackageCheck className="h-4 w-4" />}
              {meta.label}
            </span>
          </div>
        </div>

        {meta.next && meta.nextLabel && (
          <button
            type="button"
            disabled={atualizando}
            onClick={() => handleAvancar(meta.next!)}
            className="rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {atualizando ? 'Atualizando...' : meta.nextLabel}
          </button>
        )}
      </div>

      {erro && (
        <FeedbackBanner
          tipo="erro"
          statusHttp={erro.status}
          titulo="Não foi possível avançar o pedido"
          mensagem={erro.message}
          onFechar={() => setErro(null)}
        />
      )}

      {/* Linha do tempo das etapas na cozinha */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-sm font-semibold text-slate-900 mb-4">
          Etapa de produção na cozinha
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {ETAPAS_ORDEM.map((etapa, idx) => {
            const concluida = idx < indiceAtual;
            const atual = idx === indiceAtual;
            return (
              <div
                key={etapa.status}
                className={`rounded-lg border p-3.5 transition-colors ${
                  atual
                    ? 'border-teal-600 bg-teal-50/50'
                    : concluida
                    ? 'border-emerald-200 bg-emerald-50/40'
                    : 'border-slate-200 bg-slate-50/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-medium text-slate-400 tabular-nums">
                    0{idx + 1}.
                  </span>
                  <span
                    className={`text-xs font-medium ${
                      atual
                        ? 'text-teal-800'
                        : concluida
                        ? 'text-emerald-700'
                        : 'text-slate-400'
                    }`}
                  >
                    {atual ? 'Etapa atual' : concluida ? 'Concluída' : 'Pendente'}
                  </span>
                </div>
                <p className="mt-1.5 text-sm font-semibold text-slate-900">
                  {etapa.titulo}
                </p>
                <p className="mt-0.5 text-xs text-slate-600">{etapa.descricao}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Dados do solicitante e observação */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900">Dados do pedido</h2>
          <dl className="space-y-2 text-sm">
            <div className="flex items-center justify-between gap-4">
              <dt className="text-slate-500">Solicitante</dt>
              <dd className="font-medium text-slate-900 text-right">{pedido.usuarioNome}</dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-slate-500">Recebido às</dt>
              <dd className="font-mono text-slate-900 tabular-nums">{formatTime(pedido.criadoEm)}</dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-slate-500">Última atualização</dt>
              <dd className="font-mono text-slate-900 tabular-nums">{formatTime(pedido.atualizadoEm)}</dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-slate-500">Rastreio SAGA</dt>
              <dd className="font-mono text-xs text-slate-700">{pedido.correlationId}</dd>
            </div>
          </dl>
        </section>

        <section className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2">
              <MessageSquareText className="h-4 w-4 text-slate-400" />
              <h2 className="text-sm font-semibold text-slate-900">
                Observações para o preparo
              </h2>
            </div>
            {pedido.observacao ? (
              <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50/70 p-3.5 text-sm font-medium text-amber-950">
                {pedido.observacao}
              </p>
            ) : (
              <p className="mt-3 text-sm text-slate-500">
                Nenhuma observação especial informada para este pedido. Siga a montagem padrão do cardápio do dia.
              </p>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-6 border-t border-slate-100 pt-3 text-xs text-slate-600">
            <span>
              Total de porções:{' '}
              <strong className="font-mono text-slate-900 tabular-nums">{totalUnidades} un.</strong>
            </span>
            <span>
              Comanda paga:{' '}
              <strong className="font-mono text-slate-900 tabular-nums">{formatBRL(totalValor)}</strong>
            </span>
          </div>
        </section>
      </div>

      {/* Itens detalhados */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-100 px-5 py-4">
          <h2 className="text-base font-semibold text-slate-900">
            Itens para conferência e montagem
          </h2>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-100 bg-slate-50/70 text-xs font-medium text-slate-500">
              <tr>
                <th className="px-5 py-3">Item / Refeição</th>
                <th className="px-5 py-3 text-right">Quantidade</th>
                <th className="px-5 py-3 text-right">Valor unitário</th>
                <th className="px-5 py-3 text-right">Subtotal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pedido.itens.map((item) => (
                <tr key={item.refeicaoId} className="hover:bg-slate-50/70 transition-colors">
                  <td className="px-5 py-3.5 font-medium text-slate-900">{item.nome}</td>
                  <td className="px-5 py-3.5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                    {item.quantidade}x
                  </td>
                  <td className="px-5 py-3.5 text-right font-mono text-slate-600 tabular-nums">
                    {formatBRL(item.precoUnitario)}
                  </td>
                  <td className="px-5 py-3.5 text-right font-mono font-medium text-slate-900 tabular-nums">
                    {formatBRL(item.subtotal)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
