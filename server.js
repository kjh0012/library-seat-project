const express = require("express");
const cors = require("cors");
const axios = require("axios");

const app = express();
const PORT = 3000;

// 공공도서관 API 키
const LIBRARY_API_KEY = "0107a12f1897125317e8c63a6d3fa6559a3582535a934aa6a676b03ba7042f92";

// 기상청 초단기예보 API 키
const WEATHER_API_KEY = "0107a12f1897125317e8c63a6d3fa6559a3582535a934aa6a676b03ba7042f92";

console.log("LIBRARY_API_KEY exists:", !!LIBRARY_API_KEY);
console.log("WEATHER_API_KEY exists:", !!WEATHER_API_KEY);

app.use(cors());
app.use(express.json());

function normalizeHomepage(url) {
  if (!url) return "-";
  const value = String(url).trim();
  if (!value) return "-";
  if (value.startsWith("http://") || value.startsWith("https://")) return value;
  return `https://${value}`;
}

function formatTimeRange(start, end) {
  const s = String(start || "").trim();
  const e = String(end || "").trim();

  if (!s && !e) return "-";
  if (s.includes("운영안함") || e.includes("운영안함")) return "운영안함";

  if (s.length === 6 && e.length === 6) {
    return `${s.slice(0, 2)}:${s.slice(2, 4)} ~ ${e.slice(0, 2)}:${e.slice(2, 4)}`;
  }

  return `${s} ~ ${e}`;
}

function makeLibraryKey(item) {
  const id = String(item.pblibId || "").trim();
  const name = String(item.pblibNm || "").trim();
  const region = String(item.lclgvNm || "").trim();
  return `${id}__${name}__${region}`;
}

function makeDistrictKey(item) {
  const ctpvNm = String(item.ctpvNm || "").trim();
  const sggNm = String(item.sggNm || "").trim();
  const lclgvNm = String(item.lclgvNm || "").trim();

  if (ctpvNm || sggNm) return `${ctpvNm}__${sggNm}`;
  return lclgvNm || "UNKNOWN_DISTRICT";
}

// 위경도 -> 기상청 격자 변환
function latLonToGrid(lat, lon) {
  const RE = 6371.00877;
  const GRID = 5.0;
  const SLAT1 = 30.0;
  const SLAT2 = 60.0;
  const OLON = 126.0;
  const OLAT = 38.0;
  const XO = 43;
  const YO = 136;

  const DEGRAD = Math.PI / 180.0;
  const re = RE / GRID;
  const slat1 = SLAT1 * DEGRAD;
  const slat2 = SLAT2 * DEGRAD;
  const olon = OLON * DEGRAD;
  const olat = OLAT * DEGRAD;

  let sn =
    Math.tan(Math.PI * 0.25 + slat2 * 0.5) /
    Math.tan(Math.PI * 0.25 + slat1 * 0.5);
  sn = Math.log(Math.cos(slat1) / Math.cos(slat2)) / Math.log(sn);

  let sf = Math.tan(Math.PI * 0.25 + slat1 * 0.5);
  sf = (Math.pow(sf, sn) * Math.cos(slat1)) / sn;

  let ro = Math.tan(Math.PI * 0.25 + olat * 0.5);
  ro = (re * sf) / Math.pow(ro, sn);

  let ra = Math.tan(Math.PI * 0.25 + lat * DEGRAD * 0.5);
  ra = (re * sf) / Math.pow(ra, sn);

  let theta = lon * DEGRAD - olon;
  if (theta > Math.PI) theta -= 2.0 * Math.PI;
  if (theta < -Math.PI) theta += 2.0 * Math.PI;
  theta *= sn;

  const x = Math.floor(ra * Math.sin(theta) + XO + 0.5);
  const y = Math.floor(ro - ra * Math.cos(theta) + YO + 0.5);

  return { nx: x, ny: y };
}

