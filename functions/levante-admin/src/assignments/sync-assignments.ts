import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { logger } from "firebase-functions/v2";
import type { IAdministration, IOrgsList } from "../interfaces.js";
import { enqueueAddUpdateTasksForAdministration } from "../administrations/sync-administrations.js";
import { MAX_TRANSACTIONS } from "../utils/utils.js";
import {
  addAssignmentToUsers,
  removeOrgsFromAssignments,
  updateAssignmentForUsers,
} from "./assignment-utils.js";
import { AdminStatsBufferRegistry } from "./admin-stats-buffer.js";

const BATCH_SIZE = 500;

const updateAssignmentDocsSyncStatus = async (
  db: ReturnType<typeof getFirestore>,
  administrationId: string,
  syncStatus: "complete" | "failed"
) => {
  const queryLabel = "collectionGroup(assignments).where(id)==administrationId";
  logger.info("INDEX_QUERY: about to run", {
    indexQueryLabel: queryLabel,
    administrationId,
    syncStatus,
  });
  const snapshot = await db
    .collectionGroup("assignments")
    .where("id", "==", administrationId)
    .get();
  if (snapshot.empty) return;
  for (let i = 0; i < snapshot.docs.length; i += BATCH_SIZE) {
    const batch = db.batch();
    const chunk = snapshot.docs.slice(i, i + BATCH_SIZE);
    for (const doc of chunk) {
      batch.update(doc.ref, {
        syncStatus,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
    await batch.commit();
  }
  logger.debug(
    `Updated ${snapshot.size} assignment(s) to syncStatus=${syncStatus}`,
    {
      administrationId,
    }
  );
};

const recordChunkSuccess = async (
  db: ReturnType<typeof getFirestore>,
  administrationId: string
) => {
  const adminRef = db.collection("administrations").doc(administrationId);
  const result = await db.runTransaction(async (transaction) => {
    const doc = await transaction.get(adminRef);
    const data = doc.data();
    const completed = ((data?.syncChunksCompleted as number) ?? 0) + 1;
    const total = (data?.syncChunksTotal as number) ?? 0;
    transaction.update(adminRef, {
      syncChunksCompleted: completed,
      updatedAt: FieldValue.serverTimestamp(),
    });
    return { completed, total };
  });
  if (result.completed >= result.total) {
    await adminRef.update({
      syncStatus: "complete",
      _syncRollback: FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    logger.info("INDEX_QUERY: about to call updateAssignmentDocsSyncStatus", {
      indexQueryLabel: "recordChunkSuccess.beforeUpdateSyncStatus",
      administrationId,
    });
    await updateAssignmentDocsSyncStatus(db, administrationId, "complete");
  }
};

const RESTORE_MESSAGE = " Restored to previous state.";

const recordChunkFailure = async (
  db: ReturnType<typeof getFirestore>,
  administrationId: string,
  error: Error,
  mode: "update" | "add" | "remove"
) => {
  const adminRef = db.collection("administrations").doc(administrationId);
  if (mode === "update") {
    const doc = await adminRef.get();
    const rollback = doc.data()?._syncRollback as
      | Record<string, unknown>
      | undefined;
    if (rollback) {
      await adminRef.update({
        ...rollback,
        syncStatus: "failed",
        syncErrorMessage: `${error.message}${RESTORE_MESSAGE}`,
        _syncRollback: FieldValue.delete(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      await updateAssignmentDocsSyncStatus(db, administrationId, "failed");
      return;
    }
  }
  await adminRef.update({
    syncStatus: "failed",
    syncErrorMessage: error.message,
    updatedAt: FieldValue.serverTimestamp(),
  });
  await updateAssignmentDocsSyncStatus(db, administrationId, "failed");
};

type AddUpdatePayload = {
  administrationId: string;
  administrationData: IAdministration;
  userIds: string[];
  mode: "update" | "add";
};

type RemovePayload = {
  mode: "remove";
  administrationId: string;
  userIds: string[];
  removedExhaustiveOrgs: IOrgsList;
  isLastRemovalChunk?: boolean;
  currData?: IAdministration;
  prevData?: IAdministration;
};

export const updateAssignmentsForOrgChunkHandler = async (
  payload: AddUpdatePayload | RemovePayload
) => {
  const { administrationId, userIds, mode } = payload;
  if (!userIds?.length) {
    logger.warn("No userIds found for administration", {
      administrationId,
    });
    return;
  }
  const db = getFirestore();
  try {
    if (userIds.length > MAX_TRANSACTIONS) {
      throw new Error(
        `userIds length (${userIds.length}) exceeds MAX_TRANSACTIONS (${MAX_TRANSACTIONS})`
      );
    }

    if (mode === "remove") {
      const { removedExhaustiveOrgs, isLastRemovalChunk, currData, prevData } =
        payload;
      await db.runTransaction(async (transaction) => {
        const statsRegistry = new AdminStatsBufferRegistry(db);
        await removeOrgsFromAssignments(
          userIds,
          [administrationId],
          removedExhaustiveOrgs,
          transaction,
          statsRegistry
        );
        statsRegistry.flush(transaction);
      });
      if (isLastRemovalChunk && currData && prevData) {
        const adminRef = db.collection("administrations").doc(administrationId);
        await enqueueAddUpdateTasksForAdministration(
          administrationId,
          adminRef,
          currData,
          prevData
        );
      }
      return;
    }

    const { administrationData } = payload as AddUpdatePayload;
    if (!["update", "add"].includes(mode)) {
      throw new Error(`Invalid mode: ${mode}. Expected 'update' or 'add'.`);
    }

    const administrationAssessmentCount = Array.isArray(
      administrationData.assessments
    )
      ? administrationData.assessments.length
      : 0;
    logger.info("INDEX_QUERY: about to run transaction (add/update users)", {
      indexQueryLabel: "chunkTransaction",
      administrationId,
      mode,
      userIdCount: userIds.length,
    });
    logger.info("DIAG_CHUNK: transaction boundary", {
      administrationId,
      mode,
      userIdCount: userIds.length,
      administrationAssessmentCount,
    });
    await db.runTransaction(async (transaction) => {
      const statsRegistry = new AdminStatsBufferRegistry(db);
      if (mode === "update") {
        await updateAssignmentForUsers(
          userIds,
          administrationId,
          administrationData,
          transaction,
          statsRegistry
        );
      } else {
        await addAssignmentToUsers(
          userIds,
          administrationId,
          administrationData,
          transaction,
          statsRegistry
        );
      }
      statsRegistry.flush(transaction);
    });

    logger.info("INDEX_QUERY: transaction done, calling recordChunkSuccess", {
      indexQueryLabel: "beforeRecordChunkSuccess",
      administrationId,
    });
    await recordChunkSuccess(db, administrationId);
  } catch (error) {
    await recordChunkFailure(
      db,
      administrationId,
      error instanceof Error ? error : new Error(String(error)),
      mode
    );
    throw error;
  }
};
