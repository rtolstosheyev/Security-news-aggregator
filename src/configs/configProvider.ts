import { modelProvider } from "../services/provider";
import { parse } from "yaml";
import { validateEnvironment, yamlSchema } from "./schema";

export const CONFIG = yamlSchema.parse(parse(await Bun.file("./config.yaml").text()));

export const ENV = validateEnvironment(process.env, CONFIG.email_notifications.enabled);
CONFIG.ai_model =
    ENV.AI_PROVIDER === "local" ? "local-v1" : (ENV.AI_MODEL ?? ENV.GROQ_MODEL ?? CONFIG.ai_model);
export const provider = modelProvider(ENV);
export const PROFILE = JSON.stringify([
    ENV.AI_PROVIDER,
    ENV.AI_BASE_URL,
    CONFIG.ai_model,
    ENV.AI_OUTPUT_MODE,
    ENV.AI_PROVIDER === "bedrock" ? ENV.AWS_REGION : undefined,
    ENV.AI_PROVIDER === "vertex" ? [ENV.GOOGLE_VERTEX_PROJECT, ENV.GOOGLE_VERTEX_LOCATION] : undefined,
]);
export const TOPICS_JOINED = CONFIG.topics.join("\n");
export const TOPICS_EXCLUDED = CONFIG.exclude_topics.join("\n");
export const REFRESH_RATE_MINUTES = CONFIG.refresh_rate_minutes;
