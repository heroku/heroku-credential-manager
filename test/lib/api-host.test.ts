import {expect} from 'chai'
import sinon from 'sinon'

import {resolveApiHost} from '../../src/index.js'

function environment(values: Record<string, string | undefined> = {}) {
  return {get: (name: string) => values[name]}
}

describe('resolveApiHost', function () {
  afterEach(function () {
    sinon.restore()
  })

  it('derives the API host from the environment as Login does', function () {
    const cases: Array<[Record<string, string>, string]> = [
      [{}, 'api.heroku.com'],
      [{HEROKU_HOST: 'staging.herokudev.com'}, 'api.staging.herokudev.com'],
      [{HEROKU_HOST: 'api.staging.herokudev.com'}, 'api.staging.herokudev.com'],
      [{HEROKU_HOST: 'Staging.HerokuDev.com'}, 'api.staging.herokudev.com'],
      [{HEROKU_HOST: 'https://api.staging.herokudev.com'}, 'api.staging.herokudev.com'],
      [{HEROKU_HOST: 'https://api.staging.herokudev.com:8443'}, 'api.staging.herokudev.com:8443'],
      [{HEROKU_HOST: 'https://api.heroku.com:443'}, 'api.heroku.com:443'],
      [{HEROKU_HOST: 'http://localhost:5000'}, 'localhost:5000'],
      [{HEROKU_API_URL: 'https://api.staging.herokudev.com/', HEROKU_HOST: 'other.herokudev.com'}, 'api.staging.herokudev.com'],
    ]
    for (const [values, expected] of cases) {
      expect(resolveApiHost({environment: environment(values)}), JSON.stringify(values)).to.equal(expected)
    }
  })

  it('reads process.env by default', function () {
    sinon.stub(process, 'env').value({HEROKU_HOST: 'staging.herokudev.com'})
    expect(resolveApiHost()).to.equal('api.staging.herokudev.com')
  })

  it('prefers an explicit apiHost, then apiUrl, over the environment', function () {
    const env = environment({HEROKU_HOST: 'staging.herokudev.com'})
    expect(resolveApiHost({apiHost: 'API.Example.test:8443', environment: env})).to.equal('api.example.test:8443')
    expect(resolveApiHost({apiUrl: 'https://Custom.Example.test', environment: env})).to.equal('custom.example.test')
  })

  it('rejects unsafe hosts and non-Heroku environment hosts', function () {
    for (const options of [
      {apiHost: 'https://api.heroku.com'},
      {apiHost: 'api.heroku.com/path'},
      {apiHost: ''},
      {apiUrl: 'http://api.heroku.com'},
      {environment: environment({HEROKU_HOST: 'attacker.test'})},
      {environment: environment({HEROKU_HOST: 'https://api.heroku.com/path'})},
      {environment: environment({HEROKU_API_URL: 'https://attacker.test'})},
    ]) {
      expect(() => resolveApiHost(options), JSON.stringify(options)).to.throw(Error)
    }
  })
})
