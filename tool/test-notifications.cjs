/**
 * Smoke-test the generated client bundle's account-notification translation.
 *
 * The bundle is a browser script, so it runs in a VM with a tiny module loader
 * and a mock `remote.account` whose methods use the gateway's lazy getters.
 * Run: node tool/test-notifications.cjs
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const file = path.join(__dirname, '..', 'lib', 'client.js')
let factory
vm.runInNewContext(fs.readFileSync(file, 'utf8'), {
  window: { __ModuleLoader__: { load(mod) { factory = mod.factory } } },
  console,
})
assert.equal(typeof factory, 'function')
const plugin = factory(() => {})
assert.deepEqual([...plugin.inject], ['locale'])

const title = 'New Model Available'
const body = 'DeepSeek-V4.1-Flash has been updated to version DeepSeek-V4.1-Flash-1214. Give it a try!'
const notice = {
  id: 'notice-1',
  createdAt: '2026-12-15T00:00:00Z',
  displayUntil: null,
  title,
  body,
  actions: [
    { label: 'Give it a try', style: 'primary', target: { type: 'dismiss' } },
    { label: 'Learn more', style: 'secondary', target: { type: 'app_route', name: 'account' } },
  ],
}
const account = {}
const methods = {
  getNotifications: async () => ({
    ok: true,
    value: { nextPollAfterSeconds: 600, notifications: [notice] },
  }),
  getNotificationContent: async (id) => ({ ok: true, value: { ...notice, id } }),
}
for (const name of Object.keys(methods)) {
  Object.defineProperty(account, name, {
    configurable: true,
    enumerable: true,
    get() {
      return (...args) => methods[name](...args)
    },
  })
}

let active = 'ru-RU'
let refreshes = 0
const disposers = []
plugin.apply({
  locale: {
    addLanguage() {},
    register() {},
    getSnapshot: () => ({ active }),
  },
  remote: { account },
  effect(callback) {
    const dispose = callback()
    if (typeof dispose === 'function') disposers.push(dispose)
  },
  parallel() {
    refreshes += 1
    return Promise.resolve()
  },
  inject(deps, callback) {
    callback(this)
  },
})

;(async () => {
  const list = await account.getNotifications({})
  const translated = list.value.notifications[0]
  assert.equal(translated.title, 'Доступна новая модель')
  assert.equal(
    translated.body,
    'Модель DeepSeek-V4.1-Flash обновлена до версии DeepSeek-V4.1-Flash-1214. Попробуйте!',
  )
  assert.deepEqual(translated.actions.map((action) => action.label), ['Попробовать', 'Подробнее'])
  const content = await account.getNotificationContent('notice-1', {})
  assert.equal(content.value.title, 'Доступна новая модель')

  active = 'en-US'
  const original = await account.getNotifications({})
  assert.equal(original.value.notifications[0].title, title)
  assert.equal(original.value.notifications[0].body, body)
  active = 'ru-RU'

  assert.equal(refreshes, 1)
  const wrapped = Object.getOwnPropertyDescriptor(account, 'getNotifications').get
  for (const dispose of disposers) dispose()
  assert.notEqual(Object.getOwnPropertyDescriptor(account, 'getNotifications').get, wrapped)
  console.log('account notification translation ok')
})().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
