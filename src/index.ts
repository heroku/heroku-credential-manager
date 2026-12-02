import type {
  AuthEntry, AuthStorage, LoginStateRead, NetrcAuthEntry, ResolveStoredAuthOptions, StoredAuthResolution,
} from './lib/types.js'

import {LinuxHandler} from './credential-handlers/linux-handler.js'
import {MacOSHandler} from './credential-handlers/macos-handler.js'
import {NetrcHandler} from './credential-handlers/netrc-handler.js'
import {WindowsHandler} from './credential-handlers/windows-handler.js'
import {resolveApiHost, safeHost} from './lib/api-host.js'
import {reportCredentialError} from './lib/credential-error-reporter.js'
import {assertCredentialService, credentialServiceForHost, DEFAULT_CREDENTIAL_SERVICE} from './lib/credential-service.js'
import {
  CredentialStore, getNativeCredentialStore, getStorageConfig, nativeStorageSelected,
} from './lib/credential-storage-selector.js'
import {credDebug} from './lib/debug.js'
import {normalizedAccount, readLoginState} from './lib/login-state.js'
import {isMissingCredentialError, MissingCredentialError} from './lib/missing-credential-error.js'
import {NativeCredentialNotFoundError} from './native-credential-not-found-error.js'

const SERVICE_NAME = DEFAULT_CREDENTIAL_SERVICE

/**
 * Saves authentication credentials to the native credential store (if available) or .netrc file.
 *
 * @param account - User's account (email)
 * @param token - Authentication token
 * @param hosts - Hostname(s) for netrc storage (e.g., ['api.heroku.com'])
 * @param service - Service name (defaults to 'heroku-cli')
 * @returns Promise that resolves when credentials are saved
 */
export async function saveAuth(account: string, token: string, hosts: string[], service = SERVICE_NAME): Promise<void> {
  const config = getStorageConfig()
  const netrcHandler = new NetrcHandler()
  let nativeSuccess = false

  const {credentialStore} = config
  if (credentialStore) {
    try {
      const handler = getCredentialHandler(credentialStore)
      handler.saveAuth({account, service, token})
      nativeSuccess = true
      credDebug('saved credential to %s', credentialStore)
    } catch (error) {
      credDebug('native credential store failed during saveAuth; falling back to netrc')
      await reportCredentialError(error, {credentialStore, operation: 'saveAuth'})
    }
  }

  const shouldUseNetrc = config.useNetrc || !nativeSuccess
  if (shouldUseNetrc) {
    const netrcAuth: NetrcAuthEntry = {
      login: account,
      password: token,
    }
    await netrcHandler.saveAuthForHosts(netrcAuth, hosts)
    credDebug('saved credential to netrc for %d host(s)', hosts.length)
  } else if (hosts.length > 0) {
    await netrcHandler.removeAuthForHosts(hosts, account)
  }
}

/**
 * Retrieves authentication credentials from the native credential store (if available) or .netrc file.
 *
 * @param account - User's account, or undefined to read the requested host directly from netrc
 * @param host - Hostname for netrc lookup (e.g., 'api.heroku.com')
 * @param service - Service name (defaults to 'heroku-cli')
 * @returns Promise that resolves with the authentication account and token.
 * @throws Error if no credentials are found in either location.
 */
export async function getAuth(account: string | undefined, host: string, service = SERVICE_NAME): Promise<AuthEntry> {
  const config = getStorageConfig()
  const netrcHandler = new NetrcHandler()

  const {credentialStore} = config
  if (credentialStore && account) {
    try {
      const handler = getCredentialHandler(credentialStore)
      const token = handler.getAuth(account, service)
      credDebug('resolved credential from %s', credentialStore)
      return {account, token}
    } catch (error) {
      if (!(error instanceof NativeCredentialNotFoundError)) {
        await reportCredentialError(error, {credentialStore, operation: 'getAuth'})
        throw error
      }

      credDebug('native credential was not found during getAuth; falling back to netrc')
    }
  }

  const auth = await netrcHandler.getAuth(host)

  if (auth.login && auth.password) {
    if (account && auth.login !== account) {
      throw new MissingCredentialError('Netrc credential does not match the requested account for host')
    }

    credDebug('resolved credential from netrc for host %s', host)
    return {account: auth.login, token: auth.password}
  }

  throw new MissingCredentialError('No auth found')
}

