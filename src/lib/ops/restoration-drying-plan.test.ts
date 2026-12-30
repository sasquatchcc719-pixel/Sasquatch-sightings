import { describe, expect, it } from 'vitest'
import {
  airMoversByWallLength,
  buildDryingPlan,
  DEHU_FACTORS,
} from './restoration-drying-plan'

/**
 * Numbers here come from the published standard, not from judgement:
 *  - ANSI/IICRC S500-2021 §12.5.3 (air movers)
 *  - IICRC Initial Dehumidification Factors and Formulas, Imperial rev 3.1.22
 */

describe('IICRC dehumidification factor chart', () => {
  it('matches the published chart exactly', () => {
    expect(DEHU_FACTORS.conventional).toEqual({ 1: 100, 2: 40, 3: 30, 4: null })
    expect(DEHU_FACTORS.lgr).toEqual({ 1: 100, 2: 50, 3: 40, 4: 40 })
    expect(DEHU_FACTORS.desiccant).toEqual({ 1: 1, 2: 2, 3: 3, 4: 3 })
  })
})

describe('dehumidification sizing', () => {
  const room = [{ floorSqft: 500, affectedSqft: 500, ceilingHeightFt: 8 }] // 4,000 cu ft

  it('applies the class factor: 4,000 cu ft Class 2 LGR needs 80 PPD', () => {
    const plan = buildDryingPlan(room, { lossClass: 2, dehuType: 'lgr' })
    expect(plan.totalCubicFt).toBe(4000)
    expect(plan.dehuFactor).toBe(50)
    expect(plan.dehumidifierPintsPerDay).toBe(80)
  })

  it('needs far less on a Class 1 loss and far more on a Class 3', () => {
    expect(buildDryingPlan(room, { lossClass: 1 }).dehumidifierPintsPerDay).toBe(40)
    expect(buildDryingPlan(room, { lossClass: 3 }).dehumidifierPintsPerDay).toBe(100)
  })

  it('picks the small unit only when it can carry the whole load', () => {
    // Class 1: 40 PPD fits the 70-PPD unit.
    expect(buildDryingPlan(room, { lossClass: 1 }).suggestedDehu).toBe('DHM>')
    // Class 3: 100 PPD does not, so step up rather than stack small units.
    const classThree = buildDryingPlan(room, { lossClass: 3 })
    expect(classThree.suggestedDehu).toBe('DHM>>')
    expect(classThree.dehuCount).toBe(1)
  })

  it('adds units when one large dehumidifier cannot cover the load', () => {
    const big = buildDryingPlan([{ floorSqft: 3000, affectedSqft: 3000, ceilingHeightFt: 9 }], {
      lossClass: 3,
    })
    // 27,000 cu ft / 40 = 675 PPD; 675 / 110 = 7 units.
    expect(big.dehumidifierPintsPerDay).toBe(675)
    expect(big.dehuCount).toBe(7)
  })

  it('reports Class 4 conventional as unavailable rather than guessing', () => {
    const plan = buildDryingPlan(room, { lossClass: 4, dehuType: 'conventional' })
    expect(plan.dehuFactor).toBeNull()
    expect(plan.dehumidifierPintsPerDay).toBeNull()
    expect(plan.dehuCount).toBe(0)
  })

  it('sizes desiccant in CFM by air changes per hour', () => {
    // 4,000 cu ft x 2 ACH / 60 = 133.3 -> 134 CFM
    const plan = buildDryingPlan(room, { lossClass: 2, dehuType: 'desiccant' })
    expect(plan.desiccantCfm).toBe(134)
    expect(plan.dehumidifierPintsPerDay).toBeNull()
  })
})

describe('volume-based air mover estimates', () => {
  it('uses the selected volume allowance for each room', () => {
    const rooms = [{ floorSqft: 187.7, ceilingHeightFt: 8 }]
    expect(buildDryingPlan(rooms, { density: 'open' }).airMovers).toBe(3)
    expect(buildDryingPlan(rooms).airMovers).toBe(4)
    expect(buildDryingPlan(rooms, { density: 'dense' }).cubicFtPerMover).toBe(400)
  })

  it('responds to ceiling height and rounds up only above each threshold', () => {
    const estimate = (ceilingHeightFt: number) =>
      buildDryingPlan([{ floorSqft: 120, ceilingHeightFt }]).airMovers
    expect(estimate(8)).toBe(2)
    expect(estimate(8.1)).toBe(3)
    expect(estimate(16)).toBe(4)
  })

  it('counts the same air volume equally across different room proportions', () => {
    const plan = buildDryingPlan([
      { floorSqft: 180, ceilingHeightFt: 8 },
      { floorSqft: 120, ceilingHeightFt: 12 },
    ])
    expect(plan.perArea.map(room => room.total)).toEqual([3, 3])
  })

  it('rounds up per room so two small rooms each get a mover', () => {
    const plan = buildDryingPlan([
      { floorSqft: 20, ceilingHeightFt: 8 },
      { floorSqft: 25, ceilingHeightFt: 8 },
    ])
    expect(plan.airMovers).toBe(2)
  })

  it('keeps rooms with missing footprints visible without sizing from wet surfaces', () => {
    const plan = buildDryingPlan([
      { floorSqft: Number.NaN, ceilingHeightFt: 8, affectedSqft: 120 },
      { floorSqft: -50, ceilingHeightFt: 8, affectedWallCeilingSqft: 200 },
      { floorSqft: null, ceilingHeightFt: 8 },
    ])
    expect(plan.perArea).toHaveLength(3)
    expect(plan.airMovers).toBe(0)
    expect(plan.dehuCount).toBe(0)
    expect(plan.dehumidifierPintsPerDay).toBeNull()
  })
})

