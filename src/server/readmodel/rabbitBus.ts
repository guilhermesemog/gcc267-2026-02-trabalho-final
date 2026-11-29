import amqp from 'amqplib';
import type { ManipuladorEvento, MessageBus } from './bus';
import type { EventoDominio } from './eventos';
import {
  EXCHANGE_DLQ,
  EXCHANGE_EVENTOS,
  FILA_READMODEL,
  FILA_READMODEL_DLQ,
  routingKeyDoEvento,
} from './topologia';

/** Contratos mínimos do amqplib usados aqui (facilitam o broker simulado nos testes). */
export interface AmqpMessage {
  content: Buffer;
}

export interface AmqpChannel {
  on?(evento: string, callback: () => void): void;
  assertExchange(nome: string, tipo: string, opcoes?: Record<string, unknown>): Promise<unknown>;
  assertQueue(nome: string, opcoes?: Record<string, unknown>): Promise<unknown>;
  bindQueue(fila: string, exchange: string, routingKey: string): Promise<unknown>;
  publish(
    exchange: string,
    routingKey: string,
    conteudo: Buffer,
    opcoes?: Record<string, unknown>,
    callback?: (erro?: Error | null) => void
  ): boolean;
  consume(
    fila: string,
    handler: (mensagem: AmqpMessage | null) => Promise<void> | void
  ): Promise<unknown>;
  ack(mensagem: AmqpMessage): void;
  nack(mensagem: AmqpMessage, multiplo?: boolean, requeue?: boolean): void;
  close(): Promise<void>;
}

export interface AmqpConnection {
  on?(evento: string, callback: () => void): void;
  createConfirmChannel(): Promise<AmqpChannel>;
  close(): Promise<void>;
}

type FabricaConexao = (url: string) => Promise<AmqpConnection>;

const MAX_TENTATIVAS = 3;
const conectarPadrao: FabricaConexao = (url) =>
  amqp.connect(url) as unknown as Promise<AmqpConnection>;

/**
 * ADR-010: barramento RabbitMQ. A topologia (exchange topic, fila própria e DLQ) é declarada
 * em código; publicação usa `publish` com confirmação e o consumidor faz retry antes da DLQ.
 */
export class RabbitBus implements MessageBus {
  private conexao?: AmqpConnection;
  private canal?: AmqpChannel;
  private conectando?: Promise<AmqpChannel>;
  private consumidor?: { fila: string; handler: ManipuladorEvento };
  private consumidorRegistrado = false;

  constructor(
    private readonly url: string,
    private readonly fabrica: FabricaConexao = conectarPadrao
  ) {}

  async conectar(): Promise<AmqpChannel> {
    if (this.canal) {
      await this.garantirConsumidor(this.canal);
      return this.canal;
    }
    if (!this.conectando) {
      this.conectando = this.conectarEDeclararTopologia()
        .then((canal) => {
          this.canal = canal;
          this.conectando = undefined;
          return canal;
        })
        .catch((erro) => {
          this.conectando = undefined;
          throw erro;
        });
    }
    const canal = await this.conectando;
    await this.garantirConsumidor(canal);
    return canal;
  }

  private async conectarEDeclararTopologia(): Promise<AmqpChannel> {
    this.conexao = await this.fabrica(this.url);
    const canal = await this.conexao.createConfirmChannel();
    await canal.assertExchange(EXCHANGE_EVENTOS, 'topic', { durable: true });
    await canal.assertExchange(EXCHANGE_DLQ, 'topic', { durable: true });
    await canal.assertQueue(FILA_READMODEL_DLQ, { durable: true });
    await canal.assertQueue(FILA_READMODEL, {
      durable: true,
      arguments: { 'x-dead-letter-exchange': EXCHANGE_DLQ },
    });
    await canal.bindQueue(FILA_READMODEL, EXCHANGE_EVENTOS, 'ru.eventos.#');
    await canal.bindQueue(FILA_READMODEL_DLQ, EXCHANGE_DLQ, '#');
    canal.on?.('close', () => this.invalidarConexao());
    this.conexao.on?.('error', () => this.invalidarConexao());
    return canal;
  }

  /** Descarta canais mortos para que a próxima chamada reconecte (broker voltou). */
  private invalidarConexao(): void {
    this.canal = undefined;
    this.conexao = undefined;
    this.consumidorRegistrado = false;
  }

  async publicar(evento: EventoDominio): Promise<void> {
    const canal = await this.conectar();
    try {
      await new Promise<void>((resolve, reject) => {
        canal.publish(
          EXCHANGE_EVENTOS,
          routingKeyDoEvento(evento),
          Buffer.from(JSON.stringify(evento)),
          { persistent: true, messageId: evento.eventId, contentType: 'application/json' },
          (erro) => (erro ? reject(erro) : resolve())
        );
      });
    } catch (erro) {
      this.invalidarConexao();
      throw erro;
    }
  }

  async consumir(fila: string, handler: ManipuladorEvento): Promise<void> {
    this.consumidor = { fila, handler };
    // O relay chama novamente até conseguir (broker pode subir depois da aplicação).
    await this.garantirConsumidor(await this.conectar());
  }

  private async garantirConsumidor(canal: AmqpChannel): Promise<void> {
    if (!this.consumidor || this.consumidorRegistrado) return;
    const { fila, handler } = this.consumidor;
    await canal.consume(fila, async (mensagem) => {
      if (!mensagem) return;
      let evento: EventoDominio;
      try {
        evento = JSON.parse(mensagem.content.toString('utf8')) as EventoDominio;
      } catch {
        canal.nack(mensagem, false, false);
        return;
      }

      for (let tentativa = 1; tentativa <= MAX_TENTATIVAS; tentativa++) {
        try {
          await handler(evento);
          canal.ack(mensagem);
          return;
        } catch (erro) {
          if (tentativa === MAX_TENTATIVAS) {
            await this.enviarParaDlq(
              canal,
              evento,
              erro instanceof Error ? erro.message : String(erro)
            );
            canal.ack(mensagem);
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 100 * 2 ** (tentativa - 1)));
        }
      }
    });
    this.consumidorRegistrado = true;
  }

  private async enviarParaDlq(canal: AmqpChannel, evento: EventoDominio, erro: string): Promise<void> {
    const conteudo = Buffer.from(JSON.stringify({ evento, erro, tentativas: MAX_TENTATIVAS }));
    await new Promise<void>((resolve, reject) => {
      canal.publish(
        EXCHANGE_DLQ,
        routingKeyDoEvento(evento),
        conteudo,
        { persistent: true },
        (publicacaoErro) => (publicacaoErro ? reject(publicacaoErro) : resolve())
      );
    });
  }

  async fechar(): Promise<void> {
    if (this.canal) await this.canal.close();
    if (this.conexao) await this.conexao.close();
    this.canal = undefined;
    this.conexao = undefined;
    this.consumidorRegistrado = false;
  }
}
