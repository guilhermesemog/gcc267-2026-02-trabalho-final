// ADR-014 — entry point do perfil Preparo (turnos, fila e retirada).
process.env.SERVICE_ROLE = 'preparo';
const { iniciarServidor } = await import('../src/server/http/app.ts');
await iniciarServidor();
