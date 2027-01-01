/** Sets the language before any other module of the interface builds its texts. */
import { setLanguage } from '../shared/i18n.ts'
document.documentElement.lang = setLanguage(window.cubix.language)
export { locale, tr } from '../shared/i18n.ts'
