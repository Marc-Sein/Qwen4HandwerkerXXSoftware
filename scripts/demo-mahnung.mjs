const BASE = "http://localhost:3000";
let cookie = "";
async function req(pfad, methode = "GET", body) {
  const init = { method: methode, headers: {} };
  if (cookie) init.headers.cookie = cookie;
  if (body !== undefined) { init.headers["content-type"] = "application/json"; init.body = JSON.stringify(body); }
  const res = await fetch(BASE + pfad, init);
  const sc = res.headers.getSetCookie?.() ?? [];
  if (sc.length) cookie = sc.map((c) => c.split(";")[0]).join("; ");
  if (!res.ok) throw new Error(`${pfad} -> ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}
await req("/api/auth/login", "POST", { name: "admin", passwort: "vg49rm8wuk7lfaqzpio5" });
const k = await req("/api/mahnwesen/vorschlaege");
console.log("Kandidaten:", k.kandidaten.map((x) => `${x.nummer} (${x.tageUeberfaellig} Tage)`));
for (const c of k.kandidaten) await req(`/api/mahnwesen/vorschlaege/${c.rechnungId}`, "POST", {});
const m = await req("/api/mahnwesen");
console.log("Mahnungen:", m.mahnungen.map((x) => `${x.nummer} Stufe ${x.stufe} ${x.status}`));