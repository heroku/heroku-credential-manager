import * as fs from 'node:fs'
import * as os from 'node:os'
import {join} from 'node:path'
import {
  afterEach, beforeEach, describe, expect, it,
} from 'vitest'

import {getNativeCredentialStore, getStorageConfig, loginStatePath} from '../../src/index.js'
import {defaultLoginStorage} from '../../src/login/storage.js'

describe('defaultLoginStorage', function () {
  let originalNetrcWrite: string | undefined

  beforeEach(function () {
    originalNetrcWrite = process.env.HEROKU_NETRC_WRITE
  })

  afterEach(function () {
    if (originalNetrcWrite === undefined) delete process.env.HEROKU_NETRC_WRITE
    else process.env.HEROKU_NETRC_WRITE = originalNetrcWrite
  })

  it('does not report native storage when forced netrc mode is active', function () {
    process.env.HEROKU_NETRC_WRITE = 'true'
    expect(getStorageConfig().credentialStore).to.equal(null)
    expect(defaultLoginStorage.hasNativeStorage()).to.equal(false)
  })

  it('reports native storage when it is actively selected', function ({skip}) {
    delete process.env.HEROKU_NETRC_WRITE
    if (!getNativeCredentialStore()) skip()
    expect(getStorageConfig().credentialStore).to.equal(getNativeCredentialStore())
    expect(defaultLoginStorage.hasNativeStorage()).to.equal(true)
  })

  describe('login state', function () {
    let dataDir: string

    beforeEach(function () {
      dataDir = fs.mkdtempSync(join(os.tmpdir(), 'heroku-login-storage-'))
    })

    afterEach(function () {
      fs.rmSync(dataDir, {force: true, recursive: true})
    })

    it('writes, reads, and deletes the state of the requested service only', async function () {
      const staging = {dataDir, service: 'heroku-cli@staging.herokudev.com'}
      const production = {dataDir, service: 'heroku-cli'}

      await defaultLoginStorage.writeLoginState(production, 'prod@example.com')
      await defaultLoginStorage.writeLoginState(staging, 'staging@example.com')

      expect(fs.existsSync(loginStatePath(staging))).toBe(true)
      expect(JSON.parse(fs.readFileSync(join(dataDir, 'login.json'), 'utf8'))).to.deep.equal({account: 'prod@example.com'})
      expect(await defaultLoginStorage.readLoginState(staging)).to.deep.equal({account: 'staging@example.com'})
      expect(await defaultLoginStorage.readLoginState(production)).to.deep.equal({account: 'prod@example.com'})

      await defaultLoginStorage.deleteLoginState(staging)

      expect(fs.existsSync(loginStatePath(staging))).toBe(false)
      expect(await defaultLoginStorage.readLoginState(production)).to.deep.equal({account: 'prod@example.com'})
    })
  })
})
