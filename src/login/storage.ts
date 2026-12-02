import type {LoginStorage} from './types.js'

import {
  deleteLoginState,
  getAuth,
  readLoginState,
  removeAuth,
  saveAuth,
  writeLoginState,
} from '../index.js'
import {nativeStorageSelected} from '../lib/credential-storage-selector.js'

export const defaultLoginStorage: LoginStorage = {
  deleteLoginState,
  getAuth,
  hasNativeStorage: nativeStorageSelected,
  readLoginState,
  removeAuth,
  saveAuth,
  writeLoginState,
}
