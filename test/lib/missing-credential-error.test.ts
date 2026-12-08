
import {
  describe, expect, it,
} from 'vitest'

import {isMissingCredentialError, MissingCredentialError} from '../../src/lib/missing-credential-error.js'
import {NativeCredentialNotFoundError} from '../../src/native-credential-not-found-error.js'

describe('isMissingCredentialError', function () {
  it('recognizes MissingCredentialError', function () {
    expect(isMissingCredentialError(new MissingCredentialError('No auth found'))).toBe(true)
  })

  it('recognizes NativeCredentialNotFoundError', function () {
    expect(isMissingCredentialError(new NativeCredentialNotFoundError('not found'))).toBe(true)
  })

  it('recognizes the bare "No auth found" message', function () {
    expect(isMissingCredentialError(new Error('No auth found'))).toBe(true)
  })

  it('recognizes host-scoped "No auth found for <host>"', function () {
    expect(isMissingCredentialError(new Error('No auth found for api.heroku.com'))).toBe(true)
    expect(isMissingCredentialError(new Error('No auth found for api.staging.herokudev.com'))).toBe(true)
  })

  it('recognizes the netrc account-mismatch message', function () {
    expect(isMissingCredentialError(new Error('Netrc credential does not match the requested account for host'))).toBe(true)
  })

  it('does not match unrelated errors', function () {
    expect(isMissingCredentialError(new Error('network down'))).toBe(false)
    expect(isMissingCredentialError(new Error('No auth'))).toBe(false)
  })

  it('does not match non-Error values', function () {
    expect(isMissingCredentialError('No auth found')).toBe(false)
    expect(isMissingCredentialError(42)).toBe(false)
    expect(isMissingCredentialError(null)).toBe(false)
    expect(isMissingCredentialError({message: 'No auth found'})).toBe(false)
  })
})
