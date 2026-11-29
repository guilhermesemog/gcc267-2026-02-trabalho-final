// ADR-014/ADR-018 — entry point do perfil Pagamento: dono da carteira, da recarga,
// da simulação de falha e das rotas internas de cobrança/estorno/perfil usadas pelo Núcleo.
process.env.SERVICE_ROLE = 'pagamento';
const { iniciarServidor } = await import('../src/server/http/app.ts');
await iniciarServidor();
