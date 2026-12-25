/**
 * reuni.kr/korealtor — 공공데이터 자동 취합 및 과태료 위험 판별 API (Vercel Serverless)
 *
 * 연동 API:
 * 1. 국토교통부 건축물대장 허브 API (BldRgstHubService)
 *    - getBrTitleInfo (표제부)
 *    - getBrRecapTitleInfo (총괄표제부)
 *    - getBrExposInfo (전유부)
 *    - getBrExposPubuseAreaInfo (전유공용면적)
 *    - getBrFlrOulnInfo (층별개요)
 *    - getBrBasisOulnInfo (기본개요 — 위반건축물 보조 확인)
 * 2. 브이월드(V-World) 국가공간정보포털 NED API (6종)
 *    - ladfrlList (토지대장)
 *    - getLandUseAttr (토지이용계획)
 *    - getLandCharacteristics (토지특성)
 *    - ldaregList (대지권등록부)
 *    - getIndvdLandPriceAttr (개별공시지가)
 *    - getApartHousingPriceAttr / getIndvdHousingPriceAttr (공동/개별주택 공시가격)
 */

const DEFAULT_GOV_KEY =
  "88ec4e85897c086c4c9438db67c35f2bc10d730913b9ba6be67a9ea755e70770";
const DEFAULT_VWORLD_KEY = "80194C85-0EE3-3220-A3C1-3268AD8756B9";
// reuni.kr (ter-magazine) 전용 Supabase 프로젝트 — 주소 미저장, 일별 카운트 숫자만 집계
const DEFAULT_SUPABASE_URL = "https://clzrbyplzjdrrscctcsl.supabase.co";
const DEFAULT_SUPABASE_KEY = "sb_publishable_SqGXeBJseIB_4hjHB6GZ8g_rF_tv11k";

const GOV_BASE = "https://apis.data.go.kr/1613000/BldRgstHubService";
const VWORLD_BASE = "https://api.vworld.kr/ned/data";
const VWORLD_DOMAIN = "http://localhost";

const NON_RESIDENTIAL_KEYWORDS = [
  "근린생활",
  "근생",
  "사무소",
  "업무시설",
  "오피스텔",
  "고시원",
  "다중생활",
  "숙박",
  "창고",
  "판매",
  "소매",
  "음식점",
  "공장",
  "제조",
  "학원",
  "의원",
  "병원",
  "노래",
  "PC방",
  "위락",
  "종교",
  "교육연구",
];

// 국토의 계획 및 이용에 관한 법률 시행령 제84조·제85조 기준 (지자체 조례 별도 확인 안내용)
const ZONE_LIMITS = {
  제1종전용주거지역: { bcMax: "50% 이하", vlMax: "50~100%" },
  제2종전용주거지역: { bcMax: "50% 이하", vlMax: "100~150%" },
  제1종일반주거지역: { bcMax: "60% 이하", vlMax: "100~200%" },
  제2종일반주거지역: { bcMax: "60% 이하", vlMax: "150~250%" },
  제3종일반주거지역: { bcMax: "50% 이하", vlMax: "200~300%" },
  준주거지역: { bcMax: "70% 이하", vlMax: "200~500%" },
  중심상업지역: { bcMax: "90% 이하", vlMax: "400~1,500%" },
  일반상업지역: { bcMax: "80% 이하", vlMax: "300~1,300%" },
  근린상업지역: { bcMax: "70% 이하", vlMax: "200~900%" },
  유통상업지역: { bcMax: "80% 이하", vlMax: "200~1,100%" },
  전용공업지역: { bcMax: "70% 이하", vlMax: "150~300%" },
  일반공업지역: { bcMax: "70% 이하", vlMax: "200~350%" },
  준공업지역: { bcMax: "70% 이하", vlMax: "200~400%" },
  보전녹지지역: { bcMax: "20% 이하", vlMax: "50~80%" },
  생산녹지지역: { bcMax: "20% 이하", vlMax: "50~100%" },
  자연녹지지역: { bcMax: "20% 이하", vlMax: "50~100%" },
  계획관리지역: { bcMax: "40% 이하", vlMax: "50~100%" },
  생산관리지역: { bcMax: "20% 이하", vlMax: "50~80%" },
  보전관리지역: { bcMax: "20% 이하", vlMax: "50~80%" },
  농림지역: { bcMax: "20% 이하", vlMax: "50~80%" },
  자연환경보전지역: { bcMax: "20% 이하", vlMax: "50~80%" },
};

// ──────────────────────────────────────────────────────────────
// 부동산 규제지역 고시 테이블 (국토교통부·기획재정부 고시 기준)
// ※ 투기과열지구·투기지역은 전용 실시간 OpenAPI가 없어 행정구역 코드 기반으로 판별합니다.
//    정부 고시 변경 시 아래 상수만 업데이트하면 전체 화면·경고 레이더·PDF 검수에 즉시 반영됩니다.
// ──────────────────────────────────────────────────────────────
const REGULATION_UPDATED_AT = "2026-12-24";
const REGULATION_NOTICE_REF = "국토교통부 고시 (2025.10.16 / 2026.07.01 시행 기준)";

// 투기과열지구 (주택법 제63조) — 시·군·구 코드(5자리) 기준
// - 서울특별시 25개 자치구 전역: sigunguCd 앞 2자리 "11"
// - 경기도 15개 시·구:
const SPECULATION_OVERHEATED_SIGUNGU = {
  "41290": "경기도 과천시",
  "41210": "경기도 광명시",
  "41450": "경기도 하남시",
  "41430": "경기도 의왕시",
  "41310": "경기도 구리시",
  "41131": "경기도 성남시 수정구",
  "41133": "경기도 성남시 중원구",
  "41135": "경기도 성남시 분당구",
  "41111": "경기도 수원시 장안구",
  "41115": "경기도 수원시 팔달구",
  "41117": "경기도 수원시 영통구",
  "41173": "경기도 안양시 동안구",
  "41463": "경기도 용인시 기흥구",
  "41465": "경기도 용인시 수지구",
  "41597": "경기도 화성시 동탄구",
};

// 화성시 일반구 신설(2026.02.01) 이전 구코드(41590)로 조회될 경우를 위한 동탄구 법정동 폴백
const DONGTAN_DONG_NAMES = [
  "영천동",
  "오산동",
  "여울동",
  "청계동",
  "반송동",
  "석우동",
  "능동",
  "중동",
  "신동",
  "목동",
  "산척동",
  "장지동",
  "송동",
  "방교동",
  "금곡동",
];

// 2026.07 추가 지정 지역 (토지거래허가구역 ~2027.12.31)
const LATE_2026_PERMIT_SIGUNGU = new Set(["41310", "41463", "41597"]);

// 토지투기지역 / 주택투기지역 (소득세법 제104조의2) — 현재 전국 지정 0곳 (전면 해제 상태)
const LAND_SPECULATION_SIGUNGU = {};
const HOUSING_SPECULATION_SIGUNGU = {};

function evaluateRegulationZones({ sigunguCd, ldCodeNm = "", building = null, flrItems = [] }) {
  const sig = cleanStr(sigunguCd);
  const addrCorpus = [ldCodeNm, building?.platPlc, building?.newPlatPlc]
    .filter(Boolean)
    .join(" ");

  const isDongtanFallback =
    sig === "41590" && DONGTAN_DONG_NAMES.some((dong) => addrCorpus.includes(dong));

  let overheatedRegion = "";
  if (sig.startsWith("11")) {
    const guMatch = addrCorpus.match(/서울(?:특별시)?\s+([가-힣]+구)/);
    overheatedRegion = guMatch ? `서울특별시 ${guMatch[1]}` : "서울특별시 (25개 자치구 전역)";
  } else if (SPECULATION_OVERHEATED_SIGUNGU[sig]) {
    overheatedRegion = SPECULATION_OVERHEATED_SIGUNGU[sig];
  } else if (isDongtanFallback) {
    overheatedRegion = "경기도 화성시 동탄구";
  }

  const landSpeculation = Boolean(LAND_SPECULATION_SIGUNGU[sig]);
  const housingSpeculation = Boolean(HOUSING_SPECULATION_SIGUNGU[sig]);
  const speculationOverheated = Boolean(overheatedRegion);

  const checkedLabels = [];
  if (landSpeculation) checkedLabels.push("토지투기지역");
  if (housingSpeculation) checkedLabels.push("주택투기지역");
  if (speculationOverheated) checkedLabels.push("투기과열지구");

  // 광역 아파트 토지거래허가구역 (서울 25개구 전역 + 경기 15곳)
  const inBroadPermitRegion = Boolean(overheatedRegion);
  const isLate2026 = LATE_2026_PERMIT_SIGUNGU.has(sig) || isDongtanFallback;
  const permitPeriod = inBroadPermitRegion
    ? isLate2026
      ? "~2027.12.31"
      : "~2027.06.30"
    : "";

  const purposeCorpus = [
    building?.mainPurpsCdNm,
    building?.etcPurps,
    ...(Array.isArray(flrItems)
      ? flrItems.slice(0, 30).map((f) => `${cleanStr(f.mainPurpsCdNm)} ${cleanStr(f.etcPurps)}`)
      : []),
  ]
    .filter(Boolean)
    .join(" ");

  const isApartment = /아파트/.test(purposeCorpus);
  const isMultiFamily = !isApartment && /연립주택|다세대주택/.test(purposeCorpus);

  return {
    speculation: {
      landSpeculation,
      housingSpeculation,
      speculationOverheated,
      regionLabel: overheatedRegion,
      checkedLabels,
      summaryText: checkedLabels.length > 0 ? checkedLabels.join(", ") : "해당없음",
      updatedAt: REGULATION_UPDATED_AT,
      noticeRef: REGULATION_NOTICE_REF,
    },
    broadAptPermit: {
      inRegion: inBroadPermitRegion,
      regionLabel: overheatedRegion,
      isApartment,
      isMultiFamily,
      period: permitPeriod,
      applied: inBroadPermitRegion && isApartment,
      updatedAt: REGULATION_UPDATED_AT,
    },
  };
}

// ──────────────────────────────────────────────────────────────
// 공통 유틸리티
// ──────────────────────────────────────────────────────────────
function cleanStr(v) {
  if (v === null || v === undefined) return "";
  return String(v).trim();
}

function toNum(v, fallback = 0) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(String(v).replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : fallback;
}

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function toPyung(m2) {
  const n = toNum(m2, NaN);
  return Number.isFinite(n) ? round2(n * 0.3025) : null;
}

function asArray(val) {
  if (!val) return [];
  return Array.isArray(val) ? val : [val];
}

function formatYmd(ymd) {
  const s = cleanStr(ymd).replace(/[^0-9]/g, "");
  if (s.length === 8) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  return cleanStr(ymd);
}

function normalizeDong(d) {
  const s = cleanStr(d);
  if (!s || s === "0000" || s === "0" || s === "-") return "";
  return s.replace(/\s+/g, "").replace(/동$/g, "");
}

function normalizeHoDigits(h) {
  return cleanStr(h).replace(/[^0-9]/g, "");
}

function normalizeHoText(h) {
  return cleanStr(h).replace(/\s+/g, "").replace(/호$/g, "");
}

