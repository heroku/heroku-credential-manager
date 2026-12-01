export type NetrcAuthEntry = {
  login: string
  password: string
}

export type KeychainAuthEntry = {
  account: string
  service: string
  token: string
}

export type AuthEntry = {
  account: string
  token: string
}

/**
 * Where the account-selection state for one credential service lives. Each service has its own state, so a login on
 * one API host never selects the account for another. `service` is the native credential-store service name, such as
 * `DEFAULT_CREDENTIAL_SERVICE` or the result of `credentialServiceForHost`.
 */
export type LoginStateLocation = {
  readonly dataDir: string
  readonly service: string
}

/** The account a credential service last logged in as, used to select its native credential. */
export type LoginState = {
  account: string
}

/**
 * The storage `resolveStoredAuth` reads. `LoginStorage` extends it, so a `Login`'s injected storage works here too.
 * The default reads this package's native store, `.netrc`, and login state.
 */
export interface AuthStorage {
  /** Resolves the credential for `account`, or the netrc entry for `host` when `account` is undefined; see `getAuth`. */
  getAuth(account: string | undefined, host: string, service?: string): Promise<{
    readonly account?: string | undefined
    readonly token?: string | undefined
  }>
  /** Whether native storage is selected. False skips login state, as in forced-netrc mode. */
  hasNativeStorage(): boolean
  /** Reads the account-selection state for `location.service`; see `readLoginState`. */
  readLoginState(location: LoginStateLocation): Promise<undefined | {readonly account: string}>
}

export type ResolveStoredAuthOptions = {
  /** Directory holding login state. Without it, only the host's netrc entry is read. */
  readonly dataDir?: string | undefined
  /** Trusted API host, with optional port, such as `api.heroku.com`. The caller resolves `HEROKU_HOST`. */
  readonly host: string
  /** Native credential service. Defaults to `credentialServiceForHost(host)`. */
  readonly service?: string | undefined
  /** Defaults to this package's native store, `.netrc`, and login state. */
  readonly storage?: AuthStorage | undefined
}

/**
 * Whether `resolveStoredAuth` read the service's login state, and the account it held (undefined when the state was
 * missing or invalid). Callers that clean up stale state use this to decide whether there was state to clean up.
 */
export type LoginStateRead
  = | {readonly account: string | undefined; readonly consulted: true}
  | {readonly consulted: false}

export type StoredAuthResolution
  = | {readonly account: string; readonly found: true; readonly loginState: LoginStateRead; readonly token: string}
  | {readonly found: false; readonly loginState: LoginStateRead}
