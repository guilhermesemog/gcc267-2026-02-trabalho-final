import type { Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ItemComanda, ItemPreparo } from '../../types/ru';
import {
  circuitoFilaHttp,
  circuitoLiberacaoPreparoHttp,
  circuitoPreparoHttp,
  confirmarReservaHttp,
  enfileirarPedidoHttp,
  liberarReservaHttp,
  listarFilaHttp,
  obterReservaHttp,
  reservarPorcaoHttp,
  resetCircuitosPreparo,
} from '../clients/preparo';
import { preparoContext } from '../contexts/preparo';
import { pagamentoContext } from '../contexts/pagamento';
import { pedidoContext } from '../contexts/pedido';
import { criarApp } from '../http/app';
import { executarFazerPedidoSaga } from '../saga/fazerPedidoSaga';
import { subirServidorPreparoFalso, type ServidorPreparoFalso } from './helpers/servidorPreparoFalso';

/**
 * BR-12/ADR-018 — Preparo como serviço HTTP. O servidor falso simula `web-preparo`
 * usando o próprio contexto; as chamadas são observadas pelo corpo/header registrados.
 */

const itens: ItemComanda[] = [{ refeicaoId: 'ref-01', nome: 'Prato do dia', quantidade: 1, precoUnitario: 11.5, subtotal: 11.5 }];

