/**
 * /api/settings — Settings module
 *
 * Covers: profile, change-password, mfa toggle, org settings, user preferences.
 */
import { Router } from "express";
import { eq, and, sql } from "drizzle-orm";
import { db, users, organizations, userPreferences, roles, docDocuments, docVersions } from "@workspace/db";
import { hashPassword, verifyPassword } from "../lib/password";
import { requireAuth, type AuthRequest } from "../middlewares/auth";
import { requirePermission } from "../middlewares/requirePermission";

const router = Router();
router.use(requireAuth);

// ── Profile ───────────────────────────────────────────────────────────────────

router.get("/profile", async (req: AuthRequest, res) => {
  try {
    const [row] = await db
      .select({
        id: users.id,
        email: users.email,
        firstName: users.firstName,
        lastName: users.lastName,
        phone: users.phone,
        status: users.status,
        mfaEnabled: users.mfaEnabled,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
        roleId: users.roleId,
        orgId: users.orgId,
        roleName: roles.name,
      })
      .from(users)
      .leftJoin(roles, eq(users.roleId, roles.id))
      .where(eq(users.id, req.user!.userId))
      .limit(1);
    if (!row) { res.status(404).json({ success: false, error: "User not found" }); return; }
    res.json({ success: true, data: row });
  } catch {
    res.status(500).json({ success: false, error: "Failed to fetch profile" });
  }
});

router.put("/profile", async (req: AuthRequest, res) => {
  try {
    const { firstName, lastName, phone } = req.body as {
      firstName?: string; lastName?: string; phone?: string;
    };
    const [user] = await db
      .update(users)
      .set({
        ...(firstName !== undefined && { firstName }),
        ...(lastName !== undefined && { lastName }),
        ...(phone !== undefined && { phone }),
        updatedAt: new Date(),
      })
      .where(eq(users.id, req.user!.userId))
      .returning();
    if (!user) { res.status(404).json({ success: false, error: "User not found" }); return; }
    const { passwordHash: _ph, ...safe } = user;
    res.json({ success: true, data: safe });
  } catch {
    res.status(500).json({ success: false, error: "Failed to update profile" });
  }
});

// ── Change Password ───────────────────────────────────────────────────────────

router.post("/change-password", async (req: AuthRequest, res) => {
  try {
    const { currentPassword, newPassword } = req.body as {
      currentPassword?: string; newPassword?: string;
    };
    if (!currentPassword || !newPassword) {
      res.status(400).json({ success: false, error: "currentPassword and newPassword are required" });
      return;
    }
    if (newPassword.length < 8) {
      res.status(400).json({ success: false, error: "New password must be at least 8 characters" });
      return;
    }
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.id, req.user!.userId))
      .limit(1);
    if (!user) { res.status(404).json({ success: false, error: "User not found" }); return; }
    const valid = await verifyPassword(currentPassword, user.passwordHash);
    if (!valid) {
      res.status(400).json({ success: false, error: "Current password is incorrect" });
      return;
    }
    const passwordHash = await hashPassword(newPassword);
    await db
      .update(users)
      .set({ passwordHash, updatedAt: new Date() })
      .where(eq(users.id, req.user!.userId));
    res.json({ success: true, data: { message: "Password changed successfully" } });
  } catch {
    res.status(500).json({ success: false, error: "Failed to change password" });
  }
});

// ── MFA Toggle ────────────────────────────────────────────────────────────────

router.patch("/mfa", async (req: AuthRequest, res) => {
  try {
    const { enabled } = req.body as { enabled?: boolean };
    if (enabled === undefined) {
      res.status(400).json({ success: false, error: "enabled is required" });
      return;
    }
    const [user] = await db
      .update(users)
      .set({ mfaEnabled: enabled, updatedAt: new Date() })
      .where(eq(users.id, req.user!.userId))
      .returning();
    if (!user) { res.status(404).json({ success: false, error: "User not found" }); return; }
    const { passwordHash: _ph, ...safe } = user;
    res.json({ success: true, data: safe });
  } catch {
    res.status(500).json({ success: false, error: "Failed to update MFA" });
  }
});

// ── Organization ──────────────────────────────────────────────────────────────

router.get("/org", async (req: AuthRequest, res) => {
  try {
    const orgId = req.user!.orgId;
    if (!orgId) { res.status(404).json({ success: false, error: "No organization found" }); return; }
    const [org] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    if (!org) { res.status(404).json({ success: false, error: "Organization not found" }); return; }
    let paymentQrDataUrl: string | null = null;
    if (org.paymentQrDocumentId) {
      const [qr] = await db.select({ fileContent: docDocuments.fileContent, mimeType: docDocuments.mimeType })
        .from(docDocuments).where(and(eq(docDocuments.id, org.paymentQrDocumentId), eq(docDocuments.orgId, orgId), eq(docDocuments.status, "active"))).limit(1);
      if (qr?.fileContent && qr.mimeType && ["image/png", "image/jpeg"].includes(qr.mimeType)) {
        paymentQrDataUrl = `data:${qr.mimeType};base64,${qr.fileContent}`;
      }
    }
    res.json({ success: true, data: { ...org, paymentQrDataUrl } });
  } catch {
    res.status(500).json({ success: false, error: "Failed to fetch organization" });
  }
});

