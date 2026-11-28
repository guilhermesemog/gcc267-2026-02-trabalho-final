// ADR-014/ADR-018 — entry point do perfil Núcleo (Pedido/Cardápio + BFF + SAGA).
// Com PAGAMENTO_URL definida a SAGA usa o cliente HTTP; sem ela, mantém o fallback local.
process.env.SERVICE_ROLE = 'nucleo';
const { iniciarServidor } = await import('../src/server/http/app.ts');
await iniciarServidor();
