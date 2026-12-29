/** Validate server configuration before sending credentials or advertising a URL. */
export function publicAuthUrl(value: string) {
  const url = new URL(value)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.username || url.password || value.includes('#') ||
      (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))) {
    throw new TypeError('Auth URLs require HTTPS or local HTTP and cannot contain credentials or fragments')
  }
  return url
}
