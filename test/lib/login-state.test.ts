import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as os from 'node:os'
import {basename, join} from 'node:path'
import sinon from 'sinon'
import {
  afterEach, beforeEach, describe, expect, it,
} from 'vitest'

import {DEFAULT_CREDENTIAL_SERVICE} from '../../src/lib/credential-service.js'
import {
  deleteLoginState, loginStatePath, readLoginState, writeLoginState,
} from '../../src/lib/login-state.js'

/** The login-state location for the default `heroku-cli` service. */
function defaultAt(dataDir: string) {
  return {dataDir, service: DEFAULT_CREDENTIAL_SERVICE}
}

describe('login-state', function () {
  let tmpDir: string
  const at = (name: string) => ({dataDir: tmpDir, service: name})
  const stateFile = (name: string) => join(tmpDir, 'login-state', name)

  beforeEach(function () {
    tmpDir = fs.mkdtempSync(join(os.tmpdir(), 'heroku-login-state-'))
  })

  afterEach(function () {
    fs.rmSync(tmpDir, {force: true, recursive: true})
    sinon.restore()
  })

  describe('readLoginState', function () {
    it('returns undefined when file does not exist', async function () {
      expect(await readLoginState(defaultAt(tmpDir))).toBeUndefined()
    })

    it('reads a valid login state file', async function () {
      fs.writeFileSync(join(tmpDir, 'login.json'), JSON.stringify({account: 'user@example.com'}))
      const result = await readLoginState(defaultAt(tmpDir))
      expect(result).to.deep.equal({account: 'user@example.com'})
    })

    it('returns undefined for malformed JSON', async function () {
      fs.writeFileSync(join(tmpDir, 'login.json'), 'not json')
      expect(await readLoginState(defaultAt(tmpDir))).toBeUndefined()
    })

    it('returns undefined when account field is missing', async function () {
      fs.writeFileSync(join(tmpDir, 'login.json'), JSON.stringify({other: 'field'}))
      expect(await readLoginState(defaultAt(tmpDir))).toBeUndefined()
    })

    it('returns undefined when account is empty string', async function () {
      fs.writeFileSync(join(tmpDir, 'login.json'), JSON.stringify({account: ''}))
      expect(await readLoginState(defaultAt(tmpDir))).toBeUndefined()
    })

    it('returns undefined when account is not a string', async function () {
      fs.writeFileSync(join(tmpDir, 'login.json'), JSON.stringify({account: 123}))
      expect(await readLoginState(defaultAt(tmpDir))).toBeUndefined()
    })

    it('trims the account, and returns undefined for a blank one', async function () {
      fs.writeFileSync(join(tmpDir, 'login.json'), JSON.stringify({account: ' user@example.com\n'}))
      expect(await readLoginState(defaultAt(tmpDir))).to.deep.equal({account: 'user@example.com'})

      fs.writeFileSync(join(tmpDir, 'login.json'), JSON.stringify({account: ' \t '}))
      expect(await readLoginState(defaultAt(tmpDir))).toBeUndefined()
    })
  })

  describe('writeLoginState', function () {
    it('creates the file with the account', async function () {
      await writeLoginState(defaultAt(tmpDir), 'user@example.com')
      const content = JSON.parse(fs.readFileSync(join(tmpDir, 'login.json'), 'utf8'))
      expect(content).to.deep.equal({account: 'user@example.com'})
    })

    it('creates the directory if it does not exist', async function () {
      const nestedDir = join(tmpDir, 'nested', 'dir')
      await writeLoginState(defaultAt(nestedDir), 'user@example.com')
      const content = JSON.parse(fs.readFileSync(join(nestedDir, 'login.json'), 'utf8'))
      expect(content).to.deep.equal({account: 'user@example.com'})
    })

    it('creates the directory with 0o700 permissions on non-Windows', async function ({skip}) {
      if (process.platform === 'win32') skip()
      const nestedDir = join(tmpDir, 'private')
      await writeLoginState(defaultAt(nestedDir), 'user@example.com')
      const stats = fs.statSync(nestedDir)
      // eslint-disable-next-line no-bitwise
      expect(stats.mode & 0o777).to.equal(0o700)
    })

    it('serializes only the account and never a token or password', async function () {
      const account = 'user@example.com'
      await writeLoginState(defaultAt(tmpDir), account)
      const raw = fs.readFileSync(join(tmpDir, 'login.json'), 'utf8')
      expect(raw).to.equal(JSON.stringify({account}) + '\n')
      expect(raw).to.not.contain('token')
      expect(raw).to.not.contain('password')
    })

    it('overwrites an existing file', async function () {
      await writeLoginState(defaultAt(tmpDir), 'old@example.com')
      await writeLoginState(defaultAt(tmpDir), 'new@example.com')
      const content = JSON.parse(fs.readFileSync(join(tmpDir, 'login.json'), 'utf8'))
      expect(content).to.deep.equal({account: 'new@example.com'})
    })

    it('sets file permissions to 0o600 on non-Windows', async function ({skip}) {
      if (process.platform === 'win32') skip()
      await writeLoginState(defaultAt(tmpDir), 'user@example.com')
      const stats = fs.statSync(join(tmpDir, 'login.json'))
      // eslint-disable-next-line no-bitwise
      expect(stats.mode & 0o777).to.equal(0o600)
    })

    it('tightens permissions on an existing directory and file on non-Windows', async function ({skip}) {
      if (process.platform === 'win32') skip()
      const dataDir = join(tmpDir, 'permissive')
      const filePath = join(dataDir, 'login.json')
      fs.mkdirSync(dataDir, {mode: 0o755})
      fs.writeFileSync(filePath, JSON.stringify({account: 'old@example.com', password: 'secret', token: 'secret'}), {
        mode: 0o644,
      })
      fs.chmodSync(dataDir, 0o755)
      fs.chmodSync(filePath, 0o644)

      await writeLoginState(defaultAt(dataDir), 'user@example.com')

      // eslint-disable-next-line no-bitwise
      expect(fs.statSync(dataDir).mode & 0o777).to.equal(0o700)
      // eslint-disable-next-line no-bitwise
      expect(fs.statSync(filePath).mode & 0o777).to.equal(0o600)
      const raw = fs.readFileSync(filePath, 'utf8')
      expect(raw).to.equal(JSON.stringify({account: 'user@example.com'}) + '\n')
      expect(raw).to.not.contain('token')
      expect(raw).to.not.contain('password')
    })

    it('refuses a symlinked login state file without changing its destination on non-Windows', async function ({skip}) {
      if (process.platform === 'win32') skip()
      const destination = join(tmpDir, 'destination.json')
      const original = JSON.stringify({account: 'original@example.com'})
      fs.writeFileSync(destination, original)
      fs.symlinkSync('destination.json', join(tmpDir, 'login.json'))

      await assert.rejects(writeLoginState(defaultAt(tmpDir), 'replacement@example.com'))

      expect(fs.readFileSync(destination, 'utf8')).to.equal(original)
      expect(fs.lstatSync(join(tmpDir, 'login.json')).isSymbolicLink()).toBe(true)
    })

    it('refuses a symlinked data directory without changing its destination on non-Windows', async function ({skip}) {
      if (process.platform === 'win32') skip()
      const destination = join(tmpDir, 'destination')
      const dataDir = join(tmpDir, 'linked-data')
      const original = JSON.stringify({account: 'original@example.com'})
      fs.mkdirSync(destination)
      fs.writeFileSync(join(destination, 'login.json'), original)
      fs.symlinkSync('destination', dataDir)

      await assert.rejects(writeLoginState(defaultAt(dataDir), 'replacement@example.com'))

      expect(fs.readFileSync(join(destination, 'login.json'), 'utf8')).to.equal(original)
      expect(fs.lstatSync(dataDir).isSymbolicLink()).toBe(true)
    })
  })

  describe('deleteLoginState', function () {
    it('deletes the login state file', async function () {
      fs.writeFileSync(join(tmpDir, 'login.json'), JSON.stringify({account: 'user@example.com'}))
      await deleteLoginState(defaultAt(tmpDir))
      expect(fs.existsSync(join(tmpDir, 'login.json'))).toBe(false)
    })

    it('does not throw when file does not exist', async function () {
      await deleteLoginState(defaultAt(tmpDir))
    })

    it('does not delete other files in the directory', async function () {
      fs.writeFileSync(join(tmpDir, 'other.json'), 'keep')
      fs.writeFileSync(join(tmpDir, 'login.json'), JSON.stringify({account: 'user@example.com'}))
      await deleteLoginState(defaultAt(tmpDir))
      expect(fs.existsSync(join(tmpDir, 'other.json'))).toBe(true)
    })
  })

  describe('per-service state', function () {
    const service = 'heroku-cli@staging.herokudev.com'

    it('keeps login.json for the default service', function () {
      expect(loginStatePath(defaultAt(tmpDir))).to.equal(join(tmpDir, 'login.json'))
    })

    it('stores other services in their own file under login-state', function () {
      expect(loginStatePath(at(service))).to.equal(stateFile('heroku-cli%40staging.herokudev.com.json'))
    })

    it('pins the persisted file names, which every package version must agree on', function () {
      // Changing any of these orphans state written by other package versions; see serviceFileStem.
      const pinned: Array<[string, string]> = [
        ['heroku-cli@api.staging.herokudev.com', 'heroku-cli%40api.staging.herokudev.com.json'],
        ['heroku-cli@api.example.test:8443', 'heroku-cli%40api.example.test%3A8443.json'],
        ['Heroku_CLI~é', '%48eroku%5F%43%4C%49%7E%C3%A9.json'],
        ['con.example', '%63on.example.json'],
        [
          'heroku-cli@' + 'x'.repeat(250),
          'heroku-cli%40' + 'x'.repeat(122) + '~aa252415e05f87294bd64e194b2efcc3b9e6e39be7bdde7e6035a0fa048245f4.json',
        ],
      ]
      for (const [name, fileName] of pinned) {
        expect(loginStatePath(at(name)), name).to.equal(stateFile(fileName))
      }
    })

    it('escapes a port, uppercase, path separators, control characters, and non-ASCII bytes', function () {
      expect(loginStatePath(at('heroku-cli@api.Example.test:8443'))).to.equal(stateFile('heroku-cli%40api.%45xample.test%3A8443.json'))
      expect(loginStatePath(at(String.raw`../a/b\c`))).to.equal(stateFile('..%2Fa%2Fb%5Cc.json'))
      expect(loginStatePath(at('é*~'))).to.equal(stateFile('%C3%A9%2A%7E.json'))
      expect(loginStatePath(at('a\tb\n'))).to.equal(stateFile('a%09b%0A.json'))
    })

    it('gives services that differ only in case or escaping different files', function () {
      const paths = ['Svc', 'svc', '%53vc', 'svc%'].map(name => loginStatePath(at(name)))
      expect(new Set(paths).size).to.equal(paths.length)
    })

    it('escapes every name that Windows reserves for devices', function () {
      const reserved: Array<[string, string]> = [
        ['aux', '%61ux'],
        ['con', '%63on'],
        ['nul', '%6Eul'],
        ['prn', '%70rn'],
        ['com1', '%63om1'],
        ['com9', '%63om9'],
        ['lpt1', '%6Cpt1'],
        ['lpt9', '%6Cpt9'],
        ['nul.foo', '%6Eul.foo'],
        ['com1.example', '%63om1.example'],
      ]
      for (const [name, stem] of reserved) {
        expect(loginStatePath(at(name)), name).to.equal(stateFile(`${stem}.json`))
      }
    })

    it('leaves names that only start like a Windows device name alone', function () {
      for (const name of ['console', 'aux1', 'com10', 'lpt', 'nulx']) {
        expect(loginStatePath(at(name)), name).to.equal(stateFile(`${name}.json`))
      }
    })

    it('hashes a long service into a bounded, distinct file name', function () {
      const long = 'heroku-cli@' + 'A'.repeat(100)
      const fileName = basename(loginStatePath(at(long)))

      expect(fileName).to.match(/^heroku-cli%40(?:%41)+~[\da-f]{64}\.json$/)
      expect(Buffer.byteLength(fileName)).to.be.at.most(205)
      expect(loginStatePath(at(long + 'A'))).to.not.equal(loginStatePath(at(long)))
    })

    it('never ends a hashed prefix in the middle of an escape', function () {
      for (let padding = 0; padding < 3; padding++) {
        const fileName = basename(loginStatePath(at('x'.repeat(padding) + '@'.repeat(100))))
        expect(fileName, String(padding)).to.match(/^x*(?:%40)*~[\da-f]{64}\.json$/)
      }
    })

    it('keeps a stem at the length limit as-is', function () {
      const name = 'x'.repeat(200)
      expect(loginStatePath(at(name))).to.equal(stateFile(`${name}.json`))
      expect(loginStatePath(at(name + 'x'))).to.match(/~[\da-f]{64}\.json$/)
    })

    it('writes and reads state for a long service', async function () {
      const long = 'heroku-cli@' + 'é'.repeat(90)
      await writeLoginState(at(long), 'long@example.com')
      expect(await readLoginState(at(long))).to.deep.equal({account: 'long@example.com'})
    })

    it('rejects an empty service, NUL, a lone surrogate, or a missing location', async function () {
      for (const name of ['', 'a\0b', 'a\uD800', 'a\uDC00']) {
        expect(() => loginStatePath(at(name)), JSON.stringify(name)).to.throw(TypeError)
      }

      expect(loginStatePath(at('a😀'))).to.equal(stateFile('a%F0%9F%98%80.json'))
      // A caller still using the old positional form, `readLoginState(dataDir)`, gets an error, not login.json.
      await assert.rejects(readLoginState(tmpDir as never), TypeError)
      await assert.rejects(writeLoginState(tmpDir as never, 'user@example.com'), TypeError)
      await assert.rejects(deleteLoginState(tmpDir as never), TypeError)
    })

    it('round-trips a service state without touching login.json', async function () {
      await writeLoginState(defaultAt(tmpDir), 'default@example.com')
      await writeLoginState(at(service), 'staging@example.com')

      expect(await readLoginState(at(service))).to.deep.equal({account: 'staging@example.com'})
      expect(await readLoginState(defaultAt(tmpDir))).to.deep.equal({account: 'default@example.com'})
    })

    it('reads undefined for a service that has no state while the default has some', async function () {
      await writeLoginState(defaultAt(tmpDir), 'default@example.com')
      expect(await readLoginState(at(service))).toBeUndefined()
    })

    it('deletes only the requested service state', async function () {
      const other = 'private-heroku-cli'
      await writeLoginState(defaultAt(tmpDir), 'default@example.com')
      await writeLoginState(at(service), 'staging@example.com')
      await writeLoginState(at(other), 'private@example.com')

      await deleteLoginState(at(service))

      expect(await readLoginState(at(service))).toBeUndefined()
      expect(await readLoginState(at(other))).to.deep.equal({account: 'private@example.com'})
      expect(await readLoginState(defaultAt(tmpDir))).to.deep.equal({account: 'default@example.com'})
    })

    it('does not throw when deleting a service state before login-state exists', async function () {
      await deleteLoginState(at(service))
      expect(fs.existsSync(join(tmpDir, 'login-state'))).toBe(false)
    })

    it('restricts the data directory, the login-state directory, and the file on non-Windows', async function ({skip}) {
      if (process.platform === 'win32') skip()
      const stateDir = join(tmpDir, 'login-state')
      fs.chmodSync(tmpDir, 0o755)
      fs.mkdirSync(stateDir, {mode: 0o755})
      fs.chmodSync(stateDir, 0o755)

      await writeLoginState(at(service), 'staging@example.com')

      // eslint-disable-next-line no-bitwise
      expect(fs.statSync(tmpDir).mode & 0o777).to.equal(0o700)
      // eslint-disable-next-line no-bitwise
      expect(fs.statSync(stateDir).mode & 0o777).to.equal(0o700)
      // eslint-disable-next-line no-bitwise
      expect(fs.statSync(loginStatePath(at(service))).mode & 0o777).to.equal(0o600)
    })

    it('creates a missing data directory and login-state directory as 0700 on non-Windows', async function ({skip}) {
      if (process.platform === 'win32') skip()
      const dataDir = join(tmpDir, 'fresh')

      await writeLoginState({dataDir, service}, 'staging@example.com')

      // eslint-disable-next-line no-bitwise
      expect(fs.statSync(dataDir).mode & 0o777).to.equal(0o700)
      // eslint-disable-next-line no-bitwise
      expect(fs.statSync(join(dataDir, 'login-state')).mode & 0o777).to.equal(0o700)
    })

    it('refuses a symlinked login-state directory without changing its destination on non-Windows', async function ({skip}) {
      if (process.platform === 'win32') skip()
      const destination = join(tmpDir, 'destination')
      fs.mkdirSync(destination)
      fs.symlinkSync('destination', join(tmpDir, 'login-state'))

      const error = await writeLoginState(at(service), 'staging@example.com').catch((error: unknown) => error)

      expect((error as NodeJS.ErrnoException).code).to.be.oneOf(['ELOOP', 'ENOTDIR'])
      expect(fs.readdirSync(destination)).to.deep.equal([])
    })

    it('refuses a symlinked service state file without changing its destination on non-Windows', async function ({skip}) {
      if (process.platform === 'win32') skip()
      const destination = join(tmpDir, 'destination.json')
      const original = JSON.stringify({account: 'original@example.com'})
      fs.writeFileSync(destination, original)
      fs.mkdirSync(join(tmpDir, 'login-state'))
      fs.symlinkSync('../destination.json', loginStatePath(at(service)))

      const error = await writeLoginState(at(service), 'replacement@example.com').catch((error: unknown) => error)

      expect((error as NodeJS.ErrnoException).code).to.be.oneOf(['ELOOP', 'ENOTDIR'])
      expect(fs.readFileSync(destination, 'utf8')).to.equal(original)
      expect(fs.lstatSync(loginStatePath(at(service))).isSymbolicLink()).toBe(true)
    })
  })
})
