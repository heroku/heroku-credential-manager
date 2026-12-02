# Heroku Credential Manager

A Node.js library for storing, retrieving, and removing Heroku API credentials from any Node context — CLIs, SDK consumers, scripts, and services. Originally developed for the Heroku CLI, it uses the native credential store on macOS, Windows, and GNU/Linux when available, and supports `.netrc` storage.

By default it interoperates with the credentials the Heroku CLI stores (service name `heroku-cli`), so tools can share a single login; pass a custom `service` to isolate entries in the native credential store. Note that `.netrc` entries are keyed by host and account rather than service, so netrc-backed storage is not namespaced by `service`.

## Features

- Credential storage, retrieval, and deletion using native credential stores by default.
- Selects appropriate credential management tool based on system capabilities.
- Uses `.netrc` when native storage is unavailable or when `HEROKU_NETRC_WRITE=true`.
- Removes credentials from both native storage and `.netrc` so stale credentials are cleaned up when storage modes change.
- Provides an isolated `@heroku/heroku-credential-manager/login` entry point for injected browser, interactive, and legacy SSO login flows.

## Quick Start

### Requirements

Node.js 22 or later is required.

### Installation

```bash
# npm
npm install @heroku/heroku-credential-manager

# pnpm
pnpm add @heroku/heroku-credential-manager

# yarn
yarn add @heroku/heroku-credential-manager
```

### Usage Examples

```typescript
import {getAuth, removeAuth, saveAuth} from '@heroku/heroku-credential-manager'

await saveAuth('user@example.com', 'token', ['api.heroku.com'])

const auth = await getAuth('user@example.com', 'api.heroku.com')
// auth is {account: 'user@example.com', token: 'token'}

await removeAuth('user@example.com', ['api.heroku.com'])
```

`saveAuth(account, token, hosts, service?)` stores the credential. `getAuth(account, host, service?)` returns the stored account and token; pass `undefined` for the account to read the host from `.netrc`. When an account is provided, a native miss falls back only to a matching `.netrc` login; native backend errors are surfaced. `removeAuth(account, hosts, service?, expectedToken?)` removes the requested credential. A supplied account guards `.netrc` removal so only entries with that login are eligible; `undefined` retains unconditional cleanup of the supplied hosts. The optional `expectedToken` is a best-effort conditional safeguard against deleting a replacement token, not a guarantee of atomic cross-process cleanup. The optional service defaults to `heroku-cli`.

### Resolving the stored credential

`resolveStoredAuth({host, dataDir?, service?, storage?})` finds the credential a consumer should use for an API host, with the same rule `Login` uses. With a `dataDir` and native storage selected, it reads the service's own login state (see below) and looks that account up in the native store. Otherwise it reads the host's `.netrc` entry. `service` defaults to `credentialServiceForHost(host)`.

```typescript
import {resolveStoredAuth} from '@heroku/heroku-credential-manager'

const auth = await resolveStoredAuth({dataDir, host: new URL(apiUrl).host})
if (auth.found) useToken(auth.token)
```

`host` is required. It's the host of the `config.apiUrl` you pass to `Login`, such as `api.staging.herokudev.com`, not the bare `HEROKU_HOST` value `staging.herokudev.com`. `Login`, `resolveStoredAuth`, and `credentialServiceForHost` all lowercase the host and drop a `:443` port, so `new URL(apiUrl).host` finds the host and service `Login` saved under.

A missing credential resolves `{found: false}`; any other error, such as an unavailable native store, is thrown. It doesn't read `HEROKU_API_KEY`, so check `resolveEnvAuth` first. Pass `storage` (an `AuthStorage`) to substitute the stores, for example in tests. `nativeStorageSelected()` reports whether native storage, and so login state, is in use.

- An invalid `host` throws before any I/O. Send the token only to the API at that host.
- Accounts are trimmed, and a blank one counts as none. `readLoginState` applies the same rule.
- The token is a secret. Don't log or serialize the result.
- `loginState` says whether login state was read, its `location`, and the account it held. An `account` of `undefined` means the state was missing or invalid. To tell those apart, for example before cleaning up stale state, check whether `location` exists.

### Storage behavior

On non-Windows platforms, `.netrc` writes open the netrc path with `O_NOFOLLOW` and refuse a symbolic link at that path. Reads through a symbolic link remain supported, and a rejected write leaves the link target unchanged. Dotfile-manager setups that symlink `.netrc` must use a regular file at the netrc path for operations that write it.

