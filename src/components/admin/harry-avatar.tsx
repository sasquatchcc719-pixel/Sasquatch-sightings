import Image from 'next/image'
import styles from './harry-avatar.module.css'

export function HarryAvatar({ className }: { className?: string }) {
  return (
    <span
      className={
        className ? `${styles.portrait} ${className}` : styles.portrait
      }
    >
      <Image src="/proudsquatch-cutout.png" alt="" width={160} height={239} />
    </span>
  )
}
