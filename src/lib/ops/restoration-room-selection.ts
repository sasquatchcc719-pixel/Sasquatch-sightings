import { z } from 'zod'

export const roomSelection = z.array(z.uuid()).min(1).nullable().optional()
