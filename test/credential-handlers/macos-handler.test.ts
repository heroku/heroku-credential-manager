import childProcess from 'node:child_process'
import sinon from 'sinon'
import {
  afterEach, beforeEach, describe, expect, it,
} from 'vitest'

import {MacOSHandler} from '../../src/credential-handlers/macos-handler.js'
import {NativeCredentialNotFoundError} from '../../src/native-credential-not-found-error.js'

const hex = (value: string): string => Buffer.from(value, 'utf8').toString('hex')

/** Stubs a save that succeeds, with `printed` as what `find-generic-password -w` prints back. */
function stubSave(stub: sinon.SinonStub, printed: string): void {
  stub.callsFake((_command: string, argv: string[]) => (argv[0] === '-i'
    ? {
      error: undefined, status: 0, stderr: '', stdout: '',
    }
    : {
      error: undefined, status: 0, stderr: '', stdout: `${printed}\n`,
    }))
}

/** One generic password entry of `security dump-keychain` output, with the given attribute lines. */
function entry(lines: string): string {
  return `keychain: "/Users/test/Library/Keychains/login.keychain-db"
version: 512
class: "genp"
attributes:
${lines}
`
}

describe('MacOSHandler', function () {
  let execSyncStub: sinon.SinonStub
  let spawnSyncStub: sinon.SinonStub
  let handler: MacOSHandler

  beforeEach(function () {
    execSyncStub = sinon.stub(childProcess, 'execSync')
    spawnSyncStub = sinon.stub(childProcess, 'spawnSync')
    handler = new MacOSHandler()
  })

  afterEach(function () {
    execSyncStub.restore()
    spawnSyncStub.restore()
  })

  describe('getAuth', function () {
    it('should pass adversarial account and service values as exact arguments without a shell', function () {
      const account = 'user"; $(touch /tmp/pwned); `id`; $env:Path'
      const service = 'service\'; rm -rf /; $(whoami); Write-Host "owned"'
      spawnSyncStub.returns({
        error: undefined, status: 0, stderr: '', stdout: 'my-secret-token',
      })

      expect(handler.getAuth(account, service)).to.equal('my-secret-token')
      expect(execSyncStub.called).toBe(false)
      expect(spawnSyncStub.calledOnceWithExactly(
        'security',
        ['find-generic-password', '-a', account, '-s', service, '-w'],
        {encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe']},
      )).toBe(true)
    })

    it('should call spawnSync with the correct arguments to retrieve the token', function () {
      spawnSyncStub.returns({
        error: undefined, status: 0, stderr: '', stdout: 'my-secret-token',
      })
      const token = handler.getAuth('test@example.com', 'heroku-cli')
      expect(spawnSyncStub.calledOnceWithExactly(
        'security',
        ['find-generic-password', '-a', 'test@example.com', '-s', 'heroku-cli', '-w'],
        {encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe']},
      )).toBe(true)
      expect(token).to.equal('my-secret-token')
    })

    it('should throw a typed missing-credential error when token is empty', function () {
      spawnSyncStub.returns({
        error: undefined, status: 0, stderr: '', stdout: '',
      })
      expect(() => handler.getAuth('test@example.com', 'heroku-cli'))
        .to.throw(NativeCredentialNotFoundError, 'Failed to retrieve token from macOS Keychain: Token not found')
    })

    it('should throw a typed missing-credential error for clean exit 44', function () {
      spawnSyncStub.returns({
        error: undefined, status: 44, stderr: 'The specified item could not be found.', stdout: '',
      })
      expect(() => handler.getAuth('test@example.com', 'heroku-cli'))
        .to.throw(NativeCredentialNotFoundError, 'Failed to retrieve token from macOS Keychain: The specified item could not be found.')
    })

    it('should throw an error when retrieval fails', function () {
      spawnSyncStub.returns({
        error: undefined, status: 1, stderr: 'Permission denied', stdout: '',
      })
      expect(() => handler.getAuth('test@example.com', 'heroku-cli')).to.throw('Failed to retrieve token from macOS Keychain: Permission denied')
    })

    it('should throw an error when spawnSync encounters a system error', function () {
      spawnSyncStub.returns({
        error: new Error('ENOENT: security command not found'), status: null, stderr: '', stdout: '',
      })
      expect(() => handler.getAuth('test@example.com', 'heroku-cli')).to.throw('Failed to retrieve token from macOS Keychain: ENOENT: security command not found')
    })

    it('should keep a process error ordinary when status is also 44', function () {
      spawnSyncStub.returns({
        error: new Error('spawn security EACCES'), status: 44, stderr: 'The specified item could not be found.', stdout: '',
      })

      expect(() => handler.getAuth('test@example.com', 'heroku-cli')).to.throw(Error, 'Failed to retrieve token from macOS Keychain: spawn security EACCES').and.not.be.instanceOf(NativeCredentialNotFoundError)
    })

    it('should scrub sensitive data from retrieval diagnostics', function () {
      const account = 'test@example.com'
      const service = 'heroku-cli-secret-service'
      spawnSyncStub.returns({
        error: undefined,
        status: 1,
        stderr: `security: account ${account}; service ${service}`,
        stdout: '',
      })

      try {
        handler.getAuth(account, service)
        expect.fail('Should have thrown an error')
      } catch (error) {
        expect(error).to.be.instanceOf(Error)
        expect((error as Error).message).to.include('Failed to retrieve token from macOS Keychain')
        expect((error as Error).message).to.include('[SCRUBBED]')
        expect((error as Error).message).to.not.include(account)
        expect((error as Error).message).to.not.include(service)
      }
    })
  })

  describe('listAccounts', function () {
    it('should call spawnSync with the correct arguments to list accounts', function () {
      spawnSyncStub.returns({
        error: undefined, status: 0, stderr: '', stdout: '',
      })
      handler.listAccounts('heroku-cli')

      expect(execSyncStub.called).toBe(false)
      expect(spawnSyncStub.calledOnceWithExactly(
        'security',
        ['dump-keychain'],
        {encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe']},
      )).toBe(true)
    })

    it('should return an array of accounts when multiple credentials are found', function () {
      const mockOutput = `
keychain: "/Users/test/Library/Keychains/login.keychain-db"
version: 512
class: "genp"
attributes:
    0x00000007 <blob>="heroku-cli"
    "acct"<blob>="user1@example.com"
    "svce"<blob>="heroku-cli"
keychain: "/Users/test/Library/Keychains/login.keychain-db"
version: 512
class: "genp"
attributes:
    0x00000007 <blob>="heroku-cli"
    "acct"<blob>="user2@example.com"
    "svce"<blob>="heroku-cli"
`
      spawnSyncStub.returns({
        error: undefined, status: 0, stderr: '', stdout: mockOutput,
      })
      const accounts = handler.listAccounts('heroku-cli')

      expect(accounts).to.deep.equal(['user1@example.com', 'user2@example.com'])
    })

    it('should filter by service name when multiple services exist', function () {
      const mockOutput = `
keychain: "/Users/test/Library/Keychains/login.keychain-db"
version: 512
class: "genp"
attributes:
    "acct"<blob>="test@example.com"
    "svce"<blob>="heroku-cli"
keychain: "/Users/test/Library/Keychains/login.keychain-db"
version: 512
class: "genp"
attributes:
    "acct"<blob>="wrong@example.com"
    "svce"<blob>="other-service"
`
      spawnSyncStub.returns({
        error: undefined, status: 0, stderr: '', stdout: mockOutput,
      })
      const accounts = handler.listAccounts('heroku-cli')

      expect(accounts).to.deep.equal(['test@example.com'])
    })

    it('should only process generic password entries', function () {
      const mockOutput = `
keychain: "/Users/test/Library/Keychains/login.keychain-db"
version: 512
class: "cer"
attributes:
    "acct"<blob>="test1@example.com"
    "svce"<blob>=""
keychain: "/Users/test/Library/Keychains/login.keychain-db"
version: 512
class: "genp"
attributes:
    "acct"<blob>="test2@example.com"
    "svce"<blob>="heroku-cli"
`
      spawnSyncStub.returns({
        error: undefined, status: 0, stderr: '', stdout: mockOutput,
      })
      const accounts = handler.listAccounts('heroku-cli')

      expect(accounts).to.deep.equal(['test2@example.com'])
    })

    it('should return a single account when only one credential is found', function () {
      const mockOutput = `
keychain: "/Users/test/Library/Keychains/login.keychain-db"
version: 512
class: "genp"
attributes:
    0x00000007 <blob>="heroku-cli"
    "acct"<blob>="test@example.com"
    "svce"<blob>="heroku-cli"
`
      spawnSyncStub.returns({
        error: undefined, status: 0, stderr: '', stdout: mockOutput,
      })
      const accounts = handler.listAccounts('heroku-cli')

      expect(accounts).to.deep.equal(['test@example.com'])
    })

    it('should decode account and service names that dump-keychain prints as hex', function () {
      // Copied from real dump-keychain output: a backslash or non-ASCII byte switches to hex
      // followed by an escaped string, and a value of only non-ASCII bytes is hex alone.
      const mockOutput = String.raw`
keychain: "/Users/test/Library/Keychains/login.keychain-db"
version: 512
class: "genp"
attributes:
    "acct"<blob>=0x6122625C63406578616D706C652E636F6D  "a"b\c@example.com"
    "svce"<blob>=0x6865726F6B752D636C692DC3BC  "heroku-cli-Ã¼"
    "type"<uint32>=<NULL>
keychain: "/Users/test/Library/Keychains/login.keychain-db"
version: 512
class: "genp"
attributes:
    "acct"<blob>=0xC3A9 
    "svce"<blob>=0x6865726F6B752D636C692DC3BC  "heroku-cli-Ã¼"
    "type"<uint32>=<NULL>
keychain: "/Users/test/Library/Keychains/login.keychain-db"
version: 512
class: "genp"
attributes:
    "acct"<blob>=<NULL>
    "svce"<blob>=0x6865726F6B752D636C692DC3BC  "heroku-cli-Ã¼"
keychain: "/Users/test/Library/Keychains/login.keychain-db"
version: 512
class: "genp"
attributes:
    "acct"<blob>="a"quote@example.com"
    "svce"<blob>="heroku-cli"
keychain: "/Users/test/Library/Keychains/login.keychain-db"
version: 512
class: "genp"
attributes:
    "acct"<blob>="plain@example.com"
    "svce"<blob>=0xC3BC 
    "type"<uint32>=<NULL>
`
      spawnSyncStub.returns({
        error: undefined, status: 0, stderr: '', stdout: mockOutput,
      })

      expect(handler.listAccounts('heroku-cli-ü')).to.deep.equal([String.raw`a"b\c@example.com`, 'é'])
      expect(handler.listAccounts('heroku-cli')).to.deep.equal(['a"quote@example.com'])
      expect(handler.listAccounts('ü')).to.deep.equal(['plain@example.com'])
    })

    it('fails loudly on a dump-keychain entry it cannot read', function () {
      const cases: Array<[string, string]> = [
        ['    "acct"<blob>="a@example.com"', 'a generic password entry has no "svce" attribute'],
        ['    "acct"<blob>="a@example.com"\n    "svce"<blob>=heroku-cli', 'unreadable "svce" attribute'],
        ['    "acct"<blob>=a@example.com\n    "svce"<blob>="heroku-cli"', 'unreadable "acct" attribute'],
      ]
      for (const [lines, problem] of cases) {
        spawnSyncStub.returns({
          error: undefined, status: 0, stderr: '', stdout: entry(lines),
        })
        expect(() => handler.listAccounts('heroku-cli'))
          .to.throw(Error, `Failed to list accounts in macOS Keychain: Unexpected security dump-keychain output: ${problem}`)
      }

      // An unreadable account in another service's entry doesn't stop the listing.
      spawnSyncStub.returns({
        error: undefined,
        status: 0,
        stderr: '',
        stdout: entry('    "acct"<blob>=a@example.com\n    "svce"<blob>="other"') + entry('    "acct"<blob>="b@example.com"\n    "svce"<blob>="heroku-cli"'),
      })
      expect(handler.listAccounts('heroku-cli')).to.deep.equal(['b@example.com'])
    })

    it('should return an empty array when no credentials are found', function () {
      spawnSyncStub.returns({
        error: undefined, status: 0, stderr: '', stdout: '',
      })
      const accounts = handler.listAccounts('heroku-cli')

      expect(accounts).to.deep.equal([])
    })

    it('should throw an error when the search command fails', function () {
      spawnSyncStub.returns({
        error: undefined, status: 1, stderr: 'Permission denied', stdout: '',
      })
      expect(() => handler.listAccounts('heroku-cli')).to.throw('Failed to list accounts in macOS Keychain: Permission denied')
    })
  })

  describe('removeAuth', function () {
    it('should call spawnSync with the correct arguments to remove the token', function () {
      spawnSyncStub.returns({
        error: undefined, status: 0, stderr: '', stdout: '',
      })
      handler.removeAuth('test@example.com', 'heroku-cli')
      expect(spawnSyncStub.calledOnceWithExactly(
        'security',
        ['delete-generic-password', '-a', 'test@example.com', '-s', 'heroku-cli'],
        {encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe']},
      )).toBe(true)
    })

    it('should throw an error when removal fails', function () {
      spawnSyncStub.returns({
        error: undefined, status: 1, stderr: 'Permission denied', stdout: '',
      })
      expect(() => handler.removeAuth('test@example.com', 'heroku-cli')).to.throw('Failed to remove token from macOS Keychain: Permission denied')
    })

    it('should return when the generic password does not exist (exit 44)', function () {
      spawnSyncStub.returns({
        error: undefined, status: 44, stderr: 'The specified item could not be found.', stdout: '',
      })
      expect(() => handler.removeAuth('missing@example.com', 'heroku-cli')).to.not.throw()
    })

    it('should throw an error when spawnSync encounters a system error', function () {
      spawnSyncStub.returns({
        error: new Error('ENOENT: security command not found'), status: null, stderr: '', stdout: '',
      })
      expect(() => handler.removeAuth('test@example.com', 'heroku-cli')).to.throw('Failed to remove token from macOS Keychain: ENOENT: security command not found')
    })

    it('should pass adversarial account and service values as exact arguments without a shell', function () {
      const account = 'user"; $(touch /tmp/pwned); `id`; $env:Path'
      const service = 'service\'; rm -rf /; $(whoami); Write-Host "owned"'
      spawnSyncStub.returns({
        error: undefined, status: 0, stderr: '', stdout: '',
      })

      handler.removeAuth(account, service)
      expect(execSyncStub.called).toBe(false)
      expect(spawnSyncStub.calledOnceWithExactly(
        'security',
        ['delete-generic-password', '-a', account, '-s', service],
        {encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe']},
      )).toBe(true)
    })

    it('should scrub sensitive data from removal diagnostics', function () {
      const account = 'user@example.com'
      const service = 'heroku-cli-secret-service'
      spawnSyncStub.returns({
        error: undefined,
        status: 1,
        stderr: `security: account ${account}; service ${service}`,
        stdout: '',
      })

      try {
        handler.removeAuth(account, service)
        expect.fail('Should have thrown an error')
      } catch (error) {
        expect(error).to.be.instanceOf(Error)
        expect((error as Error).message).to.include('Failed to remove token from macOS Keychain')
        expect((error as Error).message).to.include('[SCRUBBED]')
        expect((error as Error).message).to.not.include(account)
        expect((error as Error).message).to.not.include(service)
      }
    })
  })

  describe('saveAuth', function () {
    it('should pass exact arguments to save/update the token without a shell, then read it back', function () {
      stubSave(spawnSyncStub, 'mytoken')
      const authMock = {
        account: 'test@example.com',
        service: 'heroku-cli',
        token: 'mytoken',
      }
      handler.saveAuth(authMock)
      expect(spawnSyncStub.callCount).toBe(2)
      expect(spawnSyncStub.firstCall.calledWithExactly(
        'security',
        ['-i'],
        {
          encoding: 'utf8',
          input: `add-generic-password -U -a "test@example.com" -s "heroku-cli" -X ${hex('mytoken')}\n`,
          stdio: ['pipe', 'pipe', 'pipe'],
        },
      )).toBe(true)
      expect(spawnSyncStub.secondCall.calledWithExactly(
        'security',
        ['find-generic-password', '-a', 'test@example.com', '-s', 'heroku-cli', '-w'],
        {encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe']},
      )).toBe(true)
    })

    it('accepts a token that find-generic-password prints back as hex', function () {
      stubSave(spawnSyncStub, hex('line1\nline2'))
      handler.saveAuth({account: 'test@example.com', service: 'heroku-cli', token: 'line1\nline2'})
      expect(spawnSyncStub.callCount).toBe(2)
    })

    for (const [name, readBack] of [
      ['a different token', {
        error: undefined, status: 0, stderr: '', stdout: 'othertoken\n',
      }],
      ['no entry (exit 44)', {
        error: undefined, status: 44, stderr: 'security: SecKeychainSearchCopyNext: The specified item could not be found in the keychain.', stdout: '',
      }],
    ] as const) {
      it(`fails when the read-back after a save finds ${name}`, function () {
        spawnSyncStub.callsFake((_command: string, argv: string[]) => (argv[0] === '-i'
          ? {
            error: undefined, status: 0, stderr: '', stdout: '',
          }
          : readBack))

        expect(() => handler.saveAuth({account: 'test@example.com', service: 'heroku-cli', token: 'mytoken'}))
          .to.throw(Error, /^Failed to store token in macOS Keychain: The saved token could not be read back$/)
      })
    }

    it('scrubs a failed read-back the way it scrubs a failed save', function () {
      const token = 'my-super-secret-token'
      spawnSyncStub.callsFake((_command: string, argv: string[]) => (argv[0] === '-i'
        ? {
          error: undefined, status: 0, stderr: '', stdout: '',
        }
        : {
          error: undefined, status: 1, stderr: `security: test@example.com ${token}`, stdout: '',
        }))

      expect(() => handler.saveAuth({account: 'test@example.com', service: 'heroku-cli', token}))
        .to.throw(Error, /^Failed to store token in macOS Keychain: security: \[SCRUBBED\] \[SCRUBBED\]$/)
    })

    it('should throw an error when add command fails', function () {
      spawnSyncStub.returns({
        error: undefined, status: 1, stderr: 'Permission denied', stdout: '',
      })

      const authMock = {
        account: 'test@example.com',
        service: 'heroku-cli',
        token: 'mytoken',
      }

      expect(() => handler.saveAuth(authMock)).to.throw('Failed to store token in macOS Keychain: Permission denied')
    })

    it('should throw an error when spawnSync encounters a system error', function () {
      spawnSyncStub.returns({
        error: new Error('ENOENT: security command not found'), status: null, stderr: '', stdout: '',
      })
      expect(() => handler.saveAuth({account: 'test@example.com', service: 'heroku-cli', token: 'mytoken'})).to.throw('Failed to store token in macOS Keychain: ENOENT: security command not found')
    })

    it('should pass adversarial values as exact arguments without a shell', function () {
      const account = 'user"; $(touch /tmp/pwned); `id`; $env:Path'
      const service = 'service\'; rm -rf /; $(whoami); Write-Host "owned"'
      const token = 'token"; $(curl attacker); `whoami`; $env:USER'
      stubSave(spawnSyncStub, token)

      handler.saveAuth({account, service, token})
      expect(execSyncStub.called).toBe(false)
      expect(spawnSyncStub.callCount).toBe(2)
      expect(spawnSyncStub.secondCall.args[1]).to.deep.equal(['find-generic-password', '-a', account, '-s', service, '-w'])
      const [command, argv, options] = spawnSyncStub.args[0]
      expect(command).to.equal('security')
      expect(argv).to.deep.equal(['-i'])
      expect(options.shell).to.not.equal(true)
      expect(options.input).to.equal('add-generic-password -U'
        + String.raw` -a "user\"; $(touch /tmp/pwned); ` + '`id`; $env:Path"'
        + String.raw` -s "service'; rm -rf /; $(whoami); Write-Host \"owned\""`
        + ` -X ${hex(token)}\n`)
      expect(options.input).to.not.include(token)
    })

    it('escapes backslashes in account and service', function () {
      stubSave(spawnSyncStub, 'mytoken')

      handler.saveAuth({account: String.raw`a\b@example.com`, service: String.raw`c\"d`, token: 'mytoken'})
      expect(spawnSyncStub.args[0][2].input).to.equal(String.raw`add-generic-password -U -a "a\\b@example.com" -s "c\\\"d" -X ` + `${hex('mytoken')}\n`)
    })

    for (const [name, value] of [['CR', 'a\rb'], ['LF', 'a\nb']]) {
      it(`refuses an account or service containing ${name} before spawning`, function () {
        expect(() => handler.saveAuth({account: value, service: 'heroku-cli', token: 'mytoken'}))
          .to.throw(TypeError, 'Failed to store token in macOS Keychain: Account must not contain line breaks')
        expect(() => handler.saveAuth({account: 'test@example.com', service: value, token: 'mytoken'}))
          .to.throw(TypeError, 'Failed to store token in macOS Keychain: Service must not contain line breaks')
        expect(spawnSyncStub.called).toBe(false)
      })
    }

    it('sends a token containing line breaks as hex', function () {
      stubSave(spawnSyncStub, hex('line1\nline2'))

      handler.saveAuth({account: 'test@example.com', service: 'heroku-cli', token: 'line1\nline2'})
      expect(spawnSyncStub.args[0][2].input).to.equal(`add-generic-password -U -a "test@example.com" -s "heroku-cli" -X ${hex('line1\nline2')}\n`)
    })

    it('refuses an empty token before spawning', function () {
      expect(() => handler.saveAuth({account: 'test@example.com', service: 'heroku-cli', token: ''}))
        .to.throw(TypeError, 'Failed to store token in macOS Keychain: Token must not be empty')
      expect(spawnSyncStub.called).toBe(false)
    })

    it('refuses values too long for one security -i line before spawning', function () {
      expect(() => handler.saveAuth({account: 'test@example.com', service: 'heroku-cli', token: 'x'.repeat(1970)}))
        .to.throw(TypeError, 'Failed to store token in macOS Keychain: Account, service and token are too long to store')
      expect(() => handler.saveAuth({account: 'é'.repeat(2000), service: 'heroku-cli', token: 'mytoken'}))
        .to.throw(TypeError, 'Failed to store token in macOS Keychain: Account, service and token are too long to store')
      expect(spawnSyncStub.called).toBe(false)

      stubSave(spawnSyncStub, 'x'.repeat(1900))
      handler.saveAuth({account: 'test@example.com', service: 'heroku-cli', token: 'x'.repeat(1900)})
      expect(spawnSyncStub.callCount).toBe(2)
    })

    it('should scrub the hex form of the token from save diagnostics', function () {
      const token = 'my-super-secret-token'
      spawnSyncStub.returns({
        error: undefined, status: 1, stderr: `security: failed -X ${hex(token)} ${hex(token).toUpperCase()}`, stdout: '',
      })

      expect(() => handler.saveAuth({account: 'test@example.com', service: 'heroku-cli', token}))
        .to.throw(Error, '[SCRUBBED]')
        .and.satisfy((error: Error) => !error.message.includes(hex(token)) && !error.message.includes(hex(token).toUpperCase()))
    })

    it('should scrub the escaped account and service from save diagnostics', function () {
      const account = String.raw`a\b"c@example.com`
      const service = String.raw`svc\x`
      const escapedAccount = String.raw`a\\b\"c@example.com`
      const escapedService = String.raw`svc\\x`
      spawnSyncStub.returns({
        error: undefined, status: 1, stderr: `security: account ${escapedAccount}, service ${escapedService}`, stdout: '',
      })

      expect(() => handler.saveAuth({account, service, token: 'mytoken'}))
        .to.throw(Error, 'Failed to store token in macOS Keychain: security: account [SCRUBBED], service [SCRUBBED]')
    })

    it('should scrub an echoed -a account that contains an escaped quote', function () {
      spawnSyncStub.returns({
        error: undefined, status: 1, stderr: String.raw`security: bad command: add-generic-password -U -a "x\"y@other.example" -s "s"`, stdout: '',
      })

      expect(() => handler.saveAuth({account: 'x"y@other.example', service: 'heroku-cli', token: 'mytoken'}))
        .to.throw(Error, 'Failed to store token in macOS Keychain: security: bad command: add-generic-password -U -a "[SCRUBBED]" -s "s"')
    })

    it('should scrub an echoed -a value that contains an escaped quote, when it is not the account passed', function () {
      spawnSyncStub.returns({
        error: undefined, status: 1, stderr: String.raw`security: bad command: add-generic-password -U -a "x\"y@other.example" -s "s"`, stdout: '',
      })

      expect(() => handler.saveAuth({account: 'test@example.com', service: 'heroku-cli', token: 'mytoken'}))
        .to.throw(Error, 'Failed to store token in macOS Keychain: security: bad command: add-generic-password -U -a "[SCRUBBED]" -s "s"')
    })

    it('should scrub the token echoed in hex, in either case, and the user name in a keychain path', function () {
      const token = 'my-super-secret-token'
      spawnSyncStub.returns({
        error: undefined,
        status: 1,
        stderr: `security: bad command: add-generic-password -X ${hex(token)} (${hex(token).toUpperCase()}) in /Users/jdoe/Library/Keychains/login.keychain-db`,
        stdout: '',
      })

      expect(() => handler.saveAuth({account: 'test@example.com', service: 'heroku-cli', token}))
        .to.throw(Error, 'Failed to store token in macOS Keychain: security: bad command: add-generic-password -X [SCRUBBED] ([SCRUBBED]) in /Users/[SCRUBBED]/Library/Keychains/login.keychain-db')
    })

    it('should scrub account, service, and token from save diagnostics', function () {
      const authMock = {
        account: 'test@example.com',
        service: 'heroku-cli-secret-service',
        token: 'my-super-secret-token',
      }

      spawnSyncStub.returns({
        error: undefined,
        status: 1,
        stderr: `security: account ${authMock.account}; service ${authMock.service}; password ${authMock.token}`,
        stdout: '',
      })

      try {
        handler.saveAuth(authMock)
        expect.fail('Should have thrown an error')
      } catch (error) {
        expect(error).to.be.instanceOf(Error)
        expect((error as Error).message).to.include('Failed to store token in macOS Keychain')
        expect((error as Error).message).to.include('[SCRUBBED]')
        expect((error as Error).message).to.not.include(authMock.account)
        expect((error as Error).message).to.not.include(authMock.service)
        expect((error as Error).message).to.not.include(authMock.token)
      }
    })
  })

  describe('input validation', function () {
    const cases: Array<{expected: string; invoke: (subject: MacOSHandler) => unknown; name: string}> = [
      {expected: 'Failed to retrieve token from macOS Keychain: Account must not contain NUL characters', invoke: subject => subject.getAuth('bad\0account', 'Account'), name: 'getAuth account'},
      {expected: 'Failed to retrieve token from macOS Keychain: Service must not contain NUL characters', invoke: subject => subject.getAuth('account', 'bad\0service'), name: 'getAuth service'},
      {expected: 'Failed to list accounts in macOS Keychain: Service must not contain NUL characters', invoke: subject => subject.listAccounts('bad\0service'), name: 'listAccounts service'},
      {expected: 'Failed to remove token from macOS Keychain: Account must not contain NUL characters', invoke: subject => subject.removeAuth('bad\0account', 'service'), name: 'removeAuth account'},
      {expected: 'Failed to remove token from macOS Keychain: Service must not contain NUL characters', invoke: subject => subject.removeAuth('account', 'bad\0service'), name: 'removeAuth service'},
      {expected: 'Failed to store token in macOS Keychain: Account must not contain NUL characters', invoke: subject => subject.saveAuth({account: 'bad\0account', service: 'service', token: 'token'}), name: 'saveAuth account'},
      {expected: 'Failed to store token in macOS Keychain: Service must not contain NUL characters', invoke: subject => subject.saveAuth({account: 'account', service: 'bad\0service', token: 'token'}), name: 'saveAuth service'},
      {expected: 'Failed to store token in macOS Keychain: Token must not contain NUL characters', invoke: subject => subject.saveAuth({account: 'account', service: 'service', token: 'bad\0token'}), name: 'saveAuth token'},
    ]

    for (const testCase of cases) {
      it(`should reject NUL in ${testCase.name} before spawning`, function () {
        expect(() => testCase.invoke(handler)).to.throw(testCase.expected)
        expect(spawnSyncStub.called).toBe(false)
      })
    }
  })

  describe('diagnostic scrubbing', function () {
    it('should scrub raw, UTF-8 base64, and normalized get diagnostics', function () {
      const {diagnostic, secret, variants} = diagnosticVariants()
      spawnSyncStub.returns({
        error: undefined, status: 2, stderr: diagnostic, stdout: '',
      })
      expectDiagnosticScrubbed(() => handler.getAuth(secret, 'service'), variants)
    })

    it('should scrub raw, UTF-8 base64, and normalized list diagnostics', function () {
      const {diagnostic, secret, variants} = diagnosticVariants()
      spawnSyncStub.returns({
        error: undefined, status: 2, stderr: diagnostic, stdout: '',
      })
      expectDiagnosticScrubbed(() => handler.listAccounts(secret), variants)
    })

    it('should scrub raw, UTF-8 base64, and normalized remove diagnostics', function () {
      const {diagnostic, secret, variants} = diagnosticVariants()
      spawnSyncStub.returns({
        error: undefined, status: 2, stderr: diagnostic, stdout: '',
      })
      expectDiagnosticScrubbed(() => handler.removeAuth(secret, 'service'), variants)
    })

    it('should scrub raw, UTF-8 base64, and normalized save diagnostics', function () {
      const {diagnostic, secret, variants} = diagnosticVariants()
      spawnSyncStub.returns({
        error: undefined, status: 2, stderr: diagnostic, stdout: '',
      })
      expectDiagnosticScrubbed(() => handler.saveAuth({account: 'account', service: 'service', token: secret}), variants)
    })
    it('should scrub an echoed -a account that was not passed, such as one a search lists', function () {
      spawnSyncStub.returns({
        error: undefined, status: 2, stderr: 'security: SecKeychainSearchCopyNext: -a "plainaccount99" -s "heroku-cli", -a "someone.else@corp.example"', stdout: '',
      })

      expect(() => handler.listAccounts('heroku-cli'))
        .to.throw(Error, 'Failed to list accounts in macOS Keychain: security: SecKeychainSearchCopyNext: -a "[SCRUBBED]" -s "[SCRUBBED]", -a "[SCRUBBED]"')
    })

    it('should scrub an echoed -a account that differs from the one passed', function () {
      spawnSyncStub.returns({
        error: undefined, status: 2, stderr: 'security: find-generic-password -a "other-login" -s "heroku-cli" -w', stdout: '',
      })

      expect(() => handler.getAuth('test@example.com', 'heroku-cli'))
        .to.throw(Error, 'Failed to retrieve token from macOS Keychain: security: find-generic-password -a "[SCRUBBED]" -s "[SCRUBBED]" -w')
    })
  })

  describe('process signals', function () {
    const operations: Array<{invoke: (subject: MacOSHandler) => unknown; name: string; prefix: string}> = [
      {invoke: subject => subject.getAuth('account', 'service'), name: 'getAuth', prefix: 'Failed to retrieve token from macOS Keychain'},
      {invoke: subject => subject.listAccounts('service'), name: 'listAccounts', prefix: 'Failed to list accounts in macOS Keychain'},
      {invoke: subject => subject.removeAuth('account', 'service'), name: 'removeAuth', prefix: 'Failed to remove token from macOS Keychain'},
      {invoke: subject => subject.saveAuth({account: 'account', service: 'service', token: 'token'}), name: 'saveAuth', prefix: 'Failed to store token in macOS Keychain'},
    ]

    for (const operation of operations) {
      it(`prioritizes a process error over a signal for ${operation.name}`, function () {
        spawnSyncStub.returns({
          error: new Error('spawn security EACCES'), signal: 'SIGTERM', status: null, stderr: 'misleading diagnostic', stdout: '',
        })

        expect(() => operation.invoke(handler)).to.throw(`${operation.prefix}: spawn security EACCES`)
      })

      it(`prioritizes a signal over status and stderr for ${operation.name}`, function () {
        spawnSyncStub.returns({
          error: undefined, signal: 'SIGTERM', status: 44, stderr: 'misleading diagnostic', stdout: '',
        })

        expect(() => operation.invoke(handler)).to.throw(`${operation.prefix}: terminated by signal SIGTERM`)
      })
    }
  })
})

function diagnosticVariants(): {diagnostic: string; secret: string; variants: string[]} {
  const secret = 'päss\r\nsecond-line'
  const variants = [
    secret,
    secret.replaceAll('\r\n', '\n'),
    Buffer.from(secret, 'utf8').toString('base64'),
    Buffer.from(secret.replaceAll('\r\n', '\n'), 'utf8').toString('base64'),
  ]
  return {diagnostic: variants.join(' | '), secret, variants}
}

function expectDiagnosticScrubbed(invoke: () => unknown, variants: string[]): void {
  expect(invoke).to.throw()
  try {
    invoke()
  } catch (error) {
    for (const variant of variants) expect((error as Error).message).to.not.include(variant)
  }
}