function isUndergroundIndicator(str = "", flrGb = "", flrNo = "") {
  const s = `${cleanStr(str)} ${cleanStr(flrGb)} ${cleanStr(flrNo)}`;
  if (cleanStr(flrNo).startsWith("-")) return true;
  if (cleanStr(flrGb) === "지하") return true;
  if (/지하|지층|반지하|B\d|^B$/i.test(s)) return true;
  return false;
}

function naturalCompare(a, b) {
  return String(a || "").localeCompare(String(b || ""), "ko", {
    numeric: true,
    sensitivity: "base",
  });
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 9000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const text = await res.text();
    if (!text || !text.trim()) return { ok: false, status: res.status, data: null };
    try {
      return { ok: res.ok, status: res.status, data: JSON.parse(text) };
    } catch {
      return { ok: false, status: res.status, data: null, raw: text.slice(0, 300) };
    }
  } catch (err) {
    return { ok: false, status: 0, data: null, error: err?.message || "fetch error" };
  } finally {
    clearTimeout(timer);
  }
}

async function callSupabaseStatsRpc(rpcName) {
  // consult_diary 프로젝트의 일반 SUPABASE_URL과 충돌하지 않도록 전용 env 우선 사용
  const supabaseUrl = (
    process.env.KOREALTOR_SUPABASE_URL || DEFAULT_SUPABASE_URL
  ).replace(/\/+$/, "");
  const supabaseKey =
    process.env.KOREALTOR_SUPABASE_KEY || DEFAULT_SUPABASE_KEY;

  if (!supabaseUrl || !supabaseKey) return null;

  try {
    const res = await fetchWithTimeout(
      `${supabaseUrl}/rest/v1/rpc/${rpcName}`,
      {
        method: "POST",
        headers: {
          apikey: supabaseKey,
          Authorization: `Bearer ${supabaseKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: "{}",
      },
      2500
    );
    if (!res.ok || !res.data) return null;
    const row = Array.isArray(res.data) ? res.data[0] : res.data;
    if (!row || row.total_count === undefined) return null;
    return {
      totalCount: toNum(row.total_count, 0),
      todayCount: toNum(row.today_count, 0),
    };
  } catch {
    return null;
  }
}

// ──────────────────────────────────────────────────────────────
// 국토교통부 건축물대장 API 호출 (재시도 + platGbCd 폴백)
// ──────────────────────────────────────────────────────────────
async function fetchGovEndpoint(
  govKey,
  endpoint,
  { sigunguCd, bjdongCd, platGbCd, bun, ji, numOfRows = 100, pageNo = 1, dongNm, hoNm }
) {
  const params = new URLSearchParams({
    serviceKey: govKey,
    sigunguCd,
    bjdongCd,
    platGbCd: String(platGbCd),
    bun,
    ji,
    numOfRows: String(numOfRows),
    pageNo: String(pageNo),
    _type: "json",
  });
  if (dongNm) params.set("dongNm", dongNm);
  if (hoNm) params.set("hoNm", hoNm);

  const url = `${GOV_BASE}/${endpoint}?${params.toString()}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetchWithTimeout(
      url,
      {
        headers: {
          "User-Agent": "Mozilla/5.0",
          Accept: "application/json, text/plain, */*",
        },
      },
      9000
    );
    const header = res.data?.response?.header;
    if (header?.resultCode === "00") {
      const body = res.data?.response?.body || {};
      const items = asArray(body?.items?.item);
      const totalCount = toNum(body?.totalCount, items.length);
      return { ok: true, items, totalCount, platGbCd: String(platGbCd) };
    }
    if (attempt === 0) await new Promise((r) => setTimeout(r, 200));
  }
  return { ok: false, items: [], totalCount: 0, platGbCd: String(platGbCd) };
}

async function fetchGovWithPlatFallback(govKey, endpoint, baseParams, platCandidates) {
  for (const plat of platCandidates) {
    const res = await fetchGovEndpoint(govKey, endpoint, { ...baseParams, platGbCd: plat });
    if (res.ok && res.items.length > 0) {
      return res;
    }
  }
  return { ok: true, items: [], totalCount: 0, platGbCd: String(platCandidates[0]) };
}

async function fetchGovAllPages(
  govKey,
  endpoint,
  baseParams,
  platCandidates,
  { maxPages = 50, concurrency = 8, maxTotalToPaginate = Infinity } = {}
) {
  const numOfRows = baseParams.numOfRows || 100;
  const first = await fetchGovWithPlatFallback(
    govKey,
    endpoint,
    { ...baseParams, numOfRows, pageNo: 1 },
    platCandidates
  );
  if (!first.ok || first.items.length === 0) {
    return { ...first, truncated: false };
  }

  const totalCount = first.totalCount;
  if (totalCount <= first.items.length || totalCount > maxTotalToPaginate) {
    return {
      ...first,
      truncated: first.items.length < totalCount,
    };
  }

  // 국토교통부 건축물대장 API는 numOfRows 요청값과 무관하게 실제 최대 100건으로 제한할 수 있음
  const pageSize = first.items.length;
  const totalPages = Math.min(maxPages, Math.ceil(totalCount / pageSize));
  const merged = [...first.items];

  const remainingPages = [];
  for (let p = 2; p <= totalPages; p++) {
    remainingPages.push(p);
  }

  for (let i = 0; i < remainingPages.length; i += concurrency) {
    const batch = remainingPages.slice(i, i + concurrency);
    const results = await Promise.all(
      batch.map((pageNo) =>
        fetchGovEndpoint(govKey, endpoint, {
          ...baseParams,
          platGbCd: first.platGbCd,
          numOfRows: pageSize,
          pageNo,
        })
      )
    );
    for (const r of results) {
      if (r.ok && r.items.length > 0) {
        merged.push(...r.items);
      }
    }
  }

  return {
    ok: true,
    items: merged,
    totalCount,
    platGbCd: first.platGbCd,
    truncated: merged.length < totalCount,
  };
}

async function fetchUnitExposArea(
  govKey,
  { sigunguCd, bjdongCd, platGbCd, bun, ji, dongNm, hoNm }
) {
  const effectiveDong =
    dongNm && dongNm !== "(단일동)" ? cleanStr(dongNm) : undefined;
  const hoNormalized = normalizeHoText(hoNm);
  const hoDigits = normalizeHoDigits(hoNm);
  const base = { sigunguCd, bjdongCd, bun, ji, numOfRows: 100 };
  const plats = [String(platGbCd || "0")];

  const hoCandidates = [];
  if (hoNormalized) hoCandidates.push(hoNormalized);
  if (hoDigits && hoDigits !== hoNormalized) hoCandidates.push(hoDigits);
  if (hoNormalized && !hoNormalized.endsWith("호")) {
    hoCandidates.push(`${hoNormalized}호`);
  }

  for (const hoCand of hoCandidates) {
    const res = await fetchGovAllPages(
      govKey,
      "getBrExposPubuseAreaInfo",
      { ...base, dongNm: effectiveDong, hoNm: hoCand },
      plats,
      { maxPages: 3, concurrency: 3 }
    );
    if (res.items.length > 0) {
      return res.items;
    }
  }

  // hoNm 매칭이 모두 0건이면 dongNm 전체로 안전 폴백 (최대 600건)
  if (effectiveDong) {
    const retryDong = await fetchGovAllPages(
      govKey,
      "getBrExposPubuseAreaInfo",
      { ...base, dongNm: effectiveDong },
      plats,
      { maxPages: 6, concurrency: 6 }
    );
    return retryDong.items;
  }

  return [];
}

// ──────────────────────────────────────────────────────────────
// V-World API 호출 (HTTPS + domain=http://localhost + Referer)
// ──────────────────────────────────────────────────────────────
async function fetchVworldEndpoint(vworldKey, endpoint, paramsObj = {}) {
  const params = new URLSearchParams({
    key: vworldKey,
    domain: VWORLD_DOMAIN,
    format: "json",
    numOfRows: "100",
    pageNo: "1",
    ...Object.fromEntries(
      Object.entries(paramsObj).map(([k, v]) => [k, String(v)])
    ),
  });
  const headers = {
    Referer: VWORLD_DOMAIN,
    "User-Agent": "Mozilla/5.0",
  };
  const httpsUrl = `${VWORLD_BASE}/${endpoint}?${params.toString()}`;
  const res = await fetchWithTimeout(httpsUrl, { headers }, 9000);
  if (res.ok && res.data) return res;
  // HTTPS 인증서 체인/네트워크 오류 시 HTTP 자동 폴백
  const httpUrl = httpsUrl.replace(/^https:/, "http:");
  return fetchWithTimeout(httpUrl, { headers }, 9000);
}

function extractVworldList(data, rootKey, nestedKey = null) {
  if (!data) return { items: [], totalCount: 0 };
  const container = data[rootKey];
  if (!container) return { items: [], totalCount: 0 };
  const listRaw = nestedKey ? container[nestedKey] : container.field;
  const items = asArray(listRaw);
  const totalCount = toNum(container.totalCount, items.length);
  return { items, totalCount };
}

async function fetchVworldAllPages(
  vworldKey,
  endpoint,
  rootKey,
  nestedKey = null,
  paramsObj = {},
  { maxPages = 5, concurrency = 4 } = {}
) {
  const numOfRows = toNum(paramsObj.numOfRows, 1000);
  const firstRes = await fetchVworldEndpoint(vworldKey, endpoint, {
    ...paramsObj,
    numOfRows,
    pageNo: 1,
  });
  const firstList = extractVworldList(firstRes.data, rootKey, nestedKey);
  if (firstList.items.length === 0 || firstList.totalCount <= firstList.items.length) {
    return {
      ok: firstRes.ok,
      status: firstRes.status,
      error: firstRes.error,
      data: firstRes.data,
      items: firstList.items,
      totalCount: firstList.totalCount,
    };
  }

  const pageSize = firstList.items.length;
  const totalPages = Math.min(maxPages, Math.ceil(firstList.totalCount / pageSize));
  const merged = [...firstList.items];
  const remaining = [];
  for (let p = 2; p <= totalPages; p++) remaining.push(p);

  for (let i = 0; i < remaining.length; i += concurrency) {
    const batch = remaining.slice(i, i + concurrency);
    const results = await Promise.all(
      batch.map((pageNo) =>
        fetchVworldEndpoint(vworldKey, endpoint, {
          ...paramsObj,
          numOfRows: pageSize,
          pageNo,
        })
      )
    );
    for (const r of results) {
      const { items } = extractVworldList(r.data, rootKey, nestedKey);
      if (items.length > 0) merged.push(...items);
    }
  }

  return {
    ok: firstRes.ok,
    status: firstRes.status,
    error: firstRes.error,
    data: firstRes.data,
    items: merged,
    totalCount: firstList.totalCount,
  };
}

async function fetchVworldLatestYear(
  vworldKey,
  endpoint,
  rootKey,
  pnu,
  numOfRows = 100,
  maxPages = 1
) {
  const currentYear = new Date().getFullYear();
  const years = [currentYear, currentYear - 1, currentYear - 2];

  for (const yr of years) {
    const res =
      maxPages > 1
        ? await fetchVworldAllPages(
            vworldKey,
            endpoint,
            rootKey,
            null,
            { pnu, stdrYear: yr, numOfRows },
            { maxPages }
          )
        : await (async () => {
            const r = await fetchVworldEndpoint(vworldKey, endpoint, {
              pnu,
              stdrYear: yr,
              numOfRows,
              pageNo: 1,
            });
            const list = extractVworldList(r.data, rootKey);
            return { ...list };
          })();
    if (res.items.length > 0) {
      return {
        ok: true,
        items: res.items,
        totalCount: res.totalCount,
        stdrYear: String(yr),
      };
    }
  }

  // 연도 지정 조회 모두 비어있으면 전체 조회 후 최신연도 정렬
  const fallbackRes = await fetchVworldEndpoint(vworldKey, endpoint, {
    pnu,
    numOfRows,
    pageNo: 1,
  });
  const { items, totalCount } = extractVworldList(fallbackRes.data, rootKey);
  if (items.length > 0) {
    items.sort((a, b) => {
      const yDiff = toNum(b.stdrYear) - toNum(a.stdrYear);
      if (yDiff !== 0) return yDiff;
      const mDiff = toNum(b.stdrMt) - toNum(a.stdrMt);
      if (mDiff !== 0) return mDiff;
      return cleanStr(b.lastUpdtDt).localeCompare(cleanStr(a.lastUpdtDt));
    });
    return {
      ok: true,
      items,
      totalCount,
      stdrYear: cleanStr(items[0]?.stdrYear),
    };
  }
  return { ok: true, items: [], totalCount: 0, stdrYear: "" };
}

// ──────────────────────────────────────────────────────────────
// 건축물대장 요약 구성 (get_building_info.py 검증 로직 계승)
// ──────────────────────────────────────────────────────────────
function buildBuildingSummary(titleItems, recapItems, basisItems) {
  const validRecap = recapItems.find((it) => {
    const tot = toNum(it.totArea);
    const hh = toNum(it.hhldCnt);
    const ar = toNum(it.archArea);
    return tot > 0 || hh > 0 || ar > 0;
  });

  if (!validRecap && titleItems.length === 0) {
    return null;
  }

  const mainTitles = titleItems.filter(
    (it) => cleanStr(it.mainAtchGbCdNm) !== "부속건축물"
  );
  const effectiveTitles = mainTitles.length > 0 ? mainTitles : titleItems;
  const repTitle =
    effectiveTitles.length > 0
      ? [...effectiveTitles].sort((a, b) => toNum(b.totArea) - toNum(a.totArea))[0]
      : null;

  const src = validRecap || repTitle;

  // 주차대수 합산 (총괄표제부 totPkngCnt 우선, 없으면 옥내/옥외 자주식·기계식 합산)
  const sumParkingDetail = (list) => {
    const breakdown = { indrAuto: 0, indrMech: 0, oudrAuto: 0, oudrMech: 0 };
    for (const it of list) {
      breakdown.indrAuto += toNum(it.indrAutoUtcnt);
      breakdown.indrMech += toNum(it.indrMechUtcnt);
      breakdown.oudrAuto += toNum(it.oudrAutoUtcnt);
      breakdown.oudrMech += toNum(it.oudrMechUtcnt);
    }
    const sum =
      breakdown.indrAuto +
      breakdown.indrMech +
      breakdown.oudrAuto +
      breakdown.oudrMech;
    return { sum, breakdown };
  };

  let totalParking = 0;
  let parkingBreakdown = { indrAuto: 0, indrMech: 0, oudrAuto: 0, oudrMech: 0 };

  if (validRecap) {
    const recapDetail = sumParkingDetail([validRecap]);
    totalParking = toNum(validRecap.totPkngCnt) || recapDetail.sum;
    parkingBreakdown = recapDetail.breakdown;
    if (totalParking === 0 && titleItems.length > 0) {
      const titleDetail = sumParkingDetail(titleItems);
      totalParking = titleDetail.sum;
      parkingBreakdown = titleDetail.breakdown;
    }
  } else {
    const titleDetail = sumParkingDetail(titleItems);
    totalParking = titleDetail.sum;
    parkingBreakdown = titleDetail.breakdown;
  }

  // 세대수 / 가구수 / 호수
  let hhldCnt = 0;
  let fmlyCnt = 0;
  let hoCnt = 0;
  if (validRecap) {
    hhldCnt = toNum(validRecap.hhldCnt);
    fmlyCnt = toNum(validRecap.fmlyCnt);
    hoCnt = toNum(validRecap.hoCnt);
  } else {
    for (const it of titleItems) {
      hhldCnt += toNum(it.hhldCnt);
      fmlyCnt += toNum(it.fmlyCnt);
      hoCnt += toNum(it.hoCnt);
    }
  }
  const households = Math.max(hhldCnt, fmlyCnt);

  // 층수
  const grndFlrCnt = Math.max(
    0,
    ...titleItems.map((it) => toNum(it.grndFlrCnt))
  );
  const ugrndFlrCnt = Math.max(
    0,
    ...titleItems.map((it) => toNum(it.ugrndFlrCnt))
  );

  // 승강기
  const rideUseElvtCnt = titleItems.reduce(
    (acc, it) => acc + toNum(it.rideUseElvtCnt),
    0
  );
  const emgenUseElvtCnt = titleItems.reduce(
    (acc, it) => acc + toNum(it.emgenUseElvtCnt),
    0
  );

  // 위반건축물 여부 (표제부, 총괄표제부, 기본개요 모두 점검)
  const checkViol = (list) =>
    list.some((it) => cleanStr(it.violBldYn).toUpperCase() === "Y");
  const violBldYn =
    checkViol(titleItems) || checkViol(recapItems) || checkViol(basisItems)
      ? "Y"
      : "N";

  // 내진설계 적용 여부 (표제부 rserthqkDsgnApplyYn: '1'/'Y' 적용, '0'/'N' 미적용, 공란 미기재)
  const seismicVals = titleItems
    .map((it) => cleanStr(it.rserthqkDsgnApplyYn).toUpperCase())
    .filter(Boolean);
  let seismicStatus = "unknown"; // 'applied' | 'not_applied' | 'unknown'
  let seismicLabel = "건축물대장 미기재 (확인 필요)";
  if (seismicVals.some((v) => v === "1" || v === "Y")) {
    seismicStatus = "applied";
    seismicLabel = "적용";
  } else if (seismicVals.some((v) => v === "0" || v === "N")) {
    seismicStatus = "not_applied";
    seismicLabel = "미적용";
  }
  const seismicAbility = cleanStr(repTitle?.rserthqkAblty);

  // 면적
  const platArea = validRecap
    ? toNum(validRecap.platArea)
    : Math.max(0, ...titleItems.map((it) => toNum(it.platArea)));
  const archArea = validRecap
    ? toNum(validRecap.archArea)
    : round2(titleItems.reduce((acc, it) => acc + toNum(it.archArea), 0));
  const totArea = validRecap
    ? toNum(validRecap.totArea)
    : round2(titleItems.reduce((acc, it) => acc + toNum(it.totArea), 0));
  const vlRatEstmTotArea = validRecap
    ? toNum(validRecap.vlRatEstmTotArea)
    : round2(
        titleItems.reduce((acc, it) => acc + toNum(it.vlRatEstmTotArea), 0)
      );

  const bcRat = toNum(src?.bcRat, toNum(repTitle?.bcRat, null));
  const vlRat = toNum(src?.vlRat, toNum(repTitle?.vlRat, null));

  const useAprDayRaw = cleanStr(src?.useAprDay || repTitle?.useAprDay);
  const pmsDayRaw = cleanStr(src?.pmsDay || repTitle?.pmsDay);
  const stcnsDayRaw = cleanStr(src?.stcnsDay || repTitle?.stcnsDay);
  const crtnDayRaw = cleanStr(repTitle?.crtnDay || src?.crtnDay);

  const regstrGbCd = cleanStr(src?.regstrGbCd || repTitle?.regstrGbCd);
  const regstrGbCdNm = cleanStr(src?.regstrGbCdNm || repTitle?.regstrGbCdNm);

  return {
    bldNm: cleanStr(src?.bldNm || repTitle?.bldNm),
    platPlc: cleanStr(src?.platPlc || repTitle?.platPlc),
    newPlatPlc: cleanStr(src?.newPlatPlc || repTitle?.newPlatPlc),
    regstrGbCd,
    regstrGbCdNm: regstrGbCdNm || (regstrGbCd === "2" ? "집합" : "일반"),
    isCollective: regstrGbCd === "2",
    mainPurpsCdNm: cleanStr(src?.mainPurpsCdNm || repTitle?.mainPurpsCdNm),
    etcPurps: cleanStr(src?.etcPurps || repTitle?.etcPurps),
    strctCdNm: cleanStr(repTitle?.strctCdNm || repTitle?.etcStrct),
    etcStrct: cleanStr(repTitle?.etcStrct),
    roofCdNm: cleanStr(repTitle?.roofCdNm || repTitle?.etcRoof),
    platArea: platArea > 0 ? round2(platArea) : null,
    archArea: archArea > 0 ? round2(archArea) : null,
    totArea: totArea > 0 ? round2(totArea) : null,
    vlRatEstmTotArea: vlRatEstmTotArea > 0 ? round2(vlRatEstmTotArea) : null,
    bcRat: bcRat && bcRat > 0 ? round2(bcRat) : null,
    vlRat: vlRat && vlRat > 0 ? round2(vlRat) : null,
    households,
    hhldCnt,
    fmlyCnt,
    hoCnt,
    grndFlrCnt,
    ugrndFlrCnt,
    heit: toNum(repTitle?.heit, null),
    rideUseElvtCnt,
    emgenUseElvtCnt,
    totalParking,
    canPark: totalParking > 0,
    parkingBreakdown,
    pmsDay: formatYmd(pmsDayRaw),
    stcnsDay: formatYmd(stcnsDayRaw),
    useAprDay: formatYmd(useAprDayRaw),
    aprYear: useAprDayRaw.length >= 4 ? useAprDayRaw.slice(0, 4) : "",
    crtnDay: formatYmd(crtnDayRaw),
    violBldYn,
    seismicStatus,
    seismicLabel,
    seismicAbility,
    dongTitles: titleItems.map((it) => ({
      dongNm: cleanStr(it.dongNm),
      mainAtchGbCdNm: cleanStr(it.mainAtchGbCdNm),
      grndFlrCnt: toNum(it.grndFlrCnt),
      ugrndFlrCnt: toNum(it.ugrndFlrCnt),
      totArea: toNum(it.totArea),
      hhldCnt: toNum(it.hhldCnt),
      useAprDay: formatYmd(it.useAprDay),
      strctCdNm: cleanStr(it.strctCdNm),
      mainPurpsCdNm: cleanStr(it.mainPurpsCdNm),
      violBldYn: cleanStr(it.violBldYn).toUpperCase() === "Y" ? "Y" : "N",
      rserthqkDsgnApplyYn: cleanStr(it.rserthqkDsgnApplyYn),
      rserthqkAblty: cleanStr(it.rserthqkAblty),
      rideUseElvtCnt: toNum(it.rideUseElvtCnt),
      emgenUseElvtCnt: toNum(it.emgenUseElvtCnt),
    })),
  };
}

// ──────────────────────────────────────────────────────────────
// 전유부/전유공용면적/대지지분/공동주택 공시가격 정밀 매칭
// (get_building_info.py 정규화 매칭 로직 적용)
// ──────────────────────────────────────────────────────────────
function scoreUnitMatch(
  targetDong,
  targetHo,
  targetIsUg,
  itemDong,
  itemHo,
  itemFlrGb = "",
  itemFlrNo = "",
  itemFlrNm = ""
) {
  const tDongNorm = normalizeDong(targetDong);
  const iDongNorm = normalizeDong(itemDong);

  // 동 비교: 한쪽이 단일동/미기재('')이면 통과, 둘 다 있으면 매칭 검증
  let dongScore = 0;
  if (tDongNorm && iDongNorm) {
    if (tDongNorm === iDongNorm) {
      dongScore = 10;
    } else if (iDongNorm.includes(tDongNorm) || tDongNorm.includes(iDongNorm)) {
      dongScore = 6;
    } else {
      return -1;
    }
  } else {
    dongScore = 3;
  }

  const tHoRaw = cleanStr(targetHo);
  const iHoRaw = cleanStr(itemHo);
  const tHoText = normalizeHoText(tHoRaw);
  const iHoText = normalizeHoText(iHoRaw);
  const tHoDigits = normalizeHoDigits(tHoRaw);
  const iHoDigits = normalizeHoDigits(iHoRaw);

  let hoMatched = false;
  let hoScore = 0;

  if (!tHoRaw) {
    return -1;
  }

  if (tHoRaw === iHoRaw || (tHoText && tHoText === iHoText)) {
    hoMatched = true;
    hoScore = 15;
  } else if (
    tHoDigits &&
    iHoDigits &&
    (tHoDigits === iHoDigits || Number(tHoDigits) === Number(iHoDigits))
  ) {
    hoMatched = true;
    hoScore = 10;
  } else if (tHoText && iHoText && (iHoText.includes(tHoText) || tHoText.includes(iHoText))) {
    hoMatched = true;
    hoScore = 5;
  }

  if (!hoMatched) return -1;

  const itemIsUg = isUndergroundIndicator(
    `${iHoRaw} ${itemFlrNm}`,
    itemFlrGb,
    itemFlrNo
  );
  const ugScore = targetIsUg === itemIsUg ? 12 : 0;

  return dongScore + hoScore + ugScore;
}

function matchUnitDetails({
  dongNm,
  hoNm,
  isUndergroundHint = false,
  exposItems = [],
  exposAreaItems = [],
  ldaregItems = [],
  apartPriceItems = [],
  dongTitles = [],
}) {
  const targetIsUg =
    isUndergroundHint || isUndergroundIndicator(hoNm, "", "");

  // 1. 전유부(getBrExposInfo) 최적 항목 매칭
  let bestExpos = null;
  let bestExposScore = -1;
  for (const it of exposItems) {
    const s = scoreUnitMatch(
      dongNm,
      hoNm,
      targetIsUg,
      it.dongNm,
      it.hoNm,
      it.flrGbCdNm,
      it.flrNo,
      it.flrNoNm
    );
    if (s > bestExposScore) {
      bestExposScore = s;
      bestExpos = it;
    }
  }

  const effectiveIsUg =
    targetIsUg ||
    (bestExpos
      ? isUndergroundIndicator(
          bestExpos.hoNm,
          bestExpos.flrGbCdNm,
          bestExpos.flrNo
        )
      : false);

  // 2. 전유공용면적(getBrExposPubuseAreaInfo) 매칭 — 최고점 항목 그룹 합산
  // mgmBldrgstPk가 bestExpos와 정확히 일치하면 최우선!
  let matchedAreaRows = [];
  if (bestExpos?.mgmBldrgstPk) {
    const byPk = exposAreaItems.filter(
      (it) => String(it.mgmBldrgstPk) === String(bestExpos.mgmBldrgstPk)
    );
    if (byPk.length > 0) {
      matchedAreaRows = byPk;
    }
  }

  if (matchedAreaRows.length === 0) {
    const scored = [];
    for (const it of exposAreaItems) {
      const s = scoreUnitMatch(
        dongNm,
        hoNm,
        effectiveIsUg,
        it.dongNm,
        it.hoNm,
        it.flrGbCdNm,
        it.flrNo,
        it.flrNoNm
      );
      if (s >= 0) scored.push({ score: s, item: it });
    }
    if (scored.length > 0) {
      const maxScore = Math.max(...scored.map((x) => x.score));
      matchedAreaRows = scored
        .filter((x) => x.score === maxScore)
        .map((x) => x.item);
    }
  }

  let exclusiveArea = 0;
  let residentialCommonArea = 0;
  let otherCommonArea = 0;
  const areaBreakdown = [];
  const mainPurposes = new Set();
  const etcPurposes = new Set();
  let unitStrct = "";

  for (const row of matchedAreaRows) {
    const ar = toNum(row.area, 0);
    const gbCd = cleanStr(row.exposPubuseGbCd);
    const gbNm = cleanStr(row.exposPubuseGbCdNm);
    const mainAtch = cleanStr(row.mainAtchGbCdNm);
    const mp = cleanStr(row.mainPurpsCdNm);
    const ep = cleanStr(row.etcPurps);
    const flrNm = cleanStr(row.flrNoNm || row.flrGbCdNm);

    if (gbCd === "1" || gbNm === "전유") {
      exclusiveArea += ar;
      if (mp) mainPurposes.add(mp);
      if (ep) etcPurposes.add(ep);
      if (!unitStrct) unitStrct = cleanStr(row.strctCdNm || row.etcStrct);
    } else {
      // 공용면적 중 지하주차장/기계실/관리실/부속건축물은 기타공용, 계단실/복도/현관 등 주건축물 공용은 주거공용으로 구분
      const isOtherCommon =
        mainAtch === "부속건축물" ||
        /주차|기계|전기|관리|경비|노인|어린이|커뮤니티|주민공동|부대|복리|지하층/.test(
          `${ep} ${mp}`
        );
      if (isOtherCommon) {
        otherCommonArea += ar;
      } else {
        residentialCommonArea += ar;
      }
    }

    areaBreakdown.push({
      type: gbCd === "1" || gbNm === "전유" ? "전유" : "공용",
      mainAtch: mainAtch || "주건축물",
      floor: flrNm,
      mainPurps: mp,
      etcPurps: ep,
      area: round2(ar),
    });
  }

  exclusiveArea = round2(exclusiveArea);
  residentialCommonArea = round2(residentialCommonArea);
  otherCommonArea = round2(otherCommonArea);
  const totalCommonArea = round2(residentialCommonArea + otherCommonArea);
  const supplyArea = round2(exclusiveArea + residentialCommonArea);
  const contractArea = round2(exclusiveArea + totalCommonArea);

  // 3. 대지지분(ldaregList) 매칭
  let bestShare = null;
  let bestShareScore = -1;
  for (const it of ldaregItems) {
    // 현재 유효한 대지권 우선 (clsSeCodeNm === '현재' 또는 공란)
    if (cleanStr(it.clsSeCodeNm) && cleanStr(it.clsSeCodeNm) !== "현재") continue;
    const s = scoreUnitMatch(
      dongNm,
      hoNm,
      effectiveIsUg,
      it.buldDongNm,
      it.buldHoNm,
      "",
      it.buldFloorNm,
      it.buldFloorNm
    );
    if (s > bestShareScore) {
      bestShareScore = s;
      bestShare = it;
    }
  }

  let landShare = null;
  if (bestShare && cleanStr(bestShare.ldaQotaRate)) {
    const rate = cleanStr(bestShare.ldaQotaRate);
    let m2 = null;
    let totalLandM2 = null;
    if (rate.includes("/")) {
      const [numPart, denPart] = rate.split("/");
      m2 = toNum(numPart, null);
      totalLandM2 = toNum(denPart, null);
    } else {
      m2 = toNum(rate, null);
    }
    landShare = {
      raw: rate,
      m2: m2 !== null ? round2(m2) : null,
      pyung: m2 !== null ? toPyung(m2) : null,
      totalLandM2: totalLandM2 !== null ? round2(totalLandM2) : null,
      lastUpdtDt: cleanStr(bestShare.lastUpdtDt),
    };
  }

  // 4. 공동주택 공시가격(getApartHousingPriceAttr) 매칭 — 최신 연/월/갱신일 우선
  let bestApartPrice = null;
  let bestPriceKey = -1;
  for (const it of apartPriceItems) {
    const s = scoreUnitMatch(
      dongNm,
      hoNm,
      effectiveIsUg,
      it.dongNm,
      it.hoNm,
      "",
      it.floorNm,
      it.floorNm
    );
    if (s < 0) continue;
    // 매칭 점수 + 최신 연도 가중치
    const yr = toNum(it.stdrYear, 0);
    const mt = toNum(it.stdrMt, 0);
    const compositeKey = s * 1_000_000 + yr * 100 + mt;
    if (
      compositeKey > bestPriceKey ||
      (compositeKey === bestPriceKey &&
        cleanStr(it.lastUpdtDt) > cleanStr(bestApartPrice?.lastUpdtDt))
    ) {
      bestPriceKey = compositeKey;
      bestApartPrice = it;
    }
  }

  const housingPrice = bestApartPrice
    ? {
        type: "공동주택",
        price: toNum(bestApartPrice.pblntfPc, 0),
        stdrYear: cleanStr(bestApartPrice.stdrYear),
        stdrMt: cleanStr(bestApartPrice.stdrMt).padStart(2, "0"),
        prvuseAr: toNum(bestApartPrice.prvuseAr, null),
        aphusNm: cleanStr(bestApartPrice.aphusNm),
        aphusSeCodeNm: cleanStr(bestApartPrice.aphusSeCodeNm),
        lastUpdtDt: cleanStr(bestApartPrice.lastUpdtDt),
      }
    : null;

  // 해당 동 표제부 매칭 (동별 층수/위반/승강기 보완)
  const matchedDongTitle =
    dongTitles.find(
      (d) =>
        normalizeDong(d.dongNm) &&
        normalizeDong(d.dongNm) === normalizeDong(dongNm)
    ) ||
    dongTitles[0] ||
    null;

  // 해당층 문자열 구성
  const rawFlrNo = bestExpos?.flrNo ?? matchedAreaRows[0]?.flrNo ?? "";
  const rawFlrGb = cleanStr(bestExpos?.flrGbCdNm || matchedAreaRows[0]?.flrGbCdNm);
  let floorDisplay = "";
  let flrNoSigned = "";
  if (rawFlrNo !== "" && rawFlrNo !== null && rawFlrNo !== undefined) {
    const nStr = cleanStr(rawFlrNo);
    if (effectiveIsUg && !nStr.startsWith("-")) {
      flrNoSigned = `-${nStr}`;
      floorDisplay = `지하 ${nStr}층`;
    } else if (nStr.startsWith("-")) {
      flrNoSigned = nStr;
      floorDisplay = `지하 ${nStr.slice(1)}층`;
    } else {
      flrNoSigned = nStr;
      floorDisplay = `${nStr}층`;
    }
  } else if (rawFlrGb) {
    floorDisplay = rawFlrGb;
  }

  const unitViol =
    cleanStr(bestExpos?.violBldYn).toUpperCase() === "Y" ||
    matchedDongTitle?.violBldYn === "Y"
      ? "Y"
      : "N";

  return {
    dongNm: cleanStr(bestExpos?.dongNm || dongNm),
    hoNm: cleanStr(bestExpos?.hoNm || hoNm),
    flrNo: flrNoSigned,
    floorDisplay,
    isUnderground: effectiveIsUg,
    dongGrndFlrCnt: matchedDongTitle?.grndFlrCnt ?? null,
    dongUgrndFlrCnt: matchedDongTitle?.ugrndFlrCnt ?? null,
    exclusiveArea: exclusiveArea > 0 ? exclusiveArea : null,
    exclusivePyung: exclusiveArea > 0 ? toPyung(exclusiveArea) : null,
    residentialCommonArea:
      residentialCommonArea > 0 ? residentialCommonArea : 0,
    otherCommonArea: otherCommonArea > 0 ? otherCommonArea : 0,
    totalCommonArea: totalCommonArea > 0 ? totalCommonArea : 0,
    supplyArea: supplyArea > 0 ? supplyArea : null,
    supplyPyung: supplyArea > 0 ? toPyung(supplyArea) : null,
    contractArea: contractArea > 0 ? contractArea : null,
    contractPyung: contractArea > 0 ? toPyung(contractArea) : null,
    areaBreakdown,
    mainPurps: [...mainPurposes].join(", "),
    etcPurps: [...etcPurposes].join(", "),
    strctCdNm: unitStrct,
    violBldYn: unitViol,
    landShare,
    housingPrice,
    crtnDay: formatYmd(bestExpos?.crtnDay || matchedAreaRows[0]?.crtnDay),
  };
}

// ──────────────────────────────────────────────────────────────
// V-World 토지·공법상 이용제한·공시가격 파싱
// ──────────────────────────────────────────────────────────────
function parseLandAndRegulation({
  ladfrlItems,
  landUseItems,
  landCharItems,
  landPriceItems,
  indvdHouseItems,
  sigunguCd = "",
  building = null,
  flrItems = [],
}) {
  // 1. 토지대장 (ladfrlList)
  const lad = ladfrlItems[0] || null;
  const landArea = lad ? toNum(lad.lndpclAr, null) : null;
  const landLedger = lad
    ? {
        jimok: cleanStr(lad.lndcgrCodeNm),
        area: landArea,
        areaPyung: landArea ? toPyung(landArea) : null,
        posesnSeCodeNm: cleanStr(lad.posesnSeCodeNm),
        cnrsPsnCo: toNum(lad.cnrsPsnCo, 0),
        scale: cleanStr(lad.ladFrtlScNm),
        ldCodeNm: cleanStr(lad.ldCodeNm),
        mnnmSlno: cleanStr(lad.mnnmSlno),
        lastUpdtDt: cleanStr(lad.lastUpdtDt),
      }
    : null;

  // 2. 토지특성 (getLandCharacteristics) — 최신 1건 선택
  const sortedChar = [...landCharItems].sort((a, b) => {
    const y = toNum(b.stdrYear) - toNum(a.stdrYear);
    if (y !== 0) return y;
    const m = toNum(b.stdrMt) - toNum(a.stdrMt);
    if (m !== 0) return m;
    return cleanStr(b.lastUpdtDt).localeCompare(cleanStr(a.lastUpdtDt));
  });
  const lc = sortedChar[0] || null;
  const landChar = lc
    ? {
        stdrYear: cleanStr(lc.stdrYear),
        stdrMt: cleanStr(lc.stdrMt).padStart(2, "0"),
        prposArea1Nm: cleanStr(lc.prposArea1Nm),
        prposArea2Nm:
          cleanStr(lc.prposArea2Nm) === "지정되지않음"
            ? ""
            : cleanStr(lc.prposArea2Nm),
        roadSideCodeNm: cleanStr(lc.roadSideCodeNm),
        tpgrphHgCodeNm: cleanStr(lc.tpgrphHgCodeNm),
        tpgrphFrmCodeNm: cleanStr(lc.tpgrphFrmCodeNm),
        ladUseSittnNm: cleanStr(lc.ladUseSittnNm),
        lastUpdtDt: cleanStr(lc.lastUpdtDt),
      }
    : null;

  // 3. 토지이용계획 (getLandUseAttr) — 중복 제거 및 용도지역/지구/구역/토지거래허가구역 분류
  const dedupMap = new Map();
  let landUseLastUpdt = "";
  for (const item of landUseItems) {
    const name = cleanStr(item.prposAreaDstrcCodeNm);
    const code = cleanStr(item.prposAreaDstrcCode);
    const cnflc = cleanStr(item.cnflcAtNm); // 포함 / 저촉 / 접합
    const dt = cleanStr(item.lastUpdtDt);
    if (dt && dt > landUseLastUpdt) landUseLastUpdt = dt;
    if (!name) continue;
    const key = `${name}|${cnflc}`;
    if (!dedupMap.has(key)) {
      dedupMap.set(key, { name, code, cnflc });
    }
  }
  const allUseItems = [...dedupMap.values()];

  const zones = []; // 용도지역
  const districts = []; // 용도지구
  const areas = []; // 용도구역 (개발제한구역, 도시자연공원구역, 지구단위계획구역 등)
  const others = []; // 그 밖의 이용제한
  const landTradePermit = []; // 토지거래허가구역

  for (const item of allUseItems) {
    const { name, code, cnflc } = item;
    if (/토지거래/.test(name) || code === "UQQ600") {
      landTradePermit.push(item);
      continue;
    }
    if (
      code.startsWith("UQA") ||
      /^(제[123]종)?(전용|일반|준)?(주거|상업|공업|녹지)지역$|^(중심|근린|유통)상업지역$|^(계획|생산|보전)?관리지역$|^도시지역$|^농림지역$|^자연환경보전지역$/.test(
        name.replace(/\s+/g, "")
      )
    ) {
      zones.push(item);
    } else if (
      /지구$/.test(name) &&
      !/지구단위계획구역/.test(name)
    ) {
      districts.push(item);
    } else if (
      /(개발제한구역|도시자연공원구역|시가화조정구역|수산자원보호구역|입지규제최소구역|지구단위계획구역|정비구역|재개발|재건축|도시개발구역|소규모주택정비)/.test(
        name
      )
    ) {
      areas.push(item);
    } else {
      others.push(item);
    }
  }

  // 토지이용계획에 용도지역이 누락된 경우 토지특성의 용도지역으로 보완
  if (zones.length === 0 && landChar?.prposArea1Nm) {
    zones.push({ name: landChar.prposArea1Nm, code: "", cnflc: "포함" });
    if (landChar.prposArea2Nm) {
      zones.push({ name: landChar.prposArea2Nm, code: "", cnflc: "포함" });
    }
  }

  // 주 용도지역 기반 법정 건폐율·용적률 상한 참고 조회
  const primaryZoneName =
    zones.find((z) => ZONE_LIMITS[z.name])?.name ||
    (landChar?.prposArea1Nm && ZONE_LIMITS[landChar.prposArea1Nm]
      ? landChar.prposArea1Nm
      : "");
  const statutoryLimits = primaryZoneName ? ZONE_LIMITS[primaryZoneName] : null;

  // 4. 개별공시지가 (getIndvdLandPriceAttr) — 최신 1건
  const sortedLP = [...landPriceItems].sort((a, b) => {
    const y = toNum(b.stdrYear) - toNum(a.stdrYear);
    if (y !== 0) return y;
    const m = toNum(b.stdrMt) - toNum(a.stdrMt);
    if (m !== 0) return m;
    return cleanStr(b.lastUpdtDt).localeCompare(cleanStr(a.lastUpdtDt));
  });
  const lp = sortedLP[0] || null;
  const pricePerM2 = lp ? toNum(lp.pblntfPclnd, 0) : 0;
  const landPrice = lp
    ? {
        pricePerM2,
        totalLandValue:
          pricePerM2 > 0 && landArea ? Math.round(pricePerM2 * landArea) : null,
        stdrYear: cleanStr(lp.stdrYear),
        stdrMt: cleanStr(lp.stdrMt).padStart(2, "0"),
        pblntfDe: cleanStr(lp.pblntfDe),
        stdLandAt: cleanStr(lp.stdLandAt),
        lastUpdtDt: cleanStr(lp.lastUpdtDt),
      }
    : null;

  // 5. 개별주택 공시가격 (getIndvdHousingPriceAttr — 단독/다가구용)
  const sortedIH = [...indvdHouseItems].sort((a, b) => {
    const y = toNum(b.stdrYear) - toNum(a.stdrYear);
    if (y !== 0) return y;
    const m = toNum(b.stdrMt) - toNum(a.stdrMt);
    if (m !== 0) return m;
    return cleanStr(b.lastUpdtDt).localeCompare(cleanStr(a.lastUpdtDt));
  });
  const ih = sortedIH[0] || null;
  const indvdHousingPrice = ih
    ? {
        type: "개별주택",
        price: toNum(ih.housePc, 0),
        stdrYear: cleanStr(ih.stdrYear),
        stdrMt: cleanStr(ih.stdrMt).padStart(2, "0"),
        ladRegstrAr: toNum(ih.ladRegstrAr, null),
        bldAllTotAr: toNum(ih.bldAllTotAr, null),
        lastUpdtDt: cleanStr(ih.lastUpdtDt),
      }
    : null;

  const regulation = evaluateRegulationZones({
    sigunguCd,
    ldCodeNm: landLedger?.ldCodeNm || "",
    building,
    flrItems,
  });

  // V-World 필지 조회에서 누락된 광역 아파트 토지거래허가구역 보강
  const hasVworldPermit = landTradePermit.length > 0;
  if (regulation.broadAptPermit.applied && !hasVworldPermit) {
    landTradePermit.push({
      name: "토지거래허가구역 (광역 아파트 지정)",
      code: "GOV_APT_PERMIT",
      cnflc: `해당 (${regulation.broadAptPermit.period})`,
      source: "notice",
    });
  }

  return {
    landLedger,
    landChar,
    landUse: {
      zones,
      districts,
      areas,
      others,
      landTradePermit,
      hasLandTradePermit: landTradePermit.length > 0,
      hasVworldLandTradePermit: hasVworldPermit,
      broadAptPermit: regulation.broadAptPermit,
      speculation: regulation.speculation,
      primaryZoneName,
      statutoryLimits,
      lastUpdtDt: landUseLastUpdt,
    },
    landPrice,
    indvdHousingPrice,
  };
}

// ──────────────────────────────────────────────────────────────
// 과태료 예방 경고 레이더 (5대 핵심 리스크 자동 판별)
// ──────────────────────────────────────────────────────────────
function analyzeRiskRadar({ building, selectedUnit, landData, floors = [] }) {
  const risks = [];

  // 1. 위반건축물 여부
  const isViolBuilding = building?.violBldYn === "Y";
  const isViolUnit = selectedUnit?.violBldYn === "Y";
  if (isViolBuilding || isViolUnit) {
    risks.push({
      id: "violation",
      level: "danger",
      title: "위반건축물 등재 감지",
      badge: "위반건축물",
      summary:
        "건축물대장에 위반건축물 표기가 확인되었습니다. 계약 전 위반 내용·이행강제금·대출 제한 여부를 반드시 설명·기재하세요.",
      guide:
        "확인·설명서 ① '위반건축물 여부'에 [위반] 체크 및 위반내용(건축물대장 변동사항 기준) 필수 기재",
    });
  } else {
    risks.push({
      id: "violation",
      level: "safe",
      title: "위반건축물 미감지",
      badge: "위반 정상",
      summary:
        "공공 API 조회 기준 위반건축물 표기가 없습니다. (단, 발급 원본 건축물대장 '변동사항'란 최종 대조 필수)",
      guide: "확인·설명서 ① '위반건축물 여부' [적법] 기재 전 원본 대장 대조",
    });
  }

  // 2. 전유부/층별 용도 불일치 의심 (근생빌라·업무시설·불법 용도변경)
  const purposeCorpus = [
    selectedUnit?.mainPurps,
    selectedUnit?.etcPurps,
    !building?.isCollective ? building?.mainPurpsCdNm : "",
    !building?.isCollective ? building?.etcPurps : "",
  ]
    .filter(Boolean)
    .join(" ");

  const matchedNonRes = NON_RESIDENTIAL_KEYWORDS.filter((kw) =>
    purposeCorpus.includes(kw)
  );
  // 일반건축물(다가구 등)의 경우 층별개요에 근린생활시설이 섞여있는지 체크
  const nonResFloors = !building?.isCollective
    ? floors.filter((f) =>
        NON_RESIDENTIAL_KEYWORDS.some((kw) =>
          `${f.mainPurps} ${f.etcPurps}`.includes(kw)
        )
      )
    : [];

  if (matchedNonRes.length > 0) {
    risks.push({
      id: "purpose_mismatch",
      level: "danger",
      title: "주거용 용도 불일치(근생·비주거) 의심",
      badge: "용도불일치 의심",
      summary: `대장상 용도에 비주거 항목(${matchedNonRes.join(", ")})이 포함되어 있습니다. 주거용으로 사용 중이라면 불법 용도변경·보증보험 가입불가·이행강제금 위험을 반드시 고지해야 합니다.`,
      guide:
        "확인·설명서 ① '건축물대장상 용도'와 '실제 이용용도'를 구분해 정확히 기재하고, 비주거(근생 등)인 경우 확인·설명서(Ⅱ) 서식 적용 여부 검토",
    });
  } else if (nonResFloors.length > 0) {
    risks.push({
      id: "purpose_mismatch",
      level: "warning",
      title: "건물 내 근린생활시설(비주거) 층 혼재",
      badge: "근생층 혼재",
      summary: `층별개요 중 ${nonResFloors
        .map((f) => `${f.flrNoNm}(${f.etcPurps || f.mainPurps})`)
        .slice(0, 3)
        .join(", ")}에 비주거 용도가 존재합니다. 거래 호실이 해당 층인지 확인하세요.`,
      guide: "거래 대상 층의 건축물대장상 용도와 실제 주거 이용 여부 교차 확인",
    });
  } else if (building?.isCollective && !selectedUnit) {
    risks.push({
      id: "purpose_mismatch",
      level: "info",
      title: "전유부 용도 판별 대기 (호수 선택 필요)",
      badge: "호수 선택",
      summary:
        "집합건물입니다. 동·호수를 선택하면 해당 호실의 전유부 용도(근생빌라 여부 등)를 정밀 판별합니다.",
      guide: "상단 동·호수 드롭다운에서 거래 호실을 선택해 주세요.",
    });
  } else {
    risks.push({
      id: "purpose_mismatch",
      level: "safe",
      title: "건축물대장상 주거용도 일치",
      badge: "주거용도 정상",
      summary: `대장상 용도(${
        selectedUnit?.mainPurps || building?.mainPurpsCdNm || "주택"
      })가 주거용 확인·설명서(Ⅰ) 대상과 일치합니다.`,
      guide: "현장 방문 시 무단 방쪼개기·발코니 무단확장 여부만 추가 확인",
    });
  }

  // 3. 토지거래허가구역 포함/저촉 (V-World 필지 조회 + 광역 아파트 지정 교차 판별)
  const broadPermit = landData?.landUse?.broadAptPermit;
  if (landData?.landUse?.hasLandTradePermit) {
    const cnflcStr = landData.landUse.landTradePermit
      .map((x) => `${x.name}(${x.cnflc})`)
      .join(", ");
    risks.push({
      id: "land_trade_permit",
      level: "danger",
      title: "토지거래허가구역 포함/저촉",
      badge: "토지거래허가구역",
      summary: `${cnflcStr}에 해당합니다. 매매 시 구청 사전 허가 및 실거주 의무(4개월 내 전입·2년 실거주, 대지지분 기준 면적 충족 여부 포함) 미안내 시 계약 무효·분쟁 위험이 매우 높습니다.`,
      guide:
        "확인·설명서 ③ '허가·신고 구역 여부' [토지거래허가구역] 체크 + 실거주 의무·허가 조건 특약 기재 (매매·교환 필수 · 임대차는 ③ 생략 가능)",
    });
  } else if (broadPermit?.inRegion && broadPermit?.isMultiFamily) {
    risks.push({
      id: "land_trade_permit",
      level: "safe",
      title: "토지거래허가구역 미감지 (비아파트 추가 확인)",
      badge: "비아파트 확인",
      summary: `${broadPermit.regionLabel}은 아파트 광역 토지거래허가구역이나 본 물건은 연립·다세대입니다. 동일 단지 내 아파트 1개 동 이상 포함 또는 신속통합기획·재개발 등 개별 지번 지정 여부를 확인하세요.`,
      guide: "토지이음(eum.go.kr)에서 지번별 개별 허가구역 지정 여부만 최종 확인",
    });
  } else {
    risks.push({
      id: "land_trade_permit",
      level: "safe",
      title: "토지거래허가구역 미해당",
      badge: "허가구역 없음",
      summary: "토지이용계획 API 및 광역 아파트 지정 기준 토지거래허가구역 해당 내역이 없습니다.",
      guide: "최신 고시 변경 가능성만 토지이음(eum.go.kr)에서 최종 확인",
    });
  }

  // 3-2. 투기지역 여부 (토지투기지역 / 주택투기지역 / 투기과열지구)
  const spec = landData?.landUse?.speculation;
  if (spec?.checkedLabels?.length > 0) {
    const labelStr = spec.checkedLabels.join(", ");
    risks.push({
      id: "speculation_zone",
      level: "warning",
      title: `${labelStr} 지정 지역`,
      badge: spec.checkedLabels.join("·"),
      summary: `${spec.regionLabel} 소재로 ${labelStr}에 해당합니다 (${spec.updatedAt} 고시 반영). 분양권 전매제한·재건축/재개발 조합원 지위 양도제한 및 대출 규제가 적용됩니다.`,
      guide: `확인·설명서 ③ '투기지역 여부' [${labelStr}] 체크 (매매·교환 필수 · 임대차는 ③ 생략 가능 / 토지·주택투기지역은 전국 해제 상태)`,
    });
  } else if (spec) {
    risks.push({
      id: "speculation_zone",
      level: "safe",
      title: "투기지역·투기과열지구 미해당",
      badge: "투기지역 없음",
      summary: `${spec.updatedAt} 고시 기준 토지투기지역·주택투기지역·투기과열지구 지정 내역이 없습니다.`,
      guide: "확인·설명서 ③ '투기지역 여부' 해당없음 (임대차는 ③ 생략 가능 · 정부 고시 변동 시 국토부 공고 확인)",
    });
  }

  // 4. 내진설계 적용 여부
  if (building?.seismicStatus === "not_applied") {
    risks.push({
      id: "seismic",
      level: "warning",
      title: "내진설계 미적용 건축물",
      badge: "내진 미적용",
      summary: `건축물대장 표제부상 내진설계 적용여부가 '미적용(0)'으로 확인됩니다${
        building.aprYear ? ` (사용승인 ${building.aprYear}년)` : ""
      }. 확인·설명서 필수 기재 항목입니다.`,
      guide: "확인·설명서 ① '내진설계 적용여부'에 [미적용] 체크 (임의 공란 금지)",
    });
  } else if (building?.seismicStatus === "unknown") {
    risks.push({
      id: "seismic",
      level: "warning",
      title: "내진설계 대장 미기재",
      badge: "내진 확인필요",
      summary:
        "건축물대장 API에 내진설계 적용 여부가 기재되어 있지 않습니다. 발급 원본 건축물대장을 확인해 기재하세요.",
      guide: "원본 건축물대장 '내진설계 적용여부/내진능력' 란 확인 후 기재",
    });
  } else if (building?.seismicStatus === "applied") {
    risks.push({
      id: "seismic",
      level: "safe",
      title: "내진설계 적용 건축물",
      badge: "내진 적용",
      summary: `건축물대장상 내진설계 '적용'${
        building.seismicAbility ? ` (내진능력: ${building.seismicAbility})` : ""
      }으로 확인됩니다.`,
      guide: `확인·설명서 ① '내진설계 적용여부' [적용]${
        building.seismicAbility ? `, 내진능력 '${building.seismicAbility}'` : ""
      } 기재`,
    });
  }

  // 5. 토지대장 vs 건축물대장 대지면적 차이
  const ladArea = landData?.landLedger?.area;
  const bldPlatArea = building?.platArea;
  if (ladArea && bldPlatArea) {
    const diff = round2(Math.abs(ladArea - bldPlatArea));
    if (diff >= 0.5) {
      risks.push({
        id: "area_diff",
        level: "warning",
        title: `토지대장 vs 건축물대장 면적 차이 (${diff}㎡)`,
        badge: `면적차이 ${diff}㎡`,
        summary: `토지대장 면적(${ladArea}㎡)과 건축물대장 대지면적(${bldPlatArea}㎡)이 ${diff}㎡ 다릅니다. 도로 후퇴(건축선)·분할·지적재조사 등이 원인일 수 있습니다.`,
        guide:
          "확인·설명서 ① 토지 '면적'은 토지대장 기준 기재 후, 대지면적 차이를 특약·비고로 설명 권장",
      });
    } else {
      risks.push({
        id: "area_diff",
        level: "safe",
        title: "토지·건축물 대지면적 일치",
        badge: "면적 일치",
        summary: `토지대장(${ladArea}㎡)과 건축물대장 대지면적(${bldPlatArea}㎡)이 일치합니다.`,
        guide: "확인·설명서 ① 토지면적 정상 기재",
      });
    }
  } else {
    risks.push({
      id: "area_diff",
      level: "info",
      title: "대지면적 교차대조 일부 누락",
      badge: "면적 확인필요",
      summary:
        "토지대장 또는 건축물대장 대지면적 중 일부가 미기재 상태입니다(지번 복수필지·총괄표제부 등). 원본 장부를 대조하세요.",
      guide: "토지대장 발급본 기준 면적 확인 후 기재",
    });
  }

  return risks;
}

// ──────────────────────────────────────────────────────────────
// 동·호 목록 트리 생성 (집합건물 드롭다운용)
// ──────────────────────────────────────────────────────────────
function buildUnitDirectory(exposItems, exposAreaItems, ldaregItems, apartPriceItems, dongTitles, isCompleteCache) {
  const unitsByDong = {};
  const seen = new Set();

  for (const it of exposItems) {
    const dong = cleanStr(it.dongNm) || "(단일동)";
    const ho = cleanStr(it.hoNm);
    if (!ho) continue;
    const flrGb = cleanStr(it.flrGbCdNm);
    const flrNo = cleanStr(it.flrNo);
    const isUg = isUndergroundIndicator(ho, flrGb, flrNo);
    const key = `${dong}|${ho}|${isUg ? "B" : "G"}`;
    if (seen.has(key)) continue;
    seen.add(key);

    if (!unitsByDong[dong]) unitsByDong[dong] = [];
    const labelSuffix =
      isUg && !/지하|지층|B/i.test(ho) ? ` (지하${flrNo ? ` ${flrNo}층` : ""})` : "";
    const unitEntry = {
      dongNm: cleanStr(it.dongNm),
      dongKey: dong,
      hoNm: ho,
      label: `${ho}${ho.endsWith("호") ? "" : "호"}${labelSuffix}`,
      flrNo,
      flrGbCdNm: flrGb,
      isUnderground: isUg,
      mgmBldrgstPk: cleanStr(it.mgmBldrgstPk),
      violBldYn: cleanStr(it.violBldYn).toUpperCase() === "Y" ? "Y" : "N",
    };

    // 소·중규모 건물은 초기 응답에 전유 상세를 미리 결합해 드롭다운 전환 0ms 달성
    if (isCompleteCache) {
      unitEntry.detail = matchUnitDetails({
        dongNm: unitEntry.dongNm,
        hoNm: unitEntry.hoNm,
        isUndergroundHint: isUg,
        exposItems: [it],
        exposAreaItems,
        ldaregItems,
        apartPriceItems,
        dongTitles,
      });
    }

    unitsByDong[dong].push(unitEntry);
  }

  // 각 동 내 호수 정렬 (지하층 먼저, 이후 층수·호수 자연정렬)
  for (const dong of Object.keys(unitsByDong)) {
    unitsByDong[dong].sort((a, b) => {
      if (a.isUnderground !== b.isUnderground) return a.isUnderground ? -1 : 1;
      const fa = toNum(a.flrNo, 999);
      const fb = toNum(b.flrNo, 999);
      if (fa !== fb) return fa - fb;
      return naturalCompare(a.hoNm, b.hoNm);
    });
  }

  const dongList = Object.keys(unitsByDong).sort(naturalCompare);
  return { dongList, unitsByDong };
}

// ──────────────────────────────────────────────────────────────
// CORS 허용 출처 관리 & 모드별 요청 핸들러
// ──────────────────────────────────────────────────────────────
const ALLOWED_EXACT_ORIGINS = new Set([
  "https://reuni.kr",
  "https://www.reuni.kr",
  "https://consult-diary-ea1a.vercel.app",
  "null", // 로컬 file:// 테스트 허용
]);

function isAllowedOrigin(origin) {
  if (!origin) return false;
  if (ALLOWED_EXACT_ORIGINS.has(origin)) return true;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return true;
  if (/^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin)) return true;
  return false;
}

function applyCorsHeaders(req, res) {
  const origin = cleanStr(req?.headers?.origin);
  if (isAllowedOrigin(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
  }
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "no-store");
}

async function handleStatsMode(res) {
  const stats = await callSupabaseStatsRpc("get_korealtor_query_stats");
  return res.status(200).json({
    ok: true,
    mode: "stats",
    stats,
  });
}

async function searchVworldAddress(vworldKey, queryText, category) {
  const params = new URLSearchParams({
    service: "search",
    request: "search",
    version: "2.0",
    crs: "EPSG:4326",
    size: "5",
    page: "1",
    query: queryText,
    type: "address",
    category,
    format: "json",
    errorformat: "json",
    key: vworldKey,
    domain: VWORLD_DOMAIN,
  });
  const url = `https://api.vworld.kr/req/search?${params.toString()}`;
  const r = await fetchWithTimeout(
    url,
    { headers: { Referer: VWORLD_DOMAIN, "User-Agent": "Mozilla/5.0" } },
    8000
  );
  if (r.ok && r.data?.response?.status === "OK") {
    return asArray(r.data.response.result?.items);
  }
  return [];
}

function pnuToFields(pnuStr, parcelAddr = "", roadAddr = "") {
  const pnuClean = cleanStr(pnuStr).replace(/[^0-9]/g, "");
  if (pnuClean.length !== 19) return null;
  return {
    pnu: pnuClean,
    sigunguCd: pnuClean.slice(0, 5),
    bjdongCd: pnuClean.slice(5, 10),
    mountain: pnuClean[10] === "2" ? "Y" : "N",
    bun: String(Number(pnuClean.slice(11, 15))),
    ji: String(Number(pnuClean.slice(15, 19))),
    jibunAddr: cleanStr(parcelAddr),
    roadAddr: cleanStr(roadAddr),
  };
}

async function handleResolveMode(q, res, { vworldKey }) {
  const rawAddr = cleanStr(q.q || q.addr);
  if (!rawAddr || rawAddr.length < 3) {
    return res
      .status(400)
      .json({ ok: false, error: "변환할 주소(q)를 입력해 주세요." });
  }

  try {
    let resolved = null;
    const parcelItems = await searchVworldAddress(vworldKey, rawAddr, "parcel");
    for (const it of parcelItems) {
      const parsed = pnuToFields(
        it.id,
        it.address?.parcel || rawAddr,
        it.address?.road || ""
      );
      if (parsed) {
        resolved = parsed;
        break;
      }
    }

    if (!resolved) {
      const roadItems = await searchVworldAddress(vworldKey, rawAddr, "road");
      for (const it of roadItems) {
        const direct = pnuToFields(
          it.id,
          it.address?.parcel || "",
          it.address?.road || rawAddr
        );
        if (direct) {
          resolved = direct;
          break;
        }
        if (it.address?.parcel) {
          const pItems = await searchVworldAddress(
            vworldKey,
            it.address.parcel,
            "parcel"
          );
          for (const pit of pItems) {
            const parsed = pnuToFields(
              pit.id,
              pit.address?.parcel || it.address.parcel,
              it.address?.road || pit.address?.road || ""
            );
            if (parsed) {
              resolved = parsed;
              break;
            }
          }
          if (resolved) break;
        }
      }
    }

    if (!resolved) {
      return res.status(200).json({
        ok: false,
        mode: "resolve",
        error: "주소에 해당하는 필지(PNU)를 자동으로 찾지 못했습니다.",
      });
    }

    return res.status(200).json({
      ok: true,
      mode: "resolve",
      resolved,
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      mode: "resolve",
      error: "주소 변환 중 오류가 발생했습니다.",
      detail: err?.message || String(err),
    });
  }
}

async function handleUnitMode(
  q,
  res,
  { govKey, vworldKey, sigunguCd, bjdongCd, bun, ji, requestedPlat, pnu, reqDong, reqHo, reqIsUg }
) {
  if (!reqHo) {
    return res
      .status(400)
      .json({ ok: false, error: "조회할 호수(ho)를 지정해 주세요." });
  }
  const reqFlrNo = cleanStr(q.flrNo);
  const reqFlrGb = cleanStr(q.flrGbCdNm);
  const reqMgmPk = cleanStr(q.mgmBldrgstPk);
  const reqViol = cleanStr(q.violBldYn).toUpperCase() === "Y" ? "Y" : "N";

  // 참고: getBrExposInfo는 dongNm/hoNm 필터링을 지원하지 않으므로,
  // 전유공용면적(getBrExposPubuseAreaInfo)의 dongNm+hoNm 정밀 필터링과
  // mode=full에서 확보한 전유부 메타(flrNo/flrGbCdNm/mgmBldrgstPk/violBldYn)를 결합한다.
  const [areaItems, ldaregRes, apartPriceRes] = await Promise.all([
    fetchUnitExposArea(govKey, {
      sigunguCd,
      bjdongCd,
      platGbCd: requestedPlat,
      bun,
      ji,
      dongNm: reqDong,
      hoNm: reqHo,
    }),
    fetchVworldAllPages(
      vworldKey,
      "ldaregList",
      "ldaregVOList",
      "ldaregVOList",
      { pnu, numOfRows: 1000 },
      { maxPages: 5 }
    ),
    fetchVworldLatestYear(
      vworldKey,
      "getApartHousingPriceAttr",
      "apartHousingPrices",
      pnu,
      1000,
      5
    ),
  ]);

  const syntheticExpos =
    reqMgmPk || reqFlrNo || reqFlrGb
      ? [
          {
            dongNm: reqDong,
            hoNm: reqHo,
            flrNo: reqFlrNo,
            flrGbCdNm: reqFlrGb,
            mgmBldrgstPk: reqMgmPk,
            violBldYn: reqViol,
          },
        ]
      : [];

  const selectedUnit = matchUnitDetails({
    dongNm: reqDong,
    hoNm: reqHo,
    isUndergroundHint: reqIsUg,
    exposItems: syntheticExpos,
    exposAreaItems: areaItems,
    ldaregItems: ldaregRes.items,
    apartPriceItems: apartPriceRes.items,
  });

  return res.status(200).json({
    ok: true,
    mode: "unit",
    pnu,
    selectedUnit,
  });
}

async function handleFullMode(
  q,
  res,
  { govKey, vworldKey, sigunguCd, bjdongCd, bun, ji, requestedPlat, platCandidates, pnu, reqDong, reqHo, reqIsUg }
) {
  const baseGov = { sigunguCd, bjdongCd, bun, ji };

  const [
    titleRes,
    recapRes,
    basisRes,
    exposRes,
    exposAreaRes,
    flrRes,
    ladfrlRes,
    landUseRes,
    landCharRes,
    ldaregRes,
    landPriceRes,
    apartPriceRes,
    indvdHouseRes,
  ] = await Promise.all([
    fetchGovAllPages(
      govKey,
      "getBrTitleInfo",
      { ...baseGov, numOfRows: 100 },
      platCandidates,
      { maxPages: 5, concurrency: 5 }
    ),
    fetchGovWithPlatFallback(
      govKey,
      "getBrRecapTitleInfo",
      { ...baseGov, numOfRows: 10 },
      platCandidates
    ),
    fetchGovEndpoint(govKey, "getBrBasisOulnInfo", {
      ...baseGov,
      platGbCd: requestedPlat,
      numOfRows: 20,
    }),
    fetchGovAllPages(
      govKey,
      "getBrExposInfo",
      { ...baseGov, numOfRows: 100 },
      platCandidates,
      { maxPages: 50, concurrency: 10 }
    ),
    fetchGovAllPages(
      govKey,
      "getBrExposPubuseAreaInfo",
      { ...baseGov, numOfRows: 100 },
      platCandidates,
      { maxPages: 5, concurrency: 5, maxTotalToPaginate: 500 }
    ),
    fetchGovAllPages(
      govKey,
      "getBrFlrOulnInfo",
      { ...baseGov, numOfRows: 100 },
      platCandidates,
      { maxPages: 5, concurrency: 5 }
    ),
    fetchVworldEndpoint(vworldKey, "ladfrlList", {
      pnu,
      numOfRows: 10,
      pageNo: 1,
    }),
    fetchVworldEndpoint(vworldKey, "getLandUseAttr", {
      pnu,
      numOfRows: 100,
      pageNo: 1,
    }),
    fetchVworldLatestYear(
      vworldKey,
      "getLandCharacteristics",
      "landCharacteristicss",
      pnu,
      50
    ),
    fetchVworldAllPages(
      vworldKey,
      "ldaregList",
      "ldaregVOList",
      "ldaregVOList",
      { pnu, numOfRows: 1000 },
      { maxPages: 5 }
    ),
    fetchVworldLatestYear(
      vworldKey,
      "getIndvdLandPriceAttr",
      "indvdLandPrices",
      pnu,
      20
    ),
    fetchVworldLatestYear(
      vworldKey,
      "getApartHousingPriceAttr",
      "apartHousingPrices",
      pnu,
      1000,
      5
    ),
    fetchVworldLatestYear(
      vworldKey,
      "getIndvdHousingPriceAttr",
      "indvdHousingPrices",
      pnu,
      20
    ),
  ]);

  const ladfrlItems = extractVworldList(
    ladfrlRes.data,
    "ladfrlVOList",
    "ladfrlVOList"
  ).items;
  const landUseItems = extractVworldList(landUseRes.data, "landUses").items;
  const ldaregData = {
    items: ldaregRes.items,
    totalCount: ldaregRes.totalCount,
  };

  const building = buildBuildingSummary(
    titleRes.items,
    recapRes.items,
    basisRes.items
  );

  const landData = parseLandAndRegulation({
    ladfrlItems,
    landUseItems,
    landCharItems: landCharRes.items,
    landPriceItems: landPriceRes.items,
    indvdHouseItems: indvdHouseRes.items,
    sigunguCd,
    building,
    flrItems: flrRes.items,
  });

  // 층별개요 정돈 (일반건축물 필수 + 집합건물 참고)
  const floors = flrRes.items
    .map((it) => ({
      dongNm: cleanStr(it.dongNm),
      flrGbCdNm: cleanStr(it.flrGbCdNm),
      flrNo: toNum(it.flrNo, 0),
      flrNoNm: cleanStr(it.flrNoNm || `${it.flrNo}층`),
      strctCdNm: cleanStr(it.strctCdNm || it.etcStrct),
      mainPurps: cleanStr(it.mainPurpsCdNm),
      etcPurps: cleanStr(it.etcPurps),
      mainAtch: cleanStr(it.mainAtchGbCdNm),
      area: round2(toNum(it.area, 0)),
    }))
    .sort((a, b) => {
      const ugA = a.flrGbCdNm === "지하" ? -1 : a.flrGbCdNm === "옥탑" ? 2 : 1;
      const ugB = b.flrGbCdNm === "지하" ? -1 : b.flrGbCdNm === "옥탑" ? 2 : 1;
      if (ugA !== ugB) return ugA - ugB;
      return a.flrNo - b.flrNo;
    });

  // 집합건물 동·호 디렉토리 및 캐시 완료 여부 판단
  const isCollective = Boolean(
    building?.isCollective || exposRes.items.length > 0
  );
  const isCompleteUnitCache =
    exposAreaRes.totalCount <= exposAreaRes.items.length &&
    ldaregData.totalCount <= ldaregData.items.length &&
    apartPriceRes.totalCount <= apartPriceRes.items.length;

  const unitDirectory = isCollective
    ? buildUnitDirectory(
        exposRes.items,
        exposAreaRes.items,
        ldaregData.items,
        apartPriceRes.items,
        building?.dongTitles || [],
        isCompleteUnitCache
      )
    : { dongList: [], unitsByDong: {} };

  // 특정 동/호가 요청되었거나 집합건물의 첫 호실 자동 결합
  // 대단지(!isCompleteUnitCache)는 초기 선택 호실의 전유공용면적을 dongNm+hoNm으로 1회 정밀 조회해
  // 처음 표시되는 호실부터 전용/공용면적이 누락 없이 정확하게 채워지도록 보완
  let selectedUnit = null;
  const resolvedPlatGbCd =
    exposRes.platGbCd || titleRes.platGbCd || requestedPlat;

  if (isCollective && reqHo) {
    const areaForSelected = isCompleteUnitCache
      ? exposAreaRes.items
      : await fetchUnitExposArea(govKey, {
          sigunguCd,
          bjdongCd,
          platGbCd: resolvedPlatGbCd,
          bun,
          ji,
          dongNm: reqDong,
          hoNm: reqHo,
        });
    selectedUnit = matchUnitDetails({
      dongNm: reqDong,
      hoNm: reqHo,
      isUndergroundHint: reqIsUg,
      exposItems: exposRes.items,
      exposAreaItems:
        areaForSelected.length > 0 ? areaForSelected : exposAreaRes.items,
      ldaregItems: ldaregData.items,
      apartPriceItems: apartPriceRes.items,
      dongTitles: building?.dongTitles || [],
    });
  } else if (isCollective && unitDirectory.dongList.length > 0) {
    // 기본으로 첫 번째 동·첫 번째 호실을 선택하여 즉시 확인·설명서 항목을 채워 보여줌
    const firstDong = unitDirectory.dongList[0];
    const firstUnit = unitDirectory.unitsByDong[firstDong]?.[0];
    if (firstUnit) {
      if (firstUnit.detail) {
        selectedUnit = firstUnit.detail;
      } else {
        const areaForFirst = isCompleteUnitCache
          ? exposAreaRes.items
          : await fetchUnitExposArea(govKey, {
              sigunguCd,
              bjdongCd,
              platGbCd: resolvedPlatGbCd,
              bun,
              ji,
              dongNm: firstUnit.dongNm,
              hoNm: firstUnit.hoNm,
            });
        selectedUnit = matchUnitDetails({
          dongNm: firstUnit.dongNm,
          hoNm: firstUnit.hoNm,
          isUndergroundHint: firstUnit.isUnderground,
          exposItems: exposRes.items,
          exposAreaItems:
            areaForFirst.length > 0 ? areaForFirst : exposAreaRes.items,
          ldaregItems: ldaregData.items,
          apartPriceItems: apartPriceRes.items,
          dongTitles: building?.dongTitles || [],
        });
        firstUnit.detail = selectedUnit;
      }
    }
  }

  const riskRadar = analyzeRiskRadar({
    building,
    selectedUnit,
    landData,
    floors,
  });

  // 데이터 기준일 메타정보
  const dataDates = {
    queriedAt: new Date().toISOString(),
    buildingCrtnDay: building?.crtnDay || "",
    landLedgerUpdt: landData.landLedger?.lastUpdtDt || "",
    landUseUpdt: landData.landUse?.lastUpdtDt || "",
    landCharYear: landData.landChar?.stdrYear || "",
    landPriceYear: landData.landPrice?.stdrYear || "",
    landShareUpdt:
      selectedUnit?.landShare?.lastUpdtDt ||
      cleanStr(ldaregData.items[0]?.lastUpdtDt),
    apartPriceYear: apartPriceRes.stdrYear || "",
    indvdHouseYear: landData.indvdHousingPrice?.stdrYear || "",
    regulationUpdatedAt: REGULATION_UPDATED_AT,
  };

  // 공공데이터 본조회 성공 시 단순 누적 건수만 +1 (주소/PNU/호실 일체 미저장)
  // 빠른 테스트 버튼(sample=1) 및 내부 검증(nocount=1)은 집계 제외
  let stats = null;
  const hasPublicData = Boolean(building || landData.landLedger);
  const shouldCount =
    hasPublicData && cleanStr(q.sample) !== "1" && cleanStr(q.nocount) !== "1";
  if (shouldCount) {
    stats = await callSupabaseStatsRpc("increment_korealtor_query_count");
  }

  return res.status(200).json({
    ok: true,
    mode: "full",
    query: {
      sigunguCd,
      bjdongCd,
      platGbCd: titleRes.platGbCd || requestedPlat,
      bun,
      ji,
      pnu,
    },
    isCollective,
    isCompleteUnitCache,
    building,
    land: landData.landLedger,
    landChar: landData.landChar,
    landUse: landData.landUse,
    landPrice: landData.landPrice,
    indvdHousingPrice: landData.indvdHousingPrice,
    floors,
    unitDirectory,
    selectedUnit,
    riskRadar,
    dataDates,
    stats,
    counts: {
      titles: titleRes.items.length,
      recaps: recapRes.items.length,
      expos: exposRes.totalCount,
      exposFetched: exposRes.items.length,
      exposTruncated: Boolean(exposRes.truncated),
      exposAreas: exposAreaRes.totalCount,
      floors: flrRes.items.length,
      ldareg: ldaregData.totalCount,
      apartPrices: apartPriceRes.totalCount,
    },
    ...(cleanStr(q.debug) === "1"
      ? {
          debug: {
            region: process.env.VERCEL_REGION || "local",
            ladfrl: { ok: ladfrlRes.ok, status: ladfrlRes.status, error: ladfrlRes.error || null, raw: ladfrlRes.raw || null, keys: ladfrlRes.data ? Object.keys(ladfrlRes.data) : null },
            landUse: { ok: landUseRes.ok, status: landUseRes.status, error: landUseRes.error || null },
            ldareg: { ok: ldaregRes.ok, status: ldaregRes.status, error: ldaregRes.error || null },
          },
        }
      : {}),
  });
}

// ──────────────────────────────────────────────────────────────
// Vercel Serverless Request Handler
// ──────────────────────────────────────────────────────────────
export default async function handler(req, res) {
  applyCorsHeaders(req, res);

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "GET") {
    return res.status(405).json({ ok: false, error: "Method Not Allowed" });
  }

  const govKey = process.env.GOV_API_KEY || DEFAULT_GOV_KEY;
  const vworldKey = process.env.VWORLD_API_KEY || DEFAULT_VWORLD_KEY;

  const q = req.query || {};
  const mode = cleanStr(q.mode) || "full";

  if (mode === "stats") {
    return handleStatsMode(res);
  }
  if (mode === "resolve") {
    return handleResolveMode(q, res, { vworldKey });
  }

  const sigunguCd = cleanStr(q.sigunguCd).replace(/[^0-9]/g, "");
  const bjdongCd = cleanStr(q.bjdongCd).replace(/[^0-9]/g, "");
  const bunRaw = cleanStr(q.bun).replace(/[^0-9]/g, "");
  const jiRaw = cleanStr(q.ji).replace(/[^0-9]/g, "") || "0";
  const isMountain =
    cleanStr(q.mountain).toUpperCase() === "Y" || cleanStr(q.platGbCd) === "1";

  if (sigunguCd.length !== 5 || bjdongCd.length !== 5 || !bunRaw) {
    return res.status(400).json({
      ok: false,
      error:
        "필수 파라미터가 누락되었습니다. (sigunguCd 5자리, bjdongCd 5자리, bun 지번 본번 필요)",
    });
  }

  const bun = bunRaw.padStart(4, "0");
  const ji = jiRaw.padStart(4, "0");
  const requestedPlat = cleanStr(q.platGbCd) || (isMountain ? "1" : "0");
  const platCandidates = [...new Set([requestedPlat, "0", "1", "2"])];
  const pnu =
    cleanStr(q.pnu).length === 19
      ? cleanStr(q.pnu)
      : `${sigunguCd}${bjdongCd}${isMountain ? "2" : "1"}${bun}${ji}`;

  const commonParams = {
    govKey,
    vworldKey,
    sigunguCd,
    bjdongCd,
    bun,
    ji,
    requestedPlat,
    platCandidates,
    pnu,
    reqDong: cleanStr(q.dong),
    reqHo: cleanStr(q.ho),
    reqIsUg: cleanStr(q.isUnderground).toUpperCase() === "Y",
  };

  try {
    if (mode === "unit") {
      return await handleUnitMode(q, res, commonParams);
    }
    return await handleFullMode(q, res, commonParams);
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: "공공데이터 조회 중 서버 오류가 발생했습니다.",
      detail: err?.message || String(err),
    });
  }
}

export {
  evaluateRegulationZones,
  analyzeRiskRadar,
  isAllowedOrigin,
  applyCorsHeaders,
  pnuToFields,
};
