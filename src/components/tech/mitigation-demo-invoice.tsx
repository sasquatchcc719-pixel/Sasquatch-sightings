'use client'

import { Droplets, Printer, RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { restorationTotals } from '@/lib/ops/restoration-balance'
import { useTechSuggestionSettings } from './tech-suggestions'

const sampleLines = [
  {
    label: 'Emergency response and setup',
    unit: 'visit',
    quantity: 1,
    rate: 250,
  },
  { label: 'Water extraction', unit: 'room', quantity: 2, rate: 180 },
  { label: 'Moisture monitoring', unit: 'visit', quantity: 2, rate: 95 },
  { label: 'Air movers', unit: 'unit-day', quantity: 12, rate: 28 },
  { label: 'LGR dehumidifier', unit: 'unit-day', quantity: 3, rate: 105 },
]

const sampleQuantities = sampleLines.map((line) => String(line.quantity))
const money = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
})
const sampleDepositCents = 25000

function demoNumber(value: string, maximum: number) {
  return Math.min(maximum, Math.max(0, Number(value) || 0))
}

export function MitigationDemoInvoice() {
  const { demo_unit_prices: showRates } = useTechSuggestionSettings()
  const [quantities, setQuantities] = useState(sampleQuantities)
  const [discount, setDiscount] = useState('80')

  const lineTotals = sampleLines.map((line, index) =>
    Math.round(demoNumber(quantities[index], 1000) * line.rate * 100),
  )
  const gross = lineTotals.reduce((sum, cents) => sum + cents, 0) / 100
  const totals = restorationTotals(
    {
      invoice_id: null,
      deductible_credit: 125,
      discount_amount: demoNumber(discount, 100000),
    },
    null,
    gross,
    [{ amount_cents: sampleDepositCents }],
  )

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <p className="max-w-sm text-sm text-slate-300">
          Try the quantities and discount. Changes stay on this screen.
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              setQuantities(sampleQuantities)
              setDiscount('80')
            }}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-sm hover:bg-slate-800"
          >
            <RotateCcw aria-hidden="true" size={15} />
            Reset
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-sm hover:bg-slate-800"
          >
            <Printer aria-hidden="true" size={15} />
            Print demo
          </button>
        </div>
      </div>

      <article className="overflow-hidden rounded-2xl border border-slate-700 bg-white text-slate-950 print:overflow-visible print:rounded-none print:border-0">
        <header className="flex flex-wrap items-start justify-between gap-4 bg-emerald-950 px-5 py-6 text-white sm:px-7 print:bg-white print:py-3 print:text-black">
          <div>
            <p className="mb-2 text-sm font-medium">
              Sasquatch Carpet Cleaning
            </p>
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
              Water mitigation invoice
            </h1>
            <p className="mt-1 text-sm text-emerald-200 print:text-slate-700">
              Demo WM-DEMO-001 · No payment due
            </p>
          </div>
          <Droplets
            aria-hidden="true"
            className="size-7 text-emerald-300 print:hidden"
          />
        </header>

        <div className="px-5 py-5 sm:px-7 print:py-2">
          <div className="mb-6 flex flex-wrap justify-between gap-3 border-b border-slate-200 pb-4 text-sm print:mb-3 print:pb-2">
            <div>
              <p className="font-medium">Sample customer</p>
              <p className="text-slate-600">Basement supply-line leak</p>
            </div>
            <div>
              <p className="font-medium">Service period</p>
              <p className="text-slate-600">December 14–17, 2026</p>
            </div>
          </div>

          <table className="w-full text-left text-sm">
            <caption className="sr-only">
              Sample water mitigation charges
            </caption>
            <thead className="border-b border-slate-200 text-xs text-slate-600">
              <tr>
                <th scope="col" className="pr-1 pb-2 font-medium">
                  Service
                </th>
                <th scope="col" className="pb-2 pl-1 font-medium">
                  Qty
                </th>
                {showRates && (
                  <th
                    scope="col"
                    className="hidden pb-2 pl-1 text-right font-medium sm:table-cell print:table-cell"
                  >
                    Unit price
                  </th>
                )}
                <th scope="col" className="pb-2 pl-1 text-right font-medium">
                  Amount
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {sampleLines.map((line, index) => (
                <tr key={line.label}>
                  <th scope="row" className="py-3 pr-1 font-medium print:py-1">
                    {line.label}
                    <span className="block text-xs font-normal text-slate-500">
                      per {line.unit}
                      {showRates && (
                        <span className="sm:hidden print:hidden">
                          {' '}
                          · {money.format(line.rate)}
                        </span>
                      )}
                    </span>
                  </th>
                  <td className="py-3 pl-1 print:py-1">
                    <input
                      type="number"
                      min="0"
                      max="1000"
                      step="any"
                      aria-label={`${line.label} quantity`}
                      className="w-14 rounded-md border border-slate-300 px-2 py-1.5 text-base scheme-light sm:w-20 print:hidden"
                      value={quantities[index]}
                      onChange={(event) => {
                        const value = event.target.value
                        setQuantities((previous) =>
                          previous.map((quantity, current) =>
                            index === current
                              ? value === ''
                                ? ''
                                : String(demoNumber(value, 1000))
                              : quantity,
                          ),
                        )
                      }}
                    />
                    <span className="hidden print:inline">
                      {quantities[index] || '0'}
                    </span>
                  </td>
                  {showRates && (
                    <td className="hidden py-3 pl-1 text-right tabular-nums sm:table-cell print:table-cell print:py-1">
                      {money.format(line.rate)}
                    </td>
                  )}
                  <td className="py-3 pl-1 text-right font-medium tabular-nums print:py-1">
                    {money.format(lineTotals[index] / 100)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="mt-5 grid gap-5 border-t border-slate-200 pt-5 sm:grid-cols-2 print:mt-3 print:break-inside-avoid print:pt-2">
            <label className="grid content-start gap-1 text-sm font-medium print:hidden">
              Additional discount
              <input
                type="number"
                min="0"
                max="100000"
                step="0.01"
                className="w-28 rounded-md border border-slate-300 px-2 py-1.5 text-base scheme-light"
                value={discount}
                onChange={(event) => {
                  const value = event.target.value
                  setDiscount(
                    value === '' ? '' : String(demoNumber(value, 100000)),
                  )
                }}
              />
            </label>
            <dl
              aria-label="Demo invoice totals"
              className="grid gap-2 text-sm tabular-nums"
            >
              <div className="flex justify-between gap-2">
                <dt>Subtotal</dt>
                <dd>{money.format(totals.gross)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>Deductible credit</dt>
                <dd>{money.format(-totals.deductibleCredit || 0)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>Additional discount</dt>
                <dd>{money.format(-totals.discountAmount || 0)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>Sample deposit</dt>
                <dd>{money.format(-totals.paidCents / 100)}</dd>
              </div>
              <div
                className="flex justify-between gap-2 border-t border-slate-200 pt-3 text-base font-semibold"
                aria-live="polite"
              >
                <dt>
                  {totals.balanceCents < 0
                    ? 'Sample credit balance'
                    : 'Sample balance'}
                </dt>
                <dd>{money.format(Math.abs(totals.balanceCents) / 100)}</dd>
              </div>
            </dl>
          </div>
        </div>
      </article>
    </div>
  )
}
