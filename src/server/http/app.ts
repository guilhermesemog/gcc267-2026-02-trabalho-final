import './../db/env';
import express, { Express, NextFunction, Request, Response } from 'express';
import type { Server } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { authContext } from '../auth/authContext';
import { pagamentoContext } from '../contexts/pagamento';
import { pedidoContext } from '../contexts/pedido';
import { preparoContext } from '../contexts/preparo';
import { log, middlewareObservabilidade } from '../db/observabilidade';
import { registrarRotasAuth } from '../routes/auth';
import { registrarRotasBff } from '../routes/bff';
import { registrarRotasPagamento } from '../routes/pagamento';
import { registrarRotasPedido } from '../routes/pedido';
import { registrarRotasPreparo } from '../routes/preparo';
import { registrarRotasSaude } from '../routes/saude';
import { registrarRotasSaga } from '../routes/saga';
import {
  registrarAdminGatewaySpecMinima,
  registrarAliasesSpecMinima,
  registrarFilaSpecMinima,
} from '../routes/specMinima';
import { initReadModel } from '../readmodel/readModel';
import {
  initSagaStore,
  retomarSagasPendentes,
} from '../saga/fazerPedidoSaga';

// ADR-014: perfis de serviço. Cada perfil monta apenas as rotas do seu contexto.
export type ServiceRole = 'nucleo' | 'pagamento' | 'preparo';
const PAPEIS: ServiceRole[] = ['nucleo', 'pagamento', 'preparo'];

export function normalizarPapel(
  valor: string | undefined = process.env.SERVICE_ROLE
): ServiceRole {
  const papel = (valor ?? '').trim().toLowerCase() || 'nucleo';
  if (!PAPEIS.includes(papel as ServiceRole)) {
    throw new Error(`SERVICE_ROLE inválido: "${valor}". Use nucleo, pagamento ou preparo.`);
  }
  return papel as ServiceRole;
}

/** Bootstrap comum a todos os perfis (limitação ADR-014: contextos seguem carregados em todos). */
export async function inicializarContextos(): Promise<void> {
  await Promise.all([
    pedidoContext.init(),
    pagamentoContext.init(),
    preparoContext.init(),
  ]);
  await Promise.all([authContext.init(), initSagaStore(), initReadModel()]);

  // ADR-013: retoma no bootstrap, mas uma falha na retomada não impede a subida.
  try {
    await retomarSagasPendentes();
  } catch (err) {
    log('warn', 'saga.retomada.bootstrap', {
      motivo: err instanceof Error ? err.message : String(err),
    });
  }
}

export interface CriarAppOptions {
  role?: ServiceRole;
  /** desligado nos testes de contrato (evita Vite e garante 404 para rotas alheias). */
  withFrontend?: boolean;
}

export async function criarApp(options: CriarAppOptions = {}): Promise<Express> {
  const papel = normalizarPapel(options.role);
  const comFrontend = options.withFrontend ?? true;

  const app = express();
  app.use(express.json());
  // D7: correlationId, span raiz e log JSON para toda requisição.
  app.use(middlewareObservabilidade());

  registrarRotasSaude(app);

  if (papel === 'nucleo') {
    // Perfil padrão de desenvolvimento: mantém o monólito completo (todas as suítes atuais),
    // incluindo BFF e SAGA. Os perfis dedicados é que são restritos ao próprio contexto.
    registrarRotasAuth(app);
    registrarRotasPedido(app);
    registrarRotasPagamento(app);
    registrarRotasPreparo(app);
    registrarRotasBff(app);
    registrarRotasSaga(app);
    // ADR-017: aliases da spec reduzida somados às rotas legadas, sem substituí-las.
    registrarAliasesSpecMinima(app);
  } else if (papel === 'pagamento') {
    registrarRotasPagamento(app);
    registrarAdminGatewaySpecMinima(app);
  } else {
    registrarRotasPreparo(app);
    // ADR-018: o dono da fila também expõe o alias mínimo da spec reduzida.
    registrarFilaSpecMinima(app);
  }

  // Tratamento de JSON malformado e erros internos inesperados em rotas /api/*
  app.use('/api', (err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof SyntaxError) {
      return res.status(400).json({
        error: 'Formato de dados inválido na requisição. Nenhuma alteração foi realizada.',
        code: 'JSON_INVALIDO',
      });
    }
    if (err) {
      return res.status(500).json({
        error: 'Erro interno inesperado no servidor. Nenhuma alteração foi confirmada.',
        code: 'ERRO_INTERNO',
      });
    }
    next();
  });

  // ADR-014: rota de outro contexto não pode cair no catch-all do SPA em produção.
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Rota não encontrada neste serviço.' });
  });

  if (comFrontend) {
    const raizProjeto = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
    if (process.env.NODE_ENV === 'production') {
      const distPath = path.resolve(raizProjeto, 'dist');
      const imagesPath = path.resolve(raizProjeto, 'src', 'assets', 'images');
      app.use('/src/assets/images', express.static(imagesPath));
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    } else {
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    }
  }

  return app;
}

export async function iniciarServidor(): Promise<Server> {
  await inicializarContextos();
  const app = await criarApp();
  const port = Number(process.env.PORT) || 3000;
  return new Promise<Server>((resolve) => {
    const servidor = app.listen(port, '0.0.0.0', () => {
      console.log(`RU Digital (${normalizarPapel()}) listening on http://0.0.0.0:${port}`);
      resolve(servidor);
    });
  });
}
