
import {
  describe, expect, it,
} from 'vitest'

import {resolveApiEndpoint, safeHost} from '../../src/lib/api-host.js'

describe('api-host', function () {
  describe('resolveApiEndpoint', function () {
    it('derives the API host from the API URL, lowercased and without a :443 port', function () {
      const cases: Array<[string, string, string]> = [
        ['https://api.heroku.com', 'api.heroku.com', 'https://api.heroku.com'],
        ['https://API.Staging.HerokuDev.com/', 'api.staging.herokudev.com', 'https://api.staging.herokudev.com'],
        ['https://api.staging.herokudev.com:8443', 'api.staging.herokudev.com:8443', 'https://api.staging.herokudev.com:8443'],
        ['https://api.heroku.com:443', 'api.heroku.com', 'https://api.heroku.com'],
        ['https://[::1]:443', '[::1]', 'https://[::1]'],
        ['http://localhost:5000', 'localhost:5000', 'http://localhost:5000'],
        ['http://localhost:443', 'localhost', 'http://localhost:443'],
        ['https://api.heroku.com/prefix', 'api.heroku.com', 'https://api.heroku.com/prefix'],
      ]
      for (const [apiUrl, apiHost, normalizedUrl] of cases) {
        expect(resolveApiEndpoint(apiUrl), apiUrl).to.deep.equal({apiHost, apiUrl: normalizedUrl})
      }
    })

    it('derives the same host safeHost gives for the written host', function () {
      expect(resolveApiEndpoint('http://localhost:443').apiHost).to.equal(safeHost('localhost:443', 'host'))
      expect(resolveApiEndpoint('https://API.Heroku.com:443').apiHost).to.equal(safeHost('API.Heroku.com:443', 'host'))
    })

    it('rejects a missing or unsafe API URL', function () {
      for (const apiUrl of [undefined as unknown as string, '', 'http://api.heroku.com', 'https://user:pass@api.heroku.com', 'https://api.heroku.com?x']) {
        expect(() => resolveApiEndpoint(apiUrl), String(apiUrl)).to.throw('apiUrl must')
      }
    })
  })

  describe('safeHost', function () {
    it('lowercases the host and drops a :443 port', function () {
      expect(safeHost('API.Example.test:8443', 'host')).to.equal('api.example.test:8443')
      expect(safeHost('API.Heroku.com:443', 'host')).to.equal('api.heroku.com')
      expect(safeHost('[::1]:443', 'host')).to.equal('[::1]')
      expect(safeHost('api.heroku.com:1443', 'host')).to.equal('api.heroku.com:1443')
    })

    it('rejects a value that isn\'t a host with an optional port', function () {
      for (const value of ['', 'https://api.heroku.com', 'api.heroku.com/path', 'user@api.heroku.com', 'api.heroku.com:', 'api.heroku.com:0443']) {
        expect(() => safeHost(value, 'host'), value).to.throw('host must be a non-empty host with an optional port')
      }
    })
  })
})
