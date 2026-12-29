import type { ServerResponse } from 'node:http'

/** A finished HTTP response also emits close. Only a premature close cancels a tool. */
export function disconnectSignal(res: ServerResponse) {
  const controller = new AbortController()
  if (res.destroyed) controller.abort()
  else res.once('close', () => {
    if (!res.writableFinished) controller.abort()
  })
  return controller.signal
}
