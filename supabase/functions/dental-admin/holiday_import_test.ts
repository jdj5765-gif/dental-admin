import { loadHolidayYearAutomatically } from './holiday_import.ts';

function assertEquals(actual: unknown, expected: unknown) {
  if (actual !== expected) throw Error(`Expected ${String(expected)}, got ${String(actual)}`);
}

Deno.test('first schedule load imports holidays once', async () => {
  let state = { fetched_at: null as string | null, ever_reviewed: false };
  let imports = 0;
  const getYear = async () => state;
  const importYear = async () => { imports++; state = { ...state, fetched_at: '2026-12-15' }; };
  assertEquals((await loadHolidayYearAutomatically(getYear, importYear)).year.fetched_at, '2026-12-15');
  await loadHolidayYearAutomatically(getYear, importYear);
  assertEquals(imports, 1);
});

Deno.test('reviewed years retain manually edited holiday lists', async () => {
  const state = { fetched_at: '2026-12-14', ever_reviewed: true };
  let imports = 0;
  const result = await loadHolidayYearAutomatically(async () => state, async () => { imports++; });
  assertEquals(result.year, state);
  assertEquals(imports, 0);
});

Deno.test('source failure leaves schedule available with an import notice', async () => {
  const state = { fetched_at: null, ever_reviewed: false };
  const result = await loadHolidayYearAutomatically(async () => state, async () => {
    throw Error('KASI unavailable');
  });
  assertEquals(result.year, state);
  assertEquals(result.error, '공휴일을 자동으로 가져오지 못했습니다. 잠시 후 다시 열어 주세요.');
});
