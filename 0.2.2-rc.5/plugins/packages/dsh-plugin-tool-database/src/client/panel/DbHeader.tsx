/**
 * 面板页头：总览页显示「数据库」，管理页显示连接名和返回按钮。
 * @module dsh-db/client/DbHeader
 */

import type { RefObject } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'

export function DbHeader({ canEdit, detailName, busy, refreshDisabled, backLabel, backRef, onBack, onCreate, onPrompt, onRefresh }: {
  canEdit: boolean
  detailName: string | null
  busy: string
  refreshDisabled: boolean
  backLabel: string
  backRef: RefObject<HTMLButtonElement>
  onBack: () => void
  onCreate: () => void
  onPrompt: () => void
  onRefresh: () => void
}) {
  const overview = detailName === null
  return <header className={`dshDbHeader dsp-header ${overview ? 'dshDbLandingHeader' : 'dshDbDetailHeader'}`}>
    <div className="dshDbHeaderRow">
      <div className="dsp-heading">
        {!overview && <button ref={backRef} type="button" className="dshDbBack" onClick={onBack} aria-label={backLabel} title={backLabel}>←</button>}
        <div className="dsp-heading-text">
          <h1 className="dsp-title">{detailName ?? '数据库'}</h1>
        </div>
      </div>
      {overview && <div className="dshDbHeaderActions dsp-actions">
        <Button variant="outline" disabled={!!busy || refreshDisabled} onClick={onRefresh}>刷新</Button>
        {canEdit && <Button variant="outline" disabled={!!busy} onClick={onPrompt}>提示词</Button>}
        {canEdit && <Button variant="primary" disabled={!!busy} onClick={onCreate}>新建连接</Button>}
      </div>}
    </div>
  </header>
}
