
import {
  describe, expect, it,
} from 'vitest'

import {credentialServiceForHost, DEFAULT_API_HOST, DEFAULT_CREDENTIAL_SERVICE} from '../../src/lib/credential-service.js'

describe('credentialServiceForHost', function () {
  it('uses the bare default service for the production API host', function () {
    expect(credentialServiceForHost('api.heroku.com')).to.equal('heroku-cli')
    expect(credentialServiceForHost(DEFAULT_API_HOST)).to.equal(DEFAULT_CREDENTIAL_SERVICE)
  })

  it('namespaces non-production hosts as heroku-cli@<host>', function () {
    expect(credentialServiceForHost('api.staging.herokudev.com')).to.equal('heroku-cli@api.staging.herokudev.com')
    expect(credentialServiceForHost('api.example.test:8443')).to.equal('heroku-cli@api.example.test:8443')
  })

  it('normalizes the host the way Login saves it: lowercased, without :443', function () {
    expect(credentialServiceForHost('API.Heroku.com:443')).to.equal('heroku-cli')
    expect(credentialServiceForHost('API.Staging.HerokuDev.com')).to.equal('heroku-cli@api.staging.herokudev.com')
    expect(credentialServiceForHost('localhost:443')).to.equal('heroku-cli@localhost')
  })

  it('rejects a value that isn\'t a host with an optional port', function () {
    for (const value of ['', 'https://api.heroku.com', 'api.heroku.com/path']) {
      expect(() => credentialServiceForHost(value), value).to.throw('apiHost must be a non-empty host with an optional port')
    }
  })
})
