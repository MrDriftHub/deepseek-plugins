import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { workspaceSessionOrderKey } from '../lib/central-workspace-controller.js'
import { registerSessionDeletion } from '../lib/session-deletion.js'
import { projectionRetirementKey } from '../lib/session-projection-retirement.js'

test('the index describes deletion availability only for a current account peer', async t => {
  const account = Object.freeze({})
  const anonymous = Object.freeze({})
  const expected = available => [{ kind: 'global', name: 'DSH_SESSION_DELETION_V1', value: { available } }]

  for (const enabled of [true, false]) {
    await t.test(enabled ? 'deletion enabled' : 'deletion disabled', async t => {
      const ctx = new Context()
      t.after(() => ctx.fiber.dispose())
      let route
      const webServer = {
        register(value) {
          route = value
          return () => { route = undefined }
        },
      }
      ctx.provide('webServer', webServer)
      const directory = { pendingDeletions: () => [] }
      let signedIn = true
      registerSessionDeletion(ctx, directory, {
        accountOf: peer => peer === account && signedIn ? 'account' : undefined,
        accountForRequest: () => assert.fail('the index has no independent HTTP credential'),
        quiesce: () => assert.fail('the index cannot run a deletion'),
      }, enabled)
      const rowsFor = peer => {
        const rows = []
        ctx.emit(webServer, 'webserver/index-inject', rows, peer)
        return rows
      }

      assert.deepEqual(rowsFor(account), expected(false))
      assert.deepEqual(rowsFor(anonymous), [])
      assert.equal(route?.path, enabled ? '/session-deletion/v1' : undefined)

      ctx.provide('sessionPersistence', {
        centralSessionPurge: { version: 1, purge: () => assert.fail('the index cannot purge persistence') },
        stat: () => assert.fail('the index cannot query persistence'),
        list: () => assert.fail('the index cannot query persistence'),
      })
      ctx.provide(workspaceSessionOrderKey, { forget: () => assert.fail('the index cannot change workspace state') })
      const removeProjection = ctx.provide(projectionRetirementKey, {
        forget: () => assert.fail('the index cannot write to the projection cache'),
      })
      assert.deepEqual(rowsFor(account), expected(enabled))
      assert.deepEqual(rowsFor(anonymous), [])
      signedIn = false
      assert.deepEqual(rowsFor(account), [])
      signedIn = true
      await removeProjection()
      assert.deepEqual(rowsFor(account), expected(false))
    })
  }
})
