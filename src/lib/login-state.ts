import * as fs from 'node:fs'
import {join} from 'node:path'

import {DEFAULT_CREDENTIAL_SERVICE} from './credential-service.js'
import {credDebug} from './debug.js'

const LOGIN_STATE_FILE = 'login.json'
const SERVICE_LOGIN_STATE_DIR = 'login-state'

type LoginState = {
  account: string
}

/**
 * Characters kept as-is in a per-service file name. Uppercase is escaped so that names stay distinct
 * on case-insensitive file systems.
 */
const SAFE_FILE_NAME_CHAR = /^[\d.a-z-]$/

/** Names Windows reserves for devices, whatever the extension. */
const WINDOWS_RESERVED_NAME = /^(?:aux|com\d|con|lpt\d|nul|prn)$/

function percentEncode(byte: number): string {
  return `%${byte.toString(16).toUpperCase().padStart(2, '0')}`
}

/**
 * Encodes a credential service as a file-name stem. The encoding is injective, never produces a
 * path separator, and avoids names that Windows can't create.
 */
function serviceFileStem(service: string): string {
  const bytes = [...Buffer.from(service, 'utf8')]
  let stem = bytes.map(byte => {
    const char = String.fromCodePoint(byte)
    return byte < 0x80 && SAFE_FILE_NAME_CHAR.test(char) ? char : percentEncode(byte)
  }).join('')
  // Windows treats `nul.json`, and even `nul.foo.json`, as a device. Escaping the first byte avoids that.
  if (WINDOWS_RESERVED_NAME.test(stem.split('.')[0])) stem = percentEncode(bytes[0]) + stem.slice(1)
  return stem
}

function assertService(service: string): void {
  if (typeof service !== 'string' || service.length === 0 || service.includes('\0')) {
    throw new TypeError('service must be a nonempty string without NUL')
  }
}

function isDefaultService(service: string | undefined): boolean {
  return service === undefined || service === DEFAULT_CREDENTIAL_SERVICE
}

/**
 * Returns the path of the login state for a credential service.
 *
 * The default `heroku-cli` service uses `<dataDir>/login.json`. Every other service uses its own file
 * under `<dataDir>/login-state/`, so a login on one API host never selects the account for another.
 */
export function loginStatePath(dataDir: string, service?: string): string {
  if (isDefaultService(service)) return join(dataDir, LOGIN_STATE_FILE)
  assertService(service as string)
  return join(dataDir, SERVICE_LOGIN_STATE_DIR, `${serviceFileStem(service as string)}.json`)
}

/** Reads the account-selection state for `service` (default `heroku-cli`). Missing or invalid state reads as undefined. */
export async function readLoginState(dataDir: string, service?: string): Promise<LoginState | undefined> {
  const filePath = loginStatePath(dataDir, service)

  try {
    const content = await fs.promises.readFile(filePath, 'utf8')
    const parsed = JSON.parse(content)

    if (typeof parsed?.account === 'string' && parsed.account.length > 0) {
      return {account: parsed.account}
    }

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

/** Writes the account-selection state for `service` (default `heroku-cli`). */
export async function writeLoginState(dataDir: string, account: string, service?: string): Promise<void> {
  const filePath = loginStatePath(dataDir, service)
  const directories = isDefaultService(service) ? [dataDir] : [dataDir, join(dataDir, SERVICE_LOGIN_STATE_DIR)]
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

/** Best-effort removal of the account-selection state for `service` (default `heroku-cli`). */
export async function deleteLoginState(dataDir: string, service?: string): Promise<void> {
  const filePath = loginStatePath(dataDir, service)

  try {
    await fs.promises.unlink(filePath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      credDebug('failed to delete login state file: %s', (error as Error).message)
    }
  }
}
