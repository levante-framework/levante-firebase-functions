import {
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  where,
} from "firebase/firestore";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  adminDb,
  clearAuth,
  clearFirestore,
  getClient,
  signInAs,
} from "../app";

const PERMISSION_DENIED = { code: "permission-denied" };

describe("task and variant rules (e2e)", () => {
  let client: ReturnType<typeof getClient>;

  beforeEach(async () => {
    await Promise.all([clearFirestore(), clearAuth()]);
    await adminDb.doc("tasks/egma-math").set({
      name: "Egma Math",
      registered: true,
      image: "https://example.com/egma.png",
    });
    await adminDb.doc("tasks/draft-task").set({
      name: "Draft",
      registered: false,
    });
    await adminDb.doc("tasks/legacy-task").set({
      name: "Legacy",
    });
    await adminDb.doc("tasks/egma-math/variants/en-us").set({
      registered: true,
      params: { language: "en-US" },
    });
    await adminDb.doc("tasks/egma-math/variants/de-de").set({
      registered: false,
      params: { language: "de-DE" },
    });
    client = getClient();
  });

  afterEach(() => client.cleanup());

  describe("signed out", () => {
    it("reads a registered task document", async () => {
      const snap = await getDoc(doc(client.db, "tasks/egma-math"));
      expect(snap.exists()).toBe(true);
    });

    it("denies reading an unregistered task document", async () => {
      await expect(
        getDoc(doc(client.db, "tasks/draft-task"))
      ).rejects.toMatchObject(PERMISSION_DENIED);
    });

    it("denies reading a task document with no registered field", async () => {
      await expect(
        getDoc(doc(client.db, "tasks/legacy-task"))
      ).rejects.toMatchObject(PERMISSION_DENIED);
    });

    it("lists registered tasks with a registered == true query", async () => {
      const snap = await getDocs(
        query(collection(client.db, "tasks"), where("registered", "==", true))
      );
      expect(snap.docs.map((d) => d.id)).toEqual(["egma-math"]);
    });

    it("denies listing the tasks collection without a filter", async () => {
      await expect(
        getDocs(collection(client.db, "tasks"))
      ).rejects.toMatchObject(PERMISSION_DENIED);
    });

    it("reads a registered variant document", async () => {
      const snap = await getDoc(
        doc(client.db, "tasks/egma-math/variants/en-us")
      );
      expect(snap.exists()).toBe(true);
    });

    it("denies reading an unregistered variant document", async () => {
      await expect(
        getDoc(doc(client.db, "tasks/egma-math/variants/de-de"))
      ).rejects.toMatchObject(PERMISSION_DENIED);
    });

    it("lists registered variants with a registered == true query", async () => {
      const snap = await getDocs(
        query(
          collection(client.db, "tasks/egma-math/variants"),
          where("registered", "==", true)
        )
      );
      expect(snap.docs.map((d) => d.id)).toEqual(["en-us"]);
    });

    it("denies listing variants without a filter", async () => {
      await expect(
        getDocs(collection(client.db, "tasks/egma-math/variants"))
      ).rejects.toMatchObject(PERMISSION_DENIED);
    });

    it("denies the collection-group query on variants", async () => {
      await expect(
        getDocs(collectionGroup(client.db, "variants"))
      ).rejects.toMatchObject(PERMISSION_DENIED);
    });

    it("denies creating a task", async () => {
      await expect(
        setDoc(doc(client.db, "tasks/new-task"), { name: "New" })
      ).rejects.toMatchObject(PERMISSION_DENIED);
    });

    it("denies updating an existing task", async () => {
      await expect(
        setDoc(
          doc(client.db, "tasks/egma-math"),
          { name: "Changed" },
          { merge: true }
        )
      ).rejects.toMatchObject(PERMISSION_DENIED);
    });
  });

  describe("signed in with no claims", () => {
    beforeEach(async () => {
      await signInAs(client, "u-child", {});
    });

    it("reads registered and unregistered task documents", async () => {
      const registered = await getDoc(doc(client.db, "tasks/egma-math"));
      const unregistered = await getDoc(doc(client.db, "tasks/draft-task"));
      expect(registered.exists()).toBe(true);
      expect(unregistered.exists()).toBe(true);
    });

    it("reads registered and unregistered variant documents", async () => {
      const registered = await getDoc(
        doc(client.db, "tasks/egma-math/variants/en-us")
      );
      const unregistered = await getDoc(
        doc(client.db, "tasks/egma-math/variants/de-de")
      );
      expect(registered.exists()).toBe(true);
      expect(unregistered.exists()).toBe(true);
    });
  });
});
