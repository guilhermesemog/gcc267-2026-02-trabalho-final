// ADR-014/ADR-018 — entry point do perfil Preparo (turnos, fila, retirada e API interna).
process.env.SERVICE_ROLE = 'preparo';
const { iniciarServidor } = await import('../src/server/http/app.ts');
await iniciarServidor();
