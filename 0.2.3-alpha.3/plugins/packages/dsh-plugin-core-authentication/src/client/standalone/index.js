/** Standalone browser entry. No host session or client slot is required. */
import { copy, language } from './locales/messages.js'
import { request, sendRequest } from './services/request.js'
import { readSlot, localImage } from './slots/appearance.js'
import { element, clearToast, message, unavailable } from './components/fields.js'
import { mountVisual } from './components/visual.js'
import { LoginPage } from './pages/login/LoginPage.js'
import { RegisterPage } from './pages/register/RegisterPage.js'
import { AccountPage } from './pages/account/AccountPage.js'
import { DeviceApprovalPage } from './pages/device/DeviceApprovalPage.js'

const brand = document.querySelector('meta[name="application-name"]')?.content
const app = document.getElementById('auth-app')
let accountPage = window.location.pathname.replace(/\/$/, '') === '/auth/account'
const desktopRequest = new URLSearchParams(window.location.search).get('desktop')
let deviceApproved = false
const suppliedProviders = readSlot('auth-providers')
const loginProviders = Array.isArray(suppliedProviders) && suppliedProviders.every(item =>
  typeof item?.id === 'string' && typeof item.label === 'string' && (!item.icon || localImage(item.icon)))
  ? suppliedProviders : [{ id: 'apple', label: 'Apple' }, { id: 'google', label: 'Google' }, { id: 'meta', label: 'Meta' }]
document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en'
document.title = brand ? copy.pageTitle.replace('DSH', () => brand) : copy.pageTitle
let identity
let mode = 'login'
let pending = false
let usernameDraft = ''
let pollTimer
let statusLookupError
let epoch = 0
let disposed = false
let navigationStarted = false

function setPending(value) {
  pending = value
  app.setAttribute('aria-busy', String(value))
  for (const control of app.querySelectorAll('input, button')) control.disabled = value || control.dataset.unavailable === 'true' || control.dataset.locked === 'true'
}

async function action(work) {
  if (pending) return
  const current = ++epoch
  stopPolling()
  setPending(true)
  message('')
  let succeeded = false
  try {
    await work(current)
    succeeded = true
  } catch (error) {
    if (!isCurrent(current)) return
    if (error.status === 401 && identity) {
      identity = undefined
      if (!app.querySelector('input[name="username"]')) render()
    }
    message(error.message || copy.failure, true)
  } finally {
    if (isCurrent(current)) {
      if (succeeded) clearPasswords()
      setPending(false)
      schedulePolling()
    }
  }
}

function clearPasswords() {
  for (const input of app.querySelectorAll('input[type="password"], .password-control input')) input.value = ''
}

function authenticationForm() {
  const page = mode === 'register' ? RegisterPage : LoginPage
  const { form, username } = page({
    draft: usernameDraft,
    run(username, work) { usernameDraft = username; void action(work) },
    registered(registration, current) {
      if (!isCurrent(current)) return
      mode = 'login'
      if (accountPage) {
        window.history.replaceState(null, '', '/auth/login' + window.location.search)
        accountPage = false
      }
      render()
      message(registration.approval === 'pending' ? copy.awaitingReview : copy.registered)
    },
    async authenticated(authenticated, current) {
      if (!isCurrent(current)) return
      if (!accountPage && canRetryWorkspace(identity) && canRetryWorkspace(authenticated)
        && identity.user.id === authenticated.user?.id) await retryWorkspace(authenticated, current)
      else await acceptIdentity(authenticated, current)
    },
  })
  app.append(form)
  if (loginProviders.length) {
    app.append(element('div', copy.continueWith, 'divider'))
    const providers = element('div', undefined, 'providers')
    providers.setAttribute('role', 'group')
    providers.setAttribute('aria-label', copy.continueWith)
    for (const item of loginProviders) {
      const control = unavailable(item, copy.comingSoon)
      control.dataset.provider = item.id
      providers.append(control)
    }
    app.append(providers)
  }
  const switcher = element('div', undefined, 'switch')
  const noAccount = brand && language === 'en' ? 'New to ' + brand + '?' : copy.noAccount
  switcher.append(element('span', mode === 'register' ? copy.hasAccount : noAccount))
  const change = element('button', mode === 'register' ? copy.signIn : copy.register, 'link')
  change.type = 'button'
  change.addEventListener('click', () => {
    usernameDraft = username.value
    mode = mode === 'register' ? 'login' : 'register'
    render()
    app.querySelector('input')?.focus()
  })
  switcher.append(change)
  app.append(switcher)
}

