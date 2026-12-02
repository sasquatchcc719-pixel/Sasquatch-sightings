import test from 'node:test'
import assert from 'node:assert/strict'
import { summarizeCityBookings, latestFalconPairs, compareFalconPair, loadCityBookings, loadFalconTrends } from '../src/lib/seo/local-reporting.mjs'

const periods = { previous: {start:'2026-11-16',end:'2026-11-22'}, current:{start:'2026-11-23',end:'2026-11-29'} }
const now = new Date('2026-12-01T22:00:00Z')
const booking = (id, extra={}) => ({ id, created_at:'2026-11-23T07:00:00Z', appointment_date:'2026-11-23',
  kind:'service', status:'booked', lead_source_key:'google_search', ad_click_id:null, ad_click_type:null,
  ops_customers:{is_internal:false}, ops_service_addresses:{city:'Monument'}, ...extra })
test('weekly city cohorts use Mountain boundaries and recorded attribution; completed work is separate', () => {
  const rows = [booking('a'),booking('a'),booking('b',{ad_click_type:'gclid'}),booking('c',{lead_source_key:'google_lsa'}),
    booking('d',{status:'cancelled'}),booking('e',{ops_customers:{is_internal:true}}),booking('f',{ops_customers:null}),
    booking('g',{created_at:'2026-11-23T06:59:59Z'}),booking('h',{created_at:'2026-11-30T07:00:00Z'}),
    booking('i',{kind:'estimate'}),booking('j',{ops_service_addresses:null,lead_source_key:null})]
  const r = summarizeCityBookings(rows,[booking('z',{status:'completed',created_at:'2026-10-01T00:00:00Z'})],periods)
  assert.equal(r.previous.total.total,1)
  assert.deepEqual(r.current.total,{total:4,googleNoClick:1,googleClick:1,lsa:1,other:0,unknown:1,completed:1})
  assert.equal(r.current.missingCustomer,1)
  assert.equal(r.current.towns.find(t=>t.city==='Monument').completed,1)
  assert.equal(r.current.towns.find(t=>t.city==='Unknown').unknown,1)
})
const scan = (id, date, extra={}) => ({id,report_key:id,place_id:'fixture',keyword:'carpet cleaner',platform:'google',
  grid_size:3,radius:5,measurement:'mi',center_lat:39,center_lng:-104,arp:6.6,solv:28.57,points_total:9,
  scanned_at:date,...extra})
const current=scan('new','2026-11-30T12:00:00Z'), prior=scan('old','2026-11-23T12:00:00Z')
const grid=Array.from({length:9},(_,i)=>({lat:39+Math.floor(i/3)*0.01,lng:-104+(i%3)*0.01,rank:i===8?null:3}))
test('only equal method and exact complete unique coordinate sets are comparable',()=>{
  assert.equal(compareFalconPair([current,prior],{new:grid,old:[...grid].reverse()},now),'measured')
  assert.equal(compareFalconPair([current,prior],{new:grid.slice(1),old:grid},now),'partial')
  assert.equal(compareFalconPair([current,prior],{new:[...grid.slice(1),grid[1]],old:grid},now),'partial')
  assert.equal(compareFalconPair([current,prior],{new:grid.map((p,i)=>i? p:{...p,lng:p.lng+0.01}),old:grid},now),'partial')
  assert.equal(compareFalconPair([current,{...prior,keyword:'different'}],{new:grid,old:grid},now),'unavailable')
  assert.equal(compareFalconPair([current,prior],{new:grid,old:grid},new Date('2026-12-10T12:00:00Z')),'stale')
  assert.equal(compareFalconPair([current,{...prior,scanned_at:current.scanned_at}],{new:grid,old:grid},now),'unavailable')
})
test('latest attempts remain in each exact series, including incomplete latest',()=>{
  const pairs=latestFalconPairs([prior,current,scan('older','2026-11-16T12:00:00Z'),scan('other','2026-11-30T12:00:00Z',{radius:8})])
  assert.equal(pairs.length,2)
  assert.deepEqual(pairs.find(p=>p.length===2).map(s=>s.id),['new','old'])
})
test('read-only loaders preserve source errors and return expected aggregate values',async()=>{
  const calls=[]
  const db={from(table){calls.push(table);const filters={};const q={
    select(){return q},eq(k,v){filters[k]=v;return q},gte(){return q},lt(){return q},lte(){return q},order(){return q},
    range(){return Promise.resolve({data:table==='ops_appointments'?(filters.status==='completed'?[]:[booking('a')]):
      table==='local_falcon_scans'?[current,prior]:grid,error:null})}
  };return q}}
  const b=await loadCityBookings(db,now,periods)
  const f=await loadFalconTrends(db,now)
  assert.equal(b.state,'measured');assert.match(b.summary,/0 → 1 new bookings/)
  assert.equal(f.state,'measured');assert.match(f.summary,/1 complete comparable/)
  assert.deepEqual(new Set(calls),new Set(['ops_appointments','local_falcon_scans','local_falcon_points']))
  const failed={from(){throw Error('fixture unavailable')}}
  await assert.rejects(()=>loadCityBookings(failed,now,periods))
  await assert.rejects(()=>loadFalconTrends(failed,now))
})
