export const maxBytes = 4 * 1024 * 1024

// Leave ambiguous headers (including commas in quoted parameters) to the SDK.
export function commonJson(type: string | null) {
  return type === 'application/json' || (type !== null && /^application\/json(?:[ \t]*;[^,]*)?$/i.test(type))
}
