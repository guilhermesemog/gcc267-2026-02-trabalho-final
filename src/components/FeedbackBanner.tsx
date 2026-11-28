import { AlertTriangle, CheckCircle2, X } from 'lucide-react';

interface FeedbackBannerProps {
  tipo: 'erro' | 'sucesso';
  statusHttp?: number;
  titulo?: string;
  mensagem: string;
  onFechar?: () => void;
}

export function FeedbackBanner({
  tipo,
  statusHttp,
  titulo,
  mensagem,
  onFechar,
}: FeedbackBannerProps) {
  const isErro = tipo === 'erro';

  return (
    <div
      role={isErro ? 'alert' : 'status'}
      className={`flex items-start justify-between gap-3 rounded-xl border p-4 text-sm ${
        isErro
          ? 'border-red-200 bg-red-50/70 text-red-900'
          : 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
      }`}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        {isErro ? (
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
        ) : (
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
        )}
        <div className="min-w-0 space-y-0.5">
          {(titulo || statusHttp) && (
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
              {statusHttp ? (
                <span className="font-mono tabular-nums">
                  Status HTTP {statusHttp}
                </span>
              ) : null}
              {statusHttp && titulo ? <span aria-hidden="true">·</span> : null}
              {titulo ? <span>{titulo}</span> : null}
            </div>
          )}
          <p className="text-xs leading-relaxed">{mensagem}</p>
        </div>
      </div>

      {onFechar && (
        <button
          type="button"
          onClick={onFechar}
          aria-label="Fechar aviso"
          className="rounded-md p-1 text-slate-500 hover:bg-white/60 hover:text-slate-800 transition-colors shrink-0 cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
