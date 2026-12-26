import { element } from './fields.js'
import { copy } from '../locales/messages.js'
import { readSlot, localImage } from '../slots/appearance.js'

function mountWhale() {
  const canvas = document.getElementById('auth-whale')
  const visual = document.getElementById('auth-visual')
  if (!canvas || !visual || typeof window.matchMedia !== 'function') return () => {}
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  let whale, timer, stopped = false, duration = 0
  const play = () => {
    clearTimeout(timer)
    if (stopped || !whale || document.hidden || motion.matches) return
    whale.play()
    timer = setTimeout(play, duration + 1600)
  }
  document.addEventListener('visibilitychange', play)
  motion.addEventListener('change', play)
  visual.addEventListener('click', play)
  Promise.all([import('/auth/whale/renderer.js'), import('/auth/whale/artwork.js')]).then(([renderer, artwork]) => {
    if (stopped) return
    duration = artwork.WHALE_ARTWORK.rippleDurationMs
    whale = renderer.attachPixelWhale(canvas, { ...artwork.WHALE_ARTWORK, activeOpacity: 1 }, '/auth/whale/atlas.webp')
    play()
  }).catch(() => { /* The decoration is optional; account operations remain available. */ })
  return () => {
    stopped = true
    clearTimeout(timer)
    whale?.dispose()
    document.removeEventListener('visibilitychange', play)
    motion.removeEventListener('change', play)
    visual.removeEventListener('click', play)
  }
}

export function mountVisual() {
  const config = readSlot('auth-visual')
  const visual = document.getElementById('auth-visual')
  if (config?.type !== 'none' && (config?.type !== 'image' || !localImage(config.src))) return mountWhale()
  visual.replaceChildren()
  visual.dataset.pending = copy.pending
  if (config.type === 'none') return
  const picture = element('picture')
  if (localImage(config.still)) {
    const still = element('source')
    still.media = '(prefers-reduced-motion: reduce)'
    still.srcset = config.still
    picture.append(still)
  }
  const image = element('img', undefined, 'auth-visual-image')
  image.alt = ''
  image.dataset.motion = config.motion === 'drift' ? 'drift' : 'none'
  image.addEventListener('error', () => picture.remove(), { once: true })
  picture.append(image)
  visual.append(picture)
  image.src = config.src
}
