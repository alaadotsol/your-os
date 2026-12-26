import React, { useId } from 'react'

export const BrandMark: React.FC<{ size?: number; className?: string }> = ({ size = 36, className = '' }) => {
  const uid = useId().replace(/:/g, '')
  const glowGradId = `radiant-glow-${uid}`
  const blurFilterId = `radiant-blur-${uid}`

  return (
    <svg
      style={{ width: `${size / 16}rem`, height: `${size / 16}rem` }}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`shrink-0 ${className}`}
      aria-label="YourOS"
    >
      <defs>
        <radialGradient id={glowGradId} cx="50%" cy="50%" r="48%">
          <stop offset="0%" stopColor="#FDE8C8" stopOpacity="0.26" />
          <stop offset="56%" stopColor="#FDE8C8" stopOpacity="0.08" />
          <stop offset="100%" stopColor="#FDE8C8" stopOpacity="0" />
        </radialGradient>
        <filter id={blurFilterId} x="-35%" y="-35%" width="170%" height="170%">
          <feGaussianBlur stdDeviation="2.2" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <rect
        x="1.5"
        y="1.5"
        width="61"
        height="61"
        rx="15"
        style={{ fill: 'var(--bg-elevated)', stroke: 'var(--border-strong)' }}
        strokeWidth="1.5"
      />
      <circle cx="32" cy="32" r="27" fill={`url(#${glowGradId})`} />
      <g
        transform="translate(32 32)"
        style={{ fill: 'var(--text)' }}
        filter={`url(#${blurFilterId})`}
      >
        <rect x="-2.4" y="-19.5" width="4.8" height="14.5" rx="2.4" />
        <rect x="-2.4" y="-19.5" width="4.8" height="14.5" rx="2.4" transform="rotate(60)" />
        <rect x="-2.4" y="-19.5" width="4.8" height="14.5" rx="2.4" transform="rotate(120)" />
        <rect x="-2.4" y="-19.5" width="4.8" height="14.5" rx="2.4" transform="rotate(180)" />
        <rect x="-2.4" y="-19.5" width="4.8" height="14.5" rx="2.4" transform="rotate(240)" />
        <rect x="-2.4" y="-19.5" width="4.8" height="14.5" rx="2.4" transform="rotate(300)" />
      </g>
    </svg>
  )
}
