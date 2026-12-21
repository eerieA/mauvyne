// Runs async operations one at a time, in call order: each starts after the previous one
// settles. Guards state that an operation reads before an `await` and writes after it.
// Operations run through a queue must not call the queue themselves: they would wait on
// their own completion.
export function createSerialQueue() {
  let tail: Promise<unknown> = Promise.resolve()
  return function run<T>(op: () => Promise<T>): Promise<T> {
    const result = tail.then(op)
    // A failed operation must not block later ones. Its caller still gets the rejection.
    tail = result.catch(() => {})
    return result
  }
}
