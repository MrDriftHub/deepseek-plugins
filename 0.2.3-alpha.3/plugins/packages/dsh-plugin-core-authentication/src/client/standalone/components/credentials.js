import { copy } from '../locales/messages.js'
import { field, validate } from './fields.js'

export function credentials(draft, hint, submit) {
  const form = document.createElement('form')
  form.noValidate = true
  const username = field(form, 'username', copy.username, { autocomplete: 'username', minLength: 3, maxLength: 64, pattern: '[A-Za-z0-9][A-Za-z0-9_.\\-]{2,63}', hint, value: draft })
  username.autocapitalize = 'none'
  username.spellcheck = false
  form.addEventListener('submit', event => {
    event.preventDefault()
    if (validate(form)) submit(username.value)
  })
  return { form, username }
}
