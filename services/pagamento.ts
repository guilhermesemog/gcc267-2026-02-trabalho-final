// ADR-014 — entry point do perfil Pagamento (carteira, recarga e simulação de falha).
process.env.SERVICE_ROLE = 'pagamento';
const { iniciarServidor } = await import('../src/server/http/app.ts');
await iniciarServidor();