A successful native credential-store save removes matching stale `.netrc` entries for the supplied hosts. Entries belonging to another login are preserved.

Native backend errors are surfaced rather than hidden by `.netrc` fallback. Only a confirmed missing native credential falls back to `.netrc`.

The native handlers throw `NativeCredentialNotFoundError` for a confirmed missing credential. Consumers calling a handler directly can distinguish that result from an unavailable or degraded backend:

```typescript
import {NativeCredentialNotFoundError} from '@heroku/heroku-credential-manager'

try {
  handler.getAuth('user@example.com', 'heroku-cli')
} catch (error) {
  if (error instanceof NativeCredentialNotFoundError) {
    // The native credential does not exist.
  } else {
    throw error
  }
}
```

Top-level `removeAuth` uses a supplied account to guard `.netrc` entries by login. Passing `undefined` removes the supplied hosts regardless of stored login so callers can request unconditional host cleanup after storage-mode changes.

### Injected login consumers

Login is intentionally available only from the `/login` subpath. Consumers provide semantic prompts and a narrow Heroku API client factory, pass the trusted endpoint `config` (`apiUrl` is required), and may inject a Fetch-compatible function, browser opening, output/progress, timers, environment, and storage behavior. This keeps command frameworks, `@heroku/heroku-fetch`, and browser packages outside the credential manager:

```typescript
import {
  type HerokuApiClientLike,
  Login,
  type LoginDependencies,
} from '@heroku/heroku-credential-manager/login'

import {createPlatformApiClient} from './platform-api-client.js'

// This adapter belongs to the consumer. Create a fresh client authorized with
// the token supplied for each operation; do not capture an ambient CLI token.
const apiClientForToken: LoginDependencies['apiClientForToken'] = token => {
  const client = createPlatformApiClient({token})
  return {
    delete: (path, options) => client.delete(path, options),
    get: (path, options) => client.get(path, options),
  } satisfies HerokuApiClientLike
}

const login = new Login({
  apiClientForToken,
  browser: {open: async url => launchBrowser(url)},
  config: {apiUrl, gitHost},
  fetch: fetchImplementation,
  prompt: {
    accessToken: () => promptSecret('Access token'),
    email: previous => promptText('Email', previous),
    loginMethod: () => readLoginKey(),
    organization: previous => promptText('Organization name', previous),
    password: () => promptSecret('Password'),
    secondFactor: () => promptSecret('Two-factor code'),
  },
})

const auth = await login.login({method: 'browser'})
await login.logout(auth)
```

`LoginDependencies.apiClientForToken` is a required, consumer-owned factory. `Login` passes it the token for the current login or logout operation, and the factory must return a client authorized with that token rather than an ambient credential. Its result implements the package-local `HerokuApiClientLike` contract: exactly generic `get(path, options?)` and `delete(path, options?)` methods returning `{body, headers, status}`. The injected `fetch` implements `FetchLike` and is used for OAuth POSTs and non-Platform requests. Request failures with an HTTP status are surfaced as `LoginRequestError`; its public body is limited to sanitized `id`, `message`, and `resource` fields.

`login()` supports `browser`, `interactive`, and `sso`, returns a persisted `{account, token}`, never revokes an existing session during re-login, and rejects cancellation with `LoginCancelledError` (`exitCode` is `130` for Ctrl-C and `0` for `q`). Browser and SSO flows always emit a manual URL; failure to open a browser does not invalidate that flow. The default storage adapter uses this package's native/`.netrc` APIs. `logout(entry)` requires the returned credential entry and always attempts local API/Git credential cleanup, including when remote revocation fails. With a configured `dataDir` it also attempts to delete the login state for its own credential service, and leaves every other service's state alone. Backing-store failures can prevent guaranteed removal.

