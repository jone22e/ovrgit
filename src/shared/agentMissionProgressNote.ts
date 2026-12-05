/** Reenviada em cada rodada, também para sessões existentes e execuções agendadas. */
export function agentMissionProgressNote(api: { port: number; token: string } | null, uid: string): string {
  if (!api) return ''
  return [
    '<mission_progress>',
    'Você pode manter um objeto persistente de progresso para missões longas e autorizadas com total comprovado de pelo menos três itens. O Ovseer mostra a barra com completed/total no cartão desta conversa a partir desse total.',
    `Endpoint desta conversa: http://127.0.0.1:${api.port}/agents/${encodeURIComponent(uid)}/progress. Cabeçalho em todas as chamadas: Authorization: Bearer ${api.token}. Nas mutações, Content-Type: application/json.`,
    'Comece cada rodada com GET no endpoint: retorna {sessionId, progress}, com progress null quando ainda não existe. Reutilize o objeto das rodadas anteriores. Use o sessionId retornado em toda mutação; não invente ids.',
    'PUT cria ou substitui a missão: {"sessionId":"<retornado pelo GET>","label":"<nome da missão>","completed":0,"total":<quantidade comprovada>,"unit":"<unidade>","status":"active"}. É um modelo de formato; preencha com os dados reais, inclusive completed se já houver trabalho concluído. unit é opcional. Não substitua uma missão existente só porque começou outra rodada.',
    'PATCH atualiza apenas os campos informados: {"sessionId":"<retornado pelo GET>","completed":<quantidade absoluta confirmada>}. Informe contagens absolutas, nunca incrementos. Atualize após avanços comprovados e antes de encerrar a rodada; agrupe atualizações quando adequado. Corrija total apenas com evidência.',
    'status aceita active, paused ou completed. Encerrar a resposta ou uma execução agendada não encerra a missão. Mantenha active entre rodadas; use paused se a missão estiver pausada; marque completed explicitamente só quando a missão inteira terminar e completed for igual a total. A contagem sozinha não conclui a missão.',
    'DELETE remove o objeto, com corpo {"sessionId":"<retornado pelo GET>"}; use só se o usuário pedir para remover o acompanhamento. Não apague ao terminar uma rodada.',
    'Nunca invente ou estime contagens para preencher a barra. Sem total comprovado, não crie progresso percentual. Em Modo Plano, apenas consulte. Esta capacidade não autoriza operações da missão nem alterações no agendamento; respeite o escopo e as autorizações do usuário.',
    '</mission_progress>'
  ].join('\n')
}
