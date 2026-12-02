import type { ReactElement } from 'react'

export type ToastTone = 'error' | 'warning' | 'success' | 'info'

export function Toast(props: {
  readonly text: string
  readonly tone?: ToastTone
  readonly actions?: readonly { readonly label: string; readonly prefix?: string; readonly onClick: () => void }[]
  readonly holdMs?: number
  readonly onDone?: () => void
}): ReactElement
