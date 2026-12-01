import type {LoginStorage} from './types.js'

import {
  deleteLoginState,
  getAuth,
  getStorageConfig,
  readLoginState,
  removeAuth,
  saveAuth,
  writeLoginState,
} from '../index.js'

export const defaultLoginStorage: LoginStorage = {
  deleteLoginState: ({dataDir, service}) => deleteLoginState(dataDir, service),
  getAuth,
  hasNativeStorage: () => Boolean(getStorageConfig().credentialStore),
  readLoginState: ({dataDir, service}) => readLoginState(dataDir, service),
  removeAuth,
  saveAuth,
  writeLoginState: ({dataDir, service}, account) => writeLoginState(dataDir, account, service),
}
