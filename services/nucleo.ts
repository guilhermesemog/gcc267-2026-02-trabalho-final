// ADR-014 — entry point do perfil Núcleo (Pedido/Cardápio + BFF + SAGA).
process.env.SERVICE_ROLE = 'nucleo';
const { iniciarServidor } = await import('../src/server/http/app.ts');
await iniciarServidor();
