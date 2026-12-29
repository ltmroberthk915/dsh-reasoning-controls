// Offline tests of the built plugin with DSH 0.4's actual owner-only API
// dispatcher. No sockets, profile files, credentials or model calls.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

assert.ok(process.env.DSH_WIRE_FIXTURE, 'set DSH_WIRE_FIXTURE to the DSH node_modules parent')
globalThis.fetch = async () => { throw new Error('Network disabled for the routes fixture') }
const plugin = await import(process.env.DSH_WIRE_PLUGIN
  ? pathToFileURL(resolve(process.env.DSH_WIRE_PLUGIN)).href
  : new URL('../lib/index.js', import.meta.url).href)
const load = name => import(pathToFileURL(resolve(process.env.DSH_WIRE_FIXTURE, 'node_modules', '@deepseek-ai', name, 'lib/index.js')).href)
const { Context } = await load('cordis')
const connection = await load('dsh-client-connection')

test('DSH Connection authenticates all three plugin routes and restricts them to owners', async () => {
  const host = '127.0.0.1:3080'
  const trusted = 'dsh.example:3080'
  const ctx = new Context()
  let reads = 0
  ctx.provide('settings', {
    describe: () => {
      reads++
      return [{ ns: 'llm-pi-ai', value: { providers: {} } }]
    },
  })
  const paths = ['raw-models?route=missing', 'autofill-config', 'headers-config']
  const url = path => 'http://' + host + '/api/dsh-reasoning-controls/' + path
  try {
    const carrier = ctx.plugin(connection, { trustedHosts: [trusted] })
    await carrier.await()
    const service = ctx.connection
    const handler = service.createSharedFetchHandler('/api')
    const owner = service.browserPeer
    const app = ctx.plugin(plugin)
    await app.await()
    const previousReads = reads
    const unregister = ctx['connection:authentication'].register({
      authenticate(request) { return request.headers.authorization === 'fixture' ? owner : undefined },
    })
    for (const path of paths) {
      const admit = headers => service.admit({ headers: { host, authorization: 'fixture', ...headers }, url: url(path), method: 'GET' })
      assert.equal(admit({ authorization: undefined }).rejection, 401)
      for (const headers of [
        { 'sec-fetch-site': 'cross-site' },
        { origin: 'null' },
        { origin: 'https://different.example' },
        { host: 'untrusted.example' },
        { host: 'untrusted.example', origin: 'https://untrusted.example', 'sec-fetch-site': 'same-origin' },
      ]) assert.equal(admit(headers).rejection, 403)
      assert.equal(admit({ host: trusted, origin: 'http://' + trusted }).peer, owner)
      const guest = { principal: { kind: 'guest' } }
      assert.equal((await handler.fetch(new Request(url(path)), guest)).status, 403)
      assert.equal((await handler.fetch(new Request(url(path), { method: 'POST' }), owner)).status, 404)
    }
    assert.equal(reads, previousReads)
    for (const path of paths) {
      const response = await handler.fetch(new Request(url(path)), owner)
      assert.equal(response.status, path.startsWith('raw-models') ? 400 : 200)
      assert.match(response.headers.get('cache-control'), /no-store/)
      assert.equal((await response.json()).ok, response.status === 200)
    }
    assert.ok(reads > previousReads)
    await unregister()
    assert.equal(service.admit({ headers: { host, authorization: 'fixture' } }).rejection, 401)
    await app.dispose()
    for (const path of paths) assert.equal((await handler.fetch(new Request(url(path)), owner)).status, 404)
  } finally {
    await ctx.fiber.dispose()
  }
})
