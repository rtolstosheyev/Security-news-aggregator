import { parse } from "yaml";
import { validateEnvironment, yamlSchema } from "./schema";

export const CONFIG = yamlSchema.parse(parse(await Bun.file("./config.yaml").text()));
CONFIG.ai_model = process.env.GROQ_MODEL?.trim() || CONFIG.ai_model;
export const ENV = validateEnvironment(process.env, CONFIG.email_notifications.enabled);
export const TOPICS_JOINED = CONFIG.topics.join("\n");
export const TOPICS_EXCLUDED = CONFIG.exclude_topics.join("\n");
export const REFRESH_RATE_MINUTES = CONFIG.refresh_rate_minutes;
