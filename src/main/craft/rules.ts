/** Which engine tools Cubix offers. Everything that is not listed here is refused on every call, whatever the engine itself would allow. */
export type Access = 'read' | 'write' | 'web'

/** Attaching to running programs, starting external programs, changing devices, cloud services, own settings and approvals. */
const NEVER = /^(adb|frida|settings|plugins|engines|setup|assets|ai|rebuild|project|build|radio|runtime_ui|runtime_walkthrough)_|_(gdb|rizin|objdump|cutter|jeb|ilspy|vineflower)_|^(core_action_approve|core_person_ask|core_evidence_import|apple_calls_observe|web_site_sign_(in|out)|web_standin_\w+|web_walkthrough_record|web_browser_connect|web_recording_show|js_electron_(pages_list|page_show|walkthrough_record)|js_runtimes?_\w+)$/
const WEB = new Set(['web_site_open', 'web_site_capture', 'web_page_states_capture', 'web_site_close'])
const WRITE = new Set(['core_archive_extract', 'core_packed_files_unpack', 'core_evidence_export', 'core_report_write', 'core_report_save', 'core_handoff_write', 'game_pak_extract', 'game_unity_asset_export', 'game_unreal_texture_export', 'game_unreal_sound_export', 'firmware_image_extract', 'js_sources_restore', 'web_scripts_save', 'web_openapi_export', 'native_source_folder_write'])
const READ = /^(core|native|formats|managed|java|android|apple|harmony|db|game|firmware|packets|app|js)_|^(web_pixels_compare|web_snapshots_compare|runtime_captures_compare)$/

export function access(tool: string): Access | null {
  if (NEVER.test(tool)) return null
  if (WEB.has(tool)) return 'web'
  if (WRITE.has(tool)) return 'write'
  return READ.test(tool) ? 'read' : null
}
/** Parameters that would connect to the user's own browser, its sign-ins, or an unprotected browser. */
export const FORBIDDEN_ARGS = ['cdp_endpoint', 'launch', 'no_sandbox', 'signed_in', 'target_id_external']
export const group = (tool: string): string => /^(core|app)_/.test(tool) ? 'core' : /^(native|apple|harmony)_/.test(tool) ? 'native' : /^(js|web)_/.test(tool) ? 'web' : /^(java|android|managed)_/.test(tool) ? 'managed' : /^game_/.test(tool) ? 'game' : 'formats'

/** The engine's records carry long technical headers. The model gets what matters. */
export function condense(text: string, max = 12_000): string {
  const end = text.lastIndexOf('}'); let r: Record<string, unknown>
  try { r = JSON.parse(text.slice(0, end + 1)) as Record<string, unknown> } catch { return cut(text, max) }
  if (r['error']) { const e = r['error'] as Record<string, unknown>; return `Error: ${String(e['message'])}${e['remediation'] ? ` ${String(e['remediation'])}` : ''}` }
  const cov = r['coverage'] as { status?: string; examined?: number; total?: number; next_offset?: number } | undefined, lim = (r['limitations'] as { message?: string }[] | undefined ?? []).map((l) => l.message).filter(Boolean)
  const head = [r['id'] ? `evidence ${String(r['id'])}` : '', r['confidence'] ? `confidence: ${String(r['confidence'])}` : '', cov?.next_offset !== undefined ? `part ${cov.examined} of ${cov.total}, continue with offset ${cov.next_offset}` : ''].filter(Boolean).join(', ')
  return cut([head && `[${head}]`, r['summary'], JSON.stringify(r['result'] ?? r['record'] ?? r), lim.length ? `Limits of this analysis: ${lim.join(' ')}` : ''].filter(Boolean).join('\n'), max)
}
const cut = (s: string, n: number): string => (s.length <= n ? s : `${s.slice(0, n)}\n[… ${s.length - n} more characters. Use offset and limit or a more specific tool.]`)
