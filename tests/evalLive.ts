import { ENV, provider } from "../src/configs/configProvider";
import { evaluate } from "./evaluate";
const modelId = ENV.AI_MODEL ?? ENV.GROQ_MODEL;
if (!modelId || !provider)
    throw new Error("Configure an AI provider and set AI_MODEL or GROQ_MODEL for the live evaluation");
await evaluate(modelId, provider(modelId)).catch(() => {
    console.error("Evaluation failed. Review provider availability, output format and fixture expectations.");
    process.exitCode = 1;
});
