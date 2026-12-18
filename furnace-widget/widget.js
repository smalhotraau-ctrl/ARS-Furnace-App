// Furnace floor: each furnace's heat, its cycle stage, live time in that stage, and the 9-stage track.
const FULL = { maxWidth: "infinity", maxHeight: "infinity" };
const system = ({ ground = { light: "#FFFFFF", dark: "#1F1F1F" }, well = { light: "#F4F4F4", dark: "#2C2C2C" }, ink = { light: "#1A1A1A", dark: "#EFEFEF" }, gray = { light: "#1A1A1AB3", dark: "#EFEFEFB3" }, accent = ink, muted = { light: "#1A1A1A9E", dark: "#EFEFEF8C" } } = {}) => {
  const t = (s, font, weight, o = {}) => Text(String(s), { font, weight, color: ink, lineLimit: 1, ...o }), pill = (label, color, { icon, font = 15, ...o }) => HStack({ spacing: 6, clip: "capsule", ...o }, icon ? Icon(icon, { font: 17, weight: "semibold", color }) : null, t(label, font, "semibold", { color, padding: { trailing: icon ? 4 : 0 } }));
  return { ground, well, ink, gray, accent, muted, t, second: (s, font = 15, o = {}) => t(s, font, "regular", { color: gray, ...o }),
    round: (icon, label, action, args, o = {}) => Button({ action, args }, Icon(icon, { label, font: 17, color: gray, width: 32, height: 32, ...o })),
    root: { containerBackground: { linear: [ground, ground] }, tint: accent, color: ink, lineGap: 3, padding: 4, ...FULL } }; };
const P = (light, dark) => ({ light, dark }), WIDE = { maxWidth: "infinity" }, LEFT = { ...WIDE, frameAlign: "leading" };
const EMBER = "#FF8A3D", HOT = "#FFC46B", RED = "#FF6B5E", FAINT = "#F6EFE82E", DONE = "#FF8A3D99";
const { well, gray, muted, t, second, round, root: base } = system({ ground: P("#17120F", "#110D0B"), well: P("#33281F", "#2B211A"), ink: "#F6EFE8", gray: "#F6EFE8B3", muted: "#F6EFE88C", accent: EMBER });
const root = { ...base, align: "leading", spacing: 0, design: "rounded" };
const MIN = 60000, STALE = 120 * MIN;
const STAGES = [["preheating", "Preheating", "Pre"], ["charging", "Charging", "Chg"], ["melting", "Melting", "Mlt"], ["drossing", "Drossing", "Drs"], ["iron_removal", "Iron removal", "Fe", "Fe removal"], ["alloying", "Alloying", "Aly"], ["degassing", "Degassing", "Gas"], ["casting", "Casting", "Cst"], ["cleaning", "Cleaning", "Cln"]];
const MID = k => (k === "iron_removal" ? "Fe removal" : null);
const IX = Object.fromEntries(STAGES.map(([k], i) => [k, i]));
const ms = x => { const v = Date.parse(x ?? ""); return isNaN(v) ? NaN : v; };
const mins = x => Math.max(0, Math.round(x / MIN));
const sayMin = m => (m >= 60 ? Math.floor(m / 60) + " h " + (m % 60) + " min" : m + " min");

