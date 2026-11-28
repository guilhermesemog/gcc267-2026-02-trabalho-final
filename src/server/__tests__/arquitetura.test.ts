import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Teste de arquitetura: prova as fronteiras entre contextos sem dependências externas.

const BASE = path.resolve(process.cwd(), 'src/server');

const CONTEXTOS = ['pedido', 'pagamento', 'preparo'] as const;
type Contexto = (typeof CONTEXTOS)[number];

const TABELAS: Record<Contexto, Set<string>> = {
  pedido: new Set(['refeicoes', 'comandas', 'comanda_itens']),
  pagamento: new Set([
    'carteiras',
    'transacoes_carteira',
    'pagamentos',
    'ledger',
    'pagamento_config',
  ]),
  preparo: new Set(['turnos', 'reservas', 'fila_preparo', 'fila_preparo_itens']),
};

/** Retorna violações de fronteira para um arquivo de contexto. Exportada para auto-verificação. */
export function violacoesDeFronteira(contexto: Contexto, conteudo: string): string[] {
  const problemas: string[] = [];

  for (const outro of CONTEXTOS) {
    if (outro === contexto) continue;
    if (conteudo.includes(`/contexts/${outro}`) || conteudo.includes(`../contexts/${outro}`)) {
      problemas.push(`importa o contexto "${outro}"`);
    }
  }
  if (conteudo.includes('/saga/') || conteudo.includes('fazerPedidoSaga')) {
    problemas.push('o orquestrador da SAGA não pode ser importado por um contexto');
  }

  const tabelasUsadas = new Set<string>();
  for (const match of conteudo.matchAll(
    /\b(?:FROM|INTO|UPDATE|TABLE)\s+(?:IF NOT EXISTS\s+)?([a-z_][a-z0-9_]*)/gi
  )) {
    tabelasUsadas.add(match[1].toLowerCase());
  }
  for (const outro of CONTEXTOS) {
    if (outro === contexto) continue;
    for (const tabela of TABELAS[outro]) {
      if (tabelasUsadas.has(tabela)) {
        problemas.push(`acessa a tabela "${tabela}" do contexto "${outro}"`);
      }
    }
  }
  return problemas;
}

describe('fronteiras entre contextos delimitados', () => {
  it('nenhum contexto importa outro contexto nem a SAGA', () => {
    for (const contexto of CONTEXTOS) {
      const arquivo = path.join(BASE, 'contexts', `${contexto}.ts`);
      const conteudo = readFileSync(arquivo, 'utf8');
      expect(violacoesDeFronteira(contexto, conteudo), arquivo).toEqual([]);
    }
  });

  it('o orquestrador conhece os três contextos, mas o read model não', () => {
    const saga = readFileSync(path.join(BASE, 'saga', 'fazerPedidoSaga.ts'), 'utf8');
    for (const contexto of CONTEXTOS) {
      expect(saga).toContain(`../contexts/${contexto}`);
    }
    const readModel = readFileSync(path.join(BASE, 'readmodel', 'readModel.ts'), 'utf8');
    for (const contexto of CONTEXTOS) {
      expect(readModel).not.toContain(`../contexts/${contexto}`);
    }
  });

  it('o verificador detecta uma violação proposital', () => {
    const violacoes = violacoesDeFronteira(
      'pedido',
      `import { pagamentoContext } from '../contexts/pagamento';
       await pool.query('SELECT saldo FROM carteiras WHERE id = $1');`
    );
    expect(violacoes).toContain('importa o contexto "pagamento"');
    expect(violacoes).toContain('acessa a tabela "carteiras" do contexto "pagamento"');
  });
});
