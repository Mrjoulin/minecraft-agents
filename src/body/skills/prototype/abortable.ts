/** Waits for an operation until its signal aborts. The caller owns cleanup of the operation. */
export async function awaitAbortable<T>(start: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return start()
  signal.throwIfAborted()

  let onAbort: () => void = () => undefined
  const interrupted = new Promise<never>((_, reject) => {
    onAbort = () => {
      const reason: unknown = signal.reason
      const message = typeof reason === 'string' ? reason : 'Operation aborted'
      reject(reason instanceof Error ? reason : new Error(message, { cause: reason }))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
  try {
    const operation = new Promise<T>((resolve) => {
      resolve(start())
    })
    return await Promise.race([operation, interrupted])
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}
