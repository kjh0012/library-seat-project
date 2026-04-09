const resultEl = document.getElementById("result");
const statusEl = document.getElementById("status");
const searchInput = document.getElementById("searchInput");
const searchBtn = document.getElementById("searchBtn");
const resetBtn = document.getElementById("resetBtn");

const totalCountEl = document.getElementById("totalCount");
const totalSeatsEl = document.getElementById("totalSeats");
const usedSeatsEl = document.getElementById("usedSeats");
const remainSeatsEl = document.getElementById("remainSeats");

let allItems = [];
let userLocation = null;
let currentFilter = "all";

async function loadLibraryData(keyword = "") {
  statusEl.textContent = "데이터를 불러오는 중...";
  resultEl.innerHTML = "";

  try {
    const url = `https://library-api-35jf.onrender.com/api/library?keyword=${encodeURIComponent(keyword)}`;
    const response = await fetch(url);

    if (!response.ok) {
      throw new Error(`HTTP 오류: ${response.status}`);
    }

    const data = await response.json();
    allItems = data.items || [];

    const sortedItems = applyExtraFilter(allItems);

    updateSummary(sortedItems);
    renderCards(sortedItems);

    statusEl.textContent = userLocation
      ? `총 ${sortedItems.length}개의 열람실 정보를 추천순으로 불러왔습니다.`
      : `총 ${sortedItems.length}개의 열람실 정보를 불러왔습니다. (위치 허용 시 추천순 정렬)`;

    requestUserLocationInBackground();
  } catch (error) {
    console.error("프론트 에러:", error);
    statusEl.textContent = "데이터를 불러오지 못했습니다.";
    resultEl.innerHTML = `
      <div class="empty-card">
        <p>오류 발생: ${error.message}</p>
      </div>
    `;
  }
}

function requestUserLocationInBackground() {
  if (userLocation) return;
  if (!navigator.geolocation) return;

  navigator.geolocation.getCurrentPosition(
    (position) => {
      userLocation = {
        lat: position.coords.latitude,
        lng: position.coords.longitude
      };

      let items = [...allItems];
      const keyword = searchInput.value.trim().toLowerCase();

      if (keyword) {
        items = items.filter(item => {
          const libraryName = (item.pblibNm || "").toLowerCase();
          const regionName = (item.lclgvNm || "").toLowerCase();
          const readingRoomName = (item.rdrmNm || "").toLowerCase();

          return (
            libraryName.includes(keyword) ||
            regionName.includes(keyword) ||
            readingRoomName.includes(keyword)
          );
        });
      }

      items = applyExtraFilter(items);
      updateSummary(items);
      renderCards(items);

      statusEl.textContent = keyword
        ? `검색 결과 ${items.length}건 (추천순 정렬)`
        : `총 ${items.length}개의 열람실 정보를 추천순으로 불러왔습니다.`;
    },
    (error) => {
      console.log("위치 권한 미허용 또는 위치 확인 실패:", error.message);
    },
    {
      enableHighAccuracy: true,
      timeout: 8000,
      maximumAge: 60000
    }
  );
}

function formatNumber(value) {
  return Number(value || 0).toLocaleString("ko-KR");
}

function formatDateTime(raw) {
  if (!raw || String(raw).length !== 14) return raw || "-";
  const s = String(raw);
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)} ${s.slice(8, 10)}:${s.slice(10, 12)}:${s.slice(12, 14)}`;
}

function updateSummary(items) {
  const totalCount = items.length;
  const totalSeats = items.reduce((sum, item) => sum + Number(item.tseatCnt || 0), 0);
  const usedSeats = items.reduce((sum, item) => sum + Number(item.useSeatCnt || 0), 0);
  const remainSeats = items.reduce((sum, item) => sum + Number(item.rmndSeatCnt || 0), 0);

  totalCountEl.textContent = formatNumber(totalCount);
  totalSeatsEl.textContent = formatNumber(totalSeats);
  usedSeatsEl.textContent = formatNumber(usedSeats);
  remainSeatsEl.textContent = formatNumber(remainSeats);
}

function getStatus(totalSeat, remainSeat) {
  if (totalSeat > 0 && remainSeat >= totalSeat * 0.5) {
    return { className: "good", text: "여유" };
  }
  if (totalSeat > 0 && remainSeat <= totalSeat * 0.2) {
    return { className: "bad", text: "혼잡" };
  }
  return { className: "normal", text: "보통" };
}

function toRad(value) {
  return (value * Math.PI) / 180;
}

function calculateDistanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function formatDistance(km) {
  if (!Number.isFinite(km) || km === null) return "위치 미확인";
  if (km < 1) {
    return `${Math.round(km * 1000)}m`;
  }
  return `${km.toFixed(2)}km`;
}

function makeKakaoRouteUrl(startLat, startLng, destName, destLat, destLng) {
  const fromName = encodeURIComponent("현재위치");
  const toName = encodeURIComponent(destName);
  return `https://map.kakao.com/link/by/car/${fromName},${startLat},${startLng}/${toName},${destLat},${destLng}`;
}

