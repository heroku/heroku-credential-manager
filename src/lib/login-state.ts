import {createHash} from 'node:crypto'
import * as fs from 'node:fs'
import {dirname, join, resolve} from 'node:path'

import type {LoginState, LoginStateLocation} from './types.js'

import {assertCredentialService, DEFAULT_CREDENTIAL_SERVICE} from './credential-service.js'
import {credDebug} from './debug.js'

const LOGIN_STATE_FILE = 'login.json'
const SERVICE_LOGIN_STATE_DIR = 'login-state'

/**
 * Characters kept as-is in a per-service file name. Uppercase is escaped so that names stay distinct
 * on case-insensitive file systems.
 */
const SAFE_FILE_NAME_CHAR = /^[\d.a-z-]$/

/** Names Windows reserves for devices, whatever the extension. */
const WINDOWS_RESERVED_NAME = /^(?:aux|com\d|con|lpt\d|nul|prn)$/

/** Longest stem kept as-is. With `.json` it stays well under the common 255-byte file-name limit. */
const MAX_STEM_LENGTH = 200

/** Length of the readable prefix kept in a hashed stem: `<prefix>~<64 hex digits>` is `MAX_STEM_LENGTH` long. */
const HASHED_STEM_PREFIX_LENGTH = MAX_STEM_LENGTH - 1 - 64

function percentEncode(byte: number): string {
  return `%${byte.toString(16).toUpperCase().padStart(2, '0')}`
}

/** Shortens a stem without leaving a partial `%XX` escape at the end. */
function truncatedStem(stem: string): string {
  const prefix = stem.slice(0, HASHED_STEM_PREFIX_LENGTH)
  const escape = prefix.lastIndexOf('%')
  return escape > prefix.length - 3 ? prefix.slice(0, escape) : prefix
}

/**
 * Encodes a credential service as a file-name stem. Distinct services get distinct stems, and a stem
 * never contains a path separator or a name that Windows can't create.
 *
 * This encoding is a persisted format. Every package version that shares a dataDir must compute the
 * same file name for a service, so don't change the safe characters, the reserved names, the length
 * limit, or the hash. A changed rule orphans existing state; test/lib/login-state.test.ts pins it.
 *
 * Every byte outside `[a-z0-9.-]` becomes `%XX`. A stem longer than `MAX_STEM_LENGTH` becomes a
 * readable prefix, `~`, and the SHA-256 of the service. A plain stem never contains `~`, because `~`
 * is always escaped, so a hashed stem can't equal a plain one.
 */
function serviceFileStem(service: string): string {
  const bytes = Buffer.from(service, 'utf8')
  let stem = [...bytes].map(byte => {
    const char = String.fromCodePoint(byte)
    return byte < 0x80 && SAFE_FILE_NAME_CHAR.test(char) ? char : percentEncode(byte)
  }).join('')
  // Windows treats `nul.json`, and even `nul.foo.json`, as a device. Escaping the first byte avoids that.
  if (WINDOWS_RESERVED_NAME.test(stem.split('.')[0])) stem = percentEncode(bytes[0]) + stem.slice(1)
  if (stem.length <= MAX_STEM_LENGTH) return stem
  return `${truncatedStem(stem)}~${createHash('sha256').update(bytes).digest('hex')}`
}

/**
 * Normalizes a stored account: surrounding whitespace is trimmed, and a blank or non-string value is no account.
 * Every reader of login state and stored credentials applies this, so they agree on which account is selected.
 */
export function normalizedAccount(account: unknown): string | undefined {
  return typeof account === 'string' ? account.trim() || undefined : undefined
}

/**
 * Returns the path of the login state for a credential service.
 *
 * `DEFAULT_CREDENTIAL_SERVICE` uses `<dataDir>/login.json`. Every other service uses its own file
 * under `<dataDir>/login-state/`, so a login on one API host never selects the account for another.
 *
 * @throws TypeError when `service` is empty, contains NUL, or isn't well-formed Unicode.
 */
export function loginStatePath({dataDir, service}: LoginStateLocation): string {
  assertCredentialService(service)
  if (service === DEFAULT_CREDENTIAL_SERVICE) return join(dataDir, LOGIN_STATE_FILE)
  return join(dataDir, SERVICE_LOGIN_STATE_DIR, `${serviceFileStem(service)}.json`)
}

/**
 * Reads the account-selection state for a credential service. Missing or invalid state, including a blank account,
 * reads as undefined. The account is trimmed; see `normalizedAccount`.
 *
 * @throws TypeError when `location.service` is invalid; see `loginStatePath`.
 */
export async function readLoginState(location: LoginStateLocation): Promise<LoginState | undefined> {
  const filePath = loginStatePath(location)

  try {
    const content = await fs.promises.readFile(filePath, 'utf8')
    const parsed = JSON.parse(content)

    const account = normalizedAccount(parsed?.account)
    if (account) return {account}

    credDebug('login state file missing valid account field: %s', filePath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      credDebug('failed to read login state file: %s', (error as Error).message)
    }
  }
}

async function restrictDirectory(directory: string): Promise<void> {
  const directoryHandle = await fs.promises.open(
    directory,
    // eslint-disable-next-line no-bitwise
    fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW,
  )
  try {
    await directoryHandle.chmod(0o700)
  } finally {
    await directoryHandle.close()
  }
}

/**
 * Writes the account-selection state for a credential service.
 *
 * On POSIX, the directories are restricted to 0700 and the file to 0600, and a symlinked directory or
 * file is refused.
 *
 * @throws TypeError when `location.service` is invalid; see `loginStatePath`.
 */
export async function writeLoginState(location: LoginStateLocation, account: string): Promise<void> {
  const filePath = loginStatePath(location)
  // loginStatePath alone decides the layout. The file lives in dataDir or a directory under it.
  const {dataDir} = location
  const stateDir = dirname(filePath)
  const directories = resolve(stateDir) === resolve(dataDir) ? [dataDir] : [dataDir, stateDir]
  const content = JSON.stringify({account}) + '\n'

  for (const directory of directories) {
    // eslint-disable-next-line no-await-in-loop
    await fs.promises.mkdir(directory, {mode: 0o700, recursive: true})
  }

  if (process.platform === 'win32') {
    await fs.promises.writeFile(filePath, content, {encoding: 'utf8', mode: 0o600})
    return
  }

  for (const directory of directories) {
    // eslint-disable-next-line no-await-in-loop
    await restrictDirectory(directory)
  }

  const fileHandle = await fs.promises.open(
    filePath,
    // eslint-disable-next-line no-bitwise
    fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW,
    0o600,
  )
  try {
    await fileHandle.chmod(0o600)
    await fileHandle.truncate(0)
    await fileHandle.writeFile(content, {encoding: 'utf8'})
  } finally {
    await fileHandle.close()
  }
}

/**
 * Best-effort removal of the account-selection state for a credential service. File-system errors are
 * logged, not thrown.
 *
 * @throws TypeError when `location.service` is invalid; see `loginStatePath`.
 */
export async function deleteLoginState(location: LoginStateLocation): Promise<void> {
  const filePath = loginStatePath(location)

  try {
    await fs.promises.unlink(filePath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      credDebug('failed to delete login state file: %s', (error as Error).message)
    }
  }
}
