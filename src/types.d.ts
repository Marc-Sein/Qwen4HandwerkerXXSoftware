import type { Benutzer } from "./kernel/auth/service.js";

declare module "fastify" {
  interface FastifyRequest {
    /** Vom Auth-Hook gefüllt: der angemeldete Benutzer oder null */
    benutzer: Benutzer | null;
  }
}

export {};
