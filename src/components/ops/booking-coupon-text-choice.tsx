import { useId } from 'react'
import {
  couponTextDisclosure,
  couponTextNo,
  couponTextQuestion,
  couponTextYes,
  type BookingCouponTextChoice,
} from '@/lib/ops/booking-coupon-texts'

export function BookingCouponTextPreference({
  value,
  onChange,
  dark = false,
}: {
  value: BookingCouponTextChoice | null
  onChange: (choice: BookingCouponTextChoice) => void
  dark?: boolean
}) {
  const id = useId()
  return (
    <fieldset
      aria-describedby={id}
      className={`rounded-xl border px-3 py-2.5 ${dark ? 'border-white/20 text-white' : 'border-gray-200 text-gray-900'}`}
    >
      <legend className="px-1 text-sm font-semibold">Coupons by text</legend>
      <p className="text-xs">{couponTextQuestion}</p>
      <div className="mt-2 space-y-2">
        {(['yes', 'no'] as const).map((choice) => (
          <label
            key={choice}
            className="flex cursor-pointer items-center gap-2 text-sm"
          >
            <input
              type="radio"
              name={id}
              value={choice}
              checked={value === choice}
              onChange={() => onChange(choice)}
              className="h-4 w-4 shrink-0 accent-green-600"
              required
            />
            {choice === 'yes' ? couponTextYes : couponTextNo}
          </label>
        ))}
      </div>
      <p
        id={id}
        className={`mt-2 text-xs leading-relaxed ${dark ? 'text-white/70' : 'text-gray-600'}`}
      >
        {couponTextDisclosure}{' '}
        <a
          className="underline"
          href="https://www.sasquatchcarpet.com/privacy"
          target="_blank"
          rel="noopener noreferrer"
        >
          Privacy Policy
        </a>
        {' · '}
        <a
          className="underline"
          href="https://www.sasquatchcarpet.com/terms"
          target="_blank"
          rel="noopener noreferrer"
        >
          Terms of Service
        </a>
      </p>
    </fieldset>
  )
}
