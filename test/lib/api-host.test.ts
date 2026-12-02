import {expect} from 'chai'

import {resolveApiEndpoint} from '../../src/lib/api-host.js'

describe('resolveApiEndpoint', function () {
  it('derives the API host from the API URL as URL writes it, without a default port', function () {
    const cases: Array<[string, string, string]> = [
      ['https://api.heroku.com', 'api.heroku.com', 'https://api.heroku.com'],
      ['https://API.Staging.HerokuDev.com/', 'api.staging.herokudev.com', 'https://api.staging.herokudev.com'],
      ['https://api.staging.herokudev.com:8443', 'api.staging.herokudev.com:8443', 'https://api.staging.herokudev.com:8443'],
      ['https://api.heroku.com:443', 'api.heroku.com', 'https://api.heroku.com'],
      ['http://localhost:5000', 'localhost:5000', 'http://localhost:5000'],
      ['https://api.heroku.com/prefix', 'api.heroku.com', 'https://api.heroku.com/prefix'],
    ]
    for (const [apiUrl, apiHost, normalizedUrl] of cases) {
      expect(resolveApiEndpoint({apiUrl}), apiUrl).to.deep.equal({apiHost, apiUrl: normalizedUrl})
    }
  })

  it('prefers an explicit API host, validated and lowercased', function () {
    expect(resolveApiEndpoint({apiHost: 'API.Example.test:8443', apiUrl: 'https://custom.example.test'}).apiHost).to.equal('api.example.test:8443')
    expect(resolveApiEndpoint({apiHost: 'API.Heroku.com:443', apiUrl: 'https://api.heroku.com'}).apiHost).to.equal('api.heroku.com')
    expect(resolveApiEndpoint({apiHost: '[::1]:443', apiUrl: 'https://api.heroku.com'}).apiHost).to.equal('[::1]')
  })

  it('rejects a missing or unsafe API URL or host', function () {
    for (const options of [
      {apiUrl: undefined as unknown as string},
      {apiUrl: ''},
      {apiUrl: 'http://api.heroku.com'},
      {apiUrl: 'https://user:pass@api.heroku.com'},
      {apiUrl: 'https://api.heroku.com?x'},
      {apiHost: 'https://api.heroku.com', apiUrl: 'https://api.heroku.com'},
      {apiHost: 'api.heroku.com/path', apiUrl: 'https://api.heroku.com'},
      {apiHost: '', apiUrl: 'https://api.heroku.com'},
    ]) {
      expect(() => resolveApiEndpoint(options), JSON.stringify(options)).to.throw(Error)
    }
  })
})
