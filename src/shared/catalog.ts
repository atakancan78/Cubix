/** Describes the components Cubix manages (engines and models). */
export type Feature = 'chat' | 'image' | 'video' | 'music' | 'stt' | 'tts' | 'media' | 'materials' | 'graph'

export interface CatalogFile {
  url: string
  /** Target path relative to the component folder */
  path: string
  size: number
  sha256: string
  /** Unpack the archive into the component folder after the check */
  unzip?: boolean
}

export interface Component {
  id: string
  kind: 'engine' | 'model'
  feature: Feature
  name: string
  license: string
  source: string
  files: CatalogFile[]
}

export interface DownloadProgress {
  componentId: string
  phase: 'download' | 'verify' | 'extract' | 'done'
  received: number
  total: number
  bytesPerSecond: number
}

export const componentSize = (c: Component): number => c.files.reduce((n, f) => n + f.size, 0)