// 초단기예보 발표시각 계산
function getUltraSrtBaseDateTime(now = new Date()) {
  const baseTimes = ["0230", "0530", "0830", "1130", "1430", "1730", "2030", "2330"];

  const kstNow = new Date(now.getTime() + 9 * 60 * 60 * 1000);

  let year = kstNow.getUTCFullYear();
  let month = String(kstNow.getUTCMonth() + 1).padStart(2, "0");
  let day = String(kstNow.getUTCDate()).padStart(2, "0");
  const hhmm = `${String(kstNow.getUTCHours()).padStart(2, "0")}${String(kstNow.getUTCMinutes()).padStart(2, "0")}`;

  let selected = null;

  for (const t of baseTimes) {
    if (hhmm >= t) selected = t;
  }

  if (!selected) {
    const yesterday = new Date(kstNow.getTime() - 24 * 60 * 60 * 1000);
    year = yesterday.getUTCFullYear();
    month = String(yesterday.getUTCMonth() + 1).padStart(2, "0");
    day = String(yesterday.getUTCDate()).padStart(2, "0");
    selected = "2330";
  }

  return {
    baseDate: `${year}${month}${day}`,
    baseTime: selected
  };
}

function ptyText(value) {
  const map = {
    "0": "강수 없음",
    "1": "비",
    "2": "비/눈",
    "3": "눈",
    "4": "소나기",
    "5": "빗방울",
    "6": "빗방울/눈날림",
    "7": "눈날림"
  };
  return map[String(value)] || "알 수 없음";
}

function skyText(value) {
  const map = {
    "1": "맑음",
    "3": "구름많음",
    "4": "흐림"
  };
  return map[String(value)] || "알 수 없음";
}

function buildWeatherMessage(hourly) {
  if (!hourly.length) {
    return {
      summary: "6시간 날씨 정보를 불러오지 못했습니다.",
      detail: [],
      probe: []
    };
  }

  const rainy = hourly.some(h => Number(h.PTY || 0) > 0);
  const shower = hourly.some(h => String(h.PTY) === "4");
  const snow = hourly.some(h => ["2", "3", "6", "7"].includes(String(h.PTY || "0")));

  // 초단기예보의 기온은 TMP가 아니라 T1H
  const temps = hourly
    .map(h => Number(h.T1H))
    .filter(v => !Number.isNaN(v));

  const minTmp = temps.length ? Math.min(...temps) : "-";
  const maxTmp = temps.length ? Math.max(...temps) : "-";

  const firstSky = skyText(hourly[0].SKY || "1");
  const rainHours = hourly.filter(h => Number(h.PTY || 0) > 0).length;

  let summary = `6시간 이내 대체로 ${firstSky}, 기온 ${minTmp}~${maxTmp}℃ 예상`;

  if (snow) {
    summary = "6시간 이내 눈 소식 가능성이 있어 미끄럼주의.";
  } else if (shower) {
    summary = "6시간 이내 소나기 가능성이 있어 우산 소지 추천.";
  } else if (rainy) {
    summary = `6시간 이내 비 소식이 ${rainHours}시간 예상되어 우산 소지 추천.`;
  } else if (typeof maxTmp === "number" && maxTmp >= 30) {
    summary = "6시간 이내 더울 수 있어 가벼운 옷차림과 물 소지 추천.";
  } else if (typeof minTmp === "number" && minTmp <= 5) {
    summary = "6시간 이내 쌀쌀할 수 있어 겉옷 준비를 추천.";
  }

  const detail = hourly.map(h => ({
    time: h.fcstTime,
    sky: skyText(h.SKY || "1"),
    pty: ptyText(h.PTY || "0"),
    tmp: Number(h.T1H || 0),
    rn1: h.RN1 || "-"
  }));

  // 검증용 raw 데이터
  const probe = hourly.slice(0, 3).map(h => ({
    time: h.fcstTime,
    SKY: h.SKY || "-",
    PTY: h.PTY || "-",
    T1H: h.T1H || "-",
    RN1: h.RN1 || "-"
  }));

  return { summary, detail, probe };
}

