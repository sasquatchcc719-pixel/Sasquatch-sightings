import { Metadata } from 'next'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import { createAdminClient } from '@/supabase/server'
import { isUnknownCity } from '@/lib/geocode'
import { buildJobUrl } from '@/lib/google-indexing'
import { publicJobDate } from '@/lib/public-job-date.mjs'
import { publicJobImage } from '@/lib/public-job-image.mjs'
import { areaPagesForJob, servicePageUrl } from '@/lib/public-areas'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'

interface PageProps {
  params: Promise<{
    city: string
    slug: string
  }>
}

async function getJob(slug: string) {
  const supabase = createAdminClient()

  const { data: job, error } = await supabase
    .from('jobs')
    .select(
      `
      id,
      slug,
      city,
      neighborhood,
      image_url,
      image_filename,
      ai_description,
      created_at,
      published_at,
      gps_fuzzy_lat,
      gps_fuzzy_lng,
      service:services(name, slug),
      invoice:ops_invoices!jobs_ops_invoice_id_fkey(appointment:ops_appointments!ops_invoices_appointment_id_fkey(completed_at))
    `,
    )
    .eq('slug', slug)
    .eq('status', 'published')
    .single()

  if (error || !job) {
    return null
  }

  return job
}

// The services join is many-to-one, so supabase-js returns an object — but
// older rows/types have surfaced it as a one-element array. Handle both so the
// real service name always reaches the title (the array-only read left every
// page titled generic "Carpet Cleaning", which made same-city pages exact
// duplicates in Google's eyes).
function getServiceName(job: { service: unknown }): string {
  const svc = job.service as { name?: string } | { name?: string }[] | null
  if (Array.isArray(svc)) return svc[0]?.name || 'Carpet Cleaning'
  return svc?.name || 'Carpet Cleaning'
}

function getServiceSlug(job: { service: unknown }): string | null {
  const svc = job.service as { slug?: string } | { slug?: string }[] | null
  if (Array.isArray(svc)) return svc[0]?.slug ?? null
  return svc?.slug ?? null
}

/** Other recent published jobs in the same city (for internal links). */
async function getRelatedJobs(city: string | null, excludeId: string) {
  if (!city || isUnknownCity(city)) return []
  const supabase = createAdminClient()
  const { data } = await supabase
    .from('jobs')
    .select('id, slug, city, published_at, service:services(name), invoice:ops_invoices!jobs_ops_invoice_id_fkey(appointment:ops_appointments!ops_invoices_appointment_id_fkey(completed_at))')
    .eq('status', 'published')
    .eq('city', city)
    .neq('id', excludeId)
    .not('slug', 'ilike', '%unknown%')
    .order('published_at', { ascending: false })
    .limit(6)
  return data ?? []
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { slug } = await params
  const job = await getJob(slug)

  if (!job) {
    return {
      title: 'Job Not Found',
    }
  }

  const serviceName = getServiceName(job)
  const cityDisplay = isUnknownCity(job.city)
    ? 'Colorado'
    : (job.city ?? 'Colorado')
  const location = job.neighborhood
    ? `${job.neighborhood}, ${cityDisplay}`
    : cityDisplay
  // Use verified completion dates, never imply publication is completion.
  const jobDate = publicJobDate(job.invoice, job.published_at)
  const titleDate = jobDate.date && (
    jobDate.label === 'Completed' ? jobDate.date : `Published ${jobDate.date}`
  )
  const title = titleDate
    ? `${serviceName} in ${location} — ${titleDate} | Sasquatch Carpet Cleaning`
    : `${serviceName} in ${location} | Sasquatch Carpet Cleaning`
  const description =
    job.ai_description?.substring(0, 160) ||
    `Professional ${serviceName.toLowerCase()} services in ${location}. Quality results from Sasquatch Carpet Cleaning.`

  const image = publicJobImage(job.image_filename, serviceName, location)
  const hasUnknownCity = isUnknownCity(job.city)
  const hasUnknownSlug = job.slug?.includes('unknown')

  return {
    title,
    description,
    ...(hasUnknownCity || hasUnknownSlug
      ? { robots: { index: false, follow: false } }
      : {
          // Job pages are served at BOTH sightings.../work/* and (via the
          // marketing site's Vercel proxy) www.sasquatchcarpet.com/sightings/*
          // with no referee — the duplicate split was suppressing both copies.
          // Canonical consolidates every signal onto the www URL.
          alternates: {
            canonical: buildJobUrl(job.city ?? 'Colorado', job.slug),
          },
        }),
    openGraph: {
      title,
      description,
      images: image.representative
        ? [{ url: job.image_url, alt: image.alt }]
        : [job.image_url],
      type: 'website',
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: image.representative
        ? [{ url: job.image_url, alt: image.alt }]
        : [job.image_url],
    },
  }
}

