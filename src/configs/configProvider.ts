import { modelProvider } from "../services/provider";
import { parse } from "yaml";
import { validateEnvironment, yamlSchema } from "./schema";

export const CONFIG = yamlSchema.parse(parse(await Bun.file("./config.yaml").text()));

export const ENV = validateEnvironment(process.env, CONFIG.email_notifications.enabled);
const createModel = modelProvider(ENV);
const fallback = ENV.AI_SUMMARY_FALLBACK_MODEL;
export const ai =
    createModel && ENV.AI_MODEL
        ? {
              modelId: ENV.AI_MODEL,
              model: createModel(ENV.AI_MODEL),
              fallback: fallback && fallback !== ENV.AI_MODEL ? createModel(fallback) : undefined,
          }
        : undefined;
export const PROFILE = JSON.stringify([
    ENV.AI_PROVIDER,
    ENV.AI_BASE_URL,
    ai?.modelId,
    ENV.AI_OUTPUT_MODE,
    ENV.AI_PROVIDER === "bedrock" ? ENV.AWS_REGION : undefined,
    ENV.AI_PROVIDER === "vertex" ? [ENV.GOOGLE_VERTEX_PROJECT, ENV.GOOGLE_VERTEX_LOCATION] : undefined,
]);
export const TOPICS_JOINED = CONFIG.topics.join("\n");
export const TOPICS_EXCLUDED = CONFIG.exclude_topics.join("\n");
export const REFRESH_RATE_MINUTES = CONFIG.refresh_rate_minutes;
