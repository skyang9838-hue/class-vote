// 투표 계획: 라운드마다 몇 개 남길지(keeps 배열)만 저장한다.
// 빼기/고르기와 한 명당 몇 개는 여기서 정한다 (선생님 화면·아이 미리보기가 같이 씀).
(function (g) {
  // 기본: 절반쯤 남기기. 3개 이하면 바로 1등, 4개면 2개 남겨 결승
  const nextKeep = (m) => (m <= 3 ? 1 : m === 4 ? 2 : Math.ceil(m / 2));
  function make(n) {
    const ks = [];
    let m = n;
    while (m > 1) { const k = nextKeep(m); ks.push(k); m = k; }
    return ks;
  }
  // 저장된 계획을 지금 항목 수(n)에 맞춘다: 안 맞는 라운드부터 새로 짠다
  function fit(n, plan) {
    const ks = [];
    let m = n;
    for (const k of plan || []) {
      if (m <= 1 || !(Number.isInteger(k) && k >= 1 && k < m)) break;
      ks.push(k); m = k;
    }
    if (m > 1) ks.push(...make(m));
    return ks;
  }
  // m개에서 k개를 남기는 라운드의 규칙
  function rule(m, k) {
    if (m === 2) return { mode: "pick", picks: 1, keep: 1, duel: true };
    if (m >= 6) return { mode: "exclude", picks: Math.min(3, m - k), keep: k };
    return { mode: "pick", picks: 1, keep: k };
  }
  const text = (r) => (r.duel ? "둘 중 하나 골라요" : r.mode === "exclude" ? `싫은 것 ${r.picks}개씩 빼요` : `좋은 것 ${r.picks}개 골라요`);
  g.VotePlan = { make, fit, rule, text };
})(window);