export default async function JobPage({ params }: PageProps) {
  const { slug } = await params
  const job = await getJob(slug)

  if (!job) {
    notFound()
  }

  const serviceName = getServiceName(job)
  const cityDisplay = isUnknownCity(job.city)
    ? 'Colorado'
    : (job.city ?? 'Colorado')
  const location = job.neighborhood
    ? `${job.neighborhood}, ${cityDisplay}`
    : cityDisplay
  const jobDate = publicJobDate(job.invoice, job.published_at)

  const image = publicJobImage(job.image_filename, serviceName, location)
  const canonicalUrl = buildJobUrl(job.city ?? 'Colorado', job.slug)
  // Marketing-site pages this job links back to: its town (or city) page,
  // plus the neighborhood page when the job is inside one in Colorado Springs.
  const { city: areaPage, neighborhood: neighborhoodPage } =
    areaPagesForJob(job)
  const areaPageUrl = areaPage?.pageUrl ?? null
  const areaName = areaPage?.name ?? cityDisplay
  const serviceUrl = servicePageUrl(getServiceSlug(job))
  const relatedJobs = await getRelatedJobs(job.city, job.id)

  // JSON-LD: the completed job as a Service performed by the business.
  // The provider carries the marketing site's business @id plus matching
  // identity fields (phone, base address, url) so Google resolves every job
  // page to the same single business entity.
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Service',
    '@id': canonicalUrl,
    name: `${serviceName} in ${location}`,
    serviceType: serviceName,
    description: job.ai_description,
    ...(!image.representative ? { image: job.image_url } : {}),
    url: canonicalUrl,
    areaServed: { '@type': 'City', name: cityDisplay },
    provider: {
      '@type': 'HomeAndConstructionBusiness',
      '@id': 'https://www.sasquatchcarpet.com/#business',
      name: 'Sasquatch Carpet Cleaning',
      telephone: '+1-719-249-8791',
      url: 'https://www.sasquatchcarpet.com',
      address: {
        '@type': 'PostalAddress',
        addressLocality: 'Palmer Lake',
        addressRegion: 'CO',
        postalCode: '80133',
        addressCountry: 'US',
      },
      priceRange: '$$',
    },
  }

  const breadcrumbTrail = [
    { name: 'Sightings', item: 'https://www.sasquatchcarpet.com/sightings' },
    ...(areaPageUrl ? [{ name: areaName, item: areaPageUrl }] : []),
    ...(neighborhoodPage?.pageUrl
      ? [{ name: neighborhoodPage.name, item: neighborhoodPage.pageUrl }]
      : []),
    { name: `${serviceName} in ${location}`, item: canonicalUrl },
  ]
  const breadcrumbLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: breadcrumbTrail.map((crumb, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: crumb.name,
      item: crumb.item,
    })),
  }

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbLd) }}
      />

      <div className="min-h-screen bg-gray-50">
        {/* Header */}
        <header className="sticky top-0 z-10 border-b bg-white">
          <div className="container mx-auto px-4 py-4">
            <div className="flex items-center justify-between">
              <Link href="/" className="flex items-center">
                <img
                  src="https://sightings.sasquatchcarpet.com/clean-no-background.svg"
                  alt="Sasquatch Carpet Cleaning"
                  className="h-12 w-auto object-contain md:h-14"
                />
              </Link>
              <Button asChild>
                <a href="https://www.sasquatchcarpet.com/#instant-quote">
                  Book Now
                </a>
              </Button>
            </div>
          </div>
        </header>

        {/* Main Content */}
        <main className="container mx-auto max-w-4xl px-4 py-8">
          {/* Breadcrumbs — city links to its marketing service-area page */}
          <nav className="mb-6 text-sm text-gray-600">
            <Link href="/" className="hover:text-green-600">
              Home
            </Link>
            {' / '}
            {areaPageUrl ? (
              <a href={areaPageUrl} className="hover:text-green-600">
                {areaName}
              </a>
            ) : (
              <span>{cityDisplay}</span>
            )}
            {neighborhoodPage?.pageUrl && (
              <>
                {' / '}
                <a
                  href={neighborhoodPage.pageUrl}
                  className="hover:text-green-600"
                >
                  {neighborhoodPage.name}
                </a>
              </>
            )}
            {' / '}
            <a href={serviceUrl} className="text-gray-900 hover:text-green-600">
              {serviceName}
            </a>
          </nav>

          <Card className="overflow-hidden bg-white">
            {/* Hero Image */}
            <div className="relative h-[400px] w-full md:h-[500px]">
              <img
                src={job.image_url}
                alt={image.alt}
                className="h-full w-full object-cover"
              />
            </div>

            {image.caption && (
              <p className="px-6 pt-3 text-sm text-gray-600">{image.caption}</p>
            )}

            {/* Content */}
            <div className="bg-white p-6 md:p-8">
              <h1 className="mb-2 text-3xl font-bold text-gray-900 md:text-4xl">
                {serviceName} in {location}
              </h1>

              {jobDate.date && (
                <p className="mb-6 text-sm text-gray-600">
                  {jobDate.label} {jobDate.date}
                </p>
              )}

              {/* Description */}
              {job.ai_description && (
                <div className="prose prose-lg mb-8 max-w-none">
                  <p className="leading-relaxed whitespace-pre-wrap text-gray-800">
                    {job.ai_description}
                  </p>
                </div>
              )}

              <p className="mb-8 text-gray-700">
                Learn more about our{' '}
                <a
                  href={serviceUrl}
                  className="font-medium text-green-700 hover:underline"
                >
                  {serviceName.toLowerCase()} service
                </a>
                .
              </p>

              {/* CTA Section */}
              <div className="mt-8 border-t pt-8">
                <div className="rounded-lg bg-green-50 p-6 text-center">
                  <h2 className="mb-2 text-2xl font-bold text-gray-900">
                    Need Professional Cleaning?
                  </h2>
                  <p className="mb-6 text-gray-600">
                    Serving{' '}
                    {neighborhoodPage?.pageUrl && (
                      <>
                        <a
                          href={neighborhoodPage.pageUrl}
                          className="font-medium text-green-700 hover:underline"
                        >
                          {neighborhoodPage.name}
                        </a>
                        ,{' '}
                      </>
                    )}
                    {areaPageUrl ? (
                      <a
                        href={areaPageUrl}
                        className="font-medium text-green-700 hover:underline"
                      >
                        {areaName}
                      </a>
                    ) : (
                      cityDisplay
                    )}{' '}
                    and surrounding areas with top-quality carpet and upholstery
                    cleaning.
                  </p>
                  <div className="flex flex-col justify-center gap-4 sm:flex-row">
                    <Button size="lg" asChild>
                      <a href="https://www.sasquatchcarpet.com/#instant-quote">
                        Book Online
                      </a>
                    </Button>
                    <Button size="lg" variant="outline" asChild>
                      <a href="tel:+17192498791">📞 Call Us: (719) 249-8791</a>
                    </Button>
                  </div>
                </div>
              </div>

              {/* Services List */}
              <div className="mt-8 border-t pt-8">
                <h3 className="mb-4 text-xl font-semibold text-gray-900">
                  Our Services
                </h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="flex items-center gap-2 text-gray-800">
                    <span className="text-green-600">✓</span>
                    <a
                      href={servicePageUrl('standard-carpet-cleaning')}
                      className="hover:text-green-700 hover:underline"
                    >
                      Standard Carpet Cleaning
                    </a>
                  </div>
                  <div className="flex items-center gap-2 text-gray-800">
                    <span className="text-green-600">✓</span>
                    <a
                      href={servicePageUrl('urine-treatment')}
                      className="hover:text-green-700 hover:underline"
                    >
                      Urine Treatment
                    </a>
                  </div>
                  <div className="flex items-center gap-2 text-gray-800">
                    <span className="text-green-600">✓</span>
                    <a
                      href={servicePageUrl('deep-carpet-restoration')}
                      className="hover:text-green-700 hover:underline"
                    >
                      Deep Carpet Restoration
                    </a>
                  </div>
                  <div className="flex items-center gap-2 text-gray-800">
                    <span className="text-green-600">✓</span>
                    <a
                      href={servicePageUrl('fabric-furniture-cleaning')}
                      className="hover:text-green-700 hover:underline"
                    >
                      Upholstery Cleaning
                    </a>
                  </div>
                  <div className="flex items-center gap-2 text-gray-800">
                    <span className="text-green-600">✓</span>
                    <a
                      href={servicePageUrl('tile-grout-cleaning')}
                      className="hover:text-green-700 hover:underline"
                    >
                      Tile & Grout Cleaning
                    </a>
                  </div>
                  <div className="flex items-center gap-2 text-gray-800">
                    <span className="text-green-600">✓</span>
                    <a
                      href={servicePageUrl(null)}
                      className="hover:text-green-700 hover:underline"
                    >
                      Commercial Services
                    </a>
                  </div>
                </div>
              </div>
            </div>
          </Card>

          {/* Recent work in the same city — server-rendered links so Google
              can crawl job-to-job instead of relying on the sitemap alone. */}
          {relatedJobs.length > 0 && (
            <Card className="mt-8 bg-white p-6 md:p-8">
              <h2 className="mb-4 text-xl font-semibold text-gray-900">
                More Recent Work in {cityDisplay}
              </h2>
              <ul className="space-y-3">
                {relatedJobs.map((r) => {
                  const rService = getServiceName(r)
                  const rDate = publicJobDate(r.invoice, r.published_at)
                  return (
                    <li key={r.id}>
                      <a
                        href={buildJobUrl(r.city ?? 'Colorado', r.slug)}
                        className="text-green-700 hover:underline"
                      >
                        {rService} in {r.city}
                        {rDate.date ? ` — ${rDate.label} ${rDate.date}` : ''}
                      </a>
                    </li>
                  )
                })}
              </ul>
            </Card>
          )}

          {/* Back to Map */}
          <div className="mt-8 text-center">
            <Button variant="outline" asChild>
              <Link href="/">← Back to Work Map</Link>
            </Button>
          </div>
        </main>

        {/* Footer */}
        <footer className="mt-16 border-t bg-white">
          <div className="container mx-auto px-4 py-8 text-center text-gray-600">
            <p className="mb-2">
              <strong>Sasquatch Carpet Cleaning</strong> - Professional cleaning
              services in Colorado
            </p>
            <p className="text-sm">
              © {new Date().getFullYear()} Sasquatch Carpet Cleaning. All rights
              reserved.
            </p>
          </div>
        </footer>
      </div>
    </>
  )
}
