import {expect, use} from 'chai'
import chaiAsPromised from 'chai-as-promised'
import fs from 'node:fs'
import os from 'node:os'
import {join} from 'node:path'
import sinon from 'sinon'

import type {
  AuthStorage, LoginStateLocation, LoginStateRead, StoredAuthResolution,
} from '../src/lib/types.js'
import type {LoginStorage} from '../src/login/types.js'

import {MacOSHandler} from '../src/credential-handlers/macos-handler.js'
import {NetrcHandler} from '../src/credential-handlers/netrc-handler.js'
import {
  credentialServiceForHost, DEFAULT_CREDENTIAL_SERVICE, resolveStoredAuth, writeLoginState,
} from '../src/index.js'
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

/** The login state read from `/data` for `service`. */
function consulted(account?: string, service = DEFAULT_CREDENTIAL_SERVICE): LoginStateRead {
  return {account, consulted: true, location: {dataDir: '/data', service}}
}

/** Type checks: `found` and `consulted` narrow the result, and the result is readonly. */
function foundToken(result: StoredAuthResolution): string | undefined {
  if (result.found) return result.token
  // @ts-expect-error A miss has no token.
  return result.token
}

function consultedLocation(state: LoginStateRead): LoginStateLocation | undefined {
  if (state.consulted) return state.location
  // @ts-expect-error Unread state has no location.
  return state.location
}

