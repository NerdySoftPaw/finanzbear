// Demo household for the explainer video (all data invented).
const base = process.argv[2] ?? "http://127.0.0.1:8080";
const login = await fetch(`${base}/auth/login?email=demo@finanzbear.de&next=/`, { redirect: "manual" });
const cookie = login.headers.get("set-cookie").split(";")[0];
const H = { "content-type": "application/json", "x-finanzbear": "1", cookie };
const post = (p, body) => fetch(base + p, { method: "POST", headers: H, body: JSON.stringify(body) }).then((r) => r.json());
const plan = (await post("/api/plans", { name: "Familie Muster" })).id;
await post("/api/me/tours", { tours: ["welcome", "new:0.2.8", "new:0.2.13", "new:0.2.14", "new:0.2.17", "tab:overview", "tab:costs", "tab:incomes", "tab:debts", "tab:savings", "tab:expenses", "tab:fuel", "tab:persons"] });
let n = 0;
const ts = () => `${String(Date.now()).padStart(13, "0")}-${String(n++).padStart(4, "0")}-demo`;
const id = () => crypto.randomUUID();
const ops = [];
const add = (kind, set, eid = id()) => (ops.push({ opId: id(), kind, id: eid, ts: ts(), set }), eid);
const entry = (name, amount, interval, startDate, owner, category = "", note = "") => ({ name, amount, interval, startDate, endDate: null, owner, category, note });

const lena = add("person", { name: "Lena" });
const jonas = add("person", { name: "Jonas" });
add("income", entry("Gehalt Lena", 3200, "monthly", "2026-01-28", lena));
add("income", entry("Gehalt Jonas", 2400, "monthly", "2026-01-30", jonas));
add("income", entry("Kindergeld", 255, "monthly", "2026-01-15", "joint"));
add("cost", entry("Miete", 1150, "monthly", "2026-01-01", "joint", "Wohnen"));
add("cost", entry("Strom (Stadtwerke)", 95, "monthly", "2026-01-15", "joint", "Wohnen"));
add("cost", entry("Internet", 39.99, "monthly", "2026-01-05", "joint", "Kommunikation"));
add("cost", entry("Netflix", 13.99, "monthly", "2026-01-12", "joint", "Abos"));
add("cost", entry("Haftpflicht & Hausrat", 180, "quarterly", "2026-01-01", "joint", "Versicherungen"));
add("cost", entry("Handy Lena", 19.99, "monthly", "2026-01-03", lena, "Kommunikation"));
add("cost", entry("Fitnessstudio Jonas", 29.9, "monthly", "2026-01-01", jonas, "Freizeit"));
add("cost", entry("Wocheneinkauf", 92.4, "once", "2026-10-11", "joint", "Lebensmittel"));
add("cost", entry("Wochenmarkt", 31.5, "once", "2026-10-15", "joint", "Lebensmittel"));
add("cost", entry("Kino", 26, "once", "2026-10-10", jonas, "Freizeit"));
add("budget", { category: "Lebensmittel", amount: 600 });
add("budget", { category: "Freizeit", amount: 200 });

add("debt", {
  name: "Autokredit", owner: "joint", provider: "Musterbank", kind: "loan", purchaseDate: null, amount: 12000, interestRate: 4.9, rate: 230,
  count: 0, interval: "monthly", firstDueDate: "2026-03-15", currentBalance: null, note: "",
  contract: { number: "AK-2026-0815", fixedRateUntil: "2031-03-15", effectiveRate: 5.01, extraFreePercent: 5, extraConditions: "darüber 1 % Gebühr",
    prepaymentPenalty: "max. 1 % des vorzeitig zurückgezahlten Betrags", payee: "Musterbank", summary: "12.000 € zu 4,9 % fest bis 2031. Jedes Jahr bis 5 % kostenlos sondertilgen." },
});
add("debt", {
  name: "Sofa", owner: "joint", provider: "Klarna", kind: "installments", purchaseDate: "2026-08-20", amount: 899, interestRate: 0, rate: 0,
  count: 6, interval: "monthly", firstDueDate: "2026-09-20", currentBalance: null, note: "",
});
add("saving", {
  name: "Urlaub", owner: "joint", balance: 1350, balanceDate: "2026-10-01", rate: 150, interval: "monthly", startDate: "2026-11-01", endDate: null,
  interestRate: 0, goalAmount: 3000, goalDate: "2027-07-01", note: "",
});
add("saving", {
  name: "Notgroschen", owner: lena, balance: 2400, balanceDate: "2026-10-01", rate: 100, interval: "monthly", startDate: "2026-11-01", endDate: null,
  interestRate: 2.5, goalAmount: 5000, goalDate: null, note: "",
});
add("expense", { date: "2026-10-12", amount: 86.4, paidBy: lena, description: "Grillabend Einkauf", split: "equal", shares: {}, settledOn: null });
add("expense", { date: "2026-10-14", amount: 120, paidBy: jonas, description: "Konzertkarten", split: "equal", shares: {}, settledOn: null });

const golf = add("vehicle", { name: "Golf", plate: "KA-LM 123", fuel: "e10", note: "" });
const fiat = add("vehicle", { name: "Fiat 500", plate: "KA-JM 456", fuel: "e5", note: "" });
const card = add("fuelcard", { name: "Hoyer Card", provider: "Hoyer", owner: "joint", limit: 400, debitDay: 5, defaultVehicle: golf, note: "" });
const st = {
  aral: { id: "", name: "Aral", address: "Durlacher Allee 49, 76131 Karlsruhe", lat: 49.0085, lng: 8.4192, geo: 2 },
  shell: { id: "", name: "Shell", address: "Pforzheimer Straße 50, 76275 Ettlingen", lat: 48.9396, lng: 8.4101, geo: 2 },
  jet: { id: "", name: "JET", address: "Ettlinger Straße 21, 76137 Karlsruhe", lat: 48.9996, lng: 8.4029, geo: 2 },
};
const up = (date, time, vehicle, amount, liters, station) => add("fuelup", { card, vehicle, date, time, amount, liters, station, note: "" });
up("2026-10-02", "07:48", golf, 72.1, 41.2, st.aral);
up("2026-10-09", "18:21", fiat, 49.3, 27.4, st.jet);
up("2026-10-14", "08:05", golf, 66.4, 38.6, st.jet);
up("2026-10-16", "12:40", fiat, 51.9, 28.2, st.shell);
up("2026-09-21", "09:10", golf, 70.2, 40.8, st.aral);

// Transfers need the computed amount; Lena already transferred hers.
const r = await post(`/api/plans/${plan}/ops`, { ops });
console.log(JSON.stringify({ plan, cookie, ok: !!r }));
