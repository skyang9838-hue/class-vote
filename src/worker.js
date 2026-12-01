// 우리 반 투표 — 선생님마다 방(숫자 4자리)을 만든다. 방 하나 = Durable Object 하나.
// 30일 동안 아무도 안 쓰면 방(사진 포함)을 통째로 지운다.

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const roomStub = (env, code) => env.VOTE.get(env.VOTE.idFromName("room:" + code));

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const p = url.pathname;

    // 새 방: 안 쓰는 4자리 번호를 찾을 때까지 몇 번 뽑아 본다
    if (p === "/api/new" && req.method === "POST") {
      const body = await req.text();
      for (let i = 0; i < 30; i++) {
        const code = String(1000 + Math.floor(Math.random() * 9000));
        const res = await roomStub(env, code).fetch("https://room/api/create?code=" + code, { method: "POST", body });
        if (res.status !== 409) return res;
      }
      return json({ error: "방 번호가 꽉 찼어요. 잠시 뒤 다시 해 주세요" }, 503);
    }

    // /api/r/4827/state → 4827번 방의 /api/state
    const m = p.match(/^\/api\/r\/(\d{4})(\/.*)$/);
    if (m) {
      const inner = new URL("https://room/api" + m[2] + url.search);
      return roomStub(env, m[1]).fetch(new Request(inner, req));
    }
    if (p.startsWith("/api/")) return json({ error: "없는 주소" }, 404);

    // 아이용 방 주소 /4827 → 첫 화면(index.html)이 주소에서 방 번호를 읽는다
    if (/^\/\d{4}\/?$/.test(p)) return env.ASSETS.fetch(new Request(new URL("/", url), req));
    return env.ASSETS.fetch(req);
  },
};

function randKey() {
  const a = new Uint8Array(9);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(36).padStart(2, "0")).join("").slice(0, 12);
}

function tally(state) {
  const counts = Object.fromEntries(state.alive.map((id) => [id, 0]));
  for (const ids of Object.values(state.votes)) for (const id of ids) if (id in counts) counts[id]++;
  return counts;
}

// 마감할 때 남길 후보를 계산한다. 경계에서 같은 표가 있으면 ties에 담는다.
function propose(state) {
  const r = state.round;
  const counts = tally(state);
  // 제외 투표: 표 적은 순으로 keep개 남김. 선택 투표: 표 많은 순으로 keep개 남김.
  const order = [...state.alive].sort((a, b) =>
    r.mode === "exclude" ? counts[a] - counts[b] : counts[b] - counts[a]
  );
  const keep = Math.min(r.keep, order.length);
  let survivors = order.slice(0, keep);
  let ties = [], auto = false;
  if (keep > 0 && keep < order.length) {
    const edge = counts[order[keep - 1]];
    // 경계에서 동점이면 동점인 것은 모두 같이 올린다 (선생님이 줄을 눌러 바꿀 수 있음)
    if (counts[order[keep]] === edge) {
      ties = order.filter((id) => counts[id] === edge);
      survivors = order.filter((id) => (r.mode === "exclude" ? counts[id] <= edge : counts[id] >= edge));
      // 다 같이 올라가면 줄어드는 게 없으니, 그때는 계획 개수만큼 자르고 동점 표시만 한다
      if (survivors.length >= order.length) { survivors = order.slice(0, keep); auto = true; }
    }
  }
  return { counts, survivors, ties, auto }; // auto = 동점 중 일부를 앱이 임의로 고름
}

const clampTotal = (v, d) => Math.max(1, Math.min(40, Math.round(Number(v)) || d));
const MAX_ITEMS = 40;
// 계획 = 라운드마다 남길 개수 배열
const cleanPlan = (p) => (Array.isArray(p) ? p.slice(0, 40).map((k) => Math.max(1, Math.min(40, Math.round(Number(k)) || 1))) : []);

// 라운드 열기 (start·advance가 같이 씀)
function startRound(s, body) {
  const mode = body.mode === "exclude" ? "exclude" : "pick";
  const n = s.alive.length;
  const picks = Math.max(1, Math.min(n - 1, Number(body.picks) || 1));
  const keep = Math.max(1, Math.min(n - 1, Number(body.keep) || 1));
  s.roundNo += 1;
  s.round = { n: s.roundNo, mode, picks, keep, open: true, reveal: !!body.reveal, proposal: null };
  s.votes = {};
  s.stage = "prep";
}

export class VoteRoom {
  constructor(ctx) {
    this.ctx = ctx;
    this.state = null;
    this.fails = 0; // 비밀번호 틀린 횟수 (아이들이 마구 눌러 보는 것 막기)
    this.lockUntil = 0;
  }

