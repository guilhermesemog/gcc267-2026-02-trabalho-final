import {
  CategoriaComensal,
  CategoriaRefeicao,
  PrecosPorCategoria,
  RefeicaoCardapio,
} from '../../types/ru';

export const CATEGORIAS_REFEICAO: CategoriaRefeicao[] = [
  'principal',
  'vegetariano',
  'sobremesa',
  'bebida',
  'acompanhamento',
];
export const REFEICOES_CARDAPIO: RefeicaoCardapio[] = ['almoço', 'jantar'];
export const CATEGORIAS_COMENSAL: CategoriaComensal[] = ['ALUNO', 'SERVIDOR', 'VISITANTE'];

export function dataValida(data: unknown): data is string {
  return (
    typeof data === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(data) &&
    !Number.isNaN(new Date(`${data}T12:00:00Z`).getTime())
  );
}

/** Preços são explícitos por categoria; valores ausentes são permitidos e recusam o pedido depois. */
export function validarPrecos(input: unknown): PrecosPorCategoria | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const precos: PrecosPorCategoria = {};
  for (const [categoria, valor] of Object.entries(input)) {
    if (!CATEGORIAS_COMENSAL.includes(categoria as CategoriaComensal)) return null;
    const numero = Number(valor);
    if (!Number.isFinite(numero) || numero < 0) return null;
    precos[categoria as CategoriaComensal] = Number(numero.toFixed(2));
  }
  return Object.keys(precos).length > 0 ? precos : null;
}
