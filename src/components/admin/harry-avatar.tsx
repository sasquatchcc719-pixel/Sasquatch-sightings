import Image from 'next/image'
import styles from './harry-avatar.module.css'

export function HarryAvatar({ className }: { className?: string }) {
  return (
    <span
      className={
        className ? `${styles.portrait} ${className}` : styles.portrait
      }
    >
      <Image
        src="/harry-portrait.webp"
        alt=""
        width={192}
        height={192}
        unoptimized
      />
    </span>
  )
}
