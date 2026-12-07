import { describe, expect, it } from 'vitest'
import {
  MEMORY_PER_JOB_BYTES,
  bytesToMb,
  defaultParallel,
  isProcessAlive,
  parseVmStat,
  readFreeMemoryBytes,
  readRssKb,
} from './system.js'

const VM_STAT = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                               11691.
Pages active:                            329399.
Pages inactive:                          325855.
Pages speculative:                         3077.`

describe('defaultParallel', () => {
  const gb = 1024 ** 3
  it('is one job per 2.5 GB of free memory', () => {
    expect(defaultParallel(10 * gb, 14)).toBe(4)
    expect(defaultParallel(MEMORY_PER_JOB_BYTES * 3, 14)).toBe(3)
  })
  it('is capped by the CPUs and never below one', () => {
    expect(defaultParallel(100 * gb, 6)).toBe(6)
    expect(defaultParallel(gb, 14)).toBe(1)
    expect(defaultParallel(0, 14)).toBe(1)
  })
})

describe('free memory', () => {
  it('counts free, inactive and speculative pages from vm_stat', () => {
    expect(parseVmStat(VM_STAT)).toBe((11_691 + 325_855 + 3_077) * 16_384)
    expect(parseVmStat('nothing useful')).toBeNull()
  })
  it('uses vm_stat on macOS and the OS figure elsewhere or when vm_stat fails', async () => {
    const freemem = () => 123
    expect(await readFreeMemoryBytes('darwin', () => Promise.resolve(VM_STAT), freemem)).toBeGreaterThan(5e9)
    expect(await readFreeMemoryBytes('linux', () => Promise.reject(new Error('unused')), freemem)).toBe(123)
    expect(await readFreeMemoryBytes('darwin', () => Promise.reject(new Error('no vm_stat')), freemem)).toBe(
      123,
    )
    expect(bytesToMb(3 * 1024 * 1024)).toBe(3)
  })
})

describe('processes', () => {
  it('reads resident memory from ps output and returns null when ps fails', async () => {
    expect(await readRssKb(1, () => Promise.resolve('  482112\n'))).toBe(482_112)
    expect(await readRssKb(1, () => Promise.resolve('\n'))).toBeNull()
    expect(await readRssKb(1, () => Promise.reject(new Error('exit 1')))).toBeNull()
  })
  it('sees itself as alive and an unused pid as gone', () => {
    expect(isProcessAlive(process.pid)).toBe(true)
    expect(isProcessAlive(2 ** 22 - 3)).toBe(false)
  })
})
