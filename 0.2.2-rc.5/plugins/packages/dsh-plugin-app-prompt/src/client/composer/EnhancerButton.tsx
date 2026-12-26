import { createPortal } from 'react-dom'
import { Tooltip } from '../components/Tooltip'
import { useEnhancement, type EnhancerSeatProps } from './useEnhancement'

/**
 * The seat's own glyph. It is inline so the dynamic bundle keeps no non-baseline
 * browser import, and it inherits the button's current color.
 * @param props - whether the glyph rotates for a running request.
 * @returns the sparkle SVG.
 */
function SparkleIcon({ spinning }: { readonly spinning: boolean }) {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      className={spinning ? 'dpe-spin' : undefined}
    >
      <path d="M7 1.5l1.35 3.4L11.75 6.25 8.35 7.6 7 11l-1.35-3.4L2.25 6.25 5.65 4.9 7 1.5z" fill="currentColor" />
      <path d="M12.4 9.6l.72 1.78 1.78.72-1.78.72-.72 1.78-.72-1.78-1.78-.72 1.78-.72.72-1.78z" fill="currentColor" opacity="0.72" />
    </svg>
  )
}
export function EnhancerButton(props: EnhancerSeatProps) {
  const { seat, allowed, disabled, preview, container, busy, activate } = useEnhancement(props)
  if (!allowed) return null
  const label = props.t('button.label')
  return <span ref={seat} className="dpe-wrap">
    {container && createPortal(<span className="dpe-ghost" aria-hidden="true">{preview}</span>, container)}
    <Tooltip label={label}>
      <button type="button" className="dpe-button" aria-label={label} disabled={disabled} onClick={activate}>
        <SparkleIcon spinning={busy} />
      </button>
    </Tooltip>
  </span>
}
