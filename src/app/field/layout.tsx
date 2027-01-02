import { TechSuggestionButton } from '@/components/tech/tech-suggestions'
import { getTechSuggestionAccess } from '@/lib/tech/suggestions-server'

export default async function FieldLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const { canSuggest } = await getTechSuggestionAccess()
  return (
    <>
      {children}
      {canSuggest && (
        <TechSuggestionButton className="fixed right-2 bottom-[max(0.5rem,env(safe-area-inset-bottom))] z-40" />
      )}
    </>
  )
}
