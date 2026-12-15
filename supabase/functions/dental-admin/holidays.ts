import { audit, sql } from './db.ts';
import { bad, denied, managerUp, validYear, type User } from './utils.ts';
import { parseKasiHolidays } from './kasi.ts';
import { loadHolidayYearAutomatically } from './holiday_import.ts';

const KASI = 'https://astro.kasi.re.kr/kor/life/post/calendarData?search_year=';

export async function holidayYear(yearInput: unknown) {
  const year=validYear(yearInput);
  const rows=await sql`select year,source_url,fetched_at,import_count,provisional,ever_reviewed,
    reviewed_by,reviewed_at from dental_hr.holiday_years where year=${year}`;
  return rows[0] || {year,source_url:null,fetched_at:null,import_count:0,
    provisional:false,ever_reviewed:false,reviewed_by:null,reviewed_at:null};
}
export async function requireHolidayYear(year: string, db:any=sql) {
  const rows=await db`select reviewed_at from dental_hr.holiday_years where year=${year}`;
  if (!rows[0]?.reviewed_at) bad(`${year}년 공휴일을 불러오고 실장 또는 대표원장이 확인해야 합니다.`);
}
export async function ensureKasiHolidays(actor:User,yearInput:unknown) {
  const year=validYear(yearInput);
  return loadHolidayYearAutomatically(
    ()=>holidayYear(year) as Promise<{fetched_at:unknown;ever_reviewed:boolean}>,
    ()=>loadKasiHolidays(actor,year),
  );
}
export async function importKasiHolidays(actor:User,yearInput:unknown) {
  if (!managerUp(actor)) denied();
  return loadKasiHolidays(actor,yearInput);
}
async function loadKasiHolidays(actor:User,yearInput:unknown) {
  const year=validYear(yearInput), url=KASI+year;
  const existing=await holidayYear(year);
  if (existing.ever_reviewed) bad('확인 이력이 있는 연도입니다. 수정이 필요하면 휴무일을 직접 편집하세요.');
  const response=await fetch(url,{signal:AbortSignal.timeout(10000)});
  if (!response.ok) bad('한국천문연구원 자료를 가져오지 못했습니다.');
  const html=await response.text();
  if (html.length>2_000_000) bad('공휴일 자료가 너무 큽니다.');
  const parsed=parseKasiHolidays(html,year);
  await sql.begin(async (tx:any)=>{
    const locked=await tx`select ever_reviewed from dental_hr.holiday_years where year=${year} for update`;
    if (locked[0]?.ever_reviewed) bad('이미 확인한 연도입니다.');
    await tx`delete from dental_hr.clinic_holidays where source='kasi'
      and work_date>=${year+'-01-01'} and work_date<${String(Number(year)+1)+'-01-01'}`;
    for (const item of parsed.items) await tx`insert into dental_hr.clinic_holidays
      (work_date,name,closed,note,source,source_url,fetched_at)
      values (${item.work_date},${item.name},true,'','kasi',${url},now())
      on conflict (work_date) do nothing`;
    await tx`insert into dental_hr.holiday_years
      (year,source_url,fetched_at,import_count,provisional)
      values (${year},${url},now(),${parsed.items.length},${parsed.provisional})
      on conflict (year) do update set source_url=excluded.source_url,
        fetched_at=excluded.fetched_at,import_count=excluded.import_count,
        provisional=excluded.provisional`;
    await audit(tx,actor,'holiday.import','holiday_year',year,
      `한국천문연구원 ${parsed.items.length}일 초안`);
  });
  return {year,imported:parsed.items.length,provisional:parsed.provisional,
    reviewed:false,source_url:url};
}
export async function confirmHolidayYear(actor:User,yearInput:unknown) {
  if (!managerUp(actor)) denied();
  const year=validYear(yearInput);
  return sql.begin(async (tx:any)=>{
    const rows=await tx`select * from dental_hr.holiday_years where year=${year} for update`;
    if (!rows[0]?.fetched_at) bad('먼저 공휴일 자료를 불러오세요.');
    await tx`update dental_hr.holiday_years set reviewed_by=${actor.id},
      reviewed_at=now(),ever_reviewed=true where year=${year}`;
    await audit(tx,actor,'holiday.confirm','holiday_year',year,
      `${rows[0].import_count}일 확인`);
    return {year,reviewed:true,provisional:Boolean(rows[0].provisional)};
  });
}
