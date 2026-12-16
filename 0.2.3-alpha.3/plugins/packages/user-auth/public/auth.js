/** Public account page. Credentials remain in form controls until each submission finishes. */
(() => {
  'use strict'
  const language = navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en'
  const dictionaries = {
    zh: {
      pageTitle: 'DSH 账号', signIn: '登录', register: '注册', account: '我的账号',
      showPassword: '显示密码', hidePassword: '隐藏密码', recoveryContact: '请联系管理员重置密码。',
      continueWith: '或使用以下方式登录', comingSoon: '即将支持', forgotPassword: '忘记密码？',
      username: '账号', usernameHint: '3–64 位，使用英文字母、数字、点、下划线或连字符。',
      password: '密码', passwordHint: '6–128 个字符。', displayName: '用户名',
      confirmPassword: '确认密码', noAccount: '还没有账号？', hasAccount: '已有账号？',
      registered: '注册成功，请记住密码。', logout: '退出登录', loggedOut: '已退出登录。',
      awaitingReview: '等待管理员审核', reviewHint: '审核通过后可使用个人系统。', unavailableAccount: '当前账号暂不可用',
      userId: '用户 ID', ready: '你的系统已就绪', pending: '正在准备你的个人系统…',
      accountPendingHint: '准备完成后，可从这里进入你的系统。',
      legacyPending: '个人系统尚未分配', unassignedHint: '请联系部署管理员。', failed: '个人系统准备失败',
      failedHint: '请重试。如果仍无法进入，请联系部署管理员。', recoveryHint: '请联系部署管理员恢复个人系统，恢复后可重试。',
      signInToRetry: '请重新登录以重试。如果仍无法进入，请联系部署管理员。',
      statusUnavailable: '暂时无法读取个人系统状态', refresh: '刷新状态', retry: '重试', invalidUrl: '系统地址暂不可用，请刷新状态。',
      desktopBusy: '当前账号正在桌面端使用', desktopBusyHint: '请在桌面端切换到 Web，或退出桌面账号后重试。',
      systemNotice: (title, detail) => `${title}。${detail}`,
      enter: '进入我的系统', claim: '关联现有系统', claimCode: '一次性关联码',
      claimHint: '仅在部署者为你提供关联码时使用。关联后，此系统已有的聊天、工作区和文件将归属于当前账号。',
      claimed: '已关联现有系统。', changePassword: '修改密码', currentPassword: '当前密码', newPassword: '新密码',
      passwordChanged: '密码已修改，登录会话已退出。请使用新密码登录。',
      mismatch: '两次输入的密码不一致。',
      required: title => `请填写${title}。`,
      failure: '操作未完成，请稍后重试。', network: '无法连接服务，请检查网络后重试。',
      errors: {
        INVALID_CREDENTIALS: '账号或密码不正确。', INVALID_LOGIN: '账号或密码不正确。',
        APPROVAL_PENDING: '账号正在审核，请等待管理员审核。', APPROVAL_REJECTED: '账号未通过管理员审核。',
        USERNAME_TAKEN: '该账号已被使用，请更换账号。', USER_EXISTS: '该账号已被使用，请更换账号。',
        INVALID_USERNAME: '账号格式不符合要求。', INVALID_DISPLAY_NAME: '请填写有效的用户名（1–80 个字符）。',
        INVALID_PASSWORD: '密码需为 6–128 个字符。',
        WEAK_PASSWORD: '密码长度未满足服务器配置要求。', INVALID_INPUT: '请检查填写内容。',
        UNAUTHENTICATED: '登录已失效，请重新登录。', SESSION_EXPIRED: '登录已过期，请重新登录。',
        WORKSPACE_AUTH_REQUIRED: '登录已失效，请重新登录。', WORKSPACE_ENVIRONMENT_UNAVAILABLE: '暂时无法重新准备个人系统，请稍后重试。',
        RATE_LIMITED: '操作过于频繁，请稍后重试。', TOO_MANY_REQUESTS: '操作过于频繁，请稍后重试。',
        REGISTRATION_CLOSED: '当前暂未开放注册。', USER_LIMIT: '当前无法创建更多账号，请联系部署者。',
        INVALID_CLAIM_CODE: '关联码无效或已使用。', ALREADY_BOUND: '此系统已有关联账号。',
        HOST_ALREADY_BOUND: '此系统已有关联账号。', FORBIDDEN: '当前请求未获授权。',
        SERVICE_UNAVAILABLE: '账号服务暂不可用，请稍后重试。', STORAGE_UNAVAILABLE: '账号数据暂不可用，请稍后重试。',
      },
    },
    en: {
      pageTitle: 'DSH account', signIn: 'Sign in', register: 'Sign up', account: 'My account',
      showPassword: 'Show password', hidePassword: 'Hide password', recoveryContact: 'Contact your administrator to reset your password.',
      continueWith: 'Or continue with', comingSoon: 'Coming soon', forgotPassword: 'Forgot password?',
      username: 'Account', usernameHint: '3–64 characters: letters, numbers, dots, underscores or hyphens.',
      password: 'Password', passwordHint: 'Use 6–128 characters.', displayName: 'Display name',
      confirmPassword: 'Confirm password', noAccount: 'New to DSH?', hasAccount: 'Already have an account?',
      registered: 'Registration complete. Please remember your password.', logout: 'Sign out', loggedOut: 'You have signed out.',
      awaitingReview: 'Waiting for administrator approval', reviewHint: 'Your personal system becomes available after approval.', unavailableAccount: 'This account is currently unavailable',
      userId: 'User ID', ready: 'Your system is ready', pending: 'Preparing your personal system…',
      accountPendingHint: 'You can open your system here when it is ready.',
      legacyPending: 'No personal system has been assigned', unassignedHint: 'Contact your deployment administrator.', failed: 'Your system could not be prepared',
      failedHint: 'Try again. Contact your deployment administrator if your system remains unavailable.', recoveryHint: 'Ask your deployment administrator to recover your personal system, then retry.',
      signInToRetry: 'Sign in again to retry. Contact your deployment administrator if your system remains unavailable.',
      statusUnavailable: 'Cannot check your personal system', refresh: 'Refresh status', retry: 'Retry', invalidUrl: 'The system address is unavailable. Refresh its status.',
      desktopBusy: 'This account is in use on desktop', desktopBusyHint: 'Switch to Web or sign out in the desktop app, then retry.',
      systemNotice: (title, detail) => `${title}. ${detail}`,
      enter: 'Open my system', claim: 'Link an existing system', claimCode: 'One-time linking code',
      claimHint: 'Use a code provided by your deployment administrator. Existing conversations, workspaces and files in this system will belong to your signed-in account.',
      claimed: 'The existing system is now linked.', changePassword: 'Change password', currentPassword: 'Current password', newPassword: 'New password',
      passwordChanged: 'Your password was changed and sessions were signed out. Sign in with your new password.',
      mismatch: 'The passwords do not match.',
      required: title => `Enter ${title.toLowerCase()}.`,
      failure: 'The operation could not complete. Try again later.', network: 'Cannot reach the service. Check your connection and try again.',
      errors: {
        INVALID_CREDENTIALS: 'Incorrect account or password.', INVALID_LOGIN: 'Incorrect account or password.',
        APPROVAL_PENDING: 'Your account is awaiting administrator approval.', APPROVAL_REJECTED: 'Your account was not approved.',
        USERNAME_TAKEN: 'That account is already in use.', USER_EXISTS: 'That account is already in use.',
        INVALID_USERNAME: 'Check the account format.', INVALID_DISPLAY_NAME: 'Enter a valid display name with 1–80 characters.',
        INVALID_PASSWORD: 'Use a password with 6–128 characters.',
        WEAK_PASSWORD: 'The password length does not meet the server rules.', INVALID_INPUT: 'Check the entered information.',
        UNAUTHENTICATED: 'Your session is no longer valid. Sign in again.', SESSION_EXPIRED: 'Your session expired. Sign in again.',
        WORKSPACE_AUTH_REQUIRED: 'Your session is no longer valid. Sign in again.', WORKSPACE_ENVIRONMENT_UNAVAILABLE: 'Cannot prepare your personal system right now. Try again later.',
        RATE_LIMITED: 'Too many attempts. Try again later.', TOO_MANY_REQUESTS: 'Too many attempts. Try again later.',
        REGISTRATION_CLOSED: 'Registration is currently unavailable.', USER_LIMIT: 'No more accounts can be created. Contact your administrator.',
        INVALID_CLAIM_CODE: 'The linking code is invalid or already used.', ALREADY_BOUND: 'This system already has a linked account.',
        HOST_ALREADY_BOUND: 'This system already has a linked account.', FORBIDDEN: 'This request was not authorized.',
        SERVICE_UNAVAILABLE: 'The account service is temporarily unavailable.', STORAGE_UNAVAILABLE: 'Account data is temporarily unavailable.',
      },
    },
  }
  const copy = dictionaries[language]
  const brand = document.querySelector('meta[name="application-name"]')?.content
  const app = document.getElementById('auth-app')
  const toast = document.getElementById('auth-toast')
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
  let toastTimer
  let usernameDraft = ''
  let pollTimer
  let statusLookupError
  let epoch = 0
  let disposed = false
  let navigationStarted = false

  function readSlot(name) {
    const value = document.querySelector('meta[name="' + name + '"]')?.content
    try { return value ? JSON.parse(value) : undefined } catch { return undefined }
  }

  function localImage(path) {
    return typeof path === 'string' && /^\/(?!\/)[a-z0-9_./-]+$/i.test(path) && !path.includes('..')
  }

  function element(tag, text, className) {
    const node = document.createElement(tag)
    if (text !== undefined) node.textContent = text
    if (className) node.className = className
    return node
  }

  function clearToast() {
    clearTimeout(toastTimer)
    toast.hidden = true
    toast.textContent = ''
  }

  function showToast(text, tone) {
    clearTimeout(toastTimer)
    toast.dataset.tone = tone
    toast.setAttribute('role', tone === 'error' ? 'alert' : 'status')
    toast.hidden = false
    toast.textContent = text
    toastTimer = setTimeout(clearToast, 4000)
  }

  function message(text, error = false) {
    clearToast()
    if (text) showToast(text, error ? 'error' : 'success')
  }

  function invalidField(input, text) {
    message(text, true)
    input.focus()
  }

  function validate(form) {
    const invalid = form.querySelector('input:invalid')
    if (!invalid) return true
    const title = invalid.labels?.[0]?.textContent
    let text = invalid.validationMessage
    if (invalid.validity.valueMissing && title) text = copy.required(title)
    else if (invalid.name === 'username') text = copy.errors.INVALID_USERNAME
    else if (invalid.autocomplete === 'new-password') text = copy.errors.INVALID_PASSWORD
    invalidField(invalid, text || copy.errors.INVALID_INPUT)
    return false
  }

  function field(form, name, title, options = {}) {
    const group = element('div', undefined, 'field')
    const heading = element('div', undefined, 'field-heading')
    const label = element('label', title)
    const input = document.createElement('input')
    input.name = name
    input.id = 'dsh-auth-' + name
    input.type = options.type || 'text'
    input.required = options.required !== false
    input.autocomplete = options.autocomplete || 'off'
    if (options.minLength) input.minLength = options.minLength
    if (options.maxLength) input.maxLength = options.maxLength
    if (options.pattern) input.pattern = options.pattern
    if (options.value) input.value = options.value
    label.htmlFor = input.id
    heading.append(label)
    group.append(heading, input)
    if (options.hint) input.placeholder = options.hint
    form.append(group)
    return input
  }

  function password(form, name, title, autocomplete) {
    const newPassword = autocomplete === 'new-password'
    const input = field(form, name, title, { type: 'password', autocomplete, pattern: newPassword ? '[^]{6,128}' : undefined,
      hint: newPassword && name !== 'confirmPassword' && name !== 'confirmNewPassword' ? copy.passwordHint : undefined })

    const control = element('div', undefined, 'password-control')
    const toggle = element('button', undefined, 'password-toggle')
    toggle.type = 'button'
    toggle.setAttribute('aria-controls', input.id)
    toggle.setAttribute('aria-label', copy.showPassword)
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('viewBox', '0 0 24 24')
    svg.setAttribute('width', '24')
    svg.setAttribute('height', '24')
    svg.setAttribute('aria-hidden', 'true')
    const eye = document.createElementNS(svg.namespaceURI, 'path')
    eye.setAttribute('d', 'M1.5 12S5.3 4.8 12 4.8 22.5 12 22.5 12 18.7 19.2 12 19.2 1.5 12 1.5 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z')
    const slash = document.createElementNS(svg.namespaceURI, 'path')
    slash.setAttribute('d', 'M3.5 3.5l17 17')
    svg.append(eye, slash)
    toggle.append(svg)
    toggle.addEventListener('click', () => {
      const reveal = input.type === 'password'
      input.type = reveal ? 'text' : 'password'
      toggle.setAttribute('aria-label', reveal ? copy.hidePassword : copy.showPassword)
    })
    input.spellcheck = false
    input.autocapitalize = 'none'
    input.setAttribute('autocorrect', 'off')
    input.replaceWith(control)
    control.append(input, toggle)
    return input
  }

  function submit(form, text) {
    const button = element('button', text, 'primary')
    button.type = 'submit'
    form.append(button)
  }

  function setPending(value) {
    pending = value
    app.setAttribute('aria-busy', String(value))
    for (const control of app.querySelectorAll('input, button')) control.disabled = value || control.dataset.unavailable === 'true' || control.dataset.locked === 'true'
  }

  function unavailable({ label, icon }, detail) {
    const wrapper = element('span', undefined, 'unavailable provider-choice')
    wrapper.tabIndex = 0
    wrapper.setAttribute('role', 'group')
    wrapper.setAttribute('aria-label', label + '. ' + detail)
    const button = element('button', undefined, 'provider-button')
    if (icon) {
      const image = element('img', undefined, 'provider-icon')
      image.alt = ''
      image.addEventListener('error', () => image.remove(), { once: true })
      image.src = icon
      button.append(image)
    }
    button.append(element('span', label))
    button.type = 'button'
    button.disabled = true
    button.dataset.unavailable = 'true'
    button.setAttribute('aria-disabled', 'true')
    const tooltip = element('span', detail, 'tooltip')
    tooltip.setAttribute('role', 'tooltip')
    wrapper.append(button, tooltip)
    return wrapper
  }

  function request(path, body) { return sendRequest('/auth/' + path, body) }

  async function sendRequest(url, body) {
    let response
    try {
      response = await fetch(url, {
        method: body === undefined ? 'GET' : 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: body === undefined ? { accept: 'application/json' } : { accept: 'application/json', 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
    } catch (cause) {
      throw new Error(copy.network, { cause })
    }
    const value = await response.json().catch(() => undefined)
    if (!response.ok) {
      const code = typeof value?.error?.code === 'string' ? value.error.code.toUpperCase().replace(/[-/]/g, '_') : ''
      const error = new Error(copy.errors[code] || copy.failure)
      error.status = response.status
      throw error
    }
    return value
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
    const form = document.createElement('form')
    form.noValidate = true
    const username = field(form, 'username', copy.username, { autocomplete: 'username', minLength: 3, maxLength: 64, pattern: '[A-Za-z0-9][A-Za-z0-9_.\\-]{2,63}', hint: mode === 'register' ? copy.usernameHint : undefined, value: usernameDraft })
    username.autocapitalize = 'none'
    username.spellcheck = false
    const displayName = mode === 'register' ? field(form, 'displayName', copy.displayName, { autocomplete: 'nickname', maxLength: 80 }) : undefined
    const enteredPassword = password(form, 'password', copy.password, mode === 'register' ? 'new-password' : 'current-password')
    if (mode === 'login') {
      const forgot = element('button', copy.forgotPassword, 'link recover-password')
      forgot.type = 'button'
      forgot.addEventListener('click', () => showToast(copy.recoveryContact, 'info'))
      enteredPassword.closest('.field').append(forgot)
    }
    const confirmation = mode === 'register' ? password(form, 'confirmPassword', copy.confirmPassword, 'new-password') : undefined
    submit(form, mode === 'register' ? copy.register : copy.signIn)
    form.addEventListener('submit', event => {
      event.preventDefault()
      if (!validate(form)) return
      const name = displayName?.value.trim()
      if (displayName && !name) { invalidField(displayName, copy.errors.INVALID_DISPLAY_NAME); return }
      if (confirmation && enteredPassword.value !== confirmation.value) { invalidField(confirmation, copy.mismatch); return }
      const body = { username: username.value, password: enteredPassword.value, ...(name ? { displayName: name } : {}) }
      usernameDraft = username.value
      void action(async current => {
        if (mode === 'register') {
          await request('register', body)
          if (!isCurrent(current)) return
          mode = 'login'
          if (accountPage) {
            window.history.replaceState(null, '', '/auth/login' + window.location.search)
            accountPage = false
          }
          render()
          message(copy.registered)
        } else {
          const previous = identity
          const authenticated = await request('login', body)
          if (!isCurrent(current)) return
          if (!accountPage && canRetryWorkspace(previous) && canRetryWorkspace(authenticated)
            && previous.user.id === authenticated.user?.id) {
            await retryWorkspace(authenticated, current)
          } else {
            await acceptIdentity(authenticated, current)
          }
        }
      })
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
    if (state.detail && (accountPage ? state.state === 'failed' : state.state !== 'preparing')) {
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

  function accountView() {
    const content = element('div', undefined, 'account')
    content.append(element('h2', identity.user.displayName || identity.user.username))
    content.append(element('p', identity.user.username))
    content.append(element('p', copy.userId + ': ' + identity.user.id, 'user-id'))
    const status = element('section', undefined, 'status')
    const allowed = canUseSystem()
    const state = describeSystem()
    if (state.state === 'failed') {
      content.append(retryButton())
    } else {
      status.dataset.state = state.state
      status.setAttribute('aria-live', 'polite')
      status.append(element('p', state.title, 'status-title'))
      if (state.detail) status.append(element('p', state.detail, 'hint'))
      if (state.target) {
        const enter = element('a', copy.enter, 'enter')
        enter.href = state.target
        status.append(enter)
      }
      if (!allowed) status.append(refreshButton())
      content.append(status)
    }
    app.append(content)

    if (allowed && identity.system.state === undefined && !identity.system.bound) {
      const details = document.createElement('details')
      details.append(element('summary', copy.claim))
      const form = document.createElement('form')
      form.noValidate = true
      form.append(element('p', copy.claimHint, 'hint'))
      const code = field(form, 'code', copy.claimCode, { type: 'password', maxLength: 512 })
      submit(form, copy.claim)
      form.addEventListener('submit', event => {
        event.preventDefault()
        if (!canUseSystem() || !validate(form)) return
        const body = { code: code.value }
        void action(async current => {
          await request('claim', body)
          if (!isCurrent(current)) return
          await acceptIdentity(await request('me'), current)
          if (!isCurrent(current)) return
          message(copy.claimed)
        })
      })
      details.append(form)
      app.append(details)
    }

    if (identity.passwordManagedByDeployment === true) { app.append(logoutButton()); return }
    const details = document.createElement('details')
    details.id = 'password'
    details.open = accountPage && window.location.hash === '#password'
    details.append(element('summary', copy.changePassword))
    const form = document.createElement('form')
    form.noValidate = true
    const current = password(form, 'currentPassword', copy.currentPassword, 'current-password')
    const replacement = password(form, 'newPassword', copy.newPassword, 'new-password')
    const confirmation = password(form, 'confirmNewPassword', copy.confirmPassword, 'new-password')
    submit(form, copy.changePassword)
    form.addEventListener('submit', event => {
      event.preventDefault()
      if (!validate(form)) return
      if (replacement.value !== confirmation.value) { invalidField(confirmation, copy.mismatch); return }
      const body = { currentPassword: current.value, newPassword: replacement.value }
      void action(async current => {
        await request('password', body)
        if (!isCurrent(current)) return
        identity = undefined
        mode = 'login'
        render()
        message(copy.passwordChanged)
      })
    })
    details.append(form)
    app.append(details)
    app.append(logoutButton())
  }

  function deviceView() {
    app.append(element('p', language === 'zh' ? '允许桌面客户端使用当前账号？请核对桌面显示的验证码。' : 'Allow the desktop app to use this account? Match its verification code.'))
    const details = element('p')
    details.setAttribute('aria-live', 'polite')
    app.append(details)
    const button = element('button', language === 'zh' ? '授权桌面端' : 'Authorize desktop')
    button.type = 'button'; button.disabled = true; button.dataset.locked = 'true'
    app.append(button)
    const currentEpoch = epoch
    request('desktop/approval?requestId=' + encodeURIComponent(desktopRequest)).then(info => {
      if (disposed || currentEpoch !== epoch) return
      details.textContent = info.deviceName + ' · ' + info.code + ' · ' + identity.user.username
      button.dataset.locked = deviceApproved || info.approved ? 'true' : 'false'
      button.disabled = pending || button.dataset.locked === 'true'
      if (button.disabled) button.textContent = language === 'zh' ? '已授权，可返回桌面端' : 'Authorized. Return to the desktop app.'
    }).catch(error => { if (isCurrent(currentEpoch)) message(error.message || copy.failure, true) })
    button.addEventListener('click', () => { if (!canUseSystem()) return; void action(async current => {
      await request('desktop/approve', { requestId: desktopRequest })
      if (!isCurrent(current)) return
      deviceApproved = true; render()
    }) })
    const logout = element('button', copy.logout, 'logout')
    logout.type = 'button'
    logout.addEventListener('click', () => { void action(async current => {
      await request('logout', {}); if (!isCurrent(current)) return; identity = undefined; render()
    }) })
    app.append(logout)
  }

  function render() {
    clearToast()
    const loginEntry = !accountPage && (!desktopRequest || !canUseSystem())
    const preparing = loginEntry && !statusLookupError && canUseSystem() && identity.system.state === 'preparing'
    const card = app.parentElement
    card.classList.toggle('auth-preparing', preparing)
    card.classList.toggle('auth-account-card', accountPage && !!identity)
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
    else if (desktopRequest && canUseSystem()) deviceView()
    else accountView()
    setPending(pending)
  }

  function mountWhale() {
    const canvas = document.getElementById('auth-whale')
    const visual = document.getElementById('auth-visual')
    if (!canvas || !visual || typeof window.matchMedia !== 'function') return () => {}
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    let whale, timer, stopped = false, duration = 0
    const play = () => {
      clearTimeout(timer)
      if (stopped || !whale || document.hidden || motion.matches) return
      whale.play()
      timer = setTimeout(play, duration + 1600)
    }
    document.addEventListener('visibilitychange', play)
    motion.addEventListener('change', play)
    visual.addEventListener('click', play)
    Promise.all([import('/auth/whale/renderer.js'), import('/auth/whale/artwork.js')]).then(([renderer, artwork]) => {
      if (stopped) return
      duration = artwork.WHALE_ARTWORK.rippleDurationMs
      whale = renderer.attachPixelWhale(canvas, { ...artwork.WHALE_ARTWORK, activeOpacity: 1 }, '/auth/whale/atlas.webp')
      play()
    }).catch(() => { /* The decoration is optional; account operations remain available. */ })
    return () => {
      stopped = true
      clearTimeout(timer)
      whale?.dispose()
      document.removeEventListener('visibilitychange', play)
      motion.removeEventListener('change', play)
      visual.removeEventListener('click', play)
    }
  }

  function mountVisual() {
    const config = readSlot('auth-visual')
    const visual = document.getElementById('auth-visual')
    if (config?.type !== 'none' && (config?.type !== 'image' || !localImage(config.src))) return mountWhale()
    visual.replaceChildren()
    visual.dataset.pending = copy.pending
    if (config.type === 'none') return
    const picture = element('picture')
    if (localImage(config.still)) {
      const still = element('source')
      still.media = '(prefers-reduced-motion: reduce)'
      still.srcset = config.still
      picture.append(still)
    }
    const image = element('img', undefined, 'auth-visual-image')
    image.alt = ''
    image.dataset.motion = config.motion === 'drift' ? 'drift' : 'none'
    image.addEventListener('error', () => picture.remove(), { once: true })
    picture.append(image)
    visual.append(picture)
    image.src = config.src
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
})()
