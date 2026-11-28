import { CheckCircle2, ChefHat, Clock, PackageCheck } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatApiError } from '../api/client';
import { ItemPreparo, StatusPreparo } from '../types/ru';
import { formatTime, STATUS_PREPARO_META } from '../utils/format';
import { FeedbackBanner } from './FeedbackBanner';

interface PreparoViewProps {
  modo: 'aluno' | 'cozinha';
  usuarioId?: string;
  fila: ItemPreparo[];
  onAvancarStatus?: (preparoId: string, novoStatus: StatusPreparo) => Promise<void>;
  onVerDetalhes?: (preparoId: string) => void;
  onIrParaCardapio?: () => void;
}

type FiltroPreparo = 'todos' | StatusPreparo;

export function PreparoView({
  modo,
  usuarioId,
  fila,
  onAvancarStatus,
  onVerDetalhes,
  onIrParaCardapio,
}: PreparoViewProps) {
  const [filtro, setFiltro] = useState<FiltroPreparo>('todos');
  const [atualizandoId, setAtualizandoId] = useState<string | null>(null);
  const [erroAcao, setErroAcao] = useState<{ status?: number; message: string } | null>(null);

  const filaEscopo = useMemo(() => {
    if (modo === 'aluno' && usuarioId) {
      return fila.filter((item) => item.usuarioId === usuarioId);
    }
    return fila;
  }, [fila, modo, usuarioId]);

  const contagens = useMemo(() => {
    const map: Record<StatusPreparo, number> = {
      recebido: 0,
      em_preparo: 0,
      pronto: 0,
      retirado: 0,
    };
    for (const item of filaEscopo) {
      map[item.status] += 1;
    }
    return map;
  }, [filaEscopo]);

  const filaFiltrada = useMemo(() => {
    if (filtro === 'todos') return filaEscopo;
    return filaEscopo.filter((item) => item.status === filtro);
  }, [filaEscopo, filtro]);

  async function handleAvancar(id: string, next: StatusPreparo) {
    if (!onAvancarStatus) return;
    setAtualizandoId(id);
    setErroAcao(null);
    try {
      await onAvancarStatus(id, next);
    } catch (err) {
      setErroAcao(
        formatApiError(
          err,
          'Não foi possível atualizar o status do pedido. O estado na cozinha foi preservado.'
        )
      );
    } finally {
      setAtualizandoId(null);
    }
  }

  const tabs: Array<{ id: FiltroPreparo; label: string }> = [
    { id: 'todos', label: `Todos (${filaEscopo.length})` },
    { id: 'recebido', label: `Recebido (${contagens.recebido})` },
    { id: 'em_preparo', label: `Em preparo (${contagens.em_preparo})` },
    { id: 'pronto', label: `Pronto (${contagens.pronto})` },
    { id: 'retirado', label: `Retirado (${contagens.retirado})` },
  ];

  const isCozinha = modo === 'cozinha';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          {isCozinha ? 'Fila de preparo da cozinha' : 'Meus pedidos na cozinha'}
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          {isCozinha
            ? 'Pedidos já pagos aguardando produção. Atualize o estágio conforme o preparo avança até a entrega no balcão.'
            : 'Acompanhe em tempo real quando seu pedido pago entrar em preparo e estiver pronto para retirada no balcão.'}
        </p>
      </div>

      {isCozinha && (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium text-slate-500">Recebidos</p>
            <p className="mt-1 font-mono text-2xl font-semibold text-amber-700 tabular-nums">
              {contagens.recebido}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium text-slate-500">Em preparo</p>
            <p className="mt-1 font-mono text-2xl font-semibold text-sky-700 tabular-nums">
              {contagens.em_preparo}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium text-slate-500">Prontos p/ retirada</p>
            <p className="mt-1 font-mono text-2xl font-semibold text-emerald-700 tabular-nums">
              {contagens.pronto}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium text-slate-500">Retirados hoje</p>
            <p className="mt-1 font-mono text-2xl font-semibold text-slate-700 tabular-nums">
              {contagens.retirado}
            </p>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 w-fit">
        {tabs.map((tab) => {
          const ativo = filtro === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFiltro(tab.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                ativo
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {erroAcao && (
        <FeedbackBanner
          tipo="erro"
          statusHttp={erroAcao.status}
          titulo="Falha ao atualizar fila de preparo"
          mensagem={erroAcao.message}
          onFechar={() => setErroAcao(null)}
        />
      )}

      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        {filaFiltrada.length === 0 ? (
          <div className="p-10 text-center">
            <ChefHat className="mx-auto h-8 w-8 text-slate-300" />
            <p className="mt-3 text-sm font-medium text-slate-900">
              {isCozinha
                ? 'Nenhum pedido nesta etapa da fila'
                : 'Você ainda não possui pedidos nesta etapa'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {isCozinha
                ? 'Novos pedidos pagos aparecerão automaticamente com status recebido.'
                : 'Faça um pedido no cardápio do dia para acompanhar o preparo aqui.'}
            </p>
            {!isCozinha && onIrParaCardapio && (
              <button
                type="button"
                onClick={onIrParaCardapio}
                className="mt-4 rounded-lg bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 transition-colors cursor-pointer"
              >
                Ver cardápio do dia
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-100 bg-slate-50/70 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-5 py-3">Pedido</th>
                  {isCozinha && <th className="px-5 py-3">Usuário</th>}
                  <th className="px-5 py-3">Itens da comanda</th>
                  <th className="px-5 py-3">Status</th>
                  {isCozinha && <th className="px-5 py-3 text-right">Ação da cozinha</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filaFiltrada.map((item) => {
                  const meta = STATUS_PREPARO_META[item.status];
                  return (
                    <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-5 py-3.5 align-top whitespace-nowrap">
                        {isCozinha && onVerDetalhes ? (
                          <button
                            type="button"
                            onClick={() => onVerDetalhes(item.id)}
                            className="font-mono text-sm font-semibold text-teal-700 hover:text-teal-900 hover:underline underline-offset-4 tabular-nums cursor-pointer"
                          >
                            {item.codigoPedido}
                          </button>
                        ) : (
                          <div className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                            {item.codigoPedido}
                          </div>
                        )}
                        <div className="mt-0.5 font-mono text-xs text-slate-400 tabular-nums">
                          {formatTime(item.criadoEm)}
                        </div>
                        {item.codigoRetirada && (
                          <div className="mt-1 font-mono text-xs font-semibold text-teal-700">
                            Retirada: {item.codigoRetirada}
                          </div>
                        )}
                      </td>
                      {isCozinha && (
                        <td className="px-5 py-3.5 align-top whitespace-nowrap">
                          <span className="font-medium text-slate-900">{item.usuarioNome}</span>
                        </td>
                      )}
                      <td className="px-5 py-3.5 align-top">
                        <p className="text-slate-800">{item.itensResumo}</p>
                        {item.observacao && (
                          <p className="mt-1 text-xs text-slate-500">
                            Obs.: {item.observacao}
                          </p>
                        )}
                      </td>
                      <td className="px-5 py-3.5 align-top whitespace-nowrap">
                        <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${meta.colorClass}`}>
                          {item.status === 'recebido' && <Clock className="h-3.5 w-3.5" />}
                          {item.status === 'em_preparo' && <ChefHat className="h-3.5 w-3.5" />}
                          {item.status === 'pronto' && <CheckCircle2 className="h-3.5 w-3.5" />}
                          {item.status === 'retirado' && <PackageCheck className="h-3.5 w-3.5" />}
                          {meta.label}
                        </span>
                      </td>
                      {isCozinha && (
                        <td className="px-5 py-3.5 align-top text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-2">
                            {onVerDetalhes && (
                              <button
                                type="button"
                                onClick={() => onVerDetalhes(item.id)}
                                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                              >
                                Ver detalhes
                              </button>
                            )}
                            {meta.next && meta.nextLabel ? (
                              <button
                                type="button"
                                disabled={atualizandoId === item.id}
                                onClick={() => handleAvancar(item.id, meta.next!)}
                                className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60 ${
                                  item.status === 'pronto'
                                    ? 'bg-teal-700 text-white hover:bg-teal-800'
                                    : 'border border-slate-200 bg-white text-slate-800 hover:border-teal-600 hover:text-teal-700'
                                }`}
                              >
                                {atualizandoId === item.id ? 'Atualizando...' : meta.nextLabel}
                              </button>
                            ) : (
                              <span className="text-xs text-slate-400 px-1">Finalizado</span>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
