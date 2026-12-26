import { copy, language } from '../../locales/messages.js'
import { request } from '../../services/request.js'
import { element, message } from '../../components/fields.js'

export function DeviceApprovalPage({ app, identity, epoch, desktopRequest, deviceApproved, action, isCurrent, canUseSystem, isPending, approve, signedOut }) {
  app.append(element('p', language === 'zh' ? '允许桌面客户端使用当前账号？请核对桌面显示的验证码。' : 'Allow the desktop app to use this account? Match its verification code.'))
  const details = element('p')
  details.setAttribute('aria-live', 'polite')
  app.append(details)
  const button = element('button', language === 'zh' ? '授权桌面端' : 'Authorize desktop')
  button.type = 'button'; button.disabled = true; button.dataset.locked = 'true'
  app.append(button)
  const currentEpoch = epoch
  request('desktop/approval?requestId=' + encodeURIComponent(desktopRequest)).then(info => {
    if (!isCurrent(currentEpoch)) return
    details.textContent = info.deviceName + ' · ' + info.code + ' · ' + identity.user.username
    button.dataset.locked = deviceApproved || info.approved ? 'true' : 'false'
    button.disabled = isPending() || button.dataset.locked === 'true'
    if (button.disabled) button.textContent = language === 'zh' ? '已授权，可返回桌面端' : 'Authorized. Return to the desktop app.'
  }).catch(error => { if (isCurrent(currentEpoch)) message(error.message || copy.failure, true) })
  button.addEventListener('click', () => { if (!canUseSystem()) return; void action(async current => {
    await request('desktop/approve', { requestId: desktopRequest })
    if (!isCurrent(current)) return
    approve()
  }) })
  const logout = element('button', copy.logout, 'logout')
  logout.type = 'button'
  logout.addEventListener('click', () => { void action(async current => {
    await request('logout', {}); if (!isCurrent(current)) return; signedOut()
  }) })
  app.append(logout)
}
