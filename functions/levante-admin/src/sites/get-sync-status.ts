import { getFirestore } from "firebase-admin/firestore";
import { logger } from "firebase-functions/v2";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import {
  GetSyncStatusParamsSchema,
  type GetSyncStatusResult,
} from "@levante-framework/levante-zod";
import { ACTIONS, RESOURCES } from "@levante-framework/permissions-core";
import {
  buildPermissionsUserFromAuthRecord,
  bulkCheckForSite,
  ensurePermissionsLoaded,
  getAuthUserRecord,
  validateAuthClaims,
} from "../utils/permission-helpers.js";
import { fetchSyncStatusCounts } from "./site-utils.js";

export const getSyncStatus = onCall(
  async (req): Promise<GetSyncStatusResult> => {
    const userRecord = await getAuthUserRecord(req.auth?.uid);
    validateAuthClaims(userRecord);

    const parsed = GetSyncStatusParamsSchema.safeParse(req.data);
    if (!parsed.success) {
      throw new HttpsError("invalid-argument", "Invalid input", {
        code: "schema",
        issues: parsed.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      });
    }
    const { siteId } = parsed.data;

    await ensurePermissionsLoaded();
    const user = buildPermissionsUserFromAuthRecord(userRecord);
    const checks = bulkCheckForSite(user, siteId, [
      { resource: RESOURCES.USERS, action: ACTIONS.READ },
      { resource: RESOURCES.ASSIGNMENTS, action: ACTIONS.READ },
    ]);
    const denied = checks.filter((c) => !c.allowed);
    if (denied.length > 0) {
      logger.warn("Permission denied for assignment/user sync status", {
        requestingUid: userRecord.uid,
        siteId,
        denied: denied.map((c) => ({
          resource: c.resource,
          action: c.action,
          subResource: c.subResource,
        })),
      });
      throw new HttpsError(
        "permission-denied",
        `You do not have permission to view site ${siteId}`
      );
    }

    const db = getFirestore();
    const result = await fetchSyncStatusCounts(db, siteId);

    return result;
  }
);
