import { copy } from '../../locales/messages.js'
import { credentials } from '../../components/credentials.js'
import { request } from '../../services/request.js'
import { element, password, showToast, submit } from '../../components/fields.js'

export function LoginPage({ draft, run, authenticated }) {
  const fields = credentials(draft, undefined, username => {
    const body = { username, password: enteredPassword.value }
    run(username, async current => authenticated(await request('login', body), current))
  })
  const { form } = fields
  const enteredPassword = password(form, 'password', copy.password, 'current-password')
  const forgot = element('button', copy.forgotPassword, 'link recover-password')
  forgot.type = 'button'
  forgot.addEventListener('click', () => showToast(copy.recoveryContact, 'info'))
  enteredPassword.closest('.field').append(forgot)
  submit(form, copy.signIn)
  return fields
}
