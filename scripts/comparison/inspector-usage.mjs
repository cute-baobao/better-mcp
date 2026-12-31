// Observe the CLI itself after it finishes. Do not wrap fetch or the SDK.
import { writeSync } from 'node:fs'
process.once('exit', () => {
  const { maxRSS, userCPUTime, systemCPUTime } = process.resourceUsage()
  const { heapUsed } = process.memoryUsage()
  writeSync(
    2,
    '\nINSPECTOR_USAGE ' +
      JSON.stringify({ peakRss: maxRSS * 1024, cpuUs: userCPUTime + systemCPUTime, heapUsed }) +
      '\n',
  )
})
