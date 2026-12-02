import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { JSDOM } from 'jsdom'
import { createElement } from 'react'

const require = createRequire(import.meta.url)
const dom = new JSDOM('', { url: 'http://127.0.0.1:3080/' })
globalThis.window = dom.window
globalThis.document = dom.window.document
after(() => dom.window.close())

// Bundle the real slot components with the host React runtime and inert UI chrome.
const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/client/account/AccountSettings.tsx', import.meta.url))],
  bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', packages: 'external',
  plugins: [{ name: 'stub-style', setup(builder) {
    builder.onResolve({ filter: /\.css\?inline$/ }, () => ({ path: 'style', namespace: 'sign-out-fixture' }))
    builder.onLoad({ filter: /.*/, namespace: 'sign-out-fixture' }, () => ({ contents: 'export default ""' }))
  } }],
})
const client = { exports: {} }
const load = name => name === '@deepseek-ai/dsh-client-ui-primitives' ? {} : require(name)
new Function('require', 'module', 'exports', outputFiles[0].text)(load, client, client.exports)
const { AdministratorSignOut, MemberSignOut } = client.exports
const { act, fireEvent, render } = require('@testing-library/react')

function renderSignOut(role, openLogin) {
  const profile = { role }
  const common = { openLogin, t: key => key }
  if (role === 'admin') {
    return render(createElement(AdministratorSignOut, { ...common, useAccount: select => select(profile) }))
  }
  const snapshot = value => ({ subscribe: () => () => {}, getSnapshot: () => value })
  return render(createElement(MemberSignOut, {
    ...common, wide: true, account: snapshot(profile), authorization: snapshot({ state: { role } }),
  }))
}

for (const role of ['admin', 'member']) {
  test(`${role} sign-out opens the native login page after server revocation`, async t => {
    const reply = Promise.withResolvers()
    const request = t.mock.method(globalThis, 'fetch', () => reply.promise)
    const openLogin = t.mock.fn()
    const view = renderSignOut(role, openLogin)
    t.after(view.unmount)
    fireEvent.click(view.getByRole('button', { name: 'signOut' }))
    assert.equal(request.mock.calls[0].arguments[0], '/auth/profile/v1/logout')
    assert.equal(request.mock.calls[0].arguments[1].method, 'POST')
    assert.equal(openLogin.mock.callCount(), 0)

    // Revoking the cookie can remove the action from its slot before fetch settles.
    if (role === 'member') view.unmount()
    await act(async () => reply.resolve(Response.json({ ok: true, loginUrl: '/auth/login' })))
    assert.deepEqual(openLogin.mock.calls.map(call => call.arguments), [['http://127.0.0.1:3080/auth/login#signed-out']])
  })
}

test('sign-out rejects a protocol-relative login destination', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ok: true, loginUrl: '//other.invalid/auth/login' }))
  const openLogin = t.mock.fn()
  const view = renderSignOut('admin', openLogin)
  t.after(view.unmount)
  await act(async () => fireEvent.click(view.getByRole('button', { name: 'signOut' })))
  assert.equal(view.getByRole('alert').textContent, 'signOutFailed')
  assert.equal(openLogin.mock.callCount(), 0)
})