`config.apiUrl` is required. This package doesn't read the Platform API or Git host variables (`HEROKU_HOST`, `HEROKU_API_URL`, `HEROKU_PLATFORM_HOST`, `HEROKU_GIT_HOST`): pass the API URL your Platform API client uses, and the Git host if you want one. Credentials are saved under the host of `apiUrl`, lowercased and without a `:443` port, so `https://api.heroku.com:443` saves under `api.heroku.com`. Callers are responsible for treating endpoint configuration as trusted. Base `apiUrl` and `loginHost` values must not contain a query or fragment, while `ssoUrl` is a complete URL and may contain both. `gitHost` has no default: omitting it avoids writing the API credential for any Git host; set a trusted `gitHost` explicitly to opt in. The canonical `api.heroku.com` endpoint uses the existing `heroku-cli` native credential service. Other API hosts derive an isolated `heroku-cli@<normalized-api-host>` service, including a port other than `:443`, so custom native credentials do not collide with production. `config.credentialService` can override that namespace with a nonempty, NUL-free, well-formed Unicode value. Each credential service has its own account-selection state: `heroku-cli` uses `<dataDir>/login.json`, and every other service uses `<dataDir>/login-state/<service>.json`. The file name is the service with every byte other than lowercase letters, digits, `.`, and `-` percent-encoded (uppercase hex), so `heroku-cli@api.example.test:8443` becomes `heroku-cli%40api.example.test%3A8443.json`. Names Windows reserves for devices get their first byte escaped, and a name over 200 characters keeps a readable prefix followed by `~` and the SHA-256 of the service. `readLoginState`, `writeLoginState`, `deleteLoginState`, and `loginStatePath` take a `LoginStateLocation` (`{dataDir, service}`, both required); pass `DEFAULT_CREDENTIAL_SERVICE` or `credentialServiceForHost(apiHost)` as the service. They throw `TypeError` for an invalid service. Use `loginStatePath` rather than building the path yourself. Built-in fetch-based requests reject all redirects and identify themselves with a package-specific User-Agent. This package doesn't check hosts against a Heroku-domain allowlist: in the CLI, `@heroku/heroku-fetch` applies it when it resolves `apiUrl` from the environment.

`config.timeoutMs` limits login acquisition (10 minutes by default), but does not cancel credential persistence after credentials have been acquired. For logout, the same timeout is the remote-revocation deadline: it aborts remote requests, while already-started local credential and login-state cleanup is awaited because those operations are not cancellable. Logout therefore has no overall time bound and remains pending indefinitely if local cleanup never settles. Cleanup passes the logged-out token as `expectedToken` as defense in depth, but this conditional check does not guarantee cross-process race safety. `config.requestTimeoutMs` separately limits each HTTP request. In forced-netrc mode (`HEROKU_NETRC_WRITE=true`), login credentials persist only to `.netrc`, interactive login prefills the account from the API host's `.netrc` entry, and login does not read or write native login state even when a native credential backend is installed. Logout and top-level `removeAuth` may still attempt OS-native cleanup so credentials left by an earlier storage mode do not remain stale.

## Migrating from 0.3

- `Login` requires `config.apiUrl`. Pass the URL your Platform API client uses, for example heroku-fetch's `resolveServiceBaseUrl('platform')`. The package no longer reads `HEROKU_HOST`, `HEROKU_API_URL`, or `HEROKU_GIT_HOST`.
- `config.apiHost` is removed. Credentials are saved under the host of `apiUrl`.
- `config.gitHost` has no default. Pass it, for example `git.heroku.com`, to keep saving the API token for Git. Without it, logout doesn't remove an earlier Git entry either.
- `resolveStoredAuth` requires `host`, and `resolveApiHost` is removed. Pass `new URL(apiUrl).host`.
- Hosts are lowercased and lose a `:443` port everywhere, including `credentialServiceForHost`, which now throws for a value that isn't a host. A credential an earlier version saved under a `:443` host, such as `api.heroku.com:443` in `.netrc` or the `heroku-cli@api.heroku.com:443` native service, is no longer found or removed. Log in again, then delete the old entry.

## Development

```bash
npm ci
npm run typecheck
npm run build
npm run lint
npm run unit
npm run test:package
```

`npm run test:package` verifies the packed tarball in isolated runtime and type-checking consumer projects. It uses an isolated home directory so the exercised netrc and login-state paths avoid the user's normal credential files, and verifies that the root runtime entry point does not pull in the separately exported login implementation or its framework/browser dependency concerns.

## License

Apache-2.0. See [LICENSE.txt](LICENSE.txt) for details.

## Contributing

We welcome issues and PRs. Please follow conventional commits, keep changes
under 200 lines per commit, and ensure tests and type checks pass. See
`CONTRIBUTING.md` for details.
