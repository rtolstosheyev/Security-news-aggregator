import { modelProvider } from "../services/provider";
import { parse } from "yaml";
import { validateEnvironment, yamlSchema } from "./schema";

export const CONFIG = yamlSchema.parse(parse(await Bun.file("./config.yaml").text()));

export const ENV = validateEnvironment(process.env, CONFIG.email_notifications.enabled);
CONFIG.ai_model =
    ENV.AI_PROVIDER === "local" ? "local-v1" : (ENV.AI_MODEL ?? ENV.GROQ_MODEL ?? CONFIG.ai_model);
export const provider = modelProvider(ENV);
export const PROFILE =
    ENV.AI_PROVIDER === "groq" ? "" : JSON.stringify([ENV.AI_PROVIDER, ENV.AI_BASE_URL, CONFIG.ai_model]);
export const TOPICS_JOINED = CONFIG.topics.join("\n");
export const TOPICS_EXCLUDED = CONFIG.exclude_topics.join("\n");
export const REFRESH_RATE_MINUTES = CONFIG.refresh_rate_minutes;
