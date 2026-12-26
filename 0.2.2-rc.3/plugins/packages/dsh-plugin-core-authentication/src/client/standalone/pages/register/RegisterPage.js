import { copy } from '../../locales/messages.js'
import { credentials } from '../../components/credentials.js'
import { request } from '../../services/request.js'
import { field, invalidField, password, submit } from '../../components/fields.js'

export function RegisterPage({ draft, run, registered }) {
  const fields = credentials(draft, copy.usernameHint, username => {
    const name = displayName.value.trim()
    if (!name) return invalidField(displayName, copy.errors.INVALID_DISPLAY_NAME)
    if (enteredPassword.value !== confirmation.value) return invalidField(confirmation, copy.mismatch)
    const body = { username, displayName: name, password: enteredPassword.value }
    run(username, async current => registered(await request('register', body), current))
  })
  const { form } = fields
  const displayName = field(form, 'displayName', copy.displayName, { autocomplete: 'nickname', maxLength: 80 })
  const enteredPassword = password(form, 'password', copy.password, 'new-password')
  const confirmation = password(form, 'confirmPassword', copy.confirmPassword, 'new-password')
  submit(form, copy.register)
  return fields
}
