import { actualUsageMinutes, availableMinutes, isTenMinuteRequest } from './comp_time_math.ts';

Deno.test('every approved minute earns one minute, while requests use ten-minute steps',()=>{
  if (availableMinutes(17,10,0)!==7) throw new Error('partial minutes were discarded');
  if (availableMinutes(27,10,10)!==7) throw new Error('credit was not spent 1:1');
  for (const amount of [10,20,120])
    if (!isTenMinuteRequest(amount)) throw new Error(`${amount} should be requestable`);
  for (const amount of [0,7,17,21,10.5])
    if (isTenMinuteRequest(amount)) throw new Error(`${amount} must not be requestable`);
});

Deno.test('approved early departure spends only the actual early minutes',()=>{
  const end=new Date('2026-12-04T10:00:00Z'); // 19:00 KST
  const actual=new Date('2026-12-04T09:25:00Z'); // 18:25 KST
  if (actualUsageMinutes(end,actual,60)!==35) throw new Error('wrong usage');
  if (actualUsageMinutes(end,new Date('2026-12-04T08:30:00Z'),60)!==60)
    throw new Error('used more than approved');
  if (actualUsageMinutes(end,new Date('2026-12-04T10:10:00Z'),60)!==0)
    throw new Error('spent credit after scheduled end');
  if (actualUsageMinutes(end,null,60)!==0) throw new Error('spent credit before checkout');
});

Deno.test('weekday lunch break does not spend compensation credit',()=>{
  const end=new Date('2026-12-04T10:00:00Z'); // 19:00 KST
  const lunchStart=new Date('2026-12-04T04:00:00Z'); // 13:00
  const lunchEnd=new Date('2026-12-04T05:30:00Z'); // 14:30
  const out=new Date('2026-12-04T03:00:00Z'); // 12:00
  if (actualUsageMinutes(end,out,1440,lunchStart,lunchEnd)!==330)
    throw new Error('unpaid lunch counted as paid leave');
  if (actualUsageMinutes(end,new Date('2026-12-04T05:30:00Z'),1440,
    lunchStart,lunchEnd)!==270) throw new Error('post-lunch duration wrong');
});
