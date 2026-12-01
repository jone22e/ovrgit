# Biblioteca compartilhada de skills

O catálogo é global no servidor do Ovseer, independente do workspace. Cada usuário autenticado pode consultar e criar skills. Só o autor edita; a versão enviada na edição impede sobrescrever uma alteração concorrente.

No app, abra **Biblioteca de skills** pelo ícone de camadas na barra lateral ou pelo menu da conta. Criar e editar publica o conteúdo para todos os usuários. Ativar é uma escolha local. Quem ativou uma skill recebe as edições do autor automaticamente: o app confere a biblioteca ao abrir, a cada 15 minutos e ao consultar a biblioteca, e instala a versão nova de cada skill ativada que mudou (o autor, ao editar, já fica com a cópia local atualizada). Sem conta conectada ou sem rede, a versão instalada permanece e a conferência seguinte tenta de novo. Desativar remove somente os diretórios gerenciados pelo app.

As skills ativadas são instaladas nas pastas de skills pessoais do Codex (`~/.agents/skills`) e do Claude (`~/.claude/skills`), em diretórios com prefixo `ovseer-`. Cada instalação tem identificação de origem; o app recusa substituir pastas não identificadas ou links externos. O conteúdo já instalado funciona sem rede. A biblioteca e a publicação exigem conexão com a conta do Ovseer.

Os cartões e o detalhe mostram quantos usuários distintos têm uma instalação registrada. Cada conta conta uma única vez por skill, mesmo ao atualizar, reinstalar ou usar outro computador; desativar não reduz esse histórico. O registro só é enviado depois de instalar com sucesso, sem nome ou identificador do computador. Ao abrir a biblioteca, o app também registra as skills já instaladas, incluindo instalações de versões anteriores. Não existe histórico anterior no servidor: instalações antigas desativadas antes desse registro não podem ser recuperadas. Falhas no envio não impedem a instalação local; a próxima consulta tenta registrar novamente as skills ainda instaladas. Servidores antigos mostram “Contagem indisponível”.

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

A contagem usa a nova tabela de `backend/postgres/skill-installations.sql`, carregada após `skills.sql`. O schema anterior não foi alterado. `POST /api/ovrgit/skills/installations` recebe `{"skillIds":["uuid"]}` e registra a conta autenticada; catálogo e detalhe retornam `installCount` agregado, sem expor quem instalou.
