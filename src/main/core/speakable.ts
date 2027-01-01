/** Prepares text for speech: spells out German numbers, amounts and abbreviations. */
const GERMAN = /\b(der|die|das|dem|den|und|ist|sind|nicht|ein|eine|ich|du|wir|für|mit|von|zu|am|im|es|wird|auf|auch|oder)\b/gi
const OTHER = /\b(the|and|is|are|of|to|you|it|this|that|i|my|for|el|la|los|las|que|de|por|para|con|es|une?|le|les|et|est|pour|dans|il|di|che|non|per|o|os|as|em|um|uma|não|com)\b/gi
const count = (t: string, r: RegExp): number => t.match(r)?.length ?? 0
/** More German function words than those of other languages. */
const isGerman = (t: string): boolean => count(t, GERMAN) > count(t, OTHER)
const SHORT: [RegExp, string][] = [
  [/\bz\.\s?B\./g, 'zum Beispiel'], [/\bd\.\s?h\./g, 'das heißt'], [/\bu\.\s?a\./g, 'unter anderem'], [/\busw\./g, 'und so weiter'],
  [/\bbzw\./g, 'beziehungsweise'], [/\bca\./g, 'circa'], [/\bNr\./g, 'Nummer'], [/\bevtl\./g, 'eventuell'], [/\binkl\./g, 'inklusive']
]
export function speakable(text: string): string {
  if (!isGerman(text)) return text
  let t = text
  for (const [r, s] of SHORT) t = t.replace(r, s)
  t = t.replace(/\b\d{1,3}(?:\.\d{3})+(?![\d.]*\d)/g, (n) => n.replace(/\./g, ''))
  t = t.replace(/\b(\d+),(\d{2})\s?(?:€|EUR\b|Euro\b)/g, (_, e: string, c: string) => (c === '00' ? `${e} Euro` : `${e} Euro ${Number(c)}`))
  t = t.replace(/(\d)\s?€/g, '$1 Euro').replace(/(\d)\s?%/g, '$1 Prozent').replace(/(\d)\s?°C/g, '$1 Grad Celsius')
  return t.replace(/\b(\d+),(\d+)\b/g, (_, a: string, b: string) => `${a} Komma ${[...b].join(' ')}`)
}
