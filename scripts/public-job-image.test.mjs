import { test } from 'node:test'
import assert from 'node:assert/strict'
import { publicJobImage } from '../src/lib/public-job-image.mjs'

test('known stock artwork is explicitly distinguished from job photography', () => {
  for (const filename of ['stock-truck-team.jpg', ' STOCK-TRUCK-TEAM.JPG ']) {
    const result = publicJobImage(filename, 'Carpet Cleaning', 'Monument')
    assert.deepEqual(result, {
      representative: true,
      alt: 'Representative Sasquatch Carpet Cleaning image',
      caption: 'Representative company image, not a photograph of this job.',
    })
  }
})

test('other image filenames retain existing alt text without a stock label', () => {
  for (const filename of ['standard-carpet-cleaning-in-monument-co-1790889214.jpg', 'stock-truck-team.jpg-other', null]) {
    assert.deepEqual(publicJobImage(filename, 'Carpet Cleaning', 'Monument'), {
      representative: false,
      alt: 'Carpet Cleaning in Monument',
      caption: null,
    })
  }
})
