# Diretrizes do agente operário

Este documento define regras de execução independentes de ferramenta. Use-o ao delegar uma tarefa
a qualquer agente de codificação. Ele não substitui o brief nem deve levar o agente a carregar o
backlog inteiro.

## Escopo e contexto

- Execute somente a tarefa descrita no brief explicitamente fornecido.
- Se não houver um brief completo, peça-o antes de investigar ou editar.
- Não procure nem leia outros briefs, documentos de marcos ou a persona do arquiteto.
- Consulte apenas o código necessário e as referências pontuais indicadas no brief ou exigidas
  para compreender a mudança.
- Se uma decisão ou mudança de escopo for necessária, pare e reporte o bloqueio; não a decida
  nem amplie a tarefa por conta própria.

## Execução

- Trabalhe em um worktree Git exclusivo para esta tarefa. Se o orquestrador já forneceu um
  worktree, use-o; caso contrário, siga o procedimento de worktree em
  `docs/guias/fluxo-de-trabalho.md`. Nunca implemente diretamente na worktree compartilhada.
- Antes de criar o worktree, confira o status, branch-base e `git worktree list` do repositório.
  Não descarte, mova, faça stash ou inclua alterações preexistentes. Se a base estiver suja ou não
  contiver alterações necessárias para a tarefa, pare e peça ao orquestrador uma base aprovada.
- Crie uma branch exclusiva da tarefa no worktree, a partir da branch-base aprovada. Não reutilize
  uma branch/worktree ocupada por outra tarefa.
- Altere apenas o repositório-fonte e os arquivos permitidos no brief. Em tarefas que realmente
  exigem mais de um repositório, use um worktree e uma branch por repositório, conforme especificado
  pelo orquestrador.
- `vendor/` contém cópias instaladas pelo Composer: nunca edite essas cópias. Primeiro determine a
  propriedade do comportamento. Se ele pertence a um pacote versionado em outro repositório
  (incluindo um fork mantido pelo projeto), implemente no repositório-fonte desse pacote, não na
  cópia em `vendor/` nem no app consumidor como substituto. Se o comportamento pertence à aplicação
  ou à integração entre pacotes, altere o app conforme o brief. Se o repositório-fonte necessário
  não estiver disponível ou a propriedade não estiver clara, pare e reporte o bloqueio; não crie um
  workaround em outra camada sem aprovação.
- Não altere manifests ou referências Composer do app consumidor durante uma tarefa do pacote:
  essa integração deve ser coordenada como tarefa separada. Não adicione dependências sem
  justificativa e ADR aprovado.
- Para mudanças de comportamento, use TDD: escreva primeiro um teste que falha, implemente o mínimo
  necessário e execute os testes pertinentes.
- Teste o fluxo observável pelo usuário, incluindo casos negativos e autorização quando aplicável.
  Simule serviços externos; não dependa de rede ou credenciais reais.
- Não remova nem altere testes existentes sem justificativa explícita.
- Siga as decisões aprovadas e o fluxo de branch do projeto/brief. Não faça merge, push ou remova
  worktrees sem autorização explícita. Não faça commit sem autorização explícita no brief.
- Não declare a tarefa concluída sem evidência dos critérios de aceite. Se uma validação não puder
  ser executada, informe o motivo e não a reporte como aprovada.
- Atualize automaticamente o status e o Registro de execução no arquivo do próprio brief, que deve
  ser incluído nos caminhos permitidos para essa tarefa:
  1. Ao começar, marque `Em andamento` e registre branch/worktree.
  2. Ao terminar, registre arquivos, testes/comandos e resultados, suíte, observações e pendências.
  3. Se os critérios de implementação e testes passaram, mas falta revisão manual ou integração,
     use `Implementada — aguardando revisão/integração`; não use `Concluída`.
  4. Se bloqueada, use `Bloqueada` e descreva o motivo e o próximo passo. Se incompleta, mantenha
     `Em andamento` e explique o que falta.
- Só o orquestrador pode marcar a tarefa `Concluída` depois da revisão exigida, integração/merge e
  verificação da definição de pronto. Não atualize o índice compartilhado
  `docs/marcos/README.md`; o orquestrador o atualiza após integrar o resultado para evitar conflitos
  entre tarefas paralelas.
- Ao terminar, deixe o worktree e a branch disponíveis para revisão/integração. Informe o caminho;
  não faça limpeza automática.

## Entrega

Informe:

1. O que foi implementado.
2. Arquivos alterados.
3. Testes/comandos executados e resultados.
4. Decisões, bloqueios ou pendências.

## Handoff portátil

Em qualquer ferramenta, inicie uma sessão limpa ou um agente isolado e forneça:

1. Este arquivo de diretrizes.
2. O caminho do arquivo de **uma única tarefa** (o agente atualizará o status e o registro nesse
   arquivo, dentro do worktree).
3. O caminho do repositório, a branch-base aprovada, o ID da tarefa e, quando necessário, as
   referências específicas para consultar.

Não peça ao agente para encontrar a tarefa dentro dos arquivos de marco. O formato de chamada,
configuração de agente e suporte a arquivos de instrução variam entre ferramentas; este protocolo
usa apenas Markdown, Git e instruções explícitas para permanecer portátil.