// One furnace, worked out at the moment `now`.
const view = (f, targets, now) => {
  const log = (f.log || []).filter(e => IX[e.s] !== undefined && !isNaN(ms(e.from)));
  const last = log[log.length - 1], kind = !f.heat ? "idle" : !last ? "planned" : "running";
  const open = !!last && isNaN(ms(last.to)), ix = last ? IX[last.s] : -1;
  const since = kind === "running" ? (open ? ms(last.from) : ms(last.to)) : kind === "planned" ? ms(f.created) : ms(f.lastEnd);
  const target = open ? +(targets || {})[last.s] || 0 : 0, overAt = target ? since + target * MIN : NaN, over = overAt <= now;
  const steps = STAGES.map(([k, label, short], i) => {
    const e = [...log].reverse().find(x => x.s === k), tg = +(targets || {})[k] || 0;
    const live = open && i === ix, done = !!e && !isNaN(ms(e.to)), m = e ? mins((done ? ms(e.to) : now) - ms(e.from)) : 0;
    return { label, short, live, done, m, tg, late: tg > 0 && m > tg, from: e ? ms(e.from) : NaN };
  });
  const word = kind === "idle" ? "Idle" : kind === "planned" ? "Planned" : open ? STAGES[ix][1] : STAGES[ix][1] + " done";
  const line = kind === "idle" ? "No heat now" : kind === "planned" ? "Not charged yet" : open ? (over ? "Over target" : "Target " + sayMin(target)) : "Next stage not started";
  return { ...f, kind, open, ix, since, target, overAt, over: open && over, steps, word, line, short: "F" + (f.name.match(/\d+/) || [""])[0] };
};
const views = ctx => (ctx.state.fur || []).map(f => view(f, ctx.state.targets, ctx.now));
const pickOf = (ctx, vs) => { const s = (ctx.state.sel || {})[ctx.family]; if (s >= 0 && s < vs.length) return s; const r = vs.findIndex(v => v.kind === "running"); return r >= 0 ? r : Math.max(0, vs.findIndex(v => v.kind === "planned")); };
const stateColor = v => (v.over ? RED : v.kind === "running" ? HOT : v.kind === "planned" ? EMBER : gray);

// Parts
const track = (v, h) => HStack({ spacing: 3, align: "bottom", height: h + 6, ...WIDE }, v.steps.map(s => Capsule({ fill: s.live ? (v.over ? RED : HOT) : s.done ? (s.late ? "#FF6B5EAA" : DONE) : FAINT, height: s.live ? h + 6 : h, ...WIDE })));
const clock = (v, font, o = {}) => v.kind === "running" && !isNaN(v.since)
  ? Text({ date: v.since, style: "timer" }, { font, weight: "bold", monospacedDigit: true, color: v.over ? RED : "#F6EFE8", lineLimit: 1, height: font * 1.25, ...LEFT, ...o })
  : t(v.kind === "planned" ? "Waiting" : "Free", font, "bold", { color: v.kind === "planned" ? EMBER : muted, height: font * 1.25, ...LEFT, ...o });
const stageWord = (v, font, weight = "semibold", icon = true) => HStack({ spacing: 4, ...LEFT }, t(!icon && v.open && MID(v.steps[v.ix] && STAGES[v.ix][0]) || v.word, font, weight, { color: stateColor(v), minScale: 0.87 }), icon && v.over ? Icon("warning", { font: 17, style: "fill", color: RED, label: "Over target" }) : null);
const column = (v, o = {}) => VStack({ align: "leading", spacing: 0, ...FULL, ...o },
  t(v.name, 13, "semibold"), Spacer({ minLength: 4 }),
  stageWord(v, 15, "semibold", false), clock(v, 17), Spacer({ minLength: 8, maxHeight: 8 }), track(v, 6));
// Medium: each furnace as a melt level that rises stage by stage, its words beside it.
const level = (v, h) => { const share = v.kind === "running" ? (v.ix + (v.open ? 0.5 : 1)) / STAGES.length : 0;
  return ZStack({ align: "bottom", clip: "capsule", width: 16, height: h }, Capsule({ fill: "#F6EFE838", width: 16, height: h }), Rectangle({ fill: stateColor(v), width: 16, height: Math.max(0, share * h) })); };
const meltColumn = v => HStack({ spacing: 8, ...FULL },
  level(v, 98),
  VStack({ align: "leading", spacing: 0, ...FULL },
    t(v.name, 13, "semibold"), second(v.heat || "No heat", 13, { padding: { top: 4 } }), Spacer({ minLength: 4 }),
    stageWord(v, 15, "semibold", false), clock(v, 15, { padding: { top: 2 } })));
