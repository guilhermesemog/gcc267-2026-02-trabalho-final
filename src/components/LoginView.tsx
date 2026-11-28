import { KeyRound, Lock, Mail, RefreshCw, UserPlus } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api, AuthSessionResponse, formatApiError } from '../api/client';
import { ContaAcessoInfo, RoleUsuario } from '../types/ru';
import { FeedbackBanner } from './FeedbackBanner';

interface LoginViewProps {
  onSuccess: (session: AuthSessionResponse) => void;
}

const ROLE_LABEL: Record<RoleUsuario, string> = {
  aluno: 'Aluno',
  cozinha: 'Cozinha',
  gestao: 'Gestão',
};

export function LoginView({ onSuccess }: LoginViewProps) {
  const [modo, setModo] = useState<'entrar' | 'cadastro'>('entrar');
  const [contas, setContas] = useState<ContaAcessoInfo[]>([]);

  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [confirmarSenha, setConfirmarSenha] = useState('');

  // Cadastro de novo aluno
  const [cadNome, setCadNome] = useState('');
  const [cadEmail, setCadEmail] = useState('');
  const [cadVinculo, setCadVinculo] = useState('Discente · Graduação UFLA');
  const [cadSenha, setCadSenha] = useState('');

  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<{ status?: number; message: string } | null>(null);
  const [carregandoContas, setCarregandoContas] = useState(true);
  const [erroContas, setErroContas] = useState<{ status?: number; message: string } | null>(null);

  const carregarContas = useCallback(async () => {
    setCarregandoContas(true);
    setErroContas(null);
    try {
      const res = await api.listarContasLogin();
      setContas(res.contas);
      setEmail((atual) => (atual || res.contas[0]?.email || ''));
    } catch (err) {
      setErroContas(
        formatApiError(err, 'Não foi possível carregar as contas disponíveis no campus.')
      );
    } finally {
      setCarregandoContas(false);
    }
  }, []);

  useEffect(() => {
    void carregarContas();
  }, [carregarContas]);

  const contaSelecionada = contas.find(
    (c) => c.email.toLowerCase() === email.trim().toLowerCase()
  );
  const emPrimeiroAcesso = Boolean(contaSelecionada?.precisaDefinirSenha);

  function selecionarContaRapida(conta: ContaAcessoInfo) {
    setModo('entrar');
    setEmail(conta.email);
    setSenha('');
    setConfirmarSenha('');
    setErro(null);
  }

  async function handleSubmitLogin(e: React.FormEvent) {
    e.preventDefault();
    if (enviando) return;
    setErro(null);

    if (!email.trim() || !senha) {
      setErro({ message: 'Informe o e-mail e a senha da conta.' });
      return;
    }

    if (emPrimeiroAcesso && senha !== confirmarSenha) {
      setErro({ message: 'As senhas informadas não conferem.' });
      return;
    }

    setEnviando(true);
    try {
      const session = emPrimeiroAcesso
        ? await api.claimInitialPassword(email, senha)
        : await api.login(email, senha);
      onSuccess(session);
    } catch (err) {
      setErro(formatApiError(err, 'Não foi possível autenticar.'));
    } finally {
      setEnviando(false);
    }
  }

  async function handleSubmitCadastro(e: React.FormEvent) {
    e.preventDefault();
    if (enviando) return;
    setErro(null);

    if (!cadNome.trim() || !cadEmail.trim() || !cadSenha) {
      setErro({
        message: 'Preencha nome, e-mail e senha para criar sua conta de aluno.',
      });
      return;
    }

    setEnviando(true);
    try {
      const session = await api.registerAluno({
        nome: cadNome,
        email: cadEmail,
        vinculo: cadVinculo,
        senha: cadSenha,
      });
      onSuccess(session);
    } catch (err) {
      setErro(formatApiError(err, 'Não foi possível cadastrar a conta.'));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center px-4 py-10">
      <div className="mx-auto w-full max-w-4xl grid grid-cols-1 gap-8 lg:grid-cols-[1.1fr_1fr] items-start">
        {/* Identidade & Contas do Sistema */}
        <section className="space-y-6 pt-2">
          <div>
            <p className="text-xs font-medium text-teal-700">
              UFLA · Restaurante Universitário
            </p>
            <h1 className="mt-1.5 font-display text-3xl font-bold tracking-tight text-slate-900">
              RU Digital
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-600 max-w-md">
              Acesse com sua conta institucional para visualizar o ambiente correspondente ao seu perfil: consumo e carteira para alunos, fila de produção para cozinha ou administração para gestão.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-100 px-4 py-3">
              <h2 className="text-xs font-semibold text-slate-700">
                Contas disponíveis no campus (clique para preencher)
              </h2>
            </div>

            {erroContas ? (
              <div className="p-4 space-y-3">
                <FeedbackBanner
                  tipo="erro"
                  statusHttp={erroContas.status}
                  titulo="Não foi possível carregar as contas do campus"
                  mensagem={erroContas.message}
                />
                <button
                  type="button"
                  onClick={() => void carregarContas()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Tentar novamente
                </button>
              </div>
            ) : carregandoContas ? (
              <div className="p-4 text-xs text-slate-500">
                Carregando contas disponíveis...
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {contas.map((c) => {
                  const selecionada =
                    modo === 'entrar' &&
                    email.trim().toLowerCase() === c.email.toLowerCase();
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => selecionarContaRapida(c)}
                      className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors cursor-pointer ${
                        selecionada ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-sm font-medium text-slate-900">
                          <span className="truncate">{c.nome}</span>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          <span className="text-xs font-semibold text-teal-700 shrink-0">
                            {ROLE_LABEL[c.role]}
                          </span>
                        </div>
                        <p className="mt-0.5 font-mono text-xs text-slate-500 truncate">
                          {c.email}
                        </p>
                      </div>

                      <span className="text-xs text-slate-500 whitespace-nowrap shrink-0">
                        {c.precisaDefinirSenha
                          ? 'Primeiro acesso'
                          : c.gerenciadaPorAmbiente
                          ? 'Senha do servidor'
                          : 'Senha definida'}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Cartão de Autenticação */}
        <section className="rounded-xl border border-slate-200 bg-white p-6">
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1 mb-6">
            <button
              type="button"
              onClick={() => {
                setModo('entrar');
                setErro(null);
              }}
              className={`rounded-md px-3 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                modo === 'entrar'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Entrar na conta
            </button>
            <button
              type="button"
              onClick={() => {
                setModo('cadastro');
                setErro(null);
              }}
              className={`rounded-md px-3 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                modo === 'cadastro'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Nova conta de aluno
            </button>
          </div>

          {modo === 'entrar' ? (
            <form onSubmit={handleSubmitLogin} className="space-y-4">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">
                  {emPrimeiroAcesso ? 'Definir senha inicial' : 'Entrar no sistema'}
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  {emPrimeiroAcesso
                    ? `Primeiro acesso para ${contaSelecionada?.nome} (${ROLE_LABEL[contaSelecionada!.role]}). Escolha uma senha para proteger esta conta.`
                    : 'Cada conta libera automaticamente apenas as telas permitidas ao seu perfil.'}
                </p>
              </div>

              <div>
                <label
                  htmlFor="login-email"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  E-mail institucional
                </label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="login-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="usuario@ufla.br"
                    className="w-full rounded-lg border border-slate-200 py-2 pl-9 pr-3 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="login-senha"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  {emPrimeiroAcesso ? 'Nova senha (mín. 4 caracteres)' : 'Senha'}
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="login-senha"
                    type="password"
                    required
                    minLength={emPrimeiroAcesso ? 4 : 1}
                    value={senha}
                    onChange={(e) => setSenha(e.target.value)}
                    placeholder="••••••••"
                    className="w-full rounded-lg border border-slate-200 py-2 pl-9 pr-3 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              {emPrimeiroAcesso && (
                <div>
                  <label
                    htmlFor="login-confirmar-senha"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Confirmar nova senha
                  </label>
                  <div className="relative">
                    <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      id="login-confirmar-senha"
                      type="password"
                      required
                      minLength={4}
                      value={confirmarSenha}
                      onChange={(e) => setConfirmarSenha(e.target.value)}
                      placeholder="••••••••"
                      className="w-full rounded-lg border border-slate-200 py-2 pl-9 pr-3 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {erro && (
                <FeedbackBanner
                  tipo="erro"
                  statusHttp={erro.status}
                  titulo="Falha na autenticação"
                  mensagem={erro.message}
                  onFechar={() => setErro(null)}
                />
              )}

              <button
                type="submit"
                disabled={enviando}
                className="w-full rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60 transition-colors cursor-pointer"
              >
                {enviando
                  ? 'Validando...'
                  : emPrimeiroAcesso
                  ? 'Salvar senha e entrar'
                  : 'Entrar'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleSubmitCadastro} className="space-y-4">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">
                  Criar conta de aluno
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Novas contas recebem perfil de Aluno com carteira digital própria.
                </p>
              </div>

              <div>
                <label
                  htmlFor="cad-nome"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Nome completo
                </label>
                <input
                  id="cad-nome"
                  type="text"
                  required
                  value={cadNome}
                  onChange={(e) => setCadNome(e.target.value)}
                  placeholder="Ex: Beatriz Oliveira"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="cad-email"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  E-mail institucional
                </label>
                <input
                  id="cad-email"
                  type="email"
                  required
                  value={cadEmail}
                  onChange={(e) => setCadEmail(e.target.value)}
                  placeholder="beatriz@estudante.ufla.br"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="cad-vinculo"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Curso / Vínculo
                </label>
                <input
                  id="cad-vinculo"
                  type="text"
                  value={cadVinculo}
                  onChange={(e) => setCadVinculo(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="cad-senha"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Senha (mín. 4 caracteres)
                </label>
                <input
                  id="cad-senha"
                  type="password"
                  required
                  minLength={4}
                  value={cadSenha}
                  onChange={(e) => setCadSenha(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                />
              </div>

              {erro && (
                <FeedbackBanner
                  tipo="erro"
                  statusHttp={erro.status}
                  titulo="Não foi possível criar a conta"
                  mensagem={erro.message}
                  onFechar={() => setErro(null)}
                />
              )}

              <button
                type="submit"
                disabled={enviando}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60 transition-colors cursor-pointer"
              >
                <UserPlus className="h-4 w-4" />
                {enviando ? 'Criando conta...' : 'Cadastrar e entrar'}
              </button>
            </form>
          )}
        </section>
      </div>
    </div>
  );
}
