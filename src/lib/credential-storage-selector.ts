import childProcess from 'node:child_process'

import {credDebug} from './debug.js'

export const CredentialStore = {
  LinuxSecretService: 'linux-secret-service',
  MacOSKeychain: 'macos-keychain',
  WindowsCredentialManager: 'windows-credential-manager',
} as const

export type CredentialStore = typeof CredentialStore[keyof typeof CredentialStore]

export type StorageConfig = {
  credentialStore: CredentialStore | null
  useNetrc: boolean
}

/**
 * Determines whether the secret-tool command is accessible.
 *
 * @returns True if secret-tool is installed and accessible, false otherwise
 */
function hasSecretTool(): boolean {
  try {
    childProcess.execSync('which secret-tool', {
      stdio: 'ignore',
    })
    return true
  } catch {
    return false
  }
}

/**
 * Native credential backend for this platform (Keychain, Secret Service, Windows vault).
 * Ignores HEROKU_NETRC_WRITE so logout can clear credentials written before that mode was used.
 */
export function getNativeCredentialStore(): CredentialStore | null {
  const {platform} = process

  switch (platform) {
    case 'darwin': {
      return CredentialStore.MacOSKeychain
    }

    case 'linux': {
      return hasSecretTool() ? CredentialStore.LinuxSecretService : null
    }

    case 'win32': {
      return CredentialStore.WindowsCredentialManager
    }

    default: {
      return null
    }
  }
}

/**
 * Determines whether to use OS-native credential storage or .netrc file.
 *
 * By default, uses the native credential store exclusively when available.
 * `HEROKU_NETRC_WRITE=true` selects netrc-only mode, skipping the native store entirely.
 *
 * @returns Object containing storage configuration
 */
export function getStorageConfig(): StorageConfig {
  const netrcWriteLegacy = process.env.HEROKU_NETRC_WRITE?.toLowerCase() === 'true'

  if (netrcWriteLegacy) {
    credDebug('HEROKU_NETRC_WRITE=true: using netrc-only storage')
    return {
      credentialStore: null,
      useNetrc: true,
    }
  }

  const nativeCredentialStore = getNativeCredentialStore()
  credDebug('selected storage: %s', nativeCredentialStore ?? 'netrc (no native store available)')

  return {
    credentialStore: nativeCredentialStore,
    useNetrc: !nativeCredentialStore,
  }
}

/** Whether native storage is selected: false without a native store, or in forced-netrc mode. */
export function nativeStorageSelected(): boolean {
  return Boolean(getStorageConfig().credentialStore)
}
