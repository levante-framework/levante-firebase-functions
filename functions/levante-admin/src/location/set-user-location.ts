import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { CoarseLocationSchema } from "@levante-framework/levante-zod";
import { requireAuthUid } from "../tasks/task-management-utils.js";

export const setUserLocation = onCall(async (request) => {
  const uid = requireAuthUid(request.auth?.uid);
  const body =
    request.data && typeof request.data === "object"
      ? (request.data as { location?: unknown })
      : {};
  const parsed = CoarseLocationSchema.safeParse(body.location);

  if (!parsed.success) {
    throw new HttpsError("invalid-argument", "Invalid location", {
      issues: parsed.error.issues.map((issue) => ({
        path: issue.path,
        code: issue.code,
      })),
    });
  }

  await getFirestore()
    .collection("users")
    .doc(uid)
    .update({
      location: parsed.data,
      lastUpdated: FieldValue.serverTimestamp(),
    });

  return { success: true };
});