const paymentFields = ["upiId", "accountHolderName", "bankName", "accountNumber", "ifscCode", "paymentInstructions"] as const;

router.put("/org/payment-details", requirePermission("Settings", "edit"), async (req: AuthRequest, res) => {
  const orgId = req.user!.orgId;
  if (!orgId) { res.status(404).json({ success: false, error: "No organization found" }); return; }
  const limits: Record<(typeof paymentFields)[number], number> = { upiId: 256, accountHolderName: 200, bankName: 200, accountNumber: 100, ifscCode: 20, paymentInstructions: 1000 };
  const values: Record<string, string | null> = {};
  for (const field of paymentFields) {
    const value = req.body[field];
    if (value === undefined) continue;
    if (value !== null && typeof value !== "string") { res.status(400).json({ success: false, error: `${field} must be text` }); return; }
    const normalized = typeof value === "string" ? value.trim() : "";
    if (normalized.length > limits[field]) { res.status(400).json({ success: false, error: `${field} is too long` }); return; }
    values[field] = normalized || null;
  }
  const upiId = values.upiId;
  if (upiId && !/^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,63}$/.test(upiId)) {
    res.status(400).json({ success: false, error: "Enter a valid UPI ID" }); return;
  }
  try {
    const [org] = await db.update(organizations).set({ ...values, updatedAt: new Date() })
      .where(eq(organizations.id, orgId)).returning();
    res.json({ success: true, data: org });
  } catch {
    res.status(500).json({ success: false, error: "Failed to update payment details" });
  }
});

router.post("/org/payment-qr", requirePermission("Settings", "edit"), async (req: AuthRequest, res) => {
  const orgId = req.user!.orgId;
  if (!orgId) { res.status(404).json({ success: false, error: "No organization found" }); return; }
  const { mimeType, fileName, base64 } = req.body as { mimeType?: string; fileName?: string; base64?: string };
  if (!(["image/png", "image/jpeg"].includes(mimeType ?? "")) || typeof base64 !== "string" || typeof fileName !== "string") {
    res.status(400).json({ success: false, error: "Upload a PNG or JPG/JPEG QR image" }); return;
  }
  const cleanBase64 = base64.replace(/^data:image\/(?:png|jpeg);base64,/, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleanBase64) || cleanBase64.length > 2_800_000) {
    res.status(400).json({ success: false, error: "QR image must be a valid image under 2 MB" }); return;
  }
  const bytes = Buffer.from(cleanBase64, "base64");
  const isPng = bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const isJpeg = bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (bytes.length > 2 * 1024 * 1024 || (mimeType === "image/png" ? !isPng : !isJpeg)) {
    res.status(400).json({ success: false, error: "The selected file does not match its PNG or JPEG type or exceeds 2 MB" }); return;
  }
  try {
    const [org] = await db.select({ paymentQrDocumentId: organizations.paymentQrDocumentId }).from(organizations).where(eq(organizations.id, orgId)).limit(1);
    const [existing] = org?.paymentQrDocumentId ? await db.select().from(docDocuments).where(and(eq(docDocuments.id, org.paymentQrDocumentId), eq(docDocuments.orgId, orgId))).limit(1) : [];
    let documentId: number;
    if (existing) {
      const version = existing.version + 1;
      await db.update(docDocuments).set({ name: "Organization payment QR", fileType: "image", mimeType, fileSize: bytes.length, fileContent: cleanBase64, version, updatedBy: req.user!.userId, updatedAt: new Date() }).where(eq(docDocuments.id, existing.id));
      await db.insert(docVersions).values({ documentId: existing.id, version, changeNote: "Payment QR replaced", fileContent: cleanBase64, fileSize: bytes.length, createdBy: req.user!.userId });
      documentId = existing.id;
    } else {
      const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(docDocuments).where(eq(docDocuments.orgId, orgId));
      const [created] = await db.insert(docDocuments).values({ orgId, folderId: null, docNumber: `PAYQR-${String(count + 1).padStart(5, "0")}`, name: "Organization payment QR", description: fileName.slice(0, 500), fileType: "image", mimeType, fileSize: bytes.length, fileContent: cleanBase64, createdBy: req.user!.userId, updatedBy: req.user!.userId }).returning();
      await db.insert(docVersions).values({ documentId: created.id, version: 1, changeNote: "Payment QR uploaded", fileContent: cleanBase64, fileSize: bytes.length, createdBy: req.user!.userId });
      documentId = created.id;
    }
    await db.update(organizations).set({ paymentQrDocumentId: documentId, updatedAt: new Date() }).where(eq(organizations.id, orgId));
    res.json({ success: true, data: { paymentQrDocumentId: documentId } });
  } catch {
    res.status(500).json({ success: false, error: "Failed to save payment QR" });
  }
});

