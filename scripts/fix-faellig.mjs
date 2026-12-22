import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("C:/Users/mArcsein/Documents/Strata/Workspace/Qwen4HandwerkerXXSoftware/data/handwerkspro.sqlite");
db.exec("UPDATE rechnung SET faellig='2026-11-15' WHERE id=1");
console.log(db.prepare("SELECT id, nummer, status, zahlungsstatus, faellig FROM rechnung").all());
db.close();