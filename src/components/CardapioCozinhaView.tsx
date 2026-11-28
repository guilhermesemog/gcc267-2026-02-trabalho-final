import { UtensilsCrossed } from 'lucide-react';
import { ItemPreparo, Refeicao } from '../types/ru';
import { CATEGORIA_LABEL } from '../utils/format';

interface CardapioCozinhaViewProps {
  cardapio: Refeicao[];
  fila: ItemPreparo[];
}

export function CardapioCozinhaView({ cardapio, fila }: CardapioCozinhaViewProps) {
  const demandaPorRefeicao = new Map<string, number>();
  for (const pedido of fila) {
    if (pedido.status === 'retirado') continue;
    for (const item of pedido.itens) {
      demandaPorRefeicao.set(
        item.refeicaoId,
        (demandaPorRefeicao.get(item.refeicaoId) || 0) + item.quantidade
      );
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Cardápio do turno & demanda
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Consulta operacional dos pratos publicados hoje e quantidades atualmente em aberto na fila de preparo.
        </p>
      </div>

      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        {cardapio.length === 0 ? (
          <div className="p-10 text-center">
            <UtensilsCrossed className="mx-auto h-8 w-8 text-slate-300" />
            <p className="mt-3 text-sm font-medium text-slate-900">
              Nenhum item publicado no cardápio de hoje
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-100 bg-slate-50/70 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-5 py-3">Refeição / Item</th>
                  <th className="px-5 py-3">Categoria</th>
                  <th className="px-5 py-3">Composição</th>
                  <th className="px-5 py-3 text-right">Na fila ativa</th>
                  <th className="px-5 py-3 text-right">Status no cardápio</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {cardapio.map((item) => {
                  const emFila = demandaPorRefeicao.get(item.id) || 0;
                  return (
                    <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-5 py-3.5 font-medium text-slate-900 whitespace-nowrap">
                        {item.nome}
                      </td>
                      <td className="px-5 py-3.5 text-slate-600 whitespace-nowrap">
                        {CATEGORIA_LABEL[item.categoria]}
                      </td>
                      <td className="px-5 py-3.5 text-slate-600 max-w-md">
                        {item.descricao}
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        {emFila} un.
                      </td>
                      <td className="px-5 py-3.5 text-right whitespace-nowrap">
                        <span
                          className={`text-xs font-medium ${
                            item.disponivel ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {item.disponivel ? 'Em oferta' : 'Esgotado'}
                        </span>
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
