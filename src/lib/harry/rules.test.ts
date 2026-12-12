import { expect, it } from 'vitest'
import {
  harryRulesSnapshotInput,
  matchHarryRules,
  parseHarryRulesImport,
} from './rules'

it('searches across saved wording, title, and the handling choice', () => {
  const rules = [
    {
      title: 'Customer contact',
      text: 'Confirm each recipient.',
      handling: 'ask_first',
    },
    {
      title: 'Internal notes',
      text: 'Record decisions in the job log.',
      handling: 'without_asking',
    },
  ] as const
  expect(matchHarryRules([...rules], 'CONTACT approval')).toEqual([])
  expect(matchHarryRules([...rules], 'CONTACT before recipient')).toEqual([
    rules[0],
  ])
})

it('keeps exact wording and handles blank lines, list markers, and structured input', () => {
  expect(
    parseHarryRulesImport('1. Ask before sending.\n\n• Record the result.'),
  ).toEqual([{ text: 'Ask before sending.' }, { text: 'Record the result.' }])
  const rules = [{ text: 'Ask before sending.', handling: 'ask_first' }]
  expect(parseHarryRulesImport(JSON.stringify(rules))).toEqual(rules)
  expect(() =>
    parseHarryRulesImport('[{"text": "Rule", "hidden": true}]'),
  ).toThrow()
  expect(
    harryRulesSnapshotInput.safeParse({
      observedAt: '2026-12-12T22:00:00Z',
      complete: false,
      rules,
    }).success,
  ).toBe(false)
})