describe('the lower-wall alternative', () => {
  it('uses one air mover per 14 affected linear feet of wall', () => {
    expect(airMoversByWallLength(70)).toBe(5)
    expect(airMoversByWallLength(14)).toBe(1)
    expect(airMoversByWallLength(15)).toBe(2)
    expect(airMoversByWallLength(0)).toBe(0)
  })
})

describe('drying chamber volume and wet measurements', () => {
  it('sizes both equipment types for the full rooms and tracks affected floor separately', () => {
    const plan = buildDryingPlan([
      { name: 'Bedroom', floorSqft: 202.5, affectedSqft: 12, ceilingHeightFt: 8 },
      { name: 'Bath', floorSqft: 88, affectedSqft: 88, ceilingHeightFt: 8 },
    ], { lossClass: 2 })
    expect(plan).toMatchObject({
      totalFloorSqft: 290.5, totalAffectedSqft: 100, totalCubicFt: 2324,
      airMovers: 6, dehumidifierPintsPerDay: 47, dehuCount: 1, suggestedDehu: 'DHM>',
    })
    expect(plan.perArea.map(a => a.cubicFt)).toEqual([1620, 704])
  })

  it('uses each height independently and includes rooms with only wet walls', () => {
    const plan = buildDryingPlan([
      { floorSqft: 120, ceilingHeightFt: 10, affectedSqft: 0, affectedWallCeilingSqft: 60 },
      { floorSqft: 225, ceilingHeightFt: 8, affectedSqft: 35 },
      { floorSqft: 100, ceilingHeightFt: 8, affectedSqft: null },
    ])
    expect(plan.totalCubicFt).toBe(3800)
    expect(plan.totalAffectedSqft).toBe(35)
    expect(plan.perArea.map(a => a.total)).toEqual([3, 4, 2])
    expect(plan.suggestedDehu).toBe('DHM>>')
  })

  it('never substitutes wet area for a missing floor measurement', () => {
    const plan = buildDryingPlan([
      { floorSqft: 187.7, affectedSqft: 12, ceilingHeightFt: 8 },
      { floorSqft: null, affectedSqft: 88, ceilingHeightFt: 8 },
    ])
    expect(plan.totalCubicFt).toBe(1501.6)
    expect(plan.totalAffectedSqft).toBe(100)
    expect(plan.perArea[1]).toMatchObject({ missingFloor: true, cubicFt: 0 })
  })

  it('suggests equipment only for the measured portion of a partial plan', () => {
    const plan = buildDryingPlan([
      { floorSqft: 80, ceilingHeightFt: 8 },
      { floorSqft: null, affectedSqft: 1000, ceilingHeightFt: 8 },
    ])
    expect(plan.perArea.map(room => room.total)).toEqual([2, 0])
    expect(plan.dehumidifierPintsPerDay).toBe(13)
  })

  it('uses the same total volume for dehumidification across density presets', () => {
    const rooms = [{ floorSqft: 202.5, ceilingHeightFt: 8 }]
    const open = buildDryingPlan(rooms, { density: 'open' })
    const dense = buildDryingPlan(rooms, { density: 'dense' })
    expect([open.airMovers, dense.airMovers]).toEqual([3, 5])
    expect(open.dehumidifierPintsPerDay).toBe(33)
    expect(dense.dehumidifierPintsPerDay).toBe(33)
  })

  it('changes the dehumidifier target independently of the fan count', () => {
    const rooms = [{ floorSqft: 200, ceilingHeightFt: 8 }]
    expect(buildDryingPlan(rooms, { lossClass: 1 })).toMatchObject({
      airMovers: 4, dehumidifierPintsPerDay: 16,
    })
    expect(buildDryingPlan(rooms, { lossClass: 3 })).toMatchObject({
      airMovers: 4, dehumidifierPintsPerDay: 40,
    })
  })

  it('keeps both suggestions independent of wet floor, walls and insets', () => {
    for (const wet of [0, 12, 88, 999, null]) {
      const plan = buildDryingPlan([
        { floorSqft: 187.7, affectedSqft: wet, ceilingHeightFt: 8 },
        { floorSqft: 80, affectedSqft: wet, affectedWallCeilingSqft: wet, insetsOffsets: wet, ceilingHeightFt: 8 },
      ])
      expect(plan).toMatchObject({
        totalCubicFt: 2141.6,
        airMovers: 6,
        dehumidifierPintsPerDay: 43,
        dehuCount: 1,
        suggestedDehu: 'DHM>',
      })
      expect(plan.perArea.map(room => room.total)).toEqual([4, 2])
    }
  })

  it('flags a missing height and uses the standard 8 ft ceiling', () => {
    const plan = buildDryingPlan([{ floorSqft: 100, affectedSqft: 30, ceilingHeightFt: null }])
    expect(plan.totalCubicFt).toBe(800)
    expect(plan.perArea[0]).toMatchObject({ missingFloor: false, assumedHeight: true })
  })
})
