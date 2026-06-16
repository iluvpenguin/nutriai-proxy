import Groq from "groq-sdk";
import { z } from "zod";
import { ScanError } from "./errors.js";

const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

export const DEFAULT_MODEL = process.env.SCAN_MODEL ?? "meta-llama/llama-4-scout-17b-16e-instruct";

/**
 * $ per 1M tokens — PAID-tier estimates, used only by the compare script.
 * Under Groq's free-tier limits these scans cost $0.
 */
export const PRICING: Record<string, { input: number; output: number }> = {
  "meta-llama/llama-4-scout-17b-16e-instruct": { input: 0.11, output: 0.34 },
  "meta-llama/llama-4-maverick-17b-128e-instruct": { input: 0.2, output: 0.6 },
};

const ALLOWED_MEDIA = ["image/jpeg", "image/png", "image/gif", "image/webp"] as const;

// Validation schema (source of truth for the shape returned to the app).
const Macros = z.object({
  kcal: z.number(),
  protein: z.number(),
  carbs: z.number(),
  fat: z.number(),
  fiber: z.number(),
  sugar: z.number(),
  sodium: z.number(), // mg per 100g
});

const ScanSchema = z.object({
  notFood: z.boolean(),
  overallConfidence: z.number(),
  warnings: z.array(z.string()),
  items: z.array(
    z.object({
      name: z.string(),
      grams: z.number(),
      confidence: z.number(),
      per100g: Macros,
      notes: z.string().optional(),
    }),
  ),
});

export type ParsedScan = z.infer<typeof ScanSchema>;

// JSON mode guarantees valid JSON but not a schema, so the shape is spelled out
// in the prompt and enforced afterward with zod.
const SYSTEM = `You are a nutrition-estimation engine for a calorie-tracking app. You receive ONE
photo of a meal and respond with ONLY a JSON object (no prose, no markdown fences).

Rules:
- Identify each distinct food or drink item visible. Treat components that can't be
  portioned separately (e.g. a sauce baked into a dish) as one item.
- Estimate each item's EDIBLE portion in grams using visual cues for scale: plate
  and bowl size, utensils, hands, packaging, or any reference object. Weight, not volume.
- Report nutrition facts PER 100 GRAMS of the food AS PREPARED/cooked as it appears
  (not for the whole portion) — the app multiplies by the estimated grams itself.
- Use widely accepted reference values (USDA-style).
- "confidence" (0.0–1.0) is your honest certainty per item; occluded/ambiguous/mixed
  dishes get LOW confidence. "overallConfidence" includes portion uncertainty.
- If the image shows no food or drink: "notFood": true and "items": [].
- "warnings" may include: "low_light", "occluded", "no_scale_reference",
  "packaged_food_check_barcode".

Respond with this exact JSON shape:
{
  "notFood": false,
  "overallConfidence": 0.0,
  "warnings": [],
  "items": [
    {
      "name": "",
      "grams": 0,
      "confidence": 0.0,
      "per100g": { "kcal": 0, "protein": 0, "carbs": 0, "fat": 0, "fiber": 0, "sugar": 0, "sodium": 0 },
      "notes": ""
    }
  ]
}`;

export interface ScanOutcome {
  model: string;
  data: ParsedScan;
  usage: { inputTokens: number; outputTokens: number };
}

/** Runs a Groq vision model on an image buffer and returns validated nutrition data. */
export async function recognize(
  image: Buffer,
  model: string = DEFAULT_MODEL,
  mediaType: string = "image/jpeg",
): Promise<ScanOutcome> {
  if (!ALLOWED_MEDIA.includes(mediaType as (typeof ALLOWED_MEDIA)[number])) {
    throw new ScanError("IMAGE_INVALID", 400, `Unsupported image type: ${mediaType}`);
  }
  const dataUrl = `data:${mediaType};base64,${image.toString("base64")}`;

  let resp;
  try {
    resp = await groq.chat.completions.create({
      model,
      temperature: 0.2,
      max_tokens: 1024,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: SYSTEM },
        {
          role: "user",
          content: [
            { type: "text", text: "Analyze this meal photo and return the JSON." },
            { type: "image_url", image_url: { url: dataUrl } },
          ],
        },
      ],
    });
  } catch (e) {
    const status = (e as { status?: number }).status;
    const msg = (e as Error).message ?? String(e);
    if (status === 429 || /rate.?limit|quota/i.test(msg)) {
      throw new ScanError("RATE_LIMITED", 429, "Free-tier limit reached. Try again later.");
    }
    throw new ScanError("UPSTREAM_ERROR", 502, `Model error: ${msg}`);
  }

  const text = resp.choices[0]?.message?.content;
  if (!text) throw new ScanError("UPSTREAM_ERROR", 502, "Model returned no output.");

  let data: ParsedScan;
  try {
    data = ScanSchema.parse(JSON.parse(text));
  } catch {
    throw new ScanError("UPSTREAM_ERROR", 502, "Model output failed validation.");
  }

  return {
    model,
    data,
    usage: {
      inputTokens: resp.usage?.prompt_tokens ?? 0,
      outputTokens: resp.usage?.completion_tokens ?? 0,
    },
  };
}

/** Per-scan cost estimate in USD from token usage (paid tier; $0 under free limits). */
export function estimateCostUsd(model: string, usage: { inputTokens: number; outputTokens: number }): number {
  const p = PRICING[model];
  if (!p) return NaN;
  return (usage.inputTokens / 1e6) * p.input + (usage.outputTokens / 1e6) * p.output;
}