const defaultAuthStorage: AuthStorage = {
  getAuth,
  hasNativeStorage: nativeStorageSelected,
  readLoginState,
}

/**
 * Finds the stored credential for an API host. This is the one rule for which account a credential service uses:
 *
 * 1. With a `dataDir` and native storage selected, read the service's login state (see `readLoginState`). A service
 *    only ever reads its own state, never another service's `login.json`.
 * 2. Look the credential up with `getAuth(account, host, service)`. Without an account from login state, that reads
 *    the host's netrc entry.
 *
 * `host` is the API host as `Login` gets it in `config.apiHost`, such as `api.staging.herokudev.com`, not a bare
 * `HEROKU_HOST`. It's validated and lowercased. Without it, the host is `resolveApiHost()`: the host a `Login` with no
 * endpoint configuration saves under, derived from `HEROKU_API_URL` or `HEROKU_HOST`. A caller with its own endpoint
 * configuration passes `resolveApiHost({apiHost, apiUrl, environment})`, so the lookup can't drift from `Login`.
 *
 * Accounts are trimmed, and a blank one counts as none. A missing credential, or one with an empty account or token,
 * resolves `found: false`. Any other error, such as a locked or unavailable native store, is rethrown. `HEROKU_API_KEY`
 * isn't read here: check `resolveEnvAuth` first.
 *
 * The token is a secret. Don't log the result, and send the token only to the API at `host`.
 *
 * @throws Error when `host`, or the environment it's derived from, isn't a valid host, before any I/O.
 * @throws TypeError when `service` is empty, contains NUL, or isn't well-formed Unicode, before any I/O.
 */
export async function resolveStoredAuth(options: ResolveStoredAuthOptions): Promise<StoredAuthResolution> {
  const {dataDir, storage = defaultAuthStorage} = options
  const host = options.host === undefined ? resolveApiHost() : safeHost(options.host, 'host')
  const service = options.service ?? credentialServiceForHost(host)
  assertCredentialService(service)

  let loginState: LoginStateRead = {consulted: false}
  let stateAccount: string | undefined
  if (dataDir && storage.hasNativeStorage()) {
    const location = {dataDir, service}
    stateAccount = normalizedAccount((await storage.readLoginState(location))?.account)
    loginState = {account: stateAccount, consulted: true, location}
  }

  try {
    const auth = await storage.getAuth(stateAccount, host, service)
    const account = normalizedAccount(auth.account)
    if (account && auth.token) return {
      account, found: true, loginState, token: auth.token,
    }
  } catch (error) {
    if (!isMissingCredentialError(error)) throw error
  }

  return {found: false, loginState}
}

/**
 * Lists all accounts stored in the native credential store for a given service.
 *
 * @param service - Service name (defaults to 'heroku-cli')
 * @returns Array of account names, or an empty array if native storage is unavailable or enumeration fails
 */
export async function listKeychainAccounts(service = SERVICE_NAME): Promise<string[]> {
  const config = getStorageConfig()

  const {credentialStore} = config
  if (credentialStore) {
    try {
      const handler = getCredentialHandler(credentialStore)
      return handler.listAccounts(service)
    } catch (error) {
      credDebug('native credential store failed during listKeychainAccounts')
      await reportCredentialError(error, {credentialStore, operation: 'listKeychainAccounts'})
    }
  }

  return []
}

