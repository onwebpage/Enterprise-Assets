CREATE TABLE IF NOT EXISTS "gst_portal_integrations" (
	"id" serial PRIMARY KEY NOT NULL,
	"org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"gstin" text NOT NULL,
	"provider_name" text NOT NULL,
	"credentials_encrypted" text NOT NULL,
	"created_by" integer REFERENCES "users"("id") ON DELETE SET NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "gst_portal_integrations_org_unique"
	ON "gst_portal_integrations" ("org_id");

CREATE TABLE IF NOT EXISTS "gst_portal_operations" (
	"id" serial PRIMARY KEY NOT NULL,
	"org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"generation_id" integer NOT NULL REFERENCES "gst_return_generations"("id") ON DELETE CASCADE,
	"return_type" text NOT NULL,
	"period" text NOT NULL,
	"gstin" text NOT NULL,
	"status" text NOT NULL,
	"provider_reference_id" text,
	"provider_message" text,
	"request_digest" text NOT NULL,
	"attempted_by" integer REFERENCES "users"("id") ON DELETE SET NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "gst_portal_operations_org_created_idx"
	ON "gst_portal_operations" ("org_id", "created_at");
CREATE UNIQUE INDEX IF NOT EXISTS "gst_portal_operations_one_active_upload_idx"
	ON "gst_portal_operations" ("org_id", "generation_id")
	WHERE "status" IN ('pending', 'processing', 'verification_required', 'uploaded', 'filed');
