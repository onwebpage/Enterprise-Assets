ALTER TABLE "gst_return_entries"
	ADD COLUMN IF NOT EXISTS "cess_rate" numeric(8, 4),
	ADD COLUMN IF NOT EXISTS "original_invoice_number" text,
	ADD COLUMN IF NOT EXISTS "original_invoice_date" text,
	ADD COLUMN IF NOT EXISTS "original_period" text;