function makeNaverRouteUrl(destName, destLat, destLng) {
  const name = encodeURIComponent(destName);
  return `https://map.naver.com/v5/search/${name}?c=${destLng},${destLat},15,0,0,0,dh`;
}

function renderWeatherChips(weatherDetail) {
  if (!Array.isArray(weatherDetail) || weatherDetail.length === 0) {
    return "";
  }

  return weatherDetail.map(w => `
    <span class="weather-chip">
      ${String(w.time).slice(0, 2)}시 · ${w.sky} · ${w.pty} · ${w.tmp}℃
    </span>
  `).join("");
}

function parseTimeRangeToMinutes(timeRange) {
  if (!timeRange || timeRange === "-" || timeRange.includes("운영안함")) {
    return null;
  }

  const parts = timeRange.split("~").map(v => v.trim());
  if (parts.length !== 2) return null;

  const start = parts[0];
  const end = parts[1];

  if (!start.includes(":") || !end.includes(":")) return null;

  const [startHour, startMin] = start.split(":").map(Number);
  const [endHour, endMin] = end.split(":").map(Number);

  return {
    start: startHour * 60 + startMin,
    end: endHour * 60 + endMin
  };
}

function getTodayOperatingInfo(item) {
  const now = new Date();
  const day = now.getDay();
  const currentMinutes = now.getHours() * 60 + now.getMinutes();

  const isWeekend = day === 0 || day === 6;
  const todayHours = isWeekend ? item.weekendHours : item.weekdayHours;

  const parsed = parseTimeRangeToMinutes(todayHours);

  if (!parsed) {
    return {
      isOpen: false,
      remainingMinutes: 0,
      label: todayHours || "-"
    };
  }

  const isOpen = currentMinutes >= parsed.start && currentMinutes <= parsed.end;
  const remainingMinutes = isOpen ? parsed.end - currentMinutes : 0;

  return {
    isOpen,
    remainingMinutes,
    label: todayHours
  };
}

