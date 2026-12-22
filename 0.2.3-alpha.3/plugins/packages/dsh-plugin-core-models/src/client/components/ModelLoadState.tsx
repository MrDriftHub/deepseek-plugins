import styles from '../forms/ModelsSection.module.css'

export function ModelLoadState({ label, error }: { label: string; error?: string }) {
  if (error) return <p className={styles['loadError']} role="alert">{error}</p>
  return <div role="status" aria-label={label} aria-busy="true">
    <ul className={styles['rows']} aria-hidden="true">
      {[0, 1, 2].map(index => <li key={index} className={`${styles['rowCard']} ${styles['rowSkeleton']}`}>
        <span className={styles['skeletonName']} />
        <span className={styles['skeletonAction']} />
      </li>)}
    </ul>
  </div>
}
