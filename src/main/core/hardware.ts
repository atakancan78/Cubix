import { execFile } from 'node:child_process'
import { cpus, totalmem } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Hardware } from '../../shared/types.ts'

const run = promisify(execFile)
type Gpu = Hardware['gpus'][number]

const vendorOf = (name: string): Gpu['vendor'] =>
  /nvidia|geforce|quadro|rtx/i.test(name) ? 'nvidia' : /amd|radeon/i.test(name) ? 'amd' : /intel|arc/i.test(name) ? 'intel' : 'other'

export function parseNvidiaSmi(csv: string): Gpu[] {
  return csv.trim().split(/\r?\n/).filter(Boolean).map((line) => {
    const [name = '', mem = '0', driver = ''] = line.split(',').map((s) => s.trim())
    return { name, vendor: 'nvidia' as const, vramGB: Number(mem) / 1024, driver }
  })
}

async function nvidia(): Promise<Gpu[]> {
  const exe = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'nvidia-smi.exe')
  try {
    const { stdout } = await run(exe, ['--query-gpu=name,memory.total,driver_version', '--format=csv,noheader,nounits'], { windowsHide: true, timeout: 8000 })
    return parseNvidiaSmi(stdout)
  } catch { return [] }
}

/** The registry has the real VRAM size; WMI is limited to 4 GB. */
async function registryGpus(): Promise<Gpu[]> {
  const script = `$ErrorActionPreference='SilentlyContinue'
$r=Get-ItemProperty 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*'
@($r | Where-Object DriverDesc | ForEach-Object { [pscustomobject]@{ name=$_.DriverDesc; mem=[uint64]$_.'HardwareInformation.qwMemorySize'; driver=$_.DriverVersion } }) | ConvertTo-Json -Compress`
  try {
    const ps = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const { stdout } = await run(ps, ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 15000 })
    const raw = JSON.parse(stdout || '[]') as unknown
    const list = (Array.isArray(raw) ? raw : [raw]) as { name: string; mem: number; driver: string }[]
    return list.map((g) => ({ name: g.name, vendor: vendorOf(g.name), vramGB: (g.mem || 0) / 2 ** 30, driver: g.driver ?? '' }))
      .filter((g) => !/basic display|remote|virtual/i.test(g.name))
  } catch { return [] }
}

export async function detectHardware(): Promise<Hardware> {
  const [nv, reg] = await Promise.all([nvidia(), registryGpus()])
  const gpus = [...nv, ...reg.filter((g) => g.vendor !== 'nvidia' || nv.length === 0)].sort((a, b) => b.vramGB - a.vramGB)
  return { cpu: cpus()[0]?.model.trim() ?? 'Unknown', cores: cpus().length, ramGB: totalmem() / 2 ** 30, gpus }
}
