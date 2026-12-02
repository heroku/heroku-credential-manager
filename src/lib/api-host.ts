/**
 * Endpoint and host validation shared by `Login` and `resolveStoredAuth`. The caller supplies the endpoint; this
 * package doesn't read `HEROKU_HOST` or `HEROKU_API_URL`.
 */

function isLoopback(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '::1' || hostname === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(hostname)
}

/** Parses an absolute HTTPS URL, or HTTP on a loopback host, without credentials. */
export function safeUrl(value: string, description: string): URL {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error(`${description} must be an absolute HTTPS URL`)
  }

  const safeProtocol = url.protocol === 'https:' || (url.protocol === 'http:' && isLoopback(url.hostname))
  if (!safeProtocol || url.username || url.password) {
    throw new Error(`${description} must be an absolute HTTPS URL without credentials`)
  }

  return url
}

/** Parses a `safeUrl` that has no query or fragment. */
export function safeEndpointUrl(value: string, description: string): URL {
  const url = safeUrl(value, description)
  // URL normalizes empty delimiters away (`?`/`#` become empty search/hash), so inspect the trusted input syntax too.
  if (value.includes('?') || value.includes('#')) throw new Error(`${description} must not include a query or fragment`)
  return url
}

/** Validates a host with an optional port, and returns it lowercased. */
export function safeHost(value: string, description: string): string {
  if (typeof value !== 'string' || !value || /[\s\0#/?@\\]/.test(value)) {
    throw new Error(`${description} must be a non-empty host with an optional port`)
  }

  const normalized = value.toLowerCase()
  const authority = /^(?:\[[^\]]+]|[^:]+)(?::\d+)?$/
  if (!authority.test(normalized)) throw new Error(`${description} must be a non-empty host with an optional port`)
  try {
    const parsed = new URL(`https://${normalized}`)
    if (urlHost(`https://${normalized}`, parsed) !== normalized || parsed.pathname !== '/' || parsed.username || parsed.password) {
      throw new Error('Invalid host')
    }
  } catch {
    throw new Error(`${description} must be a non-empty host with an optional port`)
  }

  return normalized
}

/** The host of `url`, keeping a port written in `value` even when it's the scheme's default. */
function urlHost(value: string, url: URL): string {
  const authority = value.match(/^[a-z][\d+.a-z-]*:\/\/([^#/?]*)/i)?.[1]
  const port = authority?.match(/(?:]|[^:]):(\d+)$/)?.[1]
  return port ? `${url.hostname}:${port}` : url.host
}

/**
 * The API endpoint `Login` uses: the validated `apiUrl` without a trailing slash, and its host. An explicit `apiHost`
 * is validated and lowercased; otherwise it's the host written in `apiUrl`, keeping a written port, even `:443`.
 */
export function resolveApiEndpoint(options: {readonly apiHost?: string, readonly apiUrl: string}): {apiHost: string, apiUrl: string} {
  const parsedApiUrl = safeEndpointUrl(options.apiUrl, 'apiUrl')
  const apiHost = options.apiHost === undefined ? urlHost(options.apiUrl, parsedApiUrl).toLowerCase() : safeHost(options.apiHost, 'apiHost')
  return {apiHost, apiUrl: parsedApiUrl.href.replace(/\/$/, '')}
}