async function usuarioComSaldo(saldo: number): Promise<string> {
  const id = `br12-http-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  await pagamentoContext.criarCarteiraUsuario({
    id,
    nome: 'Teste BR-12',
    vinculo: 'Discente · Teste',
    unidade: 'RU',
  });
  await pagamentoContext.recarregarCarteira(id, saldo);
  return id;
}

async function debitos(usuarioId: string) {
  return (await pagamentoContext.obterLedger(usuarioId)).filter(
    (evento) => evento.tipo === 'DEBITO_EFETUADO'
  );
}

async function turnoComVagas(capacidade: number) {
  return preparoContext.criarTurno({
    data: new Date().toISOString().slice(0, 10),
    refeicao: 'almoço',
    inicio: `16:${String(Math.floor(Math.random() * 60)).padStart(2, '0')}`,
    fim: '16:59',
    capacidade,
  });
}

describe('BR-12 — reserva, fila e compensação do Preparo por HTTP', () => {
  let servidor: ServidorPreparoFalso | undefined;
  const urlAnterior = process.env.PREPARO_URL;
  const timeoutAnterior = process.env.PREPARO_TIMEOUT_MS;

  beforeEach(async () => {
    servidor = await subirServidorPreparoFalso();
    process.env.PREPARO_URL = servidor.base;
    delete process.env.PREPARO_TIMEOUT_MS;
    resetCircuitosPreparo();
    await pagamentoContext.setModoFalhaGateway('normal');
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await pagamentoContext.setModoFalhaGateway('normal');
    resetCircuitosPreparo();
    if (urlAnterior === undefined) delete process.env.PREPARO_URL;
    else process.env.PREPARO_URL = urlAnterior;
    if (timeoutAnterior === undefined) delete process.env.PREPARO_TIMEOUT_MS;
    else process.env.PREPARO_TIMEOUT_MS = timeoutAnterior;
    await servidor?.fechar();
  });

  it('reserva, enfileira e confirma por API com pedidoId idempotente e correlation-id propagado', async () => {
    const usuarioId = await usuarioComSaldo(100);
    const resultado = await executarFazerPedidoSaga({ usuarioId, itens: [{ refeicaoId: 'ref-01', quantidade: 1 }] });
    expect(resultado.ok).toBe(true);

    const reservar = servidor!.chamadas.filter((c) => c.caminho === '/internal/preparo/reservar');
    const enfileirar = servidor!.chamadas.filter((c) => c.caminho === '/internal/preparo/enfileirar');
    const confirmar = servidor!.chamadas.filter((c) => c.caminho === '/internal/preparo/confirmar');
    expect(reservar).toHaveLength(1);
    expect(enfileirar).toHaveLength(1);
    expect(confirmar).toHaveLength(1);
    expect(servidor!.chamadas.some((c) => c.caminho === '/internal/preparo/fila')).toBe(true);

    const entradaReserva = reservar[0].corpo as { pedidoId: string; correlationId: string };
    expect(entradaReserva.pedidoId).toBe(resultado.comanda.id);
    expect(entradaReserva.correlationId).toBe(resultado.execucao.correlationId);
    expect(reservar[0].cabecalhos['x-correlation-id']).toBe(entradaReserva.correlationId);
    expect(enfileirar[0].cabecalhos['x-correlation-id']).toBe(entradaReserva.correlationId);

    // Reenviar a mesma reserva não ocupa outra vaga (idempotência por pedidoId).
    const repetida = await reservarPorcaoHttp(entradaReserva);
    expect(repetida.ok).toBe(true);
    if (repetida.ok && resultado.ok) {
      expect(repetida.reserva.id).toBe((await obterReservaHttp(resultado.comanda.id))?.id);
    }
    expect(
      (await preparoContext.listarTurnos()).find((t) => t.id === 'turno-almoco')?.vagasDisponiveis
    ).toBe(149);
  });

  it('sem PREPARO_URL permanece em processo e não chama a API', async () => {
    delete process.env.PREPARO_URL;
    const usuarioId = await usuarioComSaldo(100);
    const spyReservar = vi.spyOn(preparoContext, 'reservarPorcao');
    const spyEnfileirar = vi.spyOn(preparoContext, 'enfileirarPedido');
    const spyLiberar = vi.spyOn(preparoContext, 'liberarReserva');
    spyEnfileirar.mockRejectedValueOnce(new Error('Fila temporariamente indisponível'));

    const resultado = await executarFazerPedidoSaga({
      usuarioId,
      itens: [{ refeicaoId: 'ref-01', quantidade: 1 }],
    });

    expect(resultado.ok).toBe(false);
    expect(spyReservar).toHaveBeenCalled();
    expect(spyEnfileirar).toHaveBeenCalled();
    expect(spyLiberar).toHaveBeenCalled();
    expect(servidor!.chamadas).toHaveLength(0);
    expect((await pagamentoContext.obterCarteira(usuarioId))?.perfil.saldo).toBe(100);
  });

  it('capacidade do turno nunca é estourada por reservas concorrentes via HTTP', async () => {
    const turno = await turnoComVagas(2);
    const resultados = await Promise.all(
      [1, 2, 3, 4, 5].map((i) =>
        reservarPorcaoHttp({
          pedidoId: `br12-conc-${Date.now()}-${i}`,
          turnoId: turno.id,
          correlationId: `BR12-CONC-${i}`,
        })
      )
    );

    expect(resultados.filter((r) => r.ok)).toHaveLength(2);
    expect(resultados.filter((r) => !r.ok && r.codigoErro === 'SEM_VAGAS')).toHaveLength(3);
    expect((await preparoContext.listarTurnos()).find((t) => t.id === turno.id)?.vagasDisponiveis).toBe(0);
    expect(servidor!.chamadas.filter((c) => c.caminho === '/internal/preparo/reservar')).toHaveLength(5);
  });

  it('sem vagas no turno a SAGA cancela sem cobrar e sem enfileirar', async () => {
    const turno = await turnoComVagas(1);
    const ocupada = await reservarPorcaoHttp({
      pedidoId: `br12-ocupante-${Date.now()}`,
      turnoId: turno.id,
      correlationId: 'BR12-SEM-VAGAS-SETUP',
    });
    expect(ocupada.ok).toBe(true);
    const usuarioId = await usuarioComSaldo(100);

    const resultado = await executarFazerPedidoSaga({
      usuarioId,
      itens: [{ refeicaoId: 'ref-01', quantidade: 1 }],
      turnoId: turno.id,
    });

    expect(resultado).toMatchObject({ ok: false, codigoErro: 'SEM_VAGAS' });
    if (resultado.ok) return;
    expect(resultado.comanda.status).toBe('FALHOU');
    expect(await debitos(usuarioId)).toHaveLength(0);
    expect(servidor!.chamadas.some((c) => c.caminho === '/internal/preparo/enfileirar')).toBe(false);
  });

  it('pagamento recusado libera a reserva remotamente de forma idempotente', async () => {
    const usuarioId = await usuarioComSaldo(100);
    await pagamentoContext.setModoFalhaGateway('recusar');

    const resultado = await executarFazerPedidoSaga({
      usuarioId,
      itens: [{ refeicaoId: 'ref-01', quantidade: 1 }],
    });

    expect(resultado).toMatchObject({ ok: false, codigoErro: 'SALDO_INSUFICIENTE' });
    if (resultado.ok) return;
    const liberacoes = servidor!.chamadas.filter((c) => c.caminho === '/internal/preparo/liberar');
    expect(liberacoes).toHaveLength(1);
    expect((liberacoes[0].corpo as { pedidoId: string }).pedidoId).toBe(resultado.comanda.id);
    expect((await obterReservaHttp(resultado.comanda.id))?.estado).toBe('LIBERADA');
    expect((await pedidoContext.obterComanda(resultado.comanda.id))?.status).toBe(
      'CANCELADO_COMPENSADO'
    );
    expect(await debitos(usuarioId)).toHaveLength(0);

    // Compensação repetida não devolve a vaga duas vezes.
    expect(await liberarReservaHttp(resultado.comanda.id)).toBe(false);
    expect(
      servidor!.chamadas.filter((c) => c.caminho === '/internal/preparo/liberar')
    ).toHaveLength(2);
  });

  it('GET /cozinha/fila consulta o serviço por HTTP e mantém o fallback local', async () => {
    const pedidoId = `br12-fila-${Date.now()}`;
    const enfileirado: ItemPreparo = await enfileirarPedidoHttp({
      codigoPedido: 'RU-BR12-FILA',
      comandaId: pedidoId,
      usuarioId: 'br12-fila',
      usuarioNome: 'Fila BR-12',
      itens,
      correlationId: 'BR12-FILA',
    });
    expect(await confirmarReservaHttp(pedidoId)).toBe(false);

    const app = await criarApp({ role: 'nucleo', withFrontend: false });
    const servidorApp: Server = await new Promise((resolve) => {
      const ouvindo = app.listen(0, '127.0.0.1', () => resolve(ouvindo));
    });
    const endereco = servidorApp.address();
    if (!endereco || typeof endereco === 'string') throw new Error('Porta de teste indisponível.');
    const base = `http://127.0.0.1:${endereco.port}`;

    try {
      const remotas = await fetch(`${base}/cozinha/fila`, {
        headers: { 'x-correlation-id': 'BR12-COZINHA-HTTP' },
      });
      expect(remotas.status).toBe(200);
      const corpoRemoto = (await remotas.json()) as { fila: ItemPreparo[] };
      expect(corpoRemoto.fila.some((item) => item.id === enfileirado.id)).toBe(true);
      const consultas = servidor!.chamadas.filter((c) => c.caminho === '/internal/preparo/fila');
      expect(consultas).toHaveLength(1);
      expect(consultas[0].cabecalhos['x-correlation-id']).toBe('BR12-COZINHA-HTTP');

      delete process.env.PREPARO_URL;
      const locais = await fetch(`${base}/cozinha/fila`);
      expect(locais.status).toBe(200);
      const corpoLocal = (await locais.json()) as { fila: ItemPreparo[] };
      expect(corpoLocal.fila.some((item) => item.id === enfileirado.id)).toBe(true);
      expect(servidor!.chamadas.filter((c) => c.caminho === '/internal/preparo/fila')).toHaveLength(1);
    } finally {
      await new Promise<void>((resolve) => servidorApp.close(() => resolve()));
      process.env.PREPARO_URL = servidor!.base;
    }
  });

  it('a fila e a reserva usam circuitos opossum separados no modo HTTP', async () => {
    expect(circuitoPreparoHttp.estado).toBe('closed');
    expect(circuitoFilaHttp.estado).toBe('closed');
    expect(circuitoLiberacaoPreparoHttp.estado).toBe('closed');

    expect((await listarFilaHttp('BR12-CIRCUITO')).length).toBeGreaterThan(0);
    expect(servidor!.chamadas.some((c) => c.caminho === '/internal/preparo/fila')).toBe(true);
  });
});
