import { bad, dayRange, HttpError, validDate } from './utils.ts';

function clean(cell:string) {
  return cell.replace(/<br\s*\/?\s*>/gi,' ').replace(/<[^>]*>/g,' ')
    .replace(/&nbsp;/gi,' ').replace(/&amp;/gi,'&').replace(/\s+/g,' ').trim();
}
export function parseKasiHolidays(html:string,year:string) {
  if (!html.includes(`${year}년 달력자료`)) bad('공휴일 자료 연도가 일치하지 않습니다.');
  const head=/<h2[^>]*>\s*국경일과 공휴일\s*<\/h2>/i.exec(html);
  if (!head) throw new HttpError(400,'공휴일 표를 찾을 수 없습니다.');
  const table=/<table\b[^>]*>[\s\S]*?<\/table>/i.exec(html.slice(head.index+head[0].length))?.[0];
  if (!table) throw new HttpError(400,'공휴일 표 형식이 바뀌었습니다.');
  const items=new Map<string,string>();
  for (const row of table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells=[...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)]
      .map((m)=>clean(m[1]));
    if (cells.length!==4) continue;
    for (let i=0;i<4;i+=2) {
      const name=cells[i].replace(/\*/g,'').trim();
      if (!name) continue;
      const matches=[...cells[i+1].matchAll(/(\d{1,2})월\s*(\d{1,2})일/g)];
      if (matches.length<1 || matches.length>2) bad('공휴일 날짜 형식이 바뀌었습니다.');
      const toDate=(m:RegExpMatchArray)=>validDate(`${year}-${m[1].padStart(2,'0')}-${m[2].padStart(2,'0')}`);
      const dates=matches.length===2 ? dayRange(toDate(matches[0]),toDate(matches[1]),7) : [toDate(matches[0])];
      for (const date of dates) items.set(date,items.has(date) ? `${items.get(date)}, ${name}` : name);
    }
  }
  if (items.size<10 || items.size>40) bad('공휴일 수가 예상 범위를 벗어났습니다.');
  return {items:[...items].map(([work_date,name])=>({work_date,name})),
    provisional:html.includes('공식 발표 자료가 아닙니다')};
}
