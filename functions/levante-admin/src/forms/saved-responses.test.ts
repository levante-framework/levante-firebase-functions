import { describe, expect, it } from "vitest";
import { savedResponsesFromData } from "./saved-responses.js";

const fields = [
  { variableName: "sampleApproach" },
  { variableName: "sampleApproachOther" },
];

describe("savedResponsesFromData", () => {
  it("returns an empty array when no saved document exists", () => {
    expect(savedResponsesFromData(undefined, "v1", fields)).toEqual([]);
  });

  it("returns draft answers for the current version and drops core fields", () => {
    expect(
      savedResponsesFromData(
        {
          sampleApproach: ["other"],
          sampleApproachOther: "word of mouth",
          siteId: "site-1",
          formVersion: "v1",
          status: "draft",
        },
        "v1",
        fields
      )
    ).toEqual([
      {
        formVersion: "v1",
        status: "draft",
        responses: {
          sampleApproach: ["other"],
          sampleApproachOther: "word of mouth",
        },
      },
    ]);
  });

  it("returns complete status", () => {
    expect(
      savedResponsesFromData(
        {
          sampleApproach: ["convenience"],
          status: "complete",
        },
        "v1",
        fields
      )
    ).toEqual([
      {
        formVersion: "v1",
        status: "complete",
        responses: { sampleApproach: ["convenience"] },
      },
    ]);
  });

  it("returns pageIndex when the document has one", () => {
    expect(
      savedResponsesFromData(
        { sampleApproach: ["convenience"], status: "draft", pageIndex: 2 },
        "v1",
        fields
      )
    ).toEqual([
      {
        formVersion: "v1",
        status: "draft",
        responses: { sampleApproach: ["convenience"] },
        pageIndex: 2,
      },
    ]);
  });

  it("returns pageIndex 0", () => {
    expect(
      savedResponsesFromData({ status: "draft", pageIndex: 0 }, "v1", fields)
    ).toEqual([
      {
        formVersion: "v1",
        status: "draft",
        responses: {},
        pageIndex: 0,
      },
    ]);
  });

  it("omits a pageIndex that is not a nonnegative integer", () => {
    for (const pageIndex of [-1, 1.5, "2"]) {
      expect(
        savedResponsesFromData({ status: "draft", pageIndex }, "v1", fields)[0]
      ).not.toHaveProperty("pageIndex");
    }
  });

  it("omits field keys that were not saved", () => {
    expect(
      savedResponsesFromData(
        { sampleApproach: ["convenience"], status: "draft" },
        "v1",
        fields
      )
    ).toEqual([
      {
        formVersion: "v1",
        status: "draft",
        responses: { sampleApproach: ["convenience"] },
      },
    ]);
  });
});
