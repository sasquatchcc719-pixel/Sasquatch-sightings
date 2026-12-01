'use client'

import { useState, useEffect, useCallback } from 'react'
import { useSearchParams } from 'next/navigation'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import * as z from 'zod'
import { createClient } from '@/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { JobFieldNotes } from '@/components/admin/job-field-notes'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Camera,
  Upload,
  MapPin,
  Loader2,
  ChevronDown,
  ChevronUp,
  Sparkles,
  DollarSign,
  Clock,
} from 'lucide-react'
import {
  extractExifGps,
  compressImage,
  getCurrentLocation,
  type GpsCoordinates,
} from '@/lib/image-utils'

// Form validation schema - using z.any() with runtime checks to avoid SSR FileList error
const uploadFormSchema = z.object({
  // Image validation is handled in onSubmit — compressedFile covers both
  // the file input path and the preloaded combiner path
  image: z.any(),
  serviceId: z.string().min(1, 'Service type is required'),
  description: z
    .string()
    .min(10, 'Description is required (minimum 10 characters)'),
})

type UploadFormData = z.infer<typeof uploadFormSchema>

type Service = {
  id: string
  name: string
  slug: string
}

export function UploadForm({
  preloadedImageDataUrl,
}: {
  preloadedImageDataUrl?: string | null
}) {
  const [services, setServices] = useState<Service[]>([])
  const [isLoadingServices, setIsLoadingServices] = useState(true)
  const [imagePreview, setImagePreview] = useState<string | null>(null)
  const [gpsCoordinates, setGpsCoordinates] = useState<GpsCoordinates | null>(
    null,
  )
  const [gpsSource, setGpsSource] = useState<'exif' | 'device' | 'none' | null>(
    null,
  )
  const [compressedFile, setCompressedFile] = useState<File | null>(null)
  const [isProcessingImage, setIsProcessingImage] = useState(false)
  const [isGettingLocation, setIsGettingLocation] = useState(false)
  const [isUploading, setIsUploading] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [uploadSuccess, setUploadSuccess] = useState(false)
  const [showManualGps, setShowManualGps] = useState(false)
  const [manualCoords, setManualCoords] = useState<string>('')
  const [manualGpsError, setManualGpsError] = useState<string | null>(null)
  const [isGeneratingDescription, setIsGeneratingDescription] = useState(false)
  const [originalNotes, setOriginalNotes] = useState('')
  const [notesBusy, setNotesBusy] = useState(false)
  const [generationError, setGenerationError] = useState<string | null>(null)
  const [invoiceAmount, setInvoiceAmount] = useState('')
  const [hoursWorked, setHoursWorked] = useState('')

  // Check for query parameters that trigger preloaded data
  const searchParams = useSearchParams()
  const fromCombine = searchParams.get('fromCombine')
  const fromInvoice = searchParams.get('fromInvoice')

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
  } = useForm<UploadFormData>({
    resolver: zodResolver(uploadFormSchema),
  })

  const imageFiles = watch('image')

  // Fetch services from Supabase
  useEffect(() => {
    async function fetchServices() {
      const supabase = createClient()
      const { data, error } = await supabase
        .from('services')
        .select('id, name, slug')
        .order('name')

      if (error) {
        console.error('Error fetching services:', error)
      } else {
        setServices(data || [])
      }
      setIsLoadingServices(false)
    }

    fetchServices()
  }, [])

  // Load combined image passed directly from the Before/After combiner on the same page
  useEffect(() => {
    if (!preloadedImageDataUrl) return
    fetch(preloadedImageDataUrl)
      .then((res) => res.blob())
      .then((blob) => {
        const file = new File([blob], `combined-${Date.now()}.jpg`, {
          type: 'image/jpeg',
        })
        setImagePreview(preloadedImageDataUrl)
        setCompressedFile(file)
        setGpsCoordinates(null)
        setGpsSource('none')
      })
      .catch((err) => console.error('Failed to load combined image:', err))
  }, [preloadedImageDataUrl])

  // Legacy: Check for preloaded image from Before/After tool via sessionStorage (old flow)
  useEffect(() => {
    const preloadedImageData = sessionStorage.getItem('preloadedImage')
    if (preloadedImageData) {
      fetch(preloadedImageData)
        .then((res) => res.blob())
        .then((blob) => {
          const file = new File([blob], `combined-${Date.now()}.jpg`, {
            type: 'image/jpeg',
          })
          setImagePreview(preloadedImageData)
          setCompressedFile(file)
          setGpsCoordinates(null)
          setGpsSource('none')
          sessionStorage.removeItem('preloadedImage')
        })
        .catch((err) => console.error('Failed to load preloaded image:', err))
    }
  }, [fromCombine])

  // Pre-fill invoice fields when navigating from a finished job
  useEffect(() => {
    if (!fromInvoice) return
    const raw = sessionStorage.getItem('preloadedInvoiceData')
    if (!raw) return
    try {
      const data = JSON.parse(raw) as {
        invoiceAmount?: string
        hoursWorked?: string
        description?: string
      }
      if (data.invoiceAmount) setInvoiceAmount(data.invoiceAmount)
      if (data.hoursWorked) setHoursWorked(data.hoursWorked)
      if (data.description) {
        setOriginalNotes(data.description)
        setValue('description', data.description)
      }
      sessionStorage.removeItem('preloadedInvoiceData')
    } catch {
      // ignore malformed data
    }
  }, [fromInvoice, setValue])

  // Process image: Extract EXIF (BEFORE compression), then compress
  useEffect(() => {
    async function processImage() {
      if (!imageFiles || imageFiles.length === 0) {
        setImagePreview(null)
        setGpsCoordinates(null)
        setGpsSource(null)
        setCompressedFile(null)
        return
      }

      setIsProcessingImage(true)
      const file = imageFiles[0]

      try {
        // STEP 1: Extract EXIF GPS data BEFORE compression (per .cursorrules)
        const gps = await extractExifGps(file)
        if (gps) {
          setGpsCoordinates(gps)
          setGpsSource('exif')
        } else {
          setGpsCoordinates(null)
          setGpsSource('none')
        }

        // STEP 2: Compress image AFTER EXIF extraction
        const compressed = await compressImage(file)
        setCompressedFile(compressed)

        // STEP 3: Generate preview from compressed file
        const objectUrl = URL.createObjectURL(compressed)
        setImagePreview(objectUrl)

        // Cleanup function
        return () => URL.revokeObjectURL(objectUrl)
      } catch (error) {
        console.error('Error processing image:', error)
        // Fallback to original file if processing fails
        const objectUrl = URL.createObjectURL(file)
        setImagePreview(objectUrl)
        return () => URL.revokeObjectURL(objectUrl)
      } finally {
        setIsProcessingImage(false)
      }
    }

    processImage()
  }, [imageFiles])

  // Handle "Use Current Location" button click
  const handleUseCurrentLocation = async () => {
    setIsGettingLocation(true)
    try {
      const location = await getCurrentLocation()
      if (location) {
        setGpsCoordinates(location)
        setGpsSource('device')
      } else {
        alert('Unable to get your location. Please check location permissions.')
      }
    } catch (error) {
      console.error('Error getting location:', error)
      alert('Error getting location')
    } finally {
      setIsGettingLocation(false)
    }
  }

  // Handle manual GPS coordinates
  const handleManualGpsApply = () => {
    setManualGpsError(null)

    // Validate input
    if (!manualCoords.trim()) {
      setManualGpsError('Please enter coordinates')
      return
    }

    // Parse comma-separated coordinates (handles both "lat, lng" and "lat,lng")
    const parts = manualCoords.split(',').map((part) => part.trim())

    if (parts.length !== 2) {
      setManualGpsError(
        'Invalid format. Use: latitude, longitude (e.g., 38.9072, -104.8586)',
      )
      return
    }

    const lat = parseFloat(parts[0])
    const lng = parseFloat(parts[1])

    // Check if valid numbers
    if (isNaN(lat) || isNaN(lng)) {
      setManualGpsError('Please enter valid decimal numbers')
      return
    }

    // Validate latitude range (-90 to 90)
    if (lat < -90 || lat > 90) {
      setManualGpsError('Latitude must be between -90 and 90')
      return
    }

    // Validate longitude range (-180 to 180)
    if (lng < -180 || lng > 180) {
      setManualGpsError('Longitude must be between -180 and 180')
      return
    }

    // Set manual coordinates
    setGpsCoordinates({ lat, lng })
    setGpsSource('device') // Use 'device' as source for manual entry
    setManualGpsError(null)
  }

  // Generate AI description (via /api/generate-description, uses OpenAI)
  const handleGenerateDescription = async () => {
    const serviceId = watch('serviceId')
    const currentDescription = originalNotes

    // Validate required fields
    if (!serviceId) {
      setGenerationError('Please select a service type first')
      return
    }

    if (!gpsCoordinates) {
      setGenerationError('Please add location data first')
      return
    }

    setIsGeneratingDescription(true)
    setGenerationError(null)

    try {
      // Get service name
      const selectedService = services.find((s) => s.id === serviceId)
      if (!selectedService) {
        throw new Error('Service not found')
      }

      // Reverse geocode GPS to get actual neighborhood and city
      const geocodeResponse = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=json&lat=${gpsCoordinates.lat}&lon=${gpsCoordinates.lng}`,
        {
          headers: {
            'User-Agent': 'SasquatchJobPinner/1.0',
          },
        },
      )

      let city = 'Colorado Springs'
      let neighborhood = null

      if (geocodeResponse.ok) {
        const geocodeData = await geocodeResponse.json()
        city =
          geocodeData.address?.city ||
          geocodeData.address?.town ||
          geocodeData.address?.village ||
          'Colorado Springs'
        neighborhood =
          geocodeData.address?.neighbourhood || geocodeData.address?.suburb
      }

      // Call API to generate description
      const response = await fetch('/api/generate-description', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          serviceType: selectedService.name,
          city,
          neighborhood,
          notes: currentDescription || '', // Include any existing text as notes
        }),
      })

      const result = await response.json()

      if (!response.ok) {
        throw new Error(result.error || 'Failed to generate description')
      }

      // Set generated description
      setValue('description', result.description)
    } catch (error) {
      console.error('Generate description error:', error)
      setGenerationError(
        error instanceof Error
          ? error.message
          : 'Failed to generate description',
      )
    } finally {
      setIsGeneratingDescription(false)
    }
  }

  const onSubmit = async (data: UploadFormData) => {
    if (notesBusy || isGeneratingDescription) {
      setUploadError('Finish your field note or description before publishing.')
      return
    }
    // Validate GPS coordinates are available
    if (!gpsCoordinates) {
      setUploadError(
        'GPS coordinates are required. Please use current location.',
      )
      return
    }

    // Validate that we have EITHER a file input OR a preloaded compressed file
    const hasFileInput = data.image instanceof FileList && data.image.length > 0
    const hasPreloadedFile = compressedFile !== null

    if (!hasFileInput && !hasPreloadedFile) {
      setUploadError(
        'Image is required. Please select an image or use the Before/After tool.',
      )
      return
    }

    // If we have file input but no compressed file yet, something went wrong
    if (hasFileInput && !compressedFile) {
      setUploadError('Image processing failed. Please try again.')
      return
    }

    setIsUploading(true)
    setUploadError(null)

    try {
      // TypeScript safety: Ensure compressedFile is not null
      if (!compressedFile) {
        throw new Error('No image file available')
      }

      // Prepare form data for upload
      const formData = new FormData()
      formData.append('image', compressedFile)
      formData.append('serviceId', data.serviceId)
      formData.append('gpsLat', gpsCoordinates.lat.toString())
      formData.append('gpsLng', gpsCoordinates.lng.toString())
      formData.append('description', data.description)
      formData.append('rawVoiceInput', originalNotes)

      // Add optional revenue tracking fields
      if (invoiceAmount) {
        formData.append('invoiceAmount', invoiceAmount)
      }
      if (hoursWorked) {
        formData.append('hoursWorked', hoursWorked)
      }

      // Send to API
      const response = await fetch('/api/upload', {
        method: 'POST',
        body: formData,
      })

      const result = await response.json()

      if (!response.ok) {
        throw new Error(result.error || 'Upload failed')
      }

      // Success!
      setUploadSuccess(true)
      console.log('Job published successfully:', result.job)

      // Redirect to homepage to see the published job on the map
      setTimeout(() => {
        window.location.href = '/'
      }, 2000)
    } catch (error) {
      console.error('Upload error:', error)
      setUploadError(
        error instanceof Error ? error.message : 'Failed to upload job',
      )
    } finally {
      setIsUploading(false)
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
      {/* Image Capture */}
      <div className="space-y-2">
        <Label htmlFor="image">
          <Camera className="mr-2 inline-block h-4 w-4" />
          Job Photo
        </Label>

        {/* If a combined image is preloaded, show it instead of the file input */}
        {imagePreview ? (
          <div className="space-y-3">
            <img
              src={imagePreview}
              alt="Preview"
              className="w-full rounded-lg border"
            />
            <button
              type="button"
              className="text-muted-foreground text-xs underline"
              onClick={() => {
                setImagePreview(null)
                setCompressedFile(null)
                setGpsCoordinates(null)
                setGpsSource(null)
              }}
            >
              Clear and choose a different photo
            </button>
          </div>
        ) : (
          <>
            <Input
              id="image"
              type="file"
              accept="image/*"
              {...register('image')}
              className="cursor-pointer file:cursor-pointer"
              disabled={isProcessingImage}
            />
            {errors.image && (
              <p className="text-destructive text-sm">
                {String(errors.image.message)}
              </p>
            )}
            {isProcessingImage && (
              <div className="text-muted-foreground flex items-center gap-2 text-sm">
                <Loader2 className="h-4 w-4 animate-spin" />
                Processing image (extracting GPS, compressing)...
              </div>
            )}
          </>
        )}

        {/* GPS + manual override — only show when image is loaded */}
        {imagePreview && (
          <div className="space-y-3">
            {/* GPS Status Indicator */}
            <div className="bg-muted/50 flex items-center justify-between rounded-md border p-3">
              <div className="flex items-center gap-2">
                <MapPin className="h-4 w-4" />
                <span className="text-sm font-medium">
                  {gpsSource === 'exif' && 'GPS: Found in photo'}
                  {gpsSource === 'device' && 'GPS: Using device location'}
                  {gpsSource === 'none' && 'GPS: Not available'}
                </span>
              </div>

              {/* Show "Use Current Location" button if no GPS */}
              {gpsSource === 'none' && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleUseCurrentLocation}
                  disabled={isGettingLocation}
                >
                  {isGettingLocation ? (
                    <>
                      <Loader2 className="mr-2 h-3 w-3 animate-spin" />
                      Getting...
                    </>
                  ) : (
                    <>
                      <MapPin className="mr-2 h-3 w-3" />
                      Use Current Location
                    </>
                  )}
                </Button>
              )}
            </div>

            {/* Show GPS coordinates for debugging */}
            {gpsCoordinates && (
              <p className="text-muted-foreground text-xs">
                Coordinates: {gpsCoordinates.lat.toFixed(6)},{' '}
                {gpsCoordinates.lng.toFixed(6)}
              </p>
            )}

            {/* Manual GPS Override Section */}
            <div className="mt-3 space-y-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setShowManualGps(!showManualGps)}
                className="flex w-full items-center justify-between p-2 text-sm"
              >
                <span className="font-medium">Manual Location Override</span>
                {showManualGps ? (
                  <ChevronUp className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </Button>

              {showManualGps && (
                <div className="bg-muted/30 space-y-3 rounded-md border p-3">
                  <div className="space-y-2">
                    <Label htmlFor="manualCoords" className="text-sm">
                      Manual Coordinates
                    </Label>
                    <Input
                      id="manualCoords"
                      type="text"
                      placeholder="Paste from Google Maps (e.g., 38.9072, -104.8586)"
                      value={manualCoords}
                      onChange={(e) => setManualCoords(e.target.value)}
                    />
                    <p className="text-muted-foreground text-xs">
                      Format: latitude, longitude
                    </p>
                  </div>

                  {manualGpsError && (
                    <p className="text-destructive text-xs">{manualGpsError}</p>
                  )}

                  <Button
                    type="button"
                    size="sm"
                    onClick={handleManualGpsApply}
                    className="w-full"
                  >
                    Apply Manual Coordinates
                  </Button>

                  <p className="text-muted-foreground text-xs">
                    Need help?{' '}
                    <a
                      href="https://www.google.com/maps"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-blue-600 hover:underline"
                    >
                      Get coordinates from Google Maps
                    </a>
                  </p>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Service Type Dropdown */}
      <div className="space-y-2">
        <Label htmlFor="service">Service Type</Label>
        <Select
          onValueChange={(value) => setValue('serviceId', value)}
          disabled={isLoadingServices}
        >
          <SelectTrigger id="service">
            <SelectValue
              placeholder={
                isLoadingServices ? 'Loading services...' : 'Select a service'
              }
            />
          </SelectTrigger>
          <SelectContent>
            {services.map((service) => (
              <SelectItem key={service.id} value={service.id}>
                {service.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {errors.serviceId && (
          <p className="text-destructive text-sm">{errors.serviceId.message}</p>
        )}
      </div>

      <JobFieldNotes
        value={originalNotes}
        onChange={setOriginalNotes}
        onBusyChange={setNotesBusy}
        disabled={isGeneratingDescription || isUploading || uploadSuccess}
      />

      {/* Description Field */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label htmlFor="description">Public description *</Label>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleGenerateDescription}
            disabled={isGeneratingDescription || notesBusy || isUploading || !watch('serviceId')}
          >
            {isGeneratingDescription ? (
              <>
                <Loader2 className="mr-2 h-3 w-3 animate-spin" />
                Generating...
              </>
            ) : (
              <>
                <Sparkles className="mr-2 h-3 w-3" />
                Generate with AI
              </>
            )}
          </Button>
        </div>
        <Textarea
          id="description"
          placeholder="Describe the work completed, challenges overcome, and results achieved..."
          rows={6}
          {...register('description')}
        />
        {errors.description && (
          <p className="text-destructive text-sm">
            {errors.description.message}
          </p>
        )}
        {generationError && (
          <p className="text-destructive text-sm">{generationError}</p>
        )}
        <p className="text-muted-foreground text-xs">
          This description will appear on the public job page. Use AI to
          generate a professional description, then edit as needed.
        </p>
      </div>

      {/* Revenue Tracking Fields (Optional) */}
      <div className="space-y-2">
        <Label className="text-sm font-medium">
          Revenue Tracking (Optional)
        </Label>
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-1">
            <Label
              htmlFor="invoiceAmount"
              className="text-muted-foreground text-xs"
            >
              <DollarSign className="mr-1 inline-block h-3 w-3" />
              Invoice Amount
            </Label>
            <Input
              id="invoiceAmount"
              type="number"
              step="0.01"
              min="0"
              value={invoiceAmount}
              onChange={(e) => setInvoiceAmount(e.target.value)}
              placeholder="0.00"
              className="font-mono"
            />
          </div>
          <div className="space-y-1">
            <Label
              htmlFor="hoursWorked"
              className="text-muted-foreground text-xs"
            >
              <Clock className="mr-1 inline-block h-3 w-3" />
              Hours Worked
            </Label>
            <Input
              id="hoursWorked"
              type="number"
              step="0.25"
              min="0"
              value={hoursWorked}
              onChange={(e) => setHoursWorked(e.target.value)}
              placeholder="0.0"
              className="font-mono"
            />
          </div>
        </div>
        <p className="text-muted-foreground text-xs">
          Track revenue and time for your statistics dashboard
        </p>
      </div>

      {/* Error Message */}
      {uploadError && (
        <div className="bg-destructive/10 text-destructive rounded-md p-3 text-sm">
          {uploadError}
        </div>
      )}

      {/* Success Message */}
      {uploadSuccess && (
        <div className="rounded-md bg-green-500/10 p-3 text-sm text-green-700 dark:text-green-400">
          ✓ Job published successfully! Redirecting to map...
        </div>
      )}

      {/* Submit Button */}
      <Button
        type="submit"
        className="w-full"
        size="lg"
        disabled={isUploading || uploadSuccess || notesBusy || isGeneratingDescription}
      >
        {isUploading ? (
          <>
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Publishing...
          </>
        ) : (
          <>
            <Upload className="mr-2 h-4 w-4" />
            Publish Job
          </>
        )}
      </Button>
    </form>
  )
}
