import { actualUsageMinutes } from './comp_time_math.ts';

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
