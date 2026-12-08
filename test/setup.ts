import nock from 'nock'

// Unit tests must never reach the network.
nock.disableNetConnect()
