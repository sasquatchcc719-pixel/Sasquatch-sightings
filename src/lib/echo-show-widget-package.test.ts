// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
describe('Alexa widget package contract', () => {
  it.each(['BoxTruckMonitor', 'FleetTemperatureMonitor'])(
    '%s resolves its presentation to the two-vehicle APL document',
    (name) => {
      const root = join(process.cwd(), 'docs/alexa', name)
      const manifest = read(join(root, 'manifest.json'))
      expect(manifest.manifest.id).toBe(name)
      const definitions = manifest.manifest.presentationDefinitions
      expect(definitions).toHaveLength(1)
      const presentation = read(join(root, definitions[0].url))
      expect(presentation.type).toBe('APL_PRESENTATION')
      const document = read(join(root, presentation.documentUrl))
      expect(document.type).toBe('APL')
      expect(
        document.settings.DataStore.dataBindings.map(
          (b: { key: string }) => b.key,
        ),
      ).toEqual(['boxTruck', 'van'])
      expect(JSON.stringify(document)).toContain('Vehicle temperatures')
      expect(JSON.stringify(document)).toContain('DS_Van.displayTemperature')
      expect(read(join(root, presentation.datasourceUrl))).toEqual({})
    },
  )
})
