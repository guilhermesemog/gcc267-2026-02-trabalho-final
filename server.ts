import './src/server/db/env';
import { iniciarServidor } from './src/server/http/app';

// ADR-014: o perfil vem de SERVICE_ROLE (padrão `nucleo`). Os scripts em services/
// oferecem entry points explícitos para desenvolvimento local.
iniciarServidor().catch((err) => {
  console.error('Failed to start RU Digital server:', err);
  process.exit(1);
});
