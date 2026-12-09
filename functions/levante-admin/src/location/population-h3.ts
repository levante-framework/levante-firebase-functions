import { onRequest, type HttpsOptions } from "firebase-functions/v2/https";
import type { Request, Response } from "express";
import {
  buildCellPolygon,
  parsePositiveInt,
  parseResolution,
  queryWorldPopForPolygon,
  resolveKonturPopulation,
} from "./helpers/population-h3-helpers.js";
import { requireFirebaseUser } from "./helpers/location-proxy-guards.js";
import { getResolution, isValidCell } from "h3-js";

const populationRequestOptions: HttpsOptions = {
  cors: true,
  invoker: "public",
  timeoutSeconds: 90,
  memory: "512MiB",
  maxInstances: 10,
  concurrency: 1,
};

function sendJson(res: Response, statusCode: number, payload: unknown): void {
  res
    .status(statusCode)
    .set("Content-Type", "application/json")
    .send(JSON.stringify(payload));
}

// Finer cells are counted from the resolution-5 shard on the device.
// This service only accepts coarser cells, and only in the body, so the cell
// is not stored in the Cloud Run request URL.
const MAX_SERVER_RESOLUTION = 4;

type CellRequest = {
  cellId: string;
  resolution: number;
  year: unknown;
};

function rejectNonPost(req: Request, res: Response): boolean {
  if (req.method !== "POST") {
    res.set("Allow", "POST");
    res.status(405).send("Method Not Allowed");
    return true;
  }
  return false;
}

function readCellRequest(req: Request, res: Response): CellRequest | null {
  const body =
    req.body && typeof req.body === "object"
      ? (req.body as Record<string, unknown>)
      : {};
  const cellId = String(body.cellId || "").trim();
  const resolution = parseResolution(body.resolution);
  if (!cellId || resolution == null || !isValidCell(cellId)) {
    sendJson(res, 400, {
      success: false,
      error: "Missing/invalid cellId or resolution",
    });
    return null;
  }
  if (getResolution(cellId) !== resolution) {
    sendJson(res, 400, {
      success: false,
      error: "resolution does not match cellId",
    });
    return null;
  }
  if (resolution > MAX_SERVER_RESOLUTION) {
    sendJson(res, 400, {
      success: false,
      error: "Resolution is finer than this service accepts",
    });
    return null;
  }

  return { cellId, resolution, year: body.year };
}

export const populationKonturH3 = onRequest(
  populationRequestOptions,
  async (req, res) => {
    if (rejectNonPost(req, res)) return;

    if (!(await requireFirebaseUser(req, res))) return;

    const cell = readCellRequest(req, res);
    if (!cell) return;

    try {
      const { cellId, resolution } = cell;
      const worldpopYear = parsePositiveInt(cell.year, 2020);

      const konturPopulation = await resolveKonturPopulation(
        cellId,
        resolution
      );
      if (typeof konturPopulation === "number") {
        sendJson(res, 200, {
          success: true,
          source: "kontur",
          population: konturPopulation,
          resolution,
        });
        return;
      }

      const polygon = buildCellPolygon(cellId);
      const worldpopPopulation = await queryWorldPopForPolygon(
        polygon,
        worldpopYear
      );
      sendJson(res, 200, {
        success: true,
        source: "worldpop",
        fallbackFrom: "kontur",
        population: Math.round(worldpopPopulation),
        resolution,
      });
    } catch (error) {
      sendJson(res, 500, {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      });
    }
  }
);
