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