router.delete("/org/payment-qr", requirePermission("Settings", "edit"), async (req: AuthRequest, res) => {
  const orgId = req.user!.orgId;
  if (!orgId) { res.status(404).json({ success: false, error: "No organization found" }); return; }
  try {
    const [org] = await db.select({ paymentQrDocumentId: organizations.paymentQrDocumentId }).from(organizations).where(eq(organizations.id, orgId)).limit(1);
    if (org?.paymentQrDocumentId) {
      await db.update(docDocuments).set({ status: "archived", updatedBy: req.user!.userId, updatedAt: new Date() })
        .where(and(eq(docDocuments.id, org.paymentQrDocumentId), eq(docDocuments.orgId, orgId)));
      await db.update(organizations).set({ paymentQrDocumentId: null, updatedAt: new Date() }).where(eq(organizations.id, orgId));
    }
    res.json({ success: true, data: { removed: true } });
  } catch {
    res.status(500).json({ success: false, error: "Failed to remove payment QR" });
  }
});

router.put("/org", requirePermission("Settings", "edit"), async (req: AuthRequest, res) => {
  try {
    const orgId = req.user!.orgId;
    if (!orgId) { res.status(404).json({ success: false, error: "No organization found" }); return; }
    const {
      name, legalName, taxId, industry, foundedYear,
      employeeCount, currency, fiscalYearStart, country, gstin,
    } = req.body;
    const [org] = await db
      .update(organizations)
      .set({
        ...(name !== undefined && { name }),
        ...(legalName !== undefined && { legalName }),
        ...(taxId !== undefined && { taxId }),
        ...(industry !== undefined && { industry }),
        ...(foundedYear !== undefined && { foundedYear: foundedYear ? Number(foundedYear) : null }),
        ...(employeeCount !== undefined && { employeeCount: employeeCount ? Number(employeeCount) : null }),
        ...(currency !== undefined && { currency }),
        ...(fiscalYearStart !== undefined && { fiscalYearStart }),
        ...(country !== undefined && { country }),
        ...(gstin !== undefined && { gstin }),
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, orgId))
      .returning();
    if (!org) { res.status(404).json({ success: false, error: "Organization not found" }); return; }
    res.json({ success: true, data: org });
  } catch {
    res.status(500).json({ success: false, error: "Failed to update organization" });
  }
});

// ── Preferences ───────────────────────────────────────────────────────────────

router.get("/preferences", async (req: AuthRequest, res) => {
  try {
    const userId = req.user!.userId;
    let [pref] = await db
      .select()
      .from(userPreferences)
      .where(eq(userPreferences.userId, userId))
      .limit(1);
    if (!pref) {
      [pref] = await db.insert(userPreferences).values({ userId }).returning();
    }
    res.json({ success: true, data: pref });
  } catch {
    res.status(500).json({ success: false, error: "Failed to fetch preferences" });
  }
});

router.put("/preferences", async (req: AuthRequest, res) => {
  try {
    const userId = req.user!.userId;
    const {
      notifEmail, notifPush, notifInvoices, notifPayroll, notifAlerts, notifReports,
      sessionTimeout, ipWhitelist, auditLog,
      theme, language, timezone, dateFormat,
    } = req.body;

    const vals: Record<string, unknown> = { updatedAt: new Date() };
    if (notifEmail !== undefined) vals.notifEmail = notifEmail;
    if (notifPush !== undefined) vals.notifPush = notifPush;
    if (notifInvoices !== undefined) vals.notifInvoices = notifInvoices;
    if (notifPayroll !== undefined) vals.notifPayroll = notifPayroll;
    if (notifAlerts !== undefined) vals.notifAlerts = notifAlerts;
    if (notifReports !== undefined) vals.notifReports = notifReports;
    if (sessionTimeout !== undefined) vals.sessionTimeout = sessionTimeout;
    if (ipWhitelist !== undefined) vals.ipWhitelist = ipWhitelist;
    if (auditLog !== undefined) vals.auditLog = auditLog;
    if (theme !== undefined) vals.theme = theme;
    if (language !== undefined) vals.language = language;
    if (timezone !== undefined) vals.timezone = timezone;
    if (dateFormat !== undefined) vals.dateFormat = dateFormat;

    const [existing] = await db
      .select({ id: userPreferences.id })
      .from(userPreferences)
      .where(eq(userPreferences.userId, userId))
      .limit(1);

    let pref;
    if (existing) {
      [pref] = await db
        .update(userPreferences)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .set(vals as any)
        .where(eq(userPreferences.userId, userId))
        .returning();
    } else {
      [pref] = await db
        .insert(userPreferences)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .values({ userId, ...vals } as any)
        .returning();
    }
    res.json({ success: true, data: pref });
  } catch {
    res.status(500).json({ success: false, error: "Failed to update preferences" });
  }
});

export default router;
