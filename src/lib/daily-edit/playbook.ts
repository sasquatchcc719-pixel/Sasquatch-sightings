export const editingReferences = [
  {
    title: 'MIT OpenCourseWare · Post-Production',
    url: 'https://www.youtube.com/watch?v=Docl3KOqnHI',
    use: 'Use the cuts, rhythm, and music lesson to remove repetition and let useful action play long enough to read.',
  },
  {
    title: 'CalArts · The Art of Filmmaking: Sequence and Editing',
    url: 'https://www.coursera.org/learn/sequence-and-editing',
    use: 'Use the published syllabus as a map of continuity, pacing, and telling different stories with the same footage.',
  },
  {
    title: 'University of Waterloo · Editing in Contemporary World Cinema',
    url: 'https://ecampusontario.pressbooks.pub/contemporaryworldcinema/chapter/editing/',
    use: 'Use continuity editing to keep the viewer oriented in time and space and keep the story’s rhythm natural.',
  },
  {
    title: 'Blackmagic Design · The Editor’s Guide to DaVinci Resolve',
    url: 'https://www.blackmagicdesign.com/products/davinciresolve/training',
    use: 'Use the documentary and audio lessons to practice ordering real footage and using music to support pacing.',
  },
  {
    title: 'PBS News Student Reporting Labs · Level Up',
    url: 'https://studentreportinglabs.org/tutorials/',
    use: 'Use the phone B-roll and audio lessons to show evidence for what the crew is explaining.',
  },
] as const

export const dailyEditingPlaybook = `
1. Watch the material before choosing an angle. Find the strongest visible moment and write down its source time. Give an owner-selected clip priority when permission and the evidence support it.
2. Build one short story. Open on a real detail, action, or question the footage can answer. Give enough context to understand the work, then show or explain the payoff. Let the action and on-screen text stay visible long enough to follow. Drop any shot that repeats information.
3. Use a framing change when it makes the subject or explanation clearer. Start full-screen when the action survives a crop. Use a framed window to retain the whole pass. Use the caption panel when the wording needs room. Prefer an existing cut or the start of a new thought. Keep the music continuous through a layout-only change.
4. Preserve honest continuity. Match genuine before and after shots from the same surface before labeling them. If a matching result is missing, tell a process or educational story. Use David's observation as the basis for on-screen text. Keep useful machine and job sounds audible under approved instrumental music. Listen for identifying speech or other private details and mute the recorded audio or hold the draft if needed.
5. Check the actual render, with sound when available, before handing it over. A contact sheet helps identify framing issues. Use the full render to check pacing and audio. Ask whether its opening is immediately clear, the work stays visible through every switch, the payoff answers the opening, and the visuals and written details are safe. When a change needs a new shot or story, ask for a new cut. Keep framing-only changes on the same cut.
6. Default to the day's real footage. Occasionally use one short library cutaway when it explains a specific detail the real footage cannot show clearly. Check that the tool, surface, and treatment fit the story. Present it as an illustration and use real job footage for the work and result.
Examples: In IMG_6063, lead on the rotary cleaning pass and use the crew’s observation to write one lesson about dark grout and soil. In the Monument marble footage, keep the cleaning pass and explain that etching or scratches may need restoration. Label a reveal only when the footage documents it.
`.trim()
