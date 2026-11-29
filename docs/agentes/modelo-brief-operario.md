# Modelo de brief isolado para agente operário

Este modelo serve somente para **criar briefs de tarefas novas**. Os briefs pendentes existentes já
estão em arquivos individuais: para executá-los, forneça ao agente o caminho do arquivo da tarefa e
`docs/agentes/diretrizes-operario.md`; não copie nem adapte o conteúdo. Para tarefas novas, crie um
arquivo por tarefa com o modelo abaixo. Não inclua tarefas vizinhas do marco nem copie as regras
globais.

```text
Execute somente a tarefa descrita abaixo. Siga docs/agentes/diretrizes-operario.md.
Não procure outros briefs ou documentos de marcos.

TAREFA: [ID e título]
REPOSITÓRIO-FONTE: [repositório que é dono do comportamento]
BRANCH-BASE: [branch-base aprovada]
WORKTREE(S): [um por repositório alterado; inclua o repositório do brief se for diferente]
REFERÊNCIAS NECESSÁRIAS: [arquivos ou seções específicas; "nenhuma" quando não houver]

CONTEXTO: [fatos confirmados necessários para executar; evite histórico amplo]
OBJETIVO: [resultado observável]

PODE ALTERAR: [arquivos/pastas permitidos, incluindo status/registro deste brief]
NÃO ALTERAR: [cópias em vendor/, manifests de integração, arquivos compartilhados e outros limites]

DECISÕES APROVADAS: [decisões pertinentes; "nenhuma" quando não houver]
DEPENDÊNCIAS: [tarefas anteriores; "nenhuma" quando não houver]

CRITÉRIOS DE ACEITE:
- [resultado observável e testável]
- [caso negativo, autorização ou segurança, quando aplicável]

VALIDAÇÃO: [comandos e testes requeridos]
STATUS/REGISTRO: atualize automaticamente este brief ao iniciar e ao terminar; não edite o índice
compartilhado do marco. Ao terminar testes sem revisão/integração, use
"Implementada — aguardando revisão/integração", não "Concluída".
```
