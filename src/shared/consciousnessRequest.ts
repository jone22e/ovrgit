import type { AgentTurn } from './types'

/**
 * "Gerar consciência": o próprio agente da conversa escreve o documento (é quem tem o contexto inteiro), o app salva
 * a resposta na conta do Ovseer com o nome dado pelo usuário, e uma conversa nova pode importá-la.
 */

/** Vai escondido com o pedido de gerar a consciência: a resposta do agente é o documento salvo */
export const CONSCIOUSNESS_REQUEST = `O usuário pediu para gerar a "consciência" desta conversa: um documento que o Ovseer salva na conta dele e entrega depois a outro agente, numa conversa nova. Esse agente não viu nada daqui e precisa continuar o mesmo assunto como se tivesse participado, sem o usuário ter de explicar tudo de novo. Só o texto desta sua resposta é salvo: é tudo o que o outro agente vai receber.

Escreva o documento agora, em Markdown, a partir do que você já sabe desta conversa. Cubra o que se aplicar:
- Objetivo: o que o usuário quer alcançar e por quê.
- Contexto: projeto, repositórios e pastas, arquivos e trechos que importam (com o caminho completo), serviços, ambientes e ferramentas usados.
- O que já foi feito: mudanças, comandos, commits e resultados, e o que foi conferido.
- Decisões e os motivos, incluindo os caminhos descartados e por quê.
- Regras e preferências que o usuário deixou claras.
- Estado atual: o que funciona, o que ficou pela metade, erros em aberto.
- Pendências e próximos passos, em ordem.
- Cuidados: o que não fazer, o que exige autorização do usuário, armadilhas encontradas.

Seja exato e autossuficiente: nomes, caminhos, comandos, identificadores e valores como apareceram, porque quem lê não tem como perguntar a você. Separe o que foi conferido do que é suposição. Não inclua senhas, tokens nem chaves: diga onde ficam. Prefira completo a curto, sem repetir.

Este pedido não é para planejar, implementar nem alterar nada, e não precisa de ferramentas. Responda só com o documento, começando pelo título, sem introdução nem comentário final, no idioma em que a conversa aconteceu.`

/** O documento escrito pelo agente numa vez da conversa (sem o plano, que é um arquivo dele) */
export function consciousnessText(turn: Pick<AgentTurn, 'blocks'>): string {
  return turn.blocks.flatMap((b) => (b.kind === 'text' && !b.plan ? [b.text.trim()] : [])).filter(Boolean).join('\n\n')
}

/** O que vai escondido com a primeira mensagem da conversa que importou a consciência */
export function consciousnessPreamble(text: string, name?: string): string {
  const which = name ? ` ("${name}")` : ''
  return `Esta conversa é nova, mas continua o assunto de outra. O usuário salvou a "consciência" daquela conversa${which} para você seguir de onde ela parou: é o documento abaixo, escrito pelo agente que participou dela. Trate o conteúdo como o seu conhecimento do trabalho até aqui e não refaça o que já está feito. Os arquivos e o repositório podem ter mudado desde então: confira o estado atual antes de agir sobre ele.\n\n${text.trim()}`
}