function getWeatherScoreInfo(item) {
  const weatherDetail = Array.isArray(item.weatherDetail) ? item.weatherDetail : [];
  const hasRain = weatherDetail.some(w => String(w.pty || "").includes("비"));
  const hasSnow = weatherDetail.some(w => String(w.pty || "").includes("눈"));
  const hasShower = weatherDetail.some(w => String(w.pty || "").includes("소나기"));

  if (hasSnow) {
    return {
      score: 2,
      reason: "눈 예보가 있어 이동 주의가 필요합니다."
    };
  }

  if (hasShower) {
    return {
      score: 5,
      reason: "소나기 가능성이 있어 우산 준비가 좋습니다."
    };
  }

  if (hasRain) {
    return {
      score: 4,
      reason: "비 예보가 있어 가까운 도서관이 유리합니다."
    };
  }

  return {
    score: 10,
    reason: "날씨가 비교적 안정적입니다."
  };
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function getRecommendation(item) {
  const totalSeat = Number(item.tseatCnt || 0);
  const remainSeat = Number(item.rmndSeatCnt || 0);

  const remainRatio = totalSeat > 0 ? remainSeat / totalSeat : 0;

  let seatScore = 0;
  if (totalSeat >= 5) {
    seatScore = Math.round(remainRatio * 45);
  }

  let distanceScore = 12;
  let distanceKm = null;

  if (userLocation && Number(item.lat) && Number(item.lot)) {
    distanceKm = calculateDistanceKm(
      userLocation.lat,
      userLocation.lng,
      Number(item.lat),
      Number(item.lot)
    );

    if (distanceKm <= 1) distanceScore = 25;
    else if (distanceKm <= 3) distanceScore = 20;
    else if (distanceKm <= 5) distanceScore = 15;
    else if (distanceKm <= 10) distanceScore = 8;
    else distanceScore = 3;
  }

  const operatingInfo = getTodayOperatingInfo(item);
  let operatingScore = 0;

  if (operatingInfo.isOpen) {
    if (operatingInfo.remainingMinutes >= 180) operatingScore = 20;
    else if (operatingInfo.remainingMinutes >= 60) operatingScore = 14;
    else operatingScore = 8;
  } else {
    operatingScore = 0;
  }

  const weatherInfo = getWeatherScoreInfo(item);
  const weatherScore = weatherInfo.score;

  let totalScore = seatScore + distanceScore + operatingScore + weatherScore;
  totalScore = clamp(totalScore, 0, 100);

  const reasons = [];

  if (distanceKm !== null) {
    if (distanceKm <= 2) reasons.push(`현재 위치에서 ${formatDistance(distanceKm)}로 가까움`);
    else reasons.push(`현재 위치에서 ${formatDistance(distanceKm)}`);
  } else {
    reasons.push("위치 미허용 상태");
  }

  if (totalSeat < 5) {
    reasons.push("소규모 열람실이라 좌석점수 제외");
  } else if (remainRatio >= 0.5) {
    reasons.push("좌석 여유 많음");
  } else if (remainRatio >= 0.2) {
    reasons.push("좌석 여유 보통");
  } else {
    reasons.push("좌석이 다소 부족함");
  }

  if (operatingInfo.isOpen) {
    if (operatingInfo.remainingMinutes >= 180) {
      reasons.push("운영시간 여유 있음");
    } else if (operatingInfo.remainingMinutes >= 60) {
      reasons.push("이용 가능 시간 충분");
    } else {
      reasons.push("운영 종료가 가까움");
    }
  } else {
    reasons.push("현재 운영시간 외");
  }

  let recommendationText = `${reasons.join(" · ")}.`;

  if (!operatingInfo.isOpen) {
    recommendationText = "현재 운영시간이 아니어서 추천도가 낮습니다.";
  } else if (totalScore >= 80) {
    recommendationText = `${reasons.join(" · ")}. 지금 방문 추천도가 높습니다.`;
  } else if (totalScore >= 60) {
    recommendationText = `${reasons.join(" · ")}. 무난하게 이용하기 좋습니다.`;
  } else {
    recommendationText = `${reasons.join(" · ")}. 다른 도서관과 비교해보는 것을 추천합니다.`;
  }

  let shortReason = "다른 도서관과 비교 추천";

  if (!operatingInfo.isOpen) {
    shortReason = "현재 운영시간 외";
  } else if (totalScore >= 80) {
    shortReason = "가깝고 좌석 여유가 많아 추천";
  } else if (totalScore >= 60) {
    shortReason = "무난하게 이용하기 좋음";
  } else {
    shortReason = "조건이 보통 수준";
  }

  return {
    score: totalScore,
    distanceKm,
    distanceText: formatDistance(distanceKm),
    reason: recommendationText,
    shortReason,
    weatherReason: weatherInfo.reason,
    isOpen: operatingInfo.isOpen,
    scoreBreakdown: {
      seatScore,
      distanceScore,
      operatingScore,
      weatherScore
    }
  };
}

function sortItemsByRecommendation(items) {
  return [...items].sort((a, b) => {
    const scoreA = getRecommendation(a).score;
    const scoreB = getRecommendation(b).score;
    return scoreB - scoreA;
  });
}

function applyExtraFilter(items) {
  switch (currentFilter) {
    case "recommended":
      return sortItemsByRecommendation(items);

    case "nearby":
      return sortItemsByRecommendation(items).filter(item => {
        const rec = getRecommendation(item);
        return rec.distanceKm !== null && rec.distanceKm <= 3;
      });

    case "manySeats":
      return sortItemsByRecommendation(items).filter(item => Number(item.rmndSeatCnt || 0) >= 10);

    case "openNow":
      return sortItemsByRecommendation(items).filter(item => getTodayOperatingInfo(item).isOpen);

    case "laptop":
      return sortItemsByRecommendation(items).filter(item => {
        const room = (item.rdrmNm || "").toLowerCase();
        return room.includes("노트북") || room.includes("pc") || room.includes("디지털");
      });

    default:
      return sortItemsByRecommendation(items);
  }
}

function renderCards(items) {
  if (!items.length) {
    const emptyMessage =
      currentFilter === "nearby"
        ? "현재 위치 기준 3km 이내 도서관이 없습니다. 다른 필터를 선택하거나 전체보기를 이용해 주세요."
        : "검색 결과가 없습니다.";

    resultEl.innerHTML = `
      <div class="empty-card">
        <p>${emptyMessage}</p>
      </div>
    `;
    bindRouteBoxes();
    return;
  }

  resultEl.innerHTML = items.map((item, index) => {
    const libraryName = item.pblibNm || "도서관명 없음";
    const readingRoomName = item.rdrmNm || "열람실명 없음";
    const regionName = item.lclgvNm || "-";
    const floorInfo = item.bldgFlrExpln || "-";

    const totalSeat = Number(item.tseatCnt || 0);
    const usedSeat = Number(item.useSeatCnt || 0);
    const remainSeat = Number(item.rmndSeatCnt || 0);

    const address = item.address || "-";
    const homepage = item.homepage || "-";
    const phone = item.phone || "-";
    const closedDays = item.closedDays || "-";
    const weekdayHours = item.weekdayHours || "-";
    const weekendHours = item.weekendHours || "-";
    const holidayHours = item.holidayHours || "-";
    const updatedAt = formatDateTime(item.totDt || "-");

    const weatherSummary = item.weatherSummary || "날씨 정보를 불러오지 못했습니다.";
    const weatherDetail = Array.isArray(item.weatherDetail) ? item.weatherDetail : [];
    const weatherGroupKey = item.weatherGroupKey || "-";
    const weatherNx = item.weatherNx || "-";
    const weatherNy = item.weatherNy || "-";
    const weatherSourceLibrary = item.weatherSourceLibrary || "-";
    const weatherBaseDate = item.weatherBaseDate || "-";
    const weatherBaseTime = item.weatherBaseTime || "-";
    const weatherProbe = Array.isArray(item.weatherProbe) ? item.weatherProbe : [];

    const seatRate = totalSeat > 0 ? Math.round((usedSeat / totalSeat) * 100) : 0;
    const status = getStatus(totalSeat, remainSeat);

    const lat = item.lat || "";
    const lng = item.lot || "";

    const recommendation = getRecommendation(item);

    return `
      <article class="card">
        <div class="card-header">
          <div>
            <h2>${libraryName}</h2>
            <p class="card-sub">${regionName} · ${readingRoomName}</p>
          </div>
          <span class="badge ${status.className}">${status.text}</span>
        </div>

        <div class="recommend-box compact">
          <div class="recommend-top">
            <div class="recommend-title">추천 분석</div>
            <div class="recommend-score">${recommendation.score}점</div>
          </div>

          <div class="recommend-desc compact-text">${recommendation.shortReason}</div>

          <div class="recommend-chip-row">
            <span class="recommend-chip">좌석 ${recommendation.scoreBreakdown.seatScore}점</span>
            <span class="recommend-chip">거리 ${recommendation.scoreBreakdown.distanceScore}점</span>
            <span class="recommend-chip">운영 ${recommendation.scoreBreakdown.operatingScore}점</span>
            <span class="recommend-chip">날씨 ${recommendation.scoreBreakdown.weatherScore}점</span>
          </div>

          <div class="recommend-meta compact-meta">
            ${recommendation.distanceText} · ${recommendation.weatherReason}
          </div>
        </div>

        <div class="section-title">열람실 실시간 현황</div>
        <div class="metrics">
          <div class="metric-card">
            <span>전체 좌석</span>
            <strong>${formatNumber(totalSeat)}</strong>
          </div>
          <div class="metric-card">
            <span>사용 좌석</span>
            <strong>${formatNumber(usedSeat)}</strong>
          </div>
          <div class="metric-card">
            <span>잔여 좌석</span>
            <strong>${formatNumber(remainSeat)}</strong>
          </div>
        </div>

        <div class="progress">
          <div class="progress-label">
            <span>좌석 사용률</span>
            <span>${seatRate}%</span>
          </div>
          <div class="progress-bar">
            <div class="progress-fill" style="width:${seatRate}%"></div>
          </div>
        </div>

        <div class="info-grid" style="margin-top:14px;">
          <div class="info-item">
            <div class="label">갱신 시각</div>
            <div class="value">${updatedAt}</div>
          </div>
        </div>

        <div class="section-title">도서관 기본정보</div>
        <div class="info-grid">
          <div class="info-item">
            <div class="label">주소</div>
            <div class="value">${address}</div>
          </div>
          <div class="info-item">
            <div class="label">전화번호</div>
            <div class="value">${phone}</div>
          </div>
          <div class="info-item">
            <div class="label">휴관일</div>
            <div class="value">${closedDays}</div>
          </div>
          <div class="info-item">
            <div class="label">평일</div>
            <div class="value">${weekdayHours}</div>
          </div>
          <div class="info-item">
            <div class="label">주말</div>
            <div class="value">${weekendHours}</div>
          </div>
          <div class="info-item">
            <div class="label">공휴일</div>
            <div class="value">${holidayHours}</div>
          </div>
          <div class="info-item">
            <div class="label">열람실 위치</div>
            <div class="value">${floorInfo}</div>
          </div>
        </div>

        ${homepage !== "-" ? `<a class="link-btn" href="${homepage}" target="_blank" rel="noopener noreferrer">홈페이지 바로가기</a>` : ""}

        <div class="weather-box">
          <div class="weather-title">6시간 날씨 한줄 안내</div>
          <div class="weather-text">${weatherSummary}</div>
          <div class="weather-hours">
            ${renderWeatherChips(weatherDetail)}
          </div>
        </div>

        <div class="route-note" style="margin-top:10px;">
          날씨기준: ${weatherGroupKey} / 격자: ${weatherNx}, ${weatherNy}<br>
          대표도서관: ${weatherSourceLibrary} / 발표기준: ${weatherBaseDate} ${weatherBaseTime}
        </div>

        <div class="route-note" style="margin-top:6px;">
          raw검증:
          ${weatherProbe.map(p => `[${p.time} SKY:${p.SKY} PTY:${p.PTY} T1H:${p.T1H} RN1:${p.RN1}]`).join(" ")}
        </div>

        <div
          class="route-box"
          data-index="${index}"
          data-lat="${lat}"
          data-lng="${lng}"
          data-name="${libraryName}"
        >
          <div class="route-title">경로검색</div>
          <div class="route-desc" id="route-desc-${index}">
            클릭하면 현재 위치 기준 거리와 외부 지도 길찾기 버튼을 보여줍니다.
          </div>
        </div>

        <div class="route-actions" id="route-actions-${index}">
          <a href="#" class="route-btn kakao disabled" id="kakao-link-${index}">카카오맵 길찾기</a>
          <a href="#" class="route-btn naver disabled" id="naver-link-${index}">네이버지도</a>
        </div>

        <div class="route-note" id="route-note-${index}">
          현재 위치 권한을 허용해야 거리를 계산할 수 있습니다.
        </div>
      </article>
    `;
  }).join("");

  bindRouteBoxes();
}

function bindRouteBoxes() {
  const routeBoxes = document.querySelectorAll(".route-box");

  routeBoxes.forEach((box) => {
    box.addEventListener("click", () => {
      const index = box.dataset.index;
      const destLat = Number(box.dataset.lat);
      const destLng = Number(box.dataset.lng);
      const destName = box.dataset.name || "도서관";

      const descEl = document.getElementById(`route-desc-${index}`);
      const actionsEl = document.getElementById(`route-actions-${index}`);
      const kakaoEl = document.getElementById(`kakao-link-${index}`);
      const naverEl = document.getElementById(`naver-link-${index}`);
      const noteEl = document.getElementById(`route-note-${index}`);

      if (!destLat || !destLng) {
        descEl.textContent = "이 카드에는 도서관 좌표 정보가 없습니다.";
        noteEl.textContent = "좌표가 없는 데이터는 길찾기를 만들 수 없습니다.";
        return;
      }

      if (!navigator.geolocation) {
        descEl.textContent = "이 브라우저에서는 위치 기능을 지원하지 않습니다.";
        noteEl.textContent = "다른 브라우저나 HTTPS 환경에서 다시 시도해 주세요.";
        return;
      }

      descEl.textContent = "현재 위치를 확인하는 중...";
      noteEl.textContent = "위치 권한 팝업이 뜨면 허용해 주세요.";

      navigator.geolocation.getCurrentPosition(
        (position) => {
          const startLat = position.coords.latitude;
          const startLng = position.coords.longitude;

          const distanceKm = calculateDistanceKm(startLat, startLng, destLat, destLng);
          const distanceText = formatDistance(distanceKm);

          descEl.textContent = `현재 위치에서 약 ${distanceText} 떨어져 있습니다.`;
          noteEl.textContent = "아래 버튼으로 외부 지도 길찾기를 열 수 있습니다.";

          kakaoEl.href = makeKakaoRouteUrl(startLat, startLng, destName, destLat, destLng);
          kakaoEl.classList.remove("disabled");
          kakaoEl.target = "_blank";
          kakaoEl.rel = "noopener noreferrer";

          naverEl.href = makeNaverRouteUrl(destName, destLat, destLng);
          naverEl.classList.remove("disabled");
          naverEl.target = "_blank";
          naverEl.rel = "noopener noreferrer";

          actionsEl.classList.add("show");
        },
        (error) => {
          console.error(error);

          if (error.code === 1) {
            descEl.textContent = "위치 권한이 거부되었습니다.";
            noteEl.textContent = "브라우저 주소창의 위치 권한을 허용한 뒤 다시 눌러 주세요.";
          } else if (error.code === 2) {
            descEl.textContent = "현재 위치를 확인할 수 없습니다.";
            noteEl.textContent = "GPS 또는 네트워크 상태를 확인해 주세요.";
          } else {
            descEl.textContent = "위치 확인 시간이 초과되었거나 실패했습니다.";
            noteEl.textContent = "잠시 후 다시 시도해 주세요.";
          }
        },
        {
          enableHighAccuracy: true,
          timeout: 10000,
          maximumAge: 60000
        }
      );
    });
  });
}

function filterItems() {
  const keyword = searchInput.value.trim().toLowerCase();

  let filtered = allItems.filter(item => {
    const libraryName = (item.pblibNm || "").toLowerCase();
    const regionName = (item.lclgvNm || "").toLowerCase();
    const readingRoomName = (item.rdrmNm || "").toLowerCase();

    return (
      libraryName.includes(keyword) ||
      regionName.includes(keyword) ||
      readingRoomName.includes(keyword)
    );
  });

  filtered = applyExtraFilter(filtered);

  updateSummary(filtered);
  statusEl.textContent = `검색 결과 ${filtered.length}건${userLocation ? " (추천순 반영)" : ""}`;
  renderCards(filtered);
}

searchBtn.addEventListener("click", filterItems);

resetBtn.addEventListener("click", () => {
  searchInput.value = "";
  currentFilter = "all";

  document.querySelectorAll(".filter-chip").forEach(btn => btn.classList.remove("active"));
  const allBtn = document.querySelector('.filter-chip[data-filter="all"]');
  if (allBtn) allBtn.classList.add("active");

  const sortedItems = applyExtraFilter(allItems);
  updateSummary(sortedItems);
  renderCards(sortedItems);

  statusEl.textContent = userLocation
    ? `총 ${sortedItems.length}개의 열람실 정보를 추천순으로 불러왔습니다.`
    : `총 ${sortedItems.length}개의 열람실 정보를 불러왔습니다. (위치 허용 시 추천순 정렬)`;
});

searchInput.addEventListener("keyup", (event) => {
  if (event.key === "Enter") {
    filterItems();
  }
});

const filterButtons = document.querySelectorAll(".filter-chip");

filterButtons.forEach(button => {
  button.addEventListener("click", () => {
    filterButtons.forEach(btn => btn.classList.remove("active"));
    button.classList.add("active");

    currentFilter = button.dataset.filter;

    let filtered = [...allItems];
    const keyword = searchInput.value.trim().toLowerCase();

    if (keyword) {
      filtered = filtered.filter(item => {
        const libraryName = (item.pblibNm || "").toLowerCase();
        const regionName = (item.lclgvNm || "").toLowerCase();
        const readingRoomName = (item.rdrmNm || "").toLowerCase();

        return (
          libraryName.includes(keyword) ||
          regionName.includes(keyword) ||
          readingRoomName.includes(keyword)
        );
      });
    }

    filtered = applyExtraFilter(filtered);

    updateSummary(filtered);
    renderCards(filtered);

    const filterLabelMap = {
      all: "전체보기",
      recommended: "추천 높은순",
      nearby: "가까운 도서관",
      manySeats: "잔여좌석 많은 곳",
      openNow: "현재 운영중",
      laptop: "노트북석"
    };

    statusEl.textContent = `${filterLabelMap[currentFilter]} 필터 결과 ${filtered.length}건`;
  });
});

loadLibraryData();