async function fetchUltraShortWeatherByGrid(nx, ny) {
  const { baseDate, baseTime } = getUltraSrtBaseDateTime();

  const url = "https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getUltraSrtFcst";

  const response = await axios.get(url, {
    params: {
      serviceKey: WEATHER_API_KEY,
      pageNo: 1,
      numOfRows: 1000,
      dataType: "JSON",
      base_date: baseDate,
      base_time: baseTime,
      nx,
      ny
    }
  });

  const items = response.data?.response?.body?.items?.item || [];
  const grouped = {};

  for (const item of items) {
    const time = item.fcstTime;
    if (!grouped[time]) grouped[time] = { fcstTime: time };
    grouped[time][item.category] = item.fcstValue;
  }

  const hourly = Object.values(grouped)
    .sort((a, b) => String(a.fcstTime).localeCompare(String(b.fcstTime)))
    .slice(0, 6);

  const weather = buildWeatherMessage(hourly);

  return {
    weatherSummary: weather.summary,
    weatherDetail: weather.detail,
    weatherProbe: weather.probe,
    weatherNx: nx,
    weatherNy: ny,
    weatherBaseDate: baseDate,
    weatherBaseTime: baseTime
  };
}

app.get("/api/library", async (req, res) => {
  try {
    const keyword = req.query.keyword || "";
    const pageNo = Number(req.query.pageNo || 1);
    const numOfRows = Number(req.query.numOfRows || 300);

    const base = "https://apis.data.go.kr/B551982/plr_v2";

    const readingRoomUrl =
  `${base}/rlt_rdrm_info_v2?serviceKey=${LIBRARY_API_KEY}&pageNo=${pageNo}&numOfRows=${numOfRows}&type=json`;

const libraryInfoUrl =
  `${base}/info_v2?serviceKey=${LIBRARY_API_KEY}&pageNo=1&numOfRows=300&type=json`;

console.log("readingRoomUrl:", readingRoomUrl);
console.log("libraryInfoUrl:", libraryInfoUrl);

    const [readingRoomResponse, libraryInfoResponse] = await Promise.all([
      axios.get(readingRoomUrl),
      axios.get(libraryInfoUrl)
    ]);

    let readingRooms = readingRoomResponse.data?.body?.item || [];
    let libraries = libraryInfoResponse.data?.body?.item || [];

    if (!Array.isArray(readingRooms)) readingRooms = readingRooms ? [readingRooms] : [];
    if (!Array.isArray(libraries)) libraries = libraries ? [libraries] : [];

    const libraryMap = new Map(
      libraries.map(lib => [makeLibraryKey(lib), lib])
    );

    let mergedItems = readingRooms.map(room => {
  const key = makeLibraryKey(room);
  const lib = libraryMap.get(key) || {};

  return {
    ...room,
    ctpvNm: lib.ctpvNm || room.ctpvNm || "",
    sggNm: lib.sggNm || room.sggNm || "",
    lat: Number(room.lat || lib.lat || 0),
    lot: Number(room.lot || lib.lot || 0),
    address: lib.pblibRoadNmAddr || "-",
    phone: lib.pblibTelno || "-",
    homepage: normalizeHomepage(lib.siteUrlAddr || "-"),
    closedDays: lib.clsrInfoExpln || "-",
    weekdayHours: formatTimeRange(lib.wkdyOperBgngTm, lib.wkdyOperEndTm),
    weekendHours: formatTimeRange(lib.wkndOperBgngTm, lib.wkndOperEndTm),
    holidayHours: formatTimeRange(lib.lhldyOperBgngTm, lib.lhldyOperEndTm)
  };
});

const soraeItems = mergedItems.filter(item =>
  (item.pblibNm || "").includes("광교홍재도서관")
);

console.log("광교홍재도서관 데이터:", soraeItems);

    if (keyword) {
      const lowerKeyword = keyword.toLowerCase();
      mergedItems = mergedItems.filter(item => {
        const libraryName = (item.pblibNm || "").toLowerCase();
        const regionName = (item.lclgvNm || "").toLowerCase();
        const readingRoomName = (item.rdrmNm || "").toLowerCase();

        return (
          libraryName.includes(lowerKeyword) ||
          regionName.includes(lowerKeyword) ||
          readingRoomName.includes(lowerKeyword)
        );
      });
    }

    // 시군구 단위로 그룹화
    const districtGroups = new Map();

    for (const item of mergedItems) {
      const districtKey = makeDistrictKey(item);

      if (!districtGroups.has(districtKey)) {
        districtGroups.set(districtKey, []);
      }

      districtGroups.get(districtKey).push(item);
    }

    const districtEntries = Array.from(districtGroups.entries());

    const weatherResults = await Promise.all(
      districtEntries.map(async ([districtKey, items]) => {
        const validItems = items.filter(x => Number(x.lat) && Number(x.lot));
        const representative = validItems[0] || items[0];

        if (!representative || !Number(representative.lat) || !Number(representative.lot)) {
          return [
            districtKey,
            {
              weatherSummary: "도서관 좌표가 없어 날씨를 확인할 수 없습니다.",
              weatherDetail: [],
              weatherProbe: [],
              weatherNx: "-",
              weatherNy: "-",
              weatherBaseDate: "-",
              weatherBaseTime: "-",
              weatherGroupKey: districtKey,
              weatherSourceLibrary: representative?.pblibNm || "-"
            }
          ];
        }

        const { nx, ny } = latLonToGrid(Number(representative.lat), Number(representative.lot));

        try {
          const weather = await fetchUltraShortWeatherByGrid(nx, ny);

          return [
            districtKey,
            {
              ...weather,
              weatherGroupKey: districtKey,
              weatherSourceLibrary: representative.pblibNm || "-"
            }
          ];
        } catch (e) {
          console.error("날씨 조회 실패:", districtKey, representative.pblibNm, e.message);

          return [
            districtKey,
            {
              weatherSummary: "날씨 정보를 불러오지 못했습니다.",
              weatherDetail: [],
              weatherProbe: [],
              weatherNx: nx,
              weatherNy: ny,
              weatherBaseDate: "-",
              weatherBaseTime: "-",
              weatherGroupKey: districtKey,
              weatherSourceLibrary: representative.pblibNm || "-"
            }
          ];
        }
      })
    );

    const districtWeatherMap = new Map(weatherResults);

    mergedItems = mergedItems.map(item => {
      const districtKey = makeDistrictKey(item);
      const weather = districtWeatherMap.get(districtKey);

      return {
        ...item,
        weatherSummary: weather?.weatherSummary || "날씨 정보를 불러오지 못했습니다.",
        weatherDetail: weather?.weatherDetail || [],
        weatherProbe: weather?.weatherProbe || [],
        weatherGroupKey: weather?.weatherGroupKey || districtKey,
        weatherNx: weather?.weatherNx || "-",
        weatherNy: weather?.weatherNy || "-",
        weatherBaseDate: weather?.weatherBaseDate || "-",
        weatherBaseTime: weather?.weatherBaseTime || "-",
        weatherSourceLibrary: weather?.weatherSourceLibrary || "-"
      };
    });

    console.log("전체 카드 수:", mergedItems.length);
    console.log("날씨 그룹 수:", districtGroups.size);
    console.log(
      "날씨 그룹 목록:",
      districtEntries.map(([key, items]) => ({
        key,
        count: items.length,
        sample: items[0]?.pblibNm || "-"
      }))
    );

    res.json({
      success: true,
      count: mergedItems.length,
      weatherGroupCount: districtGroups.size,
      items: mergedItems
    });
  } catch (error) {
  console.error("===== /api/library 서버 에러 시작 =====");
  console.error("에러 메시지:", error.message);

  if (error.code) {
    console.error("에러 코드:", error.code);
  }

  if (error.config) {
    console.error("요청 URL:", error.config.url);
    console.error("요청 params:", error.config.params);
  }

  if (error.response) {
    console.error("응답 상태코드:", error.response.status);
    console.error("응답 데이터:", JSON.stringify(error.response.data, null, 2));
  } else {
    console.error("error.response 없음");
  }

  console.error("===== /api/library 서버 에러 끝 =====");

  res.status(500).json({
    success: false,
    message: "데이터를 불러오지 못했습니다.",
    error: error.message
  });
}
});

app.listen(PORT, () => {
  console.log(`서버 실행 중: http://localhost:${PORT}`);
});