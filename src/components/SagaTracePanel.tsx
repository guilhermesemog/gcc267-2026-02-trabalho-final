import { AlertTriangle, CheckCircle2, RotateCcw } from 'lucide-react';
import { ExecucaoSaga } from '../types/ru';
import { formatBRL, formatTime } from '../utils/format';

interface SagaTracePanelProps {
  execucao: ExecucaoSaga;
  onIrParaPreparo?: () => void;
  onIrParaCarteira?: () => void;
}

export function SagaTracePanel({
  execucao,
  onIrParaPreparo,
  onIrParaCarteira,
}: SagaTracePanelProps) {
  const concluida = execucao.statusFinal === 'CONCLUIDA';

  return (
    <section
      aria-label="Resultado da transação SAGA"
      className="rounded-xl border border-slate-200 bg-white p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-semibold">
            {concluida ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-red-600 shrink-0" />
            )}
            <span className={concluida ? 'text-emerald-700' : 'text-red-700'}>
              {concluida
                ? `Pedido ${execucao.codigoPedido} confirmado e enviado para a cozinha`
                : `Pedido ${execucao.codigoPedido} cancelado por compensação`}
            </span>
          </div>
          <p className="text-xs text-slate-500">
            Rastreio <span className="font-mono text-slate-700">{execucao.correlationId}</span>
            <span aria-hidden="true" className="mx-1.5">·</span>
            Total <span className="font-mono tabular-nums text-slate-700">{formatBRL(execucao.valorTotal)}</span>
            <span aria-hidden="true" className="mx-1.5">·</span>
            {formatTime(execucao.criadoEm)}
          </p>
          {!concluida && execucao.motivoFalha && (
            <p className="mt-1 text-xs font-medium text-red-700">
              {execucao.motivoFalha}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {concluida && onIrParaPreparo && (
            <button
              type="button"
              onClick={onIrParaPreparo}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Acompanhar meu pedido
            </button>
          )}
          {!concluida && onIrParaCarteira && (
            <button
              type="button"
              onClick={onIrParaCarteira}
              className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Abrir carteira digital
            </button>
          )}
        </div>
      </div>

      <ol className="mt-4 space-y-3">
        {execucao.etapas.map((etapa) => {
          const isOk = etapa.status === 'SUCESSO';
          const isComp = etapa.status === 'COMPENSADO';
          return (
            <li
              key={`${execucao.correlationId}-${etapa.ordem}`}
              className="flex items-start justify-between gap-4 text-sm"
            >
              <div className="flex items-start gap-3">
                <span className="mt-0.5 font-mono text-xs font-medium text-slate-400 tabular-nums">
                  0{etapa.ordem}.
                </span>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-slate-900">{etapa.contexto}</span>
                    <span aria-hidden="true" className="text-slate-300">/</span>
                    <span className="text-slate-700">{etapa.acao}</span>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">{etapa.detalhe}</p>
                </div>
              </div>

              <span
                className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                  isOk
                    ? 'text-emerald-700'
                    : isComp
                    ? 'text-amber-700'
                    : 'text-red-700'
                }`}
              >
                {isOk && <CheckCircle2 className="h-3.5 w-3.5" />}
                {isComp && <RotateCcw className="h-3.5 w-3.5" />}
                {!isOk && !isComp && <AlertTriangle className="h-3.5 w-3.5" />}
                {isOk ? 'Concluído' : isComp ? 'Compensado' : 'Falhou'}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
