import { copy } from '../locales/messages.js'
import { NEW_PASSWORD_PATTERN } from '../../../contracts/password-policy.ts'

const toast = document.getElementById('auth-toast')
let toastTimer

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
  const input = field(form, name, title, { type: 'password', autocomplete, pattern: newPassword ? NEW_PASSWORD_PATTERN : undefined,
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


export { element, clearToast, showToast, message, invalidField, validate, field, password, submit, unavailable }
