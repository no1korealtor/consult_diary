-- Korealtor 공공데이터 조회 건수 일별 집계 테이블
-- 원칙: 입력 주소·PNU·동/호수·IP 등 개인/매물 식별 정보는 일체 저장하지 않습니다.
-- Supabase SQL Editor에서 1회 실행해 주세요.

CREATE TABLE IF NOT EXISTS public.korealtor_daily_stats (
  stat_date date PRIMARY KEY,
  query_count bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- RLS 활성화 및 테이블 직접 접근 차단 (오직 아래 RPC 함수로만 +1 / 합계 조회 허용)
ALTER TABLE public.korealtor_daily_stats ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.korealtor_daily_stats FROM anon, authenticated;

-- 1) 공공데이터 정상 조회 시 KST 기준 오늘 날짜 카운트 +1 후 누적/오늘 합계 반환
CREATE OR REPLACE FUNCTION public.increment_korealtor_query_count()
RETURNS TABLE(total_count bigint, today_count bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Seoul')::date;
BEGIN
  INSERT INTO public.korealtor_daily_stats (stat_date, query_count, updated_at)
  VALUES (v_today, 1, now())
  ON CONFLICT (stat_date)
  DO UPDATE SET
    query_count = public.korealtor_daily_stats.query_count + 1,
    updated_at = now();

  RETURN QUERY
  SELECT
    COALESCE(SUM(s.query_count), 0)::bigint AS total_count,
    COALESCE(MAX(CASE WHEN s.stat_date = v_today THEN s.query_count ELSE 0 END), 0)::bigint AS today_count
  FROM public.korealtor_daily_stats s;
END;
$$;

-- 2) 현재 누적/오늘 조회 건수 읽기 전용 조회
CREATE OR REPLACE FUNCTION public.get_korealtor_query_stats()
RETURNS TABLE(total_count bigint, today_count bigint)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    COALESCE(SUM(s.query_count), 0)::bigint AS total_count,
    COALESCE(
      MAX(CASE WHEN s.stat_date = (now() AT TIME ZONE 'Asia/Seoul')::date THEN s.query_count ELSE 0 END),
      0
    )::bigint AS today_count
  FROM public.korealtor_daily_stats s;
$$;

GRANT EXECUTE ON FUNCTION public.increment_korealtor_query_count() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_korealtor_query_stats() TO anon, authenticated;
