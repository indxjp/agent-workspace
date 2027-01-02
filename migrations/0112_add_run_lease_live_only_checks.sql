-- ADR-0151-FU-1440 D2 Q5, declared gap 3: "a lease exists only while live". Release R (0.6.14,
-- migration 0111) added the lease columns with no check, because a stop by a revision before it
-- does not clear the lease. Every stop of 0.6.14 clears it, so once no revision before 0.6.14
-- serves, this release adds the check.
--
-- Hand edits: the backfill below, and both CHECKs added `NOT VALID` and then validated in this
-- migration (as in 0072); restore all three after any regeneration (ADR-0069).
--
-- The backfill clears the lease a pre-0.6.14 stop left on a stopped row, and any half-set lease
-- (a token without an expiry, or the reverse), which no revision writes. It keeps every lease of a
-- `running` row, so no live holder loses its lease. It is idempotent.
UPDATE "runs"
SET "lease_token" = NULL, "lease_expires_at" = NULL
WHERE ("lease_token" IS NOT NULL OR "lease_expires_at" IS NOT NULL)
  AND ("status" <> 'running' OR "lease_token" IS NULL OR "lease_expires_at" IS NULL);--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_lease_only_while_running" CHECK ("runs"."status" in ('running') or "runs"."lease_token" is null) NOT VALID;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_lease_token_has_expiry" CHECK (("runs"."lease_token" is null) = ("runs"."lease_expires_at" is null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "runs" VALIDATE CONSTRAINT "runs_lease_only_while_running";--> statement-breakpoint
ALTER TABLE "runs" VALIDATE CONSTRAINT "runs_lease_token_has_expiry";