function assignFound(result: StoredAuthResolution) {
  // @ts-expect-error The result is readonly.
  result.found = true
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
      loginState: consulted('state@example.com'),
      token: 'token',
    })
    expect(storage.readLoginState.calledOnceWithExactly({dataDir: '/data', service: DEFAULT_CREDENTIAL_SERVICE})).to.be.true
    expect(storage.getAuth.calledOnceWithExactly('state@example.com', 'api.heroku.com', DEFAULT_CREDENTIAL_SERVICE)).to.be.true
  })

  it('reads only its own service state, and derives the service from the host', async function () {
    const storage = fakeStorage()

    const result = await resolveStoredAuth({dataDir: '/data', host: STAGING_HOST, storage})

    expect(storage.readLoginState.calledOnceWithExactly({dataDir: '/data', service: STAGING_SERVICE})).to.be.true
    expect(storage.getAuth.calledOnceWithExactly('state@example.com', STAGING_HOST, STAGING_SERVICE)).to.be.true
    expect(result.loginState).to.deep.equal(consulted('state@example.com', STAGING_SERVICE))
  })

  it('lowercases the host before deriving the service, as Login does', async function () {
    const storage = fakeStorage()

    await resolveStoredAuth({dataDir: '/data', host: 'API.Staging.HerokuDev.com', storage})

    expect(storage.readLoginState.calledOnceWithExactly({dataDir: '/data', service: STAGING_SERVICE})).to.be.true
    expect(storage.getAuth.calledOnceWithExactly('state@example.com', STAGING_HOST, STAGING_SERVICE)).to.be.true
  })

  it('defaults the host to the one Login derives from the environment', async function () {
    for (const [values, host] of [
      [{}, 'api.heroku.com'],
      [{HEROKU_HOST: 'staging.herokudev.com'}, STAGING_HOST],
      [{HEROKU_HOST: 'https://api.staging.herokudev.com:8443'}, 'api.staging.herokudev.com:8443'],
      [{HEROKU_API_URL: 'https://api.staging.herokudev.com'}, STAGING_HOST],
    ] as const) {
      sinon.stub(process, 'env').value(values)
      const storage = fakeStorage()
      // eslint-disable-next-line no-await-in-loop
      await resolveStoredAuth({dataDir: '/data', storage})
      const service = credentialServiceForHost(host)
      expect(storage.getAuth.calledOnceWithExactly('state@example.com', host, service), host).to.be.true
      sinon.restore()
    }
  })

  it('rejects an invalid host, or an invalid environment host, before any I/O', async function () {
    for (const host of ['https://api.heroku.com', 'api.heroku.com/path', '', 'api heroku.com']) {
      const storage = fakeStorage()
      // eslint-disable-next-line no-await-in-loop
      await expect(resolveStoredAuth({dataDir: '/data', host, storage}), host).to.be.rejectedWith('host must be')
      expect(storage.readLoginState.notCalled && storage.getAuth.notCalled, host).to.be.true
    }

    sinon.stub(process, 'env').value({HEROKU_HOST: 'attacker.test'})
    const storage = fakeStorage()
    await expect(resolveStoredAuth({dataDir: '/data', storage})).to.be.rejectedWith('HEROKU_HOST')
    expect(storage.readLoginState.notCalled && storage.getAuth.notCalled).to.be.true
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
    expect(storage.getAuth.calledOnceWithExactly(undefined, 'api.heroku.com', DEFAULT_CREDENTIAL_SERVICE)).to.be.true
    expect(result.loginState).to.deep.equal({consulted: false})
  })

  it('trims the accounts, and treats a blank or non-string state account as none', async function () {
    const padded = fakeStorage()
    padded.getAuth.resolves({account: ' state@example.com ', token: 'token'})
    padded.readLoginState.resolves({account: ' state@example.com '})
    expect(await resolveStoredAuth({dataDir: '/data', host: 'api.heroku.com', storage: padded})).to.deep.include({
      account: 'state@example.com',
      loginState: consulted('state@example.com'),
    })
    expect(padded.getAuth.calledOnceWithExactly('state@example.com', 'api.heroku.com', DEFAULT_CREDENTIAL_SERVICE)).to.be.true

    for (const account of ['  ', 123]) {
      const invalid = fakeStorage()
      invalid.readLoginState.resolves({account} as {account: string})
      // eslint-disable-next-line no-await-in-loop
      const result = await resolveStoredAuth({dataDir: '/data', host: 'api.heroku.com', storage: invalid})
      expect(invalid.getAuth.calledOnceWithExactly(undefined, 'api.heroku.com', DEFAULT_CREDENTIAL_SERVICE), String(account)).to.be.true
      expect(result.loginState, String(account)).to.deep.equal(consulted())
    }
  })

  it('reports consulted state with no account when the state is missing', async function () {
    const storage = fakeStorage()
    storage.readLoginState.resolves()

    const result = await resolveStoredAuth({dataDir: '/data', host: 'api.heroku.com', storage})

    expect(result.loginState).to.deep.equal(consulted())
  })

  it('resolves not found for a missing credential', async function () {
    for (const error of [new MissingCredentialError('No auth found'), new NativeCredentialNotFoundError('heroku-cli')]) {
      const storage = fakeStorage()
      storage.getAuth.rejects(error)
      // eslint-disable-next-line no-await-in-loop
      expect(await resolveStoredAuth({dataDir: '/data', host: 'api.heroku.com', storage})).to.deep.equal({
        found: false,
        loginState: consulted('state@example.com'),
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

  it('rejects an invalid service before any I/O, with or without native storage', async function () {
    for (const native of [true, false]) {
      const storage = fakeStorage()
      storage.hasNativeStorage.returns(native)
      // eslint-disable-next-line no-await-in-loop
      await expect(resolveStoredAuth({
        dataDir: '/data', host: 'api.heroku.com', service: 'a\0b', storage,
      }), String(native)).to.be.rejectedWith(TypeError)
      expect(storage.readLoginState.notCalled && storage.getAuth.notCalled, String(native)).to.be.true
    }

    await expect(resolveStoredAuth({host: 'api.heroku.com', service: ''})).to.be.rejectedWith(TypeError)
  })

  describe('with the default storage', function () {
    let dataDir: string

    beforeEach(function () {
      dataDir = fs.mkdtempSync(join(os.tmpdir(), 'heroku-resolve-stored-auth-'))
      const env = {...process.env}
      delete env.HEROKU_NETRC_WRITE
      sinon.stub(process, 'env').value(env)
    })

    afterEach(function () {
      fs.rmSync(dataDir, {force: true, recursive: true})
    })

    /**
     * Writes login state on the real platform, then selects the macOS store. Writing first keeps writeLoginState on
     * the file-system path for the platform it runs on, which matters on Windows.
     */
    async function onMacOSWithState(states: Array<[service: string, account: string]>) {
      for (const [service, account] of states) {
        // eslint-disable-next-line no-await-in-loop
        await writeLoginState({dataDir, service}, account)
      }

      sinon.stub(process, 'platform').value('darwin')
    }

    const stagingState = (): LoginStateRead => ({
      account: 'staging@example.com', consulted: true, location: {dataDir, service: STAGING_SERVICE},
    })

    it('reads the service login state and the native store', async function () {
      await onMacOSWithState([[DEFAULT_CREDENTIAL_SERVICE, 'prod@example.com'], [STAGING_SERVICE, 'staging@example.com']])
      const nativeGetAuth = sinon.stub(MacOSHandler.prototype, 'getAuth').returns('staging-token')

      const result = await resolveStoredAuth({dataDir, host: STAGING_HOST})

      expect(nativeGetAuth.calledOnceWithExactly('staging@example.com', STAGING_SERVICE)).to.be.true
      expect(result).to.deep.equal({
        account: 'staging@example.com', found: true, loginState: stagingState(), token: 'staging-token',
      })
    })

    it('falls back to a netrc entry for the same account when the native store misses', async function () {
      await onMacOSWithState([[STAGING_SERVICE, 'staging@example.com']])
      sinon.stub(MacOSHandler.prototype, 'getAuth').throws(new NativeCredentialNotFoundError('not found'))
      const netrcGetAuth = sinon.stub(NetrcHandler.prototype, 'getAuth').resolves({login: 'staging@example.com', password: 'netrc-token'})

      const result = await resolveStoredAuth({dataDir, host: STAGING_HOST})

      expect(netrcGetAuth.calledOnceWithExactly(STAGING_HOST)).to.be.true
      expect(result).to.deep.equal({
        account: 'staging@example.com', found: true, loginState: stagingState(), token: 'netrc-token',
      })
    })

    it('resolves not found, keeping the state account, when the netrc entry is for another account', async function () {
      await onMacOSWithState([[STAGING_SERVICE, 'staging@example.com']])
      sinon.stub(MacOSHandler.prototype, 'getAuth').throws(new NativeCredentialNotFoundError('not found'))
      sinon.stub(NetrcHandler.prototype, 'getAuth').resolves({login: 'other@example.com', password: 'other-token'})

      expect(await resolveStoredAuth({dataDir, host: STAGING_HOST})).to.deep.equal({found: false, loginState: stagingState()})
    })

    it('resolves not found, keeping the state account, for an empty native token', async function () {
      await onMacOSWithState([[STAGING_SERVICE, 'staging@example.com']])
      sinon.stub(MacOSHandler.prototype, 'getAuth').returns('')

      expect(await resolveStoredAuth({dataDir, host: STAGING_HOST})).to.deep.equal({found: false, loginState: stagingState()})
    })

    it('skips login state in forced-netrc mode', async function () {
      await onMacOSWithState([[DEFAULT_CREDENTIAL_SERVICE, 'prod@example.com']])
      process.env.HEROKU_NETRC_WRITE = 'true'
      const netrcGetAuth = sinon.stub(NetrcHandler.prototype, 'getAuth').resolves({login: 'netrc@example.com', password: 'netrc-token'})

      const result = await resolveStoredAuth({dataDir, host: 'api.heroku.com'})

      expect(netrcGetAuth.calledOnceWithExactly('api.heroku.com')).to.be.true
      expect(result).to.deep.equal({
        account: 'netrc@example.com', found: true, loginState: {consulted: false}, token: 'netrc-token',
      })
    })
  })

  it('types: a LoginStorage is an AuthStorage, and found and consulted narrow the result', function () {
    const loginStorage = {} as LoginStorage
    const authStorage: AuthStorage = loginStorage
    const optionalFields: AuthStorage = {
      getAuth: async () => ({}),
      hasNativeStorage: () => false,
      readLoginState: async () => ({account: 'user@example.com'}),
    }

    expect(foundToken({
      account: 'a', found: true, loginState: {consulted: false}, token: 't',
    })).to.equal('t')
    expect(consultedLocation({account: undefined, consulted: true, location: {dataDir: '/data', service: 's'}})).to.deep.equal({dataDir: '/data', service: 's'})
    expect([authStorage, optionalFields, assignFound]).to.have.lengthOf(3)
  })
})
