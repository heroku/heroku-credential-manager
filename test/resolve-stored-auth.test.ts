import {expect, use} from 'chai'
import chaiAsPromised from 'chai-as-promised'
import fs from 'node:fs'
import os from 'node:os'
import {join} from 'node:path'
import sinon from 'sinon'

import type {AuthStorage, StoredAuthResolution} from '../src/lib/types.js'

import {MacOSHandler} from '../src/credential-handlers/macos-handler.js'
import {NetrcHandler} from '../src/credential-handlers/netrc-handler.js'
import {DEFAULT_CREDENTIAL_SERVICE, resolveStoredAuth, writeLoginState} from '../src/index.js'
import {MissingCredentialError} from '../src/lib/missing-credential-error.js'
import {NativeCredentialNotFoundError} from '../src/native-credential-not-found-error.js'

use(chaiAsPromised)

const STAGING_HOST = 'api.staging.herokudev.com'
const STAGING_SERVICE = `heroku-cli@${STAGING_HOST}`

/** Native storage whose login state points at state@example.com, and whose getAuth echoes the account it's given. */
function fakeStorage() {
  return {
    getAuth: sinon.stub<Parameters<AuthStorage['getAuth']>, ReturnType<AuthStorage['getAuth']>>()
      .callsFake(async account => ({account: account ?? 'netrc@example.com', token: 'token'})),
    hasNativeStorage: sinon.stub<[], boolean>().returns(true),
    readLoginState: sinon.stub<Parameters<AuthStorage['readLoginState']>, ReturnType<AuthStorage['readLoginState']>>()
      .resolves({account: 'state@example.com'}),
  }
}

