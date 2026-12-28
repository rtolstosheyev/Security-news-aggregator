import { groq } from "@ai-sdk/groq";
import { evaluate } from "./evaluate";
const modelId = process.env.GROQ_MODEL?.trim();
if (!modelId || !process.env.GROQ_API_KEY)
    throw new Error("Set GROQ_MODEL and GROQ_API_KEY for the live evaluation");
await evaluate(modelId, groq(modelId)).catch(() => {
    console.error("Evaluation failed. Review provider availability, output format and fixture expectations.");
    process.exitCode = 1;
});
