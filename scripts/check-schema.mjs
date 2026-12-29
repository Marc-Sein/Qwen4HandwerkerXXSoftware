import { createDb } from "../dist/kernel/db/index.js";

const db = await createDb({ sqlitePath: "data/handwerkspro.sqlite" });
const post = await db.all("PRAGMA table_info(rechnungspost)");
console.log("rechnungspost:", post.map((x) => x.name).join(", "));
const rec = await db.all("PRAGMA table_info(rechnung)");
console.log("rechnung:", rec.map((x) => x.name).join(", "));
const mig = await db.all("SELECT name FROM schema_migrations ORDER BY name");
console.log("migrations:", mig.map((x) => x.name).join(", "));