/**
 * Removes authentication credentials from the platform native store (when present) and .netrc.
 * Always attempts to remove from both stores to remove stale tokens when users switch between modes.
 *
 * @param account - User's account (email), or undefined when native removal should be skipped
 * @param hosts - Hostname(s) for netrc storage (e.g., ['api.heroku.com'])
 * @param service - Service name (defaults to 'heroku-cli')
 * @param expectedToken - Optional token that existing credentials must exactly match
 * @returns Promise that resolves when credentials are removed
 */
export async function removeAuth(
  account: string | undefined,
  hosts: string[],
  service = SERVICE_NAME,
  expectedToken?: string,
): Promise<void> {
  const netrcHandler = new NetrcHandler()
  const nativeStore = getNativeCredentialStore()

  if (nativeStore && account) {
    try {
      const handler = getCredentialHandler(nativeStore)
      if (expectedToken === undefined || handler.getAuth(account, service) === expectedToken) {
        handler.removeAuth(account, service)
        credDebug('removed credential from %s', nativeStore)
      }
    } catch (error) {
      if (!(error instanceof NativeCredentialNotFoundError)) {
        credDebug('native credential store failed during removeAuth; continuing netrc cleanup')
        await reportCredentialError(error, {credentialStore: nativeStore, operation: 'removeAuth'})
      }
    }
  }

  if (hosts.length > 0) {
    await netrcHandler.removeAuthForHosts(hosts, account, expectedToken)
  }
}

/**
 * Factory function to create the appropriate credential handler based on platform.
 * @private
 * @param store - The type of credential store to use
 * @returns A handler instance for the specified store
 */
export function getCredentialHandler(store: CredentialStore) {
  switch (store) {
    case CredentialStore.LinuxSecretService: {
      return new LinuxHandler()
    }

    case CredentialStore.MacOSKeychain: {
      return new MacOSHandler()
    }

    case CredentialStore.WindowsCredentialManager: {
      return new WindowsHandler()
    }
  }
}

export {LinuxHandler} from './credential-handlers/linux-handler.js'
export {MacOSHandler} from './credential-handlers/macos-handler.js'
export {NetrcHandler} from './credential-handlers/netrc-handler.js'
export {WindowsHandler} from './credential-handlers/windows-handler.js'
export {resolveApiHost} from './lib/api-host.js'
export {setCredentialErrorReporter} from './lib/credential-error-reporter.js'
export type {CredentialErrorContext, CredentialErrorOperation, CredentialErrorReporter} from './lib/credential-error-reporter.js'
export {credentialServiceForHost, DEFAULT_API_HOST, DEFAULT_CREDENTIAL_SERVICE} from './lib/credential-service.js'
export {
  CredentialStore, getNativeCredentialStore, getStorageConfig, nativeStorageSelected,
} from './lib/credential-storage-selector.js'
export type {StorageConfig} from './lib/credential-storage-selector.js'
export {resolveEnvAuth} from './lib/env-auth.js'
export type {
  EnvAuthResolution, EnvAuthSource, EnvAuthWarning, EnvAuthWarningCode,
} from './lib/env-auth.js'
export {
  deleteLoginState, loginStatePath, readLoginState, writeLoginState,
} from './lib/login-state.js'
export {isMissingCredentialError, MissingCredentialError} from './lib/missing-credential-error.js'
export {Netrc, parse} from './lib/netrc-parser.js'
export type {
  Machines,
  MachinesWithTokens,
  MachineToken,
  Token,
} from './lib/netrc-parser.js'
export type {
  AuthEntry,
  AuthStorage,
  EnvironmentReader,
  KeychainAuthEntry,
  LoginState,
  LoginStateLocation,
  LoginStateRead,
  NetrcAuthEntry,
  ResolveApiHostOptions,
  ResolveStoredAuthOptions,
  StoredAuthResolution,
} from './lib/types.js'
export {NativeCredentialNotFoundError} from './native-credential-not-found-error.js'