describe('resolveStoredAuth', function () {
  afterEach(function () {
    sinon.restore()
  })

  it('looks up the account its login state points at', async function () {
    const storage = fakeStorage()

    const result = await resolveStoredAuth({dataDir: '/data', host: 'api.heroku.com', storage})

    expect(result).to.deep.equal({
      account: 'state@example.com',
      found: true,
      loginState: {account: 'state@example.com', consulted: true},
      token: 'token',
    })
    expect(storage.readLoginState.calledOnceWithExactly({dataDir: '/data', service: DEFAULT_CREDENTIAL_SERVICE})).to.be.true
    expect(storage.getAuth.calledOnceWithExactly('state@example.com', 'api.heroku.com', DEFAULT_CREDENTIAL_SERVICE)).to.be.true
  })

  it('reads only its own service state, and derives the service from the host', async function () {
    const storage = fakeStorage()

    await resolveStoredAuth({dataDir: '/data', host: STAGING_HOST, storage})

    expect(storage.readLoginState.calledOnceWithExactly({dataDir: '/data', service: STAGING_SERVICE})).to.be.true
    expect(storage.getAuth.calledOnceWithExactly('state@example.com', STAGING_HOST, STAGING_SERVICE)).to.be.true
  })

  it('uses an explicit service', async function () {
    const storage = fakeStorage()

    await resolveStoredAuth({
      dataDir: '/data', host: 'api.heroku.com', service: 'private-heroku-cli', storage,
    })

    expect(storage.readLoginState.calledOnceWithExactly({dataDir: '/data', service: 'private-heroku-cli'})).to.be.true
    expect(storage.getAuth.calledOnceWithExactly('state@example.com', 'api.heroku.com', 'private-heroku-cli')).to.be.true
  })

  it('reads only netrc without a dataDir', async function () {
    const storage = fakeStorage()

    const result = await resolveStoredAuth({host: 'api.heroku.com', storage})

    expect(storage.readLoginState.notCalled).to.be.true
    expect(storage.getAuth.calledOnceWithExactly(undefined, 'api.heroku.com', DEFAULT_CREDENTIAL_SERVICE)).to.be.true
    expect(result).to.deep.include({account: 'netrc@example.com', found: true, loginState: {consulted: false}})
  })

  it('skips login state without native storage', async function () {
    const storage = fakeStorage()
    storage.hasNativeStorage.returns(false)

    const result = await resolveStoredAuth({dataDir: '/data', host: 'api.heroku.com', storage})

    expect(storage.readLoginState.notCalled).to.be.true
    expect(storage.getAuth.calledOnceWith()).to.be.true
    expect(result.loginState).to.deep.equal({consulted: false})
  })

  it('trims the accounts, and treats a blank state account as none', async function () {
    const padded = fakeStorage()
    padded.getAuth.resolves({account: ' state@example.com ', token: 'token'})
    padded.readLoginState.resolves({account: ' state@example.com '})
    expect(await resolveStoredAuth({dataDir: '/data', host: 'api.heroku.com', storage: padded})).to.deep.include({
      account: 'state@example.com',
      loginState: {account: 'state@example.com', consulted: true},
    })

    const blank = fakeStorage()
    blank.readLoginState.resolves({account: '  '})
    const result = await resolveStoredAuth({dataDir: '/data', host: 'api.heroku.com', storage: blank})
    expect(blank.getAuth.calledOnceWith()).to.be.true
    expect(result.loginState).to.deep.equal({account: undefined, consulted: true})
  })

  it('reports consulted state with no account when the state is missing', async function () {
    const storage = fakeStorage()
    storage.readLoginState.resolves()

    const result = await resolveStoredAuth({dataDir: '/data', host: 'api.heroku.com', storage})

    expect(result.loginState).to.deep.equal({account: undefined, consulted: true})
  })

  it('resolves not found for a missing credential', async function () {
    for (const error of [new MissingCredentialError('No auth found'), new NativeCredentialNotFoundError('heroku-cli')]) {
      const storage = fakeStorage()
      storage.getAuth.rejects(error)
      // eslint-disable-next-line no-await-in-loop
      expect(await resolveStoredAuth({dataDir: '/data', host: 'api.heroku.com', storage})).to.deep.equal({
        found: false,
        loginState: {account: 'state@example.com', consulted: true},
      })
    }
  })

  it('resolves not found for an empty account or token', async function () {
    for (const auth of [{account: 'user@example.com', token: ''}, {account: ' ', token: 'token'}, {}]) {
      const storage = fakeStorage()
      storage.getAuth.resolves(auth)
      // eslint-disable-next-line no-await-in-loop
      expect((await resolveStoredAuth({host: 'api.heroku.com', storage})).found, JSON.stringify(auth)).to.be.false
    }
  })

  it('rethrows any other error unchanged', async function () {
    const error = new Error('keychain locked')
    const storage = fakeStorage()
    storage.getAuth.rejects(error)

    await expect(resolveStoredAuth({dataDir: '/data', host: 'api.heroku.com', storage})).to.be.rejectedWith(error)
  })

  it('rejects an invalid service', async function () {
    await expect(resolveStoredAuth({dataDir: '/data', host: 'api.heroku.com', service: 'a\0b'})).to.be.rejectedWith(TypeError)
  })

  describe('with the default storage', function () {
    let dataDir: string

    beforeEach(function () {
      dataDir = fs.mkdtempSync(join(os.tmpdir(), 'heroku-resolve-stored-auth-'))
      sinon.stub(process, 'platform').value('darwin')
      const env = {...process.env}
      delete env.HEROKU_NETRC_WRITE
      sinon.stub(process, 'env').value(env)
    })

    afterEach(function () {
      fs.rmSync(dataDir, {force: true, recursive: true})
    })

    it('reads the service login state and the native store', async function () {
      await writeLoginState({dataDir, service: DEFAULT_CREDENTIAL_SERVICE}, 'prod@example.com')
      await writeLoginState({dataDir, service: STAGING_SERVICE}, 'staging@example.com')
      const nativeGetAuth = sinon.stub(MacOSHandler.prototype, 'getAuth').returns('staging-token')

      const result = await resolveStoredAuth({dataDir, host: STAGING_HOST})

      expect(nativeGetAuth.calledOnceWithExactly('staging@example.com', STAGING_SERVICE)).to.be.true
      expect(result).to.deep.include({account: 'staging@example.com', found: true, token: 'staging-token'})
    })

    it('skips login state in forced-netrc mode', async function () {
      process.env.HEROKU_NETRC_WRITE = 'true'
      await writeLoginState({dataDir, service: DEFAULT_CREDENTIAL_SERVICE}, 'prod@example.com')
      const netrcGetAuth = sinon.stub(NetrcHandler.prototype, 'getAuth').resolves({login: 'netrc@example.com', password: 'netrc-token'})

      const result = await resolveStoredAuth({dataDir, host: 'api.heroku.com'})

      expect(netrcGetAuth.calledOnceWithExactly('api.heroku.com')).to.be.true
      expect(result).to.deep.equal({
        account: 'netrc@example.com', found: true, loginState: {consulted: false}, token: 'netrc-token',
      })
    })
  })

  it('accepts storage whose getAuth returns optional fields, and a miss has no token', function () {
    const storage: AuthStorage = {
      getAuth: async () => ({}),
      hasNativeStorage: () => false,
      readLoginState: async () => ({account: 'user@example.com'}),
    }
    const miss: StoredAuthResolution = {found: false, loginState: {consulted: false}}
    // @ts-expect-error A miss has no token.
    expect(miss.token).to.be.undefined
    expect(storage.hasNativeStorage()).to.be.false
  })
})
