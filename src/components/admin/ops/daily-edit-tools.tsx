'use client'

import {
  Clapperboard,
  Focus,
  Mic2,
  Music2,
  Scissors,
  Sparkles,
  Type,
  Layers,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/utils/tailwind'

const tools = [
  { id: 'shots', label: 'Shots', icon: Clapperboard },
  { id: 'audio', label: 'Music', icon: Music2 },
  { id: 'text', label: 'Text', icon: Type },
  { id: 'effects', label: 'Effects', icon: Sparkles },
  { id: 'transitions', label: 'Transitions', icon: Scissors },
  { id: 'framing', label: 'Framing', icon: Focus },
  { id: 'voiceover', label: 'Voiceover', icon: Mic2 },
  { id: 'cutaway', label: 'Cutaways', icon: Layers },
] as const

export type EditorSection = (typeof tools)[number]['id']

export function editorSectionLabel(section: EditorSection) {
  return tools.find(({ id }) => id === section)?.label
}

export const studioWorkspaceGrid =
  'grid min-w-0 items-stretch gap-3 lg:grid-cols-[minmax(185px,0.8fr)_minmax(0,2.3fr)] xl:grid-cols-[minmax(175px,0.7fr)_minmax(0,2.6fr)_minmax(230px,0.95fr)]'

export function EditorToolStrip({
  active,
  onSelect,
  className,
}: {
  active: EditorSection
  onSelect: (section: EditorSection) => void
  className?: string
}) {
  return (
    <nav
      aria-label="Video editing tools"
      className={cn(
        'bg-card flex min-w-0 gap-1 overflow-x-auto rounded-lg border p-1.5',
        className,
      )}
    >
      {tools.map(({ id, label, icon: Icon }) => (
        <Button
          key={id}
          type="button"
          size="sm"
          variant={active === id ? 'secondary' : 'ghost'}
          aria-pressed={active === id}
          className="shrink-0 gap-1.5 px-2.5 aria-pressed:bg-emerald-600/15 aria-pressed:text-emerald-700 dark:aria-pressed:text-emerald-300"
          onClick={() => onSelect(id)}
        >
          <Icon aria-hidden="true" /> {label}
        </Button>
      ))}
    </nav>
  )
}
