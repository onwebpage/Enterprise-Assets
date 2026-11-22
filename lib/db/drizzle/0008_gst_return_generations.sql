CREATE TABLE IF NOT EXISTS "gst_return_generations" (
	"id" serial PRIMARY KEY NOT NULL,
	"org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"return_type" text NOT NULL,
	"period" text NOT NULL,
	"gstin" text NOT NULL,
	"schema_version" text NOT NULL,
	"payload" jsonb NOT NULL,
	"summary" jsonb NOT NULL,
	"generated_by" integer REFERENCES "users"("id") ON DELETE SET NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "gst_return_generations_org_period_idx"
	ON "gst_return_generations" ("org_id", "return_type", "period", "created_at");