  async load() {
    if (!this.state) this.state = (await this.ctx.storage.get("s")) || null;
    return this.state;
  }
  async save() {
    await this.ctx.storage.put("s", this.state);
    // 쓸 때마다 삭제 예약을 30일 뒤로 민다
    await this.ctx.storage.setAlarm(Date.now() + KEEP_MS);
  }
  async alarm() {
    await this.ctx.storage.deleteAll();
    this.state = null;
  }

  fresh(code, pin, total, items = [], topic = "", plan = []) {
    return {
      v: 3,
      code,
      pin,
      total,
      topic,
      items,
      alive: items.map((i) => i.id),
      announced: false,
      round: null, // {n, mode, picks, keep, open, reveal, proposal}
      votes: {}, // 번호 -> [id]
      history: [],
      roundNo: 0,
      plan, // 라운드마다 남길 개수
      stage: "prep", // prep 준비 · join 입장 화면(TV에 QR)
    };
  }

  imgUrl(id) {
    return `/api/r/${this.state.code}/img/${id}?v=${Date.now()}`;
  }

  async putImg(id, data) {
    if (typeof data !== "string" || !/^data:image\/(jpeg|png|webp|gif);base64,/.test(data)) return json({ error: "사진 형식이 아니에요" }, 400);
    if (data.length > 1500000) return json({ error: "사진이 너무 커요" }, 400);
    await this.ctx.storage.put("img:" + id, data);
    return null;
  }

  checkPin(s, key) {
    if (Date.now() < this.lockUntil) return json({ error: "비밀번호를 너무 많이 틀렸어요. 1분 뒤에 다시 해 주세요" }, 429);
    if (!s || key !== s.pin) {
      if (++this.fails >= 8) { this.fails = 0; this.lockUntil = Date.now() + 60000; }
      return json({ error: "비밀번호가 맞지 않아요" }, 403);
    }
    this.fails = 0;
    return null;
  }

  publicView(s, num) {
    if (!s) return { exists: false };
    const r = s.round;
    return {
      exists: true,
      topic: s.topic,
      total: s.total,
      items: s.items.filter((i) => s.alive.includes(i.id)),
      done: s.history.length > 0 && s.alive.length === 1 && !r,
      // 1등은 선생님이 "발표"를 눌러야 아이들 화면에 뜬다
      winner: s.announced && s.alive.length === 1 && !r ? s.items.find((i) => i.id === s.alive[0]) : null,
      round: r && { n: r.n, mode: r.mode, picks: r.picks, keep: r.keep, open: r.open },
      voted: Object.keys(s.votes).length,
      plan: s.plan || [], // 미리보기에서 다음 라운드 모양을 그릴 때 씀
      histLen: s.history.length,
      mine: num && s.votes[num] ? s.votes[num] : null,
      // 표 수는 아이들에게 보내지 않는다 (선생님만 봄)
    };
  }

