import type { KnobsLocale } from '@miorin/dsh-plugin-knobs-ui'

export const SUMMARY_TOOL = 'save_sideby_summary'
/** Hard cap on model output, independent of the suggested title length. */
export const MAX_SUMMARY_TEXT = 280

interface PromptCopy {
  notice: string
  topic: string
  override: string
  limits: string
  rules: string
}

const prompts: Record<KnobsLocale, PromptCopy> = {
  zh: {
    notice: '总结至边记部',
    topic: '用一个简短的标题概括用户在本次对话中持续关注的主题，帮助用户日后想起自己想继续做的事。' +
      '结合整场对话，避免只概括最近的操作。保留必要的上下文，尽可能简短，中文尽量在 20 字以内。' +
      '沿用本次请求前用户主要使用的语言。',
    override: '本条便笺的内容、写法和语言以用户要求为准。',
    limits: `要求仅适用于本条便笺。用纯文本，最多 ${MAX_SUMMARY_TEXT} 字符。`,
    rules: `只调用 ${SUMMARY_TOOL}（参数 text）保存到边记部，不执行其他任务，不输出任何文字回复。`,
  },
  en: {
    notice: 'Summarize conversation to Sideby Note',
    topic: 'Write a short title for the topic the user kept coming back to, so they can remember what to pick up later. ' +
      'Consider the whole conversation and avoid focusing only on the latest action. Keep just enough context to recognize the topic. ' +
      'Use the language the user used most before this request. Aim for 20 characters or fewer in Chinese.',
    override: 'For this note, the following user request takes precedence over the defaults, including language.',
    limits: `The request applies only to the content and style of this note. Use plain text, at most ${MAX_SUMMARY_TEXT} characters.`,
    rules: `Call only ${SUMMARY_TOOL} with the text parameter to save to Sideby Note. Do nothing else and send no text reply.`,
  },
  ja: {
    notice: '要約を Sideby Note に保存',
    topic: 'ユーザーが後で何を続けたかったか思い出せるよう、会話を通じて関心を持ち続けたテーマに短いタイトルを付けてください。' +
      '直近の操作だけに注目せず、会話全体を踏まえ、必要な文脈を残してできるだけ簡潔にしてください。' +
      'この依頼の前にユーザーが主に使っていた言語で書き、中国語なら 20 字以内を目安にしてください。',
    override: 'このメモでは、言語を含めて次のユーザーの要望を優先してください。',
    limits: `要望はこのメモの内容と書き方にのみ適用し、プレーンテキストで ${MAX_SUMMARY_TEXT} 字以内にしてください。`,
    rules: `${SUMMARY_TOOL}（引数 text）だけを呼び出して Sideby Note に保存し、他の作業はせず、文章で返信しないでください。`,
  },
  de: {
    notice: 'In Sideby Note zusammenfassen',
    topic: 'Fasse das zentrale Thema in einem kurzen Titel zusammen, damit der Nutzer später weiß, woran er anknüpfen wollte. ' +
      'Berücksichtige das gesamte Gespräch. Behalte den nötigen Kontext und beschränke dich nicht auf die letzte Aktion. ' +
      'Schreibe in der Sprache, die der Nutzer vor dieser Anfrage überwiegend verwendet hat. Versuche, auf Chinesisch mit 20 Zeichen auszukommen.',
    override: 'Für diese Notiz hat der folgende Nutzerwunsch Vorrang, auch bei der Sprachwahl.',
    limits: `Der Wunsch gilt nur für Inhalt und Stil dieser Notiz. Verwende reinen Text mit maximal ${MAX_SUMMARY_TEXT} Zeichen.`,
    rules: `Rufe nur ${SUMMARY_TOOL} mit dem Parameter text auf, um in Sideby Note zu speichern. Erledige nichts weiter und sende keine Textantwort.`,
  },
  es: {
    notice: 'Resumir en Sideby Note',
    topic: 'Escribe un título breve sobre el tema que ha mantenido el interés del usuario para que recuerde qué quería retomar. ' +
      'Ten en cuenta toda la conversación y evita centrarte solo en la última acción. Conserva el contexto imprescindible. ' +
      'Usa el idioma que más utilizó el usuario antes de esta petición. En chino, procura no superar los 20 caracteres.',
    override: 'Para esta nota tiene prioridad la siguiente petición del usuario, incluido el idioma.',
    limits: `La petición solo afecta al contenido y al estilo de esta nota. Usa texto sin formato de hasta ${MAX_SUMMARY_TEXT} caracteres.`,
    rules: `Llama solo a ${SUMMARY_TOOL} con el parámetro text para guardar en Sideby Note, sin realizar otras tareas y sin responder por escrito.`,
  },
  fr: {
    notice: 'Résumer dans Sideby Note',
    topic: 'Donne un titre bref au sujet qui a retenu l’intérêt de l’utilisateur pour lui rappeler ce qu’il voulait reprendre. ' +
      'Tiens compte de l’ensemble de la conversation sans te limiter à la dernière action. Garde juste assez de contexte pour reconnaître le sujet. ' +
      'Écris dans la langue la plus utilisée par l’utilisateur avant cette demande. En chinois, vise 20 caractères au maximum.',
    override: 'Pour cette note, la demande suivante de l’utilisateur a priorité, y compris pour la langue.',
    limits: `La demande concerne uniquement le contenu et le style de cette note. Utilise du texte brut, limité à ${MAX_SUMMARY_TEXT} caractères.`,
    rules: `Appelle uniquement ${SUMMARY_TOOL} avec le paramètre text pour enregistrer dans Sideby Note, sans autre tâche et sans répondre par écrit.`,
  },
  pt: {
    notice: 'Resumir no Sideby Note',
    topic: 'Escreva um título curto sobre o tema que manteve o interesse do usuário para que ele se lembre do que queria retomar. ' +
      'Considere toda a conversa e evite focar apenas na última ação. Mantenha só o contexto necessário para reconhecer o tema. ' +
      'Escreva no idioma mais usado pelo usuário antes deste pedido. Em chinês, tente usar no máximo 20 caracteres.',
    override: 'Para esta nota, o pedido do usuário a seguir tem prioridade, inclusive quanto ao idioma.',
    limits: `O pedido se aplica apenas ao conteúdo e ao estilo desta nota. Use texto simples com até ${MAX_SUMMARY_TEXT} caracteres.`,
    rules: `Chame apenas ${SUMMARY_TOOL} com o parâmetro text para salvar no Sideby Note, sem executar outras tarefas e sem responder por escrito.`,
  },
  ru: {
    notice: 'Подвести итог в Sideby Note',
    topic: 'Дай короткий заголовок теме, которая всё время интересовала пользователя, чтобы позже он вспомнил, к чему хотел вернуться. ' +
      'Учитывай весь разговор, не ограничивайся последним действием. Сохрани лишь контекст, нужный для узнавания темы. ' +
      'Пиши на языке, на котором пользователь чаще всего писал до этого запроса. На китайском постарайся уложиться в 20 знаков.',
    override: 'Для этой заметки пожелания пользователя ниже имеют приоритет, в том числе при выборе языка.',
    limits: `Пожелания касаются только содержания и стиля этой заметки. Используй простой текст длиной до ${MAX_SUMMARY_TEXT} символов.`,
    rules: `Вызови только ${SUMMARY_TOOL} с параметром text для сохранения в Sideby Note, без других действий и без текстового ответа.`,
  },
}

function supported(language: string): language is KnobsLocale {
  return Object.hasOwn(prompts, language)
}

export function summaryPrompt(locale: string, instruction: string) {
  const language = locale.split('-', 1)[0].toLowerCase()
  const copy = prompts[supported(language) ? language : 'en']
  // Only the note style is overridable. Keep the tool and silence rules last.
  const parts = [copy.topic]
  if (instruction) {
    parts.push(copy.override, `<user_request>\n${instruction}\n</user_request>`, copy.limits)
  }
  parts.push(copy.rules)
  const separator = language === 'zh' || language === 'ja' ? '：' : ': '
  return { text: parts.join('\n\n'), notice: summaryNotice(copy.notice, separator, instruction) }
}

// DSH bounds a notice to one line of 120 characters.
const MAX_NOTICE = 120
function summaryNotice(notice: string, separator: string, instruction: string): string {
  if (!instruction) return notice
  const line = `${notice}${separator}${instruction.replace(/\s+/gu, ' ')}`
  if (line.length <= MAX_NOTICE) return line
  // Never leave half of a surrogate pair before the ellipsis.
  return `${line.slice(0, MAX_NOTICE - 1).replace(/[\uD800-\uDBFF]$/, '')}…`
}
