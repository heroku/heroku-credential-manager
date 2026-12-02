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

/**
 * Validates a host with an optional port, and returns it as `URL` writes it: lowercased, without the default `:443`.
 * So `api.heroku.com:443` and `api.heroku.com` name the same host and credential service.
 */
export function safeHost(value: string, description: string): string {
  if (typeof value !== 'string' || !value || /[\s\0#/?@\\]/.test(value)) {
    throw new Error(`${description} must be a non-empty host with an optional port`)
  }

  const normalized = value.toLowerCase()
  const authority = /^(?:\[[^\]]+]|[^:]+)(?::\d+)?$/
  if (!authority.test(normalized)) throw new Error(`${description} must be a non-empty host with an optional port`)
  const host = normalized.replace(/:443$/, '')
  try {
    const parsed = new URL(`https://${normalized}`)
    if (parsed.host !== host || parsed.pathname !== '/' || parsed.username || parsed.password) throw new Error('Invalid host')
  } catch {
    throw new Error(`${description} must be a non-empty host with an optional port`)
  }

  return host
}

/**
 * The API endpoint `Login` uses: the validated `apiUrl` without a trailing slash, and its host. An explicit `apiHost`
 * is validated with {@link safeHost}; otherwise it's the `URL` host of `apiUrl`, so `https://api.heroku.com:443` saves
 * under `api.heroku.com`.
 */
export function resolveApiEndpoint(options: {readonly apiHost?: string, readonly apiUrl: string}): {apiHost: string, apiUrl: string} {
  const parsedApiUrl = safeEndpointUrl(options.apiUrl, 'apiUrl')
  const apiHost = options.apiHost === undefined ? parsedApiUrl.host : safeHost(options.apiHost, 'apiHost')
  return {apiHost, apiUrl: parsedApiUrl.href.replace(/\/$/, '')}
}
