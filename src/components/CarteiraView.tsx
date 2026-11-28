import { ArrowDownLeft, ArrowUpRight, RotateCcw, ShieldAlert, Wallet } from 'lucide-react';
import { useState } from 'react';
import { formatApiError } from '../api/client';
import { CarteiraSnapshot } from '../types/ru';
import { formatBRL, formatTime } from '../utils/format';
import { FeedbackBanner } from './FeedbackBanner';

interface CarteiraViewProps {
  carteira: CarteiraSnapshot;
  onRecarregar: (valor: number) => Promise<void>;
}

const VALORES_RAPIDOS = [10, 25, 50];

export function CarteiraView({
  carteira,
  onRecarregar,
}: CarteiraViewProps) {
  const [valorCustom, setValorCustom] = useState('20');
  const [processando, setProcessando] = useState(false);
  const [mensagem, setMensagem] = useState<{
    tipo: 'sucesso' | 'erro';
    statusHttp?: number;
    titulo: string;
    texto: string;
  } | null>(null);

  async function handleRecarregar(valor: number) {
    if (processando) return;
    setProcessando(true);
    setMensagem(null);
    try {
      await onRecarregar(valor);
      setMensagem({
        tipo: 'sucesso',
        statusHttp: 200,
        titulo: 'Recarga concluída',
        texto: `Valor de ${formatBRL(valor)} creditado na carteira de ${carteira.perfil.nome}.`,
      });
    } catch (err) {
      const parsed = formatApiError(
        err,
        'Não foi possível concluir a recarga. O saldo não foi alterado.'
      );
      setMensagem({
        tipo: 'erro',
        statusHttp: parsed.status,
        titulo: 'Falha na recarga',
        texto: parsed.message,
      });
    } finally {
      setProcessando(false);
    }
  }

  async function handleSubmitCustom(e: React.FormEvent) {
    e.preventDefault();
    const num = Number(valorCustom.replace(',', '.'));
    if (!Number.isFinite(num) || num <= 0) {
      setMensagem({
        tipo: 'erro',
        statusHttp: 400,
        titulo: 'Valor inválido',
        texto: 'Informe um valor positivo para recarga. Nenhuma alteração foi feita no saldo.',
      });
      return;
    }
    await handleRecarregar(num);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Carteira digital
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Consulte seu saldo universitário, faça recargas rápidas e acompanhe o extrato de pagamentos no RU.
        </p>
      </div>

      {carteira.pagamentoIndisponivel && (
        <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50/70 p-4 text-sm text-red-900">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
          <div>
            <p className="font-semibold">Status 503 · Serviço de pagamento temporariamente indisponível</p>
            <p className="mt-0.5 text-xs text-red-800">
              Recargas e novas cobranças não serão processadas nem alterarão seu saldo até que a equipe de Gestão normalize o serviço.
            </p>
          </div>
        </div>
      )}

      {/* Resumo da carteira */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Saldo disponível</span>
            <Wallet className="h-4 w-4 text-slate-400" />
          </div>
          <p className="mt-2 font-mono text-3xl font-semibold text-slate-900 tabular-nums">
            {formatBRL(carteira.perfil.saldo)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {carteira.perfil.nome} · {carteira.perfil.vinculo}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Movimentações registradas</p>
          <p className="mt-2 font-mono text-3xl font-semibold text-slate-900 tabular-nums">
            {carteira.transacoes.length}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Recargas, débitos e estornos exclusivos desta carteira
          </p>
        </div>
      </div>

      {/* Formulário de recarga */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Recarregar carteira</h2>
            <p className="mt-1 text-sm text-slate-600">
              Escolha um atalho de valor ou informe uma quantia específica para adicionar saldo imediato.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {VALORES_RAPIDOS.map((v) => (
              <button
                key={v}
                type="button"
                disabled={processando}
                onClick={() => handleRecarregar(v)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 font-mono text-xs font-medium text-slate-800 hover:border-teal-600 hover:text-teal-700 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums"
              >
                + {formatBRL(v)}
              </button>
            ))}

            <form onSubmit={handleSubmitCustom} className="flex items-center gap-2">
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-xs text-slate-400">
                  R$
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label="Valor personalizado para recarga"
                  value={valorCustom}
                  onChange={(e) => setValorCustom(e.target.value)}
                  className="w-28 rounded-lg border border-slate-200 py-2 pl-8 pr-3 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none tabular-nums"
                />
              </div>
              <button
                type="submit"
                disabled={processando}
                className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {processando ? 'Processando...' : 'Adicionar saldo'}
              </button>
            </form>
          </div>
        </div>

        {mensagem && (
          <FeedbackBanner
            tipo={mensagem.tipo}
            statusHttp={mensagem.statusHttp}
            titulo={mensagem.titulo}
            mensagem={mensagem.texto}
            onFechar={() => setMensagem(null)}
          />
        )}
      </section>

      {/* Extrato da carteira */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-100 px-5 py-4">
          <h2 className="text-base font-semibold text-slate-900">Extrato da carteira</h2>
        </div>

        {carteira.transacoes.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Nenhuma movimentação registrada nesta carteira até o momento.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-100 bg-slate-50/70 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-5 py-3">Hora</th>
                  <th className="px-5 py-3">Operação</th>
                  <th className="px-5 py-3">Descrição</th>
                  <th className="px-5 py-3 text-right">Valor</th>
                  <th className="px-5 py-3 text-right">Saldo após</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {carteira.transacoes.map((tx) => {
                  const isCredito = tx.tipo === 'RECARGA' || tx.tipo === 'ESTORNO_COMPENSACAO';
                  const isEstorno = tx.tipo === 'ESTORNO_COMPENSACAO';
                  return (
                    <tr key={tx.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-5 py-3 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                        {formatTime(tx.criadoEm)}
                      </td>
                      <td className="px-5 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                            isEstorno
                              ? 'text-amber-700'
                              : isCredito
                              ? 'text-emerald-700'
                              : 'text-slate-700'
                          }`}
                        >
                          {isEstorno ? (
                            <RotateCcw className="h-3.5 w-3.5" />
                          ) : isCredito ? (
                            <ArrowDownLeft className="h-3.5 w-3.5" />
                          ) : (
                            <ArrowUpRight className="h-3.5 w-3.5 text-slate-500" />
                          )}
                          {isEstorno
                            ? 'Estorno SAGA'
                            : isCredito
                            ? 'Recarga'
                            : 'Débito de pedido'}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-slate-700">
                        <span>{tx.descricao}</span>
                        {tx.correlationId && (
                          <span className="ml-2 font-mono text-xs text-slate-400">
                            {tx.correlationId}
                          </span>
                        )}
                      </td>
                      <td
                        className={`px-5 py-3 text-right font-mono font-medium tabular-nums whitespace-nowrap ${
                          isCredito ? 'text-emerald-700' : 'text-slate-900'
                        }`}
                      >
                        {isCredito ? '+' : '-'} {formatBRL(tx.valor)}
                      </td>
                      <td className="px-5 py-3 text-right font-mono text-slate-600 tabular-nums whitespace-nowrap">
                        {formatBRL(tx.saldoApos)}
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
  );
}
