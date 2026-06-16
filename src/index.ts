import "dotenv/config";
import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { randomUUID } from "node:crypto";
import { recognize, DEFAULT_MODEL } from "./recognizer.js";
import { ScanError, errorBody } from "./errors.js";

const PORT = Number(process.env.PORT ?? 8787);
const MAX_IMAGE_MB = Number(process.env.MAX_IMAGE_MB ?? 6);

if (!process.env.GROQ_API_KEY) {
  console.error("Missing GROQ_API_KEY. Copy .env.example to .env and set it (free key from console.groq.com).");
  process.exit(1);
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_MB * 1024 * 1024 },
});

const app = express();

app.get("/", (_req, res) => {
  res.json({
    service: "nutriai-proxy",
    model: DEFAULT_MODEL,
    endpoints: {
      health: "GET /healthz",
      scan: "POST /v1/scan  (multipart/form-data, field 'image' = JPEG)",
    },
  });
});

app.get("/healthz", (_req, res) => {
  res.json({ ok: true, model: DEFAULT_MODEL });
});

app.post("/v1/scan", upload.single("image"), async (req: Request, res: Response) => {
  const file = req.file;
  if (!file) throw new ScanError("IMAGE_INVALID", 400, "Missing 'image' file part.");

  // TODO: authenticate the caller and meter their free-scan quota here.
  //   On quota exceeded: throw new ScanError("RATE_LIMITED", 429, "Free limit reached.", 3600).

  const { model, data, usage } = await recognize(file.buffer, undefined, file.mimetype);
  res.json({ requestId: randomUUID(), model, ...data });
  console.log(
    `scan ok model=${model} in=${usage.inputTokens} out=${usage.outputTokens} items=${data.items.length}`,
  );
});

// Express 5 forwards async throws here. 4 args = error handler.
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof ScanError) {
    if (err.retryAfterSeconds != null) res.setHeader("Retry-After", String(err.retryAfterSeconds));
    res.status(err.httpStatus).json(errorBody(err));
    return;
  }
  if (err && typeof err === "object" && (err as { code?: string }).code === "LIMIT_FILE_SIZE") {
    const e = new ScanError("IMAGE_TOO_LARGE", 413, `Image exceeds ${MAX_IMAGE_MB} MB.`);
    res.status(e.httpStatus).json(errorBody(e));
    return;
  }
  console.error("unhandled error:", err);
  const e = new ScanError("UPSTREAM_ERROR", 502, "Unexpected server error.");
  res.status(e.httpStatus).json(errorBody(e));
});

// Bind to 0.0.0.0 so we listen on IPv4 (default in newer Node is IPv6-only on
// Windows, which the Android emulator's 10.0.2.2 NAT can't reach).
app.listen(PORT, "0.0.0.0", () => {
  console.log(`NutriAI proxy on http://localhost:${PORT}  (model: ${DEFAULT_MODEL})`);
  console.log(`Android emulator → BASE_URL = http://10.0.2.2:${PORT}/`);
});
