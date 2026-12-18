// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
const presentation = (name: string) => {
  const root = join(process.cwd(), 'docs/alexa', name)
  const manifest = read(join(root, 'manifest.json'))
  expect(manifest.manifest.id).toBe(name)
  expect(manifest.manifest.presentationDefinitions).toHaveLength(1)
  const template = read(
    join(root, manifest.manifest.presentationDefinitions[0].url),
  )
  expect(template.type).toBe('APL_PRESENTATION')
  expect(read(join(root, template.datasourceUrl))).toEqual({})
  const document = read(join(root, template.documentUrl))
  expect(document.type).toBe('APL')
  return { manifest, document, source: JSON.stringify(document) }
}
describe('Alexa widget package contract', () => {
  it('retains the legacy package without changing its two-vehicle bindings', () => {
    const { document, source } = presentation('BoxTruckMonitor')
    expect(
      document.settings.DataStore.dataBindings.map(
        (b: { key: string }) => b.key,
      ),
    ).toEqual(['boxTruck', 'van'])
    expect(source).toContain('Vehicle temperatures')
    expect(source).toContain('DS_Van.displayTemperature')
  })
  it.each([
    ['FleetTemperatureMonitor', '1.0.1', 'Property monitor'],
    ['PropertyWeatherMonitor', '1.0.0', 'Property weather'],
  ])(
    'validates the combined weather and vehicles package %s',
    (name, version, heading) => {
      const { manifest, document, source } = presentation(name)
      expect(manifest.manifest.version).toBe(version)
      expect(
        manifest.publishingInformation.locales['en-US'].map(
          (v: { targetViewport: string }) => v.targetViewport,
        ),
      ).toEqual(['WIDGET_M'])
      expect(
        document.settings.DataStore.dataBindings.map(
          (b: { key: string }) => b.key,
        ),
      ).toEqual(['boxTruck', 'van', 'weather'])
      for (const binding of ['DS_BoxTruck', 'DS_Van', 'DS_Weather']) {
        expect(source).toContain(`${binding}.displayTemperature`)
        expect(source).toContain(`${binding}.updatedLabel`)
      }
      for (const binding of ['DS_BoxTruck', 'DS_Van']) {
        expect(source).toContain(`${binding}.alarmActive`)
        expect(source).toContain(`${binding}.alarmLabel`)
      }
      expect(source).toContain(heading)
      expect(source).toContain('DS_Weather.displayGust')
      expect(source).toContain('DS_Weather.displayRain')
      expect(source).toContain('DS_Weather.displayHumidity')
      expect(source).toContain('"arguments":["openDashboard"]')
      expect(source).toContain('"arguments":["openHistory"]')
      expect(source).toContain('"interactionMode":"STANDARD"')
    },
  )
  it('uses a supplied datasource for the full-screen view, without widget-only DataStore', () => {
    const document = read(
      join(process.cwd(), 'docs/alexa/property-dashboard.json'),
    )
    const source = JSON.stringify(document)
    expect(document.mainTemplate.parameters).toEqual(['property'])
    expect(source).not.toContain('DataStore')
    expect(source).not.toContain('DS_')
    for (const metric of [
      'Temperature',
      'Humidity',
      'Wind',
      'Gust',
      'Direction',
      'Rain',
      'RainRate',
      'Pressure',
      'Solar',
      'UV',
      'ShedTemperature',
      'GatewayTemperature',
    ]) {
      expect(source).toContain(`property.weather.display${metric}`)
    }
    expect(source).toContain('property.boxTruck.displayTemperature')
    expect(source).toContain('property.van.displayTemperature')
    expect(source).toContain('Battery · Not connected')
  })
})
