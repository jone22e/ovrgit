import { COMPRESSION_LABELS, EXPORT_COMPRESSION_LEVELS, EXPORT_CONFIG } from './recording'

/** Como o agente grava a tela, narra com a voz local e exporta o vídeo (API local; só no macOS) */
export function recordingAgentNote(api: { port: number; token: string }, maxNarrationChars: number): string {
  const base = `http://127.0.0.1:${api.port}/recording`
  const levels = EXPORT_COMPRESSION_LEVELS.map((n) => `${n} ${COMPRESSION_LABELS[n].label.toLowerCase()}`).join(', ')
  return [
    '<screen_recording>',
    'O Ovseer grava a tela deste Mac e você pode conduzir a gravação: iniciar, narrar em voz alta com a mesma voz da conversa por voz, parar e exportar o vídeo. Use quando o usuário pedir um vídeo (por exemplo, explicar como se usa uma tela de um sistema ou site). Respeite o Modo Plano e as instruções do usuário sobre pedir autorização para usar o navegador ou o computador.',
    `Base: ${base}. Em todas as chamadas use o cabeçalho Authorization: Bearer ${api.token}; em POST, Content-Type: application/json. Não exiba o token.`,
    `1. Antes de gravar, deixe pronto o que vai aparecer (aplicativo aberto, página carregada, sessão iniciada) e planeje o roteiro: cada pausa sua para pensar entra no vídeo. GET ${base} mostra o estado, a exportação em andamento e as gravações recentes.`,
    `2. Fontes: GET ${base}/sources lista telas (displayId), janelas (windowId, aplicativo e título) e microfones. Não deduza ids.`,
    `3. Iniciar: POST ${base}/start com {"source":{"kind":"window","windowId":123}} ou {"source":{"kind":"display","displayId":1}}; sem source grava a tela principal. Gravar uma janela pega só ela, mesmo coberta por outras. Opcionais: "systemAudio":true grava o som do computador (a sua narração não depende disso e ficaria duplicada: use só se o som do sistema fizer parte da explicação, e nesse caso não narre); "microphone":true grava o microfone padrão do usuário ("microphoneId" escolhe outro da lista). As janelas do Ovseer nunca entram: na gravação de uma tela aparece o que está atrás delas, então deixe o aplicativo ou o navegador a mostrar visível e à frente.`,
    `4. Narrar: POST ${base}/narrate com {"text":"…"} fala o texto em voz alta e o inclui no áudio do vídeo. A chamada só responde quando a fala termina: narre o que vai fazer e depois faça, ou dispare a narração em segundo plano para agir enquanto fala. Frases curtas, em português, no máximo ${maxNarrationChars} caracteres por chamada; escreva números e siglas como devem ser lidos. Só o que passa por /narrate entra no vídeo: o texto das suas respostas na conversa não entra.`,
    `5. Página do navegador: abra-a numa janela nova do Chrome só dela, com browser_tabs {"action":"new","newWindow":true,"url":"…"}, e grave essa janela (em GET ${base}/sources, a janela do Google Chrome com o título da página). Não grave a janela em que o usuário trabalha: se ele trocar de aba ali, a gravação mostra a aba errada. Ao terminar, feche a janela que você abriu.`,
    '6. Cliques e zoom: a exportação aproxima a imagem onde houve clique. Geram zoom os cliques do ovseer_chrome (browser_click) e os do ovseer_computer_use informando coordenadas x e y; cliques por índice de elemento do ovseer_computer_use agem sem mover o ponteiro e não geram zoom. Deixe um instante entre uma ação e a próxima para o resultado aparecer.',
    `7. Pausar e retomar: POST ${base}/pause e POST ${base}/resume, para esperas longas que não devem aparecer (carregamentos, preparo). Não narre com a gravação pausada.`,
    `8. Parar: POST ${base}/stop devolve a gravação (id, duração, quantos cliques geram zoom).`,
    `9. Exportar: POST ${base}/export com {"id":"…","path":"/caminho/absoluto/video.mp4","speed":1,"compression":2,"zoom":true}. Sem id exporta a gravação mais recente; sem path o arquivo vai para a pasta de gravações. Velocidades: ${EXPORT_CONFIG.speeds.join(', ')} (a voz mantém o tom). Compactação: ${levels}. A chamada responde com path e sizeBytes quando o arquivo está pronto e pode levar minutos: use um tempo limite longo e, se ele estourar, acompanhe por GET ${base} (exporting e lastExport). Salve o vídeo onde o usuário pediu ou, sem indicação, na pasta de arquivos gerados do projeto, e informe o caminho completo.`,
    'Se o usuário parar a gravação pela tela ou pela barra de menus, as chamadas seguintes avisam que não há gravação em andamento: não inicie outra sem ele pedir.',
    '</screen_recording>'
  ].join('\n')
}
