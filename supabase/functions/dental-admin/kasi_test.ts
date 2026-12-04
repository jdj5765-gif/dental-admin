import { parseKasiHolidays } from './kasi.ts';

const fixture=`<h2>2027년 달력자료</h2>
<h2>국경일과 공휴일</h2><table><tbody>
<tr><td>신정</td><td>1월 1일<br>(금)</td><td>설날</td><td>2월 6일~ 2월 8일</td></tr>
<tr><td>대체공휴일</td><td>2월 8일</td><td>추석</td><td>9월14일~ 9월16일</td></tr>
<tr><td>개천절<span>*</span></td><td>10월 3일</td><td>한글날</td><td>10월 9일</td></tr>
<tr><td>성탄절</td><td>12월 25일</td><td><p><br></p></td><td><p><br></p></td></tr>
</tbody></table><h2>기념일</h2><table><tr><td>추가 날짜</td><td>3월 3일</td></tr></table>`;

Deno.test('KASI holiday parser expands ranges, joins duplicates, skips empty cells and other tables',()=>{
  const parsed=parseKasiHolidays(fixture,'2027');
  if (parsed.items.length!==10) throw new Error(`expected 10 dates, got ${parsed.items.length}`);
  const dates=new Map(parsed.items.map((item)=>[item.work_date,item.name]));
  if (!dates.get('2027-02-08')?.includes('설날, 대체공휴일')) throw new Error('duplicate date not joined');
  if (!dates.has('2027-09-14')||!dates.has('2027-09-15')||!dates.has('2027-09-16'))
    throw new Error('Chuseok range not expanded');
  if (dates.has('2027-03-03')) throw new Error('commemoration table included');
});
Deno.test('KASI holiday parser rejects malformed dates',()=>{
  const invalid=fixture.replace('12월 25일','2월 30일');
  let threw=false;
  try {parseKasiHolidays(invalid,'2027');} catch {threw=true;}
  if (!threw) throw new Error('invalid Gregorian date accepted');
});
