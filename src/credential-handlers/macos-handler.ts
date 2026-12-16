import {Scrubber} from '@heroku/js-blanket'
import childProcess from 'node:child_process'

import type {KeychainAuthEntry} from '../lib/types.js'

import {NativeCredentialNotFoundError} from '../native-credential-not-found-error.js'

class InvalidCredentialValueError extends Error {}

// `security -i` reads at most 4095 bytes per line and runs the rest as another command.
const maxSecurityInteractiveLineBytes = 4000

interface SecurityResult {
  error?: Error
  signal?: NodeJS.Signals | null
  status: null | number
  stderr?: Buffer | null | string
}

/**
 * Handles credential storage, removal, and retrieval using the macOS Keychain.
 * Uses the macOS security command-line tool to interact with the Keychain.
 */
export class MacOSHandler {
  private readonly scrubber = new Scrubber({
    patterns: [
      /-a\s+"(?:[^"\\]|\\.)*"/g, // Scrub account (-a flag), including escaped quotes
    ],
  })

  /**
   * Retrieves the authentication token from macOS Keychain.
   * @param account - The account login to use (e.g. 'test@example.com')
   * @param service - The service name to use
   * @returns The stored authentication token.
   * @throws NativeCredentialNotFoundError if the token is not found; Error if retrieval fails.
   */
  public getAuth(account: string, service: string): string {
    try {
      this.validateValue(account, 'Account')
      this.validateValue(service, 'Service')

      const spawnResult = childProcess.spawnSync(
        'security',
        ['find-generic-password', '-a', account, '-s', service, '-w'],
        {encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe']},
      )

      this.throwOnFailure(spawnResult, [44])

      if (spawnResult.status === 44) {
        throw new NativeCredentialNotFoundError(spawnResult.stderr?.toString() || 'exit 44')
      }

      const token = spawnResult.stdout.trim()

      if (!token) {
        throw new NativeCredentialNotFoundError('Token not found')
      }

      return token
    } catch (error) {
      const {message} = error as Error
      if (error instanceof InvalidCredentialValueError) {
        throw new TypeError(`Failed to retrieve token from macOS Keychain: ${message}`)
      }

      const diagnostic = `Failed to retrieve token from macOS Keychain: ${this.scrubError(message, [account, service])}`
      if (error instanceof NativeCredentialNotFoundError) {
        throw new NativeCredentialNotFoundError(diagnostic)
      }

      throw new Error(diagnostic)
    }
  }

  /**
   * Lists all accounts stored in macOS Keychain for a given service.
   * @param service - The service name to search for
   * @returns Array of account names found for the service
   * @throws Error if the search operation fails
   */
  public listAccounts(service: string): string[] {
    try {
      this.validateValue(service, 'Service')

      const spawnResult = childProcess.spawnSync(
        'security',
        ['dump-keychain'],
        {encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe']},
      )

      this.throwOnFailure(spawnResult)

      const output = spawnResult.stdout

      // Expected output format:
      // keychain: "/path/to/keychain"
      // version: 512
      // class: "genp"
      // attributes:
      //     0x00000007 <blob>="service-name"
      //     "acct"<blob>="account-name"
      //     "svce"<blob>="service-name"
      //     ...

      const accounts: string[] = []

      // Split by keychain entry boundaries
      const entries = output.split(/^keychain:/m)

      for (const entry of entries) {
        // Only process generic password entries
        if (!entry.includes('class: "genp"')) continue

        if (readKeychainAttribute(entry, 'svce') !== service) continue

        const account = readKeychainAttribute(entry, 'acct')
        if (account) {
          accounts.push(account)
        }
      }

      return accounts
    } catch (error) {
      const {message} = error as Error
      if (error instanceof InvalidCredentialValueError) {
        throw new TypeError(`Failed to list accounts in macOS Keychain: ${message}`)
      }

      throw new Error(`Failed to list accounts in macOS Keychain: ${this.scrubError(message, [service])}`)
    }
  }

  /**
   * Removes the authentication token from macOS Keychain.
   * @param account - The account login to use (e.g. 'test@example.com')
   * @param service - The service name to use
   * @returns void
   * @throws Error if the removal operation fails.
   */
  public removeAuth(account: string, service: string): void {
    try {
      this.validateValue(account, 'Account')
      this.validateValue(service, 'Service')

      const spawnResult = childProcess.spawnSync(
        'security',
        ['delete-generic-password', '-a', account, '-s', service],
        {encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe']},
      )

      // security exits 44 when the generic password does not exist (e.g. netrc-only login)
      this.throwOnFailure(spawnResult, [44])
    } catch (error) {
      const {message} = error as Error
      if (error instanceof InvalidCredentialValueError) {
        throw new TypeError(`Failed to remove token from macOS Keychain: ${message}`)
      }

      throw new Error(`Failed to remove token from macOS Keychain: ${this.scrubError(message, [account, service])}`)
    }
  }

  /**
   * Saves an authentication entry to macOS Keychain.
   * If a credential with the same name already exists, it is updated with the new token.
   * @param auth - The authentication entry containing account and token information to store.
   * @returns void
   * @throws Error if the save operation fails.
   */
  public saveAuth(auth: KeychainAuthEntry): void {
    try {
      this.validateValue(auth.account, 'Account')
      this.validateValue(auth.service, 'Service')
      this.validateValue(auth.token, 'Token')
      if (!auth.token) {
        throw new InvalidCredentialValueError('Token must not be empty')
      }

      // The add command goes to `security -i` on stdin, with the token as hex, so the token
      // isn't in the command line and needs no quoting.
      const token = Buffer.from(auth.token, 'utf8').toString('hex')
      const command = `add-generic-password -U -a ${quoteForSecurityInteractive(auth.account, 'Account')} -s ${quoteForSecurityInteractive(auth.service, 'Service')} -X ${token}\n`
      if (Buffer.byteLength(command, 'utf8') > maxSecurityInteractiveLineBytes) {
        throw new InvalidCredentialValueError('Account, service and token are too long to store')
      }

      const spawnResult = childProcess.spawnSync(
        'security',
        ['-i'],
        {encoding: 'utf8', input: command, stdio: ['pipe', 'pipe', 'pipe']},
      )

      this.throwOnFailure(spawnResult)
    } catch (error) {
      const {message} = error as Error
      if (error instanceof InvalidCredentialValueError) {
        throw new TypeError(`Failed to store token in macOS Keychain: ${message}`)
      }

      // Also the forms given to `security -i`: the escaped account and service, and the
      // token's hex in either letter case.
      const hexToken = Buffer.from(auth.token, 'utf8').toString('hex')
      const values = [
        auth.account,
        auth.service,
        escapeForSecurityInteractive(auth.account),
        escapeForSecurityInteractive(auth.service),
        auth.token,
        hexToken,
        hexToken.toUpperCase(),
      ]
      throw new Error(`Failed to store token in macOS Keychain: ${this.scrubError(message, values)}`)
    }
  }

  /**
   * Scrubs account names and passwords/tokens from error messages.
   *
   * @param message - The error message to scrub
   * @param values - Exact sensitive values to scrub
   * @returns The scrubbed error message with sensitive data replaced by "[SCRUBBED]"
   */
  private scrubError(message: string, values: string[] = []): string {
    let scrubbedMessage = message
    const sensitiveVariants = values.flatMap(value => {
      const normalized = value.replaceAll('\r\n', '\n').replaceAll('\r', '\n')
      const crlfNormalized = normalized.replaceAll('\n', '\r\n')
      return [value, normalized, crlfNormalized].flatMap(variant => [variant, Buffer.from(variant, 'utf8').toString('base64')])
    }).filter(Boolean)

    for (const value of [...new Set(sensitiveVariants)].sort((left, right) => right.length - left.length)) {
      scrubbedMessage = scrubbedMessage.replaceAll(value, '[SCRUBBED]')
    }

    const result = this.scrubber.scrub({message: scrubbedMessage})
    return result.data.message
  }

  private throwOnFailure(result: SecurityResult, allowedStatuses: number[] = []): void {
    if (result.error) {
      throw result.error
    }

    if (result.signal) {
      throw new Error(`terminated by signal ${result.signal}`)
    }

    if (result.status !== 0 && !allowedStatuses.includes(result.status ?? -1)) {
      throw new Error(result.stderr?.toString() || `exit ${result.status ?? -1}`)
    }
  }

  private validateValue(value: string, name: string): void {
    if (value.includes('\0')) {
      throw new InvalidCredentialValueError(`${name} must not contain NUL characters`)
    }
  }
}

/**
 * Quotes a value for one line of `security -i` input. Its parser reads `\\` and `\"` as
 * escapes inside double quotes and treats `$` literally. A line break would end the command,
 * so values containing one are refused.
 */
function quoteForSecurityInteractive(value: string, name: string): string {
  if (/[\n\r]/.test(value)) {
    throw new InvalidCredentialValueError(`${name} must not contain line breaks`)
  }

  return `"${escapeForSecurityInteractive(value)}"`
}

/** Escapes backslashes and double quotes the way `security -i` reads them inside double quotes. */
function escapeForSecurityInteractive(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll('"', String.raw`\"`)
}

type KeychainAttribute = 'acct' | 'svce'

function keychainAttributePattern(name: KeychainAttribute): RegExp {
  return new RegExp(`^[ \\t]*"${name}"<blob>=(?:0x([\\dA-Fa-f]+)(?:[ \\t]+".*")?[ \\t]*|"(.*)")$`, 'm')
}

const keychainAttributePatterns: Record<KeychainAttribute, RegExp> = {
  acct: keychainAttributePattern('acct'),
  svce: keychainAttributePattern('svce'),
}

/**
 * Reads one attribute from a `security dump-keychain` entry. Values with backslashes, control
 * characters or non-ASCII characters are printed as hex, followed on the same line by an
 * escaped string unless every byte is non-ASCII, so the hex is decoded when present.
 */
function readKeychainAttribute(entry: string, name: KeychainAttribute): string | undefined {
  const match = entry.match(keychainAttributePatterns[name])
  if (!match) return undefined
  return match[1] === undefined ? match[2] : Buffer.from(match[1], 'hex').toString('utf8')
}
