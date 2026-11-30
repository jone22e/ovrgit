# Biblioteca compartilhada de skills

O catálogo é global no servidor do Ovseer, independente do workspace. Cada usuário autenticado pode consultar e criar skills. Só o autor edita; a versão enviada na edição impede sobrescrever uma alteração concorrente.

No app, abra **Biblioteca de skills** pelo ícone de camadas na barra lateral ou pelo menu da conta. Criar e editar publica o conteúdo para todos os usuários. Ativar é uma escolha local. A versão instalada permanece até o usuário escolher atualizar; desativar remove somente os diretórios gerenciados pelo app.

As skills ativadas são instaladas nas pastas de skills pessoais do Codex (`~/.agents/skills`) e do Claude (`~/.claude/skills`), em diretórios com prefixo `ovseer-`. Cada instalação tem identificação de origem; o app recusa substituir pastas não identificadas ou links externos. O conteúdo já instalado funciona sem rede. A biblioteca e a publicação exigem conexão com a conta do Ovseer.

Cada skill contém nome, descrição de quando usar, instruções Markdown, compatibilidade e até 20 arquivos de texto em `scripts/`, `references/` ou `assets/`, com limite total de 48 KB. O `SKILL.md` é gerado a partir desses campos. Instalar não executa scripts.

Os agentes recebem uma nota com a API local autenticada:

- `GET /skills`: catálogo com ativação local.
- `GET /skills/{id}`: conteúdo completo.
- `POST /skills`: publicar uma skill quando o usuário solicitar.
- `PUT /skills/{id}`: editar, incluindo `version` atual.
- `POST /skills/{id}/enable`: ativar ou desativar com `{"enabled":true}` ou `false`.

O token local não é enviado como conteúdo da skill; a integração com o servidor usa a conta conectada. Os agentes são instruídos a publicar somente a pedido do usuário e a não incluir credenciais, dados pessoais ou caminhos específicos do computador.

## Servidor e disponibilização

As rotas remotas estão em `/api/ovrgit/skills`, usando os tokens de integração existentes. A implementação correspondente fica no repositório `/Users/jone/Flexi/ovseer`, em `backend/skills/`. A nova tabela é definida em `backend/postgres/skills.sql` e carregada pela inicialização do store, após o schema principal. Esse arquivo é uma adição; migrations anteriores não foram alteradas.

A biblioteca depende de publicar o backend e uma versão do app. Preparar o código não publica nem aplica a tabela no banco em execução.
