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
 *
 * Before 1.0, a minor release may add members, so implementations should expect to grow. `LoginStorage` will always
 * include every member.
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

/** Reads environment variables. `process.env` is read when none is given. */
export interface EnvironmentReader {
  /** Returns the value of an environment variable, if set. */
  get(name: string): string | undefined
}

/** The endpoint configuration `resolveApiHost` reads, as `Login` gets it in `config` and `environment`. */
export type ResolveApiHostOptions = {
  /** Explicit API host, with optional port. Wins over `apiUrl` and the environment. */
  readonly apiHost?: string | undefined
  /** Explicit API URL. Wins over the environment. */
  readonly apiUrl?: string | undefined
  /** Reads `HEROKU_API_URL` and `HEROKU_HOST`. Defaults to `process.env`. */
  readonly environment?: EnvironmentReader | undefined
}

export type ResolveStoredAuthOptions = {
  /** Directory holding login state. Without it, only the host's netrc entry is read. */
  readonly dataDir?: string | undefined
  /**
   * The API host, with optional port, such as `api.heroku.com`: the host `Login` gets as `config.apiHost`, not a bare
   * `HEROKU_HOST`. It's validated and lowercased. Defaults to `resolveApiHost()`, the host a `Login` with no endpoint
   * configuration uses. The caller sends the token only to the API at this host.
   */
  readonly host?: string | undefined
  /** Native credential service. Defaults to `credentialServiceForHost(host)`. */
  readonly service?: string | undefined
  /** Defaults to this package's native store, `.netrc`, and login state. */
  readonly storage?: AuthStorage | undefined
}

/**
 * Whether `resolveStoredAuth` read login state, where, and the account it held. `account` is normalized as
 * `readLoginState` does: trimmed, and undefined when the state is missing, invalid, or blank. So it can't tell a
 * missing file from an invalid one; a caller that cleans up stale state still checks whether `location` exists.
 */
export type LoginStateRead
  = | {readonly account: string | undefined; readonly consulted: true; readonly location: LoginStateLocation}
  | {readonly consulted: false}

/**
 * The result of `resolveStoredAuth`. A found `token` is a secret: don't log or serialize the result, and send the
 * token only to the API at the requested host.
 */
export type StoredAuthResolution
  = | {readonly account: string; readonly found: true; readonly loginState: LoginStateRead; readonly token: string}
  | {readonly found: false; readonly loginState: LoginStateRead}
