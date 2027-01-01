/** Translations. English source strings are the keys; a missing entry falls back to English. */
import de from './locales/de.json' with { type: 'json' }
import es from './locales/es.json' with { type: 'json' }
import fr from './locales/fr.json' with { type: 'json' }
import it from './locales/it.json' with { type: 'json' }
import ja from './locales/ja.json' with { type: 'json' }
import pt from './locales/pt.json' with { type: 'json' }
import zh from './locales/zh.json' with { type: 'json' }

export const LANGUAGES = { en: 'English', de: 'Deutsch', es: 'Español', fr: 'Français', it: 'Italiano', pt: 'Português (Brasil)', zh: '简体中文', ja: '日本語' } as const
export type Language = keyof typeof LANGUAGES
const DICT: Record<Language, Record<string, string>> = { en: {}, de, es, fr, it, pt, zh, ja }
let current: Language = 'en'

export const language = (): Language => current
/** BCP 47 tag for dates and numbers. */
export const locale = (): string => ({ pt: 'pt-BR', zh: 'zh-CN' } as Partial<Record<Language, string>>)[current] ?? current
export function setLanguage(wanted: string): Language {
  const base = wanted.toLowerCase().split('-')[0]!
  current = base in LANGUAGES ? (base as Language) : 'en'
  return current
}
export function tr(text: string, values?: Record<string, string | number>): string {
  const s = DICT[current][text] ?? text
  return values ? s.replace(/\{(\w+)\}/g, (all, k: string) => String(values[k] ?? all)) : s
}
