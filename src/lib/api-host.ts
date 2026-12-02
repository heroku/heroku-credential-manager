import type {EnvironmentReader, ResolveApiHostOptions} from './types.js'

/**
 * Endpoint and host rules shared by `Login` and `resolveStoredAuth`, so the host a credential is looked up under is
 * the host `Login` saved it under.
 */

const ALLOWED_HEROKU_DOMAINS = ['heroku.com', 'herokai.com', 'herokuspace.com', 'herokudev.com']

/** Reads `process.env`. */
export const processEnvironment: EnvironmentReader = {
  get: name => process.env[name],
}

function isLoopback(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '::1' || hostname === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(hostname)
}

function isAllowedHerokuHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase()
  return isLoopback(normalized) || ALLOWED_HEROKU_DOMAINS.some(domain => normalized === domain || normalized.endsWith(`.${domain}`))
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

function configuredApi(environment: EnvironmentReader): {apiUrl: string, gitHost?: string} {
  const configuredApiUrl = environment.get('HEROKU_API_URL')
  if (configuredApiUrl) {
    const url = safeEndpointUrl(configuredApiUrl, 'HEROKU_API_URL')
    // Only the origin: the API calls made with the caller's API client use its
    // own base URL, so a path here would apply to the token request alone.
    if (url.pathname !== '/') throw new Error('HEROKU_API_URL must not include a path')
    if (!isAllowedHerokuHostname(url.hostname)) throw new Error('HEROKU_API_URL must use a Heroku or loopback host')
    return {apiUrl: configuredApiUrl}
  }

  const configuredHost = environment.get('HEROKU_HOST')
  if (!configuredHost) return {apiUrl: 'https://api.heroku.com', gitHost: 'git.heroku.com'}
  if (/^https?:\/\//i.test(configuredHost)) {
    const url = safeUrl(configuredHost, 'HEROKU_HOST')
    if (url.pathname !== '/' || url.search || url.hash || !isAllowedHerokuHostname(url.hostname)) {
      throw new Error('HEROKU_HOST must be a Heroku or loopback host without a path, query, or fragment')
    }

    return {apiUrl: configuredHost, gitHost: urlHost(configuredHost, url)}
  }

  const host = safeHost(configuredHost.toLowerCase(), 'HEROKU_HOST')
  const {hostname} = new URL(`https://${host}`)
  if (!isAllowedHerokuHostname(hostname)) throw new Error('HEROKU_HOST must be a Heroku or loopback host')
  const baseHost = host.replace(/^api\./, '')
  return {apiUrl: `https://api.${baseHost}`, gitHost: `git.${baseHost}`}
}

/** The API endpoint `Login` uses: its URL, its host, and the Git host the environment implies, if any. */
export function resolveApiEndpoint(options: ResolveApiHostOptions, environment: EnvironmentReader): {
  apiHost: string
  apiUrl: string
  gitHost?: string
} {
  const api = options.apiUrl === undefined ? configuredApi(environment) : {apiUrl: options.apiUrl}
  const parsedApiUrl = safeEndpointUrl(api.apiUrl, 'apiUrl')
  const apiHost = options.apiHost === undefined ? urlHost(api.apiUrl, parsedApiUrl).toLowerCase() : safeHost(options.apiHost, 'apiHost')
  return {apiHost, apiUrl: parsedApiUrl.href.replace(/\/$/, ''), gitHost: api.gitHost}
}

/**
 * Returns the API host `Login` saves credentials under, given the same `apiHost`, `apiUrl`, and environment. Pass it
 * to `resolveStoredAuth` and `credentialServiceForHost`, so a lookup uses the host and service `Login` wrote.
 *
 * - An explicit `apiHost` is validated and lowercased.
 * - Otherwise the host comes from `apiUrl`, or else from the environment: `HEROKU_API_URL`, then `HEROKU_HOST`, then
 *   `api.heroku.com`. A bare `HEROKU_HOST` such as `staging.herokudev.com` becomes `api.staging.herokudev.com`. A port
 *   written in a URL is kept, even `:443`.
 *
 * @throws Error when a value isn't a safe URL or host, or an environment value isn't a Heroku or loopback host.
 */
export function resolveApiHost(options: ResolveApiHostOptions = {}): string {
  return resolveApiEndpoint(options, options.environment ?? processEnvironment).apiHost
}
