export type CraftPhase = 'study' | 'build' | 'check' | 'ready'
export type CraftIntent = 'analyze' | 'create' | 'improve'
export const CRAFT_PHASES: CraftPhase[] = ['study', 'build', 'check', 'ready']
export interface CraftCheck { at: number; ok: boolean; /** Likeness to the original page in percent */ likeness: number | null; results: { text: string; ok: boolean; evidence: string }[]; problems: string[]; /** Folder with the picture of the result */ capture: string | null }
export interface CraftProject {
  id: string; name: string; goal: string; intent: CraftIntent
  /** Web address or path that is examined, empty for new ideas. */
  target: string; deep: boolean; folder: string; chatId: string; cubixProject: string
  phase: CraftPhase; requirements: string[]; checks: CraftCheck[]; createdAt: number; updatedAt: number
  /** Captures of the original, newest last. */
  captures: string[]
}
export interface CraftSummary extends CraftProject { running: boolean; engine: 'off' | 'connecting' | 'connected' | 'error'; engineError: string }
export interface CraftInfo { available: boolean; version: string; projects: CraftSummary[] }
export interface CraftTool { name: string; title: string; description: string; group: string; access: 'read' | 'write' | 'web'; deep: boolean; enabled: boolean }
export interface CraftEvidence { id: string; operation: string; subject: string; summary: string; confidence: string; location: string; at: number; limitations: string[] }
export interface CraftLogEntry { at: number; kind: 'tool' | 'phase' | 'check' | 'error'; text: string; ok: boolean; ms?: number }
export interface CraftDetail { study: string; evidence: CraftEvidence[]; log: CraftLogEntry[]; files: { path: string; state: 'added' | 'changed' | 'removed' }[]; images: { label: string; url: string }[]; page: string | null }
export interface CraftStart { goal: string; target: string; intent: CraftIntent | 'auto'; deep: boolean; permitted: boolean }
