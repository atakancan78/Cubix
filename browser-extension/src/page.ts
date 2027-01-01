/**
 * Runs inside web pages (isolated from the page's own scripts): describes the page as text, fills fields and clicks.
 * It never decides anything: Cubix asks the user first and passes the expected state along with every click.
 */
interface Info { kind: string; label: string; submits: boolean; search: boolean; download: boolean; leaves: string; guard: string; fields: { label: string; value: string }[]; newTab: string }
type Result = Record<string, unknown>

const PROTECTED = /^(cc-|current-password|new-password|one-time-code|transaction-)/
const CARDLIKE = /(card.?number|kartennummer|cvc|cvv|security.?code|prüfnummer|iban|passwor[dt]|kennwort|passcode|\bpin\b|\btan\b)/i
const CAPTCHA = /recaptcha|hcaptcha|turnstile|captcha|arkoselabs|datadome|geetest/i

const state = globalThis as unknown as { __cubix?: { run: (cmd: string, a: Record<string, unknown>) => unknown } }
if (!state.__cubix) {
  let refs = new Map<string, WeakRef<Element>>(), ids = new WeakMap<Element, string>(), next = 1
  const OVERLAY = 'cubix-browser-agent'
  const text = (s: string | null | undefined, n = 160): string => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
  const refOf = (el: Element): string => { let r = ids.get(el); if (!r) { r = `e${next++}`; ids.set(el, r) } refs.set(r, new WeakRef(el)); return r }
  const find = (r: unknown): HTMLElement => { const el = refs.get(String(r))?.deref(); if (!el?.isConnected) throw new Error(`The element ${String(r)} is no longer on the page. Read the page again.`); return el as HTMLElement }
  const visible = (el: Element): boolean => {
    const s = getComputedStyle(el)
    if (s.display === 'none' || s.visibility === 'hidden' || s.visibility === 'collapse' || Number(s.opacity) < 0.02) return false
    const b = el.getBoundingClientRect()
    return s.display === 'contents' || b.width > 0 || b.height > 0 || el.children.length > 0
  }
  const root = (el: Element): Document | ShadowRoot => el.getRootNode() as Document | ShadowRoot
  const byIds = (el: Element, attr: string): string => (el.getAttribute(attr) ?? '').split(/\s+/).filter(Boolean).map((i) => text(root(el).getElementById?.(i)?.textContent)).filter(Boolean).join(' ')
  const labelOf = (el: Element): string => {
    const f = el as HTMLInputElement
    const label = f.labels?.length ? [...f.labels].map((l) => { const c = l.cloneNode(true) as Element; c.querySelectorAll('input,select,textarea,button').forEach((x) => x.remove()); return text(c.textContent) }).filter(Boolean).join(' ') : ''
    const own = byIds(el, 'aria-labelledby') || text(el.getAttribute('aria-label')) || label
    if (own) return own
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) {
      if (/^(submit|button|reset)$/.test(f.type)) return text(f.value) || (f.type === 'submit' ? 'Submit' : f.type)
      const group = text(el.closest('fieldset')?.querySelector('legend')?.textContent, 60)
      return text(f.placeholder) || text(el.getAttribute('title')) || text(f.alt) || (group && `${group}: ${f.name}`) || text(f.name) || text(f.id)
    }
    return text((el as HTMLElement).innerText ?? el.textContent, 120) || text(el.getAttribute('title')) || text(el.querySelector('img[alt]')?.getAttribute('alt')) || text(el.querySelector('svg title')?.textContent) || text(el.getAttribute('name')) || text(el.id)
  }
  const isProtected = (el: Element): boolean => el instanceof HTMLInputElement && (el.type === 'password' || PROTECTED.test(el.autocomplete) || CARDLIKE.test(`${el.name} ${el.id} ${labelOf(el)}`))
  const kindOf = (el: Element): string => {
    const role = el.getAttribute('role'), t = el.tagName
    if (t === 'INPUT') { const y = (el as HTMLInputElement).type; return y === 'checkbox' || y === 'radio' ? y : /^(submit|button|reset|image)$/.test(y) ? 'button' : y === 'text' && role === 'combobox' ? 'combobox' : y === 'hidden' ? '' : y === 'file' ? 'file' : /^(date|time|datetime-local|month|week|number|email|tel|url|search|range|color|password)$/.test(y) ? `${y} field` : 'text field' }
    if (t === 'SELECT') return 'select'
    if (t === 'TEXTAREA') return 'text field'
    if ((el as HTMLElement).isContentEditable && !(el.parentElement as HTMLElement | null)?.isContentEditable) return 'text field'
    if (role && /^(button|link|checkbox|radio|tab|menuitem|menuitemcheckbox|menuitemradio|option|switch|combobox|textbox|slider)$/.test(role)) return role === 'textbox' ? 'text field' : role
    if (t === 'BUTTON' || t === 'SUMMARY') return 'button'
    if (t === 'A' && (el as HTMLAnchorElement).href) return 'link'
    if (el.hasAttribute('onclick')) return 'button'
    if (el instanceof HTMLElement && el.childElementCount < 4 && getComputedStyle(el).cursor === 'pointer' && el.parentElement && getComputedStyle(el.parentElement).cursor !== 'pointer' && !el.closest('a,button,label,[role]') && !el.querySelector('a,button,input,select,textarea,[role]')) return 'button'
    return ''
  }
  const valueOf = (el: Element): string => {
    if (isProtected(el)) return (el as HTMLInputElement).value ? '(filled in by the user, hidden)' : ''
    if (el instanceof HTMLSelectElement) return [...el.selectedOptions].map((o) => text(o.textContent, 80)).join(', ')
    if (el instanceof HTMLInputElement && el.type === 'file') return [...(el.files ?? [])].map((f) => f.name).join(', ')
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return text(el.value, 300)
    return (el as HTMLElement).isContentEditable ? text((el as HTMLElement).innerText, 300) : ''
  }
  const checkedOf = (el: Element): boolean | null => (el instanceof HTMLInputElement && /^(checkbox|radio)$/.test(el.type) ? el.checked : el.hasAttribute('aria-checked') ? el.getAttribute('aria-checked') === 'true' : null)
  const requiredOf = (el: Element): boolean => (el as HTMLInputElement).required || el.getAttribute('aria-required') === 'true'
  const errorOf = (el: Element): string => {
    const own = byIds(el, 'aria-errormessage') || (el.getAttribute('aria-invalid') === 'true' ? byIds(el, 'aria-describedby') || 'marked as invalid' : '')
    const f = el as HTMLInputElement
    return own || (f.willValidate && !f.validity.valid && (f.value || f.matches(':user-invalid')) ? text(f.validationMessage) : '')
  }
  const describe = (el: Element, kind: string): string => {
    const o = [`[${refOf(el)}] ${kind} "${labelOf(el)}"`], v = valueOf(el), c = checkedOf(el)
    if (c !== null) o.push(c ? 'checked' : 'not checked')
    if (/field|select|combobox|file/.test(kind)) o.push(`value="${v}"`)
    if (isProtected(el)) o.push('PROTECTED: only the user may fill this in')
    if (requiredOf(el)) o.push('required')
    if (el instanceof HTMLSelectElement) o.push(`${el.multiple ? 'multiple ' : ''}options: ${[...el.options].slice(0, 40).map((x) => text(x.textContent, 60) || `(empty)`).join(' | ')}${el.options.length > 40 ? ` | … ${el.options.length} in total` : ''}`)
    if (el instanceof HTMLInputElement) for (const a of ['min', 'max', 'pattern', 'accept'] as const) if (el.getAttribute(a)) o.push(`${a}=${text(el.getAttribute(a), 60)}`)
    if (kind === 'link') { const u = (el as HTMLAnchorElement).href ?? ''; if (u) o.push(`-> ${text(u.startsWith(location.origin) ? u.slice(location.origin.length) || '/' : u, 140)}`) }
    if ((el as HTMLInputElement).disabled || el.getAttribute('aria-disabled') === 'true') o.push('disabled')
    if (el.getAttribute('aria-expanded')) o.push(el.getAttribute('aria-expanded') === 'true' ? 'open' : 'closed')
    if (el.getAttribute('aria-selected') === 'true') o.push('selected')
    const e = errorOf(el); if (e) o.push(`ERROR: ${e}`)
    return o.join(', ')
  }
  /** The page as readable lines in document order. */
  const lines = (): string[] => {
    const out: string[] = []; let buf = '', n = 0
    const flush = (): void => { const t = buf.replace(/\s+/g, ' ').trim(); if (t) out.push(t); buf = '' }
    const walk = (node: Node): void => {
      if (n++ > 60_000) return
      if (node.nodeType === Node.TEXT_NODE) { buf += node.textContent ?? ''; return }
      if (!(node instanceof Element) || node.localName === OVERLAY || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|HEAD|LINK|META)$/.test(node.tagName) || node.getAttribute('aria-hidden') === 'true' && !node.querySelector('input,select,textarea,button,a')) return
      const tag = node.tagName, input = tag === 'INPUT' ? (node as HTMLInputElement) : null
      // Styled check boxes and file fields often hide the real element behind a visible label.
      const styled = input && /^(checkbox|radio|file)$/.test(input.type) && [...(input.labels ?? [])].some(visible)
      if (!styled && !visible(node)) return
      if (tag === 'IFRAME') { flush(); const s = (node as HTMLIFrameElement).src; if (CAPTCHA.test(s) || CAPTCHA.test(node.getAttribute('title') ?? '')) out.push('CAPTCHA (security check): only the user may solve it'); return }
      const kind = kindOf(node)
      if (kind) { flush(); out.push(describe(node, kind)); if (kind === 'button' || kind === 'link' || /field|select|checkbox|radio|file|option|tab|menuitem|switch/.test(kind)) return }
      if (/^H[1-6]$/.test(tag)) { flush(); buf = `${'#'.repeat(Number(tag[1]))} ` }
      if (tag === 'IMG') { const a = text((node as HTMLImageElement).alt, 80); if (a) buf += ` (image: ${a}) `; return }
      const role = node.getAttribute('role'), modal = role === 'dialog' || role === 'alertdialog' || (tag === 'DIALOG' && (node as HTMLDialogElement).open)
      if (role === 'alert' || role === 'status') { flush(); buf = 'MESSAGE: ' }
      if (modal) { flush(); out.push('--- dialog in front of the page ---') }
      const s = getComputedStyle(node).display, block = !/^(inline|contents|none)/.test(s)
      if (tag === 'TD' || tag === 'TH') buf += ' | '; else if (block) flush()
      for (const c of (node.shadowRoot ?? node).childNodes) walk(c)
      if (node.shadowRoot) node.querySelectorAll(':scope > *').forEach((c) => { if (c.assignedSlot) walk(c) })
      if (tag === 'LI' || (block && tag !== 'TD' && tag !== 'TH')) flush()
      if (modal) out.push('--- end of dialog ---')
    }
    walk(document.body ?? document.documentElement); flush()
    return out.filter((l, i) => l !== out[i - 1])
  }
  const formOf = (el: Element): HTMLFormElement | null => (el as HTMLButtonElement).form ?? el.closest('form')
  const submitter = (el: Element): boolean => {
    const b = el.closest('button,input') as HTMLButtonElement | null
    return !!b && !!formOf(b) && /^(submit|image)$/.test(b.type)
  }
  const isSearch = (f: HTMLFormElement): boolean => {
    const fields = [...f.elements].filter((e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) && !/^(hidden|submit|button|image|reset)$/.test((e as HTMLInputElement).type)) as HTMLInputElement[]
    return f.method !== 'post' && !fields.some((e) => isProtected(e) || e.type === 'email' || e.type === 'tel' || e.type === 'file') && fields.length > 0 && (fields.length === 1 || f.getAttribute('role') === 'search') && fields.some((e) => e.type === 'search' || /^(q|query|s|search|suche|suchbegriff|keyword|k)$/i.test(e.name) || !!e.closest('[role=search]'))
  }
  const inspect = (el: HTMLElement, viaKey = false): Info => {
    const f = formOf(el), submits = viaKey ? !!f : submitter(el), scope: ParentNode = f ?? el.closest('[role=dialog],dialog,main') ?? document
    const fields = [...scope.querySelectorAll('input,select,textarea,[contenteditable]')].filter((e) => kindOf(e) && !/button/.test(kindOf(e)) && (checkedOf(e) !== false) && (visible(e) || checkedOf(e))).slice(0, 60)
      .map((e) => ({ label: labelOf(e), value: isProtected(e) ? ((e as HTMLInputElement).value ? '••••••' : '') : checkedOf(e) ? 'x' : valueOf(e) }))
    const a = el.closest('a') as HTMLAnchorElement | null, action = submits && f ? ((el as HTMLButtonElement).formAction && el.hasAttribute('formaction') ? (el as HTMLButtonElement).formAction : f.action || location.href) : ''
    const info = { kind: kindOf(el) || el.tagName.toLowerCase(), label: labelOf(el), submits, search: !!f && isSearch(f), download: !!a && (a.hasAttribute('download') || /\.(exe|msi|zip|7z|rar|dmg|apk|bat|cmd|ps1|iso)([?#]|$)/i.test(a.href)), leaves: action || a?.href || '', fields, newTab: a?.target === '_blank' && /^https?:/.test(a.href) ? a.href : '' }
    return { ...info, guard: JSON.stringify([location.origin, info.label, submits, info.leaves, fields]) }
  }
  const fire = (el: Element, ...types: string[]): void => { for (const t of types) el.dispatchEvent(new Event(t, { bubbles: true, composed: true })) }
  const setNative = (el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, v: string): void => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, v)
  }
  const norm = (s: string): string => s.normalize('NFKD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase()
  const YES = /^(true|yes|on|1|x|checked|ja)$/i, NO = /^(false|no|off|0|unchecked|nein|)$/i
  const press = (el: HTMLElement): void => {
    const b = el.getBoundingClientRect(), o = { bubbles: true, cancelable: true, composed: true, clientX: b.x + b.width / 2, clientY: b.y + b.height / 2, button: 0, view: window }
    el.dispatchEvent(new PointerEvent('pointerover', o)); el.dispatchEvent(new MouseEvent('mouseover', o))
    el.dispatchEvent(new PointerEvent('pointerdown', { ...o, buttons: 1 })); el.dispatchEvent(new MouseEvent('mousedown', { ...o, buttons: 1 })); el.focus?.({ preventScroll: true })
    el.dispatchEvent(new PointerEvent('pointerup', o)); el.dispatchEvent(new MouseEvent('mouseup', o)); el.click()
  }
  const usable = (el: HTMLElement): void => {
    if ((el as HTMLInputElement).disabled || el.getAttribute('aria-disabled') === 'true') throw new Error(`"${labelOf(el)}" is disabled. Something else is probably missing first.`)
    el.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior })
  }
  const reachable = (el: HTMLElement): void => {
    const t = visible(el) ? el : ((el as HTMLInputElement).labels?.[0] ?? el), b = t.getBoundingClientRect()
    if (!b.width || !b.height) return
    const at = (root(t) as DocumentOrShadowRoot & { elementFromPoint: Document['elementFromPoint'] }).elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)
    if (at && at.localName !== OVERLAY && at !== t && !t.contains(at) && !at.contains(t) && !(el as HTMLInputElement).labels?.length) throw new Error(`"${labelOf(el)}" is covered by something else (${text((at as HTMLElement).innerText, 60) || at.tagName.toLowerCase()}). Close that first.`)
  }
  const fill = (el: HTMLElement, value: string): string => {
    if (isProtected(el)) throw new Error('This field is protected (password, card or code). Only the user may fill it in: use browser_handover.')
    if ((el as HTMLInputElement).readOnly && !/combobox/.test(kindOf(el))) throw new Error('This field is read-only. It is probably set through another element.')
    usable(el)
    if (el instanceof HTMLSelectElement) {
      const want = norm(value), opts = [...el.options], score = (o: HTMLOptionElement): number => { const t = norm(o.textContent ?? ''); return t === want || norm(o.value) === want ? 3 : t.startsWith(want) ? 2 : t.includes(want) ? 1 : 0 }
      const best = Math.max(...opts.map(score)), hits = opts.filter((o) => score(o) === best)
      if (!want || !best || (best < 3 && hits.length > 1)) throw new Error(`No clear option "${value}". Available: ${opts.slice(0, 60).map((o) => text(o.textContent, 60)).join(' | ')}`)
      if (el.multiple) hits[0]!.selected = true; else setNative(el, hits[0]!.value)
      fire(el, 'input', 'change'); return valueOf(el)
    }
    const checked = checkedOf(el)
    if (checked !== null) {
      if (!YES.test(value) && !NO.test(value)) throw new Error('Use true or false for check boxes and radio buttons.')
      const on = YES.test(value)
      if (!on && el instanceof HTMLInputElement && el.type === 'radio') throw new Error('Select another option of this group instead.')
      if (checked !== on) (visible(el) ? el : ((el as HTMLInputElement).labels?.[0] ?? el)).click()
      return checkedOf(el) ? 'checked' : 'not checked'
    }
    el.focus({ preventScroll: true })
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      if (el instanceof HTMLInputElement && el.type === 'file') throw new Error('Use browser_upload for files.')
      el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Unidentified' }))
      setNative(el, value)
      if (value && !el.value) throw new Error(`The field does not accept "${value}". ${el.type === 'date' ? 'Use YYYY-MM-DD.' : el.type === 'time' ? 'Use HH:MM.' : el.type === 'datetime-local' ? 'Use YYYY-MM-DDTHH:MM.' : el.type === 'month' ? 'Use YYYY-MM.' : 'Check the format.'}`)
      el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: value })); el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'Unidentified' })); fire(el, 'change')
      if (el.getAttribute('role') !== 'combobox' && !el.getAttribute('aria-autocomplete') && !el.getAttribute('list')) { el.blur(); fire(el, 'blur') }
      return valueOf(el)
    }
    if (el.isContentEditable) { const s = getSelection()!; s.selectAllChildren(el); document.execCommand('insertText', false, value); if (text(el.innerText, 1e6) !== text(value, 1e6)) { el.textContent = value; fire(el, 'input') } return valueOf(el) }
    throw new Error('This element is not a field. Use browser_click.')
  }
  let files: { name: string; type: string; parts: Uint8Array[] } | null = null

  // ---- What Cubix is doing, visible in the page ----
  let host: HTMLElement | null = null, box: HTMLElement | null = null, bar: HTMLElement | null = null, hide = 0
  const overlay = (a: Record<string, unknown>): void => {
    clearTimeout(hide)
    if (!a['text']) { host?.remove(); host = null; return }
    if (!host?.isConnected) {
      host = document.createElement(OVERLAY)
      const sh = host.attachShadow({ mode: 'closed' }), css = document.createElement('style')
      css.textContent = ':host{all:initial}.b{position:fixed;z-index:2147483647;left:50%;bottom:20px;transform:translateX(-50%);display:flex;gap:10px;align-items:center;max-width:min(720px,92vw);padding:9px 10px 9px 14px;border-radius:12px;background:#15161b;color:#f2f2f5;font:500 13px/1.35 system-ui,sans-serif;box-shadow:0 8px 30px #0007,0 0 0 1px #ffffff1f}.b span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.b i{width:8px;height:8px;border-radius:50%;background:#7c8cff;flex:none}.b.p i{background:#f0b34a}button{font:inherit;color:inherit;background:#ffffff1c;border:0;border-radius:8px;padding:6px 11px;cursor:pointer;flex:none}button:hover,button:focus-visible{background:#ffffff38}.h{position:fixed;z-index:2147483646;border:2px solid #7c8cff;border-radius:7px;box-shadow:0 0 0 4px #7c8cff40;pointer-events:none;transition:all .15s}@media (prefers-reduced-motion:reduce){.h{transition:none}}'
      bar = document.createElement('div'); bar.className = 'b'; bar.setAttribute('role', 'status'); bar.append(document.createElement('i'), document.createElement('span'))
      for (const k of ['pause', 'stop']) { const b = document.createElement('button'); b.dataset['k'] = k; b.addEventListener('click', (e) => { if (e.isTrusted) void ext.runtime.sendMessage({ from: 'overlay', do: k === 'pause' && bar!.classList.contains('p') ? 'resume' : k }) }); bar.append(b) }
      box = document.createElement('div'); box.className = 'h'; box.hidden = true
      sh.append(css, box, bar); document.documentElement.append(host)
    }
    bar!.classList.toggle('p', a['paused'] === true)
    bar!.querySelector('span')!.textContent = `Cubix: ${String(a['text'])}`
    bar!.querySelector<HTMLElement>('[data-k=pause]')!.textContent = String(a['paused'] ? a['resumeLabel'] : a['pauseLabel']); bar!.querySelector<HTMLElement>('[data-k=stop]')!.textContent = String(a['stopLabel'])
    const el = a['ref'] ? refs.get(String(a['ref']))?.deref() : undefined
    if (el?.isConnected) { el.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior }); const b = el.getBoundingClientRect(); box!.hidden = false; Object.assign(box!.style, { left: `${b.x - 5}px`, top: `${b.y - 5}px`, width: `${b.width + 6}px`, height: `${b.height + 6}px` }) } else box!.hidden = true
    hide = setTimeout(() => { host?.remove(); host = null }, 90_000) as unknown as number
  }
  const ext = ((globalThis as Record<string, unknown>)['browser'] ?? (globalThis as Record<string, unknown>)['chrome']) as { runtime: { sendMessage: (m: unknown) => Promise<unknown> } }

  const settle = (): Promise<void> => new Promise((res) => {
    let t = setTimeout(done, 350)
    const o = new MutationObserver((m) => { if (m.every((x) => (x.target as Element).localName === OVERLAY)) return; clearTimeout(t); t = setTimeout(done, 350) }), end = setTimeout(done, 4000)
    function done(): void { clearTimeout(t); clearTimeout(end); o.disconnect(); res() }
    o.observe(document, { subtree: true, childList: true, attributes: true, characterData: true })
  })
  const run = async (cmd: string, a: Record<string, unknown>): Promise<Result> => {
    if (a['origin'] && a['origin'] !== location.origin) throw new Error('The page has changed to another website in the meantime. Read it again.')
    switch (cmd) {
      case 'read': await settle(); return { title: text(document.title, 200), url: location.href, origin: location.origin, lines: lines() }
      case 'inspect': return { ...inspect(find(a['ref']), a['key'] === 'Enter') }
      case 'fill': { const el = find(a['ref']), v = fill(el, String(a['value'])); await new Promise((r) => setTimeout(r, 60)); return { label: labelOf(el), value: v, error: errorOf(el) } }
      case 'click': {
        const el = find(a['ref'])
        usable(el); reachable(el)
        const now = inspect(el)
        if (a['guard'] !== undefined && a['guard'] !== now.guard) throw new Error('The page changed after it was checked. Read it again and repeat the step.')
        // Answer first: a click may leave the page at once.
        setTimeout(() => press(visible(el) ? el : ((el as HTMLInputElement).labels?.[0] ?? el)), 0)
        return { label: now.label }
      }
      case 'key': {
        const el = find(a['ref']), key = String(a['key']), now = inspect(el, key === 'Enter')
        if (a['guard'] !== undefined && a['guard'] !== now.guard) throw new Error('The page changed after it was checked. Read it again and repeat the step.')
        usable(el); el.focus({ preventScroll: true })
        setTimeout(() => {
          const o = { bubbles: true, cancelable: true, composed: true, key, code: key }, go = el.dispatchEvent(new KeyboardEvent('keydown', o))
          if (key === 'Enter' && go) { const f = formOf(el); if (submitter(el) || kindOf(el) === 'button' || kindOf(el) === 'link') press(el); else if (f && !(el instanceof HTMLTextAreaElement)) f.requestSubmit() }
          el.dispatchEvent(new KeyboardEvent('keyup', o))
        }, 0)
        return { label: now.label }
      }
      case 'scroll': { const before = scrollY; scrollBy({ top: innerHeight * 0.85 * (a['direction'] === 'up' ? -1 : 1), behavior: 'instant' as ScrollBehavior }); await settle(); return { moved: Math.round(scrollY - before), end: scrollY + innerHeight >= document.documentElement.scrollHeight - 4 } }
      case 'file': {
        if (a['begin']) { files = { name: String(a['name']), type: String(a['type']), parts: [] }; return {} }
        if (a['chunk']) { files!.parts.push(Uint8Array.from(atob(String(a['chunk'])), (c) => c.charCodeAt(0))); return {} }
        const el = find(a['ref'])
        if (!(el instanceof HTMLInputElement) || el.type !== 'file' || !files) throw new Error('This element is not a file field.')
        const d = new DataTransfer(); if (el.multiple) for (const f of el.files ?? []) d.items.add(f)
        d.items.add(new File(files.parts as BlobPart[], files.name, { type: files.type })); files = null; el.files = d.files; fire(el, 'input', 'change')
        return { label: labelOf(el), value: valueOf(el) }
      }
      case 'overlay': overlay(a); return {}
      default: throw new Error(`Unknown command ${cmd}`)
    }
  }
  state.__cubix = { run: async (cmd, a) => { try { return { ok: true, result: await run(cmd, a) } } catch (e) { return { ok: false, error: (e as Error).message } } } }
}
