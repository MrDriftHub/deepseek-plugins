export const NS = 'fangxu.brand'
export const dictionaries = {
  zh: { greeting: '你好，有什么可以帮你？' },
  en: { greeting: 'Hello, how can I help you?' },
  ja: { greeting: 'こんにちは。何かお手伝いできますか？' },
  es: { greeting: 'Hola, ¿en qué puedo ayudarte?' },
  fr: { greeting: 'Bonjour, comment puis-je vous aider ?' },
  de: { greeting: 'Hallo, wie kann ich helfen?' },
  ru: { greeting: 'Здравствуйте! Чем я могу помочь?' },
  pt: { greeting: 'Olá, como posso ajudar?' },
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { 'fangxu.brand': 'greeting' }
}