const stepRow = (v, s, h) => HStack({ spacing: 8, height: h, ...WIDE },
  Circle({ fill: s.live ? (v.over ? RED : HOT) : s.done ? (s.late ? RED : EMBER) : FAINT, width: 8, height: 8 }),
  t(s.label, 13, s.live ? "semibold" : "regular", { color: s.done || s.live ? "#F6EFE8" : gray, ...LEFT }),
  s.live && !isNaN(s.from) ? Text({ date: s.from, style: "timer" }, { font: 13, weight: "semibold", monospacedDigit: true, color: v.over ? RED : HOT, fixedSize: true, lineLimit: 1 })
    : t(s.done ? s.m + " min" + (s.late ? " · +" + (s.m - s.tg) : "") : s.tg ? "target " + s.tg : "–", 13, "regular", { color: s.done ? (s.late ? RED : gray) : muted, monospacedDigit: true, fixedSize: true }));
const detail = (v, h, ctx) => { const old = ctx.state.at && ctx.now - ctx.state.at > STALE;
  return VStack({ align: "leading", spacing: 0, ...WIDE },
  HStack({ spacing: 8, height: 20, ...WIDE }, t(v.name + (v.heat ? " · " + v.heat + (v.grade && !old ? " · " + v.grade : "") : " · idle"), 15, "semibold", { minScale: 0.9, ...LEFT }),
    old ? Text({ date: ctx.state.at, style: "relative" }, { font: 13, color: muted, fixedSize: true, lineLimit: 1 }) : null),
  Spacer({ minLength: 4, maxHeight: 4 }), v.steps.map(s => stepRow(v, s, h))); };
const header = (ctx, vs, font = 17) => {
  const n = vs.filter(v => v.kind === "running").length, old = ctx.state.at && ctx.now - ctx.state.at > STALE;
  return HStack({ spacing: 8, height: font > 13 ? 24 : 18, ...WIDE }, t("Furnaces", font, "semibold", LEFT),
    old ? Text({ date: ctx.state.at, style: "relative" }, { font: 13, color: muted, fixedSize: true, lineLimit: 1 }) : second(n + " of " + vs.length + " running", 13, { fixedSize: true }));
};
const tiles = (ctx, vs, sel, h) => HStack({ spacing: 8, margin: { horizontal: -4 }, height: h, ...WIDE }, vs.slice(0, 3).map((v, i) => Button({ action: "pick", args: { i }, label: i === sel ? "Shown below" : "Show its stages", ...FULL },
  column(v, { noHeat: true, padding: 8, background: i === sel ? well : "#00000000", border: i === sel ? undefined : { color: "#F6EFE82E", width: 1 }, cornerRadius: 14 }))));
const chartBlock = (v, h) => {
  const any = v.steps.some(s => s.done || s.live);
  const data = v.steps.map(s => ({ x: s.short, y: any ? (s.done || s.live ? s.m : 0) : s.tg, color: !any ? FAINT : s.late || (s.live && v.over) ? RED : s.live ? HOT : EMBER }));
  return VStack({ align: "leading", spacing: 6, ...WIDE },
    t(any ? "Minutes per stage, this heat" : "Stage targets, minutes", 15, "semibold", LEFT),
    Chart({ type: "bar", data, barRadius: 3, yAxis: false, axisColor: gray, height: h, ...WIDE }));
};
const empty = () => VStack({ spacing: 8, ...FULL }, Icon("fire", { font: 34, style: "duotone", color: EMBER, fill: "#FF8A3D55", label: "Furnace" }), second("No data yet", 13));

