/**
 * 页面级轻提示：测试、保存、删除等操作结果不再占正文位置。
 * @module dsh-db/client/DbToast
 */

export function DbToast({ tone, text, onClose }: {
  tone: 'ok' | 'error'
  text: string
  onClose: () => void
}) {
  return <div className="dshDbToast" data-tone={tone} role={tone === 'error' ? 'alert' : 'status'}>
    <span className="dshDbToastIcon" aria-hidden="true">
      {tone === 'ok'
        ? <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="12" cy="12" r="9" /><path d="m8 12 2.5 2.5L16 9" /></svg>
        : <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="12" cy="12" r="9" /><path d="M12 7v6" /><path d="M12 16.5v.5" /></svg>}
    </span>
    <span className="dshDbToastText">{text}</span>
    <button type="button" className="dshDbToastClose" aria-label="关闭提示" onClick={onClose}>×</button>
  </div>
}
