/** Cubix 3D Asset Studio */
export const MODEL_TARGETS = { glb: 'GLB', gltf: 'glTF', obj: 'OBJ', stl: 'STL', godot: 'Godot', unity: 'Unity', unreal: 'Unreal Engine / UEFN' } as const
export type ModelTarget = keyof typeof MODEL_TARGETS
export interface ModelProject { id: string; name: string; goal: string; folder: string; chatId: string; cubixProject: string; createdAt: number; updatedAt: number; finished: boolean; /** Model file the area shows, relative to the folder. */ main: string; /** Weaknesses that are left, as Qwen4 reported them. */ open: string[] }
export interface ModelSummary extends ModelProject { running: boolean; engine: 'off' | 'connecting' | 'connected' | 'error'; engineError: string; versions: number; picture: string }
export interface ModelTool { name: string; description: string; enabled: boolean }
export interface ModelsInfo { available: boolean; projects: ModelSummary[] }
export interface ModelStart { goal: string; /** Model to improve: GLB, OBJ or STL */ source: string; /** Picture to build from */ reference: string }
export interface ModelVersion { id: string; number: number; note: string; createdAt: number; triangles: number; size: { width: number; height: number; depth: number }; state: 'passed' | 'warnings' | 'failed' | string; textured: boolean }
export interface ModelFinding { level: 'ok' | 'info' | 'warning' | 'error' | 'na'; id: string; text: string }
export interface ModelPart { name: string; triangles: number; size: [number, number, number]; openEdges: number; paint?: { material: string; meters: number } }
export interface ModelDetail { models: string[]; versions: ModelVersion[]; exports: string[] }
export interface VersionDetail { findings: ModelFinding[]; parts: ModelPart[]; picture: string }
export interface ModelExport { folder: string; files: string[]; notes: string[] }
