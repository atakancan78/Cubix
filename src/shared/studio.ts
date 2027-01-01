export type GameEngine = 'uefn' | 'unreal' | 'unity' | 'godot' | 'web' | 'roblox' | 'other'
export const ENGINE_NAMES: Record<GameEngine, string> = { uefn: 'UEFN / Fortnite', unreal: 'Unreal Engine', unity: 'Unity', godot: 'Godot', web: 'Web', roblox: 'Roblox', other: 'Other' }
export type PackSource = 'gamedev-skills' | 'uefn-team' | 'own'
export interface SkillInfo { name: string; title: string; description: string; source: PackSource; kind: 'skill' | 'workflow'; engine: GameEngine | 'any'; category: string; enabled: boolean; chars: number }
export interface AgentInfo { name: string; title: string; description: string; source: PackSource; tools: string[] | null }
export interface GameProject { id: string; name: string; folder: string; engine: GameEngine; verseFiles: number; teamSetup: boolean; graph: GraphState | null }
export interface GraphState { builtAt: number; files: number; nodes: number; edges: number; groups: number; stale: boolean; /** Documents that Qwen4 has read, and the concepts found in them. */ documents?: number; concepts?: number }
export interface GraphView { nodes: { id: string; label: string; file: string; line: string; group: number; degree: number }[]; links: { source: number; target: number; relation: string }[]; total: number }
export type GraphQuestion = 'query' | 'explain' | 'affected' | 'path' | 'hubs' | 'cycles' | 'def' | 'callers' | 'callees' | 'outline' | 'importers' | 'tests'
/** Formats for other programs. All of them work without a network. */
export const GRAPH_EXPORTS = { obsidian: 'Obsidian', wiki: 'Wiki (Markdown)', graphml: 'GraphML (Gephi, yEd)' } as const
export type GraphExport = keyof typeof GRAPH_EXPORTS
export const MATERIAL_TARGETS = { unreal: 'Unreal/Unreal Engine 5', 'unity-urp': 'Unity/URP', 'unity-hdrp': 'Unity/HDRP', 'unity-builtin': 'Unity/3D', godot: 'Godot/Godot 4 Standard', 'godot-orm': 'Godot/Godot 4 ORM', blender: 'Blender' } as const
export type MaterialTarget = keyof typeof MATERIAL_TARGETS
export interface MaterialInfo { id: string; name: string; createdAt: number; nodes: number; maps: Record<string, string>; exports: MaterialTarget[] }
export interface MaterialParam { node: string; name: string; label: string; type: 'float' | 'enum' | 'boolean' | 'color' | 'gradient' | 'size'; value: unknown; min?: number; max?: number; step?: number; options?: string[] }
export interface MaterialDetail extends MaterialInfo { params: MaterialParam[] }

export interface VerseDiagnostic { file: string; line: number; error: boolean; message: string }
/** "none": no answer, because UEFN's files are missing on this computer. */
export type VerseResult = { state: 'none' } | { state: 'done'; build: string; files: number; found: VerseDiagnostic[] }