widget = {
  layout: 2,
  initialState: { fur: [], targets: {}, at: null, sel: {} },
  refreshMinutes: 60,
  async load(ctx) {
    const d = storage.get("data", null);
    if (!d || typeof d !== "object") return;
    if (!Array.isArray(d.furnaces)) throw new Error("Furnace data has no furnace list");
    const log = (Array.isArray(d.log) ? d.log : []).filter(e => e && typeof e === "object");
    ctx.state.fur = d.furnaces.filter(f => f && typeof f === "object").slice(0, 6).map(f => ({
      name: String(f.name || "Furnace"), heat: String(f.heat || "").trim(), grade: String(f.grade || ""), created: f.created || null, lastEnd: f.lastEnd || null,
      log: log.filter(e => e.furnace === f.name).slice(-12).map(e => ({ s: String(e.s || ""), from: e.from || null, to: e.to || null })) }));
    ctx.state.targets = d.targets && typeof d.targets === "object" ? d.targets : {};
    ctx.state.at = ms(d.at) || null;
  },
  timeline(ctx) {
    const at = views(ctx).filter(v => v.open && v.overAt > ctx.now).map(v => v.overAt);
    if (ctx.state.at) at.push(ctx.state.at + STALE + MIN);
    return at.filter(x => x > ctx.now).sort((a, b) => a - b).slice(0, 12).map(x => ({ at: x, state: {} }));
  },
  relevantNow(ctx) { return views(ctx).some(v => v.over); },
  actions: {
    async pick(ctx, args) { ctx.state.sel = { ...(ctx.state.sel || {}), [ctx.family]: args.i }; },
  },
  leftOut: { medium: ["pick"] },
  render(ctx) {
    const f = ctx.family, vs = views(ctx);
    if (!vs.length) return VStack(root, f === "small" ? null : header(ctx, vs), empty());
    const sel = Math.min(pickOf(ctx, vs), f === "small" ? vs.length - 1 : 2), v = vs[sel];
    if (f === "small") {
      const old = ctx.state.at && ctx.now - ctx.state.at > STALE;
      return VStack(root,
        HStack({ align: "top", spacing: 4, ...WIDE },
          VStack({ align: "leading", spacing: 6, ...LEFT }, t(v.name, 15, "semibold"),
            old ? Text({ date: ctx.state.at, style: "relative" }, { font: 13, color: muted, lineLimit: 1 }) : second(v.heat || "No heat", 13)),
          round("arrow-right", "Next furnace", "pick", { i: (sel + 1) % vs.length })),
        Spacer(), stageWord(v, 20, "bold"), Spacer({ minLength: 6, maxHeight: 6 }), clock(v, 20),Spacer({ minLength: 8, maxHeight: 8 }), track(v, 6));
    }
    if (f === "medium") return VStack(root, header(ctx, vs, 13), Spacer({ minLength: 6, maxHeight: 6 }),
      HStack({ spacing: 10, ...FULL }, vs.slice(0, 3).map(meltColumn)));
    if (f === "extraWide") return HStack({ ...root, spacing: 32, align: "top" },
      VStack({ align: "leading", spacing: 0, ...FULL }, header(ctx, vs), Spacer({ minLength: 10, maxHeight: 10 }), tiles(ctx, vs, sel, 92), Spacer({ minLength: 16, maxHeight: 16 }), chartBlock(v, 150)),
      VStack({ align: "leading", spacing: 0, ...FULL }, detail(v, 32, ctx)));
    const xl = f === "extraLarge";
    return VStack(root, tiles(ctx, vs, sel, 92), Spacer({ minLength: 14, maxHeight: 14 }),
      detail(v, xl ? 22 : 20, ctx), xl ? [Spacer({ minLength: 16, maxHeight: 16 }), chartBlock(v, 104)] : null);
  },
  extraWide: ctx => widget.render(ctx),
  lockScreen: {
    circular: ctx => { const vs = views(ctx), n = vs.filter(v => v.kind === "running").length;
      return Gauge({ value: n, min: 0, max: Math.max(1, vs.length), valueLabel: vs.length ? n + "/" + vs.length : "–", label: "Heats", style: "circularCapacity" }); },
    rectangular: ctx => { const vs = views(ctx), run = vs.filter(v => v.kind === "running").slice(0, 2);
      return VStack({ align: "leading", spacing: 0, maxWidth: "infinity", frameAlign: "leading" },
        Text("Furnaces", { font: 15, weight: "semibold", lineLimit: 1 }),
        run.length ? run.map(v => HStack({ spacing: 4 }, Text(v.short + " " + v.word + (v.over ? " !" : ""), { font: 15, lineLimit: 1, fixedSize: true }), Text({ date: v.since, style: "timer" }, { font: 15, monospacedDigit: true, lineLimit: 1, color: "secondary" })))
          : Text(vs.length ? "No heat running" : "Waiting for update", { font: 15, lineLimit: 1, minScale: 0.6, color: "secondary" })); },
    inline: ctx => { const vs = views(ctx); return Text(vs.length ? vs.filter(v => v.kind === "running").length + " of " + vs.length + " furnaces running" : "Furnaces"); },
  },
};