function stopPolling() { clearTimeout(pollTimer); pollTimer = undefined }
function isCurrent(current) { return !disposed && current === epoch }
function canUseSystem(value = identity) {
  const authorization = value?.authorization
  return authorization?.approval === 'approved' && authorization.enabled === true
    && Array.isArray(authorization.capabilities) && authorization.capabilities.includes('system.self.access')
}

function canRetryWorkspace(value) {
  return !desktopRequest && canUseSystem(value) && value?.system?.state === 'failed'
    && value.system.errorCode === 'WORKSPACE_ENVIRONMENT_FAILED'
}

function systemUrl(system) {
  if (!system?.ready || (system.state !== undefined && system.state !== 'ready')) return undefined
  const target = system.url ?? (system.state === undefined ? '/' : undefined)
  if (typeof target !== 'string') return undefined
  try {
    const url = new URL(target, window.location.href)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : undefined
  } catch { return undefined }
}

async function acceptIdentity(value, current = epoch) {
  if (!isCurrent(current)) return
  if (!value || typeof value.user?.id !== 'string' || !value.authorization || !Array.isArray(value.authorization.capabilities)) throw new Error(copy.failure)
  stopPolling()
  const approval = value.authorization.approval
  const restrictedLogin = approval === 'pending' && value.restrictedLogin === true
  if (!accountPage && !restrictedLogin && (approval === 'pending' || approval === 'rejected')) {
    await request('logout', {}).catch(error => { if (error.status !== 401) throw error })
    if (!isCurrent(current)) return
    identity = undefined
    usernameDraft = typeof value.user.username === 'string' ? value.user.username : usernameDraft
    mode = 'login'
    render()
    message(approval === 'pending' ? copy.errors.APPROVAL_PENDING : copy.errors.APPROVAL_REJECTED, true)
    return
  }
  identity = { ...value, system: typeof value.system?.ready === 'boolean' ? value.system : { ready: false, bound: false } }
  statusLookupError = undefined
  if (!accountPage && typeof value.user.username === 'string') usernameDraft = value.user.username
  const target = systemUrl(identity.system)
  if (canUseSystem() && !desktopRequest && !accountPage && target && !navigationStarted) {
    navigationStarted = true
    window.location.assign(target)
    return
  }
  renderSystemStatus()
  schedulePolling()
}

function schedulePolling() {
  stopPolling()
  if (!canUseSystem() || desktopRequest || disposed || pending || navigationStarted || statusLookupError || identity?.system?.state !== 'preparing') return
  pollTimer = setTimeout(async () => {
    pollTimer = undefined
    const current = epoch
    try {
      const value = await request('me')
      await acceptIdentity(value, current)
    } catch (error) {
      if (!isCurrent(current)) return
      const detail = error.message || copy.failure
      if (error.status === 401) {
        identity = undefined
        render()
        message(detail, true)
      } else {
        statusLookupError = detail
        renderSystemStatus()
      }
    }
  }, 2000)
}

function describeSystem() {
  if (!canUseSystem()) {
    return identity.authorization.approval === 'pending'
      ? { state: 'approval-pending', title: copy.awaitingReview, detail: copy.reviewHint }
      : { state: 'unavailable', title: copy.unavailableAccount, detail: copy.errors.FORBIDDEN }
  }
  if (statusLookupError) return { state: 'failed', title: copy.statusUnavailable, detail: statusLookupError }
  const system = identity.system
  if (system.state === 'desktop') return { state: 'desktop', title: copy.desktopBusy, detail: copy.desktopBusyHint }
  if (system.state === 'preparing') return { state: 'preparing', title: copy.pending, detail: copy.accountPendingHint }
  if (system.state === 'failed') {
    let detail = copy.failedHint
    if (system.errorCode === 'RUNTIME_RECOVERY_REQUIRED') detail = copy.recoveryHint
    if (!accountPage && canRetryWorkspace(identity)) detail = copy.signInToRetry
    return { state: 'failed', title: copy.failed, detail }
  }
  const target = systemUrl(system)
  if (target) return { state: 'ready', title: copy.ready, target }
  if (system.ready) return { state: 'failed', title: copy.failed, detail: copy.invalidUrl }
  return { state: 'pending', title: copy.legacyPending, detail: copy.unassignedHint }
}

