// 128 random bits. Not `crypto.randomUUID`, which browsers withhold over plain HTTP, as when a phone
// opens the dev server.
export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}
