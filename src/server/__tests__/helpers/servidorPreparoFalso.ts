import { createServer, type Server } from 'node:http';
import type { ItemComanda, ItemPreparo } from '../../../types/ru';
import { preparoContext } from '../../contexts/preparo';

/**
 * BR-12/ADR-018 — servidor HTTP que simula o processo `web-preparo`.
 * As rotas internas delegam ao próprio `preparoContext`: nenhuma regra de domínio
 * é reescrita e nenhum serviço externo/credencial real é usado.
 */
export interface ChamadaHttp {
  metodo: string;
  caminho: string;
  cabecalhos: Record<string, string | string[] | undefined>;
  corpo: unknown;
}

export interface ServidorPreparoFalso {
  base: string;
  chamadas: ChamadaHttp[];
  atrasarReserva: boolean;
  fechar(): Promise<void>;
}

export async function subirServidorPreparoFalso(): Promise<ServidorPreparoFalso> {
  const chamadas: ChamadaHttp[] = [];
  const estado = { atrasarReserva: false };
  const servidor: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const pedacos: Buffer[] = [];
    for await (const pedaco of req) pedacos.push(pedaco as Buffer);
    const texto = Buffer.concat(pedacos).toString('utf8');
    const corpo = texto ? JSON.parse(texto) : undefined;
    chamadas.push({
      metodo: req.method ?? '',
      caminho: url.pathname,
      cabecalhos: req.headers,
      corpo,
    });
    const json = (status: number, valor: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(valor));
    };

    if (req.method === 'POST' && url.pathname === '/internal/preparo/reservar') {
      if (estado.atrasarReserva) await new Promise((resolve) => setTimeout(resolve, 400));
      return json(
        200,
        await preparoContext.reservarPorcao(
          corpo as Parameters<typeof preparoContext.reservarPorcao>[0]
        )
      );
    }
    if (req.method === 'POST' && url.pathname === '/internal/preparo/liberar') {
      const { pedidoId } = corpo as { pedidoId: string };
      return json(200, { liberada: await preparoContext.liberarReserva(pedidoId) });
    }
    if (req.method === 'POST' && url.pathname === '/internal/preparo/confirmar') {
      const { pedidoId } = corpo as { pedidoId: string };
      return json(200, { confirmada: await preparoContext.confirmarReserva(pedidoId) });
    }
    if (req.method === 'GET' && url.pathname.startsWith('/internal/preparo/reserva/')) {
      const pedidoId = decodeURIComponent(url.pathname.slice('/internal/preparo/reserva/'.length));
      const reserva = await preparoContext.obterReserva(pedidoId);
      return reserva
        ? json(200, reserva)
        : json(404, { error: 'Reserva não encontrada.', code: 'RESERVA_NAO_ENCONTRADA' });
    }
    if (req.method === 'POST' && url.pathname === '/internal/preparo/enfileirar') {
      const item = await preparoContext.enfileirarPedido(
        corpo as Parameters<typeof preparoContext.enfileirarPedido>[0] & { itens: ItemComanda[] }
      );
      return json(201, item);
    }
    if (req.method === 'GET' && url.pathname === '/internal/preparo/fila') {
      const fila: ItemPreparo[] = await preparoContext.listarFila();
      return json(200, { fila });
    }
    return json(404, { error: 'Rota não encontrada.', code: 'ROTA_NAO_ENCONTRADA' });
  });
  await new Promise<void>((resolve) => servidor.listen(0, '127.0.0.1', resolve));
  const endereco = servidor.address();
  if (!endereco || typeof endereco === 'string') throw new Error('Porta de teste indisponível.');
  return {
    base: `http://127.0.0.1:${endereco.port}`,
    chamadas,
    get atrasarReserva() {
      return estado.atrasarReserva;
    },
    set atrasarReserva(valor: boolean) {
      estado.atrasarReserva = valor;
    },
    async fechar() {
      servidor.closeAllConnections?.();
      await new Promise<void>((resolve) => servidor.close(() => resolve()));
    },
  };
}
