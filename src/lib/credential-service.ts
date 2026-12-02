import {safeHost} from './api-host.js'

/** The default credential-store service name for the Heroku CLI. */
export const DEFAULT_CREDENTIAL_SERVICE = 'heroku-cli'

/** The production API host, which uses the bare default service name. */
export const DEFAULT_API_HOST = 'api.heroku.com'

/**
 * Derives the credential-store service name for a given API host. Production
 * (`api.heroku.com`) uses the bare `heroku-cli` service; every other host is
 * namespaced as `heroku-cli@<host>` so that staging and development credentials
 * never collide with production credentials in the OS keychain.
 *
 * The host is normalized the way `Login` saves it: lowercased, without a `:443` port. So `API.Heroku.com:443` gives
 * `heroku-cli`, and `api.example.test:8443` gives `heroku-cli@api.example.test:8443`.
 *
 * @throws Error when `apiHost` isn't a host with an optional port.
 */
export function credentialServiceForHost(apiHost: string): string {
  const host = safeHost(apiHost, 'apiHost')
  return host === DEFAULT_API_HOST ? DEFAULT_CREDENTIAL_SERVICE : `${DEFAULT_CREDENTIAL_SERVICE}@${host}`
}

/** Lone UTF-16 surrogates. They encode to U+FFFD, so two different services would share one name. */
const LONE_SURROGATE = /\p{Cs}/u

/** Whether `service` is a usable credential-service name: nonempty, well-formed Unicode, and without NUL. */
export function isValidCredentialService(service: unknown): service is string {
  return typeof service === 'string' && service.length > 0 && !service.includes('\0') && !LONE_SURROGATE.test(service)
}

/**
 * Throws unless `service` is a usable credential-service name; see `isValidCredentialService`.
 *
 * @throws TypeError when `service` is empty, contains NUL, or isn't well-formed Unicode.
 */
export function assertCredentialService(service: unknown): asserts service is string {
  if (!isValidCredentialService(service)) {
    throw new TypeError('service must be nonempty, well-formed Unicode, and contain no NUL')
  }
}
