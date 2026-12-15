type YearState = { fetched_at: unknown; ever_reviewed: boolean };

export async function loadHolidayYearAutomatically<T extends YearState>(
  getYear: () => Promise<T>, importYear: () => Promise<unknown>,
): Promise<{ year: T; error: string | null }> {
  const current = await getYear();
  if (current.fetched_at || current.ever_reviewed) return { year: current, error: null };
  try {
    await importYear();
  } catch {
    const latest = await getYear();
    if (!latest.fetched_at) return {
      year: latest,
      error: '공휴일을 자동으로 가져오지 못했습니다. 잠시 후 다시 열어 주세요.',
    };
  }
  return { year: await getYear(), error: null };
}