function renderSystemStatus() {
  render()
  if (desktopRequest && canUseSystem()) return
  const state = describeSystem()
  if (state.detail && !identity?.restrictedLogin && (accountPage ? state.state === 'failed' : state.state !== 'preparing')) {
    message(copy.systemNotice(state.title, state.detail), true)
  }
}

function refreshButton() {
  const refresh = element('button', copy.refresh)
  refresh.type = 'button'
  refresh.dataset.action = 'refresh'
  refresh.addEventListener('click', () => { void action(async current => { await acceptIdentity(await request('me'), current) }) })
  return refresh
}

async function retryWorkspace(value, current) {
  const result = await sendRequest('/system/api/workspace/retry', {})
  if (!isCurrent(current)) return
  if (result?.state === 'ready') {
    await acceptIdentity(await request('me'), current)
    return
  }
  if (result?.state !== 'preparing') throw new Error(copy.failure)
  await acceptIdentity({ ...value, system: { ready: false, bound: false, state: 'preparing' } }, current)
}

function retryButton() {
  if (statusLookupError || !canRetryWorkspace(identity)) return refreshButton()

  const retry = element('button', copy.retry)
  retry.type = 'button'
  retry.dataset.action = 'retry-workspace'
  retry.addEventListener('click', () => { void action(current => retryWorkspace(identity, current)) })
  return retry
}

function logoutButton() {
  const logout = element('button', copy.logout, 'logout')
  logout.type = 'button'
  logout.addEventListener('click', () => { void action(async current => {
    await request('logout', {})
    if (!isCurrent(current)) return
    identity = undefined
    mode = 'login'
    render()
    message(copy.loggedOut)
  }) })
  return logout
}

function signedOutView() {
  identity = undefined
  mode = 'login'
  render()
}

function render() {
  clearToast()
  const loginEntry = !accountPage && !identity?.restrictedLogin && (!desktopRequest || !canUseSystem())
  const preparing = loginEntry && !statusLookupError && canUseSystem() && identity.system.state === 'preparing'
  const card = app.parentElement
  card.classList.toggle('auth-preparing', preparing)
  card.classList.toggle('auth-account-card', !!identity && (accountPage || identity.restrictedLogin === true))
  if (preparing) {
    card.setAttribute('aria-label', copy.pending)
    card.setAttribute('aria-busy', 'true')
  } else {
    card.removeAttribute('aria-label')
    card.removeAttribute('aria-busy')
  }
  app.replaceChildren()
  if (preparing) return
  const header = document.createElement('header')
  const showForm = !identity || loginEntry
  const heading = showForm ? (mode === 'register' ? copy.register : copy.signIn) : copy.account
  header.append(element('h1', heading))
  app.append(header)
  if (showForm) authenticationForm()
  else if (desktopRequest && canUseSystem()) DeviceApprovalPage({ app, identity, epoch, desktopRequest, deviceApproved, action, isCurrent, canUseSystem,
    isPending: () => pending, approve() { deviceApproved = true; render() }, signedOut: signedOutView })
  else AccountPage({ app, identity, accountPage, describeSystem, canUseSystem, retryButton, refreshButton, logoutButton, action, isCurrent, acceptIdentity, signedOut: signedOutView })
  setPending(pending)
}

const disposeVisual = mountVisual()
const signedOut = !accountPage && window.location.hash === '#signed-out'
if (signedOut) window.history.replaceState(null, '', window.location.pathname + window.location.search)
function refreshIdentity() {
  if (disposed) return
  const current = ++epoch
  stopPolling()
  identity = undefined
  statusLookupError = undefined
  deviceApproved = false
  navigationStarted = false
  render()
  setPending(true)
  return request('me').then(value => acceptIdentity(value, current)).catch(error => {
    if (!isCurrent(current)) return
    if (error.status !== 401) message(error.message || copy.failure, true)
    else if (signedOut && current === 1) message(copy.loggedOut)
  }).finally(() => { if (isCurrent(current)) { setPending(false); schedulePolling() } })
}
// The signal invalidates local state; its detail is never an authority source.
window.addEventListener('dsh:identity-changed', refreshIdentity)
window.addEventListener('pagehide', () => {
  disposed = true; epoch++; stopPolling(); clearToast(); clearPasswords(); disposeVisual?.()
  window.removeEventListener('dsh:identity-changed', refreshIdentity)
}, { once: true })
void refreshIdentity()
