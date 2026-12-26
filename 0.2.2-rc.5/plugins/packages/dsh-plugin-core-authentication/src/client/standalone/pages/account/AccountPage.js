import { copy } from '../../locales/messages.js'
import { request } from '../../services/request.js'
import { element, field, password, submit, validate, invalidField, message } from '../../components/fields.js'

export function AccountPage({ app, identity, accountPage, describeSystem, canUseSystem, retryButton, refreshButton, logoutButton, action, isCurrent, acceptIdentity, signedOut }) {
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
      signedOut()
      message(copy.passwordChanged)
    })
  })
  details.append(form)
  app.append(details)
  app.append(logoutButton())
}