  async fetch(req) {
    const url = new URL(req.url);
    const path = url.pathname;
    const s = await this.load();

    if (req.method === "GET" && path.startsWith("/api/img/")) {
      const data = await this.ctx.storage.get("img:" + path.slice(9));
      if (!data) return new Response("없음", { status: 404 });
      const bin = Uint8Array.from(atob(data.split(",")[1]), (c) => c.charCodeAt(0));
      return new Response(bin, { headers: { "content-type": data.slice(5, data.indexOf(";")), "cache-control": "public, max-age=31536000" } });
    }

    if (req.method === "GET" && path === "/api/state") {
      return json(this.publicView(s, url.searchParams.get("num")));
    }

    if (req.method === "GET" && path === "/api/admin-state") {
      if (!s) return json({ error: "없는 방이에요" }, 404);
      const bad = this.checkPin(s, url.searchParams.get("key"));
      if (bad) return bad;
      const r = s.round;
      return json({
        ...s,
        pin: undefined,
        counts: r ? tally(s) : null,
        votedNums: Object.keys(s.votes).map(Number).sort((a, b) => a - b),
      });
    }

    if (req.method !== "POST") return json({ error: "없는 주소" }, 404);
    const body = await req.json().catch(() => ({}));

    if (path === "/api/create") {
      if (s) return json({ error: "이미 있는 방" }, 409);
      const code = url.searchParams.get("code");
      const pin = String(body.pin || "").trim();
      if (pin.length < 4) return json({ error: "비밀번호는 4자 이상으로 정해 주세요" }, 400);
      this.state = this.fresh(code, pin, clampTotal(body.total, 25), [], String(body.topic || "").trim().slice(0, 40));
      await this.save();
      return json({ ok: true, code, key: pin });
    }

    if (path === "/api/vote") {
      if (!s || !s.round || !s.round.open) return json({ error: "지금은 투표 시간이 아니에요" }, 400);
      const num = Number(body.num);
      if (!Number.isInteger(num) || num < 1 || num > s.total) return json({ error: "번호를 확인해 주세요" }, 400);
      const ids = [...new Set(Array.isArray(body.ids) ? body.ids : [])].filter((id) => s.alive.includes(id));
      if (ids.length !== s.round.picks) return json({ error: `${s.round.picks}개를 골라 주세요` }, 400);
      s.votes[num] = ids;
      await this.save();
      return json({ ok: true });
    }

    if (path === "/api/admin") {
      const { action } = body;
      if (!s) return json({ error: "없는 방이에요" }, 404);
      const bad = this.checkPin(s, body.key);
      if (bad) return bad;

      if (action === "reset") {
        this.state = this.fresh(s.code, s.pin, s.total, s.items, s.topic, s.plan || []);
      } else if (action === "total") {
        s.total = clampTotal(body.total, s.total);
      } else if (action === "start") {
        if (s.alive.length < 2) return json({ error: "항목을 2개 이상 넣어 주세요" }, 400);
        if (s.round) return json({ error: "진행 중인 라운드를 먼저 끝내 주세요" }, 400);
        startRound(s, body);
      } else if (action === "plan") {
        s.plan = cleanPlan(body.plan);
      } else if (action === "stage") {
        s.stage = body.stage === "join" ? "join" : "prep";
        if (body.plan) s.plan = cleanPlan(body.plan);
      } else if (action === "announce") {
        s.announced = !s.announced;
      } else if (action === "topic") {
        s.topic = String(body.topic || "").trim().slice(0, 40);
      } else if (action === "additem") {
        if (s.round) return json({ error: "라운드가 끝난 뒤에 고칠 수 있어요" }, 400);
        if (s.items.length >= MAX_ITEMS) return json({ error: `항목은 ${MAX_ITEMS}개까지예요` }, 400);
        const id = "i" + randKey().slice(0, 8);
        const it = { id, name: String(body.name || "").trim().slice(0, 40), url: "", img: "" };
        if (body.img) {
          const r = await this.putImg(id, body.img);
          if (r) return r;
          it.img = this.imgUrl(id);
        }
        s.items.push(it);
        s.alive.push(id);
        await this.save();
        return json({ ok: true, id });
      } else if (action === "delitem") {
        if (s.round) return json({ error: "라운드가 끝난 뒤에 고칠 수 있어요" }, 400);
        s.items = s.items.filter((i) => i.id !== body.id);
        s.alive = s.alive.filter((i) => i !== body.id);
        await this.ctx.storage.delete("img:" + body.id);
      } else if (action === "renitem") {
        const it = s.items.find((i) => i.id === body.id);
        if (it) it.name = String(body.name || "").trim().slice(0, 40);
      } else if (action === "imgitem") {
        const it = s.items.find((i) => i.id === body.id);
        if (!it) return json({ error: "없는 항목" }, 400);
        if (body.img) {
          const r = await this.putImg(it.id, body.img);
          if (r) return r;
          it.img = this.imgUrl(it.id);
        } else { it.img = ""; await this.ctx.storage.delete("img:" + it.id); }
      } else if (action === "close") {
        if (!s.round || !s.round.open) return json({ error: "열린 라운드가 없어요" }, 400);
        s.round.open = false;
        s.round.proposal = propose(s);
      } else if (action === "reopen") {
        if (s.round) { s.round.open = true; s.round.proposal = null; }
      } else if (action === "toggle") {
        const p = s.round && s.round.proposal;
        if (!p) return json({ error: "마감 뒤에 고를 수 있어요" }, 400);
        const id = body.id;
        p.auto = false;
        p.survivors = p.survivors.includes(id) ? p.survivors.filter((x) => x !== id) : [...p.survivors, id];
      } else if (action === "next" || action === "advance") {
        const p = s.round && s.round.proposal;
        if (!p || p.survivors.length < 1) return json({ error: "남길 항목이 없어요" }, 400);
        s.history.push({
          n: s.round.n,
          mode: s.round.mode,
          picks: s.round.picks,
          counts: p.counts,
          voted: Object.keys(s.votes).length,
          survivors: p.survivors,
        });
        s.alive = s.alive.filter((id) => p.survivors.includes(id));
        s.round = null;
        s.votes = {};
        // advance = 마감 결과대로 넘기고 바로 다음 라운드를 연다 (남은 게 1개면 1등)
        if (action === "advance" && body.mode && s.alive.length >= 2) startRound(s, body);
      } else {
        return json({ error: "모르는 동작" }, 400);
      }
      await this.save();
      return json({ ok: true });
    }

    return json({ error: "없는 주소" }, 404);
  }
}
