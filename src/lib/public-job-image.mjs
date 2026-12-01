/**
 * Known representative artwork is not photographic evidence of a job.
 * @param {unknown} filename
 * @param {string} serviceName
 * @param {string} location
 */
export function publicJobImage(filename, serviceName, location) {
  const representative = typeof filename === 'string' &&
    filename.trim().toLowerCase() === 'stock-truck-team.jpg'

  return {
    representative,
    alt: representative
      ? 'Representative Sasquatch Carpet Cleaning image'
      : `${serviceName} in ${location}`,
    caption: representative
      ? 'Representative company image, not a photograph of this job.'
      : null,
  }
}
