/**
 * Passwort-Hashing mit Argon2id (hash-wasm — reines WASM, läuft ohne Native-Build,
 * auch auf dem NAS). Parameter nach OWASP-Orientierung; dokumentiert in docs/ENTWICKLUNG.md.
 */
import { randomBytes } from "node:crypto";
import { argon2id, argon2Verify } from "hash-wasm";

const MEMORY_COST_KIB = 19456; // 19 MiB
const TIME_COST = 2;
const PARALLELISM = 1;
const HASH_LENGTH = 32;

export async function hashPasswort(passwort: string): Promise<string> {
  return argon2id({
    password: passwort,
    salt: randomBytes(16),
    parallelism: PARALLELISM,
    iterations: TIME_COST,
    memorySize: MEMORY_COST_KIB,
    hashLength: HASH_LENGTH,
    outputType: "encoded",
  });
}

export async function verifyPasswort(hash: string, passwort: string): Promise<boolean> {
  try {
    return await argon2Verify({ hash, password: passwort });
  } catch {
    return false;
  }
}
